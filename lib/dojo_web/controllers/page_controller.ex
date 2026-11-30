defmodule DojoWeb.PageController do
  use DojoWeb, :controller

  def home(conn, _params) do
    render(conn, :home, layout: false)
  end
end
