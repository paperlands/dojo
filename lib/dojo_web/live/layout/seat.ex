defmodule DojoWeb.ShellLive.Seat do
  @moduledoc """
  Pure state machine for a ShellLive process's room occupancy lease.

  A LiveView channel dies with its WebSocket transport; reconnect mounts a
  fresh process, which restores the room `Dojo.Table` lease through one causal
  chain: `reconnected()` -> `seatHand` -> `{:join, clan, disciple}` ->
  `table_up/2` -> `:sync_shell` -> client `hatchTurtle`.

  Lurkers (`name == nil`) never join a `Table`; named hands wait for a journal
  or guest `root` and `clan` before joining, park any pre-attach `keep` in
  `pending_keep`, and detach prior tables on `root` or `clan` switch.

  Every transition is pure and returns `{seat, effects}` for `ShellLive` to
  execute (`:join`, `:detach`, `:monitor`, `:table_meta`, `:drop_self_lamp`,
  `:sync_shell`).
  """

  alias Dojo.Disciple
  alias DojoWeb.Session

  defstruct clan: nil, name: nil, root: nil, class: nil, pending_keep: nil

  @type phase :: :lurker | :awaiting_root | :unplaced | :joining | :seated

  @type t :: %__MODULE__{
          clan: String.t() | nil,
          name: String.t() | nil,
          root: String.t() | nil,
          class: pid() | nil,
          pending_keep: String.t() | nil
        }

  @type effect ::
          {:join, String.t(), Disciple.t()}
          | {:detach, pid()}
          | {:monitor, pid()}
          | {:table_meta, pid(), term()}
          | {:drop_self_lamp, String.t()}
          | :sync_shell

  @doc "Project a `%Seat{}` from LiveView assigns or a keyword/map."
  @spec new(map() | keyword()) :: t()
  def new(attrs \\ %{})

  def new(attrs) when is_list(attrs), do: attrs |> Map.new() |> new()

  def new(attrs) when is_map(attrs) do
    raw_name =
      case attrs do
        %{name: name} -> name
        %{session: %Session{name: name}} -> name
        _ -> nil
      end

    %__MODULE__{
      clan: normalize_binary(attrs[:clan]),
      name: Session.normalize_name(raw_name),
      root: normalize_binary(attrs[:root]),
      class: if(is_pid(attrs[:class]), do: attrs[:class], else: nil),
      pending_keep: normalize_binary(attrs[:pending_keep])
    }
  end

  @doc "Derive the current occupancy phase from seat fields."
  @spec phase(t()) :: phase()
  def phase(%__MODULE__{class: class}) when is_pid(class), do: :seated
  def phase(%__MODULE__{name: nil}), do: :lurker
  def phase(%__MODULE__{root: nil}), do: :awaiting_root
  def phase(%__MODULE__{clan: nil}), do: :unplaced
  def phase(%__MODULE__{}), do: :joining

  @doc "True when all prerequisites hold and no Table is attached yet."
  @spec ready?(t()) :: boolean()
  def ready?(%__MODULE__{clan: clan, name: name, root: root, class: nil})
      when is_binary(clan) and is_binary(name) and is_binary(root),
      do: true

  def ready?(%__MODULE__{}), do: false

  @doc "True when a live Table lease exists and may accept a `hatchTurtle`."
  @spec can_hatch?(t()) :: boolean()
  def can_hatch?(%__MODULE__{clan: clan, name: name, root: root, class: class})
      when is_pid(class) and is_binary(clan) and is_binary(name) and is_binary(root),
      do: true

  def can_hatch?(%__MODULE__{}), do: false

  @doc "Enter or switch the room clan (`handle_params`)."
  @spec enter_clan(t(), String.t()) :: {t(), [effect()]}
  def enter_clan(%__MODULE__{clan: clan, class: class} = seat, clan) when is_pid(class) do
    {seat, []}
  end

  def enter_clan(%__MODULE__{clan: old_clan, class: old_class} = seat, clan)
      when is_binary(clan) and clan != "" do
    switched? = is_binary(old_clan) and old_clan != clan
    detach = if switched? and is_pid(old_class), do: [{:detach, old_class}], else: []

    next =
      if switched? do
        %{seat | clan: clan, class: nil, pending_keep: nil}
      else
        %{seat | clan: clan}
      end

    {next, detach ++ maybe_join(next)}
  end

  def enter_clan(%__MODULE__{} = seat, _clan), do: {seat, []}

  @doc "Declare a validated journal root or a session-scoped guest seat (`seatHand`)."
  @spec declare_root(t(), String.t()) :: {t(), [effect()]}
  def declare_root(%__MODULE__{root: root, class: class} = seat, root)
      when is_binary(root) and is_pid(class) do
    {seat, [{:drop_self_lamp, root}]}
  end

  def declare_root(%__MODULE__{root: old_root, class: old_class} = seat, root)
      when is_binary(root) and root != "" do
    switched? = is_binary(old_root) and old_root != root
    detach = if switched? and is_pid(old_class), do: [{:detach, old_class}], else: []

    next =
      cond do
        switched? and is_pid(old_class) ->
          %{seat | root: root, class: nil, pending_keep: nil}

        switched? ->
          %{seat | root: root, pending_keep: nil}

        true ->
          %{seat | root: root}
      end

    {next, detach ++ [{:drop_self_lamp, root}] ++ maybe_join(next)}
  end

  def declare_root(%__MODULE__{} = seat, _root), do: {seat, []}

  @doc "Apply a display-name update (`changeName` / `{:setting, :name, _}`)."
  @spec set_name(t(), term()) :: {t(), [effect()]}
  def set_name(%__MODULE__{} = seat, raw_name) do
    case Session.normalize_name(raw_name) do
      nil ->
        {seat, []}

      name when is_pid(seat.class) ->
        {%{seat | name: name}, [{:table_meta, seat.class, {:name, name}}]}

      name ->
        next = %{seat | name: name}
        {next, maybe_join(next)}
    end
  end

  @doc "Attach the joined `Dojo.Table` PID and flush any parked `pending_keep`."
  @spec table_up(t(), pid()) :: {t(), [effect()]}
  def table_up(%__MODULE__{pending_keep: pending} = seat, class) when is_pid(class) do
    flush = if is_binary(pending), do: [{:table_meta, class, {:keep, pending}}], else: []
    next = %{seat | class: class, pending_keep: nil}
    {next, [{:monitor, class}] ++ flush ++ [:sync_shell]}
  end

  @doc "Handle a monitored `Dojo.Table` exit (`{:DOWN, ...}`). Stale PIDs are ignored."
  @spec table_down(t(), pid()) :: {t(), [effect()]}
  def table_down(%__MODULE__{class: pid} = seat, pid) when is_pid(pid) do
    next = %{seat | class: nil}
    {next, maybe_join(next)}
  end

  def table_down(%__MODULE__{} = seat, _other_pid), do: {seat, []}

  @doc "Publish a current keep `work_id` onto the attached Table, or park it until attach."
  @spec park_keep(t(), String.t()) :: {t(), [effect()]}
  def park_keep(%__MODULE__{class: class} = seat, work_id)
      when is_pid(class) and is_binary(work_id) do
    {seat, [{:table_meta, class, {:keep, work_id}}]}
  end

  def park_keep(%__MODULE__{class: nil} = seat, work_id) when is_binary(work_id) do
    {%{seat | pending_keep: work_id}, []}
  end

  def park_keep(%__MODULE__{} = seat, _work_id), do: {seat, []}

  defp maybe_join(%__MODULE__{clan: clan, name: name, root: root, class: nil})
       when is_binary(clan) and is_binary(name) and is_binary(root) do
    [{:join, clan, %Disciple{name: name, action: "active", root: root}}]
  end

  defp maybe_join(%__MODULE__{}), do: []

  defp normalize_binary(val) when is_binary(val) and val != "", do: val
  defp normalize_binary(_), do: nil
end
