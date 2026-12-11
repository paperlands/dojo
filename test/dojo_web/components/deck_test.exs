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

  test "a click and an Enter in a field write the same command", %{html: html} do
    clicks = html |> js_ops("phx-click") |> Enum.filter(&(length(&1) == 3))
    keys = html |> js_ops("phx-keydown")

    icons = html |> scan(~r/id="cmdicon-[^"]+"/) |> length()
    assert length(clicks) == icons, "every card has one wake and one icon to light"
    assert keys != [], "the fields lost their Enter"

    clicked = clicks |> Enum.map(&detail/1) |> MapSet.new()

    for ops <- keys do
      assert MapSet.member?(clicked, detail(ops)),
             "Enter in a field must write what a click on its card writes"
    end

    # One beat for one action: the fade's class and the timer must agree, or the
    # icon is torn out of its transition halfway.
    for ops <- clicks ++ keys do
      ["remove_class", %{"transition" => [[_, "duration-" <> n] | _], "time" => ms}] =
        List.last(ops)

      assert String.to_integer(n) == ms, "the fade's duration class disagrees with its timer"
    end
  end

  test "every argument the shell reads back has a field to read", %{html: html} do
    details =
      for ops <- js_ops(html, "phx-click") ++ js_ops(html, "phx-keydown"),
          ["dispatch", %{"detail" => detail}] <- [hd(ops)],
          do: detail

    assert details != [], "no dispatch payloads to check"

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

  defp detail(ops) do
    [["dispatch", %{"detail" => detail}], add, remove] = ops
    assert add |> hd() == "add_class" and remove |> hd() == "remove_class"
    detail
  end

  defp js_ops(html, attr) do
    ~r/#{attr}="([^"]*)"/
    |> Regex.scan(html, capture: :all_but_first)
    |> Enum.map(fn [js] -> js |> String.replace("&quot;", "\"") |> Jason.decode!() end)
  end

  defp scan(html, regex), do: Regex.scan(regex, html) |> List.flatten()
end
