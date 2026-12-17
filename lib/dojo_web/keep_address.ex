defmodule DojoWeb.KeepAddress do
  @moduledoc """
  Single authority for keep web addresses, shell paths, and absolute crawler origins.
  """

  @default_clan "PaperLand"

  @doc "True when `ref` is a minted keep id — delegates to `Dojo.Keep.minted?/1`."
  @spec valid_id?(term()) :: boolean()
  def valid_id?(ref), do: Dojo.Keep.minted?(ref)

  @doc "Room subject address of a keep (`\"/keeps/<id>\"`)."
  @spec keep_addr(String.t()) :: String.t()
  def keep_addr(id) when is_binary(id), do: "/keeps/" <> id

  @doc "Extract a minted keep id from a room subject address, or nil."
  @spec keep_ref(term()) :: String.t() | nil
  def keep_ref("/keeps/" <> id), do: if(valid_id?(id), do: id)
  def keep_ref(_), do: nil

  @doc """
  Canonical shell path seated on a keep. Omits `clan` when blank or default (`PaperLand`).
  """
  @spec shell_path(String.t(), String.t() | nil) :: String.t()
  def shell_path(id, clan \\ nil) when is_binary(id) do
    base = "/shell?addr=/keeps/" <> URI.encode_www_form(id)

    if is_binary(clan) and clan != "" and clan != @default_clan do
      base <> "&" <> URI.encode_query(clan: clan)
    else
      base
    end
  end

  @doc """
  Proxy-safe absolute origin (`scheme://host[:port]`) for crawler meta tags.
  Falls back to the configured endpoint when unmounted or behind HTTPS-terminating proxies.
  """
  @spec origin(term(), URI.t()) :: String.t()
  def origin(socket, endpoint_uri \\ DojoWeb.Endpoint.struct_url())

  def origin(%{host_uri: %URI{scheme: scheme, host: host} = uri}, %URI{} = endpoint_uri)
      when is_binary(scheme) and is_binary(host) and host != "" do
    if endpoint_uri.scheme == "https" and scheme == "http" do
      format_uri(endpoint_uri)
    else
      format_uri(uri)
    end
  end

  def origin(_socket, %URI{} = endpoint_uri), do: format_uri(endpoint_uri)

  @doc "Absolute fallback OG image URL for pages without a keep card."
  @spec default_og_image() :: String.t()
  def default_og_image, do: DojoWeb.Endpoint.url() <> "/images/mathland.jpg"

  defp format_uri(%URI{scheme: scheme} = uri) do
    port =
      case {scheme, uri.port} do
        {"http", 80} -> nil
        {"https", 443} -> nil
        {_, p} -> p
      end

    URI.to_string(%{uri | path: nil, query: nil, fragment: nil, port: port})
  end
end
