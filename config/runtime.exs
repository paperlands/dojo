import Config

# config/runtime.exs is executed for all environments, including
# during releases. It is executed after compilation and before the
# system starts, so it is typically used to load production configuration
# and secrets from environment variables or elsewhere. Do not define
# any compile-time configuration in here, as it won't be applied.
# The block below contains prod specific runtime configuration.

# ## Using releases
#
# If you use `mix release`, you need to explicitly enable the server
# by passing the PHX_SERVER=true when you start it:
#
#     PHX_SERVER=true bin/dojo start
#
# Alternatively, you can use `mix phx.gen.release` to generate a `bin/server`
# script that automatically sets the env var above.
if config_env() == :local do
  config :dojo, DojoWeb.Endpoint, server: true

  secret_key_base =
    System.get_env("SECRET_KEY_BASE") || :crypto.strong_rand_bytes(64) |> Base.encode64()

  config :dojo, DojoWeb.Endpoint,
    url: [
      host: "#{:net_adm.localhost()}",
      port: String.to_integer(System.get_env("PORT") || "4000")
    ],
    http: [ip: {0, 0, 0, 0}, port: String.to_integer(System.get_env("PORT") || "4000")],
    check_origin: false,
    secret_key_base: secret_key_base
else
  if System.get_env("PHX_SERVER") do
    config :dojo, DojoWeb.Endpoint, server: true
  end
end

# ── Partisan identity & discovery ──────────────────────────────────────
#
# Two modes: Prod (DNS-based, fixed port, deterministic name from IP)
#            Dev  (mDNS-based, random port, UUID name for WiFi roaming)
#
# prod.exs sets :cluster_adapter to DNS.Adapter at compile time.
# runtime.exs fills in the runtime values (IP, port, DNS query).
# Shared config (channels, HyParView, auth) follows after the if/else.

# SO_REUSEPORT (level SOL_SOCKET=1, optname=15) — Linux only.
listen_options =
  case :os.type() do
    {:unix, :linux} -> [{:raw, 1, 15, <<1::native-32>>}]
    _ -> []
  end

if config_env() == :prod do
  # ── Production: DNS-based discovery ──────────────────────────────────
  # Platform-specific env vars are read HERE and injected into config.
  # The adapter module itself is platform-agnostic.
  partisan_port = String.to_integer(System.get_env("PARTISAN_PORT") || "9090")

  # Fly: FLY_PRIVATE_IP; K8s: POD_IP; bare metal: set PARTISAN_IP directly
  own_ip =
    System.get_env("PARTISAN_IP") || System.get_env("FLY_PRIVATE_IP") ||
      System.get_env("POD_IP") ||
      raise """
      no address to bind Partisan to.

      Set PARTISAN_IP to this node's own address. On Fly and Kubernetes,
      FLY_PRIVATE_IP and POD_IP are supplied for you.
      """

  partisan_name = System.get_env("PARTISAN_NAME") || "dojo@#{own_ip}"
  System.put_env("PARTISAN_PORT", "#{partisan_port}")
  System.put_env("PARTISAN_NAME", partisan_name)

  ip_tuple =
    case :inet.parse_address(String.to_charlist(own_ip)) do
      {:ok, tuple} ->
        tuple

      {:error, :einval} ->
        raise "PARTISAN_IP is #{inspect(own_ip)}, which is not an IP address. Partisan binds an address, not a hostname."
    end

  dns_query = System.get_env("DNS_CLUSTER_QUERY")

  config :dojo,
    routing_strategy:
      if(System.get_env("FLY_MACHINE_ID"),
        do: Dojo.Cluster.Routing.Fly,
        else: Dojo.Cluster.Routing.Local
      )

  config :partisan,
    name: String.to_atom(partisan_name),
    listen_addrs: [%{ip: ip_tuple, port: partisan_port}],
    peer_discovery: %{
      enabled: true,
      type: Dojo.Cluster.DNS.Adapter,
      initial_delay: 5_000,
      polling_interval: 10_000,
      timeout: 5_000,
      config: %{
        query: dns_query,
        port: partisan_port,
        own_ip: own_ip
      }
    }
end

