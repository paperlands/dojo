---------------------------- MODULE OneHole ----------------------------
CONSTANTS Keys, Policy
VARIABLES bad, open
vars == <<bad, open>>

Init == /\ bad \in SUBSET Keys
        /\ open = Keys

Full(c) == bad \ {c} = {}
Check(c) == (bad \ {c}) \cap open = {}
Equivalent == \A c \in Keys : Check(c) <=> Full(c)

Publish(c) ==
    /\ Check(c)
    /\ bad' \in SUBSET {c}
    /\ open' = IF Policy = "forget" THEN {} ELSE {c}

Drift(k) ==
    /\ bad' = bad \cup {k}
    /\ open' = IF Policy = "blind" THEN open ELSE Keys

Next == \E k \in Keys : Publish(k) \/ Drift(k)
Spec == Init /\ [][Next]_vars
========================================================================
