defmodule DojoWeb.ShellArrival do
  use DojoWeb, :html

  @moduledoc false

  @cm6_manifest Path.expand("../../../priv/static/vendor/cm6.manifest.json", __DIR__)
  @external_resource @cm6_manifest
  @cm6_preload_href "/vendor/cm6.js?v=" <>
                      (@cm6_manifest |> File.read!() |> Jason.decode!() |> Map.fetch!("token"))

  def cm6_preload_href do
    case ~p"/vendor/cm6.js" do
      "/vendor/cm6.js" -> @cm6_preload_href
      digested -> digested
    end
  end

  @templates [
    Path.expand("layouts/root.html.heex", __DIR__),
    Path.expand("../live/shell_live.ex", __DIR__),
    Path.expand("../live/shell_live.html.heex", __DIR__)
  ]
  for path <- @templates, do: @external_resource(path)

  @template_stamp :crypto.hash(:sha256, Enum.map(@templates, &File.read!/1))
                  |> Base.encode16(case: :lower)
                  |> binary_part(0, 16)
  def template_stamp, do: @template_stamp

  @dawn Path.expand("../../../assets/css/shell-dawn.css", __DIR__)
  @external_resource @dawn
  @dawn_css File.read!(@dawn)
  def dawn_css, do: @dawn_css

  @sun_path Path.expand("../../../priv/static/images/paperland-sun.svg", __DIR__)
  @external_resource @sun_path
  @sun File.read!(@sun_path)
  defp sun_defs, do: Phoenix.HTML.raw(@sun)

  if Application.compile_env(:dojo, [DojoWeb.Endpoint, :code_reloader], false) do
    defp boot_path(path) do
      case File.stat(Application.app_dir(:dojo, "priv/static" <> path), time: :posix) do
        {:ok, %{size: size, mtime: time}} -> "#{path}?dev=#{time}-#{size}"
        _ -> path
      end
    end
  else
    defp boot_path(path), do: path
  end

  def files do
    %{
      boot: %{
        css: boot_path(~p"/assets/css/app.css"),
        app: boot_path(~p"/assets/js/app.js"),
        journal: boot_path(~p"/assets/js/keep/journal.worker.js"),
        editor: cm6_preload_href()
      },
      video: ~p"/assets/js/video.js",
      mono: ~p"/fonts/FiraCodeMonoRetina.ttf",
      paper: ~p"/fonts/paperLang.woff2",
      paper_woff: ~p"/fonts/paperLang.woff",
      label: ~p"/fonts/paperLang.ttf",
      manifest: "/favicon/site.webmanifest",
      png: ~p"/favicon/favicon-96x96.png",
      svg: ~p"/favicon/favicon.svg",
      ico: ~p"/favicon/favicon.ico",
      touch: ~p"/favicon/apple-touch-icon.png"
    }
  end

  def assets(files \\ files()) do
    {boot, extras} = Map.pop!(files, :boot)
    paths(Map.values(boot) ++ Map.values(extras) ++ DojoWeb.WebManifest.icon_paths())
  end

  def boot_assets(files), do: paths(Map.values(files.boot))
  defp paths(urls), do: urls |> Enum.sort() |> Enum.join(" ")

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
        <span class="shell-arrival-title" aria-hidden="true">
          <span>{@preview.title}</span>
          <span :if={@preview[:author]} class="shell-arrival-author">{@preview.author}</span>
        </span>
        <span class="shell-arrival-close" aria-hidden="true">×</span>
      </summary>
    </details>
    """
  end

  def first_splash(assigns) do
    ~H"""
    <div
      id="shell-first-splash"
      class="shell-arrival shell-arrival-desk disciple-horizon"
      data-phase="stillness"
      aria-hidden="true"
    >
      <.dawn />
    </div>
    """
  end

  defp dawn(assigns) do
    ~H"""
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
        {sun_defs()}
        <clipPath id="shell-arrival-cut">
          <rect x="560" y="80" width="1880" height="930" />
        </clipPath>
      </defs>
      <g clip-path="url(#shell-arrival-cut)">
        <g class="shell-arrival-lift">
          <g class="shell-arrival-rise">
            <.piece :for={id <- ~w(sun-in sun-mid sun-out)} id={id} />
          </g>
        </g>
      </g>
      <g class="shell-arrival-lift">
        <g class="shell-arrival-rays-in">
          <.piece :for={id <- ~w(ray-l ray-ul ray-t ray-ur ray-r)} id={id} ray />
        </g>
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
      href={"#" <> @id}
    />
    """
  end
end
