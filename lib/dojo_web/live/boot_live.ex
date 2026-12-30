defmodule DojoWeb.BootLive do
  use DojoWeb, :live_shell

  embed_templates "boot_live_*.html"

  def mount(params, _session, socket) do
    {:ok, assign(socket, :welcome_destination, ~p"/shell?#{params}")}
  end

  def handle_event("login", %{"username" => name}, socket) when is_binary(name) do
    {session, _} = DojoWeb.Session.ensure_author_id(socket.assigns.session)
    session = %{session | name: name, active: true}

    {:noreply,
     socket
     |> assign(:session, session)
     |> push_event("initSession", session)}
  end
end
