defmodule DojoWeb.KeepCard.Server do
  @moduledoc """
  Bounded `:protected` ETS cache, warm `resvg` fontdb holder, and single-flight
  render coordinator for `DojoWeb.KeepCard` (id:ownership).

  Enforces O1 (departure deadline), O2 (generation token + monitor-ref task
  keying), O3 (dead/expired waiter pruning + bounded queue load shedding), and
  O4 (single-writer `:protected` ETS with O(1) count-and-byte FIFO eviction).
  """

  use GenServer

  alias DojoWeb.KeepCard

  @default_max_entries 128
  @default_max_bytes 16 * 1024 * 1024
  @default_max_concurrency 4
  @default_max_queue 16
  @default_timeout 15_000

  @type waiter :: {GenServer.from(), integer()}

  @type state :: %{
          table: atom(),
          fontdb: reference() | nil,
          task_supervisor: GenServer.server(),
          max_entries: pos_integer(),
          max_bytes: pos_integer(),
          max_concurrency: pos_integer(),
          max_queue: non_neg_integer(),
          renderer: (map(), binary(), reference() | nil -> {:ok, binary()} | {:error, term()}),
          gen: non_neg_integer(),
          order: :queue.queue({term(), non_neg_integer()}),
          entries: non_neg_integer(),
          bytes: non_neg_integer(),
          active: %{reference() => {term(), non_neg_integer()}},
          waiters: %{term() => [waiter()]},
          queue: :queue.queue({term(), map(), binary()})
        }

  def start_link(opts \\ []) do
    name = Keyword.get(opts, :name, __MODULE__)
    GenServer.start_link(__MODULE__, opts, name: name)
  end

  @doc """
  Lock-free ETS lookup for the warm `resvg` fontdb handle.
  """
  @spec fontdb(atom()) :: {:ok, reference()} | :unavailable
  def fontdb(table \\ __MODULE__) do
    case :ets.lookup(table, {:meta, :fontdb}) do
      [{{:meta, :fontdb}, ref}] when is_reference(ref) -> {:ok, ref}
      _ -> :unavailable
    end
  rescue
    ArgumentError -> :unavailable
  end

  @doc """
  Fetches a cached PNG or coordinates a bounded single-flight render.
  Never raises on GenServer exit/timeout — returns `{:error, :timeout | :unavailable | :overloaded}`.
  """
  @spec fetch(GenServer.server(), map(), binary(), keyword()) ::
          {:ok, binary()} | {:error, term()}
  def fetch(server \\ __MODULE__, card, png_bytes, opts \\ []) do
    table = Keyword.get(opts, :table, if(is_atom(server), do: server, else: __MODULE__))
    timeout = Keyword.get(opts, :timeout, @default_timeout)
    key = cache_key(card)

    case lookup_cached(table, key) do
      {:ok, png} ->
        {:ok, png}

      :miss ->
        deadline = System.monotonic_time(:millisecond) + timeout

        try do
          GenServer.call(server, {:fetch, key, card, png_bytes, deadline}, timeout)
        catch
          :exit, {:timeout, _} -> {:error, :timeout}
          :exit, _reason -> {:error, :unavailable}
        end
    end
  end

  @spec clear(GenServer.server()) :: :ok
  def clear(server \\ __MODULE__) do
    GenServer.call(server, :clear)
  end

  @spec stats(GenServer.server()) :: %{
          entries: non_neg_integer(),
          bytes: non_neg_integer(),
          active: non_neg_integer(),
          queued: non_neg_integer()
        }
  def stats(server \\ __MODULE__) do
    GenServer.call(server, :stats)
  end

  @impl true
  def init(opts) do
    table = Keyword.get(opts, :table, Keyword.get(opts, :name, __MODULE__))
    task_supervisor = Keyword.get(opts, :task_supervisor, Dojo.TaskSupervisor)
    max_entries = Keyword.get(opts, :max_entries, @default_max_entries)
    max_bytes = Keyword.get(opts, :max_bytes, @default_max_bytes)
    max_concurrency = Keyword.get(opts, :max_concurrency, @default_max_concurrency)
    max_queue = Keyword.get(opts, :max_queue, @default_max_queue)
    renderer = Keyword.get(opts, :renderer, &default_render/3)

    :ets.new(table, [:named_table, :protected, :set, {:read_concurrency, true}])

    fontdb =
      case Keyword.fetch(opts, :fontdb) do
        {:ok, provided} -> provided
        :error -> init_warm_fontdb()
      end

    if is_reference(fontdb) do
      :ets.insert(table, {{:meta, :fontdb}, fontdb})
    end

    {:ok,
     %{
       table: table,
       fontdb: fontdb,
       task_supervisor: task_supervisor,
       max_entries: max_entries,
       max_bytes: max_bytes,
       max_concurrency: max_concurrency,
       max_queue: max_queue,
       renderer: renderer,
       gen: 0,
       order: :queue.new(),
       entries: 0,
       bytes: 0,
       active: %{},
       waiters: %{},
       queue: :queue.new()
     }}
  end

  @impl true
  def handle_call({:fetch, key, card, png_bytes, deadline}, from, state) do
    case lookup_cached(state.table, key) do
      {:ok, png} ->
        {:reply, {:ok, png}, state}

      :miss ->
        enqueue_or_start(key, card, png_bytes, {from, deadline}, state)
    end
  end

  def handle_call(:clear, _from, state) do
    :ets.match_delete(state.table, {{:card, :_}, :_})

    {:reply, :ok, %{state | gen: state.gen + 1, order: :queue.new(), entries: 0, bytes: 0}}
  end

  def handle_call(:stats, _from, state) do
    {:reply,
     %{
       entries: state.entries,
       bytes: state.bytes,
       active: map_size(state.active),
       queued: :queue.len(state.queue)
     }, state}
  end

  @impl true
  def handle_info({ref, result}, state) when is_reference(ref) do
    case Map.pop(state.active, ref) do
      {nil, _active} ->
        {:noreply, state}

      {{key, gen}, active} ->
        Process.demonitor(ref, [:flush])
        state = %{state | active: active}
        state = finish_key(key, gen, result, state)
        {:noreply, drain_queue(state)}
    end
  end

  def handle_info({:DOWN, ref, :process, _pid, reason}, state) do
    case Map.pop(state.active, ref) do
      {nil, _active} ->
        {:noreply, state}

      {{key, gen}, active} ->
        state = %{state | active: active}
        state = finish_key(key, gen, {:error, {:render_crash, reason}}, state)
        {:noreply, drain_queue(state)}
    end
  end

  def handle_info(_other, state), do: {:noreply, state}

  defp cache_key(card), do: {Map.fetch!(card, :id), KeepCard.version()}

  defp lookup_cached(table, key) do
    case :ets.lookup(table, {:card, key}) do
      [{{:card, ^key}, png}] -> {:ok, png}
      _ -> :miss
    end
  rescue
    ArgumentError -> :miss
  end

  defp enqueue_or_start(key, card, png_bytes, waiter, state) do
    case Map.fetch(state.waiters, key) do
      {:ok, existing} ->
        # Single-flight: coalesce concurrent callers for the same keep card.
        {:noreply, %{state | waiters: Map.put(state.waiters, key, [waiter | existing])}}

      :error ->
        admit_new_key(key, card, png_bytes, waiter, state)
    end
  end

  defp admit_new_key(key, card, png_bytes, waiter, state) do
    if map_size(state.active) < state.max_concurrency do
      waiters = Map.put(state.waiters, key, [waiter])
      {:noreply, start_render(key, card, png_bytes, %{state | waiters: waiters})}
    else
      state = maybe_prune_queue(state)

      if :queue.len(state.queue) < state.max_queue do
        waiters = Map.put(state.waiters, key, [waiter])
        queue = :queue.in({key, card, png_bytes}, state.queue)
        {:noreply, %{state | waiters: waiters, queue: queue}}
      else
        {:reply, {:error, :overloaded}, state}
      end
    end
  end

  defp maybe_prune_queue(state) do
    if :queue.len(state.queue) >= state.max_queue do
      now = System.monotonic_time(:millisecond)
      prune_queue(state, now)
    else
      state
    end
  end

  defp prune_queue(state, now) do
    {kept_items, waiters} =
      state.queue
      |> :queue.to_list()
      |> Enum.reduce({[], state.waiters}, fn {key, _card, _png} = item, {acc, wmap} ->
        live = live_waiters(Map.get(wmap, key, []), now)

        if live == [] do
          {acc, Map.delete(wmap, key)}
        else
          {[item | acc], Map.put(wmap, key, live)}
        end
      end)

    %{state | queue: :queue.from_list(Enum.reverse(kept_items)), waiters: waiters}
  end

  defp start_render(key, card, png_bytes, state) do
    renderer = state.renderer
    fontdb = state.fontdb

    %Task{ref: ref} =
      Task.Supervisor.async_nolink(state.task_supervisor, fn ->
        renderer.(card, png_bytes, fontdb)
      end)

    %{state | active: Map.put(state.active, ref, {key, state.gen})}
  end

  defp finish_key(key, gen, result, state) do
    state =
      with ^gen <- state.gen,
           {:ok, png} when is_binary(png) <- result do
        put_cached(key, png, state)
      else
        _ -> state
      end

    {waiters, remaining} = Map.pop(state.waiters, key, [])
    Enum.each(waiters, fn {from, _deadline} -> GenServer.reply(from, result) end)
    %{state | waiters: remaining}
  end

  defp drain_queue(state) do
    if map_size(state.active) < state.max_concurrency do
      now = System.monotonic_time(:millisecond)
      drain_next(state, now)
    else
      state
    end
  end

  defp drain_next(state, now) do
    case :queue.out(state.queue) do
      {{:value, {key, card, png_bytes}}, rest} ->
        state = %{state | queue: rest}
        live = live_waiters(Map.get(state.waiters, key, []), now)

        if live == [] do
          %{state | waiters: Map.delete(state.waiters, key)}
          |> drain_next(now)
        else
          %{state | waiters: Map.put(state.waiters, key, live)}
          |> then(&start_render(key, card, png_bytes, &1))
          |> drain_queue()
        end

      {:empty, _} ->
        state
    end
  end

  defp live_waiters(waiters, now) do
    Enum.filter(waiters, fn {{pid, _tag}, deadline} ->
      now < deadline and Process.alive?(pid)
    end)
  end

  defp put_cached(key, png, state) do
    size = byte_size(png)

    if size > state.max_bytes do
      state
    else
      if :ets.insert_new(state.table, {{:card, key}, png}) do
        %{
          state
          | order: :queue.in({key, size}, state.order),
            entries: state.entries + 1,
            bytes: state.bytes + size
        }
        |> evict_fifo()
      else
        state
      end
    end
  end

  defp evict_fifo(state) do
    if state.entries > state.max_entries or state.bytes > state.max_bytes do
      case :queue.out(state.order) do
        {{:value, {old_key, old_size}}, rest} ->
          :ets.delete(state.table, {:card, old_key})

          %{
            state
            | order: rest,
              entries: max(state.entries - 1, 0),
              bytes: max(state.bytes - old_size, 0)
          }
          |> evict_fifo()

        {:empty, _} ->
          %{state | entries: 0, bytes: 0}
      end
    else
      state
    end
  end

  defp init_warm_fontdb do
    if KeepCard.available?() do
      case KeepCard.init_fontdb() do
        {:ok, ref} -> ref
        {:error, _} -> nil
      end
    else
      nil
    end
  end

  defp default_render(card, png_bytes, fontdb) do
    KeepCard.render_png_with_fontdb(card, png_bytes, fontdb)
  end
end
