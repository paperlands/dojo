defmodule DojoWeb.ShellLive.OuterShellTest do
  use ExUnit.Case, async: true

  require Phoenix.LiveViewTest

  alias Dojo.Turtle
  alias DojoWeb.ShellLive.OuterShell

  defp ok(source \\ "fw 100"), do: %Turtle{state: :success, source: source, time: 1}
  defp err(source \\ "fw"), do: %Turtle{state: :error, source: source, time: 2}

  describe "observe/2 — one uniform clause" do
    test "success sets both origin and last_good" do
      shell = OuterShell.observe(%OuterShell{}, ok())
      assert shell.origin == ok()
      assert shell.last_good == ok()
    end

    test "error sets origin but keeps the previous last_good" do
      shell =
        %OuterShell{}
        |> OuterShell.observe(ok("good"))
        |> OuterShell.observe(err("broken"))

      assert shell.origin.state == :error
      assert shell.origin.source == "broken"
      assert shell.last_good.source == "good"
    end

    test "ignores non-turtles" do
      shell = %OuterShell{origin: ok()}
      assert OuterShell.observe(shell, :nope) == shell
    end
  end

  describe "render_intent/1 — derived, not branched per event" do
    test "watch pushes the current origin even when it is an error (#5 inversion)" do
      shell = OuterShell.observe(%OuterShell{view: :watch}, err())
      assert {:push, %Turtle{state: :error}} = OuterShell.render_intent(shell)
    end

    test "watch pushes origin on success" do
      shell = OuterShell.observe(%OuterShell{view: :watch}, ok())
      assert {:push, %Turtle{state: :success}} = OuterShell.render_intent(shell)
    end

    test "recall pushes the last good" do
      shell =
        %OuterShell{view: :recall}
        |> OuterShell.observe(ok("good"))
        |> OuterShell.observe(err("broken"))
        |> Map.put(:view, :recall)

      assert {:push, %Turtle{source: "good"}} = OuterShell.render_intent(shell)
    end

    test "recall holds when a new LV has no last_good yet" do
      shell = %OuterShell{view: :recall} |> OuterShell.observe(err("broken"))
      assert :hold = OuterShell.render_intent(shell)
    end

    test "draft with frozen baseline holds (does not disturb the draft)" do
      shell = OuterShell.observe(%OuterShell{view: :draft, draft_live: false}, ok())
      assert :hold = OuterShell.render_intent(shell)
    end

    test "draft with live baseline streams origin into the merge original" do
      shell = OuterShell.observe(%OuterShell{view: :draft, draft_live: true}, ok())
      assert {:push, %Turtle{state: :success}} = OuterShell.render_intent(shell)
    end

    test "holds when there is nothing to show" do
      assert :hold = OuterShell.render_intent(%OuterShell{})
    end
  end

  describe "UI actions only set the selector" do
    test "draft/1 auto-runs (live) when their code isn't in error" do
      shell = OuterShell.draft(%OuterShell{origin: ok()})
      assert shell.view == :draft
      assert shell.draft_live == true
    end

    # A draft over an error used to start frozen, so there was no runtime and no
    # error signal — and since a dead cell makes the whole document :error, that
    # was nearly every draft. Intervening on broken code is the case that most
    # needs to run.
    test "draft/1 runs over an error too — that is what you drafted for" do
      shell = OuterShell.draft(%OuterShell{origin: err()})
      assert shell.view == :draft
      assert shell.draft_live == true
    end

    test "toggle_draft_live/1 switches draft execution and baseline updates together" do
      assert OuterShell.toggle_draft_live(%OuterShell{draft_live: false}).draft_live == true
      assert OuterShell.toggle_draft_live(%OuterShell{draft_live: true}).draft_live == false
    end

    test "recall/1 only engages when there is a last good" do
      with_good = %OuterShell{last_good: ok()}
      assert OuterShell.recall(with_good).view == :recall
      assert OuterShell.recall(%OuterShell{}).view == :watch
    end

    test "watch/1 returns to current code without resuming paused peer updates" do
      shell = OuterShell.watch(%OuterShell{view: :recall, draft_live: false, follow_peer: false})
      assert shell.view == :watch
      assert shell.draft_live == true
      assert shell.follow_peer == false
    end
  end

  describe "independent selector axes" do
    test "peer-update demand depends on follow_peer or draft view, not draft_live" do
      for view <- [:watch, :recall, :draft],
          follow_peer <- [false, true],
          draft_live <- [false, true] do
        shell = %OuterShell{view: view, follow_peer: follow_peer, draft_live: draft_live}
        assert OuterShell.wants_updates?(shell) == (follow_peer or view == :draft)
      end
    end

    test "a frozen draft caches new peer code without delivering a baseline" do
      shell =
        %OuterShell{view: :draft, follow_peer: false, draft_live: false}
        |> OuterShell.observe(ok("fw 20"))

      assert shell.origin.source == "fw 20"
      assert shell.last_good.source == "fw 20"
      assert OuterShell.wants_updates?(shell)
      assert OuterShell.render_intent(shell) == :hold
    end
  end

  describe "chrome names the action, not an ambiguous follow or stream mode" do
    test "chip labels distinguish peer updates from the coupled draft switch" do
      for {shell, title, event} <- [
            {%OuterShell{follow_peer: true}, "Pause peer code updates", "toggleFollowPeer"},
            {%OuterShell{follow_peer: false}, "Resume peer code updates", "toggleFollowPeer"},
            {%OuterShell{view: :draft, draft_live: true},
             "Freeze draft execution and peer baseline", "toggleDraftLive"},
            {%OuterShell{view: :draft, draft_live: false}, "Run draft and update peer baseline",
             "toggleDraftLive"}
          ] do
        html =
          Phoenix.LiveViewTest.render_component(DojoWeb.OuterShellLive,
            id: "outer-shell",
            locale: "en",
            outershell: shell
          )

        assert title in Floki.attribute(Floki.parse_fragment!(html), "[title]", "title")
        assert html =~ event
        assert html =~ "outer-selection-status"
      end
    end
  end

  describe "reflect_changed?/2 — would the watcher learn something new?" do
    test "false for a bump alone: only time and path moved" do
      refute OuterShell.reflect_changed?(ok("fw 100"), %Turtle{ok("fw 100") | time: 99})
      refute OuterShell.reflect_changed?(ok("fw 100"), %Turtle{ok("fw 100") | path: "a.png"})
    end

    test "true when the source text differs" do
      assert OuterShell.reflect_changed?(ok("fw 100"), ok("fw 200"))
    end

    test "true when there is no prior turtle to compare against" do
      assert OuterShell.reflect_changed?(nil, ok())
    end

    test "false when two envelopes are identical — no source is not no news" do
      # Was asserted true under `code_changed?` ("we can't tell"). We can tell:
      # nothing moved, so there is nothing to send. The predicate reads the
      # whole envelope, not one field.
      refute OuterShell.reflect_changed?(%Turtle{state: :success}, %Turtle{state: :success})
    end

    # The defect `code_changed?` shipped: each of these repeats the source, so
    # each was dropped at the server — along with `outerSignal`, which
    # `wants_updates?/1` documents as flowing even in a frozen draft.
    test "true when only the diagnostics moved (a runtime ailment on identical code)" do
      assert OuterShell.reflect_changed?(
               ok("fw 100"),
               %Turtle{ok("fw 100") | diagnostics: [%{"line" => 1, "message" => "budget"}]}
             )
    end

    test "true when only the state moved" do
      assert OuterShell.reflect_changed?(ok("fw 100"), %Turtle{ok("fw 100") | state: :error})
    end

    test "choice-only changes are news, while identical choices and bumps are not" do
      inherited = %{"v" => 1, "inputs" => []}
      offered = %Turtle{ok("fw 100") | choices: inherited}
      assert OuterShell.reflect_changed?(ok("fw 100"), offered)
      refute OuterShell.reflect_changed?(offered, %Turtle{offered | time: 99, path: "a.png"})
      refute OuterShell.reflect_changed?(offered, %Turtle{offered | choices: inherited})
      assert OuterShell.reflect_changed?(offered, %Turtle{offered | choices: nil})
    end

    # The gate names the bump, never the fields that matter (D025 R3), so a
    # field no test here enumerates counts the day it is added.
    test "true when a field no one enumerated moved" do
      assert OuterShell.reflect_changed?(ok("fw 100"), %Turtle{ok("fw 100") | buffer_id: "b2"})
    end

    test "true when only the projected commands moved" do
      assert OuterShell.reflect_changed?(
               %Turtle{ok("fw 100") | commands: [%{"type" => "Call"}]},
               %Turtle{ok("fw 100") | commands: []}
             )
    end
  end

  describe "a keep that signed no letters (id:kc-sign)" do
    test "the panel names the absence, never an empty possessive" do
      html =
        Phoenix.LiveViewTest.render_component(DojoWeb.OuterShellLive,
          id: "outer-shell",
          locale: "en",
          outershell: %OuterShell{
            addr: OuterShell.keep_addr(String.duplicate("a", 64)),
            name: nil,
            active: true
          }
        )

      assert html =~ "a kept work"
      refute html =~ "&#39;s code"
    end

    test "creation_title/1 names a recording even with no letters" do
      assert OuterShell.creation_title("lowe") == "lowe's creation"

      for none <- [nil, ""] do
        assert OuterShell.creation_title(none) == "a creation"
      end
    end
  end

  describe "title marquee only animates long titles" do
    test "short peer titles render static without animate-marquee" do
      html =
        Phoenix.LiveViewTest.render_component(DojoWeb.OuterShellLive,
          id: "outer-shell",
          locale: "en",
          outershell: %OuterShell{addr: "//lowe.t/hatch", name: "lowe", active: true}
        )

      assert html =~ "@lowe&#39;s code"
      refute html =~ "animate-marquee"
    end

    test "long peer titles (> 28 chars) animate with marquee" do
      long_name = "archimedes_of_syracuse_geometry"

      html =
        Phoenix.LiveViewTest.render_component(DojoWeb.OuterShellLive,
          id: "outer-shell",
          locale: "en",
          outershell: %OuterShell{addr: "//arch.t/hatch", name: long_name, active: true}
        )

      assert html =~ "@#{long_name}&#39;s code"
      assert html =~ "animate-marquee"
    end
  end

  describe "waiting is the chip's breath, not a symbol (id:hw-phases)" do
    test "the ear's half is real, the eye's half is absent" do
      html =
        Phoenix.LiveViewTest.render_component(DojoWeb.OuterShellLive,
          id: "outer-shell",
          locale: "en",
          outershell: %OuterShell{addr: "//kai.t/hatch", name: "kai"}
        )

      frag = Floki.parse_fragment!(html)
      [status] = Floki.find(frag, "#outer-selection-status")

      assert Floki.attribute(status, "class") == ["sr-only"],
             "no symbol in the middle of the glass — the chip carries the state"

      assert Floki.attribute(status, "role") == ["status"]
      assert Floki.attribute(status, "hidden") == [], "never display-gated: no layout move"
      assert Floki.attribute(status, "data-state") == [], "the client owns the hour"
      assert Floki.text(status) =~ "waiting for the selected code"
      refute html =~ "Any code still shown belongs to the previous selection"

      # the halo the CSS dims while waiting is one element, named for the state
      assert [_halo] = Floki.find(frag, "#outer-chip-halo")
      assert Floki.find(frag, ".outer-waiting") == [], "the crescent is gone"
    end

    test "the cloud is a layer in front of the glass, never a filter on the work" do
      html =
        Phoenix.LiveViewTest.render_component(DojoWeb.OuterShellLive,
          id: "outer-shell",
          locale: "en",
          outershell: %OuterShell{addr: "//kai.t/hatch", name: "kai"}
        )

      frag = Floki.parse_fragment!(html)
      [veil] = Floki.find(frag, "#outerenv .outer-veil")

      assert Floki.attribute(veil, "aria-hidden") == ["true"],
             "light in front of the glass is not a thing to read"

      assert Floki.find(frag, "#outershell .outer-veil") == [],
             "the veil sits beside the editor, not inside it: the work's pixels are untouched"

      [env] = Floki.find(frag, "#outerenv")
      children = Floki.children(env)

      assert List.last(children) |> Floki.attribute("class") == ["outer-veil"],
             "painted last in the panel = above the code"
    end
  end

  describe "payload/2 — the seeOuterShell envelope (dual of JS OUTER_SHELL_KEYS)" do
    test "emits exactly payload_keys — every Turtle field plus shell overlay" do
      turtle = %Turtle{
        state: :success,
        source: "fw 10",
        commands: [],
        diagnostics: [],
        choices: %{"v" => 1, "inputs" => []},
        time: 1,
        path: "frames/x.png",
        attend: %{line: 2},
        buffer_id: "buf-1",
        work_id: "work-1",
        base_id: "base-1"
      }

      shell = %OuterShell{
        addr: "alice",
        name: "Alice",
        view: :watch,
        draft_live: true
      }

      payload = OuterShell.payload(turtle, shell)

      assert Map.keys(payload) |> Enum.sort() == OuterShell.payload_keys() |> Enum.sort()
      assert map_size(payload) == 16
      assert payload.addr == "alice"
      assert payload.origin_name == "Alice"
      assert Map.has_key?(payload, :root)
      assert payload.view == :watch
      assert payload.draft_live == true
      assert payload.source == "fw 10"
      assert payload.choices === turtle.choices
      assert payload.path == "frames/x.png"
      assert payload.attend == %{line: 2}
      assert payload.buffer_id == "buf-1"
      assert payload.work_id == "work-1"
      assert payload.base_id == "base-1"
    end

    test "nil Turtle fields stay present as nil — not dropped (key absence is not the contract)" do
      payload = OuterShell.payload(%Turtle{state: :success, source: "fw"}, %OuterShell{addr: "a"})
      assert Map.has_key?(payload, :path)
      assert Map.has_key?(payload, :attend)
      assert Map.has_key?(payload, :buffer_id)
      assert Map.has_key?(payload, :work_id)
      assert Map.has_key?(payload, :base_id)
      assert Map.has_key?(payload, :choices)
      assert payload.choices == nil
      assert payload.path == nil
      assert payload.attend == nil
      assert payload.buffer_id == nil
      assert payload.work_id == nil
      assert payload.base_id == nil
    end
  end

  describe "errored?/1 — when recall is offered" do
    test "true only while watching a friend whose current code errors" do
      assert OuterShell.errored?(%OuterShell{view: :watch, origin: err()})
      refute OuterShell.errored?(%OuterShell{view: :watch, origin: ok()})
      refute OuterShell.errored?(%OuterShell{view: :draft, origin: err()})
    end
  end

  describe "selector contract, restore/1, and chrome enrichment" do
    test "selector/1, chrome_selector/1, and closed_selector/0 match wire shape" do
      shell = %OuterShell{
        addr: "class:shell:PaperLand:a",
        name: "Alice",
        root: "root-a",
        view: :draft,
        draft_live: false,
        follow_peer: true,
        active: true
      }

      assert OuterShell.selector(shell) == %{
               addr: "class:shell:PaperLand:a",
               view: :draft,
               draft_live: false,
               follow_peer: true
             }

      assert OuterShell.chrome_selector(shell) == %{
               addr: "class:shell:PaperLand:a",
               view: :draft,
               draft_live: false,
               follow_peer: true,
               name: "Alice",
               root: "root-a"
             }

      assert OuterShell.closed_selector() == %{
               addr: nil,
               view: :watch,
               draft_live: true,
               follow_peer: true
             }
    end

    test "restore/1 parses valid recovery descriptors and rejects malformed ones" do
      assert {:ok, shell} =
               OuterShell.restore(%{
                 "addr" => "class:shell:PaperLand:a",
                 "view" => "draft",
                 "draft_live" => false,
                 "follow_peer" => false,
                 "name" => "Alice",
                 "root" => "root-a"
               })

      assert shell.addr == "class:shell:PaperLand:a"
      assert shell.view == :draft
      assert shell.draft_live == false
      assert shell.follow_peer == false
      assert shell.name == "Alice"
      assert shell.root == "root-a"
      assert shell.active == true

      for bad <- [
            nil,
            %{},
            %{"addr" => "", "view" => "watch", "draft_live" => true, "follow_peer" => true},
            %{"addr" => "a", "view" => "bogus", "draft_live" => true, "follow_peer" => true},
            %{"addr" => "a", "view" => "watch", "draft_live" => "yes", "follow_peer" => true}
          ] do
        assert :error == OuterShell.restore(bad)
      end
    end

    test "select_peer/2 and select_keep/1 establish clean defaults" do
      peer = OuterShell.select_peer("class:shell:PaperLand:a", %{name: "Alice", root: "r1"})
      assert peer.addr == "class:shell:PaperLand:a"
      assert peer.active == true
      assert peer.follow_peer == true
      assert peer.name == "Alice"
      assert peer.root == "r1"

      keep = OuterShell.select_keep("/keeps/" <> String.duplicate("a", 64))
      assert keep.active == true
      assert keep.follow_peer == false
    end

    test "enrich/2 and enrich_for/3 update non-empty name/root without altering modes" do
      shell = %OuterShell{
        addr: "a",
        name: "Alice",
        root: "r1",
        view: :draft,
        draft_live: false,
        follow_peer: false
      }

      renamed = OuterShell.enrich_for(shell, "a", %{name: "Alicia", root: nil})
      assert renamed.name == "Alicia"
      assert renamed.root == "r1"
      assert renamed.view == :draft
      assert renamed.draft_live == false
      assert renamed.follow_peer == false

      assert OuterShell.enrich_for(shell, "other", %{name: "Bob", root: "r2"}) == shell
      assert OuterShell.enrich(shell, %{name: "", root: ""}) == shell
    end

    test "toggle_follow_peer/1 and active_follow_addr/1 reflect follow eligibility" do
      shell = %OuterShell{addr: "a", view: :watch, follow_peer: true}
      assert OuterShell.active_follow_addr(shell) == "a"

      paused = OuterShell.toggle_follow_peer(shell)
      assert paused.follow_peer == false
      assert OuterShell.active_follow_addr(paused) == nil

      # Drafts still want updates even when follow_peer is false.
      drafted = OuterShell.draft(paused)
      assert OuterShell.active_follow_addr(drafted) == "a"

      assert OuterShell.active_follow_addr(%OuterShell{}) == nil
    end
  end
end
