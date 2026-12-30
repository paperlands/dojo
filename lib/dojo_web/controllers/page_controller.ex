defmodule DojoWeb.PageController do
  use DojoWeb, :controller

  def desk_update(conn, _params) do
    conn
    |> put_resp_header("cache-control", "no-store")
    |> html("""
    <!doctype html>
    <html lang="en">
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="color-scheme" content="dark light">
    <title>Update PaperLand</title>
    <main>
      <h1>The room needs a different version of PaperLand.</h1>
      <p>Keep your site data. It holds your local work.</p>
      <a href="/shell">Open the latest desk</a>
    </main>
    </html>
    """)
  end

  def home(conn, _params) do
    render(conn, :home, layout: false)
  end
end
