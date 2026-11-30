defmodule DojoWeb.ShellLive.RoomCensus do
  @moduledoc """
  Pure room-projection algebra over live hands (`disciples`), durable lamps
  (`lanterns`), and the visible strip viewport (`visible_disciples`).

  Every merge is monotone and order-independent:
    * `put_hand/3` preserves non-Tracker hatch weather (`:meta`) across
      `Gate.change` re-joins; `drop_hand/3` fences leaves by `phx_ref`.
    * `put_weather/4` joins hatch weather by highest `time` while preserving
      and hydrating the thumbnail `path` regardless of signal/pull order.
    * `merge_lamps/2` deduplicates by `root`, retaining the newest `{at, id}`
      and ordering descending.
  """

  @doc """
  Upsert a peer's presence entry while preserving hatch weather (`:meta`)
  that Phoenix Tracker does not own across `Gate.change` re-joins.
  """
  @spec put_hand(map(), String.t(), map()) :: {map(), map()}
  def put_hand(hands, reg_key, incoming) when is_map(hands) and is_map(incoming) do
    merged = retain_meta(incoming, Map.get(hands, reg_key))
    {Map.put(hands, reg_key, merged), merged}
  end

  @doc """
  Remove a peer only when `phx_ref` matches the current entry — prevents a
  stale leave from evicting a re-joined `Gate.change` hand.
  """
  @spec drop_hand(map(), String.t(), term()) :: {:dropped, map(), map()} | :stale
  def drop_hand(hands, reg_key, phx_ref) when is_map(hands) do
    case hands do
      %{^reg_key => %{phx_ref: ^phx_ref} = leaving} ->
        {:dropped, Map.delete(hands, reg_key), leaving}

      _ ->
        :stale
    end
  end

  @doc """
  Merge a `list_disciples` snapshot with live PubSub hands already observed
  after subscribing, dropping any `phx_ref` that already left before the
  snapshot returned.
  """
  @spec merge_snapshot(map(), map(), MapSet.t() | nil) :: map()
  def merge_snapshot(live_hands, snapshot, left_refs \\ nil)
      when is_map(live_hands) and is_map(snapshot) do
    Enum.reduce(snapshot, live_hands, fn {reg_key, hand}, acc ->
      cond do
        is_struct(left_refs, MapSet) and MapSet.member?(left_refs, hand[:phx_ref]) ->
          acc

        Map.has_key?(acc, reg_key) ->
          acc

        true ->
          Map.put(acc, reg_key, hand)
      end
    end)
  end

  @doc "Attach a verified `{root, work}` keep binding to a live hand if present."
  @spec attach_keep(map(), String.t(), String.t(), String.t()) :: {:changed, map()} | :unchanged
  def attach_keep(hands, reg_key, root, work)
      when is_map(hands) and is_binary(root) and is_binary(work) do
    case hands do
      %{^reg_key => hand} ->
        updated = hand |> Map.put(:keep, work) |> Map.put(:root, root)
        if updated == hand, do: :unchanged, else: {:changed, Map.put(hands, reg_key, updated)}

      _ ->
        :unchanged
    end
  end

  def attach_keep(_hands, _reg_key, _root, _work), do: :unchanged

  @doc """
  Monotone weather merge for one live hand.

  Advances state when `meta[:time]` strictly exceeds stored `time`, preserving
  any previously known thumbnail `path` (and rewriting `?t=<time>` when
  `bump_path?: true`). If an already-versioned hand lacks a `path` and an
  older or equal-time pull supplies one, hydrates `path` at the stored `time`
  without regressing `time` or `state`.

  Returns `{:changed, hands, %{needs_path?: boolean()}}` or `:unchanged`.
  """
  @spec put_weather(map(), String.t(), map(), keyword()) ::
          {:changed, map(), %{needs_path?: boolean()}} | :unchanged
  def put_weather(hands, reg_key, meta, opts \\ []) when is_map(hands) and is_map(meta) do
    with %{^reg_key => hand} <- hands,
         {:changed, merged, info} <- join_weather(hand[:meta] || %{}, meta, opts) do
      {:changed, Map.put(hands, reg_key, Map.put(hand, :meta, merged)), info}
    else
      _ -> :unchanged
    end
  end

  defp join_weather(existing_meta, incoming, opts) do
    existing_time = existing_meta[:time] || 0
    new_time = incoming[:time] || 0

    cond do
      new_time > existing_time ->
        advance_weather(existing_meta, incoming, new_time, opts)

      hydrate_path?(existing_meta, existing_time, incoming) ->
        hydrated = Map.put(existing_meta, :path, bump_path_time(incoming[:path], existing_time))
        {:changed, hydrated, %{needs_path?: false}}

      true ->
        :unchanged
    end
  end

  defp advance_weather(existing_meta, incoming, new_time, opts) do
    raw_path = incoming[:path] || existing_meta[:path]
    path = if opts[:bump_path?], do: bump_path_time(raw_path, new_time), else: raw_path

    merged =
      existing_meta
      |> Map.merge(incoming)
      |> Map.put(:path, path)

    {:changed, merged, %{needs_path?: is_nil(path)}}
  end

  defp hydrate_path?(existing_meta, existing_time, incoming) do
    existing_time > 0 and is_nil(existing_meta[:path]) and is_binary(incoming[:path])
  end

  @doc "Apply a map of `%{reg_key => meta}` pulls using `put_weather/3`."
  @spec put_weather_batch(map(), map()) :: {:changed, map()} | :unchanged
  def put_weather_batch(hands, metadata) when map_size(metadata) == 0 or not is_map(hands),
    do: :unchanged

  def put_weather_batch(hands, metadata) when is_map(metadata) do
    {updated, changed?} =
      Enum.reduce(metadata, {hands, false}, fn {reg_key, meta}, {acc, dirty?} ->
        case put_weather(acc, reg_key, meta) do
          {:changed, next, _info} -> {next, true}
          :unchanged -> {acc, dirty?}
        end
      end)

    if changed?, do: {:changed, updated}, else: :unchanged
  end

  @doc "Rewrite the `?t=<digits>` cache-buster on a thumbnail path."
  @spec bump_path_time(String.t() | nil, integer() | nil) :: String.t() | nil
  def bump_path_time(nil, _time), do: nil

  def bump_path_time(path, time) when is_binary(path),
    do: Regex.replace(~r/\?t=\d+/, path, "?t=#{time}")

  @doc """
  Locate a live hand's `reg_key` by device `root`.
  Matches presence `:root` or the `"<topic>:<root>"` key suffix.
  """
  @spec find_reg_key(map(), String.t() | nil) :: String.t() | nil
  def find_reg_key(hands, root) when is_map(hands) and is_binary(root) do
    Enum.find_value(hands, fn {key, hand} ->
      cond do
        Map.get(hand, :root) == root -> key
        is_binary(key) and String.ends_with?(key, ":" <> root) -> key
        true -> nil
      end
    end)
  end

  def find_reg_key(_hands, _root), do: nil

  @doc """
  Merge two lists of lamps keyed by `root`, keeping the newest `{at, id}` per
  root (incoming wins ties) and ordering descending by `{at, id}`.
  """
  @spec merge_lamps([map()], [map()]) :: [map()]
  def merge_lamps(existing, []), do: existing

  def merge_lamps(existing, incoming) when is_list(existing) and is_list(incoming) do
    (existing ++ incoming)
    |> Enum.reduce(%{}, fn lamp, acc ->
      Map.update(acc, lamp.root, lamp, &newer_lamp(&1, lamp))
    end)
    |> Map.values()
    |> Enum.sort_by(&lamp_order/1, :desc)
  end

  @doc "Upsert a single lamp into the sorted lantern list."
  @spec put_lamp([map()], map()) :: [map()]
  def put_lamp(lamps, lamp) when is_list(lamps) and is_map(lamp), do: merge_lamps(lamps, [lamp])

  @doc "Drop a root's lamp from the lantern list (self-filtering after seatHand)."
  @spec without_root([map()], String.t() | nil) :: [map()]
  def without_root(lamps, root) when is_list(lamps) and is_binary(root),
    do: Enum.reject(lamps, &(&1[:root] == root))

  def without_root(lamps, _root), do: lamps

  @doc "Attach a non-empty display name onto a lamp row."
  @spec put_name(map(), String.t() | nil) :: map()
  def put_name(lamp, name) when is_map(lamp) and is_binary(name) and name != "",
    do: Map.put(lamp, :name, name)

  def put_name(lamp, _name), do: lamp

  @doc """
  Diff the strip viewport against the previously visible set.
  Returns `:unchanged` or `{:changed, new_visible, newly_entered}`.
  """
  @spec viewport(MapSet.t(), Enumerable.t()) ::
          :unchanged | {:changed, MapSet.t(), MapSet.t()}
  def viewport(%MapSet{} = old_visible, visible_names) do
    new_visible = MapSet.new(visible_names)

    if MapSet.equal?(new_visible, old_visible) do
      :unchanged
    else
      {:changed, new_visible, MapSet.difference(new_visible, old_visible)}
    end
  end

  @doc """
  Reconcile the weather ledger with the visible strip.

  Returns the ledger pruned to visible hands plus the keys the strip is still
  owed. Only a token settles a hand: holding a `path` is not evidence the room
  answered, because an off-screen thumbnail may have gone stale. Dropping out
  of the viewport drops the token, so re-entry is owed again.
  """
  @spec settle_weather(map(), map(), Enumerable.t()) :: {map(), [String.t()]}
  def settle_weather(settled, disciples, visible)
      when is_map(settled) and is_map(disciples) do
    {ledger, owed} =
      Enum.reduce(visible, {%{}, []}, fn reg_key, acc ->
        settle_hand(acc, reg_key, disciples[reg_key], Map.get(settled, reg_key))
      end)

    {ledger, Enum.reverse(owed)}
  end

  defp settle_hand({ledger, owed}, reg_key, %{node: _} = hand, settled_token) do
    token = weather_token(hand)

    if settled_token == token,
      do: {Map.put(ledger, reg_key, token), owed},
      else: {ledger, [reg_key | owed]}
  end

  defp settle_hand(acc, _reg_key, _hand, _settled_token), do: acc

  @doc """
  Record a hand whose level the room just pushed.

  Only a hand holding a `path` settles: a version that carried no thumbnail
  leaves the debt standing so the strip still asks for one.
  """
  @spec mark_settled(map(), map(), String.t()) :: map()
  def mark_settled(ledger, disciples, reg_key) when is_map(ledger) and is_map(disciples) do
    case disciples[reg_key] do
      %{node: _} = hand ->
        if weather_known?(hand), do: Map.put(ledger, reg_key, weather_token(hand)), else: ledger

      _ ->
        ledger
    end
  end

  @doc "Snapshot the tokens a pull is asked under, so its answer can be settled."
  @spec weather_tokens(map(), [String.t()]) :: %{String.t() => {term(), integer()}}
  def weather_tokens(disciples, reg_keys) when is_map(disciples) and is_list(reg_keys) do
    Map.new(reg_keys, fn reg_key -> {reg_key, weather_token(disciples[reg_key])} end)
  end

  @doc """
  Record what a returned batch answered.

  A hand that now holds a `path` settles at its current token; a hand without
  one settles at the token it was asked under, so a pull that raced a newer
  version is owed again rather than looping.
  """
  @spec pulled_weather(map(), map(), map()) :: map()
  def pulled_weather(settled, disciples, tokens)
      when is_map(settled) and is_map(disciples) and is_map(tokens) do
    Enum.reduce(tokens, settled, fn {reg_key, asked}, ledger ->
      case disciples[reg_key] do
        %{node: _} = hand -> Map.put(ledger, reg_key, pulled_token(hand, asked))
        _ -> ledger
      end
    end)
  end

  defp pulled_token(%{node: _} = hand, asked) do
    if weather_known?(hand), do: weather_token(hand), else: asked
  end

  defp weather_token(%{phx_ref: ref} = hand), do: {ref, hand[:meta][:time] || 0}
  defp weather_token(_hand), do: {nil, 0}

  defp weather_known?(hand), do: is_binary(hand[:meta][:path])

  defp retain_meta(hand, %{meta: meta}) when not is_nil(meta), do: Map.put(hand, :meta, meta)
  defp retain_meta(hand, _prev), do: hand

  defp newer_lamp(current, candidate) do
    if lamp_order(candidate) >= lamp_order(current), do: candidate, else: current
  end

  defp lamp_order(lamp), do: {lamp[:at] || 0, lamp[:id] || ""}
end
