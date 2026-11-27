defmodule DojoWeb.ShellLive do
  use DojoWeb, :live_shell
  require Logger
  alias DojoWeb.KeepAddress
  alias DojoWeb.Session
  alias DojoWeb.ShellLive.FollowLane
  alias DojoWeb.ShellLive.OuterShell
  alias DojoWeb.ShellLive.RoomCensus
  import DojoWeb.SVGComponents
  import DojoWeb.RiverComponent

  @moduledoc """
  Room LiveView: wires presence (`RoomCensus`), peer code review (`OuterShell` +
  `FollowLane`), Nerve relay, and Keep delivery.
  """

  # Suppress Phoenix HEEx debug attrs on morph nodes (lvdx-9).
  @debug_heex_annotations false
  @debug_attributes false

  # Never call Mix.env/0 at runtime — releases ship without Mix.
  defp local_network?, do: Application.get_env(:dojo, :discovery) == :local

  def mount(_params, _session, socket) do
    {:ok,
     socket
     |> assign(
       label: nil,
       clan: nil,
       root: nil,
       outershell: %OuterShell{},
       class: nil,
       pending_keep: nil,
       disciples: %{},
       lanterns: [],
       visible_disciples: MapSet.new()
     )}
  end

  def handle_params(params, _url, socket) do
    clan = params["clan"] || "PaperLand"

    if connected?(socket) do
      Dojo.PubSub.subscribe("dojo:hotspot")
      Dojo.Nerve.subscribe(clan)
    end

    {:noreply,
     socket
     |> seat_keep(params["addr"])
     |> unfurl(params["addr"], clan)
     |> join_clan(clan)
     |> sync_session()}
  end

  # Shared link seats its keep directly; a tombstone opens as an empty document.
  defp seat_keep(socket, "/keeps/" <> _ = addr) do
    if OuterShell.keep_ref(addr) do
      socket
      |> assign(:outershell, OuterShell.select_keep(addr))
      |> read_keep()
    else
      socket
    end
  end

  defp seat_keep(socket, _addr), do: socket

  # Dead-render OpenGraph card for crawlers (PK read; PNG size from first 24 bytes).
  defp unfurl(socket, addr, clan) when is_binary(addr) do
    with false <- connected?(socket),
         ref when is_binary(ref) <- KeepAddress.keep_ref(addr),
         {:ok, card} <- Dojo.Keep.card(ref) do
      meta = DojoWeb.KeepMeta.for(card, KeepAddress.origin(socket), clan: clan)

      assign(socket,
        page_title: meta.title,
        keep_meta: meta.meta,
        keep_canonical: meta.canonical
      )
    else
      _ -> socket
    end
  end

  defp unfurl(socket, _addr, _clan), do: socket

  defp join_clan(socket, clan) do
    self_root = socket.assigns[:root]

    socket
    |> assign(clan: clan)
    |> start_async(:list_disciples, fn -> Dojo.Class.list_disciples("shell:" <> clan) end)
    # Room lanterns minus self (id:ks-light, id:ks-delta); re-filtered on seatHand.
    |> start_async(:load_lanterns, fn -> Dojo.Keep.latest(clan, of: :root, except: self_root) end)
  end

  defp sync_session(%{assigns: %{session: %Session{name: name}, clan: clan, root: root}} = socket)
       when is_binary(name) and is_binary(clan) and is_binary(root) do
    parent = self()

    start_async(socket, :join_disciples, fn ->
      Dojo.Class.join!(parent, "shell:" <> clan, %Dojo.Disciple{
        name: name,
        action: "active",
        root: root
      })
    end)
  end

  defp sync_session(socket) do
    socket
  end

  def handle_async(:list_disciples, {:ok, disciples}, %{assigns: %{clan: clan}} = socket) do
    Dojo.Class.listen("shell:" <> clan)
    socket = assign(socket, :disciples, disciples)
    {:noreply, apply_selection(socket)}
  end

  def handle_async(:list_disciples, {:exit, reason}, socket) do
    Logger.error("[LC:ShellLive] disciples load failed: #{inspect(reason)}")
    {:noreply, socket}
  end

  def handle_async(:load_lanterns, {:ok, {lanterns, _cursor}}, socket) do
    merged =
      lanterns
      |> RoomCensus.merge_lamps(socket.assigns.lanterns)
      |> RoomCensus.without_root(socket.assigns[:root])

    {:noreply, assign(socket, :lanterns, merged)}
  end

  def handle_async(:load_lanterns, {:exit, reason}, socket) do
    Logger.error("[LC:ShellLive] lanterns load failed: #{inspect(reason)}")
    {:noreply, socket}
  end

  # Coalesced single-root wake for :keep_shared and :leave.
  def handle_async({:keep_wake, root}, {:ok, {:ok, lamp, live}}, socket) do
    if root == socket.assigns[:root] do
      {:noreply, socket}
    else
      {:noreply, socket |> put_lantern(lamp) |> apply_live_keep(live)}
    end
  end

  def handle_async({:keep_wake, _root}, {:ok, :none}, socket), do: {:noreply, socket}
  def handle_async({:keep_wake, _root}, {:exit, _reason}, socket), do: {:noreply, socket}

  def handle_async(:keep_open, {:ok, {:ok, keep}}, socket) do
    {:noreply, open_keep(socket, keep)}
  end

  def handle_async(:keep_open, {:exit, reason}, socket) do
    Logger.error("[LC:ShellLive] keep read failed: #{inspect(reason)}")
    {:noreply, socket}
  end

  def handle_async(:keep_open, _answer, socket), do: {:noreply, socket}

  def handle_async(:join_disciples, {:ok, class}, %{assigns: %{clan: _clan}} = socket) do
    Process.monitor(class)

    socket =
      case socket.assigns[:pending_keep] do
        work_id when is_binary(work_id) ->
          Dojo.Table.change_meta(class, {:keep, work_id})
          assign(socket, :pending_keep, nil)

        _ ->
          socket
      end

    # Table is ready; ask the client to publish CURRENT once.
    {:noreply, socket |> assign(:class, class) |> push_event("syncShell", %{})}
  end

  def handle_async(:join_disciples, {:exit, reason}, socket) do
    Logger.error("[LC:ShellLive] disciples join failed: #{inspect(reason)}")
    {:noreply, socket}
  end

  def handle_async(:pull_visible, {:ok, metadata}, socket),
    do: apply_weather_batch(socket, metadata)

  def handle_async(:pull_visible, {:exit, _reason}, socket), do: {:noreply, socket}

  def handle_async({:hydrate_path, _reg_key}, {:ok, metadata}, socket),
    do: apply_weather_batch(socket, metadata)

  def handle_async({:hydrate_path, _reg_key}, {:exit, _reason}, socket), do: {:noreply, socket}

  def handle_async(:follow_code, {:ok, result}, socket) do
    active = OuterShell.active_follow_addr(socket.assigns.outershell)
    {:noreply, step_follow(socket, &FollowLane.finish(&1, result, active))}
  end

  def handle_async(:follow_code, {:exit, reason}, socket) do
    active = OuterShell.active_follow_addr(socket.assigns.outershell)
    {:noreply, step_follow(socket, &FollowLane.failed(&1, reason, active))}
  end

  defp apply_weather_batch(socket, metadata) do
    case RoomCensus.put_weather_batch(socket.assigns.disciples, metadata) do
      {:changed, disciples} -> {:noreply, assign(socket, :disciples, disciples)}
      :unchanged -> {:noreply, socket}
    end
  end

  # --- FollowLane effect interpreter ---

  defp follow_lane(socket),
    do: FollowLane.new(socket.assigns[:follow_gen], socket.assigns[:follow_read])

  defp step_follow(socket, fun) do
    before = follow_lane(socket)
    {after_lane, effects} = fun.(before)

    socket =
      if after_lane == before,
        do: socket,
        else: assign(socket, follow_gen: after_lane.gen, follow_read: after_lane.slot)

    Enum.reduce(effects, socket, &run_follow_effect/2)
  end

  defp run_follow_effect({:apply_turtle, turtle}, socket), do: apply_follow(turtle, socket)

  defp run_follow_effect({:start_read, gen, addr, attempt}, socket) do
    case socket.assigns.disciples[addr] do
      %{} = disciple ->
        address = Dojo.Disciple.table_address(disciple)

        start_async(socket, :follow_code, fn ->
          read_table_hatch(gen, addr, attempt, address)
        end)

      _ ->
        assign(socket, :follow_read, nil)
    end
  end

  defp run_follow_effect({:cancel_read, reason}, socket),
    do: cancel_async(socket, :follow_code, reason)

  defp run_follow_effect({:start_timer, delay, gen, addr, attempt}, socket) do
    timer = :erlang.start_timer(delay, self(), :follow_retry)
    lane = FollowLane.arm_retry(follow_lane(socket), gen, addr, attempt, timer)
    assign(socket, :follow_read, lane.slot)
  end

  defp run_follow_effect({:cancel_timer, timer}, socket) do
    :erlang.cancel_timer(timer)
    socket
  end

  defp run_follow_effect({:exhausted, gen, addr, attempt, reason}, socket) do
    Logger.warning(
      "follow_code exhausted addr=#{addr} gen=#{gen} attempts=#{attempt} reason=#{inspect(reason, limit: 10, printable_limit: 200)}"
    )

    socket
  end

  defp read_table_hatch(gen, addr, attempt, address) do
    {gen, addr, attempt, follow_outcome(Dojo.Table.last(address, :hatch))}
  rescue
    e -> {gen, addr, attempt, {:error, Exception.message(e)}}
  catch
    kind, reason -> {gen, addr, attempt, {:error, {kind, reason}}}
  end

  defp follow_outcome(nil), do: :empty
  defp follow_outcome(%Dojo.Turtle{} = turtle), do: {:turtle, turtle}
  defp follow_outcome(other), do: {:error, {:unexpected, other}}

  defp demand_follow(socket, addr) do
    active = OuterShell.active_follow_addr(socket.assigns.outershell)
    step_follow(socket, &FollowLane.demand(&1, addr, active))
  end

  defp retire_follow_read(socket, reason), do: step_follow(socket, &FollowLane.retire(&1, reason))

  defp bump_follow(socket), do: step_follow(socket, &FollowLane.bump/1)

  # Selector metadata for client recovery, never a document.
  defp push_intent(socket) do
    push_event(socket, "outerIntent", OuterShell.selector(socket.assigns.outershell))
  end

  # Presence enriches a retained selection without changing its selector.
  defp apply_selection(
         %{assigns: %{outershell: %OuterShell{addr: addr, origin: nil} = shell, disciples: dis}} =
           socket
       )
       when is_binary(addr) do
    case dis[addr] do
      %{} = disciple ->
        shell = %{OuterShell.enrich(shell, disciple) | active: true}
        socket = assign(socket, :outershell, shell)

        if OuterShell.wants_updates?(shell), do: fetch_watch(socket, addr), else: socket

      _ ->
        socket
    end
  end

  defp apply_selection(socket), do: socket

  defp apply_follow(turtle, socket) do
    prev = socket.assigns.outershell.origin
    shell = OuterShell.observe(socket.assigns.outershell, turtle)
    socket = assign(socket, :outershell, shell)

    # Suppress only `{time, path}` bumps (D025 R3).
    if OuterShell.reflect_changed?(prev, turtle) do
      case OuterShell.render_intent(shell) do
        {:push, source} ->
          push_event(socket, "seeOuterShell", OuterShell.payload(source, shell))

        :hold ->
          socket
      end
    else
      socket
    end
  end

  # Read-only projection of Tracker + Table meta, transitioned through RoomCensus.

  def handle_info(
        {:join, "class:shell" <> _, disciple},
        %{assigns: %{disciples: d}} = socket
      ) do
    reg_key = Dojo.Disciple.reg_key(disciple)
    {disciples, merged} = RoomCensus.put_hand(d, reg_key, disciple)

    socket =
      socket
      |> assign(:disciples, disciples)
      |> update(:outershell, &OuterShell.enrich_for(&1, reg_key, merged))

    if socket.assigns.outershell.addr == reg_key,
      do: {:noreply, apply_selection(socket)},
      else: {:noreply, socket}
  end

  def handle_info(
        {:leave, "class:shell" <> _, %{phx_ref: ref} = disciple},
        %{assigns: %{disciples: d}} = socket
      ) do
    reg_key = Dojo.Disciple.reg_key(disciple)

    case RoomCensus.drop_hand(d, reg_key, ref) do
      {:dropped, disciples, leaving} ->
        {:noreply, socket |> assign(:disciples, disciples) |> relight(leaving)}

      :stale ->
        {:noreply, socket}
    end
  end

  def handle_info({Dojo.PubSub, :hatch, {reg_key, {Dojo.Turtle, meta}}}, socket) do
    {:noreply,
     socket
     |> update_visible_meta(reg_key, meta)
     |> push_attend(reg_key, meta)
     |> maybe_follow_code(reg_key, meta[:time])}
  end

  def handle_info(
        {Dojo.PubSub, :hatch_version, %{reg_key: reg_key} = version},
        socket
      ) do
    {:noreply, apply_hatch_version(socket, reg_key, version[:time], version[:state])}
  end

  # Legacy 3-tuple from older nodes during rolling deploy.
  def handle_info(
        {Dojo.PubSub, :hatch_version, {reg_key, time, state}},
        socket
      ) do
    {:noreply, apply_hatch_version(socket, reg_key, time, state)}
  end

  # Wake hint after commit (D074/D077): verify via one coalesced async SQLite read.
  def handle_info(
        {Dojo.PubSub, :keep_shared, %{root: root, work: work, id: id} = event},
        socket
      )
      when is_binary(root) and is_binary(work) and is_binary(id) do
    {:noreply, wake_keep(socket, root, event[:name], event)}
  end

  def handle_info({Dojo.Controls, command, arg}, socket) do
    {:noreply, socket |> push_event("writeShell", %{"command" => command, "args" => arg})}
  end

  def handle_info({Dojo.PubSub, :hotspot_changed, status}, socket) do
    send_update(DojoWeb.HotspotLive, id: "hotspot", hotspot_status: status)
    {:noreply, socket}
  end

  def handle_info({:DOWN, _ref, :process, pid, _reason}, %{assigns: %{class: pid}} = socket) do
    {:noreply, socket |> assign(:class, nil) |> sync_session()}
  end

  # Stale monitor from a previous hand's Table unseated during seatHand.
  def handle_info({:DOWN, _ref, :process, _pid, _reason}, socket), do: {:noreply, socket}

  def handle_info({:setting, key, value}, socket) do
    socket = Session.apply_setting(socket, key, value)
    socket = if is_nil(socket.assigns[:class]), do: sync_session(socket), else: socket
    {:noreply, socket}
  end

  def handle_info({:timeout, timer, :follow_retry}, socket) do
    active = OuterShell.active_follow_addr(socket.assigns.outershell)
    {:noreply, step_follow(socket, &FollowLane.timeout(&1, timer, active))}
  end

  # --- OuterShell LiveComponent messages ---

  def handle_info({:outer_shell, :toggle_follow_peer}, socket) do
    socket =
      socket
      |> update(:outershell, &OuterShell.toggle_follow_peer/1)
      |> push_intent()

    # Resuming an idle watch reads CURRENT now, not at the next hatch.
    socket =
      cond do
        socket.assigns.outershell.follow_peer -> fetch_latest(socket)
        OuterShell.wants_updates?(socket.assigns.outershell) -> socket
        true -> retire_follow_read(socket, :paused)
      end

    {:noreply, socket}
  end

  def handle_info({:outer_shell, :recall}, socket) do
    {:noreply, apply_outer_view(socket, OuterShell.recall(socket.assigns.outershell))}
  end

  def handle_info({:outer_shell, :watch}, socket) do
    {:noreply, apply_outer_view(socket, OuterShell.watch(socket.assigns.outershell))}
  end

  def handle_info({:outer_shell, :toggle_draft_live}, socket) do
    shell = OuterShell.toggle_draft_live(socket.assigns.outershell)
    live = shell.view == :draft and shell.draft_live

    socket =
      socket
      |> apply_outer_view(shell)
      |> push_event("outerLive", %{live: live})

    # Going live: pull their freshest code so the diff baseline (and your running
    # draft's reference) is current right away, not at the next hatch.
    {:noreply, if(live, do: fetch_latest(socket), else: socket)}
  end

  # --- Nerve signal relay ---

  def handle_info({Dojo.PubSub, :nerve, signal}, socket) do
    ref =
      case RoomCensus.find_reg_key(socket.assigns.disciples, signal.source) do
        nil -> nil
        key -> %{key: key}
      end

    {:noreply, push_event(socket, "nerveIncoming", Map.put(signal, :ref, ref))}
  end

  def handle_info(event, socket) do
    IO.inspect(event, label: "pokemon catch event")

    {:noreply, socket}
  end

  # Validate journal root at the door; idempotent on reconnect, unseats old Table on newHand.
  def handle_event("seatHand", %{"root" => root}, socket) do
    if Dojo.Keep.minted?(root) do
      {:noreply, seat_hand(socket, root)}
    else
      {:noreply, socket}
    end
  end

  def handle_event("seatHand", _payload, socket), do: {:noreply, socket}

  def handle_event(
        "changeName",
        %{"value" => name},
        %{assigns: %{class: class}} = socket
      ) do
    if is_pid(class), do: Dojo.Table.change_meta(class, {:name, name})
    send(self(), {:setting, :name, name})
    {:noreply, socket}
  end

  def handle_event(
        "hatchTurtle",
        %{"state" => _state} = payload,
        %{assigns: %{class: class, clan: clan, root: root, session: %Session{name: name}}} =
          socket
      )
      when is_pid(class) and is_binary(name) and is_binary(root) do
    Dojo.Turtle.reflect(payload, %{
      topic: :hatch,
      class: class,
      node: node(),
      id: root,
      clan: clan
    })

    {:noreply, socket}
  end

  def handle_event(
        "hatchTurtle",
        %{"commands" => _commands},
        socket
      ) do
    {:noreply, socket}
  end

  # Unready or partial reflect: syncShell will read CURRENT once the Table stands.
  def handle_event("hatchTurtle", _payload, socket), do: {:noreply, socket}

  # Install recovery selection before presence; enrichment/fetch lands once the peer is known.
  def handle_event("restoreShell", payload, socket) when is_map(payload) do
    case OuterShell.restore(payload) do
      {:ok, shell} ->
        socket =
          socket
          |> assign(:outershell, shell)
          |> bump_follow()
          |> push_intent()
          |> apply_selection()
          |> read_keep()

        {:reply, OuterShell.chrome_selector(socket.assigns.outershell), socket}

      :error ->
        {:noreply, socket}
    end
  end

  def handle_event("restoreShell", _payload, socket), do: {:noreply, socket}

  # Install selection before reading; an empty Table waits for the peer's next hatch.
  def handle_event(
        "seeTurtle",
        %{"addr" => addr},
        %{assigns: %{disciples: dis}} = socket
      )
      when is_binary(addr) do
    case dis[addr] do
      %{} = disciple ->
        socket =
          socket
          |> assign(:outershell, OuterShell.select_peer(addr, disciple))
          |> bump_follow()
          |> push_intent()

        {:noreply, fetch_watch(socket, addr)}

      _ ->
        {:noreply, socket}
    end
  end

  # Weave open is client-local (lvdx-5); only update chrome assigns, never re-push seeOuterShell.
  def handle_event(
        "seeWeave",
        %{"addr" => addr, "name" => name, "source" => source} = payload,
        socket
      )
      when is_binary(addr) and is_binary(source) do
    turtle = %Dojo.Turtle{
      state: :success,
      source: source,
      commands: payload["commands"] || [],
      diagnostics: payload["diagnostics"] || [],
      time: payload["ts"]
    }

    outershell =
      OuterShell.observe(
        %OuterShell{addr: addr, active: true, name: name, follow_peer: false},
        turtle
      )

    socket =
      socket
      |> assign(:outershell, outershell)
      |> bump_follow()
      |> push_intent()

    {:reply, OuterShell.chrome_selector(outershell), socket}
  end

  # Empty seeTurtle = server-initiated close (client has not run local cleanup).
  def handle_event("seeTurtle", _, socket) do
    {:noreply, reset_outershell(socket, notify: true)}
  end

  # Client already ran cleanup; reply with the canonical closed selector.
  def handle_event("closeTurtle", _, socket) do
    socket = reset_outershell(socket)
    {:reply, OuterShell.closed_selector(), socket}
  end

  # A draft names its subject (O1); on mismatch re-assert the selector to retire ghosts.
  def handle_event("outerDraft", %{"addr" => addr}, socket)
      when is_binary(addr) and addr != "" do
    %{addr: selected} = socket.assigns.outershell

    if is_binary(selected) and selected != "" and selected == addr do
      shell = OuterShell.draft(socket.assigns.outershell)

      {:noreply,
       socket
       |> assign(:outershell, shell)
       |> push_intent()
       |> push_event("outerLive", %{live: shell.view == :draft and shell.draft_live})}
    else
      {:noreply, push_intent(socket)}
    end
  end

  def handle_event("outerDraft", _payload, socket), do: {:noreply, socket}

  # Windowed viewport pull: fetch hatch meta only for newly visible hands (D003).
  def handle_event(
        "seeDisciples",
        %{"visible_disciples" => visible_names},
        %{assigns: %{disciples: dis, visible_disciples: old_visible}} = socket
      ) do
    case RoomCensus.viewport(old_visible, visible_names) do
      :unchanged ->
        {:noreply, socket}

      {:changed, new_visible, newly_entered} ->
        socket = assign(socket, visible_disciples: new_visible)

        if MapSet.size(newly_entered) > 0 do
          {:noreply,
           start_async(socket, :pull_visible, fn -> pull_metadata(dis, newly_entered) end)}
        else
          {:noreply, socket}
        end
    end
  end

  # Client `ts` rides untouched; Nerve annotates received_at (gw-t-clock).
  def handle_event("nerveGlobal", %{"target" => target, "body" => body} = params, socket) do
    %{assigns: %{clan: clan, root: root}} = socket
    if is_binary(root), do: Dojo.Nerve.chat(clan, root, target, body, params["ts"])
    {:noreply, socket}
  end

  # Silence when unready is not an answer: the entry stays kept locally.
  def handle_event(
        "keep",
        payload,
        %{assigns: %{clan: clan, session: %Session{name: name}}} = socket
      )
      when is_binary(clan) and is_binary(name) and is_map(payload) do
    reply = Dojo.Keep.receive(payload, clan: clan, name: name)

    {:reply, reply, publish_latest_keep(socket, reply, payload)}
  end

  def handle_event("keep", _payload, socket), do: {:noreply, socket}

  # pokemon clause
  def handle_event(
        e,
        p,
        socket
      ) do
    IO.inspect("pokemon handle event: " <> e)
    IO.inspect(p, label: "pokemon params")

    {:noreply, socket}
  end

  # pokemon clause
  def handle_call(
        _e,
        p,
        socket
      ) do
    IO.inspect(p, label: "pokemon params")

    {:noreply, socket}
  end

  defp pull_metadata(disciples, reg_keys) do
    Enum.reduce(reg_keys, %{}, fn reg_key, acc ->
      case pull_one_meta(disciples, reg_key) do
        %{} = meta -> Map.put(acc, reg_key, meta)
        nil -> acc
      end
    end)
  end

  defp pull_one_meta(disciples, reg_key) do
    with %{node: _} = disciple <- disciples[reg_key],
         %{path: _, state: _, time: _} = meta <-
           Dojo.Table.last_meta(Dojo.Disciple.table_address(disciple), :hatch) do
      meta
    else
      _ -> nil
    end
  end

  defp update_visible_meta(socket, reg_key, meta) do
    if MapSet.member?(socket.assigns.visible_disciples, reg_key) do
      case RoomCensus.put_weather(socket.assigns.disciples, reg_key, meta) do
        {:changed, disciples, _} -> assign(socket, :disciples, disciples)
        :unchanged -> socket
      end
    else
      socket
    end
  end

  defp apply_hatch_version(socket, reg_key, time, state) do
    socket
    |> update_visible_version(reg_key, time, state)
    |> maybe_follow_code(reg_key, time)
  end

  defp update_visible_version(socket, reg_key, time, state) do
    if MapSet.member?(socket.assigns.visible_disciples, reg_key) do
      apply_visible_version(socket, reg_key, time, state)
    else
      socket
    end
  end

  defp apply_visible_version(socket, reg_key, time, state) do
    case RoomCensus.put_weather(
           socket.assigns.disciples,
           reg_key,
           %{time: time, state: state},
           bump_path?: true
         ) do
      {:changed, disciples, %{needs_path?: true}} ->
        socket
        |> assign(:disciples, disciples)
        |> start_async({:hydrate_path, reg_key}, fn -> pull_metadata(disciples, [reg_key]) end)

      {:changed, disciples, _} ->
        assign(socket, :disciples, disciples)

      :unchanged ->
        socket
    end
  end

  # Forward attention directly from hatch meta — no time gate (second-resolution
  # drops sub-second moves) and no :node check (keeps self-watch working).
  defp push_attend(socket, reg_key, %{attend: attend}) when not is_nil(attend) do
    outershell = socket.assigns.outershell

    if outershell.addr == reg_key and OuterShell.wants_updates?(outershell) do
      push_event(socket, "outerAttend", %{addr: reg_key, attend: attend})
    else
      socket
    end
  end

  defp push_attend(socket, _reg_key, _meta), do: socket

  defp maybe_follow_code(socket, reg_key, time) do
    %{outershell: outershell, disciples: dis} = socket.assigns

    if OuterShell.wants_updates?(outershell) and outershell.addr == reg_key and
         not is_nil(dis[reg_key][:node]) and (time || 0) > OuterShell.last_time(outershell) do
      demand_follow(socket, reg_key)
    else
      socket
    end
  end

  # Bypass the time gate on go-live/resume so the baseline jumps to CURRENT immediately.
  defp fetch_latest(socket), do: fetch_watch(socket, socket.assigns.outershell.addr)

  defp fetch_watch(socket, addr) when is_binary(addr), do: demand_follow(socket, addr)
  defp fetch_watch(socket, _addr), do: socket

  # Reset chrome assigns and retire in-flight follow reads. Client owns canvas
  # cleanup; pass `notify: true` only when the server initiated the close.
  defp reset_outershell(socket, opts \\ []) do
    socket =
      socket
      |> assign(:outershell, %OuterShell{})
      |> bump_follow()
      |> push_intent()

    if opts[:notify], do: push_event(socket, "outerClose", %{}), else: socket
  end

  # A keep subject is read once by id, never followed (id:la-fork-pull).
  defp read_keep(%{assigns: %{outershell: %OuterShell{addr: addr}}} = socket)
       when is_binary(addr) do
    case OuterShell.keep_ref(addr) do
      ref when is_binary(ref) -> start_async(socket, :keep_open, fn -> Dojo.Keep.get(ref) end)
      _ -> socket
    end
  end

  defp read_keep(socket), do: socket

  # Drop stale completions after a selection change; tombstones open empty.
  defp open_keep(%{assigns: %{outershell: %OuterShell{addr: addr}}} = socket, keep) do
    if addr == OuterShell.keep_addr(keep.id), do: observe_keep(socket, keep), else: socket
  end

  defp observe_keep(socket, keep) do
    root = Dojo.Keep.root_of(keep.message)
    turtle = %Dojo.Turtle{state: :success, source: keep.source || "", time: keep.at}

    shell = %OuterShell{
      addr: OuterShell.keep_addr(keep.id),
      active: true,
      name: Dojo.Keep.letters(keep.message, root),
      root: root,
      follow_peer: false
    }

    apply_outer_view(socket, OuterShell.observe(shell, turtle))
  end

  defp apply_outer_view(socket, %OuterShell{} = shell) do
    socket =
      socket
      |> assign(:outershell, shell)
      |> bump_follow()
      |> push_intent()

    case OuterShell.render_intent(shell) do
      {:push, source} -> push_event(socket, "seeOuterShell", OuterShell.payload(source, shell))
      :hold -> socket
    end
  end

  defp seat_hand(%{assigns: %{root: root, class: class}} = socket, root) when is_pid(class) do
    assign(socket, :lanterns, RoomCensus.without_root(socket.assigns.lanterns, root))
  end

  defp seat_hand(%{assigns: %{root: old_root, class: old_class}} = socket, root) do
    switched? = is_binary(old_root) and old_root != root

    socket =
      if switched? and is_pid(old_class) do
        Dojo.Table.remove_watcher(old_class, self())
        assign(socket, class: nil, pending_keep: nil)
      else
        if switched?, do: assign(socket, :pending_keep, nil), else: socket
      end

    socket
    |> assign(root: root, lanterns: RoomCensus.without_root(socket.assigns.lanterns, root))
    |> sync_session()
  end

  # Presence :keep carries the work id (target || id). `current: false` skips
  # live presence/focus updates while still admitting and broadcasting the wake.
  defp publish_latest_keep(socket, %{why: _}, _payload), do: socket

  defp publish_latest_keep(
         %{assigns: %{class: class, clan: clan, session: %Session{name: name}}} = socket,
         %{id: id, target: target},
         payload
       )
       when is_binary(id) do
    work_id = target || id
    current? = payload["current"] != false

    socket =
      cond do
        not current? ->
          socket

        is_pid(class) ->
          Dojo.Table.change_meta(class, {:keep, work_id})
          socket

        true ->
          assign(socket, :pending_keep, work_id)
      end

    broadcast_keep_shared(clan, payload, name, work_id, id, current?)
    socket
  end

  defp publish_latest_keep(socket, _, _), do: socket

  defp broadcast_keep_shared(clan, payload, name, work_id, id, current?)
       when is_binary(clan) do
    case Dojo.Keep.root_of(payload["message"]) do
      root when is_binary(root) ->
        Dojo.PubSub.publish(
          %{
            root: root,
            work: work_id,
            id: id,
            name: name,
            reg_key: "class:shell:#{clan}:#{root}",
            current: current?
          },
          :keep_shared,
          "class:shell:" <> clan
        )

      _ ->
        :ok
    end
  end

  defp broadcast_keep_shared(_clan, _payload, _name, _work_id, _id, _current?), do: :ok

  # One coalesced async wake per root for both :keep_shared and :leave.
  defp wake_keep(%{assigns: %{clan: clan, root: self_root}} = socket, root, name, live_event)
       when is_binary(clan) and is_binary(root) do
    if root == self_root or not Dojo.Keep.minted?(root) do
      socket
    else
      start_async(socket, {:keep_wake, root}, fn ->
        read_keep_wake(clan, root, self_root, name, live_event)
      end)
    end
  end

  defp wake_keep(socket, _root, _name, _live_event), do: socket

  defp read_keep_wake(clan, root, self_root, name, live_event) do
    case Dojo.Keep.latest(clan, of: :root, root: root, except: self_root, n: 1) do
      {[lamp | _], _} ->
        {:ok, RoomCensus.put_name(lamp, name), verify_live_keep(live_event, clan, root, name)}

      _ ->
        :none
    end
  end

  defp verify_live_keep(%{current: false}, _clan, _root, _name), do: nil

  defp verify_live_keep(%{work: work, id: id} = event, clan, root, name)
       when is_binary(work) and is_binary(id) do
    if Dojo.Keep.owner_of(work) == root do
      %{
        reg_key: event[:reg_key] || "class:shell:#{clan}:#{root}",
        root: root,
        work: work,
        id: id,
        name: name
      }
    end
  end

  defp verify_live_keep(_event, _clan, _root, _name), do: nil

  defp apply_live_keep(socket, nil), do: socket

  defp apply_live_keep(
         %{assigns: %{disciples: dis, outershell: outershell}} = socket,
         %{reg_key: reg_key, root: root, work: work, id: id, name: name}
       ) do
    socket =
      case RoomCensus.attach_keep(dis, reg_key, root, work) do
        {:changed, disciples} -> assign(socket, :disciples, disciples)
        :unchanged -> socket
      end

    push_peer_keep(socket, outershell, reg_key, root, work, id, name)
  end

  defp push_peer_keep(
         socket,
         %OuterShell{active: true, addr: reg_key},
         reg_key,
         root,
         work,
         id,
         name
       ) do
    socket
    |> update(:outershell, &OuterShell.enrich_for(&1, reg_key, %{root: root, name: name}))
    |> push_event("peerKeep", %{addr: reg_key, root: root, work: work, id: id, name: name})
  end

  defp push_peer_keep(socket, _outershell, _reg_key, _root, _work, _id, _name), do: socket

  # A departed hand leaves its clan-scoped lamp (id:ks-delta, id:ks-name).
  defp relight(socket, %{root: root} = leaving) when is_binary(root),
    do: wake_keep(socket, root, Map.get(leaving, :name), nil)

  defp relight(socket, _leaving), do: socket

  defp put_lantern(%{assigns: %{lanterns: lanterns}} = socket, lamp) do
    assign(socket, :lanterns, RoomCensus.put_lamp(lanterns, lamp))
  end

  def slider(assigns) do
    ~H"""
    <div
      id="slider"
      class="absolute hidden w-2/3 max-w-xs transition-opacity duration-300 ease-in-out opacity-50 group hover:opacity-100 group-hover:block"
    >
      <div class="flex items-center space-x-3">
        <!-- Value Display -->
        <div class="w-4 mr-4 -ml-4 text-left">
          <span class="font-mono text-sm text-primary-content">
            -360
          </span>
        </div>
        <!-- Slider Track -->
        <div class="relative flex-grow h-2 overflow-hidden rounded-full bg-amber-900/60">
          <!-- Gear Background -->
          <div class="absolute inset-y-0 left-0 w-full opacity-50 pointer-events-none bg-gradient-to-r from-amber-700/30 to-amber-600/30">
          </div>
          <!-- Slider Fill -->
          <div
            class="absolute inset-y-0 left-0 transition-all duration-300 ease-out rounded-full bg-amber-600"
            style={"width: #{@slider_value}%"}
          >
          </div>
          <!-- Slider Thumb -->
          <div
            id="slider-thumb"
            phx-hook="Draggables"
            class="absolute w-6 h-6 transition-transform duration-300 transform  -translate-x-1/2 -translate-y-1/2 border-2 rounded-full cursor-pointer top-1/2 bg-amber-900 border-amber-600 hover:scale-110 active:scale-125"
            style={"left: #{@slider_value}%"}
          >
            <!-- Inner Gear Detail -->
            <svg
              class="absolute inset-0 w-full h-full opacity-50 text-amber-400"
              viewBox="0 0 24 24"
              fill="currentColor"
            >
              <path d="M12 15C13.6569 15 15 13.6569 15 12C15 10.3431 13.6569 9 12 9C10.3431 9 9 10.3431 9 12C9 13.6569 10.3431 15 12 15Z" />
              <path d="M12 3C11.175 3 10.5 3.675 10.5 4.5V4.71094C10.5 5.32494 10.074 5.86494 9.48901 6.05994C9.33001 6.11394 9.17397 6.17397 9.01697 6.23397C8.43897 6.47797 7.76901 6.35191 7.34001 5.92191L7.17999 5.76205C6.60999 5.19205 5.69498 5.19205 5.12598 5.76105L4.76562 6.12109C4.19563 6.69109 4.19563 7.60595 4.76562 8.17595L4.92603 8.33594C5.35703 8.76494 5.48292 9.43494 5.23792 10.0129C5.17792 10.1699 5.11897 10.326 5.06397 10.486C4.86897 11.071 4.32897 11.4961 3.71497 11.4961H3.5C2.675 11.4961 2 12.1721 2 12.9971C2 13.8221 2.675 14.4971 3.5 14.4971H3.71094C4.32494 14.4971 4.86494 14.923 5.05994 15.508C5.11394 15.667 5.17397 15.8231 5.23397 15.9801C5.47797 16.5581 5.35191 17.228 4.92191 17.657L4.76205 17.817C4.19205 18.387 4.19205 19.302 4.76205 19.871L5.12207 20.231C5.69207 20.801 6.60693 20.801 7.17693 20.231L7.33691 20.071C7.76591 19.64 8.43592 19.514 9.01392 19.759C9.17092 19.819 9.32703 19.878 9.48703 19.933C10.072 20.128 10.4971 20.668 10.4971 21.282V21.4971C10.4971 22.3221 11.1731 22.9971 11.9981 22.9971C12.8231 22.9971 13.4981 22.3221 13.4981 21.4971V21.2861C13.4981 20.6721 13.924 20.1321 14.509 19.9371C14.668 19.8831 14.824 19.8231 14.981 19.7631C15.559 19.5191 16.229 19.6451 16.658 20.0751L16.818 20.2349C17.388 20.8049 18.303 20.8049 18.872 20.2349L19.232 19.8749C19.802 19.3049 19.802 18.39 19.232 17.82L19.072 17.66C18.641 17.231 18.515 16.561 18.76 15.983C18.82 15.826 18.879 15.67 18.934 15.51C19.129 14.925 19.669 14.5 20.283 14.5H20.4981C21.3231 14.5 21.9981 13.825 21.9981 13C21.9981 12.175 21.3231 11.5 20.4981 11.5H20.2871C19.6731 11.5 19.1331 11.074 18.9381 10.489C18.8841 10.33 18.8241 10.174 18.7641 10.017C18.5201 9.43896 18.6451 8.76901 19.0751 8.34001L19.2349 8.17999C19.8049 7.60999 19.8049 6.69498 19.2349 6.12598L18.8749 5.76562C18.3049 5.19563 17.39 5.19563 16.82 5.76562L16.66 5.92603C16.231 6.35703 15.561 6.48292 14.983 6.23792C14.826 6.17792 14.67 6.11897 14.51 6.06397C13.925 5.86897 13.5 5.32897 13.5 4.71497V4.5C13.5 3.675 12.825 3 12 3ZM12 17C9.23858 17 7 14.7614 7 12C7 9.23858 9.23858 7 12 7C14.7614 7 17 9.23858 17 12C17 14.7614 14.7614 17 12 17Z" />
            </svg>
          </div>
        </div>
        <!-- Value Display -->
        <div class="w-4 text-right">
          <span class="font-mono text-sm text-primary-content">
            360
          </span>
        </div>
      </div>
      <!-- Tooltip -->
      <div class="absolute mb-2 transition-opacity duration-200 -translate-x-1/2 opacity-0 pointer-events-none bottom-full left-1/2 group-hover:opacity-100">
        <div class="px-2 py-1 text-xs border rounded bg-amber-900/90 text-amber-200 border-amber-600 backdrop-blur-sm whitespace-nowrap">
          Adjust Value
        </div>
      </div>
      <!-- Ornamental -->
      <div class="absolute w-2 h-2 border-t-2 border-l-2 rounded-tl-sm -top-1 -left-1 border-primary-content">
      </div>
      <div class="absolute w-2 h-2 border-t-2 border-r-2 rounded-tr-sm -top-1 -right-1 border-amber-400">
      </div>
      <div class="absolute w-2 h-2 border-b-2 border-l-2 rounded-bl-sm -bottom-1 -left-1 border-amber-400">
      </div>
      <div class="absolute w-2 h-2 border-b-2 border-r-2 rounded-br-sm -bottom-1 -right-1 border-amber-400">
      </div>
    </div>
    """
  end

  defp to_titlecase(snek) when is_binary(snek) do
    snek
    |> String.split(["_", "-"])
    |> Enum.map_join(" ", fn <<first_grapheme::utf8, rest::binary>> ->
      String.capitalize(<<first_grapheme::utf8>>) <> rest
    end)
  end

  defp to_titlecase(_), do: ""
end
