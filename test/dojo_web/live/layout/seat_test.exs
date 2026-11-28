defmodule DojoWeb.ShellLive.SeatTest do
  use ExUnit.Case, async: true

  alias Dojo.Disciple
  alias DojoWeb.Session
  alias DojoWeb.ShellLive.Seat

  @wren String.duplicate("a", 64)
  @fox String.duplicate("b", 64)

  describe "Session.normalize_name/1 and blank-name guard" do
    test "trims valid names and turns empty or whitespace strings into nil" do
      assert Session.normalize_name("alice") == "alice"
      assert Session.normalize_name("  alice  ") == "alice"
      assert Session.normalize_name("") == nil
      assert Session.normalize_name("   \t\n ") == nil
      assert Session.normalize_name(nil) == nil
      assert Session.normalize_name(42) == nil
    end

    test "apply_setting(:name, ...) trims valid names and ignores blank names" do
      socket = %Phoenix.LiveView.Socket{
        assigns: %{__changed__: %{}, session: %Session{name: "alice", active: true}},
        private: %{live_temp: %{}}
      }

      blank = Session.apply_setting(socket, :name, "   ")
      assert blank.assigns.session.name == "alice"
      assert blank.private.live_temp == %{}

      renamed = Session.apply_setting(socket, :name, "  bob  ")
      assert renamed.assigns.session.name == "bob"
      assert renamed.private.live_temp[:push_events] == [["mutateSession", %{name: "bob"}]]
    end

    test "on_mount(:anon, ...) normalizes empty session name to nil so lurker guard is honest" do
      socket = %Phoenix.LiveView.Socket{
        assigns: %{__changed__: %{}},
        private: %{
          live_temp: %{},
          connect_params: %{
            "session" => %{"active" => true, "name" => "   ", "id" => Ecto.UUID.generate()}
          }
        }
      }

      {:cont, mounted} = Session.on_mount(:anon, %{}, %{}, socket)
      assert mounted.assigns.session.name == nil
    end
  end

  describe "Seat.new/1 and derived phases" do
    test "lurker (nil or blank name) never becomes ready to join" do
      lurker = Seat.new(clan: "PaperLand", root: @wren, session: %Session{name: ""})
      assert lurker.name == nil
      assert Seat.phase(lurker) == :lurker
      refute Seat.ready?(lurker)
      refute Seat.can_hatch?(lurker)
    end

    test "named hand without root is :awaiting_root, with root without clan is :unplaced" do
      awaiting = Seat.new(clan: "PaperLand", session: %Session{name: "wren"})
      assert Seat.phase(awaiting) == :awaiting_root
      refute Seat.ready?(awaiting)

      unplaced = Seat.new(root: @wren, session: %Session{name: "wren"})
      assert Seat.phase(unplaced) == :unplaced
      refute Seat.ready?(unplaced)

      joining = Seat.new(clan: "PaperLand", root: @wren, session: %Session{name: "wren"})
      assert Seat.phase(joining) == :joining
      assert Seat.ready?(joining)
      refute Seat.can_hatch?(joining)
    end
  end

  describe "Seat transitions and effects" do
    test "order independence: clan then root, or root then clan, emits identical join" do
      base = Seat.new(session: %Session{name: "wren"})

      {s1, eff1a} = Seat.enter_clan(base, "PaperLand")
      assert eff1a == []
      {s1, eff1b} = Seat.declare_root(s1, @wren)

      assert eff1b == [
               {:drop_self_lamp, @wren},
               {:join, "PaperLand", %Disciple{name: "wren", action: "active", root: @wren}}
             ]

      {s2, eff2a} = Seat.declare_root(base, @wren)
      assert eff2a == [{:drop_self_lamp, @wren}]
      {s2, eff2b} = Seat.enter_clan(s2, "PaperLand")

      assert eff2b == [
               {:join, "PaperLand", %Disciple{name: "wren", action: "active", root: @wren}}
             ]

      assert s1 == s2
    end

    test "lurker declaring root drops self lamp but never joins a Table" do
      lurker = Seat.new(clan: "PaperLand", session: %Session{name: nil})
      {next, effects} = Seat.declare_root(lurker, @wren)
      assert next.root == @wren
      assert Seat.phase(next) == :lurker
      assert effects == [{:drop_self_lamp, @wren}]
    end

    test "table_up monitors class, flushes parked pending_keep, and emits :sync_shell" do
      table = self()
      seat = Seat.new(clan: "PaperLand", name: "wren", root: @wren)

      {parked, park_effects} = Seat.park_keep(seat, "work-1")
      assert parked.pending_keep == "work-1"
      assert park_effects == []

      {seated, up_effects} = Seat.table_up(parked, table)
      assert seated.class == table
      assert seated.pending_keep == nil
      assert Seat.phase(seated) == :seated
      assert Seat.can_hatch?(seated)

      assert up_effects == [
               {:monitor, table},
               {:table_meta, table, {:keep, "work-1"}},
               :sync_shell
             ]
    end

    test "park_keep on an already-seated hand writes directly to table_meta" do
      table = self()
      seat = Seat.new(clan: "PaperLand", name: "wren", root: @wren, class: table)

      {next, effects} = Seat.park_keep(seat, "work-2")
      assert next == seat
      assert effects == [{:table_meta, table, {:keep, "work-2"}}]
    end

    test "same-root declare_root while seated is idempotent (drops self lamp only)" do
      table = self()
      seat = Seat.new(clan: "PaperLand", name: "wren", root: @wren, class: table)

      {next, effects} = Seat.declare_root(seat, @wren)
      assert next == seat
      assert effects == [{:drop_self_lamp, @wren}]
    end

    test "switching root detaches old class, clears pending_keep, and joins with new root" do
      old_table = self()

      seat =
        Seat.new(
          clan: "PaperLand",
          name: "wren",
          root: @wren,
          class: old_table,
          pending_keep: "stale-work"
        )

      {next, effects} = Seat.declare_root(seat, @fox)
      assert next.root == @fox
      assert next.class == nil
      assert next.pending_keep == nil

      assert effects == [
               {:detach, old_table},
               {:drop_self_lamp, @fox},
               {:join, "PaperLand", %Disciple{name: "wren", action: "active", root: @fox}}
             ]
    end

    test "switching root while unseated clears stale pending_keep and rejoins" do
      seat = Seat.new(clan: "PaperLand", name: "wren", root: @wren, pending_keep: "stale")
      {next, effects} = Seat.declare_root(seat, @fox)
      assert next.pending_keep == nil
      assert next.root == @fox

      assert effects == [
               {:drop_self_lamp, @fox},
               {:join, "PaperLand", %Disciple{name: "wren", action: "active", root: @fox}}
             ]
    end

    test "table_down clears matching class and rejoins; stale PIDs are ignored" do
      table = self()
      other = spawn(fn -> :ok end)
      seat = Seat.new(clan: "PaperLand", name: "wren", root: @wren, class: table)

      assert {^seat, []} = Seat.table_down(seat, other)

      {down, effects} = Seat.table_down(seat, table)
      assert down.class == nil
      assert Seat.phase(down) == :joining

      assert effects == [
               {:join, "PaperLand", %Disciple{name: "wren", action: "active", root: @wren}}
             ]
    end

    test "set_name ignores blank, updates table_meta when seated, and joins when unseated" do
      table = self()
      lurker = Seat.new(clan: "PaperLand", root: @wren)

      assert {^lurker, []} = Seat.set_name(lurker, "   ")

      {named, effects} = Seat.set_name(lurker, "  kai  ")
      assert named.name == "kai"

      assert effects == [
               {:join, "PaperLand", %Disciple{name: "kai", action: "active", root: @wren}}
             ]

      seated = %{named | class: table}
      {renamed, rename_effects} = Seat.set_name(seated, "soren")
      assert renamed.name == "soren"
      assert rename_effects == [{:table_meta, table, {:name, "soren"}}]
    end

    test "enter_clan while seated on same clan is a no-op; switching clan detaches and rejoins" do
      old_table = self()
      seat = Seat.new(clan: "PaperLand", name: "wren", root: @wren, class: old_table)

      assert {^seat, []} = Seat.enter_clan(seat, "PaperLand")

      {moved, effects} = Seat.enter_clan(seat, "InkLand")
      assert moved.clan == "InkLand"
      assert moved.class == nil

      assert effects == [
               {:detach, old_table},
               {:join, "InkLand", %Disciple{name: "wren", action: "active", root: @wren}}
             ]
    end
  end
end
