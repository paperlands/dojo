defmodule DojoWeb.Components.DeckTest do
  @moduledoc """
  The well is ink and a hairline (design/deck, variant A). Width belongs to the
  browser (`field-sizing: content`), the tap target bleeds out of flow, and the
  rule underneath is the glyphs' own measure. A width computed here would be a
  second authority, and a second authority was the jump.

  Three failures this file exists for, none of which a browser can see: a width
  measured in code, a field's Enter writing something other than its card's
  click, and an argument the shell reads back under a name no field answers to.
  Everything a render shows — the mark, the glyph-wide rule, 26px, a finger's
  24px, the wake's fade, wrapped rows apart — is measured in
  `node scripts/verify/deck_well.mjs`.
  """
  use ExUnit.Case, async: true

  import Phoenix.LiveViewTest

  @field ~r/<(?:input|select)[^>]*id="cmdparam-[^"]+"[^>]*>/

  setup do
    %{html: render_component(DojoWeb.DeckLive, %{id: "command-deck", locale: "en"})}
  end

  test "no parameter carries a measured width", %{html: html} do
    for field <- scan(html, @field) do
      refute field =~ ~r/style="[^"]*width/, "an inline width is the second authority"
      refute field =~ ~r/\b(?:min-|max-)?w-/, "a width utility is the second authority"
    end
  end

  test "each card owns one command for its icon and all its fields", %{html: html} do
    doc = Floki.parse_document!(html)
    cards = Floki.find(doc, ".deck-card[data-write]")
    assert length(cards) == length(Floki.find(doc, ".deck-card"))
    assert length(cards) > 0

    for card <- cards do
      [encoded] = Floki.attribute(card, "data-write")
      detail = Jason.decode!(encoded)
      cmd = detail["command"] || detail["control"]
      assert Floki.attribute(Floki.find(card, ".deck-icon"), "id") == ["cmdicon-#{cmd}"]

      for id <- Floki.attribute(card, "input, select", "id") do
        assert String.starts_with?(id, "cmdparam-#{cmd}-")
      end
    end
  end

  test "the Firefly card inserts a traced point without forcing a receiver", %{html: html} do
    doc = Floki.parse_document!(html)
    assert [_] = Floki.find(doc, "#cmdicon-trace svg[aria-hidden='true']")
    assert Floki.attribute(doc, "#cmdparam-trace-point", "value") == ["A"]

    assert %{"args" => ["point"]} =
             doc
             |> Floki.attribute(".deck-card", "data-write")
             |> Enum.map(&Jason.decode!/1)
             |> Enum.find(&(&1["command"] == "trace"))
  end

  test "every argument the shell reads back has a field to read", %{html: html} do
    details =
      html
      |> Floki.parse_document!()
      |> Floki.attribute(".deck-card", "data-write")
      |> Enum.map(&Jason.decode!/1)

    assert details != []

    for %{"args" => args} = detail <- details,
        cmd = detail["command"] || detail["control"],
        arg <- args do
      assert html =~ ~r/id="cmdparam-#{cmd}-#{Regex.escape(arg)}"/,
             "#{cmd} reads #{arg} back, and no field answers to that name"
    end
  end

  test "deck cards match priv/lang/forms.json and the manual command/control switcher is present",
       %{html: html} do
    forms =
      Path.expand("../../../priv/lang/forms.json", __DIR__)
      |> File.read!()
      |> Jason.decode!()
      |> Map.fetch!("forms")
      |> Enum.filter(& &1["deck"])

    expected_ids = Enum.map(forms, & &1["id"])

    rendered_ids =
      Regex.scan(~r/id="cmdicon-([^"]+)"/, html, capture: :all_but_first) |> List.flatten()

    assert rendered_ids == expected_ids
    assert html =~ ~s(data-deck-mode="command")
    assert html =~ ~s(data-deck-group="command")
    assert html =~ ~s(data-deck-group="control")
    assert html =~ "control-keyselector"
    assert html =~ "command-keyselector"
  end

  defp scan(html, regex), do: Regex.scan(regex, html) |> List.flatten()
end
