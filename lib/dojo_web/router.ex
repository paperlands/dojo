defmodule DojoWeb.Router do
  use DojoWeb, :router

  defp shell_renewal(%{request_path: "/shell"} = conn, _) do
    conn = put_resp_header(conn, "vary", "x-dojo-lv-id")

    with [id] <- get_req_header(conn, "x-dojo-lv-id"),
         true <- Regex.match?(~r/\Aphx-[a-zA-Z0-9_-]{16}\z/, id) do
      conn
      |> assign(:renew_id, id)
      |> put_root_layout(false)
      |> put_resp_header("cache-control", "private, no-store")
    else
      _ -> conn
    end
  end

  defp shell_renewal(conn, _), do: conn

  pipeline :browser do
    plug :accepts, ["html"]
    plug :fetch_session
    plug :fetch_live_flash
    plug :put_root_layout, html: {DojoWeb.Layouts, :root}
    plug :protect_from_forgery
    plug :put_secure_browser_headers
    plug :shell_renewal
  end

  pipeline :api do
    plug :accepts, ["json"]
  end

  pipeline :read do
    plug :accepts, ["html", "json"]
  end

  scope "/paperlang", DojoWeb do
    get "/:version", PaperLangController, :show
    options "/:version", PaperLangController, :options
  end

  scope "/", DojoWeb do
    pipe_through :browser

    get "/", PageController, :home
    get "/shell/update", PageController, :desk_update

    live_session :dojo_session,
      on_mount: [{DojoWeb.Session, :anon}] do
      live("/shell", ShellLive, :index)
      live("/welcome", BootLive, :index)
    end
  end

  scope "/", DojoWeb do
    pipe_through :api

    get "/keeps", KeepController, :latest
    get "/keeps/:ref/history", KeepController, :history
  end

  scope "/", DojoWeb do
    get "/keeps/:id/image", KeepController, :image
    get "/keeps/:id/card.png", KeepController, :card
  end

  scope "/", DojoWeb do
    pipe_through :read

    get "/keeps/:ref", KeepController, :pull
  end

  if Application.compile_env(:dojo, :dev_routes) do
    import Phoenix.LiveDashboard.Router

    scope "/dev" do
      pipe_through :browser

      live_dashboard "/dashboard", metrics: DojoWeb.Telemetry
      forward "/mailbox", Plug.Swoosh.MailboxPreview
    end
  end
end
