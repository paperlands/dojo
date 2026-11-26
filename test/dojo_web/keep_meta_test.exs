defmodule DojoWeb.KeepMetaTest do
  @moduledoc """
  The card the shell's own head carries (id:la-fork-pull): absolute URLs a
  crawler can resolve, rendered card vs raw-image fallback, bounded head size,
  and proxy-safe origins.
  """
  use ExUnit.Case, async: true

  alias DojoWeb.KeepAddress
  alias DojoWeb.KeepMeta

  @origin "https://dojo.test"
  @id String.duplicate("a", 64)

  defp card(overrides \\ %{}) do
    Map.merge(
      %{
        id: @id,
        root: String.duplicate("e", 64),
        title: "tree",
        author: "lowe",
        lineage: nil,
        drawn_at: "2023-11-14T22:13:20.000Z",
        day: "14 Nov 2023",
        picture: %{width: 441, height: 506}
      },
      overrides
    )
  end

  defp meta(facts), do: Map.new(facts, fn {_kind, key, content} -> {key, content} end)

  describe "canonical address" do
    test "the app's own address is the card's address for the default room" do
      m = KeepMeta.for(card(), @origin)

      assert m.title == "tree"
      assert m.canonical == "#{@origin}/shell?addr=/keeps/#{@id}"
      assert meta(m.meta)["og:url"] == m.canonical
    end

    test "non-default URL rooms include query-encoded clan on the canonical URL" do
      m = KeepMeta.for(card(), @origin, clan: "Studio")
      assert m.canonical == "#{@origin}/shell?addr=/keeps/#{@id}&clan=Studio"

      special = KeepMeta.for(card(), @origin, clan: "Math & Art")
      assert special.canonical == "#{@origin}/shell?addr=/keeps/#{@id}&clan=Math+%26+Art"

      default = KeepMeta.for(card(), @origin, clan: "PaperLand")
      assert default.canonical == "#{@origin}/shell?addr=/keeps/#{@id}"
    end
  end

  describe "image modes" do
    test "card_image: true advertises the 1200x630 versioned card.png for valid PNGs" do
      m = meta(KeepMeta.for(card(), @origin, card_image: true, card_version: "a1b2c3d4").meta)

      assert m["og:image"] == "#{@origin}/keeps/#{@id}/card.png?v=a1b2c3d4"
      assert m["og:image:type"] == "image/png"
      assert m["og:image:width"] == "1200"
      assert m["og:image:height"] == "630"
      assert m["og:image:alt"] == "tree — by lowe"
      assert m["twitter:card"] == "summary_large_image"
      assert m["twitter:image"] == m["og:image"]
      assert m["twitter:image:alt"] == "tree — by lowe"
    end

    test "non-PNG picture (:unknown) falls back to raw /image even when card_image: true" do
      m = meta(KeepMeta.for(card(%{picture: :unknown}), @origin, card_image: true).meta)

      assert m["og:image"] == "#{@origin}/keeps/#{@id}/image"
      refute Map.has_key?(m, "og:image:width")
      refute Map.has_key?(m, "og:image:height")
    end

    test "card_image: false falls back to the immutable raw /image with actual dimensions" do
      m = meta(KeepMeta.for(card(), @origin, card_image: false).meta)

      assert m["og:image"] == "#{@origin}/keeps/#{@id}/image"
      assert m["og:image:type"] == "image/png"
      assert m["og:image:width"] == "441"
      assert m["og:image:height"] == "506"
      assert m["og:image:alt"] == "tree — by lowe"
      assert m["twitter:card"] == "summary_large_image"
      assert m["twitter:image"] == m["og:image"]
    end

    test "a keep without a picture borrows none and downgrades twitter:card to summary" do
      m = meta(KeepMeta.for(card(%{picture: nil}), @origin, card_image: true).meta)

      refute Map.has_key?(m, "og:image")
      refute Map.has_key?(m, "twitter:image")
      refute Map.has_key?(m, "twitter:image:alt")
      assert m["twitter:card"] == "summary"
      assert m["og:title"] == "tree"
    end

    test "an untitled keep still unfurls, and unseen bytes claim no size in fallback mode" do
      m =
        meta(
          KeepMeta.for(card(%{title: nil, author: nil, picture: :unknown}), @origin,
            card_image: false
          ).meta
        )

      assert m["og:title"] == "untitled"
      assert m["og:image"] == "#{@origin}/keeps/#{@id}/image"
      assert m["og:image:alt"] == "untitled"
      refute Map.has_key?(m, "og:image:width")
      refute Map.has_key?(m, "author")
    end
  end

  describe "description, author, and crawler head bounds" do
    test "describes author, day, and site cleanly without stuttering PaperLand" do
      m = meta(KeepMeta.for(card(), @origin).meta)

      assert m["og:title"] == "tree"
      assert m["author"] == "lowe"
      assert m["description"] == "By lowe · 14 Nov 2023 · PaperLand"
      assert m["og:description"] == m["description"]
      assert m["twitter:description"] == m["description"]
      assert m["article:published_time"] == "2023-11-14T22:13:20.000Z"
    end

    test "includes non-default URL room without duplicating PaperLand" do
      m = meta(KeepMeta.for(card(), @origin, clan: "Studio").meta)
      assert m["description"] == "By lowe · 14 Nov 2023 · Studio · PaperLand"
    end

    test "clamps untrusted oversized title and author so crawler head stays bounded" do
      huge_title = String.duplicate("a", 200_000)
      huge_author = String.duplicate("b", 50_000)

      res = KeepMeta.for(card(%{title: huge_title, author: huge_author}), @origin)
      m = meta(res.meta)

      assert String.length(res.title) == 120
      assert String.ends_with?(res.title, "…")
      assert String.length(m["author"]) == 64
      assert String.ends_with?(m["author"], "…")
    end

    test "handles absent author and absent date gracefully" do
      no_author = meta(KeepMeta.for(card(%{author: nil}), @origin).meta)
      assert no_author["description"] == "14 Nov 2023 · PaperLand"
      refute Map.has_key?(no_author, "author")

      bare = meta(KeepMeta.for(card(%{author: nil, day: nil, drawn_at: nil}), @origin).meta)
      assert bare["description"] == "A keep in PaperLand"
      refute Map.has_key?(bare, "article:published_time")
    end
  end

  describe "KeepAddress.origin/2 and default_og_image/0" do
    test "formats direct host URIs and strips default ports" do
      endpoint = URI.parse("http://localhost:4002")

      assert KeepAddress.origin(%{host_uri: URI.parse("http://example.test:80/shell")}, endpoint) ==
               "http://example.test"

      assert KeepAddress.origin(%{host_uri: URI.parse("https://dojo.paperland.sg:443")}, endpoint) ==
               "https://dojo.paperland.sg"

      assert KeepAddress.origin(%{host_uri: URI.parse("http://192.168.1.5:4000/shell")}, endpoint) ==
               "http://192.168.1.5:4000"
    end

    test "uses the HTTPS endpoint URL when a reverse proxy forwards internal HTTP" do
      https_endpoint = URI.parse("https://dojo.paperland.sg:443")
      proxied_socket = %{host_uri: URI.parse("http://dojo.paperland.sg:8080/shell")}

      assert KeepAddress.origin(proxied_socket, https_endpoint) == "https://dojo.paperland.sg"
    end

    test "falls back to the endpoint URL when host_uri is unmounted or missing" do
      endpoint = URI.parse("https://dojo.paperland.sg:443")

      assert KeepAddress.origin(%{host_uri: :not_mounted_at_router}, endpoint) ==
               "https://dojo.paperland.sg"

      assert KeepAddress.origin(%{host_uri: nil}, endpoint) == "https://dojo.paperland.sg"
      assert KeepAddress.origin(nil, endpoint) == "https://dojo.paperland.sg"
    end

    test "default_og_image/0 is always an absolute URL" do
      url = KeepAddress.default_og_image()

      assert String.starts_with?(url, "http")
      assert String.ends_with?(url, "/images/mathland.jpg")
    end
  end
end
