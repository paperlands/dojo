defmodule DojoWeb.ShellArrival do
  use DojoWeb, :html

  @moduledoc false

  attr :preview, :map, required: true

  def preview(assigns) do
    ~H"""
    <details
      id="keep-entry-preview"
      class="shell-arrival"
      open
      data-phase="stillness"
      data-addr={@preview.addr}
      data-keep-id={@preview.id}
    >
      <summary class="shell-arrival-card" aria-label={"Dismiss saved preview of #{@preview.title}"}>
        <img
          :if={match?(%{width: _, height: _}, @preview.picture)}
          src={~p"/keeps/#{@preview.id}/image"}
          alt=""
          width={@preview.picture.width}
          height={@preview.picture.height}
          loading="eager"
          fetchpriority="high"
          elementtiming="keep-preview"
        />
        <span :if={@preview[:author]} class="shell-arrival-author">{@preview.author}</span>
        <span class="shell-arrival-title" aria-hidden="true">
          <span>≡ {@preview.title}</span><span>×</span>
        </span>
      </summary>
      <.dawn />
    </details>
    """
  end

  def first_splash(assigns) do
    ~H"""
    <div
      id="shell-first-splash"
      class="shell-arrival shell-arrival-bare"
      data-phase="stillness"
      aria-hidden="true"
    >
      <.dawn />
    </div>
    """
  end

  defp dawn(assigns) do
    ~H"""
    <div class="shell-arrival-veil" aria-hidden="true"></div>
    <div class="shell-arrival-dawn" aria-hidden="true"><span></span></div>
    <div class="shell-arrival-horizon" aria-hidden="true"></div>
    <.sun />
    """
  end

  defp sun(assigns) do
    ~H"""
    <svg
      class="shell-arrival-sun"
      viewBox="560 80 1880 1080"
      aria-hidden="true"
      focusable="false"
      fill="currentColor"
    >
      <defs>
        <clipPath id="shell-arrival-cut">
          <rect x="560" y="80" width="1880" height="930" />
        </clipPath>
      </defs>
      <g clip-path="url(#shell-arrival-cut)">
        <g class="shell-arrival-lift">
          <.piece :for={id <- ~w(sun-in sun-mid sun-out)} id={id} />
        </g>
      </g>
      <g class="shell-arrival-lift">
        <.piece :for={id <- ~w(ray-l ray-ul ray-t ray-ur ray-r)} id={id} ray />
      </g>
    </svg>
    """
  end

  attr :id, :string, required: true
  attr :ray, :boolean, default: false

  defp piece(assigns) do
    ~H"""
    <use
      class={[@id, @ray && "shell-arrival-ray paperland-ray"]}
      href={~p"/images/paperland-sun.svg" <> "#" <> @id}
    />
    """
  end
end
