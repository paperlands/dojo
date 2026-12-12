defmodule DojoWeb.WebManifest do
  @behaviour Plug
  import Plug.Conn

  @path Path.expand("../../priv/static/favicon/site.webmanifest", __DIR__)
  @external_resource @path
  @manifest @path |> File.read!() |> Jason.decode!()

  def icon_paths, do: Enum.map(icons(), & &1["src"])

  defp icons do
    Enum.map(@manifest["icons"], fn icon ->
      Map.update!(icon, "src", &DojoWeb.Endpoint.static_path/1)
    end)
  end

  @impl true
  def init(opts), do: opts

  @impl true
  def call(%{request_path: "/favicon/site.webmanifest", method: method} = conn, _)
      when method in ["GET", "HEAD"] do
    conn
    |> put_resp_content_type("application/manifest+json")
    |> put_resp_header("cache-control", "no-cache")
    |> send_resp(200, Jason.encode!(%{@manifest | "icons" => icons()}))
    |> halt()
  end

  def call(conn, _), do: conn
end
