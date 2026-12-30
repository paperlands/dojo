defmodule DojoWeb.KeepCardTest do
  use ExUnit.Case, async: true

  alias DojoWeb.KeepCard
  alias DojoWeb.KeepCard.{Layout, Palette, Server, Svg, Text}

  # Minimal valid 1x1 PNG binary for fast deterministic SVG/PNG tests.
  @tiny_png Base.decode64!(
              "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
            )

  defp fake_png_header(w, h) do
    <<137, 80, 78, 71, 13, 10, 26, 10, 13::32, "IHDR", w::32, h::32, 0::40>>
  end

  defp sample_card(overrides \\ %{}) do
    Map.merge(
      %{
        id: "keep_01J9TEST",
        root: "a3f9c2810b7d4e1f",
        title: "The Geometry of Silence",
        author: "putra",
        lineage: nil,
        drawn_at: "2026-11-14T08:30:00Z",
        day: "2026-11-14",
        picture: %{width: 540, height: 540}
      },
      overrides
    )
  end

  defp png_dimensions(
         <<0x89, "PNG", 0x0D, 0x0A, 0x1A, 0x0A, 13::32, "IHDR", w::32, h::32, _::binary>>
       ) do
    {w, h}
  end

  describe "contract and gating" do
    test "exposes a deterministic 8-hex plate fingerprint and 1200x630 dimensions" do
      assert KeepCard.version() =~ ~r/^[0-9a-f]{8}$/
      assert KeepCard.dimensions() == {1200, 630}
    end

    test "available? is true in test env by default" do
      assert KeepCard.available?()
    end
  end

  describe "KeepCard.Svg canonical logo extraction" do
    test "extracts all 14 paths, viewBox ratio, and matrix transform from priv/static/images/logo.svg" do
      assert length(Svg.logo_paths()) == 14
      assert String.starts_with?(Svg.logo_transform(), "matrix(")
      assert_in_delta Svg.logo_aspect_ratio(), 0.8, 0.001
    end
  end

  describe "KeepCard.Text" do
    test "escapes XML special characters" do
      assert Text.escape(~s(<a & "b" 'c'>)) == "&lt;a &amp; &quot;b&quot; &#39;c&#39;&gt;"
    end

    test "clamps untrusted long input after trimming leading whitespace" do
      padded = String.duplicate(" ", 500) <> "Helios" <> String.duplicate("x", 50_000)
      cleaned = Text.clean(padded, 20)

      assert String.starts_with?(cleaned, "Helios")
      assert String.length(cleaned) == 20
    end

    test "wraps grapheme-safely including combining marks and overlong tokens" do
      text = "e\u0301" <> String.duplicate("x", 24)
      {lines, _} = Text.wrap_width(text, 36, 220, 2)

      assert length(lines) == 2
      assert hd(lines) |> String.graphemes() |> hd() == "e\u0301"
    end

    test "fit_title adapts across tiers, caps at 2 lines with ellipsis, and returns [] when absent" do
      short = Text.fit_title("Helios")
      long = Text.fit_title("Recursive Lissajous Reflections Across the Meridian Horizon")
      untitled = Text.fit_title(nil)
      blank = Text.fit_title("   \n\t ")

      assert short.font_size == 44
      assert short.lines == ["Helios"]
      assert long.font_size == 36
      assert length(long.lines) == 2
      assert String.ends_with?(List.last(long.lines), "…")
      assert untitled.lines == []
      assert blank.lines == []
    end

    test "truncates long strings and shortens roots cleanly" do
      assert Text.truncate("abcdefghij", 6) == "abcde…"
      assert Text.short_root("a3f9c2810b7d") == "a3f9c281…"
      assert Text.short_root("abcd") == "abcd"
      assert Text.short_root(nil) == nil
    end
  end

  describe "KeepCard.Layout IHDR aspect-ratio solver" do
    test "sweeps wide figures across the canvas and clears the lower-left colophon" do
      card = sample_card(%{title: "Harmonic Interference", lineage: {:fork, "aster"}})
      wide = Layout.resolve(card, fake_png_header(960, 360))
      square = Layout.resolve(card, fake_png_header(540, 540))
      tall = Layout.resolve(card, fake_png_header(360, 580))

      assert wide.image.w > 900
      assert_in_delta wide.image.cx, 600.0, 1.0
      assert wide.image.y + wide.image.h < wide.title.first_y - wide.title.font_size * 0.85

      assert square.image.cx > wide.image.cx
      assert tall.image.cx > wide.image.cx
      assert tall.image.h > tall.image.w

      for l <- [wide, square, tall] do
        assert l.image.x >= 39.9
        assert l.image.x + l.image.w <= 1160.1
        assert l.image.y >= 21.9
        assert l.image.y + l.image.h <= 560.0
      end
    end

    test "leaves image nil on empty keeps without inventing placeholder geometry" do
      layout = Layout.resolve(sample_card(), nil)
      assert layout.image == nil
      assert layout.velvet.cx == 600.0
    end
  end

  describe "KeepCard.render_svg/2 restraint and fidelity" do
    test "renders a borderless 1200x630 velvet plate and embeds PNG bytes only once via <use>" do
      svg = sample_card() |> KeepCard.render_svg(@tiny_png) |> IO.iodata_to_binary()
      b64 = Base.encode64(@tiny_png)

      assert svg =~ ~s(width="1200" height="630" viewBox="0 0 1200 630")
      assert length(String.split(svg, "data:image/png;base64,#{b64}")) == 2
      assert svg =~ ~s(<image id="fig")
      assert svg =~ ~s'<use href="#fig" opacity="0.34" filter="url(#fig-aura)"/>'
      assert svg =~ ~s(<use href="#fig"/>)
      assert svg =~ ~s(id="velvet-depth")
      assert svg =~ ~s(id="top-whisper")
      assert svg =~ "PaperLand"
      assert svg =~ Palette.brand_seal()
      assert svg =~ "The Geometry of"
      assert svg =~ "Silence"
      assert svg =~ "putra"
      assert svg =~ Palette.author_gold()

      refute svg =~ "<mask"
      refute svg =~ "<clipPath"
      refute svg =~ "Open in"
    end

    test "uses solar gold for current author and selenic twilight violet for forked parent" do
      card =
        sample_card(%{
          title: "Harmonic Interference",
          lineage: {:fork, "putra"},
          author: "surya.k"
        })

      svg = card |> KeepCard.render_svg(fake_png_header(960, 360)) |> IO.iodata_to_binary()

      assert svg =~ "surya.k"
      assert svg =~ Palette.author_gold()
      assert svg =~ "forked from "
      assert svg =~ "putra"
      assert svg =~ Palette.peer_violet()
    end

    test "shows honest absence for unsigned and untitled keeps (never Anonymous)" do
      card =
        sample_card(%{
          title: nil,
          author: nil,
          root: "c0ffee42deadbeef",
          lineage: :fork
        })

      svg = card |> KeepCard.render_svg(@tiny_png) |> IO.iodata_to_binary()

      assert svg =~ "c0ffee42…"
      assert svg =~ "forked study"
      refute String.contains?(String.downcase(svg), "anonymous")
    end

    test "escapes untrusted XML characters in all card fields" do
      card =
        sample_card(%{
          title: ~s|<script>alert("x")</script> & 'y'|,
          author: "a<b>c",
          lineage: {:fork, "peer<x>"}
        })

      svg = card |> KeepCard.render_svg(@tiny_png) |> IO.iodata_to_binary()

      refute svg =~ "<script>"
      assert svg =~ "&lt;script&gt;"
      assert svg =~ "a&lt;b&gt;c"
      assert svg =~ "peer&lt;x&gt;"
    end

    test "renders an intentionally empty atmospheric room when png_bytes is nil or empty" do
      svg_nil = sample_card() |> KeepCard.render_svg(nil) |> IO.iodata_to_binary()
      svg_empty = sample_card() |> KeepCard.render_svg(<<>>) |> IO.iodata_to_binary()

      assert svg_nil =~ "<svg "
      assert svg_empty =~ "<svg "
      refute svg_nil =~ "data:image/png"
      refute svg_nil =~ "<circle"
      refute svg_nil =~ "<line"
    end
  end

  describe "KeepCard.render_png/2 rasterization" do
    test "rasterizes a valid 1200x630 PNG binary with bundled fonts" do
      assert {:ok, png} = KeepCard.render_png(sample_card(), @tiny_png)
      assert png_dimensions(png) == {1200, 630}
    end

    test "rasterizes long forked keep with special characters cleanly" do
      card =
        sample_card(%{
          title: "Recursive Lissajous Reflections & Study #4 <v2>",
          author: "surya.k",
          lineage: {:fork, "putra"}
        })

      assert {:ok, png} = KeepCard.render_png(card, @tiny_png)
      assert png_dimensions(png) == {1200, 630}
    end
  end

  describe "KeepCard.Server O1-O4 lifecycle, caching, and load shedding" do
    test "caches in :protected ETS (O4 single writer) and clears cleanly" do
      counter = :counters.new(1, [])
      name = :"keep_card_cache_#{System.unique_integer([:positive])}"

      renderer = fn card, _png, _db ->
        :counters.add(counter, 1, 1)
        {:ok, "PNG:#{card.id}"}
      end

      start_supervised!({Server, name: name, fontdb: nil, renderer: renderer})
      card = sample_card(%{id: "cached-1"})

      assert {:ok, "PNG:cached-1"} = Server.fetch(name, card, @tiny_png)
      assert {:ok, "PNG:cached-1"} = Server.fetch(name, card, @tiny_png)
      assert :counters.get(counter, 1) == 1
      assert Server.stats(name).entries == 1

      # O4: ETS table is :protected — external writers cannot mutate it.
      assert_raise ArgumentError, fn -> :ets.insert(name, {:tamper, 1}) end

      assert :ok = Server.clear(name)
      assert Server.stats(name).entries == 0
      assert Server.stats(name).bytes == 0
    end

    test "O2 generation token prevents pre-clear in-flight renders from repopulating ETS" do
      parent = self()
      name = :"keep_card_gen_#{System.unique_integer([:positive])}"

      renderer = fn card, _png, _db ->
        send(parent, {:started, self()})

        receive do
          :release -> {:ok, "PNG:#{card.id}"}
        end
      end

      start_supervised!({Server, name: name, fontdb: nil, renderer: renderer})
      card = sample_card(%{id: "stale-after-clear"})

      task = Task.async(fn -> Server.fetch(name, card, @tiny_png) end)
      assert_receive {:started, worker_pid}, 1_000

      assert :ok = Server.clear(name)
      send(worker_pid, :release)

      assert {:ok, "PNG:stale-after-clear"} = Task.await(task, 2_000)
      assert Server.stats(name).entries == 0
    end

    test "coalesces concurrent fetches for the same keep into a single render" do
      parent = self()
      counter = :counters.new(1, [])
      name = :"keep_card_sf_#{System.unique_integer([:positive])}"

      renderer = fn card, _png, _db ->
        :counters.add(counter, 1, 1)
        send(parent, {:render_started, self()})

        receive do
          :release -> {:ok, "PNG:#{card.id}"}
        end
      end

      start_supervised!({Server, name: name, fontdb: nil, renderer: renderer})
      card = sample_card(%{id: "coalesce-1"})

      tasks =
        for _ <- 1..6 do
          Task.async(fn -> Server.fetch(name, card, @tiny_png) end)
        end

      assert_receive {:render_started, worker_pid}, 1_000
      send(worker_pid, :release)

      results = Enum.map(tasks, &Task.await(&1, 2_000))
      assert Enum.all?(results, &(&1 == {:ok, "PNG:coalesce-1"}))
      assert :counters.get(counter, 1) == 1
    end

    test "bounds concurrency, sheds overload beyond max_queue, and prunes expired/dead waiters (O1/O3)" do
      parent = self()
      rendered = :counters.new(1, [])
      name = :"keep_card_shed_#{System.unique_integer([:positive])}"

      renderer = fn card, _png, _db ->
        :counters.add(rendered, 1, 1)
        send(parent, {:started, card.id, self()})

        receive do
          :release -> {:ok, "PNG:#{card.id}"}
        end
      end

      start_supervised!(
        {Server, name: name, fontdb: nil, max_concurrency: 1, max_queue: 1, renderer: renderer}
      )

      t1 = Task.async(fn -> Server.fetch(name, sample_card(%{id: "slot-1"}), @tiny_png) end)
      assert_receive {:started, "slot-1", w1}, 1_000

      # Fill the 1 queue slot with a short-timeout caller that expires while queued.
      assert {:error, :timeout} =
               Server.fetch(name, sample_card(%{id: "expired-q"}), @tiny_png, timeout: 25)

      # Queue slot is reclaimed on next admission because expired-q's deadline passed!
      t2 = Task.async(fn -> Server.fetch(name, sample_card(%{id: "slot-2"}), @tiny_png) end)

      # Wait until slot-2 occupies the queue, then verify a 3rd distinct key sheds with :overloaded.
      wait_until(fn -> Server.stats(name).queued == 1 end)

      assert {:error, :overloaded} =
               Server.fetch(name, sample_card(%{id: "shed-3"}), @tiny_png)

      send(w1, :release)
      assert {:ok, "PNG:slot-1"} = Task.await(t1, 2_000)

      assert_receive {:started, "slot-2", w2}, 1_000
      send(w2, :release)
      assert {:ok, "PNG:slot-2"} = Task.await(t2, 2_000)

      # expired-q was never rendered!
      assert :counters.get(rendered, 1) == 2
    end

    test "evicts FIFO by max_entries and max_bytes, skipping oversized single renders" do
      name = :"keep_card_evict_#{System.unique_integer([:positive])}"
      fake_ref = make_ref()

      renderer = fn
        %{id: "huge"}, _png, _db -> {:ok, String.duplicate("X", 60)}
        card, _png, _db -> {:ok, String.pad_trailing(card.id, 10, ".")}
      end

      start_supervised!(
        {Server, name: name, fontdb: fake_ref, max_entries: 3, max_bytes: 25, renderer: renderer}
      )

      for i <- 1..4 do
        assert {:ok, _} = Server.fetch(name, sample_card(%{id: "ev-#{i}"}), @tiny_png)
      end

      # 25-byte cap holds at most 2 entries of 10 bytes each.
      stats = Server.stats(name)
      assert stats.entries == 2
      assert stats.bytes == 20
      assert {:ok, ^fake_ref} = Server.fontdb(name)

      # Oversized single render succeeds for caller without wiping the cache.
      assert {:ok, huge} = Server.fetch(name, sample_card(%{id: "huge"}), @tiny_png)
      assert byte_size(huge) == 60
      assert Server.stats(name).entries == 2
    end

    test "recovers cleanly from worker crashes and returns :unavailable when server is stopped" do
      name = :"keep_card_crash_#{System.unique_integer([:positive])}"

      renderer = fn
        %{id: "boom"}, _png, _db -> exit(:kaboom)
        card, _png, _db -> {:ok, "PNG:#{card.id}"}
      end

      start_supervised!({Server, name: name, fontdb: nil, renderer: renderer})

      assert {:error, {:render_crash, :kaboom}} =
               Server.fetch(name, sample_card(%{id: "boom"}), @tiny_png)

      assert {:ok, "PNG:ok-after"} =
               Server.fetch(name, sample_card(%{id: "ok-after"}), @tiny_png)

      assert {:error, :unavailable} =
               Server.fetch(:nonexistent_keep_card_server, sample_card(), @tiny_png)
    end
  end

  defp wait_until(pred, attempts \\ 40)
  defp wait_until(_pred, 0), do: flunk("condition not met in time")

  defp wait_until(pred, attempts) do
    if pred.() do
      :ok
    else
      Process.sleep(10)
      wait_until(pred, attempts - 1)
    end
  end
end

defmodule DojoWeb.KeepCardConfigTest do
  # Non-async because it toggles application env `:keep_card_enabled`.
  use ExUnit.Case, async: false

  alias DojoWeb.KeepCard

  @tiny_png Base.decode64!(
              "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
            )

  test "respects :keep_card_enabled false gate" do
    prev = Application.get_env(:dojo, :keep_card_enabled)
    on_exit(fn -> restore_env(prev) end)

    Application.put_env(:dojo, :keep_card_enabled, false)

    refute KeepCard.available?()
    assert {:error, :unavailable} = KeepCard.render_png(%{id: "x"}, @tiny_png)
    assert {:error, :unavailable} = KeepCard.fetch(%{id: "x"}, @tiny_png)
  end

  defp restore_env(nil), do: Application.delete_env(:dojo, :keep_card_enabled)
  defp restore_env(val), do: Application.put_env(:dojo, :keep_card_enabled, val)
end
