defmodule DojoWeb.KeepCardControllerTest do
  @moduledoc """
  Routed HTTP tests for keep unfurl endpoints:
    * `GET /keeps/:id/card.png` (versioned immutable vs unversioned vs no-cache fallback)
    * `GET /keeps/:id/image`
    * `GET /keeps/:ref` HTML redirect (preserving clan) vs JSON negotiation
    * `GET /shell?addr=/keeps/:id` dead-render unfurl head
  """
  use Dojo.DataCase

  import Phoenix.ConnTest
  import Plug.Conn

  alias Dojo.Keep
  alias DojoWeb.{KeepAddress, KeepCard}
  alias Phoenix.LiveView.Session, as: LiveSession

  @endpoint DojoWeb.Endpoint

  @root String.duplicate("e", 64)
  @target String.duplicate("f", 64)
  @png_magic <<0x89, "PNG\r\n", 0x1A, "\n">>

  # Valid 1x1 RGBA PNG (IHDR + IDAT + IEND) so both raw fallback and KeepCard decode it.
  @valid_png Base.decode64!(
               "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
             )

  defp insert_keep(opts \\ []) do
    room = Keyword.get(opts, :room, "PaperLand")
    image = Keyword.get(opts, :image, @valid_png)

    body =
      %{
        "title" => Keyword.get(opts, :title, "spiral"),
        "v" => 1,
        "kind" => "snap",
        "root" => @root,
        "signature_of" => %{@root => Keyword.get(opts, :author, "lowe")},
        "ts" => %{"t" => 1_700_000_000_000, "n" => 0},
        "target" => @target
      }
      |> Jason.encode!()

    {:ok, cols} = Keep.project(body, Keep.hash(body))
    Repo.insert_all("keeps", [Keep.row(cols, room, 1_700_000_100_000, "node", image)])
    cols.id
  end

  describe "GET /keeps/:id/card.png" do
    test "serves immutable cache headers ONLY when rendered with matching ?v=<version>" do
      id = insert_keep()
      v = KeepCard.version()

      versioned =
        build_conn()
        |> put_req_header("accept", "image/png")
        |> get("/keeps/#{id}/card.png?v=#{v}")

      assert versioned.status == 200
      assert List.first(get_resp_header(versioned, "content-type")) =~ "image/png"

      assert get_resp_header(versioned, "cache-control") == [
               "public, max-age=31536000, immutable"
             ]

      assert <<@png_magic, 13::32, "IHDR", 1200::32, 630::32, _::binary>> = versioned.resp_body

      unversioned =
        build_conn()
        |> put_req_header("accept", "image/png")
        |> get("/keeps/#{id}/card.png")

      assert unversioned.status == 200
      assert get_resp_header(unversioned, "cache-control") == ["public, max-age=300"]

      stale =
        build_conn()
        |> put_req_header("accept", "image/png")
        |> get("/keeps/#{id}/card.png?v=deadbeef")

      assert stale.status == 200
      assert get_resp_header(stale, "cache-control") == ["public, max-age=300"]
    end

    test "falls back to raw PNG with no-cache when KeepCard is gated off" do
      id = insert_keep()
      prev = Application.get_env(:dojo, :keep_card_enabled)
      Application.put_env(:dojo, :keep_card_enabled, false)

      on_exit(fn ->
        if is_nil(prev),
          do: Application.delete_env(:dojo, :keep_card_enabled),
          else: Application.put_env(:dojo, :keep_card_enabled, prev)
      end)

      conn =
        build_conn()
        |> put_req_header("accept", "image/png")
        |> get("/keeps/#{id}/card.png?v=#{KeepCard.version()}")

      assert conn.status == 200
      assert List.first(get_resp_header(conn, "content-type")) =~ "image/png"
      assert get_resp_header(conn, "cache-control") == ["no-cache"]
      assert conn.resp_body == @valid_png
    end

    test "opaque fallback preserves the original without labelling or caching it as PNG" do
      id = insert_keep(image: "not-a-valid-png")

      conn =
        build_conn()
        |> put_req_header("accept", "image/png")
        |> get("/keeps/#{id}/card.png?v=#{KeepCard.version()}")

      assert conn.status == 200
      assert get_resp_header(conn, "cache-control") == ["no-store"]
      assert get_resp_header(conn, "content-type") == ["application/octet-stream"]
      assert conn.resp_body == "not-a-valid-png"
    end

    test "returns 404 when the keep has no stored picture" do
      id = insert_keep(image: nil)

      conn =
        build_conn()
        |> put_req_header("accept", "image/png")
        |> get("/keeps/#{id}/card.png")

      assert conn.status == 404
    end

    test "returns 404 for unknown or unminted ids" do
      missing = String.duplicate("0", 64)

      assert get(build_conn(), "/keeps/#{missing}/card.png").status == 404
      assert get(build_conn(), "/keeps/not-a-hash/card.png").status == 404
    end
  end

  describe "GET /keeps/:id/image" do
    test "the same stored raster answers raw, metadata and card fallback without transcoding" do
      for {type, image} <- [
            {"image/jpeg", <<0xFF, 0xD8, 0xFF, 0xE0, 0, 16, "JFIF">>},
            {"image/webp", <<"RIFF", 12::little-32, "WEBPVP8L", 0::32>>}
          ] do
        id = insert_keep(title: type, image: image)
        raw = get(build_conn(), "/keeps/#{id}/image")
        assert raw.resp_body == image
        assert get_resp_header(raw, "content-type") == [type]
        assert hd(get_resp_header(raw, "cache-control")) =~ "immutable"

        card = get(build_conn(), "/keeps/#{id}/card.png?v=#{KeepCard.version()}")
        assert card.resp_body == image
        assert get_resp_header(card, "content-type") == [type]
        assert get_resp_header(card, "cache-control") == ["no-cache"]

        html = get(build_conn(), "/shell?addr=/keeps/#{id}") |> html_response(200)
        assert html =~ ~s(property="og:image:type" content="#{type}")
        refute html =~ ~s(property="og:image:width")
      end
    end

    test "unknown bytes remain retrievable, not an immutable raster or executable content" do
      image = "<svg></svg>"
      id = insert_keep(image: image)
      raw = get(build_conn(), "/keeps/#{id}/image")
      assert raw.resp_body == image
      assert get_resp_header(raw, "content-type") == ["application/octet-stream"]
      assert get_resp_header(raw, "cache-control") == ["no-store"]
      assert get_resp_header(raw, "x-content-type-options") == ["nosniff"]
      refute html_response(get(build_conn(), "/shell?addr=/keeps/#{id}"), 200) =~ "og:image:type"
    end

    test "serves raw PNG bytes for Accept: image/png and 404 when absent" do
      with_img = insert_keep()
      without_img = insert_keep(title: "blank", image: nil)

      conn =
        build_conn()
        |> put_req_header("accept", "image/png")
        |> get("/keeps/#{with_img}/image")

      assert conn.status == 200
      assert List.first(get_resp_header(conn, "content-type")) =~ "image/png"
      assert get_resp_header(conn, "cache-control") == ["public, max-age=31536000, immutable"]
      assert conn.resp_body == @valid_png

      assert get(build_conn(), "/keeps/#{without_img}/image").status == 404
    end
  end

  describe "GET /keeps/:ref content negotiation" do
    test "HTML accept redirects to the shell seated on the keep and forwards clan" do
      id = insert_keep()

      conn =
        build_conn()
        |> put_req_header("accept", "text/html")
        |> get("/keeps/#{id}")

      assert conn.status == 302
      assert get_resp_header(conn, "location") == [KeepAddress.shell_path(id)]
      assert get_resp_header(conn, "x-dojo-keep-read") == ["open"]
      assert get_resp_header(conn, "vary") == ["accept"]
      assert get_resp_header(conn, "cache-control") == ["no-cache"]

      room_conn =
        build_conn()
        |> put_req_header("accept", "text/html")
        |> get("/keeps/#{id}?clan=Studio")

      assert room_conn.status == 302
      assert get_resp_header(room_conn, "location") == [KeepAddress.shell_path(id, "Studio")]
    end

    test "HTML accept rejects unminted refs with 404" do
      conn =
        build_conn()
        |> put_req_header("accept", "text/html")
        |> get("/keeps/not-valid")

      assert conn.status == 404
    end

    test "JSON accept serves the keep row without redirecting" do
      id = insert_keep()

      conn =
        build_conn()
        |> put_req_header("accept", "application/json")
        |> get("/keeps/#{id}")

      assert conn.status == 200
      assert get_resp_header(conn, "x-dojo-keep-read") == ["legacy"]
      assert get_resp_header(conn, "vary") == ["accept"]
      assert get_resp_header(conn, "cache-control") == ["no-cache"]
      assert Jason.decode!(conn.resp_body)["id"] == id
    end
  end

  describe "shell renewal" do
    test "a client without the update interceptor reaches a terminal page, never another join" do
      conn = get(build_conn(), "/shell/update")
      assert get_resp_header(conn, "cache-control") == ["no-store"]
      html = html_response(conn, 200)
      assert html =~ ~s(href="/shell")
      refute html =~ "data-phx-main"
      refute html =~ "<script"
    end

    test "the same LiveView topic gets new signatures, not a second desk" do
      id = "phx-1234567812345678"
      conn = build_conn() |> put_req_header("x-dojo-lv-id", id) |> get("/shell")
      assert get_resp_header(conn, "cache-control") == ["private, no-store"]
      assert get_resp_header(conn, "vary") == ["x-dojo-lv-id"]
      html = html_response(conn, 200)
      refute html =~ "coreshell"
      refute html =~ "shell-first-splash"
      doc = Floki.parse_document!(html)
      assert [^id] = Floki.attribute(doc, "[data-phx-main]", "id")
      assert [csrf] = Floki.attribute(doc, "meta[name=csrf-token]", "content")
      assert csrf != ""
      assert [session] = Floki.attribute(doc, "[data-phx-main]", "data-phx-session")
      assert [static] = Floki.attribute(doc, "[data-phx-main]", "data-phx-static")

      assert {:ok, %{id: ^id}} =
               LiveSession.verify_session(DojoWeb.Endpoint, "lv:" <> id, session, static)
    end

    test "an arbitrary id cannot rename the LiveView root" do
      conn = build_conn() |> put_req_header("x-dojo-lv-id", "coreshell") |> get("/shell")
      doc = Floki.parse_document!(html_response(conn, 200))
      assert ["phx-" <> _] = Floki.attribute(doc, "[data-phx-main]", "id")
      assert [_] = Floki.find(doc, "#coreshell")
    end
  end

  describe "GET /shell?addr=/keeps/:id unfurl head" do
    test "emits keep canonical link, author, non-stuttering description, and versioned card meta" do
      id = insert_keep(room: "IgnoredRowClan")
      v = KeepCard.version()

      conn = get(build_conn(), "/shell?addr=/keeps/#{id}")
      body = html_response(conn, 200)

      assert body =~ ~s(rel="canonical" href="http://www.example.com/shell?addr=/keeps/#{id}")
      assert body =~ ~s(property="og:title" content="spiral")
      assert body =~ ~s(name="author" content="lowe")
      assert body =~ ~s(name="description" content="By lowe · 14 Nov 2023 · PaperLand")
      assert body =~ ~s(property="og:image:alt" content="spiral — by lowe")
      assert body =~ ~s(name="twitter:card" content="summary_large_image")
      assert body =~ ~s(property="article:published_time" content="2023-11-14T22:13:20.000Z")

      assert body =~
               ~s(property="og:image" content="http://www.example.com/keeps/#{id}/card.png?v=#{v}")

      assert [{"details", _, _}] =
               Floki.find(
                 Floki.parse_document!(body),
                 "#keep-entry-preview[data-addr='/keeps/#{id}']"
               )

      assert [{"img", attrs, []}] =
               Floki.find(Floki.parse_document!(body), "#keep-entry-preview img")

      assert {"src", "/keeps/#{id}/image"} in attrs
      assert {"fetchpriority", "high"} in attrs
      assert {"loading", "eager"} in attrs
      assert {"width", "1"} in attrs
      assert {"height", "1"} in attrs
      assert body =~ ~s(id="shell-first-splash")
    end

    test "preserves non-default URL room in canonical link and description" do
      id = insert_keep(room: "PaperLand")

      body = build_conn() |> get("/shell?addr=/keeps/#{id}&clan=Studio") |> html_response(200)

      assert body =~
               ~s(rel="canonical" href="http://www.example.com/shell?addr=/keeps/#{id}&amp;clan=Studio")

      assert body =~ ~s(name="description" content="By lowe · 14 Nov 2023 · Studio · PaperLand")
    end

    test "downgrades twitter:card to summary and omits og:image when keep has no picture" do
      id = insert_keep(image: nil)

      body = build_conn() |> get("/shell?addr=/keeps/#{id}") |> html_response(200)

      assert body =~ ~s(name="twitter:card" content="summary")
      refute body =~ ~s(property="og:image")
      refute body =~ ~s(name="twitter:image")
      assert body =~ ~s(id="keep-entry-preview")
      assert Floki.find(Floki.parse_document!(body), "#keep-entry-preview img") == []
    end

    test "does not eagerly request legacy picture bytes without PNG dimensions" do
      id = insert_keep(image: "not a PNG")
      body = build_conn() |> get("/shell?addr=/keeps/#{id}") |> html_response(200)

      assert body =~ ~s(id="keep-entry-preview")
      assert Floki.find(Floki.parse_document!(body), "#keep-entry-preview img") == []
    end

    test "regular shell page emits an absolute fallback og:image URL" do
      body = build_conn() |> get("/shell") |> html_response(200)

      assert body =~ ~s(property="og:image" content="#{KeepAddress.default_og_image()}")
      refute body =~ ~s(id="keep-entry-preview")

      assert [_] =
               Floki.find(
                 Floki.parse_document!(body),
                 "#shell-first-splash[data-phase=stillness][aria-hidden=true]"
               )

      assert [{"link", preload_attrs, []}] =
               Floki.find(Floki.parse_document!(body), "link[rel=modulepreload]")

      assert {"href", DojoWeb.ShellArrival.cm6_preload_href()} in preload_attrs
    end

    test "an unknown exact id opens at dawn without emitting a preview" do
      body = build_conn() |> get("/shell?addr=/keeps/#{@target}") |> html_response(200)
      refute body =~ ~s(id="keep-entry-preview")
      assert body =~ ~s(id="shell-first-splash")
    end
  end
end
