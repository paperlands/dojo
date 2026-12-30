unless Mix.env() == :test and System.get_env("MIX_TEST_PARTITION") == "_keep_entry_browser" do
  raise "Use MIX_ENV=test MIX_TEST_PARTITION=_keep_entry_browser for the fixture database"
end

alias Dojo.Keep
alias DojoWeb.Endpoint

port = String.to_integer(System.get_env("DOJO_KEEP_TEST_PORT", "4109"))

Application.put_env(
  :dojo,
  Endpoint,
  Keyword.merge(Application.fetch_env!(:dojo, Endpoint),
    server: true,
    http: [ip: {127, 0, 0, 1}, port: port],
    check_origin: false
  )
)

Application.put_env(:dojo, :discovery, :none)
Logger.configure(level: :warning)

{:ok, _} = Application.ensure_all_started(:dojo)
Ecto.Adapters.SQL.Sandbox.mode(Keep.Repo, :auto)
Ecto.Adapters.SQL.Sandbox.mode(Keep.Repo.Reader, :auto)

source = "wait 1.6\nfd 100\nrt 90\nfd 120"
source_id = Keep.hash(source)
root = String.duplicate("a", 64)

message =
  Jason.encode!(%{
    "v" => 1,
    "kind" => "snap",
    "source_id" => source_id,
    "title" => "Delayed keep",
    "root" => root,
    "signature_of" => %{root => "Fixture"},
    "ts" => %{"t" => 1_700_000_000_000, "n" => 0}
  })

id = Keep.hash(message)
{:ok, cols} = Keep.project(message, id)

png =
  Base.decode64!(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
  )

Keep.Repo.insert_all("sources", [%{id: source_id, text: source}], on_conflict: :nothing)

Keep.Repo.insert_all("keeps", [Keep.row(cols, "PaperLand", 1_700_000_000_000, "fixture", png)],
  on_conflict: :nothing
)

Keep.Repo.insert_all(
  "clan_keeps",
  [%{clan: "PaperLand", id: id, at: 1_700_000_000_000, node: "fixture"}],
  on_conflict: :nothing
)

{_, status} =
  System.cmd("node", ["scripts/verify/keep_entry_browser.mjs"],
    env: [{"DOJO_KEEP_URL", "http://127.0.0.1:#{port}/shell?addr=/keeps/#{id}"}],
    into: IO.stream(),
    stderr_to_stdout: true
  )

if status != 0, do: System.halt(status)
