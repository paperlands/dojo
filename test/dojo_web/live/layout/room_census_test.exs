defmodule DojoWeb.ShellLive.RoomCensusTest do
  use ExUnit.Case, async: true

  alias DojoWeb.ShellLive.RoomCensus

  @k1 "class:shell:PaperLand:alice"
  @k2 "class:shell:PaperLand:bob"

  describe "put_hand/3 and drop_hand/3 — presence projection and phx_ref fence" do
    test "put_hand preserves existing :meta across Gate.change re-joins" do
      initial = %{
        @k1 => %{
          name: "Alice",
          phx_ref: "ref-1",
          root: "root-a",
          meta: %{time: 100, state: :success, path: "/frames/a.png?t=100"}
        }
      }

      {hands, merged} =
        RoomCensus.put_hand(initial, @k1, %{name: "Alicia", phx_ref: "ref-2", root: "root-a"})

      assert merged.name == "Alicia"
      assert merged.phx_ref == "ref-2"
      assert merged.root == "root-a"
      assert merged.meta == %{time: 100, state: :success, path: "/frames/a.png?t=100"}
      assert hands[@k1] == merged
    end

    test "drop_hand deletes only when phx_ref matches the current entry" do
      hands = %{@k1 => %{name: "Alice", phx_ref: "ref-2", root: "root-a"}}

      assert :stale == RoomCensus.drop_hand(hands, @k1, "ref-1")
      assert :stale == RoomCensus.drop_hand(hands, @k2, "ref-2")
      assert {:dropped, remaining, leaving} = RoomCensus.drop_hand(hands, @k1, "ref-2")
      assert remaining == %{}
      assert leaving.root == "root-a"
    end

    test "attach_keep updates keep and root for a present hand and is idempotent" do
      hands = %{@k1 => %{name: "Alice"}}
      assert {:changed, updated} = RoomCensus.attach_keep(hands, @k1, "root-a", "work-1")
      assert updated[@k1].root == "root-a"
      assert updated[@k1].keep == "work-1"
      assert :unchanged == RoomCensus.attach_keep(updated, @k1, "root-a", "work-1")
      assert :unchanged == RoomCensus.attach_keep(hands, @k2, "root-a", "work-1")
    end
  end

  describe "put_weather/4 and put_weather_batch/2 — monotone weather semilattice" do
    test "advances strictly on newer time and is idempotent on equal/older timestamps" do
      hands = %{@k1 => %{name: "Alice"}}
      m1 = %{time: 100, state: :success, path: "/frames/a.png?t=100"}

      assert {:changed, hands, %{needs_path?: false}} = RoomCensus.put_weather(hands, @k1, m1)
      assert :unchanged == RoomCensus.put_weather(hands, @k1, m1)

      assert :unchanged ==
               RoomCensus.put_weather(hands, @k1, %{
                 time: 90,
                 state: :error,
                 path: "/frames/a.png?t=90"
               })
    end

    test "commutes regardless of whether pull_visible or hatch_version lands first" do
      base = %{@k1 => %{name: "Alice"}}
      pull = %{time: 90, state: :success, path: "/frames/a.png?t=90"}
      signal = %{time: 100, state: :error}

      # Order A: pull first, then remote hatch_version
      {:changed, a1, %{needs_path?: false}} = RoomCensus.put_weather(base, @k1, pull)

      {:changed, a2, %{needs_path?: false}} =
        RoomCensus.put_weather(a1, @k1, signal, bump_path?: true)

      # Order B: remote hatch_version first (flags needs_path?), then older pull hydrates path
      {:changed, b1, %{needs_path?: true}} =
        RoomCensus.put_weather(base, @k1, signal, bump_path?: true)

      {:changed, b2, %{needs_path?: false}} = RoomCensus.put_weather(b1, @k1, pull)

      assert a2[@k1].meta == %{time: 100, state: :error, path: "/frames/a.png?t=100"}
      assert b2[@k1].meta == a2[@k1].meta
    end

    test "put_weather_batch merges present keys and skips absent or stale entries" do
      hands = %{
        @k1 => %{name: "Alice", meta: %{time: 100, state: :success, path: "/a.png?t=100"}},
        @k2 => %{name: "Bob"}
      }

      batch = %{
        @k1 => %{time: 50, state: :error, path: "/a.png?t=50"},
        @k2 => %{time: 200, state: :success, path: "/b.png?t=200"},
        "absent" => %{time: 300, state: :success, path: "/c.png?t=300"}
      }

      assert {:changed, next} = RoomCensus.put_weather_batch(hands, batch)
      assert next[@k1].meta.time == 100
      assert next[@k2].meta == %{time: 200, state: :success, path: "/b.png?t=200"}
      refute Map.has_key?(next, "absent")

      assert :unchanged == RoomCensus.put_weather_batch(next, batch)
      assert :unchanged == RoomCensus.put_weather_batch(next, %{})
    end
  end

  describe "lamps — merge_lamps/2, put_lamp/2, without_root/2, put_name/2" do
    test "deduplicates by root keeping newest {at, id} and orders descending" do
      l_old = %{root: "r1", at: 10, id: "id-1", name: "Alice"}
      l_new = %{root: "r1", at: 20, id: "id-2", name: "Alice"}
      l_other = %{root: "r2", at: 15, id: "id-3", name: "Bob"}

      merged = RoomCensus.merge_lamps([l_old, l_other], [l_new])
      assert Enum.map(merged, & &1.id) == ["id-2", "id-3"]

      # Order-independent on distinct {at, id}
      assert RoomCensus.merge_lamps([l_new], [l_old, l_other]) == merged
    end

    test "incoming wins ties at identical {at, id} so refreshed names land" do
      a = %{root: "r1", at: 10, id: "id-1", name: "Alice"}
      b = %{root: "r1", at: 10, id: "id-1", name: "Alicia"}

      assert [%{name: "Alicia"}] = RoomCensus.put_lamp([a], b)
    end

    test "without_root removes only matching root and ignores nil" do
      lamps = [%{root: "r1", id: "1"}, %{root: "r2", id: "2"}]
      assert [%{root: "r2"}] = RoomCensus.without_root(lamps, "r1")
      assert RoomCensus.without_root(lamps, nil) == lamps
    end

    test "put_name only sets non-empty binaries" do
      lamp = %{root: "r1", name: "Alice"}
      assert RoomCensus.put_name(lamp, "Alicia") == %{root: "r1", name: "Alicia"}
      assert RoomCensus.put_name(lamp, "") == lamp
      assert RoomCensus.put_name(lamp, nil) == lamp
    end
  end

  describe "viewport/2 and find_reg_key/2" do
    test "viewport detects unchanged vs newly entered keys" do
      old = MapSet.new([@k1])
      assert :unchanged == RoomCensus.viewport(old, [@k1])

      assert {:changed, new_vis, entered} = RoomCensus.viewport(old, [@k1, @k2])
      assert new_vis == MapSet.new([@k1, @k2])
      assert entered == MapSet.new([@k2])
    end

    test "find_reg_key matches root field or key suffix" do
      hands = %{
        @k1 => %{root: "root-1"},
        "class:shell:PaperLand:root-2" => %{}
      }

      assert RoomCensus.find_reg_key(hands, "root-1") == @k1
      assert RoomCensus.find_reg_key(hands, "root-2") == "class:shell:PaperLand:root-2"
      assert RoomCensus.find_reg_key(hands, "root-3") == nil
    end
  end
end
