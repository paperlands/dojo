unless Mix.env() == :test, do: Mix.raise("Use mix verify.desk in the test environment")

defmodule DeskAssets do
  import ExUnit.Assertions
  alias DojoWeb.Endpoint

  @manifest "/favicon/site.webmanifest"

  def verify(out) do
    {:ok, _} = Application.ensure_all_started(:phoenix_live_view)
    :ok = Phoenix.Digester.compile("priv/static", out, true)
    manifest = Path.join(Path.basename(out), "cache_manifest.json")
    {:ok, _} = Endpoint.start_link(server: false, cache_static_manifest: manifest)

    html = get("/shell")
    head = Floki.parse_document!(html)
    urls = meta(head, "dojo-assets", "content") |> String.split()
    boot = meta(head, "dojo-assets", "data-boot") |> String.split()
    app = one(head, "script[phx-track-static]", "src")
    editor = one(head, "link[rel=modulepreload]", "href")
    css = one(head, "link[rel=stylesheet][phx-track-static]", "href")
    journal = meta(head, "keep-journal-worker", "content")
    assert boot == Enum.sort([app, editor, css, journal])

    assert one(head, "link[rel=manifest]", "href") == @manifest
    %{"id" => "/shell", "icons" => icons} = Jason.decode!(get(@manifest))
    launcher = Enum.map(icons, &Map.fetch!(&1, "src"))
    tabs = Floki.attribute(head, "link[rel~=icon], link[rel=apple-touch-icon]", "href")
    fonts = for [_, url] <- Regex.scan(~r/url\("(\/fonts\/[^"\s]+)"\)/, html), do: url
    assert meta(head, "dojo-label-font", "content") in fonts
    extras = [@manifest, meta(head, "dojo-video", "content")] ++ fonts ++ tabs ++ launcher
    assert urls == Enum.sort(boot ++ extras)

    for url <- urls -- [@manifest] do
      bytes = bytes(out, url)
      digest = Base.encode16(:erlang.md5(bytes), case: :lower)
      assert String.contains?(url, "-#{digest}."), "served bytes do not match their URL: #{url}"
    end

    assert meta(head, "dojo-editor", "content") == editor
    refute Regex.match?(~r/url\(["']?\//, bytes(out, css)), "immutable CSS hides a local URL"
    assert dawn(html) =~ ~s(data-desk-template="#{DojoWeb.ShellArrival.template_stamp()}")
    assert dawn(html) == dawn(get("/shell?clan=PaperLand"))
    refute dawn(html) =~ ~r/csrf-token|data-phx-|og:|keep-entry-preview|dojo-assets/

    IO.puts(
      "desk: #{length(boot)} required, #{length(extras)} optional; release URLs and dawn agree"
    )
  end

  defp get(path) do
    conn = Endpoint.call(Plug.Test.conn(:get, path), Endpoint.init([]))
    assert conn.status == 200
    conn.resp_body
  end

  defp meta(head, name, attr), do: one(head, "meta[name=#{name}]", attr)

  defp one(head, selector, attr) do
    [value] = Floki.attribute(head, selector, attr)
    value
  end

  defp bytes(out, url), do: File.read!(Path.join(out, URI.parse(url).path))

  defp dawn(html) do
    [before, rest] = String.split(html, "<!--dojo:head-->")
    [_, body] = String.split(rest, "</head>")
    [splash, _] = String.split(body, "<!--dojo:shell-tail-->")
    before <> splash
  end
end

out = Path.join(Mix.Project.app_path(), "desk-#{System.pid()}")
File.mkdir!(out)

try do
  DeskAssets.verify(out)
after
  File.rm_rf!(out)
end
