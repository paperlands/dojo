defmodule DojoWeb.ShellLive do
  use DojoWeb, :live_shell
  require Logger
  alias DojoWeb.KeepAddress
  alias DojoWeb.Session
  alias DojoWeb.ShellLive.FollowLane
  alias DojoWeb.ShellLive.OuterShell
  alias DojoWeb.ShellLive.RoomCensus
  alias DojoWeb.ShellLive.Seat
  import DojoWeb.SVGComponents
  import DojoWeb.RiverComponent

  @moduledoc """
  Room LiveView: wires occupancy (`Seat`), presence (`RoomCensus`), peer code
  review (`OuterShell` + `FollowLane`), Nerve relay, and Keep delivery.

  LiveView processes die with their transport; reconnect mounts a fresh process
  and restores the room Table lease via one causal chain: `reconnected()` ->
  `seatHand` -> `Seat` join -> `syncShell` -> client `hatchTurtle`.

  Thumbnail weather is a debt the strip is *owed*, not a stream it listens to.
  The ledger in `socket.private` settles a visible hand at `{phx_ref, time}`;
  every hand the ledger cannot settle is pulled in one batch
  (`RoomCensus.settle_weather/3`). Nothing is queued, so a superseded pull is
  recomputed from the level it left behind.
  """

  # Suppress Phoenix HEEx debug attrs on morph nodes (lvdx-9).
  @debug_heex_annotations false
  @debug_attributes false

  # Never call Mix.env/0 at runtime — releases ship without Mix.
  defp local_network?, do: Application.get_env(:dojo, :discovery) == :local

  def mount(_params, _session, socket) do
    socket = assign_new(socket, :renew_id, fn -> nil end)

    cond do
      id = socket.assigns.renew_id ->
        {:ok, render_with(%{socket | id: id}, &renewal/1), layout: false}

      not connected?(socket) ->
        mount_desk(socket)

      Map.get(get_connect_params(socket), "dojo_room", 1) != OuterShell.room_protocol() ->
        {:ok, socket |> announce_assets() |> redirect(to: ~p"/shell/update")}

      true ->
        mount_desk(if(static_changed?(socket), do: announce_assets(socket), else: socket))
    end
  end

  defp announce_assets(socket) do
    push_event(socket, "deskAssets", %{assets: DojoWeb.ShellArrival.assets()})
  end

  defp renewal(assigns) do
    ~H"""
    <meta name="csrf-token" content={Plug.CSRFProtection.get_csrf_token()} />
    <meta name="dojo-assets" content={DojoWeb.ShellArrival.assets()} />
    """
  end

  defp mount_desk(socket) do
    {:ok,
     socket
     |> assign(
       label: nil,
       clan: nil,
       root: nil,
       outershell: %OuterShell{},
       class: nil,
       pending_keep: nil,
       cm6_preload: if(not connected?(socket), do: DojoWeb.ShellArrival.cm6_preload_href()),
       disciples: %{},
       pre_snapshot_leaves: MapSet.new(),
       lanterns: [],
       visible_disciples: MapSet.new()
     )}
  end

  defp connection_dot(assigns) do
    ~H"""
    <span
      id="conn-dot"
      phx-hook="ConnectionDot"
      class="ms-1 align-middle pointer-events-auto"
      role="status"
      aria-label="connecting"
      data-conn="connecting"
    ></span>
    """
  end

  def handle_params(_, _, %{assigns: %{renew_id: id}} = socket) when not is_nil(id),
    do: {:noreply, socket}

  def handle_params(params, _url, socket) do
    clan = params["clan"] || "PaperLand"

    if connected?(socket) and socket.assigns.clan != clan do
      Dojo.PubSub.subscribe("dojo:hotspot")
      Dojo.Nerve.subscribe(clan)
      Dojo.Class.listen("shell:" <> clan)
    end

    {:noreply,
     socket
     |> seat_keep(params["addr"])
     |> unfurl(params["addr"], clan)
     |> join_clan(clan)}
  end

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

  defp unfurl(socket, addr, clan) when is_binary(addr) do
    with false <- connected?(socket),
         ref when is_binary(ref) <- KeepAddress.keep_ref(addr),
         {:ok, card} <- Dojo.Keep.card(ref) do
      meta = DojoWeb.KeepMeta.for(card, KeepAddress.origin(socket), clan: clan)

      assign(socket,
        page_title: meta.title,
        keep_meta: meta.meta,
        keep_canonical: meta.canonical,
        keep_preview: %{
          addr: addr,
          id: ref,
          title: meta.title,
          author: Map.get(card, :author),
          picture: card.picture
        }
      )
    else
      _ -> socket
    end
  end

  defp unfurl(socket, _addr, _clan), do: socket

  defp join_clan(socket, clan) do
    self_root = socket.assigns[:root]

    socket
    |> step_seat(&Seat.enter_clan(&1, clan))
    |> start_async(:list_disciples, fn -> Dojo.Class.list_disciples("shell:" <> clan) end)
    |> start_async(:load_lanterns, fn -> Dojo.Keep.latest(clan, of: :root, except: self_root) end)
  end

  def handle_async(:list_disciples, {:ok, snapshot}, socket) do
    disciples =
      RoomCensus.merge_snapshot(
        socket.assigns.disciples,
        snapshot,
        socket.assigns[:pre_snapshot_leaves]
      )

    socket =
      socket
      |> assign(disciples: disciples, pre_snapshot_leaves: nil)
      |> apply_selection()
      |> settle_weather()

    {:noreply, socket}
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

  def handle_async(:join_disciples, {:ok, class}, socket) do
    {:noreply, step_seat(socket, &Seat.table_up(&1, class))}
  end

  def handle_async(:join_disciples, {:exit, reason}, socket) do
    Logger.error("[LC:ShellLive] disciples join failed: #{inspect(reason)}")
    {:noreply, socket}
  end

  def handle_async(:pull_weather, {:ok, {tokens, metadata}}, socket) do
    {:noreply,
     socket
     |> apply_weather_batch(metadata)
     |> settle_pulled(tokens)
     |> settle_weather()}
  end

  def handle_async(:pull_weather, {:exit, _reason}, socket), do: {:noreply, socket}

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
      {:changed, disciples} -> assign(socket, :disciples, disciples)
      :unchanged -> socket
    end
  end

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

  defp push_intent(socket) do
    push_event(socket, "outerIntent", OuterShell.selector(socket.assigns.outershell))
  end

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

    socket =
      if socket.assigns.outershell.addr == reg_key,
        do: apply_selection(socket),
        else: socket

    {:noreply, settle_weather(socket)}
  end

  def handle_info(
        {:leave, "class:shell" <> _, %{phx_ref: ref} = disciple},
        %{assigns: %{disciples: d}} = socket
      ) do
    reg_key = Dojo.Disciple.reg_key(disciple)

    socket =
      case socket.assigns[:pre_snapshot_leaves] do
        %MapSet{} = leaves -> assign(socket, :pre_snapshot_leaves, MapSet.put(leaves, ref))
        _ -> socket
      end

    case RoomCensus.drop_hand(d, reg_key, ref) do
      {:dropped, disciples, leaving} ->
        {:noreply,
         socket |> assign(:disciples, disciples) |> relight(leaving) |> settle_weather()}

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

  def handle_info(
        {Dojo.PubSub, :hatch_version, {reg_key, time, state}},
        socket
      ) do
    {:noreply, apply_hatch_version(socket, reg_key, time, state)}
  end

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

  def handle_info({:DOWN, _ref, :process, pid, _reason}, socket) do
    {:noreply, step_seat(socket, &Seat.table_down(&1, pid))}
  end

  def handle_info({:setting, :name, value}, socket) do
    {:noreply, apply_name_change(socket, value)}
  end

  def handle_info({:setting, key, value}, socket) do
    {:noreply, Session.apply_setting(socket, key, value)}
  end

  def handle_info({:timeout, timer, :follow_retry}, socket) do
    active = OuterShell.active_follow_addr(socket.assigns.outershell)
    {:noreply, step_follow(socket, &FollowLane.timeout(&1, timer, active))}
  end

  def handle_info({:outer_shell, :toggle_follow_peer}, socket) do
    socket =
      socket
      |> update(:outershell, &OuterShell.toggle_follow_peer/1)
      |> push_intent()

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

    {:noreply, if(live, do: fetch_latest(socket), else: socket)}
  end

  def handle_info({Dojo.PubSub, :nerve, signal}, socket) do
    ref =
      case RoomCensus.find_reg_key(socket.assigns.disciples, signal.source) do
        nil -> nil
        key -> %{key: key}
      end

    {:noreply, push_event(socket, "nerveIncoming", Map.put(signal, :ref, ref))}
  end

  def handle_info(event, socket) do
    Logger.debug("ShellLive ignoring unexpected message: #{inspect(event)}")
    {:noreply, socket}
  end

  def handle_event("seatHand", payload, socket) when map_size(payload) == 1 do
    %{root: current, session: session} = socket.assigns

    cond do
      Dojo.Keep.minted?(payload["root"]) ->
        {:noreply, step_seat(socket, &Seat.declare_root(&1, payload["root"]))}

      payload["guest"] == true and is_nil(current) and is_binary(session.id) and
          Application.get_env(:dojo, :guest_seats, false) ->
        guest = "guest-" <> Base.url_encode64(:crypto.hash(:sha256, session.id), padding: false)
        {:noreply, step_seat(socket, &Seat.declare_root(&1, guest))}

      true ->
        {:noreply, socket}
    end
  end

  def handle_event("seatHand", _payload, socket), do: {:noreply, socket}

  def handle_event("changeName", %{"value" => name}, socket) do
    {:noreply, apply_name_change(socket, name)}
  end

  def handle_event("hatchTurtle", %{"state" => _state} = payload, socket) do
    seat = seat(socket)

    if Seat.can_hatch?(seat) do
      Dojo.Turtle.reflect(payload, %{
        topic: :hatch,
        class: seat.class,
        node: node(),
        id: seat.root,
        clan: seat.clan
      })
    end

    {:noreply, socket}
  end

  def handle_event("hatchTurtle", _payload, socket), do: {:noreply, socket}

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

  def handle_event("seeTurtle", _, socket) do
    {:noreply, reset_outershell(socket, notify: true)}
  end

  def handle_event("closeTurtle", _, socket) do
    socket = reset_outershell(socket)
    {:reply, OuterShell.closed_selector(), socket}
  end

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

  def handle_event(
        "seeDisciples",
        %{"visible_disciples" => visible_names},
        %{assigns: %{visible_disciples: old_visible}} = socket
      ) do
    case RoomCensus.viewport(old_visible, visible_names) do
      :unchanged ->
        {:noreply, socket}

      {:changed, new_visible, _newly_entered} ->
        socket = assign(socket, visible_disciples: new_visible)
        {:noreply, settle_weather(socket)}
    end
  end

  def handle_event("nerveGlobal", %{"target" => target, "body" => body} = params, socket) do
    %{assigns: %{clan: clan, root: root}} = socket
    if is_binary(root), do: Dojo.Nerve.chat(clan, root, target, body, params["ts"])
    {:noreply, socket}
  end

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

  def handle_event(event, params, socket) do
    Logger.debug("ShellLive ignoring unexpected event #{inspect(event)}: #{inspect(params)}")
    {:noreply, socket}
  end

  defp settle_weather(socket) do
    %{disciples: disciples, visible_disciples: visible} = socket.assigns
    {ledger, owed} = RoomCensus.settle_weather(weather_ledger(socket), disciples, visible)
    socket = put_weather_ledger(socket, ledger)

    if owed == [] or inflight?(socket, :pull_weather) do
      socket
    else
      tokens = RoomCensus.weather_tokens(disciples, owed)
      start_async(socket, :pull_weather, fn -> {tokens, pull_metadata(disciples, owed)} end)
    end
  end

  defp settle_pulled(socket, tokens) do
    settled =
      RoomCensus.pulled_weather(weather_ledger(socket), socket.assigns.disciples, tokens)

    put_weather_ledger(socket, settled)
  end

  defp mark_weather(socket, reg_key) do
    settled = RoomCensus.mark_settled(weather_ledger(socket), socket.assigns.disciples, reg_key)
    put_weather_ledger(socket, settled)
  end

  defp weather_ledger(socket), do: Map.get(socket.private, :weather_settled, %{})

  defp put_weather_ledger(socket, settled) do
    %{socket | private: Map.put(socket.private, :weather_settled, settled)}
  end

  defp inflight?(socket, key), do: is_map_key(Map.get(socket.private, :live_async, %{}), key)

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
        {:changed, disciples, _} ->
          socket |> assign(:disciples, disciples) |> mark_weather(reg_key) |> settle_weather()

        :unchanged ->
          socket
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
      {:changed, disciples, _} ->
        socket |> assign(:disciples, disciples) |> mark_weather(reg_key) |> settle_weather()

      :unchanged ->
        socket
    end
  end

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

  defp fetch_latest(socket), do: fetch_watch(socket, socket.assigns.outershell.addr)

  defp fetch_watch(socket, addr) when is_binary(addr), do: demand_follow(socket, addr)
  defp fetch_watch(socket, _addr), do: socket

  defp reset_outershell(socket, opts \\ []) do
    socket =
      socket
      |> assign(:outershell, %OuterShell{})
      |> bump_follow()
      |> push_intent()

    if opts[:notify], do: push_event(socket, "outerClose", %{}), else: socket
  end

  defp read_keep(%{assigns: %{outershell: %OuterShell{addr: addr}}} = socket)
       when is_binary(addr) do
    case OuterShell.keep_ref(addr) do
      ref when is_binary(ref) -> start_async(socket, :keep_open, fn -> Dojo.Keep.get(ref) end)
      _ -> socket
    end
  end

  defp read_keep(socket), do: socket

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

  defp seat(socket), do: Seat.new(socket.assigns)

  defp step_seat(socket, fun) do
    before = seat(socket)
    {after_seat, effects} = fun.(before)

    socket =
      if after_seat == before do
        socket
      else
        assign(socket,
          clan: after_seat.clan,
          root: after_seat.root,
          class: after_seat.class,
          pending_keep: after_seat.pending_keep
        )
      end

    Enum.reduce(effects, socket, &run_seat_effect/2)
  end

  defp apply_name_change(socket, name) do
    case Session.normalize_name(name) do
      nil ->
        socket

      clean ->
        socket
        |> Session.apply_setting(:name, clean)
        |> step_seat(&Seat.set_name(&1, clean))
    end
  end

  defp run_seat_effect({:join, clan, disciple}, socket) do
    parent = self()

    start_async(socket, :join_disciples, fn ->
      Dojo.Class.join!(parent, "shell:" <> clan, disciple)
    end)
  end

  defp run_seat_effect({:detach, pid}, socket) do
    Dojo.Table.remove_watcher(pid, self())
    socket
  end

  defp run_seat_effect({:monitor, pid}, socket) do
    Process.monitor(pid)
    socket
  end

  defp run_seat_effect({:table_meta, pid, meta}, socket) do
    Dojo.Table.change_meta(pid, meta)
    socket
  end

  defp run_seat_effect({:drop_self_lamp, root}, socket) do
    assign(socket, :lanterns, RoomCensus.without_root(socket.assigns.lanterns, root))
  end

  defp run_seat_effect(:sync_shell, socket), do: push_event(socket, "syncShell", %{})

  defp publish_latest_keep(socket, %{why: _}, _payload), do: socket

  defp publish_latest_keep(
         %{assigns: %{clan: clan, session: %Session{name: name}}} = socket,
         %{id: id, target: target},
         payload
       )
       when is_binary(id) do
    work_id = target || id
    current? = payload["current"] != false

    socket =
      if current?,
        do: step_seat(socket, &Seat.park_keep(&1, work_id)),
        else: socket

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

  defp relight(socket, %{root: root} = leaving) when is_binary(root),
    do: wake_keep(socket, root, Map.get(leaving, :name), nil)

  defp relight(socket, _leaving), do: socket

  defp put_lantern(%{assigns: %{lanterns: lanterns}} = socket, lamp) do
    assign(socket, :lanterns, RoomCensus.put_lamp(lanterns, lamp))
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
