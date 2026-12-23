defmodule Dojo.MixProject do
  use Mix.Project

  def cli, do: [preferred_envs: ["verify.desk": :test]]

  def project do
    [
      app: :dojo,
      version: "0.7.0",
      elixir: "~> 1.18",
      elixirc_paths: elixirc_paths(Mix.env()),
      start_permanent: Mix.env() in [:prod, :local],
      aliases: aliases(),
      deps: deps(),
      listeners: [Phoenix.CodeReloader],
      compilers: [:phoenix_live_view] ++ Mix.compilers(),
      releases: releases(),
      usage_rules: usage_rules()
    ]
  end

  # Configuration for the OTP application.
  #
  # Type `mix help compile.app` for more information.
  def application do
    [
      mod: {Dojo.Application, []},
      extra_applications: [:logger, :runtime_tools, :inets]
    ]
  end

  # Specifies which paths to compile per environment.
  defp elixirc_paths(:test), do: ["lib", "test/support"]
  defp elixirc_paths(_), do: ["lib"]

  # Specifies your project dependencies.
  #
  # Type `mix help deps` for examples and options.
  defp deps do
    [
      {:credo, "~> 1.7", only: [:dev, :test], runtime: false},
      {:usage_rules, "~> 1.1", only: :dev},
      {:lazy_html, ">= 0.0.0", only: :test},
      {:phoenix, "~> 1.8"},
      {:phoenix_ecto, "~> 4.4"},
      {:ecto_sql, "~> 3.10"},
      {:ecto_sqlite3, "~> 0.27.0"},
      {:phoenix_html, "~> 4.0"},
      {:phoenix_live_reload, "~> 1.5", only: :dev},
      {:phoenix_live_view, "~> 1.2.0"},
      {:phoenix_pubsub, "~> 2.2"},
      {:floki, ">= 0.30.0", only: :test},
      {:phoenix_live_dashboard, "~> 0.9.1"},
      {:esbuild, "~> 0.9", runtime: Mix.env() == :dev},
      {:tailwind, "~> 0.5", runtime: Mix.env() == :dev},
      {:heroicons,
       github: "tailwindlabs/heroicons",
       tag: "v2.1.1",
       sparse: "optimized",
       app: false,
       compile: false,
       depth: 1},
      {:swoosh, "~> 1.5"},
      {:finch, "~> 0.13"},
      {:telemetry, "~> 1.4"},
      {:telemetry_metrics, "~> 1.0"},
      {:telemetry_poller, "~> 1.0"},
      {:gettext, "~> 1.0"},
      {:jason, "~> 1.2"},
      {:nebulex, "~> 3.1"},
      {:nebulex_distributed, "~> 3.3"},
      {:shards, "~> 1.1.1"},
      {:observer_cli, "~> 2.0"},
      {:dns_cluster, "~> 0.2"},
      {:bandit, "~> 1.2"},
      {:elixirkit, github: "livebook-dev/elixirkit"},
      {:partisan, partisan_dep()},
      # The PubSub adapter is its own app on purpose: a host compile unloads
      # every module it recompiles, and the Gate's tracker calls the adapter by
      # atom every 3s. Deps are never purged — see vendor/phx_pubsub_partisan.
      {:phx_pubsub_partisan, path: "vendor/phx_pubsub_partisan"},
      {:recon, "~> 2.5"},
      # Dynamic OG preview card rasterizer; gated out of :local Burrito builds
      # so 32-bit/cross desktop installers never pull Rustler NIFs.
      {:resvg, "~> 0.6.0", only: [:dev, :test, :prod]}
    ]
  end

  defp usage_rules do
    [
      file: "AGENTS.md",
      usage_rules: [],
      skills: [
        location: ".agents/skills",
        build: [
          "phoenix-framework": [
            description:
              "Use this skill when working with Phoenix Framework — controllers, LiveViews, routing, PubSub, Presence, and the web layer.",
            usage_rules: [:phoenix, ~r/^phoenix_/]
          ]
        ]
      ]
    ]
  end

  defp partisan_dep() do
    if path = System.get_env("PARTISAN_PATH") do
      [path: local_path!("PARTISAN_PATH", path)]
    else
      # Pinned by SHA, not a branch: a branch name in mix.exs is what let the
      # lock drift to the v5 tip while the source assumed v6 (D070). The SHA is
      # the reviewed `reorg/v6.3.2-repair` tip; repairs live in the fork, not an overlay.
      [github: "paperlands/partisan", ref: "2a1ecd28cdeac6b4bbf798d717d9667d32e2db32"]
    end
  end

  # Mix expands a `path:` requirement against the project that declared it, and
  # the vendored adapter declares partisan too: a relative PARTISAN_PATH names
  # two different directories. Absolute, or fail before the lock is touched.
  defp local_path!(var, path) do
    Path.type(path) == :absolute || Mix.raise("#{var} must be absolute, got: #{path}")
    path
  end

  # Aliases are shortcuts or tasks specific to the current project.
  # For example, to install project dependencies and perform other setup tasks, run:
  #
  #     $ mix setup
  #
  # See the documentation for `Mix` for more info on aliases.

  defp aliases do
    [
      setup: [
        "deps.get",
        "compile",
        "ecto.create",
        "ecto.migrate",
        "assets.setup",
        "assets.build",
        "assets.deploy"
      ],
      "ecto.setup": ["ecto.create", "ecto.migrate"],
      "ecto.reset": ["ecto.drop", "ecto.setup"],
      test: ["ecto.create --quiet", "ecto.migrate --quiet", "test"],
      "assets.setup": ["tailwind.install --if-missing", "esbuild.install --if-missing"],
      # press.codex: id→{name,title} index for the weave resolver (Shoot 0 / Q2),
      # and the vendor recast into priv/static/codex (what the web reaches).
      "press.codex": &press_codex/1,
      # verify.assets wraps the deploy build (id:assets-bundle-boundary).
      "verify.assets": &verify_assets/1,
      "verify.desk": [
        "compile",
        "verify.assets",
        "tailwind dojo --minify",
        "run --no-start scripts/verify/desk_assets.exs"
      ],
      "assets.build": [
        "press.codex",
        "tailwind dojo",
        "esbuild dojo",
        "esbuild dojo_video"
      ],
      "assets.deploy": [
        "press.codex",
        "tailwind dojo --minify",
        "verify.assets",
        "phx.digest"
      ]
    ]
  end

  # The press is a projection OF the corpus, so it only runs where the corpus
  # stands. Images ship the committed vendor, never codex/ (see .dockerignore) —
  # no corpus there, nothing to press, and the build must not care.
  defp press_codex(args) do
    if File.dir?("codex/fragments") do
      Mix.Task.run("cmd", ["node", "scripts/codex/press_codex_index.mjs" | args])
    else
      Mix.shell().info("press.codex: no codex/fragments here — skipped")
    end
  end

  # id:assets-bundle-boundary — the contract this enforces, in one line: every
  # synchronous browser dependency is either bundled or refused, never left to
  # become a runtime require. esbuild only reports externals as success, so the
  # artifact and the metafile are the witnesses. Own outdir: this asserts on the
  # thing the browser receives, independent of when phx.digest runs.
  # id:assets-bundle-boundary — the build is the witness, not a pattern match: if
  # a synchronous dependency was externalized the metafile records it as an
  # external import, and the browser gets a __require call it cannot honour.
  # Names nothing, so it cannot go stale when a vendored file is deleted; Linux
  # cannot fail it (it never externalizes), Windows can.
  #
  # Builds to a scratch dir and publishes only verified bytes: a failing build
  # must not leave a broken bundle where the dev server serves it (learned the
  # hard way — the falsification run leaked one into priv/static).
  defp verify_assets(_args) do
    out = Path.join(System.tmp_dir!(), "dojo-verify-assets")
    meta = Path.join(out, "meta.json")
    File.rm_rf!(out)
    File.mkdir_p!(out)

    # The configured --outdir loses to this one (esbuild: last wins).
    outputs =
      Enum.reduce(~w(dojo dojo_video), %{}, fn profile, outputs ->
        Mix.Task.run("esbuild", [profile, "--minify", "--outdir=#{out}", "--metafile=#{meta}"])
        built = meta |> File.read!() |> Jason.decode!() |> Map.fetch!("outputs")
        Map.merge(outputs, built)
      end)

    if Enum.any?(outputs, fn {_entry, info} ->
         info["entryPoint"] == "js/app.js" and
           Map.has_key?(info["inputs"], "js/utils/mediabunny.min.mjs")
       end) do
      Mix.raise("verify.assets: the app bundle includes the on-demand video encoder")
    end

    externals =
      for {_entry, info} <- outputs,
          import <- info["imports"] || [],
          import["external"] == true,
          uniq: true,
          do: "#{import["path"]} (#{import["kind"]})"

    if externals != [] do
      File.rm_rf!(out)

      Mix.raise("""
      verify.assets: the bundle has external imports, which ship as runtime require():
        #{Enum.join(externals, "\n  ")}
      Bundle the dependency, or make it an approved runtime import (non-analyzable specifier).
      """)
    end

    "app.js"
    |> then(&File.read!(Path.join(out, &1)))
    |> String.contains?("sourceMappingURL=data:")
    |> if(do: Mix.raise("verify.assets: deploy artifact carries an inline sourcemap"))

    dest = "priv/static/assets/js"
    File.mkdir_p!(dest)

    for entry <- File.ls!(out), entry != "meta.json" do
      File.cp_r!(Path.join(out, entry), Path.join(dest, entry))
    end

    File.rm_rf!(out)
  end

  def releases do
    [
      dojo: [
        steps: [:assemble, &prune_journals/1] ++ desktop_steps(),
        # The desktop release carries its own ERTS, built natively on the host
        # that ships it. No cross-compiled runtime, no ERTS download at wrap
        # time: one `mix release` per platform, packaged by Tauri.
        include_executables_for: [:unix, :windows],
        # ElixirKit.Release.codesign/1 always passes `--options runtime`, so the
        # signed binaries must carry the BEAM's hardened-runtime exceptions.
        # Without this the ad-hoc signature is a hardened runtime with no JIT
        # exception: the VM dies on boot and exqlite.so will not load.
        entitlements: Path.join(__DIR__, "rel/app/src-tauri/App.entitlements")
      ]
    ]
  end

  # Desktop is MIX_ENV=local (start_permanent, server: true, ~/.dojo all key
  # off it in config/runtime.exs). Server releases (:prod) must never carry a
  # desktop COOKIE or be signed with a desktop identity.
  defp desktop_steps do
    if Mix.env() == :local do
      [&remove_cookie/1] ++ codesign_step()
    else
      []
    end
  end

  # macOS arm64 will not execute an unsigned Mach-O, and Tauri signs the app
  # bundle without descending into it, so every binary in the release is signed
  # here. Off macOS this is a no-op. DOJO_SKIP_CODESIGN=1 is the escape hatch
  # for a host with no codesign at all.
  defp codesign_step do
    if System.get_env("DOJO_SKIP_CODESIGN") == "1" do
      []
    else
      [&codesign_release/1]
    end
  end

  # A Developer ID goes through ElixirKit verbatim — it passes `--timestamp`,
  # which only a Developer ID can honour. An ad-hoc identity, which is all we
  # have until the certificate exists, is signed here instead: the same walk
  # and the same entitlements, without the timestamp, because
  # `codesign --sign - --timestamp` fails.
  defp codesign_release(%Mix.Release{} = release) do
    cond do
      :os.type() != {:unix, :darwin} -> release
      developer_id?() -> ElixirKit.Release.codesign(release)
      true -> ad_hoc_sign(release)
    end
  end

  defp developer_id? do
    case System.get_env("APPLE_SIGNING_IDENTITY") do
      identity when identity in [nil, "", "-"] -> false
      _ -> true
    end
  end

  # ElixirKit's walk, minus the timestamp. `--options runtime` stays: the
  # entitlements only mean anything under the hardened runtime.
  defp ad_hoc_sign(%Mix.Release{path: path} = release) do
    entitlements = release.options[:entitlements]

    # The same walk Livebook/ElixirKit does, widened twice: `-perm -111` wants
    # u+g+o execute, so a 0700 binary would be skipped; and a NIF can be 0644,
    # so extension is a candidate too. `file` decides — this list may include
    # non-Mach-O and costs nothing.
    script =
      "find \"#{path}\" -type f \\( -perm -u+x -o -name '*.so' -o -name '*.dylib' \\) " <>
        "-exec sh -c 'file \"$1\" | grep --silent Mach-O && echo \"$1\"' _ {} \\;"

    {output, 0} = System.cmd("sh", ["-c", script])

    binaries = String.split(output, "\n", trim: true)
    Mix.shell().info("codesign(ad-hoc): signing #{length(binaries)} Mach-O files")

    Enum.each(binaries, fn binary ->
      args =
        ["--force", "--options", "runtime", "--sign", "-"] ++
          if(entitlements, do: ["--entitlements", entitlements], else: []) ++
          [binary]

      case System.cmd("codesign", args, stderr_to_stdout: true) do
        {_, 0} -> :ok
        {output, code} -> Mix.raise("codesign failed (#{code}) on #{binary}:\n#{output}")
      end
    end)

    release
  end

  # priv/ ships whole, so a keep_dev.db left in the tree would ride into an
  # installer carrying its author's journal. Only the migrations belong here.
  defp prune_journals(%Mix.Release{path: path} = release) do
    [path, "lib", "dojo-*", "priv", "keep", "*.db*"]
    |> Path.join()
    |> Path.wildcard()
    |> Enum.each(fn stray ->
      Mix.shell().info("prune_journals: #{Path.relative_to(stray, path)}")
      File.rm!(stray)
    end)

    release
  end

  # One build-time cookie shipped to every install would let any Dojo on the
  # LAN join another's cluster. Desktop assemblies drop it; each install then
  # generates its own. (Server releases keep theirs.)
  defp remove_cookie(%Mix.Release{path: path} = release) do
    File.rm(Path.join(path, "releases/COOKIE"))
    release
  end
end
