defmodule DojoWeb.WebManifest do
  @behaviour Plug
  import Plug.Conn

  @path Path.expand("../../priv/static/favicon/site.webmanifest", __DIR__)
  @external_resource @path
  @manifest @path |> File.read!() |> Jason.decode!()

  @lists ["icons", "screenshots", "shortcuts"]

  def icon_paths, do: @manifest |> Map.fetch!("icons") |> Enum.map(&path/1)

  defp path(%{"src" => src}), do: DojoWeb.Endpoint.static_path(src)

  defp resolve(%{"src" => _} = entry), do: %{entry | "src" => path(entry)}

  defp resolve(%{"icons" => icons} = shortcut),
    do: %{shortcut | "icons" => Enum.map(icons, &resolve/1)}

  defp resolve(entry), do: entry

  defp listed(manifest, key) do
    case Map.fetch(manifest, key) do
      {:ok, entries} -> Map.put(manifest, key, Enum.map(entries, &resolve/1))
      :error -> manifest
    end
  end

  @impl true
  def init(opts), do: opts

  @impl true
  def call(%{request_path: "/favicon/site.webmanifest", method: method} = conn, _)
      when method in ["GET", "HEAD"] do
    conn
    |> put_resp_content_type("application/manifest+json")
    |> put_resp_header("cache-control", "no-cache")
    |> send_resp(200, Jason.encode!(Enum.reduce(@lists, @manifest, &listed(&2, &1))))
    |> halt()
  end

  def call(conn, _), do: conn
end
