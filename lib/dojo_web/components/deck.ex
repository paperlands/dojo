defmodule DojoWeb.DeckLive do
  use DojoWeb, :live_component

  import DojoWeb.SVGComponents

  alias DojoWeb.Session

  @forms_path Path.expand("../../../priv/lang/forms.json", __DIR__)
  @external_resource @forms_path
  @forms_data @forms_path |> File.read!() |> Jason.decode!()
  @law_attrs @forms_data["law_attrs"]

  @wake "fill-secondary-content drop-shadow-md drop-shadow-secondary-content"
  @wake_fade "ease-out duration-1200"

  @primitives %{
    command:
      for %{"deck" => true, "role" => "command"} = form <- @forms_data["forms"] do
        slots = Enum.reject(form["slots"] || [], &(&1["deck"] == false))

        line =
          cond do
            form["shape"] == "law" ->
              vals = Enum.map(slots, fn s -> {String.to_atom(s["name"]), s["seed"]} end)
              {:law, @law_attrs, vals}

            slots == [] ->
              nil

            true ->
              Enum.map(slots, fn s ->
                seed = if s["i18n"], do: {:t, s["seed"]}, else: s["seed"]
                {String.to_atom(s["name"]), seed}
              end)
          end

        {form["id"], form["gloss"], line}
      end,
    control:
      for %{"deck" => true, "role" => "control"} = form <- @forms_data["forms"] do
        slots = Enum.reject(form["slots"] || [], &(&1["deck"] == false))

        line =
          if slots == [] do
            nil
          else
            Enum.map(slots, fn s ->
              seed = if s["i18n"], do: {:t, s["seed"]}, else: s["seed"]
              {String.to_atom(s["name"]), seed}
            end)
          end

        {form["id"], form["gloss"], line}
      end
  }

  def update(assigns, socket) do
    locale = assigns[:locale]

    primitive =
      Map.new(@primitives, fn {key, specs} ->
        translated =
          Enum.map(specs, fn {cmd, msgid, line} ->
            {cmd, Session.t(locale, msgid), localize(line, locale)}
          end)

        {key, translated}
      end)

    {:ok, assign(socket, locale: locale, primitive: primitive)}
  end

  defp localize(nil, _locale), do: nil
  defp localize({:law, options, vals}, locale), do: {:law, options, localize(vals, locale)}

  defp localize(vals, locale) do
    Enum.map(vals, fn
      {key, {:t, msgid}} -> {key, Session.t(locale, msgid)}
      {key, default} -> {key, default}
    end)
  end

  def render(assigns) do
    ~H"""
    <div
      id="commanddeck"
      data-deck-mode="command"
      class="rightthird fixed right-0 deck font-mono mt-[15dvh] h-3/5 lg:h-4/5 select-none animate-fade"
    >
      <div class="h-5/6 md:h-full transition-all duration-100 ease-in-out transform scrollbar-hide dark-scrollbar">
        <div class="flex flex-row pl-5 pt-4 justify-between">
          <div class="flex items-center">
            <h2 class="z-50 pointer-events-auto text-xl font-bold text-base-content">
              <div class="dropdown dropdown-top">
                <div
                  tabindex="0"
                  role="button"
                  class="inline-block group cursor-pointer bg-base-200/50 hover:bg-base-100 transform transition-transform focus-within:border-accent-content border-accent border-t-0 border-l-0 border-r-0 border-b-2 outline-none text-base-content focus:outline-none inline-flex items-end"
                >
                  <span
                    :for={{key, _} <- @primitive}
                    data-deck-group={key}
                    class={["#{key}", "keygroup", "deck-heading"]}
                  >
                    {Session.t(@locale, String.capitalize(to_string(key)))}
                  </span>
                </div>
                <ul
                  tabindex="0"
                  class="dropdown-content text-lg font-bold menu rounded bg-transparent transition duration-200 rounded-box z-60 w-32 p-2 shadow-sm"
                >
                  <li
                    :for={{key, _} <- @primitive}
                    class={[
                      "#{key}-keyselector",
                      "keyselector",
                      "border-0 rounded-t-lg border-t-2 border-accent hover:border-primary"
                    ]}
                    phx-click={
                      JS.set_attribute({"data-deck-mode", to_string(key)}, to: "#commanddeck")
                    }
                  >
                    <a>{Session.t(@locale, String.capitalize(to_string(key)))}</a>
                  </li>
                </ul>
                <br class="sm:hidden" />
                <span class="inline-block">
                  {Session.t(@locale, "Deck")}
                </span>
              </div>
            </h2>
          </div>

          <div
            class="z-50 pointer-events-auto group pt-1 pr-5 ml-2 md:ml-4"
            phx-click={JS.dispatch("phx:writeShell", detail: %{"command" => "undo"})}
          >
            <div class="relative">
              <button class="flex items-center focus-within:border-accent-content justify-center w-8 h-8 rounded-full border-2 border-accent backdrop-blur-sm transform transition-all duration-300 hover:scale-110 hover:rotate-[-45deg] disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:scale-100 disabled:hover:rotate-0">
                <svg
                  class="w-4 h-4 text-primary-content"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                >
                  <path d="M9 14L4 9L9 4" />
                  <path d="M4 9H13.5C16.5376 9 19 11.4624 19 14.5C19 17.5376 16.5376 20 13.5 20H11" />
                </svg>
              </button>
            </div>
            <div class="absolute pointer-events-none mb-2 transition-opacity duration-200 opacity-0 -top-3 right-8 group-hover:opacity-100">
              <div class="px-2 py-1 text-xs border rounded bg-secondary text-secondary-content border-primary backdrop-blur-sm whitespace-nowrap">
                Undo
              </div>
            </div>
          </div>
        </div>
        <div
          id="deckofcards"
          class="h-10/12 z-80 overflow-y-scroll pl-4 sm:py-2 sm:px-4 pointer-events-auto mt-2"
        >
          <%= for {key, spec} <- @primitive do %>
            <div
              class={[key, "keygroup"]}
              data-deck-group={key}
            >
              <%= for {cmd, desc, line} <- spec do %>
                <div
                  phx-click={write_shell(key, cmd, line)}
                  class="deck-card flex duration-500 animate-fade items-center p-2 transition-colors rounded pointer-events-auto hover:bg-accent/50 group cursor-pointer"
                >
                  <%!-- Icon --%>
                  <div id={"cmdicon-#{cmd}"} class="deck-icon mr-3 fill-primary">
                    <.cmd_icon command={cmd} class="w-8 h-8 " />
                  </div>
                  <div class="grow">
                    <%!-- Description --%>
                    <code class="text-sm text-secondary-content">{desc}</code>
                    <%!-- Sample code --%>
                    <p class="deck-cmd text-xs text-lint-commands flex items-baseline flex-wrap">
                      {cmd}
                      <%= case line do %>
                        <% {:law, options, vals} -> %>
                          <% write = write_shell(key, cmd, line) %>
                          <span class="deck-let">
                            <.well>
                              <input
                                type="text"
                                id={"cmdparam-#{cmd}-name"}
                                value={vals[:name]}
                                defaulted={vals[:name]}
                                class="deck-field"
                                placeholder="name"
                                phx-update="ignore"
                                phx-keydown={write}
                                phx-key="Enter"
                                onclick="event.stopPropagation()"
                              />
                            </.well>
                            <span class="deck-dot">.</span>
                            <.well pick>
                              <select
                                id={"cmdparam-#{cmd}-attr"}
                                defaulted={vals[:attr]}
                                class="deck-pick"
                                phx-update="ignore"
                                onclick="event.stopPropagation()"
                              >
                                <option
                                  :for={prop <- options}
                                  value={prop}
                                  selected={prop == to_string(vals[:attr])}
                                >
                                  {prop}
                                </option>
                              </select>
                            </.well>
                            <span class="deck-sp"></span>
                            <.well>
                              <input
                                type="text"
                                id={"cmdparam-#{cmd}-eq"}
                                value={vals[:eq]}
                                defaulted={vals[:eq]}
                                class="deck-field"
                                placeholder="eq"
                                phx-update="ignore"
                                phx-keydown={write}
                                phx-key="Enter"
                                onclick="event.stopPropagation()"
                              />
                            </.well>
                            <span class="deck-sp"></span>
                            <.well>
                              <input
                                type="text"
                                id={"cmdparam-#{cmd}-number"}
                                value={vals[:number]}
                                defaulted={vals[:number]}
                                class="deck-field"
                                placeholder="number"
                                phx-update="ignore"
                                phx-keydown={write}
                                phx-key="Enter"
                                onclick="event.stopPropagation()"
                              />
                            </.well>
                          </span>
                        <% vals -> %>
                          <span :if={vals} class="deck-args">
                            <.well :for={{arg, val} <- vals}>
                              <input
                                type="text"
                                id={"cmdparam-#{cmd}-#{arg}"}
                                value={val}
                                defaulted={val}
                                class="deck-field"
                                placeholder={arg}
                                phx-update="ignore"
                                phx-keydown={write_shell(key, cmd, line)}
                                phx-key="Enter"
                                onclick="event.stopPropagation()"
                              />
                            </.well>
                          </span>
                      <% end %>
                    </p>
                  </div>
                </div>
              <% end %>
            </div>
          <% end %>
        </div>
        <div class="deck-corner absolute w-3 h-3 border-t-2 border-l-2 top-0 left-0 border-primary-content">
        </div>
        <div class="deck-corner absolute w-3 h-3 border-t-2 border-r-2 top-0 right-2 border-primary-content">
        </div>
        <div class="deck-corner absolute w-3 h-3 border-b-2 border-l-2 bottom-8 left-0 border-primary-content">
        </div>
        <div class="deck-corner absolute w-3 h-3 border-b-2 border-r-2 bottom-8 right-2 border-primary-content">
        </div>
      </div>
    </div>
    """
  end

  attr :pick, :boolean, default: false
  slot :inner_block, required: true

  defp well(assigns) do
    ~H"""
    <span class={["deck-well", @pick && "deck-well--pick"]}>
      {render_slot(@inner_block)}
      <svg :if={@pick} class="deck-caret" viewBox="0 0 10 10" aria-hidden="true">
        <path
          d="M2.2 3.6 5 6.8 7.8 3.6"
          fill="none"
          stroke="currentColor"
          stroke-width="1.3"
          stroke-linecap="round"
          stroke-linejoin="round"
        />
      </svg>
    </span>
    """
  end

  defp args({:law, _options, vals}), do: Keyword.keys(vals)
  defp args(vals), do: Keyword.keys(vals || [])

  defp write_shell(key, cmd, line) do
    JS.dispatch("phx:writeShell", detail: %{key => cmd, "args" => args(line)})
    |> JS.add_class(@wake, to: "#cmdicon-#{cmd}")
    |> JS.remove_class(@wake, to: "#cmdicon-#{cmd}", transition: @wake_fade, time: 1200)
  end
end
