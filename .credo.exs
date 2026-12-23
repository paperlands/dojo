%{
  configs: [
    %{
      name: "default",
      files: %{
        # vendor/*/ is a path dep but still our source: the adapter is 300 lines
        # of gossip dedup and channel routing, and it must stay linted.
        included: ["lib/", "test/", "vendor/*/lib/"],
        excluded: [~r"/_build/", ~r"/deps/", ~r"/node_modules/"]
      },
      plugins: [],
      requires: [],
      strict: true,
      color: true,
      checks: %{
        disabled: [
          # LiveViews, controllers, and test modules don't need @moduledoc
          {Credo.Check.Readability.ModuleDoc, []},
          # IO.puts is used in mix tasks and release scripts
          {Credo.Check.Refactor.IoPuts, []}
        ],
        extra: [
          {Credo.Check.Readability.MaxLineLength, [max_length: 120]}
        ]
      }
    }
  ]
}
