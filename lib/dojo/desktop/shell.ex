defmodule Dojo.Desktop.Shell do
  @moduledoc """
  The shell's inbox.

  `Dojo.Desktop` publishes *to* the shell; this process is the way back. It
  subscribes to the same topic and acts on two verbs:

    * `{"event" => "update-drain"}` — the shell is about to replace the release
      tree this VM is running from. We tell any open tab that the app is
      restarting, then stop the VM ourselves so `prep_stop/1` still runs: the
      mDNS goodbye goes out and SQLite checkpoints its WAL. A `taskkill` cannot
      do either, and the installer will `taskkill` if we take too long.

  Subscribing requires a live PubSub, so on a server release (`:ignore`) this
  process simply does not start.
  """

  use GenServer
  require Logger

  @topic "dojo"

  def start_link(opts \\ []), do: GenServer.start_link(__MODULE__, opts, name: __MODULE__)

  @impl true
  def init(_opts) do
    if Dojo.Desktop.enabled?() do
      :ok = ElixirKit.PubSub.subscribe(@topic)
      {:ok, %{}}
    else
      :ignore
    end
  end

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