# Dev/local/LAN run the mDNS engine. Test keeps it off unless the destructive
# cluster stressors opt in; config/test.exs owns the default test adapter.
local_network? =
  config_env() in [:dev, :local, :lan] or
    (config_env() == :test and System.get_env("DOJO_LOCAL_NETWORK") == "1")

config :dojo, :guest_seats, local_network? or config_env() == :test

if local_network? do
  # ── Dev/Local: mDNS multicast discovery ────────────────────────────
  # UUID identity survives WiFi roaming; mDNS TXT records carry the name.
  partisan_port = 53627 - :rand.uniform(100)
  System.put_env("PARTISAN_PORT", "#{partisan_port}")
  partisan_name = "admin@" <> Ecto.UUID.generate()
  System.put_env("PARTISAN_NAME", partisan_name)

  listen_addrs =
    case Dojo.Cluster.MDNS.routable_ipv4_addrs() do
      [] -> [%{ip: {127, 0, 0, 1}, port: partisan_port}]
      ips -> Enum.map(ips, fn ip -> %{ip: ip, port: partisan_port} end)
    end

  config :dojo, :discovery, :local
  config :dojo, :cluster_adapter, Dojo.Cluster.MDNS.PartisanAdapter
  config :dojo, routing_strategy: Dojo.Cluster.Routing.Local

  config :partisan,
    name: String.to_atom(partisan_name),
    listen_addrs: listen_addrs,
    peer_discovery: %{
      enabled: true,
      type: Dojo.Cluster.MDNS.PartisanAdapter,
      initial_delay: 2_000,
      polling_interval: 5_000,
      timeout: 5_000,
      config: %{
        service: "_erlang._tcp.local",
        timeout_ms: 2_000
      }
    }
end

# LAN nodes share a compiled application, never a SQLite journal. The wrapper
# provides these values before each node starts.
if config_env() == :lan do
  lan_dir = System.fetch_env!("DOJO_LAN_DIR")
  node = System.fetch_env!("DOJO_LAN_NODE")

  keep_opts = [
    database: Path.join(lan_dir, "keep#{node}.db"),
    priv: "priv/keep",
    journal_mode: :wal,
    busy_timeout: 5_000
  ]

  config :dojo, Dojo.Keep.Repo, keep_opts ++ [pool_size: 1]
  config :dojo, Dojo.Keep.Repo.Reader, keep_opts ++ [pool_size: 2]
  config :dojo, migrate_on_boot: true
end

