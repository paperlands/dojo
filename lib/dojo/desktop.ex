defmodule Dojo.Desktop do
  @moduledoc """
  The desktop bridge. Tauri owns the browser tab. The release announces its
  bound HTTP port and updates the LAN link independently of cluster rebinding.
  Without an ElixirKit connection the shell process is absent.
  """

  @topic "dojo"

  @doc "True when this node was spawned by the desktop shell."
  @spec enabled?() :: boolean()
  def enabled?, do: System.get_env("ELIXIRKIT_PUBSUB") not in [nil, ""]

  def network(ips), do: GenServer.cast(Dojo.Desktop.Shell, {:network, List.first(ips)})

  def announce(event, port, ip) do
    message = %{
      event: event,
      local_url: "http://127.0.0.1:#{port}/welcome",
      lan_url: if(ip, do: "http://#{:inet.ntoa(ip)}:#{port}/welcome")
    }

    ElixirKit.PubSub.broadcast(@topic, Jason.encode!(message))
  end
end
