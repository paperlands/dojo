defmodule Dojo.Keep.PullTest do
  @moduledoc """
  The read half of the fork word (id:la-fork-pull): two faces, the row's
  fact, the source beside the message — or an honest tombstone.
  """
  use Dojo.DataCase

  alias Dojo.Keep

  @clan "test-clan"
  @author "author-alice"
  @root Dojo.KeepSigning.root(String.duplicate("e", 64))
  @target String.duplicate("f", 64)

  # Explicit legacy cohort: a frozen works key with no keep at its id. These
  # read-door tests exercise the pre-cut river shape on purpose.
  defp bind_legacy(work, root \\ @root) do
    Repo.insert_all("works", [%{work_id: work, root: root}], on_conflict: :nothing)
  end

  setup do
    Repo.insert_all("works", [%{work_id: @target, root: @root}], on_conflict: :nothing)
    :ok
  end

  defp snap(source, opts \\ []) do
    t = Keyword.get(opts, :t, 1_700_000_000_000)
    title = Keyword.get(opts, :title, "hello")
    root = Keyword.get(opts, :root, @root)
    target = Keyword.get(opts, :target, @target)

    Jason.encode!(%{
      "source_id" => Keep.hash(source),
      "title" => title,
      "v" => 1,
      "kind" => "snap",
      "root" => root,
      "ts" => %{"t" => t, "n" => 0},
      "target" => target
    })
  end

  @png "PNGBYTES"

  defp ship(bytes, opts \\ []) do
    payload = %{"id" => Keep.hash(bytes), "message" => bytes}

    payload =
      case Keyword.get(opts, :source) do
        nil -> payload
        text -> Map.put(payload, "source", text)
      end

    payload =
      case Keyword.get(opts, :image, @png) do
        false -> payload
        bin when is_binary(bin) -> Map.put(payload, "image", Base.encode64(bin))
      end

    Keep.receive(Dojo.KeepSigning.sign(payload),
      clan: Keyword.get(opts, :clan, @clan),
      author_id: Keyword.get(opts, :author_id, @author),
      name: Keyword.get(opts, :name)
    )
  end

  test "an older writer beside an additive column preserves a future envelope and first picture" do
    Repo.query!("ALTER TABLE keeps ADD COLUMN future_note TEXT")

    bytes =
      snap("fw 7")
      |> Jason.decode!()
      |> Map.merge(%{"v" => 99, "future" => %{"strokes" => [1, 2]}})
      |> Jason.encode!()

    id = Keep.hash(bytes)
    picture = <<"RIFF", 12::little-32, "WEBPVP8L", 0::32>>
    digest = Keep.hash(picture)
    assert %{image_digest: ^digest} = ship(bytes, source: "fw 7", image: picture)
    Repo.query!("UPDATE keeps SET future_note = 'held' WHERE id = ?", [id])

    assert %{image_digest: ^digest} = ship(bytes, image: "different")
    assert {:ok, ^picture} = Keep.image_of(id)
    assert {:ok, %{message: ^bytes, source: "fw 7", proof: proof}} = Keep.get(id)
    assert {:ok, _} = Keep.Auth.verify(bytes, @root, Jason.decode!(Jason.encode!(proof)))
    assert [["held"]] = Repo.query!("SELECT future_note FROM keeps WHERE id = ?", [id]).rows

    current = snap("fw 8")
    assert %{image_digest: _} = ship(current, source: "fw 8")
    assert {:ok, %{message: ^current}} = Keep.get(Keep.hash(current))
  end

  test "a keep id answers the message, its source, and the row's fact" do
    bytes = snap("fw 50")
    %{at: at} = ship(bytes, source: "fw 50")

    assert {:ok, keep} = Keep.pull(Keep.hash(bytes))
    assert keep.id == Keep.hash(bytes)
    assert keep.message == bytes
    assert keep.source == "fw 50"
    assert keep.at == at
    assert is_binary(keep.node)
  end

  test "a work id answers the HEAD of the chain" do
    older = snap("fw 1", t: 1_000, title: "first")
    newer = snap("fw 2", t: 2_000, title: "second")
    ship(older, source: "fw 1")
    ship(newer, source: "fw 2")

    assert {:ok, keep} = Keep.pull(@target)
    assert keep.id == Keep.hash(newer)
    assert keep.source == "fw 2"
  end

  test "a keep shipped without its source answers a tombstone" do
    bytes = snap("fw 3")
    ship(bytes)

    assert {:ok, keep} = Keep.pull(Keep.hash(bytes))
    assert keep.message == bytes
    assert keep.source == nil
  end

  test "a work with keeps but no binding answers nothing, not a guess" do
    # Written past receive with a target no works row names — pull answers nothing.
    unbound = String.duplicate("a", 64)
    bytes = snap("fw 9", t: 9_000, title: "unbound", target: unbound)
    {:ok, cols} = Keep.project(bytes, Keep.hash(bytes))
    Repo.insert_all("keeps", [Keep.row(cols, @clan, 1, "n")], on_conflict: :nothing)

    assert Keep.pull(unbound) == :none
    # Still reachable by its own name (id:ka-capability).
    assert {:ok, %{id: _}} = Keep.pull(Keep.hash(bytes))
  end

  # THE TWO CLOCKS, USED AS TWO (id:ka-latest, id:kb-8's two orders).
  #   the author's clock orders WITHIN a river · the room's clock orders THE RIVERS
  describe "latest — the room's memory (id:ka-latest)" do
    defp keeps({rows, _next}), do: rows

    defp other_clan_snap(work, t) do
      Jason.encode!(%{
        "source_id" => Keep.hash("x"),
        "title" => "elsewhere",
        "v" => 1,
        "kind" => "snap",
        "root" => Dojo.KeepSigning.root(String.duplicate("7", 64)),
        "ts" => %{"t" => t, "n" => 0},
        "target" => work
      })
    end

    test "one row per river — the head by the AUTHOR's clock" do
      older = snap("a", t: 1_000, title: "older")
      newer = snap("b", t: 2_000, title: "newer")
      ship(older, source: "a")
      ship(newer, source: "b")

      assert {[row], nil} = Keep.latest(@clan)
      assert row.target == @target
      assert row.id == Keep.hash(newer), "the head, not the oldest"
      assert Jason.decode!(row.message)["title"] == "newer"
      refute Map.has_key?(row, :name), "name belongs to the root fan, not every keep row"
    end

    test "except: my root drops my own journal from the fan (id:ks-delta, keep-cut II)" do
      ship(snap("fw 10"))

      assert {[%{root: @root}], _} = Keep.latest(@clan, of: :root)
      assert {[], _} = Keep.latest(@clan, of: :root, except: @root)
    end

    test "of: :root does not mint letters — attach/remember withdrawn" do
      uid = Ecto.UUID.generate()

      ship(snap("fw 11"), author_id: uid, name: "alice")

      assert {[%{name: nil, root: @root}], _} = Keep.latest(@clan, of: :root)
    end

    test "a missing name is nil — the lamp still lights (id:ks-name)" do
      ship(snap("fw 12"))

      assert {[%{name: nil, root: @root, face: true}], _} = Keep.latest(@clan, of: :root)
    end

    test "rivers are ordered by the ROOM's clock, never the author's" do
      # The wound the old index encoded: keeps_latest_idx was (clan, ts_t DESC)
      # — the AUTHOR's clock — so a river stamped with a low ts_t sinks in the
      # room's memory forever, however recently the room met it.
      sunk = String.duplicate("1", 64)
      recent = String.duplicate("2", 64)

      bind_legacy(sunk)
      bind_legacy(recent)

      ship(
        Jason.encode!(%{
          "source_id" => Keep.hash("s"),
          "v" => 1,
          "kind" => "snap",
          "root" => @root,
          "ts" => %{"t" => 1, "n" => 0},
          "target" => sunk
        }),
        source: "s"
      )

      ship(snap("r", t: 9_999_999_999_999, title: "high clock"), source: "r")

      ship(
        Jason.encode!(%{
          "source_id" => Keep.hash("t"),
          "v" => 1,
          "kind" => "snap",
          "root" => @root,
          "ts" => %{"t" => 2, "n" => 0},
          "target" => recent
        }),
        source: "t"
      )

      # [⚠] `shared_at` is MILLISECOND resolution, so three ships inside one
      # millisecond tie and their order is arbitrary. Stamp the arrivals
      # explicitly, so this measures the ORDER BY and not the clock's grain.
      # (The residue is real and named at id:ka-latest: rivers the room met in
      # the same millisecond are unordered among themselves.)
      met = fn work, at ->
        ids = Repo.all(from(k in "keeps", where: k.target == ^work, select: k.id))
        Repo.update_all(from(ck in "clan_keeps", where: ck.id in ^ids), set: [at: at])
      end

      met.(sunk, 300)
      met.(@target, 200)
      met.(recent, 100)

      works = Keep.latest(@clan) |> keeps() |> Enum.map(& &1.target)

      assert works == [sunk, @target, recent],
             "the room's clock decides; the author's numbers (1, 9999999999999, 2) do not"

      assert hd(works) == sunk,
             "the LOWEST author clock sits first, because the room met it last"
    end

    test "the room asked for is the room answered" do
      # `clan` SELECTS a room; it does not fence one. Reads are open — privacy
      # is residence, and everything here was already shipped. What this pins is
      # that the selector selects, and that an unknown room is empty, not a peek.
      ship(snap("mine", t: 5_000), source: "mine")

      other_work = String.duplicate("8", 64)
      bind_legacy(other_work, Dojo.KeepSigning.root(String.duplicate("7", 64)))
      theirs = other_clan_snap(other_work, 6_000)

      assert %{id: _} =
               Keep.receive(
                 Dojo.KeepSigning.sign(%{
                   "id" => Keep.hash(theirs),
                   "message" => theirs,
                   "image" => Base.encode64(@png)
                 }),
                 clan: "other-room",
                 author_id: "someone"
               )

      mine = Keep.latest(@clan) |> keeps() |> Enum.map(& &1.target)
      theirs_works = Keep.latest("other-room") |> keeps() |> Enum.map(& &1.target)

      assert mine == [@target]
      assert theirs_works == [String.duplicate("8", 64)]
      assert Keep.latest("room-that-never-was") == {[], nil}
    end

    test "face is a flag, never the bytes — and the message rides whole" do
      bytes = snap("pix", title: "has a face")
      ship(bytes, source: "pix")

      assert {[row], nil} = Keep.latest(@clan)
      assert row.face == true
      refute Map.has_key?(row, :image), "the picture's ADDRESS travels, never its bytes"
      # kc-law 3: the reader derives the name from the bytes it was handed.
      assert Keep.hash(row.message) == row.id
    end

    test "n bounds the answer and cannot be unbounded" do
      for i <- 1..5 do
        w = String.duplicate("#{i}", 64)
        bind_legacy(w)

        ship(
          Jason.encode!(%{
            "source_id" => Keep.hash("k#{i}"),
            "v" => 1,
            "kind" => "snap",
            "root" => @root,
            "ts" => %{"t" => 1_000 + i, "n" => 0},
            "target" => w
          }),
          source: "k#{i}"
        )
      end

      assert {page, next} = Keep.latest(@clan, n: 2)
      assert length(page) == 2
      assert next != nil, "a full page always offers the next"

      assert {[_], _} = Keep.latest(@clan, n: 0), "n is clamped to at least one river"
      assert {all, nil} = Keep.latest(@clan, n: 10_000)
      assert length(all) == 5, "a short page is the last page"
    end

    test "a river with no binding is not in the room's memory" do
      # Only reachable by writing past receive; no works row names this id, so
      # the room does not present it (pending child, bytes only).
      bytes = snap("unbound", t: 7_000, target: String.duplicate("b", 64))
      {:ok, cols} = Keep.project(bytes, Keep.hash(bytes))
      Repo.insert_all("keeps", [Keep.row(cols, @clan, 1, "n")], on_conflict: :nothing)

      assert Keep.latest(@clan) == {[], nil}
    end

    test "the room cursor pages same-ms rivers without overlap or skip" do
      # The residue id:ka-cursor named: shared_at is milliseconds, so a drain
      # lands many rivers on one tick. A cursor on `at` alone skips or dups
      # at that seam. `id` is the tiebreak, already on the row.
      ids =
        for i <- 1..4 do
          w = String.duplicate("#{i}", 64)
          bind_legacy(w)

          b =
            Jason.encode!(%{
              "source_id" => Keep.hash("s#{i}"),
              "v" => 1,
              "kind" => "snap",
              "root" => @root,
              "ts" => %{"t" => 1_000 + i, "n" => 0},
              "target" => w
            })

          ship(b, source: "s#{i}")
          Keep.hash(b)
        end

      Repo.update_all(from(k in "keeps", where: k.root == ^@root), set: [shared_at: 100])

      {p1, next} = Keep.latest(@clan, n: 2)
      {p2, _} = Keep.latest(@clan, n: 2, after: Keep.after_room(next))

      assert length(p1) == 2
      assert length(p2) == 2

      assert MapSet.size(MapSet.intersection(MapSet.new(p1, & &1.id), MapSet.new(p2, & &1.id))) ==
               0

      # desc shared_at, desc id — four names, two pages, none missing.
      assert Enum.sort(Enum.map(p1, & &1.id) ++ Enum.map(p2, & &1.id)) == Enum.sort(ids)
    end

    test "of: :root is last word per journal, room-ordered" do
      other = Dojo.KeepSigning.root(String.duplicate("a", 64))
      alice_old = snap("ao", t: 1_000, title: "alice-old")
      alice_new = snap("an", t: 3_000, title: "alice-new")

      bob =
        Jason.encode!(%{
          "source_id" => Keep.hash("bo"),
          "v" => 1,
          "kind" => "snap",
          "root" => other,
          "ts" => %{"t" => 2_000, "n" => 0},
          "target" => String.duplicate("b", 64)
        })

      ship(alice_old, source: "ao")
      ship(bob, source: "bo")
      ship(alice_new, source: "an")

      Repo.update_all(from(ck in "clan_keeps", where: ck.id == ^Keep.hash(alice_new)),
        set: [at: 10]
      )

      Repo.update_all(from(ck in "clan_keeps", where: ck.id == ^Keep.hash(bob)), set: [at: 20])

      {rows, nil} = Keep.latest(@clan, of: :root)
      assert Enum.map(rows, & &1.root) == [other, @root]
      assert Enum.map(rows, & &1.id) == [Keep.hash(bob), Keep.hash(alice_new)]
      refute Enum.any?(rows, &(&1.id == Keep.hash(alice_old))), "the head, not an older keep"
    end

    test "a shared root's census is per room, not per first arrival" do
      a = snap("census a", t: 1_000, title: "a")
      b = snap("census b", t: 2_000, title: "b")

      ship(a)
      ship(b, clan: "other-clan")

      assert {[%{id: head, root: @root}], _} = Keep.latest(@clan, of: :root)
      assert head == Keep.hash(a), "this room's own last keep"

      assert {[%{id: other_head, root: @root}], _} = Keep.latest("other-clan", of: :root)
      assert other_head == Keep.hash(b)

      # The row still names the first room; it no longer decides who sees what.
      assert Repo.one(from(r in "roots", where: r.root == ^@root, select: r.clan)) == @clan
    end

    test "unknown of is the empty page, never a guess" do
      ship(snap("x", t: 1), source: "x")
      assert Keep.latest(@clan, of: :nope) == {[], nil}
      assert Keep.latest(@clan, of: "nope") == {[], nil}
    end
  end

  # ONE RIVER, CURSORED (id:ka-door-shape) — the door id:la-undone said had no
  # backing. Rung 3.
  describe "history — one river, cursored (id:ka-door-shape)" do
    defp river(n) do
      for i <- 1..n do
        b = snap("h#{i}", t: 1_000 + i, title: "v#{i}")
        ship(b, source: "h#{i}")
        b
      end
    end

    test "newest first, bounded, and the whole message rides" do
      river(5)

      {rows, _next} = Keep.history(@target, n: 3)
      assert length(rows) == 3
      titles = Enum.map(rows, &Jason.decode!(&1.message)["title"])
      assert titles == ["v5", "v4", "v3"], "the author's clock, newest first"

      assert Enum.all?(rows, &(Keep.hash(&1.message) == &1.id)),
             "the reader can verify (kc-law 3)"
    end

    test "the cursor pages without overlap and without skipping" do
      river(7)

      # The page hands its own next cursor — a caller never builds one.
      {p1, next} = Keep.history(@target, n: 3)
      {p2, _} = Keep.history(@target, n: 3, after: Keep.after_cursor(next))

      ids1 = MapSet.new(p1, & &1.id)
      ids2 = MapSet.new(p2, & &1.id)
      assert MapSet.size(MapSet.intersection(ids1, ids2)) == 0, "no keep served twice"
      assert length(p2) == 3

      {rows, _} = Keep.history(@target, n: 100)
      all = Enum.map(rows, & &1.id)

      assert Enum.take(all, 6) == Enum.map(p1, & &1.id) ++ Enum.map(p2, & &1.id),
             "and none skipped between the pages"
    end

    test "[⚠] the bound is the domain's, so a big n cannot fake the end" do
      # The clamp and the short-page rule lived in two modules and disagreed:
      # n past the cap returned a full page while reporting `next: nil`.
      river(3)

      assert {rows, nil} = Keep.history(@target, n: 10_000), "clamped, and honestly done"
      assert length(rows) == 3

      assert {[_], cur} = Keep.history(@target, n: 1)
      assert cur != nil, "a full page always offers the next"

      assert {[_], _} = Keep.history(@target, n: 0), "n is clamped to at least one keep"
    end

    test "[⚠] a keep id has no river — the capability names a moment" do
      # Enforced by the BINDING, not a second check: no `works` row bears a
      # keep's id. And it preserves the choice the mint offers — standing on
      # HEAD shares the work, standing on an older keep shares that commit
      # (id:la-fork-pull).
      [first | _] = river(2)
      assert Keep.history(Keep.hash(first)) == {[], nil}
    end

    test "a river answers only its owner's keeps" do
      river(2)
      stranger = Dojo.KeepSigning.root(String.duplicate("9", 64))

      theirs =
        Jason.encode!(%{
          "source_id" => Keep.hash("x"),
          "v" => 1,
          "kind" => "snap",
          "root" => stranger,
          "ts" => %{"t" => 9_999, "n" => 0},
          "target" => @target
        })

      # Foreign-root bytes are retained; they never become members.
      assert %{id: _} =
               Keep.receive(
                 Dojo.KeepSigning.sign(%{
                   "id" => Keep.hash(theirs),
                   "message" => theirs,
                   "image" => Base.encode64(@png)
                 }),
                 clan: @clan,
                 author_id: "mallory"
               )

      {rows, _} = Keep.history(@target, n: 100)
      assert rows |> Enum.map(& &1.root) |> Enum.uniq() == [@root]
    end

    test "no source rides — it shows, it does not accept" do
      # id:kb-13-ground requires the source beside any fold that ENTERS a
      # journal, or the keep lands a tombstone. This fold does not enter one:
      # forking a moment out of a peer's river is `pull/1`, which carries the
      # source for the single keep the child chose.
      river(1)
      {[row], _} = Keep.history(@target)

      refute Map.has_key?(row, :source)
      assert {:ok, %{source: "h1"}} = Keep.pull(row.id)
    end

    test "unbound, unminted, and unknown all answer nothing" do
      assert Keep.history(String.duplicate("0", 64)) == {[], nil}
      assert Keep.history("../etc/passwd") == {[], nil}
      assert Keep.history(nil) == {[], nil}
    end

    # The codec is pure and lives in the domain because the braid pages a
    # peer's river across hops and wants the same one (id:ka-cursor).
    test "the cursor round-trips, and garbage is no cursor" do
      id = String.duplicate("a", 64)
      assert Keep.cursor(%{t: 42, n: 0, id: id}) == "42.0.#{id}"
      assert Keep.after_cursor("42.0.#{id}") == %{t: 42, n: 0, id: id}
      assert Keep.after_cursor(Keep.cursor(%{t: 42, n: 3, id: id})) == %{t: 42, n: 3, id: id}

      # The old two-part cursor cannot name the row it stopped at: no cursor.
      for junk <- ["", "42", "42.", ".0", "a.b", "42.0", "42.0.1", nil, 42] do
        assert Keep.after_cursor(junk) == nil, "#{inspect(junk)} is no cursor"
      end

      assert Keep.cursor(%{t: "x", n: 0, id: id}) == nil, "a stamp is two integers"
      assert Keep.cursor(%{message: "irrelevant"}) == nil, "never re-derived from bytes"

      id = String.duplicate("a", 64)
      assert Keep.room_cursor(%{at: 9, id: id}) == "9.#{id}"
      assert Keep.after_room("9.#{id}") == %{at: 9, id: id}
      assert Keep.after_room(Keep.room_cursor(%{at: 9, id: id})) == %{at: 9, id: id}
      # An author cursor is no room cursor, and the reverse.
      assert Keep.after_room("42.0") == nil
      assert Keep.after_cursor("9.#{id}") == nil
    end

    test "[⚑] only the single-river door carries a stamp" do
      # A cursor cannot cross a hop (id:ka-law): each river is another hand's
      # clock. The row shape is the fence — `latest` rows have no (t, n) to
      # build one from, so no caller can page across the edge by accident.
      river(1)
      {[row], _} = Keep.history(@target)
      assert %{t: t, n: n} = row
      assert is_integer(t) and is_integer(n)

      assert {[head], _} = Keep.latest(@clan)
      refute Map.has_key?(head, :t)
      assert Keep.cursor(head) == nil
    end

    test "of: :root pages one journal across works, author order" do
      other = Dojo.KeepSigning.root(String.duplicate("c", 64))

      for {src, t, work} <- [
            {"a1", 1_000, @target},
            {"a2", 3_000, String.duplicate("d", 64)},
            {"a3", 2_000, @target},
            {"b1", 9_000, String.duplicate("1", 64)}
          ] do
        root = if String.starts_with?(src, "b"), do: other, else: @root

        b =
          Jason.encode!(%{
            "source_id" => Keep.hash(src),
            "v" => 1,
            "kind" => "snap",
            "root" => root,
            "ts" => %{"t" => t, "n" => 0},
            "target" => work
          })

        ship(b, source: src)
      end

      {rows, _} = Keep.history(@root, of: :root, n: 10)
      titles = Enum.map(rows, &Jason.decode!(&1.message)["source_id"])
      # newest first, Alice only — a2 (t=3000), a3 (t=2000), a1 (t=1000)
      assert titles == [Keep.hash("a2"), Keep.hash("a3"), Keep.hash("a1")]

      {p1, next} = Keep.history(@root, of: :root, n: 2)
      {p2, _} = Keep.history(@root, of: :root, n: 2, after: Keep.after_cursor(next))
      assert Enum.map(p1, & &1.id) ++ Enum.map(p2, & &1.id) == Enum.map(rows, & &1.id)

      # Default of: :target must not over-answer a root mint into a journal.
      assert Keep.history(@root) == {[], nil}
      assert Keep.history(@target, of: :nope) == {[], nil}
    end
  end

  describe "image_of — the picture comes back out (id:kb-13, id:ka-seat)" do
    test "what receive wrote, image_of reads — byte-identical" do
      bytes = snap("pix", title: "with a face")
      png = <<137, 80, 78, 71, 13, 10, 26, 10, 0, 1, 2, 3>>
      ship(bytes, source: "pix", image: png)

      assert {:ok, ^png} = Keep.image_of(Keep.hash(bytes))
    end

    test "absent is a NAMED state, not an error" do
      # Named absence is a missing id, or a row the mint held no picture for.
      assert Keep.image_of(String.duplicate("0", 64)) == :none
    end

    test "a ref that is not a minted name is :none, without a query" do
      assert Keep.image_of("../etc/passwd") == :none
      assert Keep.image_of("") == :none
      assert Keep.image_of(nil) == :none
    end
  end

  test "an unknown ref is :none" do
    assert Keep.pull(String.duplicate("0", 64)) == :none
  end

  test "a ref that is not a minted name is :none, without a query" do
    assert Keep.pull("the-chase") == :none
    assert Keep.pull(String.duplicate("A", 64)) == :none
    assert Keep.pull(nil) == :none
  end

  describe "latest with root filter — single clan-scoped lantern" do
    test "returns only that root's newest keep in the requested clan" do
      other_root = Dojo.KeepSigning.root(String.duplicate("b", 64))
      other_work = String.duplicate("9", 64)
      bind_legacy(other_work, other_root)

      a1 = snap("a1", t: 1_000, title: "a1")
      a2 = snap("a2", t: 2_000, title: "a2")
      b1 = snap("b1", t: 3_000, title: "b1", root: other_root, target: other_work)
      a_elsewhere = snap("a3", t: 9_000, title: "a3 elsewhere")

      ship(a1, source: "a1", clan: @clan, author_id: "alice", name: "Alice")
      ship(a2, source: "a2", clan: @clan, author_id: "alice", name: "Alice")
      ship(b1, source: "b1", clan: @clan, author_id: "bob", name: "Bob")
      ship(a_elsewhere, source: "a3", clan: "other-clan", author_id: "alice", name: "Alice")

      assert {[lamp], _cursor} = Keep.latest(@clan, of: :root, root: @root, n: 1)
      assert lamp.root == @root
      assert lamp.id == Keep.hash(a2)

      assert {[elsewhere], _cursor} = Keep.latest("other-clan", of: :root, root: @root, n: 1)
      assert elsewhere.id == Keep.hash(a_elsewhere)

      assert {[], nil} = Keep.latest("empty-clan", of: :root, root: @root, n: 1)
    end

    test "respects except and fails closed on non-minted root" do
      other_root = Dojo.KeepSigning.root(String.duplicate("c", 64))
      a1 = snap("a1", t: 1_000, title: "a1")
      ship(a1, source: "a1", clan: @clan, name: "Alice")

      assert {[], nil} = Keep.latest(@clan, of: :root, root: @root, except: @root, n: 1)
      assert {[lamp], _} = Keep.latest(@clan, of: :root, root: @root, except: other_root, n: 1)
      assert lamp.id == Keep.hash(a1)

      assert {[], nil} = Keep.latest(@clan, of: :root, root: nil, n: 1)
      assert {[], nil} = Keep.latest(@clan, of: :root, root: "", n: 1)
      assert {[], nil} = Keep.latest(@clan, of: :root, root: "not-a-minted-root", n: 1)
    end
  end
end