# ── Shared Partisan config (both prod and local) ──────────────────────
config :partisan,
  authentication: :partisan_auth_hmac,
  peer_service_manager: :partisan_hyparview_peer_service_manager,
  # Remote callers must survive as routable references. With both disabled, a pid
  # arriving in a request is a foreign pid: `partisan_rpc`'s reply path hands it to
  # `partisan:forward_message/3', whose `is_pid' clause calls `erlang:send/2' on a
  # pid that belongs to another node — `badarg` without disterl, and the RPC worker
  # crashes on every reply to a remote caller.
  pid_encoding: true,
  ref_encoding: true,
  hyparview: %{
    active_max_size: 5,
    active_min_size: 3,
    passive_max_size: 15,
    random_promotion_interval: 3_000,
    shuffle_interval: 10_000,
    shuffle_k_active: 3,
    shuffle_k_passive: 4
  },
  channels: %{
    gossip: %{monotonic: false, parallelism: 1, compression: false},
    undefined: %{monotonic: false, parallelism: 1, compression: false},
    # Direct messages (PubSub `direct_broadcast`) ride this channel. A monotonic
    # channel suppresses sends under queue pressure and still answers `ok`, so a
    # directed message could be dropped without a trace (D070.4). Only the data
    # channel carries supersedable state.
    control: %{monotonic: false, parallelism: 1},
    data: %{monotonic: true, parallelism: 2, compression: true},
    partisan_membership: %{monotonic: false, parallelism: 1, compression: true}
  },
  phi_threshold: 12.0,
  secret: System.get_env("DOJO_CLUSTER_SECRET") || "dev_secret",
  gossip_interval: 1000,
  # One ceiling for one connection attempt, the same everywhere (D070). A peer
  # that cannot answer should not cost us an unbounded wait, but the value
  # belongs to the network: LAN answers in milliseconds, a relayed or wide-area
  # peer may not. Stale addresses are removed by the §4.3 eviction path, not by
  # making every attempt impatient.
  connect_timeout: String.to_integer(System.get_env("PARTISAN_CONNECT_TIMEOUT") || "5000"),
  # A failed observation backs off; the cap is low on purpose, because a slow
  # backend that is classified as failing must not silently stop discovery for a
  # minute — the roamed node needs to be found again inside that window.
  retry_max: 10_000,

  # Every broadcast handler that must disseminate declares its group (D070.3).
  # Without this the handler's broadcast_data/1 runs locally and the cast lands
  # on an unstarted atom: `ok` with no recipient.
  broadcast_mods: [:partisan_plumtree_backend, Phoenix.PubSub.Partisan.Handler],
  # A roamed peer leaves a half-open socket behind; the OS default keepalive is
  # measured in hours, and until the socket is dead the old spec stays "connected"
  # and nothing replaces it. ~25 s to detection.
  tcp_keepalive: %{idle: 10, interval: 5, count: 3},
  # Detection is idle-gated and gossip keeps a dead path's socket busy, so the
  # keepalive above never fires: this ping is what notices. Upstream's defaults
  # (20 s + 10 s x 5) measured 87 s to re-adopt a roamed peer; 10 s + 5 s x 3 ≈ 25 s.
  connection_ping: %{enabled: true, idle_timeout: 10_000, timeout: 5_000, max_attempts: 3},
  # A sender faster than its socket grows the connection mailbox without bound;
  # `infinity` is upstream's default and is not a sane one on a shared cluster.
  # Refuse the send instead, so pressure surfaces as `{error, overloaded}`.
  connection_high_watermark: 5_000,
  listen_options: listen_options

# The adapter is its own app (vendor/phx_pubsub_partisan) and reads its own key.
# Only the control channel is a knob: the data channel is fixed at `:data` by
# the handler's broadcast_channel/0, so a `channel_data` setting here would lie.
config :phx_pubsub_partisan, Phoenix.PubSub.Partisan, channel_control: :control

# Keep journal path — runtime, never inside a Burrito extract (id:keep-ms-sqlite-path).
# KEEP_PATH wins. Else beside the release, since a server release has no home
# to speak of (nobody's is /nonexistent); only the desktop build falls to $HOME.
if config_env() in [:prod, :local] do
  keep_home =
    case {config_env(), System.get_env("RELEASE_ROOT")} do
      # Desktop (Burrito): home, never the extract, which is wiped per version.
      {:local, _} -> Path.join(System.user_home!(), ".dojo")
      {_, nil} -> Path.join(System.user_home!(), ".dojo")
      {_, root} -> Path.join(root, "data")
    end

  keep_path = System.get_env("KEEP_PATH") || Path.join(keep_home, "keep.db")

  keep_dir = Path.dirname(keep_path)
  File.mkdir_p!(keep_dir)

  # A release has no mix task to migrate with, and the volume only exists here.
  config :dojo, migrate_on_boot: true

  keep_opts = [
    database: keep_path,
    priv: "priv/keep",
    journal_mode: :wal,
    busy_timeout: 5_000
  ]

  # Writer is one connection; Reader is the WAL read pool (id:kb-10).
  config :dojo, Dojo.Keep.Repo, keep_opts ++ [pool_size: 1]
  config :dojo, Dojo.Keep.Repo.Reader, keep_opts ++ [pool_size: 10]
end

