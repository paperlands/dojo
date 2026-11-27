defmodule DojoWeb.ShellLive.OuterShell do
  @moduledoc """
  Server-owned selection and cached peer snapshots for the outer code-review surface.

  The selector is `addr`, `view`, `follow_peer`, and `draft_live`:
    * `addr` names the selected subject, even before its first document arrives.
    * `view` chooses `:watch` (current peer), `:recall` (last good), or `:draft`.
    * `follow_peer` permits peer updates outside a draft. Drafts always read updates.
    * `draft_live` couples local draft execution and peer-baseline updates.
      It has no effect outside `:draft`; false freezes both, not the draft text.

  `origin` caches the latest peer turtle; `last_good` caches its latest success.
  `active` routes outer actions; it is not evidence that a peer is present.
  Presence supplies the display name and device root.

  This is not the whole client state machine. CM6 owns the editable draft;
  the outer hook owns local execution and `watch.user_attention` (`peer` or
  `reader`). Attention ownership never changes `follow_peer`. Recovery restores
  selector metadata, not a document, and preserves a matching local draft.

  `observe/2` updates the cached snapshots uniformly. `render_intent/1` decides
  which snapshot to deliver, or holds the current editor island.
  Ownership and transitions: specs/weave/outer-shell.org.
  """

  alias Dojo.Turtle

  defstruct addr: nil,
            name: "friend",
            # Device root of the hand being watched — letters' peer key (id:kc-sign).
            root: nil,
            follow_peer: true,
            active: false,
            origin: nil,
            last_good: nil,
            view: :watch,
            draft_live: true

  # --- Observation: one clause, no branching on view ---

  def observe(%__MODULE__{} = shell, %Turtle{state: :success} = turtle) do
    %{shell | origin: turtle, last_good: turtle}
  end

  def observe(%__MODULE__{} = shell, %Turtle{} = turtle) do
    # error (or any non-success): keep the last good for look-back / baseline
    %{shell | origin: turtle}
  end

  def observe(shell, _), do: shell

  # --- Render intent: {:push, turtle} | :hold ---

  def render_intent(%__MODULE__{view: :recall, last_good: %Turtle{} = good}), do: {:push, good}
  # Hold until a known success arrives for the recall baseline.
  def render_intent(%__MODULE__{view: :recall}), do: :hold
  # Frozen draft holds its current editor baseline.
  def render_intent(%__MODULE__{view: :draft, draft_live: false}), do: :hold
  def render_intent(%__MODULE__{view: :draft, origin: %Turtle{} = origin}), do: {:push, origin}
  def render_intent(%__MODULE__{origin: %Turtle{} = origin}), do: {:push, origin}
  def render_intent(_), do: :hold

  # --- Selection & Recovery: pure constructors and chrome enrichment ---

  @selector_views %{"watch" => :watch, "draft" => :draft, "recall" => :recall}
  @selector_keys [:addr, :view, :draft_live, :follow_peer]

  @doc "Selector keys shared between outerIntent and recovery replies."
  def selector_keys, do: @selector_keys

  @doc "The canonical selector descriptor emitted on outerIntent."
  def selector(%__MODULE__{} = shell), do: Map.take(shell, @selector_keys)

  @doc "The selector plus chrome metadata (name, root) returned on restore/seeWeave replies."
  def chrome_selector(%__MODULE__{} = shell),
    do: Map.take(shell, @selector_keys ++ [:name, :root])

  @doc "The canonical closed selector returned on closeTurtle."
  def closed_selector, do: selector(%__MODULE__{})

  @doc "Select a live peer by presence address, enriching chrome from its presence entry."
  def select_peer(addr, info \\ %{}) when is_binary(addr) and addr != "" do
    enrich(%__MODULE__{addr: addr, active: true, follow_peer: true}, info)
  end

  @doc "Select a durable keep by its room address (read-once, never followed)."
  def select_keep(addr) when is_binary(addr) and addr != "" do
    %__MODULE__{addr: addr, active: true, follow_peer: false}
  end

  @doc """
  Parse a client recovery descriptor into an active selection.
  Returns `{:ok, shell}` or `:error` on malformed descriptors.
  """
  def restore(
        %{
          "addr" => addr,
          "view" => view_name,
          "draft_live" => draft_live,
          "follow_peer" => follow_peer
        } = payload
      )
      when is_binary(addr) and addr != "" and is_boolean(draft_live) and is_boolean(follow_peer) do
    case Map.fetch(@selector_views, view_name) do
      {:ok, view} ->
        shell =
          %__MODULE__{
            addr: addr,
            view: view,
            draft_live: draft_live,
            follow_peer: follow_peer,
            active: true
          }
          |> enrich(%{name: payload["name"], root: payload["root"]})

        {:ok, shell}

      :error ->
        :error
    end
  end

  def restore(_), do: :error

  @doc """
  Enrich chrome metadata (`name`, `root`) from presence or a peer keep event
  without altering selector modes or cached snapshots.
  """
  def enrich(%__MODULE__{} = shell, info) when is_map(info) do
    shell
    |> put_non_empty(:name, Map.get(info, :name))
    |> put_non_empty(:root, Map.get(info, :root))
  end

  def enrich(%__MODULE__{} = shell, _), do: shell

  @doc "Enrich chrome only when `shell` currently selects `addr`."
  def enrich_for(%__MODULE__{addr: addr} = shell, addr, info) when is_binary(addr),
    do: enrich(shell, info)

  def enrich_for(%__MODULE__{} = shell, _addr, _info), do: shell

  defp put_non_empty(shell, field, val) when is_binary(val) and val != "",
    do: Map.put(shell, field, val)

  defp put_non_empty(shell, _field, _val), do: shell

  # --- UI actions: just set the selector ---

  # Drafts start running, including when the peer's code is broken.
  def draft(%__MODULE__{} = shell), do: %{shell | view: :draft, draft_live: true}

  def toggle_draft_live(%__MODULE__{draft_live: draft_live} = shell),
    do: %{shell | draft_live: !draft_live}

  def toggle_follow_peer(%__MODULE__{follow_peer: follow_peer} = shell),
    do: %{shell | follow_peer: !follow_peer}

  def recall(%__MODULE__{last_good: %Turtle{}} = shell), do: %{shell | view: :recall}
  def recall(shell), do: shell

  def watch(%__MODULE__{} = shell), do: %{shell | view: :watch, draft_live: true}

  # --- Queries ---

  def last_time(%__MODULE__{last_good: %Turtle{time: t}}) when is_integer(t), do: t
  def last_time(_), do: 0

  @doc "True when watching and the friend's current code is in error (recall is offered)."
  def errored?(%__MODULE__{view: :watch, origin: %Turtle{state: :error}}), do: true
  def errored?(_), do: false

  @doc """
  Whether to read the peer's latest turtle: peer updates enabled, or any draft.
  A frozen draft still updates the server cache, but holds the visible baseline.
  This does not control whose position guides local attention.
  """
  def wants_updates?(%__MODULE__{follow_peer: true}), do: true
  def wants_updates?(%__MODULE__{view: :draft}), do: true
  def wants_updates?(_), do: false

  @doc "The peer address currently eligible for live follow reads, or nil."
  def active_follow_addr(%__MODULE__{addr: addr} = shell) when is_binary(addr) do
    if wants_updates?(shell), do: addr, else: nil
  end

  def active_follow_addr(_), do: nil

  # seeOuterShell envelope keys — Turtle fields + shell overlay. Client dual:
  # OUTER_SHELL_KEYS / outerShellPayload in hooks/shell/outer-shell-payload.js.
  # Keep both lists in lockstep (outershell_test + outer_shell_payload_test).
  @payload_keys [
    :state,
    :path,
    :commands,
    :attend,
    :diagnostics,
    :source,
    :choices,
    :time,
    :buffer_id,
    :work_id,
    :base_id,
    :addr,
    :origin_name,
    :root,
    :view,
    :draft_live
  ]

  @doc "The seeOuterShell contract (atoms). Dual of JS OUTER_SHELL_KEYS."
  def payload_keys, do: @payload_keys

  @doc """
  Build the seeOuterShell map. One named builder for every server push path.
  Client dual: `outerShellPayload` (same keys; library fills path/attend/buffer_id as null).
  """
  def payload(%Turtle{} = turtle, %__MODULE__{} = shell) do
    turtle
    |> Map.from_struct()
    |> Map.merge(%{
      addr: shell.addr,
      origin_name: shell.name,
      root: shell.root,
      view: shell.view,
      draft_live: shell.draft_live
    })
  end

  @doc """
  The subject address of a keep — the room's own name for it.

  A peer is selected by `reg_key`; a keep is read by id (id:la-fork-pull),
  so its subject wears the door it came from. Never a presence key.
  """
  @spec keep_addr(String.t()) :: String.t()
  defdelegate keep_addr(id), to: DojoWeb.KeepAddress

  @doc "The keep a subject address names — the other half of `keep_addr/1`."
  @spec keep_ref(String.t()) :: String.t() | nil
  defdelegate keep_ref(addr), to: DojoWeb.KeepAddress

  @doc """
  The name a recording of this subject should carry.

  `name` is nil when the subject signed no letters — a keep with no
  `signature_of` for its root (id:kc-sign: absence is named, never guessed).
  A render that `<>`'d it would take the whole LiveView down with it.
  """
  @spec creation_title(String.t() | nil) :: String.t()
  def creation_title(name) when is_binary(name) and name != "",
    do: name <> "'s creation"

  def creation_title(_), do: "a creation"

  # Name the BUMP, never the fields that matter: a field added to the reflect is
  # covered the day it is added and can never mint a second gate (D025 R3).
  @bump %{time: nil, path: nil}

  @doc """
  True when the watcher would learn something beyond a `{time, path}` bump
  (matches client `_lastReflectChange`).
  """
  def reflect_changed?(%Turtle{} = prev, %Turtle{} = new),
    do: struct(prev, @bump) != struct(new, @bump)

  def reflect_changed?(_prev, _new), do: true
end
