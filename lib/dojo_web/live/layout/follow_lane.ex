defmodule DojoWeb.ShellLive.FollowLane do
  @moduledoc """
  Pure state machine for the single owned peer-read lane.

  At most one read task OR one backoff timer exists at any moment, fenced by a
  monotonic epoch (`gen`). Extra hatch demands coalesce into a single `again`
  bit rather than spawning concurrent reads.

  Every transition is pure and returns `{lane, effects}` for the LiveView shell
  to execute (`:start_read`, `:cancel_read`, `:start_timer`, `:cancel_timer`,
  `:apply_turtle`, `:exhausted`). Ownership: specs/weave/outer-shell.org.
  """

  alias Dojo.Turtle

  @max_attempts 3
  @backoff [250, 1000]

  defstruct gen: 0, slot: nil

  @type phase :: :read | :retry
  @type slot ::
          nil
          | %{
              phase: :read,
              gen: non_neg_integer(),
              addr: String.t(),
              attempt: pos_integer(),
              again: boolean()
            }
          | %{
              phase: :retry,
              gen: non_neg_integer(),
              addr: String.t(),
              attempt: pos_integer(),
              timer: reference() | nil,
              again: boolean()
            }

  @type t :: %__MODULE__{gen: non_neg_integer(), slot: slot()}

  @type effect ::
          {:start_read, non_neg_integer(), String.t(), pos_integer()}
          | {:cancel_read, atom()}
          | {:start_timer, pos_integer(), non_neg_integer(), String.t(), pos_integer()}
          | {:cancel_timer, reference()}
          | {:apply_turtle, Turtle.t()}
          | {:exhausted, non_neg_integer(), String.t(), pos_integer(), term()}

  @doc "Construct a lane from LiveView assigns (`follow_gen`, `follow_read`)."
  @spec new(non_neg_integer() | nil, slot()) :: t()
  def new(gen \\ 0, slot \\ nil), do: %__MODULE__{gen: gen || 0, slot: slot}

  @doc """
  Request a read of `addr`'s current hatch.

  Ignored unless `addr` matches `active_addr`. When idle, opens attempt 1;
  when already reading or backing off, sets `again: true` to coalesce demand.
  """
  @spec demand(t(), String.t() | nil, String.t() | nil) :: {t(), [effect()]}
  def demand(%__MODULE__{gen: gen, slot: nil} = lane, addr, addr) when is_binary(addr) do
    slot = %{phase: :read, gen: gen, addr: addr, attempt: 1, again: false}
    {%{lane | slot: slot}, [{:start_read, gen, addr, 1}]}
  end

  def demand(%__MODULE__{slot: %{} = slot} = lane, addr, addr) when is_binary(addr) do
    {%{lane | slot: %{slot | again: true}}, []}
  end

  def demand(%__MODULE__{} = lane, _addr, _active_addr), do: {lane, []}

  @doc """
  Handle completion of the owned `:follow_code` async task.

  Stale tuples (mismatched gen/addr/attempt or wrong phase) are ignored.
  A coalesced `again: true` triggers one trailing read on success or `:empty`,
  never on `{:error, _}` — the failure budget belongs to the slot.
  """
  @spec finish(t(), term(), String.t() | nil) :: {t(), [effect()]}
  def finish(
        %__MODULE__{slot: %{phase: :read, gen: gen, addr: addr, attempt: attempt, again: again}} =
          lane,
        {gen, addr, attempt, outcome},
        active_addr
      ) do
    idle = %{lane | slot: nil}

    if current?(idle, gen, addr, active_addr) do
      finish_active(idle, again, gen, addr, attempt, outcome)
    else
      {idle, []}
    end
  end

  def finish(%__MODULE__{} = lane, _stale, _active_addr), do: {lane, []}

  @doc "Handle an abnormal exit of the owned `:follow_code` task."
  @spec failed(t(), term(), String.t() | nil) :: {t(), [effect()]}
  def failed(
        %__MODULE__{slot: %{phase: :read, gen: gen, addr: addr, attempt: attempt}} = lane,
        reason,
        active_addr
      ) do
    idle = %{lane | slot: nil}

    if current?(idle, gen, addr, active_addr) do
      retry_or_exhaust(idle, gen, addr, attempt, {:exit, reason})
    else
      {idle, []}
    end
  end

  def failed(%__MODULE__{} = lane, _reason, _active_addr), do: {lane, []}

  @doc """
  Handle firing of a retry timer. Only the exact timer ref stored in the active
  `:retry` slot can advance the lane; retry departure consumes any coalesced `again`.
  """
  @spec timeout(t(), reference(), String.t() | nil) :: {t(), [effect()]}
  def timeout(
        %__MODULE__{slot: %{phase: :retry, timer: timer, gen: gen, addr: addr, attempt: attempt}} =
          lane,
        timer,
        active_addr
      ) do
    idle = %{lane | slot: nil}

    if current?(idle, gen, addr, active_addr) do
      slot = %{phase: :read, gen: gen, addr: addr, attempt: attempt, again: false}
      {%{idle | slot: slot}, [{:start_read, gen, addr, attempt}]}
    else
      {idle, []}
    end
  end

  def timeout(%__MODULE__{} = lane, _stale_timer, _active_addr), do: {lane, []}

  @doc "Install the native timer ref created for a `{:start_timer, ...}` effect."
  @spec arm_retry(t(), non_neg_integer(), String.t(), pos_integer(), reference()) :: t()
  def arm_retry(%__MODULE__{} = lane, gen, addr, attempt, timer) do
    %{
      lane
      | slot: %{
          phase: :retry,
          gen: gen,
          addr: addr,
          attempt: attempt,
          timer: timer,
          again: false
        }
    }
  end

  @doc "Retire any active read or retry timer without advancing the epoch."
  @spec retire(t(), atom()) :: {t(), [effect()]}
  def retire(%__MODULE__{slot: %{phase: :read}} = lane, reason) do
    {%{lane | slot: nil}, [{:cancel_read, reason}]}
  end

  def retire(%__MODULE__{slot: %{phase: :retry, timer: timer}} = lane, _reason) do
    effects = if timer, do: [{:cancel_timer, timer}], else: []
    {%{lane | slot: nil}, effects}
  end

  def retire(%__MODULE__{} = lane, _reason), do: {lane, []}

  @doc "Retire the active slot and advance `gen` so prior completions cannot land."
  @spec bump(t()) :: {t(), [effect()]}
  def bump(%__MODULE__{} = lane) do
    {retired, effects} = retire(lane, :epoch)
    {%{retired | gen: retired.gen + 1}, effects}
  end

  # --- internals ---

  defp current?(%__MODULE__{gen: gen}, gen, addr, addr) when is_binary(addr), do: true
  defp current?(_lane, _gen, _addr, _active_addr), do: false

  defp finish_active(lane, again, gen, addr, _attempt, {:turtle, %Turtle{} = turtle}) do
    {next, trailing} = maybe_trailing(lane, again, gen, addr)
    {next, [{:apply_turtle, turtle} | trailing]}
  end

  defp finish_active(lane, again, gen, addr, _attempt, :empty) do
    maybe_trailing(lane, again, gen, addr)
  end

  defp finish_active(lane, _again, gen, addr, attempt, {:error, reason}) do
    retry_or_exhaust(lane, gen, addr, attempt, reason)
  end

  defp maybe_trailing(lane, true, gen, addr) do
    slot = %{phase: :read, gen: gen, addr: addr, attempt: 1, again: false}
    {%{lane | slot: slot}, [{:start_read, gen, addr, 1}]}
  end

  defp maybe_trailing(lane, _again, _gen, _addr), do: {lane, []}

  defp retry_or_exhaust(lane, gen, addr, attempt, reason) do
    if attempt < @max_attempts do
      delay = Enum.at(@backoff, attempt - 1, 1000)
      {lane, [{:start_timer, delay, gen, addr, attempt + 1}]}
    else
      {lane, [{:exhausted, gen, addr, attempt, reason}]}
    end
  end
end