if config_env() == :prod do
  # database_url =
  #   System.get_env("DATABASE_URL") ||
  #     raise """
  #     environment variable DATABASE_URL is missing.
  #     For example: ecto://USER:PASS@HOST/DATABASE
  #     """

  # maybe_ipv6 = if System.get_env("ECTO_IPV6") in ~w(true 1), do: [:inet6], else: []

  # config :dojo, Dojo.Repo,
  #   # ssl: true,
  #   url: database_url,
  #   pool_size: String.to_integer(System.get_env("POOL_SIZE") || "10"),
  #   socket_options: maybe_ipv6

  # The secret key base is used to sign/encrypt cookies and other secrets.
  # A default value is used in config/dev.exs and config/test.exs but you
  # want to use a different value for prod and you most likely don't want
  # to check this value into version control, so we use an environment
  # variable instead.
  secret_key_base =
    System.get_env("SECRET_KEY_BASE") ||
      raise """
      environment variable SECRET_KEY_BASE is missing.
      You can generate one by calling: mix phx.gen.secret
      """

  host = System.get_env("PHX_HOST")
  port = String.to_integer(System.get_env("PORT") || "4000")
  managed? = Enum.any?(~w(FLY_MACHINE_ID FLY_APP_NAME FLY_PRIVATE_IP POD_IP), &System.get_env/1)
  bare_ip = unless managed?, do: System.get_env("PARTISAN_IP")

  config :dojo, :dns_cluster_query, System.get_env("DNS_CLUSTER_QUERY")

  config :dojo, DojoWeb.Endpoint,
    url: [host: host || "example.com", port: 443, scheme: "https"],
    http: [
      # Enable IPv6 and bind on all interfaces.
      # Set it to  {0, 0, 0, 0, 0, 0, 0, 1} for local network only access.
      # See the documentation on https://hexdocs.pm/bandit/Bandit.html#t:options/0
      # for details about using IPv6 vs IPv4 and loopback vs public addresses.
      ip: {0, 0, 0, 0, 0, 0, 0, 0},
      port: port
    ],
    secret_key_base: secret_key_base

  private_lan? =
    case bare_ip && :inet.parse_ipv4_address(String.to_charlist(bare_ip)) do
      {:ok, {10, _, _, _}} -> true
      {:ok, {172, n, _, _}} when n in 16..31 -> true
      {:ok, {192, 168, _, _}} -> true
      _ -> false
    end

  if bare_ip && host do
    config :dojo, DojoWeb.Endpoint, check_origin: ["https://#{host}"]
  end

  if private_lan? and is_nil(host) do
    config :dojo, :guest_seats, true

    config :dojo, DojoWeb.Endpoint,
      url: [host: bare_ip, port: port, scheme: "http"],
      check_origin: ["http://#{bare_ip}:#{port}"]
  end

  # ## SSL Support
  #
  # To get SSL working, you will need to add the `https` key
  # to your endpoint configuration:
  #
  #     config :dojo, DojoWeb.Endpoint,
  #       https: [
  #         ...,
  #         port: 443,
  #         cipher_suite: :strong,
  #         keyfile: System.get_env("SOME_APP_SSL_KEY_PATH"),
  #         certfile: System.get_env("SOME_APP_SSL_CERT_PATH")
  #       ]
  #
  # The `cipher_suite` is set to `:strong` to support only the
  # latest and more secure SSL ciphers. This means old browsers
  # and clients may not be supported. You can set it to
  # `:compatible` for wider support.
  #
  # `:keyfile` and `:certfile` expect an absolute path to the key
  # and cert in disk or a relative path inside priv, for example
  # "priv/ssl/server.key". For all supported SSL configuration
  # options, see https://hexdocs.pm/plug/Plug.SSL.html#configure/1
  #
  # We also recommend setting `force_ssl` in your config/prod.exs,
  # ensuring no data is ever sent via http, always redirecting to https:
  #
  #     config :dojo, DojoWeb.Endpoint,
  #       force_ssl: [hsts: true]
  #
  # Check `Plug.SSL` for all available options in `force_ssl`.

  # ## Configuring the mailer
  #
  # In production you need to configure the mailer to use a different adapter.
  # Also, you may need to configure the Swoosh API client of your choice if you
  # are not using SMTP. Here is an example of the configuration:
  #
  #     config :dojo, Dojo.Mailer,
  #       adapter: Swoosh.Adapters.Mailgun,
  #       api_key: System.get_env("MAILGUN_API_KEY"),
  #       domain: System.get_env("MAILGUN_DOMAIN")
  #
  # For this example you need include a HTTP client required by Swoosh API client.
  # Swoosh supports Hackney and Finch out of the box:
  #
  #     config :swoosh, :api_client, Swoosh.ApiClient.Hackney
  #
  # See https://hexdocs.pm/swoosh/Swoosh.html#module-installation for details.
end
