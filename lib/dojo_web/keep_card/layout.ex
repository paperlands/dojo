defmodule DojoWeb.KeepCard.Layout do
  @moduledoc """
  Continuous, aspect-aware geometry solver for the PaperLand plate.

  The colophon stays anchored at lower-left (`x = 64`) and the `#FF9933`
  `PaperLand` rising sun-gate stays anchored at lower-right (`x = 1136`); the
  mathematical figure negotiates generous open sky from its own PNG IHDR aspect
  ratio without entering the invisible colophon exclusion zone.
  """

  alias Dojo.Keep
  alias DojoWeb.KeepCard.{Palette, Svg, Text}

  @margin_x 64.0
  @right_edge 1136.0
  @colophon_max_w 440.0
  @figure_x_min 40.0
  @figure_x_max 1160.0
  @figure_top 22.0
  @clearance 30.0

  @author_size 25
  @lineage_size 22
  @brand_emblem_w 48.0
  @brand_word_size 28
  @brand_gap 14.0

  @doc """
  Resolves exact SVG coordinates for every element on the `1200×630` plate.
  """
  @spec resolve(map(), binary() | nil) :: map()
  def resolve(card, png_bytes) when is_map(card) do
    title = Text.fit_title(Map.get(card, :title), @colophon_max_w)
    author = resolve_author(card)
    lineage = resolve_lineage(card)

    {title_layout, author_layout, lineage_layout, excl} =
      place_colophon(title, author, lineage)

    {image_layout, velvet_layout} =
      place_figure_and_velvet(card, png_bytes, excl)

    %{
      width: Palette.width(),
      height: Palette.height(),
      image: image_layout,
      velvet: velvet_layout,
      whisper: %{cx: velvet_layout.cx, cy: -20.0, rx: 480.0, ry: 240.0},
      title: title_layout,
      author: author_layout,
      lineage: lineage_layout,
      brand: place_brand()
    }
  end

  defp resolve_author(card) do
    case Text.clean(Map.get(card, :author)) do
      nil ->
        case Text.short_root(Map.get(card, :root)) do
          nil -> nil
          short -> {:root, short}
        end

      name ->
        {:named, Text.truncate(name, 24)}
    end
  end

  defp resolve_lineage(%{lineage: {:fork, peer}}) do
    case Text.clean(peer) do
      nil -> {:unnamed, "forked study"}
      clean -> {:peer, Text.truncate(clean, 22)}
    end
  end

  defp resolve_lineage(%{lineage: :fork}), do: {:unnamed, "forked study"}
  defp resolve_lineage(_card), do: nil

  defp place_colophon(title, author, lineage) do
    {title_last_y, author_y, lineage_y} = colophon_baselines(author != nil, lineage != nil)

    title_layout = build_title_layout(title, title_last_y)
    author_layout = build_meta_line(author, author_y, @author_size)
    lineage_layout = build_meta_line(lineage, lineage_y, @lineage_size)

    excl_top = colophon_top(title_layout, author_layout, lineage_layout)
    excl_width = colophon_width(title, author, lineage)

    {
      title_layout,
      author_layout,
      lineage_layout,
      %{right: @margin_x + excl_width, top: excl_top}
    }
  end

  defp colophon_baselines(true, true), do: {502.0, 538.0, 567.0}
  defp colophon_baselines(false, true), do: {526.0, nil, 562.0}
  defp colophon_baselines(true, false), do: {518.0, 554.0, nil}
  defp colophon_baselines(false, false), do: {552.0, nil, nil}

  defp build_title_layout(%{lines: []}, _last_y), do: nil

  defp build_title_layout(title, last_y) do
    first_y = last_y - (length(title.lines) - 1) * title.line_height

    %{
      x: @margin_x,
      first_y: first_y,
      font_size: title.font_size,
      line_height: title.line_height,
      lines: title.lines
    }
  end

  defp build_meta_line(nil, _y, _size), do: nil
  defp build_meta_line(_val, nil, _size), do: nil
  defp build_meta_line(val, y, size), do: %{x: @margin_x, y: y, font_size: size, value: val}

  defp colophon_top(%{first_y: fy, font_size: fs}, _a, _l), do: fy - fs * 0.85
  defp colophon_top(nil, %{y: ay, font_size: fs}, _l), do: ay - fs * 0.85
  defp colophon_top(nil, nil, %{y: ly, font_size: fs}), do: ly - fs * 0.85
  defp colophon_top(nil, nil, nil), do: 552.0

  defp colophon_width(title, author, lineage) do
    author_w =
      case author do
        {:named, name} -> Text.measure_mono("by " <> name, @author_size)
        {:root, short} -> Text.measure_mono(short, @author_size)
        nil -> 0.0
      end

    lineage_w =
      case lineage do
        {:peer, peer} -> Text.measure_mono("forked from " <> peer, @lineage_size)
        {:unnamed, label} -> Text.measure_mono(label, @lineage_size)
        nil -> 0.0
      end

    [title.width, author_w, lineage_w]
    |> Enum.max()
    |> min(@colophon_max_w)
  end

  defp place_figure_and_velvet(card, png_bytes, excl) do
    if is_binary(png_bytes) and byte_size(png_bytes) > 0 do
      {pw, ph} = figure_dimensions(card, png_bytes)
      r = pw / ph
      u = clamp((r - 0.85) / (1.85 - 0.85), 0.0, 1.0)
      t = u * u * (3.0 - 2.0 * u)

      # Golden-ratio poise (~765px) for compact/tall works, centering to 600px for wide waves
      cx = lerp(765.0, 600.0, t)
      wide_bottom = excl.top - @clearance
      bottom = lerp(552.0, wide_bottom, t)
      cy = (@figure_top + bottom) / 2.0

      h_avail = max(0.0, bottom - @figure_top)
      w_avail = max(0.0, 2.0 * min(cx - @figure_x_min, @figure_x_max - cx))
      h_side = max(0.0, 2.0 * (cx - excl.right - @clearance) / r)
      h_above = max(0.0, 2.0 * (excl.top - @clearance - cy))

      hf = min(h_avail, min(w_avail / r, max(h_side, h_above)))
      wf = hf * r

      image = %{
        x: cx - wf / 2.0,
        y: cy - hf / 2.0,
        w: wf,
        h: hf,
        cx: cx,
        cy: cy,
        aspect: r
      }

      # Deep plum-velvet chamber centered behind the figure for jewel contrast across all hues
      velvet = %{
        cx: cx,
        cy: image.y + image.h * 0.48,
        rx: max(wf * 0.82, 460.0),
        ry: max(hf * 0.92, 400.0)
      }

      {image, velvet}
    else
      # Intentionally empty velvet chamber: no counterfeit mathematical geometry
      {nil, %{cx: 600.0, cy: 270.0, rx: 560.0, ry: 410.0}}
    end
  end

  defp figure_dimensions(card, png_bytes) do
    case Keep.png_dimensions(png_bytes) do
      {:ok, dims} ->
        dims

      :error ->
        case Map.get(card, :picture) do
          %{width: w, height: h} when is_number(w) and is_number(h) and w > 0 and h > 0 ->
            {w, h}

          _ ->
            {1, 1}
        end
    end
  end

  defp place_brand do
    emblem_h = @brand_emblem_w * Svg.logo_aspect_ratio()
    word_w = Text.measure_display("PaperLand", @brand_word_size) + 9 * 0.4
    emblem_y = 548.0
    emblem_x = @right_edge - word_w - @brand_gap - @brand_emblem_w
    word_y = emblem_y + emblem_h * 0.78

    %{
      emblem_x: emblem_x,
      emblem_y: emblem_y,
      emblem_w: @brand_emblem_w,
      word_x: @right_edge,
      word_y: word_y,
      word_size: @brand_word_size
    }
  end

  defp clamp(v, lo, hi), do: max(lo, min(hi, v))
  defp lerp(a, b, t), do: a + (b - a) * t
end
