defmodule Dojo.Desktop.Shell do
  @moduledoc """
  Announces the local URL once Phoenix binds. A network observation can
  remove the LAN link even while Partisan holds its last working address.
  On update-drain, stop through OTP so the mDNS goodbye and WAL flush run.
  """

  use GenServer
  require Logger

  @topic "dojo"

  def start_link(opts \\ []), do: GenServer.start_link(__MODULE__, opts, name: __MODULE__)

  @impl true
  def init(_opts) do
    if Dojo.Desktop.enabled?() do
      :ok = ElixirKit.PubSub.subscribe(@topic)
      {:ok, {_address, port}} = DojoWeb.Endpoint.server_info(:http)
      ip = List.first(Dojo.Cluster.MDNS.routable_ipv4_addrs())
      Dojo.Desktop.announce("ready", port, ip)
      {:ok, %{port: port, ip: ip}}
    else
      :ignore
    end
  end

  @impl true
  def handle_cast({:network, ip}, %{port: port, ip: old} = state) when ip != old do
    Dojo.Desktop.announce("network", port, ip)
    {:noreply, %{state | ip: ip}}
  end

  def handle_cast({:network, _}, state), do: {:noreply, state}

  @impl true
  def handle_info(payload, state) when is_binary(payload) do
    case Jason.decode(payload) do
      {:ok, %{"event" => "update-drain"}} -> drain()
      _other -> :ok
    end

    {:noreply, state}
  end

  def handle_info(_other, state), do: {:noreply, state}

  # Give the tab a moment to mount its overlay, then leave cleanly.
  defp drain do
    Logger.info("desktop: draining for an update")

    Phoenix.PubSub.broadcast(Dojo.PubSub, "desktop:shell", {:update_draining, %{}})
    Process.sleep(400)
    System.stop()
  end
end
