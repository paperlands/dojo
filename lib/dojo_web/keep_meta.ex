defmodule DojoWeb.KeepMeta do
  @moduledoc """
  The unfurl of a shared keep (id:la-fork-pull).

  There is no preview page: the shared address *is* the shell, so the card's
  words are meta on the app's own head. A crawler reads them and stops; a
  person lands in the Outershell, already on the keep.

  Pure: the domain hands over the fold, this only names URLs and bounds meta
  length to stay well inside crawler `<head>` windows.
  """
  use Phoenix.VerifiedRoutes,
    endpoint: DojoWeb.Endpoint,
    router: DojoWeb.Router,
    statics: DojoWeb.static_paths()

  alias DojoWeb.{KeepAddress, KeepCard}
  alias DojoWeb.KeepCard.Text

  @site "PaperLand"
  @max_title 120
  @max_author 64
  @max_room 64

  @type triple :: {:property | :name, String.t(), String.t()}

  @doc """
  Card → `%{title, canonical, meta}`. `meta` is `{kind, key, content}` triples,
  so the root layout stays a loop; `origin` is an absolute base with no path
  (`https://dojo.paperland.sg`), because a crawler resolves nothing relative.

  Room (`:clan`) is a URL/request fact, never a property of the keep row.
  """
  @spec for(map(), String.t(), keyword()) :: %{
          title: String.t(),
          canonical: String.t(),
          meta: [triple()]
        }
  def for(card, origin, opts \\ []) do
    title = bound(Map.get(card, :title), @max_title) || "untitled"
    author = bound(Map.get(card, :author), @max_author)
    room = bound(Keyword.get(opts, :clan), @max_room)
    description = description(author, Map.get(card, :day), room)
    canonical = origin <> KeepAddress.shell_path(card.id, room)
    card_image? = Keyword.get_lazy(opts, :card_image, &KeepCard.available?/0)
    alt = image_alt(title, author)
    image = resolve_image(card, origin, card_image?, opts)

    %{
      title: title,
      canonical: canonical,
      meta:
        [{:name, "description", description}] ++
          author_meta(author) ++
          [{:property, "og:site_name", @site}, {:property, "og:type", "article"}] ++
          headline(title, description, canonical) ++
          picture(image, alt) ++
          twitter(title, description, image, alt) ++
          published(card)
    }
  end

  defp bound(raw, max) when is_binary(raw) do
    case Text.clean(raw, max + 1) do
      nil -> nil
      cleaned -> Text.truncate(cleaned, max)
    end
  end

  defp bound(_, _), do: nil

  defp description(author, day, room) do
    parts =
      [
        author_part(author),
        day_part(day),
        room_part(room)
      ]
      |> Enum.reject(&is_nil/1)

    case parts do
      [] -> "A keep in #{@site}"
      _ -> Enum.join(parts ++ [@site], " · ")
    end
  end

  defp author_part(author) when is_binary(author) and author != "", do: "By #{author}"
  defp author_part(_), do: nil

  defp day_part(day) when is_binary(day) and day != "", do: day
  defp day_part(_), do: nil

  defp room_part(room) when is_binary(room) and room != "" and room != @site, do: room
  defp room_part(_), do: nil

  defp author_meta(author) when is_binary(author) and author != "",
    do: [{:name, "author", author}]

  defp author_meta(_), do: []

  defp image_alt(title, author) when is_binary(author) and author != "",
    do: "#{title} — by #{author}"

  defp image_alt(title, _author), do: title

  defp resolve_image(%{picture: nil}, _origin, _card_image?, _opts), do: nil

  # Only advertise the rasterized 1200×630 plate when the stored blob is a valid PNG.
  defp resolve_image(%{id: id, picture: %{width: _, height: _}}, origin, true, opts) do
    version = Keyword.get_lazy(opts, :card_version, &KeepCard.version/0)
    {width, height} = KeepCard.dimensions()

    %{
      url: origin <> ~p"/keeps/#{id}/card.png" <> "?v=#{version}",
      width: width,
      height: height
    }
  end

  defp resolve_image(%{id: id, picture: pic}, origin, _card_image?, _opts) do
    base = %{url: origin <> ~p"/keeps/#{id}/image"}

    case pic do
      %{width: w, height: h} when is_integer(w) and is_integer(h) ->
        Map.merge(base, %{width: w, height: h})

      _ ->
        base
    end
  end

  defp resolve_image(_card, _origin, _card_image?, _opts), do: nil

  defp headline(title, description, canonical) do
    [
      {:property, "og:title", title},
      {:property, "og:description", description},
      {:property, "og:url", canonical}
    ]
  end

  defp picture(nil, _alt), do: []

  defp picture(%{url: url} = img, alt) do
    [
      {:property, "og:image", url},
      {:property, "og:image:type", "image/png"},
      {:property, "og:image:alt", alt}
    ] ++ size(img)
  end

  defp size(%{width: width, height: height}) when is_integer(width) and is_integer(height) do
    [
      {:property, "og:image:width", Integer.to_string(width)},
      {:property, "og:image:height", Integer.to_string(height)}
    ]
  end

  defp size(_unknown), do: []

  # A card without a picture advertises none: absence is a state, not a
  # fallback image (id:kc-e-missing-image).
  defp twitter(title, description, nil, _alt) do
    [
      {:name, "twitter:card", "summary"},
      {:name, "twitter:title", title},
      {:name, "twitter:description", description}
    ]
  end

  defp twitter(title, description, %{url: url}, alt) do
    [
      {:name, "twitter:card", "summary_large_image"},
      {:name, "twitter:title", title},
      {:name, "twitter:description", description},
      {:name, "twitter:image", url},
      {:name, "twitter:image:alt", alt}
    ]
  end

  defp published(%{drawn_at: at}) when is_binary(at),
    do: [{:property, "article:published_time", at}]

  defp published(_card), do: []
end
