import Mathlib.Data.Finset.Card

namespace Acceptance

variable {ι W : Type} [DecidableEq ι]

def Outside (holds : W → ι → Prop) (w : W) (openRows : Finset ι) : Prop :=
  ∀ i, i ∉ openRows → holds w i

def Stable (holds : W → ι → Prop) (w v : W) (changed : Finset ι) : Prop :=
  ∀ i, i ∉ changed → (holds w i ↔ holds v i)

variable {holds : W → ι → Prop} {w u v : W} {holes edits : Finset ι}

theorem Stable.compose (a : Stable holds w u holes) (b : Stable holds u v edits) :
    Stable holds w v (holes ∪ edits) := by
  intro i hi
  rw [Finset.mem_union, not_or] at hi
  exact (a i hi.1).trans (b i hi.2)

theorem Outside.transport (a : Outside holds w holes) (b : Stable holds w v edits) :
    Outside holds v (holes ∪ edits) := by
  intro i hi
  rw [Finset.mem_union, not_or] at hi
  exact (b i hi.2).mp (a i hi.1)

theorem Outside.recheck (a : Outside holds w holes) :
    (∀ i ∈ holes, holds w i) ↔ ∀ i, holds w i := by
  constructor
  · intro checked i
    by_cases h : i ∈ holes
    · exact checked i h
    · exact a i h
  · exact fun full i _ => full i

theorem oneHole {prior candidate : ι}
    (priorGate : ∀ i, holds w i)
    (publication : Stable holds w u {prior})
    (proposal : Stable holds u v {candidate}) :
    ((∀ i ∈ ({prior, candidate} : Finset ι), holds v i) ↔ ∀ i, holds v i) ∧
      ({prior, candidate} : Finset ι).card ≤ 2 := by
  have cold : Outside holds w ∅ := fun i _ => priorGate i
  have warm := cold.transport (publication.compose proposal)
  have pair : ({prior} : Finset ι) ∪ {candidate} = {prior, candidate} := by ext; simp
  rw [Finset.empty_union, pair] at warm
  exact ⟨warm.recheck, Finset.card_le_two⟩

structure Pin (α : Type) where
  wanted : α
  actual : α

def valid {α : Type} (row : Pin α) := row.wanted = row.actual

omit [DecidableEq ι] in
theorem unchangedInputs {α : Type} {a b : ι → Pin α}
    (want : ∀ i, i ∉ edits → (a i).wanted = (b i).wanted)
    (pose : ∀ i, i ∉ edits → (a i).actual = (b i).actual) :
    Stable (fun s i => valid (s i)) a b edits := by
  intro i hi
  change (a i).wanted = (a i).actual ↔ (b i).wanted = (b i).actual
  rw [want i hi, pose i hi]

abbrev Point := Nat × Nat × Nat
abbrev Table := Fin 4 → Pin Point

def table (b c e d : Pin Point) : Table
  | 0 => b
  | 1 => c
  | 2 => e
  | 3 => d

def Sound (s : Table) (candidate : Fin 4) (accepted : Bool) : Prop :=
  accepted = true ↔ ∀ i, i = candidate ∨ valid (s i)

theorem audit (s : Table) (holes : Finset (Fin 4)) (c : Fin 4) (accepted : Bool)
    (covered : ∀ i, i ∉ holes → (s i).wanted = (s i).actual)
    (localGate : accepted = true ↔ ∀ i ∈ insert c holes, i = c ∨ (s i).wanted = (s i).actual) :
    Sound s c accepted := by
  have prior : Outside (fun b i => valid (b i)) s holes := covered
  have next : Outside (fun b i => i = c ∨ valid (b i)) s (insert c holes) := by
    intro i hi
    rw [Finset.mem_insert, not_or] at hi
    exact Or.inr (prior i hi.2)
  exact localGate.trans next.recheck
end Acceptance
