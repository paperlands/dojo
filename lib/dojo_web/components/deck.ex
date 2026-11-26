defmodule DojoWeb.DeckLive do
  use DojoWeb, :live_component

  import DojoWeb.SVGComponents

  alias DojoWeb.Session

  @law_attrs ~w(distance x y z tilt bearing)

  # The one wake a card wears when it is fired: by the click, or by Enter in one
  # of its own fields. Both classes are literal because Tailwind reads this file
  # as text — a name built with `#{}` is a class it never generates.
  @wake "fill-secondary-content drop-shadow-md drop-shadow-secondary-content"
  @wake_fade "ease-out duration-1200"

  # Each entry is {command, message id, line}. A line is a keyword list of wells,
  # or a tagged shape when it carries syntax worth drawing. Either way the shell
  # reads the wells back in order as `cmdparam-<command>-<arg>`: an argument's
  # NAME is a DOM id and its POSITION is the command's wire order. Renaming or
  # reordering a well changes what the deck writes — contract, not cosmetics.
  @primitives %{
    command: [
      {"fw", "Move Forward", [length: 50]},
      {"rt", "Face Right", [angle: 30]},
      {"lt", "Face Left", [angle: 30]},
      {"jmp", "Jump Forward", [length: 50]},
      {"wait", "Wait a While", [time: 1]},
      {"label", "Write Something", [text: {:t, "'Hello'"}, size: 10]},
      {"dive", "Dive Into Page", [angle: 45]},
      {"goto", "Move to Point", ["→": 0, "↑": 0]},
      {"jmpto", "Jump to Point", ["→": 0, "↑": 0]},
      {"shout", "Shout a Message", [message: "hello", data: 100]},
      {"grid", "Create a Grid", [size: 100, unit: 10]},
      {"roll", "Tilt Right", [angle: 45]},
      {"faceto", "Face a Point", ["→": 0, "↑": 0]},
      {"fn", "Make a Function", [shape: "avg[x,y]", output: "[x+y]/2"]},
      {"let", "Give a Law",
       {:law, @law_attrs, [name: "A", attr: "distance", eq: "=", number: 50]}},
      {"color", "Change Color to", [color: "'red'"]},
      {"hide", "Hide your Head", nil},
      {"show", "Show your Head", [size: 10]},
      {"erase", "Wipe Everything", nil}
    ],
    control: [
      {"loop", "Repeat Commands", [times: 5]},
      {"def", "Name your Command", [name: "name"]},
      {"as", "Summon Assistant", [name: "name", target: "?"]},
      {"when", "Do this if", [condition: "2>1", data: "?"]}
    ]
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

  # A line is nil, a keyword list of wells, or a tagged shape when it carries
  # syntax worth drawing; `{:t, msgid}` marks a default that is also a message.
  # Nothing here names a command, so the view never has to.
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
      class="rightthird fixed right-0 deck font-mono mt-[15dvh] h-3/5 lg:h-4/5 select-none animate-fade"
    >
      <!-- Command Deck Panel -->
      <div class="h-5/6 md:h-full transition-all duration-100 ease-in-out transform scrollbar-hide dark-scrollbar">
        <%!-- Top row --%>
        <div class="flex flex-row pl-5 pt-4 justify-between">
          <!-- Header -->
          <div class="flex items-center">
            <h2 class="z-50 pointer-events-auto text-xl font-bold text-base-content">
              <div class="dropdown dropdown-top">
                <div
                  tabindex="0"
                  role="button"
                  class="inline-block group cursor-pointer bg-base-200/50 hover:bg-base-100 transform transition-transform focus-within:border-accent-content border-accent  border-t-0 border-l-0 border-r-0 border-b-2 outline-none text-base-content focus:outline-none inline-flex items-end"
                >
                  <span
                    :for={{key, _} <- @primitive}
                    class={["#{key}", "keygroup"]}
                    {!(key == :command) && %{hidden: true} || %{hidden: false}}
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
                      "#{key}-keyselector keyselector border-0 rounded-t-lg  border-t-2 border-accent hover:border-primary"
                    ]}
                    {(key == :command) && %{hidden: true} || %{hidden: false}}
                    phx-click={
                      JS.set_attribute({"hidden", "true"}, to: ".keygroup")
                      |> JS.remove_attribute("hidden", to: ".#{key}")
                      |> JS.remove_attribute("hidden", to: ".keyselector")
                      |> JS.set_attribute({"hidden", "true"}, to: ".#{key}-keyselector")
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

          <%!-- Undo button --%>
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
            <!-- Tooltip -->
            <div class="absolute pointer-events-none mb-2 transition-opacity duration-200 opacity-0 -top-3 right-8 group-hover:opacity-100">
              <div class="px-2 py-1 text-xs border rounded bg-secondary text-secondary-content border-primary backdrop-blur-sm whitespace-nowrap">
                Undo
              </div>
            </div>
          </div>
        </div>
        <!-- Command&Control Dropdown -->
        <div
          id="deckofcards"
          class="h-10/12 z-80 overflow-y-scroll pl-4 sm:py-2 sm:px-4 pointer-events-auto mt-2"
        >
          <%= for {key, spec} <- @primitive do %>
            <div
              class={[key, "keygroup"]}
              {!(key == :command) && %{hidden: true} || %{hidden: false}}
            >
              <%= for {cmd, desc, line} <- spec do %>
                <div
                  phx-click={write_shell(key, cmd, line)}
                  class="flex duration-500 animate-fade items-center p-2 transition-colors rounded pointer-events-auto hover:bg-accent/50 group cursor-pointer"
                >
                  <%!-- Icon --%>
                  <div id={"cmdicon-#{cmd}"} class="mr-3 fill-primary">
                    <.cmd_icon command={cmd} class="w-8 h-8 " />
                  </div>
                  <div class="grow">
                    <%!-- Description --%>
                    <code class="text-sm text-secondary-content">{desc}</code>
                    <%!-- Sample code --%>
                    <p class="text-xs text-lint-commands flex items-baseline flex-wrap">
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
        <!-- Decorative corners -->
        <div class="absolute w-3 h-3 border-t-2 border-l-2 top-0 left-0 border-primary-content"></div>
        <div class="absolute w-3 h-3 border-t-2 border-r-2 top-0 right-2 border-primary-content">
        </div>
        <div class="absolute w-3 h-3 border-b-2 border-l-2 bottom-8 left-0 border-primary-content">
        </div>
        <div class="absolute w-3 h-3 border-b-2 border-r-2 bottom-8 right-2 border-primary-content">
        </div>
      </div>
    </div>
    """
  end

  # The well owns the mark; the control owns the width. One span for the
  # hairline and its wake, so every field wears the same grammar (design/deck).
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

  # The shell reads every well back by name, in the order the line draws them.
  defp args({:law, _options, vals}), do: Keyword.keys(vals)
  defp args(vals), do: Keyword.keys(vals || [])

  # A card's wake: the icon lights, then lets go. One beat for one action.
  defp write_shell(key, cmd, line) do
    JS.dispatch("phx:writeShell", detail: %{key => cmd, "args" => args(line)})
    |> JS.add_class(@wake, to: "#cmdicon-#{cmd}")
    |> JS.remove_class(@wake, to: "#cmdicon-#{cmd}", transition: @wake_fade, time: 1200)
  end
end
