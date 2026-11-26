defmodule DojoWeb.KeepCard.Text do
  @moduledoc """
  Pure typography helpers for KeepCard plates: XML escaping, calibrated width
  estimation for `PaperLang` and `FiraCode`, grapheme-safe wrapping, and
  adaptive 2-line title fitting.
  """

  @ellipsis "…"

  # Adaptive PaperLang tiers for the lower-left colophon (max 2 lines).
  @title_tiers [
    %{font_size: 44, line_height: 50},
    %{font_size: 40, line_height: 46},
    %{font_size: 36, line_height: 41}
  ]

  @narrow_chars MapSet.new(~w(i l I j t f r 1 . , : ; ' ` ! |))
  @wide_chars MapSet.new(~w(m w M W Q O G D H U @ % &))

  @spec escape(String.t() | nil) :: String.t()
  def escape(nil), do: ""

  def escape(text) when is_binary(text) do
    text
    |> String.replace("&", "&amp;")
    |> String.replace("<", "&lt;")
    |> String.replace(">", "&gt;")
    |> String.replace("\"", "&quot;")
    |> String.replace("'", "&#39;")
  end

  @default_max_clean 200

  @spec clean(String.t() | nil, pos_integer()) :: String.t() | nil
  def clean(text, max_chars \\ @default_max_clean)
  def clean(nil, _max_chars), do: nil

  def clean(text, max_chars) when is_binary(text) and max_chars > 0 do
    cleaned =
      text
      |> String.trim_leading()
      |> String.slice(0, max_chars)
      |> String.replace(~r/[\x00-\x1F\x7F]+/u, " ")
      |> String.replace(~r/\s+/u, " ")
      |> String.trim()

    if cleaned == "", do: nil, else: cleaned
  end

  @doc """
  Estimates rendered width in SVG pixels for `PaperLang` proportional glyphs.
  """
  @spec measure_display(String.t(), number()) :: float()
  def measure_display(text, font_size) when is_binary(text) and font_size > 0 do
    text
    |> String.graphemes()
    |> Enum.reduce(0.0, fn ch, acc -> acc + display_advance(ch) * font_size end)
  end

  @doc """
  Estimates rendered width in SVG pixels for `FiraCode Nerd Font Mono`.
  """
  @spec measure_mono(String.t(), number()) :: float()
  def measure_mono(text, font_size) when is_binary(text) and font_size > 0 do
    String.length(text) * font_size * 0.60
  end

  @doc """
  Selects the largest `PaperLang` tier that fits `title` into 1..2 lines within
  `max_width` pixels. Returns `lines: []` when `title` is absent.
  """
  @spec fit_title(String.t() | nil, number()) :: %{
          lines: [String.t()],
          font_size: pos_integer(),
          line_height: pos_integer(),
          width: float()
        }
  def fit_title(title, max_width \\ 440) do
    case clean(title) do
      nil ->
        %{lines: [], font_size: 40, line_height: 46, width: 0.0}

      cleaned ->
        pick_tier(cleaned, max_width, @title_tiers)
    end
  end

  @doc """
  Grapheme-safe word wrap bounded by `max_width` pixels and `max_lines`.
  Appends an ellipsis if content overflows.
  """
  @spec wrap_width(String.t(), number(), number(), pos_integer()) :: {[String.t()], boolean()}
  def wrap_width(text, font_size, max_width, max_lines)
      when is_binary(text) and font_size > 0 and max_width > 0 and max_lines > 0 do
    tokens =
      text
      |> String.split(" ", trim: true)
      |> Enum.flat_map(&split_overlong(&1, font_size, max_width))

    raw_lines = pack_tokens(tokens, font_size, max_width, [], nil)

    if length(raw_lines) <= max_lines do
      {raw_lines, false}
    else
      {kept, _dropped} = Enum.split(raw_lines, max_lines)
      {prefix, [last]} = Enum.split(kept, max_lines - 1)
      {prefix ++ [append_ellipsis(last, font_size, max_width)], true}
    end
  end

  @spec truncate(String.t(), pos_integer()) :: String.t()
  def truncate(text, max_chars) when is_binary(text) and max_chars > 0 do
    graphemes = String.graphemes(text)

    if length(graphemes) <= max_chars do
      text
    else
      keep = max(max_chars - 1, 0)
      Enum.join(Enum.take(graphemes, keep)) <> @ellipsis
    end
  end

  @spec short_root(String.t() | nil) :: String.t() | nil
  def short_root(root) do
    case clean(root) do
      nil ->
        nil

      cleaned ->
        graphemes = String.graphemes(cleaned)

        if length(graphemes) <= 8 do
          cleaned
        else
          Enum.join(Enum.take(graphemes, 8)) <> @ellipsis
        end
    end
  end

  defp display_advance(" "), do: 0.31
  defp display_advance(@ellipsis), do: 0.80

  defp display_advance(ch) do
    cond do
      MapSet.member?(@narrow_chars, ch) -> 0.33
      MapSet.member?(@wide_chars, ch) -> 0.76
      ch != String.downcase(ch) -> 0.64
      true -> 0.50
    end
  end

  defp pick_tier(text, max_width, [tier]) do
    {lines, _} = wrap_width(text, tier.font_size, max_width, 2)
    build_fit(lines, tier)
  end

  defp pick_tier(text, max_width, [tier | rest]) do
    case wrap_width(text, tier.font_size, max_width, 2) do
      {lines, false} -> build_fit(lines, tier)
      {_lines, true} -> pick_tier(text, max_width, rest)
    end
  end

  defp build_fit(lines, tier) do
    width =
      lines
      |> Enum.map(&measure_display(&1, tier.font_size))
      |> Enum.max(fn -> 0.0 end)

    %{lines: lines, font_size: tier.font_size, line_height: tier.line_height, width: width}
  end

  defp split_overlong(word, font_size, max_width) do
    if measure_display(word, font_size) <= max_width do
      [word]
    else
      word
      |> String.graphemes()
      |> chunk_by_width(font_size, max_width, [], "")
    end
  end

  defp chunk_by_width([], _fs, _mw, acc, ""), do: Enum.reverse(acc)
  defp chunk_by_width([], _fs, _mw, acc, cur), do: Enum.reverse([cur | acc])

  defp chunk_by_width([g | rest], fs, mw, acc, "") do
    chunk_by_width(rest, fs, mw, acc, g)
  end

  defp chunk_by_width([g | rest], fs, mw, acc, cur) do
    cand = cur <> g

    if measure_display(cand, fs) <= mw do
      chunk_by_width(rest, fs, mw, acc, cand)
    else
      chunk_by_width(rest, fs, mw, [cur | acc], g)
    end
  end

  defp pack_tokens([], _fs, _mw, acc, nil), do: Enum.reverse(acc)
  defp pack_tokens([], _fs, _mw, acc, current), do: Enum.reverse([current | acc])

  defp pack_tokens([token | rest], fs, mw, acc, nil) do
    pack_tokens(rest, fs, mw, acc, token)
  end

  defp pack_tokens([token | rest], fs, mw, acc, current) do
    candidate = current <> " " <> token

    if measure_display(candidate, fs) <= mw do
      pack_tokens(rest, fs, mw, acc, candidate)
    else
      pack_tokens(rest, fs, mw, [current | acc], token)
    end
  end

  defp append_ellipsis(line, font_size, max_width) do
    trimmed = String.trim_trailing(line, ".,;:!?-_ ")
    base = if trimmed == "", do: line, else: trimmed

    base
    |> String.graphemes()
    |> fit_with_ellipsis(font_size, max_width)
  end

  defp fit_with_ellipsis([], _fs, _mw), do: @ellipsis

  defp fit_with_ellipsis(graphemes, fs, mw) do
    candidate = Enum.join(graphemes) <> @ellipsis

    if measure_display(candidate, fs) <= mw do
      candidate
    else
      fit_with_ellipsis(Enum.drop(graphemes, -1), fs, mw)
    end
  end
end
