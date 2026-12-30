defmodule DojoWeb.ShellLiveWeatherTest do
  # Weather is a debt: the strip is owed a pull until the ledger can settle it.
  # A bare socket + a supervised table, same shape as ShellLiveTest.
  use ExUnit.Case, async: true

  alias DojoWeb.Session
  alias DojoWeb.ShellLive
  alias DojoWeb.ShellLive.OuterShell
  alias Phoenix.LiveView.Socket

  @topic "class:shell:PaperLand"
  @wren String.duplicate("1", 64)
  @key @topic <> ":" <> @wren
  @ref "ref-" <> @wren

  defp sock(assigns) do
    base = %{
      __changed__: %{},
      outershell: %OuterShell{},
      disciples: %{},
      lanterns: [],
      visible_disciples: MapSet.new(),
      class: nil,
      pending_keep: nil,
      root: @wren,
      follow_gen: 0,
      clan: "PaperLand",
      session: %Session{name: "wren"}
    }

    %{%Socket{assigns: Map.merge(base, assigns)} | transport_pid: self()}
  end

  defp hand(meta \\ nil) do
    %{name: "wren", node: :partisan.node(), phx_ref: @ref, root: @wren, reg_key: @key, meta: meta}
  end

  defp visible, do: MapSet.new([@key])

  defp pull(socket), do: get_in(socket.private, [:live_async, :pull_weather])

  defp settled(socket), do: Map.get(socket.private, :weather_settled, %{})

  # The channel prunes the async key before dispatching the reply; calling the
  # callback directly must mirror that or "is a pull inflight?" lies.
  defp answered(socket, key, result) do
    live = socket.private |> Map.get(:live_async, %{}) |> Map.delete(key)
    socket = %{socket | private: Map.put(socket.private, :live_async, live)}
    ShellLive.handle_async(key, result, socket)
  end

  describe "starting a pull" do
    test "a joining visible hand starts one pull and stays owed" do
      socket = sock(%{visible_disciples: visible()})

      assert {:noreply, socket} = ShellLive.handle_info({:join, @topic, hand()}, socket)

      assert pull(socket) != nil
      assert settled(socket) == %{}
    end

    test "an off-screen hand is never pulled" do
      socket = sock(%{visible_disciples: MapSet.new()})

      assert {:noreply, socket} = ShellLive.handle_info({:join, @topic, hand()}, socket)

      assert pull(socket) == nil
      assert settled(socket) == %{}
    end

    test "a viewport change while a pull is inflight does not replace it" do
      socket = sock(%{visible_disciples: visible()})
      assert {:noreply, socket} = ShellLive.handle_info({:join, @topic, hand()}, socket)
      started = pull(socket)

      assert {:noreply, socket} =
               ShellLive.handle_event("seeDisciples", %{"visible_disciples" => []}, socket)

      assert {:noreply, socket} =
               ShellLive.handle_event("seeDisciples", %{"visible_disciples" => [@key]}, socket)

      assert pull(socket) == started
    end
  end

  describe "settling a pull" do
    test "a no-hatch answer settles at the asked token and stops pulling" do
      socket = sock(%{visible_disciples: visible(), disciples: %{@key => hand()}})
      assert {:noreply, socket} = ShellLive.handle_info({:join, @topic, hand()}, socket)

      assert {:noreply, socket} =
               answered(socket, :pull_weather, {:ok, {%{@key => {@ref, 0}}, %{}}})

      assert settled(socket) == %{@key => {@ref, 0}}
      assert pull(socket) == nil
    end

    test "an answer that raced a newer version re-owes instead of settling behind it" do
      hand = hand(%{time: 250, state: :info, path: nil})
      socket = sock(%{visible_disciples: visible(), disciples: %{@key => hand}})

      assert {:noreply, socket} =
               answered(socket, :pull_weather, {:ok, {%{@key => {@ref, 0}}, %{}}})

      assert settled(socket) == %{}
      assert pull(socket) != nil
    end

    test "a path answer settles at the applied level and stops pulling" do
      hand = hand(%{time: 250, state: :info, path: nil})
      socket = sock(%{visible_disciples: visible(), disciples: %{@key => hand}})

      metadata = %{@key => %{time: 50, state: :success, path: "/frames/w.png?t=50"}}

      assert {:noreply, socket} =
               answered(socket, :pull_weather, {:ok, {%{@key => {@ref, 0}}, metadata}})

      assert socket.assigns.disciples[@key].meta == %{
               time: 250,
               state: :info,
               path: "/frames/w.png?t=250"
             }

      assert settled(socket) == %{@key => {@ref, 250}}
      assert pull(socket) == nil
    end

    test "a failed pull leaves the debt standing until the next census change" do
      socket = sock(%{visible_disciples: visible(), disciples: %{@key => hand()}})

      assert {:noreply, socket} = answered(socket, :pull_weather, {:exit, :timeout})

      assert settled(socket) == %{}
      assert pull(socket) == nil

      assert {:noreply, socket} =
               ShellLive.handle_event("seeDisciples", %{"visible_disciples" => []}, socket)

      assert {:noreply, socket} =
               ShellLive.handle_event("seeDisciples", %{"visible_disciples" => [@key]}, socket)

      assert pull(socket) != nil
    end
  end

  describe "pushed weather settles without asking" do
    test "a local hatch carrying a path settles the hand" do
      socket = sock(%{visible_disciples: visible(), disciples: %{@key => hand()}})
      meta = %{time: 40, state: :success, path: "/frames/w.png?t=40"}

      assert {:noreply, socket} =
               ShellLive.handle_info(
                 {Dojo.PubSub, :hatch, {@key, {Dojo.Turtle, meta}}},
                 socket
               )

      assert settled(socket) == %{@key => {@ref, 40}}
      assert pull(socket) == nil
    end

    test "a version whose merged level already holds a path settles the hand" do
      hand = hand(%{time: 10, state: :success, path: "/frames/w.png?t=10"})
      socket = sock(%{visible_disciples: visible(), disciples: %{@key => hand}})

      assert {:noreply, socket} =
               ShellLive.handle_info(
                 {Dojo.PubSub, :hatch_version, %{reg_key: @key, time: 20, state: :success}},
                 socket
               )

      assert settled(socket) == %{@key => {@ref, 20}}
      assert pull(socket) == nil
    end

    test "a version with no path leaves the debt and pulls" do
      socket = sock(%{visible_disciples: visible(), disciples: %{@key => hand()}})

      assert {:noreply, socket} =
               ShellLive.handle_info(
                 {Dojo.PubSub, :hatch_version, %{reg_key: @key, time: 20, state: :success}},
                 socket
               )

      assert pull(socket) != nil
    end
  end

  test "scrolling a peer off screen and back on re-pulls its stale thumbnail" do
    hand = hand(%{time: 10, state: :success, path: "/frames/w.png?t=10"})
    socket = sock(%{visible_disciples: visible(), disciples: %{@key => hand}})

    assert {:noreply, socket} =
             ShellLive.handle_info(
               {Dojo.PubSub, :hatch_version, %{reg_key: @key, time: 10, state: :success}},
               socket
             )

    assert pull(socket) == nil

    assert {:noreply, socket} =
             ShellLive.handle_event("seeDisciples", %{"visible_disciples" => []}, socket)

    assert settled(socket) == %{}

    assert {:noreply, socket} =
             ShellLive.handle_event("seeDisciples", %{"visible_disciples" => [@key]}, socket)

    assert pull(socket) != nil
  end
end
