defmodule DojoWeb.Router do
  use DojoWeb, :router

  pipeline :browser do
    plug :accepts, ["html"]
    plug :fetch_session
    plug :fetch_live_flash
    plug :put_root_layout, html: {DojoWeb.Layouts, :root}
    plug :protect_from_forgery
    plug :put_secure_browser_headers
  end

  pipeline :api do
    plug :accepts, ["json"]
  end

  # An app-open and its row behind one address (id:la-fork-pull). html first: a
  # pasted link with no opinion loads the app, never a wall of JSON.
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

    live_session :dojo_session,
      on_mount: [{DojoWeb.Session, :anon}] do
      live("/shell", ShellLive, :index)
      live("/welcome", BootLive, :index)
    end
  end

  scope "/", DojoWeb do
    pipe_through :api

    # The read ladder: a room, a river, a moment, a picture. All open — privacy
    # is residence, and the room holds only what was already shipped. The binds
    # defend authorship on the way IN (id:ka-rule).
    get "/keeps", KeepController, :latest
    # One river, cursored (id:ka-door-shape). Revalidates — a work is a
    # continuant and its head moves.
    get "/keeps/:ref/history", KeepController, :history
  end

  # Immutable picture and rendered unfurl card (id:kb-13, id:la-fork-pull).
  # Outside `:api` so crawlers sending `Accept: image/png` never hit 406.
  scope "/", DojoWeb do
    get "/keeps/:id/image", KeepController, :image
    get "/keeps/:id/card.png", KeepController, :card
  end

  # One moment, two readers: a person is sent into the shell seated on the keep,
  # the app asks for the row with `accept: application/json` (or `*/*` → html,
  # the first format, so a pasted link always opens the app).
  scope "/", DojoWeb do
    pipe_through :read

    get "/keeps/:ref", KeepController, :pull
  end

  # Enable LiveDashboard and Swoosh mailbox preview in development
  if Application.compile_env(:dojo, :dev_routes) do
    # If you want to use the LiveDashboard in production, you should put
    # it behind authentication and allow only admins to access it.
    # If your application does not have an admins-only section yet,
    # you can use Plug.BasicAuth to set up some basic authentication
    # as long as you are also using SSL (which you should anyway).
    import Phoenix.LiveDashboard.Router

    scope "/dev" do
      pipe_through :browser

      live_dashboard "/dashboard", metrics: DojoWeb.Telemetry
      forward "/mailbox", Plug.Swoosh.MailboxPreview
    end
  end
end
