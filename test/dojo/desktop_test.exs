defmodule Dojo.DesktopTest do
  use ExUnit.Case, async: false

  alias Dojo.Desktop
  alias Dojo.Desktop.Shell

  test "the tray follows the LAN, not the last Partisan listener or the default port" do
    {:ok, listener} = :gen_tcp.listen(0, [:binary, packet: 4, active: false, ip: {127, 0, 0, 1}])
    {:ok, port} = :inet.port(listener)
    start_supervised!({ElixirKit.PubSub, connect: "tcp://127.0.0.1:#{port}"})
    {:ok, socket} = :gen_tcp.accept(listener, 1_000)
    :gen_tcp.close(listener)

    state = %{port: 4002, ip: nil}
    Desktop.announce("ready", state.port, nil)
    assert event(socket, "ready") == nil

    a = {192, 168, 1, 118}
    b = {10, 0, 0, 2}
    {:noreply, state} = Shell.handle_cast({:network, a}, state)
    assert event(socket, "network") == "http://192.168.1.118:4002/welcome"
    assert {:noreply, ^state} = Shell.handle_cast({:network, a}, state)
    {:noreply, state} = Shell.handle_cast({:network, nil}, state)
    assert event(socket, "network") == nil
    {:noreply, state} = Shell.handle_cast({:network, a}, state)
    assert event(socket, "network") == "http://192.168.1.118:4002/welcome"
    {:noreply, _} = Shell.handle_cast({:network, b}, state)
    assert event(socket, "network") == "http://10.0.0.2:4002/welcome"
  end

  defp event(socket, expected) do
    assert {:ok, <<4, "dojo", json::binary>>} = :gen_tcp.recv(socket, 0, 1_000)

    assert %{
             "event" => ^expected,
             "local_url" => "http://127.0.0.1:4002/welcome",
             "lan_url" => lan
           } = Jason.decode!(json)

    lan
  end
end
