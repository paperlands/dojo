defmodule Dojo.Desktop do
  @moduledoc """
  The one-way bridge to the Tauri shell.

  The shell sets `ELIXIRKIT_PUBSUB` when it spawns the release, so seeing that
  variable means "we are the desktop app": the shell owns the browser tab, the
  tray and the updater, and this node only has to say when the endpoint is up.
  On a server release the variable is unset and every function here is a no-op,
  which is why nothing in `config/runtime.exs` has to know about it.

  Messages are JSON on a single topic; the shell subscribes to `"dojo"` and
  ignores anything it does not recognise, so adding an event is additive.
  """

  @topic "dojo"

  @doc "True when this node was spawned by the desktop shell."
  @spec enabled?() :: boolean()
  def enabled?, do: System.get_env("ELIXIRKIT_PUBSUB") not in [nil, ""]

  @doc """
  Announces that the endpoint is bound.

  `local_url` is what the shell opens; `lan_url` is what it offers as "Copy LAN
  Address" — the address a peer on the same network would dial (`nil` when this
  machine has no routable IPv4).
  """
  @spec ready(String.t(), String.t() | nil) :: :ok
  def ready(local_url, lan_url) when is_binary(local_url) do
    if enabled?() do
      publish(%{"event" => "ready", "local_url" => local_url, "lan_url" => lan_url})
    end

    :ok
  end

  defp publish(message) do
    # A cast: with `connect: :ignore` the PubSub server is not started, and
    # gen_server swallows the send rather than raising.
    ElixirKit.PubSub.broadcast(@topic, Jason.encode!(message))
  end
end
