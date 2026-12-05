# This file is responsible for configuring your application
# and its dependencies with the aid of the Config module.
#
# This configuration file is loaded before any dependency and
# is restricted to this project.

# General application configuration
import Config

config :dojo,
  # Keep.Repo only — Dojo.Repo stays commented out of the tree (id:kb-10).
  # The reader never migrates; priv is set on the repo config, not derived.
  ecto_repos: [Dojo.Keep.Repo],
  generators: [timestamp_type: :utc_datetime]

# Configures the endpoint
config :dojo, DojoWeb.Endpoint,
  url: [host: "localhost"],
  adapter: Bandit.PhoenixAdapter,
  render_errors: [
    formats: [html: DojoWeb.ErrorHTML, json: DojoWeb.ErrorJSON],
    layout: false
  ],
  pubsub_server: Dojo.PubSub,
  check_origin: [
    "https://dojo.paperland.sg",
    "https://dojo.paperland.in",
    "https://thedojo.fly.dev",
    "https://paperland.fly.dev"
  ],
  live_view: [signing_salt: "ko/5Xrfn"]

# Configures the mailer
#
# By default it uses the "Local" adapter which stores the emails
# locally. You can see the emails in your browser, at "/dev/mailbox".
#
# For production it's recommended to configure a different adapter
# at the `config/runtime.exs`.
# config :dojo, Dojo.Mailer, adapter: Swoosh.Adapters.Local

# Configure esbuild (the version is required).
# ≥0.19 required for three.js r152+ static class fields: older esbuild rewrote
# `class _i{static{_i.prototype.isX=!0}}` as `var _i=class{static{_i.prototype…}}`
# where `_i` is still undefined during the static block — r185 dies at boot with
# "Cannot read properties of undefined (reading 'prototype')". Newer esbuild
# keeps a named class expression (`var _i=class __i{static{__i.prototype…}}`).
config :esbuild,
  version: "0.25.12",
  dojo: [
    # app.js is the page; journal.worker.js is the keep's durability boundary
    # (id:kb-6) — a second entry so the worker is one IIFE with its engine
    # inlined. The door loads it by the digested path in root.html.heex
    # (import.meta.url is empty under IIFE — empty-import-meta).
    # No --external here on purpose (id:assets-bundle-boundary). A path-like
    # pattern is matched against resolved filesystem paths, and its meaning
    # moves with the OS — a leading / is root-absolute on Linux and
    # volume-relative on Windows, where `/vendor/*` externalized every
    # assets/vendor/* import and shipped `__require` calls a browser cannot
    # honour ("Dynamic require of … is not supported"). Runtime-loaded modules
    # carry a non-analyzable import instead; verify.assets enforces both ends.
    args:
      ~w(js/app.js js/keep/journal.worker.js --bundle --target=es2022 --outdir=../priv/static/assets/js --alias:@=.),
    cd: Path.expand("../assets", __DIR__),
    env: %{"NODE_PATH" => [Path.expand("../deps", __DIR__), Mix.Project.build_path()]}
  ],
  dojo_video: [
    args:
      ~w(js/turtling/export/video.js --bundle --format=esm --target=es2022 --outdir=../priv/static/assets/js),
    cd: Path.expand("../assets", __DIR__)
  ]

# Configure tailwind (the version is required).
# ≥ 4.2.3 for colocated CSS; NODE_PATH resolves phoenix-colocated/dojo (lvdx-0).
config :tailwind,
  version: "4.3.3",
  dojo: [
    args: ~w(
    --input=assets/css/app.css
    --output=priv/static/assets/css/app.css
    ),
    cd: Path.expand("..", __DIR__),
    env: %{"NODE_PATH" => [Path.expand("../deps", __DIR__), Mix.Project.build_path()]}
  ]

# Configures Elixir's Logger
config :logger, :console,
  format: "$time $metadata[$level] $message\n",
  metadata: [:request_id]

# Use Jason for JSON parsing in Phoenix
config :phoenix, :json_library, Jason

config :dojo, Dojo.Cache,
  primary: [
    backend: :shards,
    partitions: System.schedulers_online(),
    gc_interval: :timer.minutes(5)
  ]

# Import environment specific config. This must remain at the bottom
# of this file so it overrides the configuration defined above.
import_config "#{config_env()}.exs"
