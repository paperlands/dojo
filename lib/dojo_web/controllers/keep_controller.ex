defmodule DojoWeb.KeepController do
  use DojoWeb, :controller

  alias DojoWeb.{KeepAddress, KeepCard}

  @immutable "public, max-age=31536000, immutable"
  @unversioned_png "public, max-age=300"
  @fallback_png "no-cache"

  def pull(conn, %{"ref" => ref} = params) do
    if open?(conn, params), do: open(conn, ref, params), else: row(conn, ref, params)
  end

  defp open?(conn, params) do
    is_nil(params["read"]) and negotiated_html?(conn)
  end

  defp negotiated_html?(conn) do
    case conn.private[:phoenix_format] do
      nil -> Enum.any?(get_req_header(conn, "accept"), &(&1 =~ "html"))
      "html" -> true
      _ -> false
    end
  end

  defp row(conn, ref, params) do
    {mode, reply} =
      case params["read"] do
        nil -> {"legacy", Dojo.Keep.pull(ref)}
        "keep" -> {"keep", Dojo.Keep.get(ref)}
        "work" -> {"work", Dojo.Keep.head(ref)}
        _ -> {nil, :unknown}
      end

    case mode do
      nil ->
        send_resp(conn, 400, "")

      mode ->
        conn
        |> put_resp_header("x-dojo-keep-read", mode)
        |> put_resp_header("cache-control", "no-cache")
        |> put_resp_header("vary", "accept")
        |> answer(reply)
    end
  end

  defp open(conn, ref, params) do
    if KeepAddress.valid_id?(ref) do
      conn
      |> put_resp_header("x-dojo-keep-read", "open")
      |> put_resp_header("vary", "accept")
      |> put_resp_header("cache-control", "no-cache")
      |> redirect(to: KeepAddress.shell_path(ref, params["clan"]))
    else
      send_resp(conn, 404, "")
    end
  end

  defp answer(conn, {:ok, keep}), do: json(conn, keep)
  defp answer(conn, :none), do: send_resp(conn, 404, "")

  @doc """
  One river, cursored (id:ka-door-shape).

  The page and its next cursor arrive together from the domain, which owns the
  bound — a caller never builds a cursor and never counts rows to guess the end.

  Revalidate, never immutable: this address names a continuant and its head
  moves (id:ka-seat).
  """
  def history(conn, %{"ref" => ref} = params) do
    {keeps, next} = Dojo.Keep.history(ref, depth_opts(params))

    conn
    |> put_resp_header("cache-control", "no-cache")
    |> json(%{keeps: keeps, next: next})
  end

  @doc """
  The fan — each continuant's head (id:ka-latest).

  Here and not on the socket: the room name is a URL fact already
  (`shell_live.ex:46`, id:la-law), and reads are open, so a connection buys this
  door nothing. `clan` selects a room; it does not fence one.

  The caller names the room — it was served one — so there is no default here
  to drift from the one the shell already holds. Unnamed is no room, not a
  guess at which.

  Prehydration is an address, not bytes: rows carry `face`, and the picture is
  one immutable GET away (id:ka-seat), so a second visit is free.
  """
  def latest(conn, params) do
    {keeps, next} = Dojo.Keep.latest(params["clan"], fan_opts(params))

    conn
    |> put_resp_header("cache-control", "no-cache")
    |> json(%{keeps: keeps, next: next})
  end

  defp fan_opts(params) do
    []
    |> put_int(:n, params["n"])
    |> put_of(params["of"])
    |> put_decoded(:after, params["after"], &Dojo.Keep.after_room/1)
  end

  defp depth_opts(params) do
    []
    |> put_int(:n, params["n"])
    |> put_of(params["of"])
    |> put_decoded(:after, params["after"], &Dojo.Keep.after_cursor/1)
  end

  defp put_int(opts, key, raw) when is_binary(raw) do
    case Integer.parse(raw) do
      {n, ""} -> Keyword.put(opts, key, n)
      _ -> opts
    end
  end

  defp put_int(opts, _, _), do: opts

  defp put_of(opts, of) when of in ~w(target root), do: Keyword.put(opts, :of, of)
  defp put_of(opts, _), do: opts

  defp put_decoded(opts, key, raw, decode) do
    case decode.(raw) do
      nil -> opts
      cur -> Keyword.put(opts, key, cur)
    end
  end

  @doc """
  The picture, on the walk (id:kb-13, id:ka-seat).

  First insert wins. The keep id names the message, not a digest of the picture.
  """
  def image(conn, %{"id" => id}) do
    case Dojo.Keep.image_of(id) do
      {:ok, bytes} ->
        send_picture(conn, bytes, @immutable)

      :none ->
        send_resp(conn, 404, "")
    end
  end

  @doc """
  Rendered PNG when available; otherwise the original bytes with their own type.
  """
  def card(conn, %{"id" => id} = params) do
    case Dojo.Keep.card_image(id) do
      {:ok, card, png_bytes} ->
        {bytes, cache} = render_card(card, png_bytes, params["v"])
        send_picture(conn, bytes, cache)

      :none ->
        send_resp(conn, 404, "")
    end
  end

  defp render_card(%{picture: %{width: _, height: _}} = card, png_bytes, requested_v) do
    with true <- KeepCard.available?(),
         {:ok, card_png} when is_binary(card_png) <- KeepCard.fetch(card, png_bytes) do
      cache = if requested_v == KeepCard.version(), do: @immutable, else: @unversioned_png
      {card_png, cache}
    else
      _ -> {png_bytes, @fallback_png}
    end
  end

  defp render_card(_card, png_bytes, _requested_v), do: {png_bytes, @fallback_png}

  defp send_picture(conn, bytes, cache_control) do
    type = Dojo.Keep.image_type(bytes)

    conn
    |> put_resp_content_type(type || "application/octet-stream", nil)
    |> put_resp_header("x-content-type-options", "nosniff")
    |> put_resp_header("cache-control", if(type, do: cache_control, else: "no-store"))
    |> send_resp(200, bytes)
  end
end
