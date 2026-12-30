defmodule Dojo.Table do
  use GenServer
  alias Dojo.Cache
  @ttl 10 * 60 * 1000
  @debounce_ms 100

  @typedoc """
  Per-hand GenServer state. `last` owns the latest stores by event (`:hatch`, …);
  `Cache` is its inline read-only projection (D008).
  """
  @type t :: %{
          watchers: %{optional(pid()) => reference()},
          topic: String.t(),
          reg_key: String.t(),
          disciple: Dojo.Disciple.t(),
          animate_msg: term() | nil,
          last: %{optional(atom()) => map()},
          broadcast_timer: reference() | nil,
          pending_broadcast: map() | nil
        }

  def publish(pid, msg, event) do
    GenServer.cast(pid, {:publish, msg, event})
  end

  def add_watcher(table_pid, liveview_pid) do
    GenServer.call(table_pid, {:add_watcher, liveview_pid})
  end

  def remove_watcher(table_pid, liveview_pid) do
    GenServer.call(table_pid, {:remove_watcher, liveview_pid})
  catch
    :exit, {reason, _} when reason in [:noproc, :normal, :shutdown] -> :ok
    :exit, {{:shutdown, _}, _} -> :ok
  end

  def change_meta(table_pid, {_key, _value} = delta) do
    GenServer.call(table_pid, {:change_meta, delta})
  end

  def last({reg_key, target_node}, event) do
    fetch_state(reg_key, target_node, event, :last)
  end

  def last_meta({reg_key, target_node}, event) do
    case cached(reg_key, event, target_node) do
      nil -> fetch_state(reg_key, target_node, event, :last_meta)
      cached -> last_metadata(cached)
    end
  end

  defp cached(reg_key, event, target_node) do
    if target_node == :partisan.node() do
      Cache.get!({__MODULE__, :last, reg_key, event})
    end
  end

  defp fetch_state(reg_key, target_node, event, call_type) do
    if target_node == :partisan.node() do
      local_fetch(reg_key, event, call_type)
    else
      case :partisan_rpc.call(
             target_node,
             __MODULE__,
             :local_fetch,
             [reg_key, event, call_type],
             5000
           ) do
        {:badrpc, reason} ->
          {:error, {:rpc_failed, reason}}

        result ->
          result
      end
    end
  end

  @doc false
  def local_fetch(reg_key, event, call_type \\ :last) do
    GenServer.call({:via, Registry, {Dojo.TableRegistry, reg_key}}, {call_type, event}, 5000)
  catch
    :exit, {reason, _} when reason in [:noproc, :normal, :shutdown] ->
      {:error, :table_not_found_on_node}

    :exit, {{:shutdown, _}, _} ->
      {:error, :table_not_found_on_node}
  end

  def via_tuple(reg_key) do
    {:via, Registry, {Dojo.TableRegistry, reg_key}}
  end

  def start_link(args) do
    GenServer.start_link(__MODULE__, args, name: via_tuple(args.reg_key))
  end

  @spec init(map()) :: {:ok, t()}
  def init(%{track_pid: lv_pid, topic: topic, disciple: disciple, reg_key: reg_key}) do
    mon_ref = Process.monitor(lv_pid)

    {:ok, ref} =
      Dojo.Gate.track(self(), topic, %{disciple | node: :partisan.node(), reg_key: reg_key})

    if Application.get_env(:dojo, :routing_strategy) == Dojo.Cluster.Routing.Local do
      Phoenix.PubSub.subscribe(Dojo.PubSub, "system:network")
    end

    {:ok,
     %{
       watchers: %{lv_pid => mon_ref},
       topic: topic,
       reg_key: reg_key,
       disciple: %{disciple | phx_ref: ref},
       animate_msg: nil,
       last: %{},
       broadcast_timer: nil,
       pending_broadcast: nil
     }}
  end

  def handle_cast(
        {:publish, {_source, _msg, %{state: :error, commands: []} = store}, :hatch},
        %{last: %{hatch: %{commands: [_ | _] = cmds}}} = state
      ) do
    hydrated_store = %{store | commands: cmds}

    {:noreply,
     state |> record(:hatch, hydrated_store) |> schedule_hatch_broadcast(hydrated_store)}
  end

  def handle_cast({:publish, {_source, _msg, store}, event}, state) do
    state = record(state, event, store)

    if event == :hatch do
      {:noreply, schedule_hatch_broadcast(state, store)}
    else
      {:noreply, state}
    end
  end

  defp record(%{last: last, reg_key: reg_key} = state, event, store) do
    project(reg_key, event, store)
    %{state | last: Map.put(last, event, store)}
  end

  def handle_call({:last, event}, _from, %{last: last} = state) do
    {:reply, Map.get(last, event, nil), state}
  end

  def handle_call({:last_meta, event}, _from, %{last: last} = state) do
    meta =
      case Map.get(last, event) do
        nil -> nil
        store -> last_metadata(store)
      end

    {:reply, meta, state}
  end

  def handle_call(
        {:add_watcher, lv_pid},
        _from,
        %{watchers: watchers} = state
      ) do
    if Map.has_key?(watchers, lv_pid) do
      {:reply, :ok, state}
    else
      mon_ref = Process.monitor(lv_pid)
      {:reply, :ok, %{state | watchers: Map.put(watchers, lv_pid, mon_ref)}}
    end
  end

  def handle_call(
        {:remove_watcher, lv_pid},
        _from,
        %{watchers: watchers} = state
      ) do
    case Map.pop(watchers, lv_pid) do
      {nil, _watchers} ->
        {:reply, :ok, state}

      {mon_ref, remaining} ->
        Process.demonitor(mon_ref, [:flush])

        if map_size(remaining) == 0 do
          {:stop, :normal, :ok, %{state | watchers: remaining}}
        else
          {:reply, :ok, %{state | watchers: remaining}}
        end
    end
  end

  def handle_call(
        {:change_meta, {_key, _value} = delta},
        _from,
        %{topic: topic, reg_key: reg_key} = state
      ) do
    Dojo.Gate.change(self(), topic, reg_key, delta)
    {:reply, :ok, state}
  end

  def handle_info(:flush_broadcast, %{pending_broadcast: nil} = state) do
    {:noreply, %{state | broadcast_timer: nil}}
  end

  def handle_info(
        :flush_broadcast,
        %{pending_broadcast: store, topic: topic, reg_key: reg_key} = state
      ) do
    broadcast_hatch(topic, reg_key, store)
    {:noreply, %{state | broadcast_timer: nil, pending_broadcast: nil}}
  end

  def handle_info(
        {:network_change, new_addr},
        %{topic: topic, reg_key: reg_key} = state
      ) do
    Dojo.Gate.change(self(), topic, reg_key, {:addr, new_addr})
    {:noreply, state}
  end

  def handle_info(
        {:DOWN, _ref, :process, pid, _reason},
        %{watchers: watchers} = state
      ) do
    watchers = Map.delete(watchers, pid)

    if map_size(watchers) == 0 do
      {:stop, :normal, state}
    else
      {:noreply, %{state | watchers: watchers}}
    end
  end

  def terminate(_reason, %{reg_key: reg_key, last: last}) do
    for event <- Map.keys(last), do: unproject(reg_key, event)
    unproject(reg_key, :hatch)
    :ok
  end

  defp last_metadata(store), do: Map.take(store, [:path, :state, :time])

  defp project(reg_key, event, store) do
    Cache.put({__MODULE__, :last, reg_key, event}, last_metadata(store), ttl: @ttl)
    :ok
  catch
    _, _ -> :ok
  end

  defp unproject(reg_key, event) do
    Cache.delete({__MODULE__, :last, reg_key, event})
    :ok
  catch
    _, _ -> :ok
  end

  defp schedule_hatch_broadcast(%{broadcast_timer: nil} = state, store) do
    timer = Process.send_after(self(), :flush_broadcast, @debounce_ms)
    %{state | broadcast_timer: timer, pending_broadcast: store}
  end

  defp schedule_hatch_broadcast(state, store) do
    %{state | pending_broadcast: store}
  end

  defp broadcast_hatch(topic, reg_key, store) do
    meta = Map.take(store, [:path, :state, :time, :attend])

    Phoenix.PubSub.local_broadcast(
      Dojo.PubSub,
      topic,
      {Dojo.PubSub, :hatch, {reg_key, {Dojo.Turtle, meta}}}
    )

    Dojo.PubSub.publish(
      %{reg_key: reg_key, time: meta[:time], state: meta[:state]},
      :hatch_version,
      topic
    )
  end
end
