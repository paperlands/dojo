defmodule DojoWeb.ShellWireTest do
  use ExUnit.Case, async: true

  alias DojoWeb.ShellLive.OuterShell

  @wire_path Path.expand("../../../priv/shell/wire.json", __DIR__)
  @wire @wire_path |> File.read!() |> Jason.decode!()
  @events Map.fetch!(@wire, "events")

  @shell_live Path.expand("../../../lib/dojo_web/live/shell_live.ex", __DIR__)
  @heex_files [
    Path.expand("../../../lib/dojo_web/live/shell_live.html.heex", __DIR__),
    Path.expand("../../../lib/dojo_web/components/outer_shell.ex", __DIR__),
    Path.expand("../../../lib/dojo_web/components/deck.ex", __DIR__),
    Path.expand("../../../lib/dojo_web/components/disciple_strip.ex", __DIR__)
  ]

  describe "priv/shell/wire.json — single Shell Elixir↔JS contract" do
    test "every entry has a valid direction and offline posture" do
      for {name, spec} <- @events do
        assert spec["dir"] in ["s->c", "c->s", "hybrid", "dom"],
               "#{name}: invalid dir #{inspect(spec["dir"])}"

        assert spec["offline"] in ["local", "reconcile", "best-effort"],
               "#{name}: invalid offline #{inspect(spec["offline"])}"
      end
    end

    test "every push_event in ShellLive is declared s->c or hybrid" do
      src = File.read!(@shell_live)

      pushed =
        Regex.scan(~r/push_event\([^,]+,\s*"([^"]+)"/, src)
        |> Enum.map(fn [_, name] -> name end)
        |> Enum.uniq()

      assert pushed != []

      for name <- pushed do
        spec = Map.get(@events, name)
        assert spec, "ShellLive push_event(#{inspect(name)}) missing from priv/shell/wire.json"

        assert spec["dir"] in ["s->c", "hybrid"],
               "ShellLive push_event(#{inspect(name)}) has dir=#{inspect(spec["dir"])}"
      end
    end

    test "every handle_event in ShellLive is declared c->s" do
      src = File.read!(@shell_live)

      handled =
        Regex.scan(~r/def\s+handle_event\(\s*"([^"]+)"/, src)
        |> Enum.map(fn [_, name] -> name end)
        |> Enum.uniq()

      assert handled != []

      for name <- handled do
        spec = Map.get(@events, name)
        assert spec, "ShellLive handle_event(#{inspect(name)}) missing from priv/shell/wire.json"

        assert spec["dir"] == "c->s",
               "ShellLive handle_event(#{inspect(name)}) has dir=#{inspect(spec["dir"])}"
      end
    end

    test "every JS.dispatch(phx:...) in Shell templates/components is declared dom or hybrid" do
      dispatched =
        @heex_files
        |> Enum.flat_map(fn path ->
          src = File.read!(path)

          Regex.scan(~r/JS\.dispatch\("phx:([^"]+)"/, src)
          |> Enum.map(fn [_, name] -> {Path.basename(path), name} end)
        end)
        |> Enum.uniq()

      assert dispatched != []

      for {file, name} <- dispatched do
        spec = Map.get(@events, name)
        assert spec, "#{file} JS.dispatch(phx:#{name}) missing from priv/shell/wire.json"

        assert spec["dir"] in ["dom", "hybrid"],
               "#{file} JS.dispatch(phx:#{name}) has dir=#{inspect(spec["dir"])}"
      end
    end

    test "every phx-click / phx-blur bare string event in shell_live.html.heex is declared c->s" do
      src = File.read!(hd(@heex_files))

      events =
        Regex.scan(~r/phx-(?:click|blur)="([^"]+)"/, src)
        |> Enum.map(fn [_, name] -> name end)
        |> Enum.uniq()

      for name <- events do
        spec = Map.get(@events, name)

        assert spec,
               "shell_live.html.heex event #{inspect(name)} missing from priv/shell/wire.json"

        assert spec["dir"] == "c->s"
      end
    end

    test "OuterShell.payload_keys/0 matches wire.json seeOuterShell.keys" do
      wire_keys = @events["seeOuterShell"]["keys"] |> Enum.map(&String.to_atom/1) |> Enum.sort()
      assert Enum.sort(OuterShell.payload_keys()) == wire_keys
    end
  end
end
