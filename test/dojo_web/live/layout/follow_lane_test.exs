defmodule DojoWeb.ShellLive.FollowLaneTest do
  use ExUnit.Case, async: true

  alias Dojo.Turtle
  alias DojoWeb.ShellLive.FollowLane

  @addr "class:shell:PaperLand:wren"
  @other "class:shell:PaperLand:fox"

  defp ok(source \\ "fw 100"), do: %Turtle{state: :success, source: source, time: 1}

  describe "demand/3 — single owned slot with coalesced again" do
    test "opens attempt 1 when idle and matching active_addr" do
      lane = FollowLane.new(1)
      {lane, effects} = FollowLane.demand(lane, @addr, @addr)

      assert lane.slot == %{phase: :read, gen: 1, addr: @addr, attempt: 1, again: false}
      assert effects == [{:start_read, 1, @addr, 1}]
    end

    test "coalesces extra demands into again: true without spawning another read" do
      {lane, _} = FollowLane.new(1) |> FollowLane.demand(@addr, @addr)
      {lane, effects} = FollowLane.demand(lane, @addr, @addr)

      assert lane.slot.again == true
      assert effects == []
    end

    test "ignores demand when addr does not match active_addr or active_addr is nil" do
      lane = FollowLane.new(1)
      assert {^lane, []} = FollowLane.demand(lane, @addr, @other)
      assert {^lane, []} = FollowLane.demand(lane, @addr, nil)
      assert {^lane, []} = FollowLane.demand(lane, nil, nil)
    end
  end

  describe "finish/3 — turtle, empty, error, trailing read, and staleness" do
    test "applies turtle and returns to idle when again is false" do
      {lane, _} = FollowLane.new(1) |> FollowLane.demand(@addr, @addr)
      t = ok()

      {lane, effects} = FollowLane.finish(lane, {1, @addr, 1, {:turtle, t}}, @addr)

      assert lane.slot == nil
      assert effects == [{:apply_turtle, t}]
    end

    test "applies turtle BEFORE launching trailing attempt 1 when again is true" do
      {lane, _} = FollowLane.new(1) |> FollowLane.demand(@addr, @addr)
      {lane, _} = FollowLane.demand(lane, @addr, @addr)
      t = ok()

      {lane, effects} = FollowLane.finish(lane, {1, @addr, 1, {:turtle, t}}, @addr)

      assert lane.slot == %{phase: :read, gen: 1, addr: @addr, attempt: 1, again: false}
      assert effects == [{:apply_turtle, t}, {:start_read, 1, @addr, 1}]
    end

    test "empty with again triggers trailing read; empty without again idles" do
      {lane, _} = FollowLane.new(1) |> FollowLane.demand(@addr, @addr)
      assert {idle, []} = FollowLane.finish(lane, {1, @addr, 1, :empty}, @addr)
      assert idle.slot == nil

      {lane, _} = FollowLane.demand(lane, @addr, @addr)

      assert {next, [{:start_read, 1, @addr, 1}]} =
               FollowLane.finish(lane, {1, @addr, 1, :empty}, @addr)

      assert next.slot == %{phase: :read, gen: 1, addr: @addr, attempt: 1, again: false}
    end

    test "errors spend the 3-attempt budget with [250, 1000] backoff even when again is true" do
      {lane, _} = FollowLane.new(1) |> FollowLane.demand(@addr, @addr)
      {lane, _} = FollowLane.demand(lane, @addr, @addr)
      assert lane.slot.again == true

      # Attempt 1 fails -> backoff 250ms for attempt 2
      {lane, effects} = FollowLane.finish(lane, {1, @addr, 1, {:error, :e1}}, @addr)
      assert lane.slot == nil
      assert effects == [{:start_timer, 250, 1, @addr, 2}]

      t1 = make_ref()
      lane = FollowLane.arm_retry(lane, 1, @addr, 2, t1)
      # Demand during backoff sets again: true; timer firing consumes it
      {lane, []} = FollowLane.demand(lane, @addr, @addr)
      assert lane.slot.again == true

      {lane, [{:start_read, 1, @addr, 2}]} = FollowLane.timeout(lane, t1, @addr)
      assert lane.slot == %{phase: :read, gen: 1, addr: @addr, attempt: 2, again: false}

      # Attempt 2 fails -> backoff 1000ms for attempt 3
      {lane, [{:start_timer, 1000, 1, @addr, 3}]} =
        FollowLane.finish(lane, {1, @addr, 2, {:error, :e2}}, @addr)

      t2 = make_ref()
      lane = FollowLane.arm_retry(lane, 1, @addr, 3, t2)
      {lane, [{:start_read, 1, @addr, 3}]} = FollowLane.timeout(lane, t2, @addr)

      # Attempt 3 fails -> exhausted, idle
      {lane, [{:exhausted, 1, @addr, 3, :e3}]} =
        FollowLane.finish(lane, {1, @addr, 3, {:error, :e3}}, @addr)

      assert lane.slot == nil
    end

    test "ignores stale gen, addr, attempt, or malformed result" do
      {lane, _} = FollowLane.new(2) |> FollowLane.demand(@addr, @addr)

      for stale <- [
            {1, @addr, 1, {:turtle, ok()}},
            {2, @other, 1, {:turtle, ok()}},
            {2, @addr, 2, {:turtle, ok()}},
            :unexpected
          ] do
        assert {^lane, []} = FollowLane.finish(lane, stale, @addr)
      end
    end

    test "clears slot without effects when selection moved away before completion" do
      {lane, _} = FollowLane.new(1) |> FollowLane.demand(@addr, @addr)
      {lane, effects} = FollowLane.finish(lane, {1, @addr, 1, {:turtle, ok()}}, nil)

      assert lane.slot == nil
      assert effects == []
    end
  end

  describe "failed/3, timeout/3, retire/2, and bump/1" do
    test "task exit uses the active read slot and schedules retry" do
      {lane, _} = FollowLane.new(1) |> FollowLane.demand(@addr, @addr)
      {lane, effects} = FollowLane.failed(lane, :boom, @addr)

      assert lane.slot == nil
      assert effects == [{:start_timer, 250, 1, @addr, 2}]
    end

    test "stale timer ref cannot advance retry slot" do
      t1 = make_ref()
      stale = make_ref()
      lane = FollowLane.new(1) |> FollowLane.arm_retry(1, @addr, 2, t1)

      assert {^lane, []} = FollowLane.timeout(lane, stale, @addr)
      assert {next, [{:start_read, 1, @addr, 2}]} = FollowLane.timeout(lane, t1, @addr)
      assert next.slot.phase == :read
    end

    test "retire/2 cancels active read or retry timer without advancing gen" do
      {reading, _} = FollowLane.new(3) |> FollowLane.demand(@addr, @addr)
      assert {idle, [{:cancel_read, :paused}]} = FollowLane.retire(reading, :paused)
      assert idle == %FollowLane{gen: 3, slot: nil}

      timer = make_ref()
      retrying = FollowLane.new(3) |> FollowLane.arm_retry(3, @addr, 2, timer)
      assert {idle2, [{:cancel_timer, ^timer}]} = FollowLane.retire(retrying, :paused)
      assert idle2 == %FollowLane{gen: 3, slot: nil}
    end

    test "bump/1 retires the slot and increments gen" do
      {reading, _} = FollowLane.new(3) |> FollowLane.demand(@addr, @addr)
      assert {bumped, [{:cancel_read, :epoch}]} = FollowLane.bump(reading)
      assert bumped == %FollowLane{gen: 4, slot: nil}
    end
  end
end
