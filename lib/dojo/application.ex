defmodule Dojo.Application do
  @moduledoc false

  use Application

  @impl true
  def start(_type, _args) do
    if Application.get_env(:dojo, :silence_partisan_logs, false) do
      :logger.set_application_level(:partisan, :warning)
    end

    children =
      [
        DojoWeb.Telemetry,
        {Registry, keys: :unique, name: Dojo.TableRegistry},
        {Task.Supervisor, name: Dojo.TaskSupervisor},
        # Desktop shell bridge (Tauri). `:ignore` on a server release: there is
        # no shell to talk to. `on_exit` stops the VM when the shell goes away,
        # which is what lets prep_stop/1 send the mDNS TTL=0 goodbye.
        {ElixirKit.PubSub,
         connect: System.get_env("ELIXIRKIT_PUBSUB") || :ignore, on_exit: fn -> System.stop() end},
        # The shell's inbox: subscribed to the same ElixirKit topic the desktop
        # bridge publishes on. `:ignore` on a server release.
        Dojo.Desktop.Shell,
        %{
          id: Dojo.PubSub.Supervisor,
          type: :supervisor,
          start:
            {Supervisor, :start_link,
             [
               [
                 {Phoenix.PubSub, name: Dojo.PubSub, adapter: Phoenix.PubSub.Partisan},
                 {Dojo.Gate,
                  name: Dojo.Gate,
                  pubsub_server: Dojo.PubSub,
                  pool_size: 2,
                  broadcast_period: 3_000}
               ],
               [strategy: :rest_for_one]
             ]}
        },
        {Ecto.Migrator,
         repos: Application.fetch_env!(:dojo, :ecto_repos),
         skip: not Application.get_env(:dojo, :migrate_on_boot, false)},
        Dojo.Keep.Repo,
        Dojo.Keep.Repo.Reader,
        {DNSCluster, query: Application.get_env(:dojo, :dns_cluster_query) || :ignore},
        {Finch, name: Dojo.Finch},
        Dojo.Cache,
        {PartitionSupervisor, child_spec: DynamicSupervisor, name: Dojo.Class}
      ] ++
        keep_card_children() ++
        [DojoWeb.Endpoint] ++
        local_network_children()

    opts = [strategy: :one_for_one, name: Dojo.Supervisor]

    case Supervisor.start_link(children, opts) do
      {:ok, pid} ->
        if Application.get_env(:dojo, :boot_display, true) do
          Task.Supervisor.start_child(Dojo.TaskSupervisor, &post_start_hook/0)
        end

        {:ok, pid}

      error ->
        error
    end
  end

  @impl true
  def prep_stop(state) do
    try do
      :partisan_peer_discovery_agent.disable()
    catch
      _, _ -> :ok
    end

    if Process.whereis(Dojo.Cluster.MDNS), do: Dojo.Cluster.MDNS.goodbye()
    state
  end

  @impl true
  def config_change(changed, _new, removed) do
    DojoWeb.Endpoint.config_change(changed, removed)
    :ok
  end

  defp keep_card_children do
    if DojoWeb.KeepCard.available?(), do: [DojoWeb.KeepCard.Server], else: []
  end

  defp local_network_children do
    if Application.get_env(:dojo, :discovery) == :local do
      adapter = Application.get_env(:dojo, :cluster_adapter)

      [
        %{
          id: Dojo.Cluster.Supervisor,
          type: :supervisor,
          start:
            {Supervisor, :start_link,
             [
               [
                 {Dojo.Cluster.MDNS, adapter: adapter, poll_interval: 5_000},
                 Dojo.Cluster.NetworkMonitor,
                 Dojo.Hotspot.Server
               ],
               [
                 strategy: :one_for_one,
                 max_restarts: 10,
                 max_seconds: 60,
                 name: Dojo.Cluster.Supervisor
               ]
             ]}
        }
      ]
    else
      []
    end
  end

  defp post_start_hook do
    DojoCLI.Boot.display()
  end
end
