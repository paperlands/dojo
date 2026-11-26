defmodule DojoWeb.KeepCard do
  @moduledoc """
  Dynamic `1200×630` OG preview plate composer and `resvg` rasterizer for Dojo
  keeps. Strictly gated out of `:local` builds where `:resvg` is omitted.
  """

  alias DojoWeb.KeepCard.{Palette, Server, Svg}

  @resvg_loaded Code.ensure_loaded?(Resvg)

  @font_files [
    "priv/static/fonts/paperLang.ttf",
    "priv/static/fonts/FiraCodeMonoRetina.ttf"
  ]

  @plate_inputs [
    Path.expand("keep_card/palette.ex", __DIR__),
    Path.expand("keep_card/text.ex", __DIR__),
    Path.expand("keep_card/layout.ex", __DIR__),
    Path.expand("keep_card/svg.ex", __DIR__),
    Path.expand("../../priv/static/images/logo.svg", __DIR__),
    Path.expand("../../priv/static/fonts/paperLang.ttf", __DIR__),
    Path.expand("../../priv/static/fonts/FiraCodeMonoRetina.ttf", __DIR__)
  ]

  for path <- @plate_inputs do
    @external_resource path
  end

  # Deterministic 8-hex fingerprint of all plate code + brand/font assets.
  @version @plate_inputs
           |> Enum.reduce(:crypto.hash_init(:sha256), fn path, acc ->
             :crypto.hash_update(acc, File.read!(path))
           end)
           |> :crypto.hash_final()
           |> Base.encode16(case: :lower)
           |> binary_part(0, 8)

  @spec version() :: String.t()
  def version, do: @version

  @spec dimensions() :: {1200, 630}
  def dimensions, do: {Palette.width(), Palette.height()}

  @spec available?() :: boolean()
  def available? do
    @resvg_loaded and Application.get_env(:dojo, :keep_card_enabled, true)
  end

  @doc """
  Pure SVG composition for `card` and raw `png_bytes`. Works even when `resvg`
  is unavailable (e.g., `:local` builds and pure unit tests).
  """
  @spec render_svg(map(), binary() | nil) :: iodata()
  def render_svg(card, png_bytes) do
    Svg.render(card, png_bytes)
  end

  @doc """
  Direct rasterization for tests and offline tooling. Reuses the warm `fontdb`
  from `DojoWeb.KeepCard.Server` when running, else initializes lazily.
  """
  @spec render_png(map(), binary()) :: {:ok, binary()} | {:error, term()}
  def render_png(card, png_bytes) do
    if available?() do
      fontdb =
        case Server.fontdb() do
          {:ok, ref} -> ref
          :unavailable -> nil
        end

      render_png_with_fontdb(card, png_bytes, fontdb)
    else
      {:error, :unavailable}
    end
  end

  @doc """
  Returns a cached or bounded single-flight rasterized PNG through
  `DojoWeb.KeepCard.Server`. Never bypasses the server into unbounded
  per-request rasterization.
  """
  @spec fetch(map(), binary()) :: {:ok, binary()} | {:error, term()}
  def fetch(card, png_bytes) do
    if available?() do
      Server.fetch(Server, card, png_bytes)
    else
      {:error, :unavailable}
    end
  end

  @doc false
  @spec render_png_with_fontdb(map(), binary(), reference() | nil) ::
          {:ok, binary()} | {:error, term()}
  def render_png_with_fontdb(card, png_bytes, fontdb) do
    if available?() do
      with {:ok, db} <- ensure_fontdb(fontdb) do
        svg = card |> render_svg(png_bytes) |> IO.iodata_to_binary()
        # resvg requires a resources_dir string; "" exposes zero filesystem paths.
        opts = [fontdb: db, resources_dir: ""]
        call_resvg(:svg_string_to_png_binary, [svg, opts])
      end
    else
      {:error, :unavailable}
    end
  end

  @doc false
  @spec init_fontdb() :: {:ok, reference()} | {:error, term()}
  def init_fontdb do
    if available?() do
      opts = [
        font_files: font_paths(),
        skip_system_fonts: true,
        font_family: Palette.font_display(),
        serif_family: Palette.font_display(),
        monospace_family: Palette.font_mono()
      ]

      call_resvg(:init_fontdb, [opts])
    else
      {:error, :unavailable}
    end
  end

  # Runtime dispatch keeps Resvg out of :local compile graphs (zero warnings).
  defp call_resvg(fun, args), do: apply(Resvg, fun, args)

  defp ensure_fontdb(ref) when is_reference(ref), do: {:ok, ref}
  defp ensure_fontdb(_nil), do: init_fontdb()

  defp font_paths, do: Enum.map(@font_files, &resolve_path/1)

  defp resolve_path(rel_path) do
    app_path = Application.app_dir(:dojo, rel_path)
    if File.exists?(app_path), do: app_path, else: rel_path
  end
end
