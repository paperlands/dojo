defmodule Dojo.Application do
  # See https://hexdocs.pm/elixir/Application.html
  # for more information on OTP Applications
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
        # TaskSupervisor must start before PubSub — the Partisan PubSub handler
        # dispatches local delivery via TaskSupervisor.start_child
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
        # Dojo.Repo stays shut (id:kb-10). Keep's two halfs: one writer, one read pool.
        # The schema is raised here, not by a release_command: Fly mounts no
        # volume on that machine, so it would migrate a disk nobody keeps.
        {Ecto.Migrator,
         repos: Application.fetch_env!(:dojo, :ecto_repos),
         skip: not Application.get_env(:dojo, :migrate_on_boot, false)},
        Dojo.Keep.Repo,
        Dojo.Keep.Repo.Reader,
        {DNSCluster, query: Application.get_env(:dojo, :dns_cluster_query) || :ignore},
        {Finch, name: Dojo.Finch},
        Dojo.Cache,
        {PartitionSupervisor, child_spec: DynamicSupervisor, name: Dojo.Class},
        DojoWeb.Endpoint
      ] ++ local_network_children()

    # See https://hexdocs.pm/elixir/Supervisor.html
    # for other strategies and supported options
    opts = [strategy: :one_for_one, name: Dojo.Supervisor]

    # 2. Start the main supervision tree
    # This blocks until all children are started synchronously
    case Supervisor.start_link(children, opts) do
      {:ok, pid} ->
        # 3. Execute Post-Start Hook after the endpoint is bound and ready.
        # Browser open happens here so we don't race against port binding.
        if Application.get_env(:dojo, :boot_display, true) do
          Task.Supervisor.start_child(Dojo.TaskSupervisor, &post_start_hook/0)
        end

        {:ok, pid}

      error ->
        error
    end

    # Supervisor.start_link(children, opts)
  end

  # Tell Phoenix to update the endpoint configuration
  # whenever the application is updated.
  @impl true
  def prep_stop(state) do
    # Disable the discovery agent first — this synchronously waits for any
    # in-flight lookup/2 to finish, then prevents further lookups.
    # Without this, a lookup could send a TTL=120 announcement immediately
    # after our TTL=0 goodbye, undoing it.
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

  defp local_network_children do
    if Application.get_env(:dojo, :discovery) == :local do
      adapter = Application.get_env(:dojo, :cluster_adapter)

      # Discovery is peripheral: losing the LAN must degrade clustering, never
      # take the endpoint with it. Its own restart budget keeps a flapping
      # network child from spending Dojo.Supervisor's 3-in-5s and killing the app.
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
    # Endpoint is bound by the time this task runs, so the browser won't race.
    DojoCLI.Boot.display()
  end
end
