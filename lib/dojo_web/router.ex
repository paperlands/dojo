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
