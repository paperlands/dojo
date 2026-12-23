defmodule DojoWeb.Endpoint do
  use Phoenix.Endpoint, otp_app: :dojo

  @session_options [
    store: :cookie,
    key: "_dojo_key",
    signing_salt: "OAtggDhk",
    same_site: "Lax"
  ]

  socket "/live", Phoenix.LiveView.Socket,
    websocket: [connect_info: [session: @session_options], fullsweep_after: 20, compress: true],
    longpoll: [connect_info: [session: @session_options]]

  plug Plug.Static,
    at: "/",
    from: :dojo,
    only: ~w(sw.js),
    headers: %{"cache-control" => "no-cache, no-store, must-revalidate"}

  plug DojoWeb.WebManifest

  plug Plug.Static,
    at: "/",
    from: :dojo,
    gzip: false,
    only: DojoWeb.static_paths()

  plug DojoWeb.Plugs.FlyReplay

  plug Plug.Static,
    at: "/frames",
    from: {:dojo, "priv/static/frames"},
    gzip: true,
    headers: %{
      "cache-control" => "no-store, no-cache, must-revalidate, max-age=0",
      "pragma" => "no-cache",
      "expires" => "0"
    }

  if code_reloading? do
    socket "/phoenix/live_reload/socket", Phoenix.LiveReloader.Socket
    plug Phoenix.LiveReloader
    plug Phoenix.CodeReloader
    plug Phoenix.Ecto.CheckRepoStatus, otp_app: :dojo
  end

  plug Plug.RequestId
  plug Plug.Telemetry, event_prefix: [:phoenix, :endpoint]

  plug Plug.Parsers,
    parsers: [:urlencoded, :multipart, :json],
    pass: ["*/*"],
    json_decoder: Phoenix.json_library()

  plug Plug.MethodOverride
  plug Plug.Head
  plug Plug.Session, @session_options
  plug DojoWeb.Router
end
