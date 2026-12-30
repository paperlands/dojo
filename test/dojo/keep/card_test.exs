defmodule Dojo.Keep.CardTest do
  @moduledoc """
  A keep's unfurl is a fold of its row (id:la-fork-pull): the words, honest
  fork lineage (id:keep-kernel), and strict 13-byte IHDR picture size from
  24 bytes — never the blob — plus single-query `card_image/1`.
  """
  use Dojo.DataCase

  alias Dojo.Keep

  @root String.duplicate("e", 64)
  @peer_root String.duplicate("c", 64)
  @target String.duplicate("f", 64)
  @prev String.duplicate("b", 64)

  # Signature + 13-byte IHDR: 24 bytes carry 441×506 and nothing else is read.
  @png <<0x89, "PNG\r\n", 0x1A, "\n", 13::32, "IHDR", 441::32, 506::32, 8, 6, 0, 0, 0>>

  defp message(overrides \\ %{}) do
    Map.merge(
      %{
        "title" => "tree",
        "v" => 1,
        "kind" => "snap",
        "root" => @root,
        # 2023-11-14T22:13:20Z — the author's clock, one known day.
        "ts" => %{"t" => 1_700_000_000_000, "n" => 0},
        "target" => @target
      },
      overrides
    )
    |> Jason.encode!()
  end

  defp keep(message, image, room \\ "PaperLand") do
    {:ok, cols} = Keep.project(message, Keep.hash(message))
    Repo.insert_all("keeps", [Keep.row(cols, room, 1_700_000_100_000, "node", image)])
    Keep.hash(message)
  end

  describe "minted?/1" do
    test "accepts only exact 64-char lowercase hex strings" do
      assert Keep.minted?(@root)
      refute Keep.minted?(String.upcase(@root))
      refute Keep.minted?(String.slice(@root, 0, 63))
      refute Keep.minted?(@root <> "0")
      refute Keep.minted?(@root <> "\n")
      refute Keep.minted?("nope")
      refute Keep.minted?(nil)
      refute Keep.minted?(123)
    end
  end

  describe "png_dimensions/1" do
    test "parses valid 13-byte IHDR headers and rejects malformed or zero dimensions" do
      assert {:ok, {441, 506}} = Keep.png_dimensions(@png)

      bad_len = <<0x89, "PNG\r\n", 0x1A, "\n", 12::32, "IHDR", 10::32, 10::32>>
      zero_w = <<0x89, "PNG\r\n", 0x1A, "\n", 13::32, "IHDR", 0::32, 10::32>>
      zero_h = <<0x89, "PNG\r\n", 0x1A, "\n", 13::32, "IHDR", 10::32, 0::32>>

      assert :error = Keep.png_dimensions(bad_len)
      assert :error = Keep.png_dimensions(zero_w)
      assert :error = Keep.png_dimensions(zero_h)
      assert :error = Keep.png_dimensions("not a png")
      assert :error = Keep.png_dimensions(nil)
    end
  end

  describe "card/1" do
    test "names the keep, author, root, day, and picture size without reading keeps.clan" do
      id = keep(message(%{"signature_of" => %{@root => "lowe"}}), @png, "Studio")

      assert {:ok, card} = Keep.card(id)

      assert card.id == id
      refute Map.has_key?(card, :room)
      assert card.root == @root
      assert card.title == "tree"
      assert card.author == "lowe"
      assert card.lineage == nil
      assert card.day == "14 Nov 2023"
      assert card.drawn_at == "2023-11-14T22:13:20.000Z"
      assert card.picture == %{width: 441, height: 506}
    end

    test "folds lineage honestly across continuations, live-peer forks, and unnamed fork births" do
      # Own continuation (target + prev, self-only signature_of) is NOT a fork.
      self_cont_id =
        keep(
          message(%{
            "title" => "step 2",
            "prev" => @prev,
            "target" => @target,
            "signature_of" => %{@root => "lowe"}
          }),
          @png
        )

      assert {:ok, self_card} = Keep.card(self_cont_id)
      assert self_card.lineage == nil

      # Live-peer fork (target: nil, prev: nil, peer in signature_of) IS {:fork, peer}.
      live_fork_id =
        keep(
          message(%{
            "title" => "live fork",
            "target" => nil,
            "signature_of" => %{@root => "lowe", @peer_root => "kai"}
          }),
          @png
        )

      assert {:ok, live_fork} = Keep.card(live_fork_id)
      assert live_fork.author == "lowe"
      assert live_fork.lineage == {:fork, "kai"}

      # 2nd+ save on a forked buffer (target + prev + peer in signature_of) retains peer lineage.
      fork_cont_id =
        keep(
          message(%{
            "title" => "fork step 2",
            "prev" => @prev,
            "target" => @target,
            "signature_of" => %{@root => "lowe", @peer_root => "kai"}
          }),
          @png
        )

      assert {:ok, fork_cont} = Keep.card(fork_cont_id)
      assert fork_cont.lineage == {:fork, "kai"}

      # Targetless fork birth without peer letters (forked an unsigned keep) IS :fork.
      unnamed_fork_id =
        keep(
          message(%{
            "title" => "fork birth",
            "target" => nil,
            "prev" => @prev,
            "signature_of" => %{@root => "lowe"}
          }),
          @png
        )

      assert {:ok, unnamed_fork} = Keep.card(unnamed_fork_id)
      assert unnamed_fork.lineage == :fork
    end

    test "bytes that are not a PNG are a picture of unknown size, not a refusal" do
      id = keep(message(), "PNGBYTES-but-not-really")

      assert {:ok, card} = Keep.card(id)
      assert card.picture == :unknown
    end

    test "no picture kept is a named state" do
      id = keep(message(), nil)

      assert {:ok, card} = Keep.card(id)
      assert card.picture == nil
    end

    test "a keep that named itself nothing still folds" do
      body =
        Jason.encode!(%{
          "v" => 1,
          "kind" => "snap",
          "root" => @root,
          "ts" => %{"t" => 1_700_000_000_000, "n" => 0}
        })

      id = keep(body, @png)

      assert {:ok, card} = Keep.card(id)
      assert card.title == nil
      assert card.author == nil
      assert card.lineage == nil
      assert card.root == @root
      assert card.day == "14 Nov 2023"
      assert card.picture == %{width: 441, height: 506}
    end

    test "only a minted name answers" do
      assert Keep.card("nope") == :none
      assert Keep.card(String.duplicate("a", 64)) == :none
      assert Keep.card(nil) == :none
    end
  end

  describe "card_image/1" do
    test "returns the exact card fold and raw picture bytes in a single query" do
      id =
        keep(
          message(%{
            "target" => nil,
            "prev" => @prev,
            "signature_of" => %{@root => "lowe", @peer_root => "kai"}
          }),
          @png,
          "Studio"
        )

      assert {:ok, expected_card} = Keep.card(id)
      assert {:ok, card, bytes} = Keep.card_image(id)

      assert card == expected_card
      assert bytes == @png
    end

    test "returns :none when no picture blob is stored" do
      id = keep(message(), nil)

      assert Keep.card_image(id) == :none
    end

    test "handles short non-PNG blobs without crashing" do
      id = keep(message(), "tiny")

      assert {:ok, card, "tiny"} = Keep.card_image(id)
      assert card.picture == :unknown
    end

    test "returns :none for unminted or absent ids" do
      assert Keep.card_image("nope") == :none
      assert Keep.card_image(String.duplicate("a", 64)) == :none
      assert Keep.card_image(nil) == :none
    end
  end
end
