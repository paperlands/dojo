defmodule DojoWeb.KeepCard.Palette do
  @moduledoc """
  Shared color, geometry, and typography tokens for KeepCard plates.

  Pairs a deep plum-velvet chamber (`#06020A` / `#221038` / `#12081F`, whose
  chromatic contrast makes default `darkorange`, `beColour random`, and silver
  figures sing) with a distant upper Helios whisper, canonical `#FF9933`
  Rising Sun Gate orange, solar author gold (`#F5C77A`), and selenic peer
  violet (`#C084FC`).
  """

  @width 1200
  @height 630

  @font_display "PaperLang"
  @font_mono "FiraCode Nerd Font Mono"

  # Deep obsidian floor and plum-velvet chamber
  @ground "#06020A"
  @velvet_heart "#221038"
  @velvet_mid "#12081F"

  # Canonical Rising Sun Gate orange (logo.svg) and subtle upper Helios whisper
  @brand_seal "#FF9933"
  @top_whisper "#F49A37"

  # Authorship pigments: solar author, selenic forked lineage
  @author_gold "#F5C77A"
  @peer_violet "#C084FC"

  # Warm bone & parchment typography
  @ink "#F3ECD8"
  @ink_muted "#B5A79A"

  def width, do: @width
  def height, do: @height

  def font_display, do: @font_display
  def font_mono, do: @font_mono
  def font_title_stack, do: "#{@font_display}, #{@font_mono}"
  def font_mono_stack, do: "#{@font_mono}, monospace"

  def ground, do: @ground
  def velvet_heart, do: @velvet_heart
  def velvet_mid, do: @velvet_mid

  def brand_seal, do: @brand_seal
  def top_whisper, do: @top_whisper

  def author_gold, do: @author_gold
  def peer_violet, do: @peer_violet

  def ink, do: @ink
  def ink_muted, do: @ink_muted
end
