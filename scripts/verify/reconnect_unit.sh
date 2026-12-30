#!/usr/bin/env bash
# Focused Erlang checks against the actual Mix-built Partisan modules.
set -euo pipefail
cd "$(dirname "$0")/../.."
scratch="$(mktemp -d)"
trap 'rm -rf "$scratch"' EXIT
erlc -I deps/partisan/include -pa _build/test/lib/partisan/ebin -o "$scratch" \
  deps/partisan/test/partisan_hyparview_repair_test.erl \
  deps/partisan/test/partisan_hyparview_leave_test.erl \
  deps/partisan/test/partisan_membership_test.erl
erl -pa "$PWD"/_build/test/lib/*/ebin -pa "$scratch" -noshell -eval '
  application:load(partisan),
  application:set_env(partisan, peer_ip, {127,0,0,1}),
  application:set_env(partisan, peer_port, 50939),
  application:set_env(partisan, listen_addrs, [#{ip => {127,0,0,1}, port => 50939}]),
  case eunit:test([partisan_hyparview_repair_test,
                   partisan_hyparview_leave_test,
                   partisan_membership_test], [verbose]) of
    ok -> halt(0);
    _ -> halt(1)
  end.'
