defmodule Dojo.Class do
  use DynamicSupervisor
  alias Dojo.Table

  def start_link(init_arg) do
    DynamicSupervisor.start_link(__MODULE__, init_arg, name: __MODULE__)
  end

  @impl true
  def init(_init_arg) do
    DynamicSupervisor.init(strategy: :one_for_one)
  end

  # Caps lookup → dying Table → start-fresh retries under churn.
  @max_join_retries 3

  def join(pid, book, %Dojo.Disciple{root: root} = disciple)
      when is_binary(root) and root != "" do
    topic_str = topic(book)
    reg_key = "#{topic_str}:#{root}"

    attach(pid, topic_str, disciple, reg_key, @max_join_retries)
  end

  def join!(pid, book, disciple) do
    {:ok, class} = join(pid, book, disciple)
    class
  end

  # Attach to the singleton Table or start a fresh one. A Table self-stops when
  # its last watcher leaves, so Registry may still return a dying pid.
  defp attach(_pid, _topic_str, _disciple, reg_key, 0) do
    {:error, {:join_retries_exhausted, reg_key}}
  end

  defp attach(pid, topic_str, disciple, reg_key, retries) do
    case Registry.lookup(Dojo.TableRegistry, reg_key) do
      [{table_pid, _}] ->
        case try_add_watcher(table_pid, pid) do
          :ok -> {:ok, table_pid}
          :gone -> start_table(pid, topic_str, disciple, reg_key, retries)
        end

      [] ->
        start_table(pid, topic_str, disciple, reg_key, retries)
    end
  end

  # Tolerate graceful teardown (:noproc/:normal/:shutdown); let real failures raise.
  defp try_add_watcher(table_pid, pid) do
    Table.add_watcher(table_pid, pid)
    :ok
  catch
    :exit, {reason, _} when reason in [:noproc, :normal, :shutdown] -> :gone
    :exit, {{:shutdown, _}, _} -> :gone
  end

  defp start_table(pid, topic_str, disciple, reg_key, retries) do
    spec = %{
      id: Table,
      restart: :temporary,
      start:
        {Table, :start_link,
         [%{track_pid: pid, topic: topic_str, disciple: disciple, reg_key: reg_key}]}
    }

    case DynamicSupervisor.start_child(
           {:via, PartitionSupervisor, {__MODULE__, pid}},
           spec
         ) do
      {:ok, table_pid} ->
        {:ok, table_pid}

      # Another tab won the Registry name; attach to it, or re-lookup if it is already dying.
      {:error, {:already_started, table_pid}} ->
        case try_add_watcher(table_pid, pid) do
          :ok -> {:ok, table_pid}
          :gone -> attach(pid, topic_str, disciple, reg_key, retries - 1)
        end

      other ->
        other
    end
  end

  def whereis(reg_key, book) when is_binary(reg_key) do
    Dojo.Gate.get_by_key(topic(book), reg_key)
  end

  def list_disciples(book) do
    Dojo.Gate.list_users(topic(book))
    |> Enum.into(%{}, fn dis -> {Dojo.Disciple.reg_key(dis), dis} end)
  end

  def listen(book) do
    Dojo.PubSub.subscribe(topic(book))
  end

  defp topic(book) do
    "class:" <> book
  end
end
