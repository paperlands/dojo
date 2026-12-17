defmodule DojoWeb.ShellLiveKeepLiveTest do
  @moduledoc """
  Live keep visibility and dark-lantern handoff:
  origin keeps publish presence + post-commit wake hints, viewers verify from
  SQLite without refreshing, and departing hands stay behind as clan-scoped
  dark lanterns.
  """
  use Dojo.DataCase

  # Spawned start_async {:keep_wake, root} tasks run in separate processes and
  # read through the real Keep.Repo.Reader pool (id:kb-10).
  @moduletag :two_pool

  alias Dojo.Keep
  alias Dojo.Keep.Repo
  alias DojoWeb.Session
  alias DojoWeb.ShellLive
  alias DojoWeb.ShellLive.DiscipleWindow
  alias DojoWeb.ShellLive.OuterShell
  alias Phoenix.LiveView.Socket

  setup do
    on_exit(fn ->
      Ecto.Adapters.SQL.Sandbox.unboxed_run(Repo, fn ->
        for table <- ~w(clan_keeps keep_proofs keep_evidence keeps sources roots) do
          Repo.delete_all(table)
        end
      end)
    end)

    :ok
  end

  @png <<137, 80, 78, 71, 13, 10, 26, 10, 0, 1, 2, 3>>

  defp unique_clan(prefix), do: "#{prefix}_#{System.unique_integer([:positive])}"

  defp start_table(clan, root, name) do
    topic = "class:shell:#{clan}"
    key = "#{topic}:#{root}"

    pid =
      start_supervised!(
        {Dojo.Table,
         %{
           track_pid: self(),
           topic: topic,
           disciple: %Dojo.Disciple{name: name, root: root, action: "active"},
           reg_key: key
         }},
        id: key,
        restart: :temporary
      )

    {pid, topic, key}
  end

  defp keep_meta(topic, key) do
    Enum.find_value(Dojo.Gate.list(topic), %{}, fn
      {^key, meta} -> meta
      %{reg_key: ^key} = meta -> meta
      _ -> nil
    end)
  end

  defp make_socket(opts) do
    clan = Keyword.fetch!(opts, :clan)
    root = Keyword.get(opts, :root)
    name = Keyword.get(opts, :name, "viewer")

    %Socket{
      transport_pid: self(),
      private: %{live_temp: %{}},
      assigns: %{
        __changed__: %{},
        class: Keyword.get(opts, :class),
        pending_keep: Keyword.get(opts, :pending_keep),
        clan: clan,
        root: root,
        disciples: Keyword.get(opts, :disciples, %{}),
        visible_disciples: Keyword.get(opts, :visible_disciples, MapSet.new()),
        lanterns: Keyword.get(opts, :lanterns, []),
        outershell: Keyword.get(opts, :outershell, %OuterShell{}),
        session: %Session{name: name}
      }
    }
  end

  defp drain_wake(socket, root) do
    key = {:keep_wake, root}

    case get_in(socket.private, [:live_async, key]) do
      {ref, _pid, :start} ->
        receive do
          {_, :async_result, {:start, {^ref, _cid, ^key, result}}} ->
            {:noreply, socket} = ShellLive.handle_async(key, result, socket)
            put_in(socket.private[:live_async], Map.delete(socket.private[:live_async], key))
        after
          2_000 -> flunk("timed out waiting for async #{inspect(key)}")
        end

      nil ->
        socket
    end
  end

  defp pushed_events(%Socket{private: %{live_temp: %{push_events: events}}}), do: events
  defp pushed_events(_socket), do: []

  defp signed_payload(body, identity) do
    message = Jason.encode!(body)

    %{
      "id" => Keep.hash(message),
      "message" => message,
      "image" => Base.encode64(@png),
      "proof" => Dojo.KeepSigning.proof(message, identity)
    }
  end

  defp origin_payload(identity, t, title) do
    signed_payload(
      %{
        "v" => 1,
        "kind" => "snap",
        "root" => identity.root,
        "ts" => %{"t" => 1_700_000_000_000 + t, "n" => 0},
        "title" => title
      },
      identity
    )
  end

  defp child_payload(identity, target, t, title) do
    signed_payload(
      %{
        "v" => 1,
        "kind" => "snap",
        "root" => identity.root,
        "target" => target,
        "ts" => %{"t" => 1_700_000_000_000 + t, "n" => 0},
        "title" => title
      },
      identity
    )
  end

  test "origin keep publishes presence {:keep, id} automatically and broadcasts :keep_shared" do
    clan = unique_clan("OriginLive")
    alice = Dojo.KeepSigning.identity("origin-live-alice")
    {table, topic, key} = start_table(clan, alice.root, "Alice")
    Dojo.PubSub.subscribe(topic)

    sock = make_socket(clan: clan, root: alice.root, name: "Alice", class: table)

    assert {:reply, %{id: origin_id, target: nil}, _sock} =
             ShellLive.handle_event("keep", origin_payload(alice, 1, "first star"), sock)

    assert keep_meta(topic, key)[:keep] == origin_id
    assert Keep.owner_of(origin_id) == alice.root

    assert_receive {Dojo.PubSub, :keep_shared,
                    %{
                      root: root,
                      work: ^origin_id,
                      id: ^origin_id,
                      name: "Alice",
                      reg_key: ^key,
                      current: true
                    }}

    assert root == alice.root
  end

  test "prior-hand origin with current:false keeps live presence untouched; refused keep publishes nothing" do
    clan = unique_clan("OriginFence")
    r1 = Dojo.KeepSigning.identity("origin-fence-r1")
    r2 = Dojo.KeepSigning.identity("origin-fence-r2")
    {table, topic, key} = start_table(clan, r2.root, "Alice")
    Dojo.PubSub.subscribe(topic)

    sock = make_socket(clan: clan, root: r2.root, name: "Alice", class: table)

    assert {:reply, %{id: origin2, target: nil}, _} =
             ShellLive.handle_event("keep", origin_payload(r2, 2, "R2"), sock)

    assert_receive {Dojo.PubSub, :keep_shared, %{id: ^origin2, current: true}}
    assert keep_meta(topic, key)[:keep] == origin2

    prior_origin = Map.put(origin_payload(r1, 1, "R1 prior"), "current", false)

    assert {:reply, %{id: origin1, target: nil}, _} =
             ShellLive.handle_event("keep", prior_origin, sock)

    assert keep_meta(topic, key)[:keep] == origin2
    assert_receive {Dojo.PubSub, :keep_shared, %{id: ^origin1, current: false}}

    bad = Map.put(origin_payload(r1, 3, "forged"), "proof", %{"bad" => true})
    bad_id = bad["id"]

    assert {:reply, %{why: _}, _} = ShellLive.handle_event("keep", bad, sock)
    assert keep_meta(topic, key)[:keep] == origin2
    refute_receive {Dojo.PubSub, :keep_shared, %{id: ^bad_id}}, 50
  end

  test "keep shipped before join_disciples queues pending_keep and flushes on attach" do
    clan = unique_clan("PendingKeep")
    alice = Dojo.KeepSigning.identity("pending-keep-alice")
    {table, topic, key} = start_table(clan, alice.root, "Alice")

    sock = make_socket(clan: clan, root: alice.root, name: "Alice", class: nil)

    assert {:reply, %{id: origin_id, target: nil}, sock} =
             ShellLive.handle_event("keep", origin_payload(alice, 1, "early"), sock)

    assert sock.assigns.pending_keep == origin_id
    assert keep_meta(topic, key)[:keep] == nil

    assert {:noreply, sock} = ShellLive.handle_async(:join_disciples, {:ok, table}, sock)
    assert sock.assigns.pending_keep == nil
    assert sock.assigns.class == table
    assert keep_meta(topic, key)[:keep] == origin_id
  end

  test "live viewer sees peer keeps via async wake and keeps dark lantern when peer leaves" do
    clan = unique_clan("LiveAndDark")
    alice = Dojo.KeepSigning.identity("live-dark-alice")
    bob = Dojo.KeepSigning.identity("live-dark-bob")
    {table, topic, alice_key} = start_table(clan, alice.root, "Alice")
    Dojo.PubSub.subscribe(topic)

    alice_sock = make_socket(clan: clan, root: alice.root, name: "Alice", class: table)

    bob_sock =
      make_socket(
        clan: clan,
        root: bob.root,
        name: "Bob",
        disciples: %{
          alice_key => %{
            name: "Alice",
            root: alice.root,
            reg_key: alice_key,
            phx_ref: "ref-1",
            online_at: 100
          }
        }
      )

    # 1. Alice ships an origin keep
    assert {:reply, %{id: origin_id, target: nil}, _} =
             ShellLive.handle_event("keep", origin_payload(alice, 1, "first"), alice_sock)

    assert_receive {Dojo.PubSub, :keep_shared, event1}

    assert {:noreply, bob_sock} =
             ShellLive.handle_info({Dojo.PubSub, :keep_shared, event1}, bob_sock)

    bob_sock = drain_wake(bob_sock, alice.root)

    # Single seat in the strip, keyed by root, with kept face immediately populated
    strip1 = DiscipleWindow.strip(bob_sock.assigns.disciples, bob_sock.assigns.lanterns)
    assert [win1] = strip1
    assert win1.key == alice.root
    assert win1.hand == alice_key
    assert win1.kept.id == origin_id
    assert win1.kept.src == "/keeps/#{origin_id}/image"

    # 2. Alice ships a continuation keep
    assert {:reply, %{id: child_id, target: ^origin_id}, _} =
             ShellLive.handle_event(
               "keep",
               child_payload(alice, origin_id, 2, "second"),
               alice_sock
             )

    assert_receive {Dojo.PubSub, :keep_shared, event2}

    assert {:noreply, bob_sock} =
             ShellLive.handle_info({Dojo.PubSub, :keep_shared, event2}, bob_sock)

    bob_sock = drain_wake(bob_sock, alice.root)

    assert [win2] = DiscipleWindow.strip(bob_sock.assigns.disciples, bob_sock.assigns.lanterns)
    assert win2.key == alice.root
    assert win2.hand == alice_key
    assert win2.kept.id == child_id

    # 3. Alice goes offline -> seat slides into dark run with same root key
    assert {:noreply, bob_sock} =
             ShellLive.handle_info(
               {:leave, topic, %{reg_key: alice_key, phx_ref: "ref-1"}},
               bob_sock
             )

    bob_sock = drain_wake(bob_sock, alice.root)

    assert bob_sock.assigns.disciples == %{}

    assert [dark] = DiscipleWindow.strip(bob_sock.assigns.disciples, bob_sock.assigns.lanterns)
    assert dark.key == alice.root
    assert dark.hand == nil
    assert dark.name == "Alice"
    assert dark.depth == 1
    assert dark.kept.id == child_id
  end

  test "watching live peer in OuterShell pushes peerKeep and sets root; static keep view does not" do
    clan = unique_clan("OuterPeerKeep")
    alice = Dojo.KeepSigning.identity("outer-peer-alice")
    bob = Dojo.KeepSigning.identity("outer-peer-bob")
    {table, topic, alice_key} = start_table(clan, alice.root, "Alice")
    Dojo.PubSub.subscribe(topic)

    alice_sock = make_socket(clan: clan, root: alice.root, name: "Alice", class: table)

    assert {:reply, %{id: origin_id, target: nil}, _} =
             ShellLive.handle_event("keep", origin_payload(alice, 1, "wave"), alice_sock)

    assert_receive {Dojo.PubSub, :keep_shared, event}

    watching_live =
      make_socket(
        clan: clan,
        root: bob.root,
        name: "Bob",
        disciples: %{
          alice_key => %{name: "Alice", root: alice.root, reg_key: alice_key, online_at: 1}
        },
        outershell: %OuterShell{addr: alice_key, active: true, name: "Alice", root: nil}
      )

    assert {:noreply, watching_live} =
             ShellLive.handle_info({Dojo.PubSub, :keep_shared, event}, watching_live)

    watching_live = drain_wake(watching_live, alice.root)

    assert watching_live.assigns.outershell.root == alice.root

    assert [
             [
               "peerKeep",
               %{addr: ^alice_key, root: root, work: ^origin_id, id: ^origin_id, name: "Alice"}
             ]
           ] = pushed_events(watching_live)

    assert root == alice.root

    watching_static =
      make_socket(
        clan: clan,
        root: bob.root,
        name: "Bob",
        outershell: %OuterShell{
          addr: OuterShell.keep_addr(origin_id),
          active: true,
          follow_peer: false
        }
      )

    assert {:noreply, watching_static} =
             ShellLive.handle_info({Dojo.PubSub, :keep_shared, event}, watching_static)

    watching_static = drain_wake(watching_static, alice.root)

    assert pushed_events(watching_static) == []
  end

  test "keep_shared enforces self-skip, SQLite verification, work ownership, and current:false fence" do
    clan = unique_clan("KeepSecurity")
    alice = Dojo.KeepSigning.identity("sec-alice")
    bob = Dojo.KeepSigning.identity("sec-bob")
    mallory = Dojo.KeepSigning.identity("sec-mallory")
    alice_key = "class:shell:#{clan}:#{alice.root}"

    %{id: alice_origin} =
      Keep.receive(origin_payload(alice, 1, "alice"), clan: clan, name: "Alice")

    %{id: mallory_origin} =
      Keep.receive(origin_payload(mallory, 2, "mallory"), clan: clan, name: "Mallory")

    # Self-skip: Alice's second tab ignores her own broadcast without scheduling async work
    alice_tab2 = make_socket(clan: clan, root: alice.root, name: "Alice")

    assert {:noreply, alice_tab2} =
             ShellLive.handle_info(
               {Dojo.PubSub, :keep_shared,
                %{
                  root: alice.root,
                  work: alice_origin,
                  id: alice_origin,
                  name: "Alice",
                  reg_key: alice_key,
                  current: true
                }},
               alice_tab2
             )

    assert get_in(alice_tab2.private, [:live_async, {:keep_wake, alice.root}]) == nil
    assert alice_tab2.assigns.lanterns == []

    # Unadmitted root is ignored (never trusts PubSub payload bytes)
    ghost = Dojo.KeepSigning.identity("sec-unadmitted")
    bob_sock = make_socket(clan: clan, root: bob.root, name: "Bob")

    assert {:noreply, bob_sock} =
             ShellLive.handle_info(
               {Dojo.PubSub, :keep_shared,
                %{
                  root: ghost.root,
                  work: String.duplicate("9", 64),
                  id: String.duplicate("9", 64),
                  name: "Ghost",
                  reg_key: "class:shell:#{clan}:#{ghost.root}",
                  current: true
                }},
               bob_sock
             )

    bob_sock = drain_wake(bob_sock, ghost.root)
    assert bob_sock.assigns.lanterns == []

    # Forged work mismatch: alice.root with mallory_origin never attaches to live seat or pushes peerKeep
    bob_watching =
      make_socket(
        clan: clan,
        root: bob.root,
        name: "Bob",
        disciples: %{
          alice_key => %{name: "Alice", root: alice.root, reg_key: alice_key, online_at: 1}
        },
        outershell: %OuterShell{addr: alice_key, active: true, name: "Alice", root: nil}
      )

    assert {:noreply, bob_watching} =
             ShellLive.handle_info(
               {Dojo.PubSub, :keep_shared,
                %{
                  root: alice.root,
                  work: mallory_origin,
                  id: mallory_origin,
                  name: "Alice",
                  reg_key: alice_key,
                  current: true
                }},
               bob_watching
             )

    bob_watching = drain_wake(bob_watching, alice.root)
    assert [%{id: ^alice_origin}] = bob_watching.assigns.lanterns
    assert bob_watching.assigns.disciples[alice_key][:keep] == nil
    assert pushed_events(bob_watching) == []

    # current:false updates lantern only; does not retarget live seat or push peerKeep
    bob_prior =
      make_socket(
        clan: clan,
        root: bob.root,
        name: "Bob",
        disciples: %{
          alice_key => %{name: "Alice", root: alice.root, reg_key: alice_key, online_at: 1}
        },
        outershell: %OuterShell{addr: alice_key, active: true, name: "Alice", root: nil}
      )

    assert {:noreply, bob_prior} =
             ShellLive.handle_info(
               {Dojo.PubSub, :keep_shared,
                %{
                  root: alice.root,
                  work: alice_origin,
                  id: alice_origin,
                  name: "Alice",
                  reg_key: alice_key,
                  current: false
                }},
               bob_prior
             )

    bob_prior = drain_wake(bob_prior, alice.root)
    assert [%{id: ^alice_origin}] = bob_prior.assigns.lanterns
    assert bob_prior.assigns.disciples[alice_key][:keep] == nil
    assert pushed_events(bob_prior) == []
  end

  test "relight is clan-scoped and never leaks keeps from another clan" do
    clan_a = unique_clan("ClanA")
    clan_b = unique_clan("ClanB")
    alice = Dojo.KeepSigning.identity("relight-clan-alice")
    bob = Dojo.KeepSigning.identity("relight-clan-bob")

    %{id: keep_a} = Keep.receive(origin_payload(alice, 1, "in A"), clan: clan_a, name: "Alice")

    %{id: _keep_other} =
      Keep.receive(child_payload(alice, keep_a, 99, "in other"),
        clan: "other-clan-secret",
        name: "Alice"
      )

    key_a = "class:shell:#{clan_a}:#{alice.root}"
    key_b = "class:shell:#{clan_b}:#{alice.root}"

    bob_a =
      make_socket(
        clan: clan_a,
        root: bob.root,
        name: "Bob",
        disciples: %{
          key_a => %{name: "Alice", reg_key: key_a, phx_ref: "r1", root: alice.root, online_at: 1}
        }
      )

    assert {:noreply, bob_a} =
             ShellLive.handle_info(
               {:leave, "class:shell:" <> clan_a, %{reg_key: key_a, phx_ref: "r1"}},
               bob_a
             )

    bob_a = drain_wake(bob_a, alice.root)
    assert [%{id: ^keep_a, root: root}] = bob_a.assigns.lanterns
    assert root == alice.root

    bob_b =
      make_socket(
        clan: clan_b,
        root: bob.root,
        name: "Bob",
        disciples: %{
          key_b => %{name: "Alice", reg_key: key_b, phx_ref: "r2", root: alice.root, online_at: 1}
        }
      )

    assert {:noreply, bob_b} =
             ShellLive.handle_info(
               {:leave, "class:shell:" <> clan_b, %{reg_key: key_b, phx_ref: "r2"}},
               bob_b
             )

    bob_b = drain_wake(bob_b, alice.root)
    assert bob_b.assigns.lanterns == []
  end

  test "late :load_lanterns merges without clobbering fresher live lanterns and drops self root in either order" do
    clan = unique_clan("MergeOrder")
    alice = Dojo.KeepSigning.identity("merge-alice")
    bob = Dojo.KeepSigning.identity("merge-bob")
    carol = Dojo.KeepSigning.identity("merge-carol")
    alice_key = "class:shell:#{clan}:#{alice.root}"

    older_alice = %{id: "111", root: alice.root, at: 1_000, name: nil}
    newer_alice = %{id: "222", root: alice.root, at: 2_000, name: "Alice"}
    carol_lamp = %{id: "333", root: carol.root, at: 1_500, name: "Carol"}
    bob_self_lamp = %{id: "444", root: bob.root, at: 2_500, name: "Bob"}

    # Order A: load_lanterns arrives BEFORE seatHand, then seatHand drops self lamp
    bob_before =
      make_socket(
        clan: clan,
        root: nil,
        name: "Bob",
        lanterns: [newer_alice],
        disciples: %{
          alice_key => %{
            name: "Alice",
            reg_key: alice_key,
            phx_ref: "r1",
            root: alice.root,
            online_at: 10
          }
        }
      )

    assert {:noreply, bob_before} =
             ShellLive.handle_async(
               :load_lanterns,
               {:ok, {[bob_self_lamp, carol_lamp, older_alice], nil}},
               bob_before
             )

    assert {:noreply, bob_before} =
             ShellLive.handle_event("seatHand", %{"root" => bob.root}, bob_before)

    assert Enum.map(bob_before.assigns.lanterns, &{&1.root, &1.id}) == [
             {alice.root, "222"},
             {carol.root, "333"}
           ]

    # Order B: seatHand already landed before :load_lanterns returns
    bob_after = make_socket(clan: clan, root: bob.root, name: "Bob", lanterns: [newer_alice])

    assert {:noreply, bob_after} =
             ShellLive.handle_async(
               :load_lanterns,
               {:ok, {[bob_self_lamp, carol_lamp, older_alice], nil}},
               bob_after
             )

    assert Enum.map(bob_after.assigns.lanterns, &{&1.root, &1.id}) == [
             {alice.root, "222"},
             {carol.root, "333"}
           ]
  end
end
