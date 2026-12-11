defmodule DojoWeb.KeepCard.Svg do
  @moduledoc """
  Pure `1200×630` SVG printer for the PaperLand plate.

  Pairs a deep plum-velvet chamber (`#221038` → `#12081F` on `#06020A`) with a
  self-luminous echo of the creation's own strokes, a subtle upper Helios
  whisper, canonical `#FF9933` `PaperLand` Rising Sun Gate extracted at compile
  time from `priv/static/images/logo.svg`, and quiet lower-left authorship.
  """

  alias DojoWeb.KeepCard.{Layout, Palette, Text}

  @logo_path Path.expand("../../../priv/static/images/logo.svg", __DIR__)
  @external_resource @logo_path
  @logo_source File.read!(@logo_path)

  @logo_transform (case Regex.run(~r/transform="(matrix\([^"]+\))"/, @logo_source) do
                     [_, matrix] -> matrix
                     _ -> ""
                   end)

  @logo_paths Regex.scan(~r/<path\b[^>]*\bd="([^"]+)"/s, @logo_source)
              |> Enum.map(fn [_, d] -> d end)

  if @logo_paths == [] do
    raise CompileError, description: "KeepCard.Svg: no <path d=...> found in #{@logo_path}"
  end

  {logo_viewbox_w, logo_viewbox_h} =
    case Regex.run(~r/viewBox="[\d.\-]+\s+[\d.\-]+\s+([\d.]+)\s+([\d.]+)"/, @logo_source) do
      [_, w, h] -> {elem(Float.parse(w), 0), elem(Float.parse(h), 0)}
      _ -> raise CompileError, description: "KeepCard.Svg: missing viewBox in #{@logo_path}"
    end

  @logo_viewbox_w logo_viewbox_w
  @logo_viewbox_h logo_viewbox_h

  @spec logo_paths() :: [String.t()]
  def logo_paths, do: @logo_paths

  @spec logo_transform() :: String.t()
  def logo_transform, do: @logo_transform

  @spec logo_aspect_ratio() :: float()
  def logo_aspect_ratio, do: @logo_viewbox_h / @logo_viewbox_w

  @spec render(map(), binary() | nil) :: iodata()
  def render(card, png_bytes) when is_map(card) do
    layout = Layout.resolve(card, png_bytes)
    has_art? = layout.image != nil and is_binary(png_bytes) and byte_size(png_bytes) > 0

    [
      ~s(<svg xmlns="http://www.w3.org/2000/svg" width="#{layout.width}" height="#{layout.height}" viewBox="0 0 #{layout.width} #{layout.height}">),
      defs(layout.velvet, layout.whisper, if(has_art?, do: layout.image), png_bytes),
      ~s(<rect width="#{layout.width}" height="#{layout.height}" fill="#{Palette.ground()}"/>),
      ~s'<rect width="#{layout.width}" height="#{layout.height}" fill="url(#velvet-depth)"/>',
      ~s'<rect width="#{layout.width}" height="#{layout.height}" fill="url(#top-whisper)"/>',
      artwork_uses(has_art?),
      title_block(layout.title),
      author_line(layout.author),
      lineage_line(layout.lineage),
      brand_seal(layout.brand),
      ~s(</svg>)
    ]
  end

  defp defs(velvet, whisper, image, png_bytes) do
    figure_defs =
      case image do
        %{x: x, y: y, w: w, h: h} ->
          [
            ~s(<filter id="fig-aura" x="-20%" y="-20%" width="140%" height="140%">),
            ~s(<feGaussianBlur stdDeviation="11"/>),
            ~s(</filter>),
            ~s(<image id="fig" x="#{fmt(x)}" y="#{fmt(y)}" width="#{fmt(w)}" height="#{fmt(h)}" href="data:image/png;base64,),
            Base.encode64(png_bytes),
            ~s(" preserveAspectRatio="xMidYMid meet"/>)
          ]

        nil ->
          []
      end

    [
      ~s(<defs>),
      ~s'<radialGradient id="velvet-depth" gradientUnits="userSpaceOnUse" cx="0" cy="0" r="1" gradientTransform="translate(#{fmt(velvet.cx)} #{fmt(velvet.cy)}) scale(#{fmt(velvet.rx)} #{fmt(velvet.ry)})">',
      ~s(<stop offset="0%" stop-color="#{Palette.velvet_heart()}" stop-opacity="0.88"/>),
      ~s(<stop offset="52%" stop-color="#{Palette.velvet_mid()}" stop-opacity="0.55"/>),
      ~s(<stop offset="100%" stop-color="#{Palette.ground()}" stop-opacity="0"/>),
      ~s(</radialGradient>),
      ~s'<radialGradient id="top-whisper" gradientUnits="userSpaceOnUse" cx="0" cy="0" r="1" gradientTransform="translate(#{fmt(whisper.cx)} #{fmt(whisper.cy)}) scale(#{fmt(whisper.rx)} #{fmt(whisper.ry)})">',
      ~s(<stop offset="0%" stop-color="#{Palette.brand_seal()}" stop-opacity="0.16"/>),
      ~s(<stop offset="55%" stop-color="#{Palette.top_whisper()}" stop-opacity="0.045"/>),
      ~s(<stop offset="100%" stop-color="#{Palette.top_whisper()}" stop-opacity="0"/>),
      ~s(</radialGradient>),
      figure_defs,
      ~s(</defs>)
    ]
  end

  defp artwork_uses(false), do: []

  defp artwork_uses(true) do
    [
      ~s'<use href="#fig" opacity="0.34" filter="url(#fig-aura)"/>',
      ~s(<use href="#fig"/>)
    ]
  end

  defp title_block(nil), do: []

  defp title_block(%{x: x, first_y: fy, font_size: fs, line_height: lh, lines: lines}) do
    lines
    |> Enum.with_index()
    |> Enum.map(fn {line, idx} ->
      y = fy + idx * lh

      [
        ~s(<text x="#{fmt(x)}" y="#{fmt(y)}" font-family="#{Palette.font_title_stack()}" font-size="#{fs}" fill="#{Palette.ink()}">),
        Text.escape(line),
        ~s(</text>)
      ]
    end)
  end

  defp author_line(nil), do: []

  defp author_line(%{x: x, y: y, font_size: fs, value: {:named, name}}) do
    [
      ~s(<text x="#{fmt(x)}" y="#{fmt(y)}" font-family="#{Palette.font_mono_stack()}" font-size="#{fs}">),
      ~s(<tspan fill="#{Palette.ink_muted()}">by </tspan>),
      ~s(<tspan fill="#{Palette.author_gold()}">),
      Text.escape(name),
      ~s(</tspan></text>)
    ]
  end

  defp author_line(%{x: x, y: y, font_size: fs, value: {:root, short}}) do
    [
      ~s(<text x="#{fmt(x)}" y="#{fmt(y)}" font-family="#{Palette.font_mono_stack()}" font-size="#{fs}" fill="#{Palette.ink_muted()}">),
      Text.escape(short),
      ~s(</text>)
    ]
  end

  defp lineage_line(nil), do: []

  defp lineage_line(%{x: x, y: y, font_size: fs, value: {:peer, peer}}) do
    [
      ~s(<text x="#{fmt(x)}" y="#{fmt(y)}" font-family="#{Palette.font_mono_stack()}" font-size="#{fs}">),
      ~s(<tspan fill="#{Palette.ink_muted()}" opacity="0.82">forked from </tspan>),
      ~s(<tspan fill="#{Palette.peer_violet()}">),
      Text.escape(peer),
      ~s(</tspan></text>)
    ]
  end

  defp lineage_line(%{x: x, y: y, font_size: fs, value: {:unnamed, label}}) do
    [
      ~s(<text x="#{fmt(x)}" y="#{fmt(y)}" font-family="#{Palette.font_mono_stack()}" font-size="#{fs}" fill="#{Palette.peer_violet()}" opacity="0.85">),
      Text.escape(label),
      ~s(</text>)
    ]
  end

  defp brand_seal(%{
         emblem_x: ex,
         emblem_y: ey,
         emblem_w: ew,
         word_x: wx,
         word_y: wy,
         word_size: ws
       }) do
    scale = Float.round(ew / @logo_viewbox_w, 6)

    [
      ~s(<g>),
      ~s'<g transform="translate(#{fmt(ex)},#{fmt(ey)}) scale(#{scale})" fill="#{Palette.brand_seal()}" opacity="0.96">',
      ~s'<g transform="#{@logo_transform}">',
      Enum.map(@logo_paths, &[~s(<path d="), &1, ~s("/>)]),
      ~s(</g></g>),
      ~s(<text x="#{fmt(wx)}" y="#{fmt(wy)}" text-anchor="end" font-family="#{Palette.font_display()}" font-size="#{ws}" letter-spacing="0.4" fill="#{Palette.brand_seal()}" opacity="0.96">PaperLand</text>),
      ~s(</g>)
    ]
  end

  defp fmt(n) when is_integer(n), do: Integer.to_string(n)
  defp fmt(n) when is_float(n), do: :erlang.float_to_binary(n, [:compact, decimals: 2])
end
