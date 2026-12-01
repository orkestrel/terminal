# TerminalManager

How does `TerminalManager` transition across `idle`, `mounted`, `asking`, and `destroyed` lifecycle states across registration, routing asks, cycle detection, answering, removal, and disposal operations?

## Reading

- Each row matches the manager lifecycle state (`from`) and the incoming operation `event`.
- A blank condition cell imposes no restriction on that column; `|` matches any listed scalar value.
- `holds` rows describe implemented behavior verified against `'ruled'` and `'today'`.
- `destroyed` is terminal: after entry, every operation keeps the manager in `destroyed`.

## Axes

| column  | part      | from                                                                                                                                                  |
| ------- | --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| from    | condition | Manager lifecycle state before the event (`idle`, `mounted`, `asking`, `destroyed`)                                                                   |
| event   | condition | Manager operation (`add`, `askValid`, `askUnknown`, `askCycle`, `answerValid`, `remove`, `destroy`)                                                   |
| to      | outcome   | Manager lifecycle state after the event (`idle`, `mounted`, `asking`, `destroyed`)                                                                    |
| outcome | outcome   | Operation result (`added`, `asked`, `answered`, `removed`, `noOp`, `unknown`, `rejectedTarget`, `rejectedDeadlock`, `rejectedDestroyed`, `destroyed`) |

## Transitions

| id         | from                                   | event       | to        | outcome           | why                                                                         | state | today |
| ---------- | -------------------------------------- | ----------- | --------- | ----------------- | --------------------------------------------------------------------------- | ----- | ----- |
| manager-1  | idle                                   | add         | mounted   | added             | While idle, add mounts the named endpoint broker.                           | holds |       |
| manager-2  | mounted                                | add         | mounted   | added             | While mounted, add registers another endpoint alongside peers.              | holds |       |
| manager-3  | asking                                 | add         | asking    | added             | While asking, add keeps active edges intact while mounting a new endpoint.  | holds |       |
| manager-4  | destroyed                              | add         | destroyed | rejectedDestroyed | After destroy, add throws DESTROYED and refuses new endpoints.              | holds |       |
| manager-5  | idle                                   | askValid    | idle      | rejectedTarget    | While idle, askValid rejects unmounted target endpoints with TARGET.        | holds |       |
| manager-6  | mounted                                | askValid    | asking    | asked             | While mounted, askValid parks the form and tracks an active ask edge.       | holds |       |
| manager-7  | asking                                 | askValid    | asking    | asked             | While asking, askValid tracks a non-cycling ask without deadlock.           | holds |       |
| manager-8  | destroyed                              | askValid    | destroyed | rejectedTarget    | After destroy, askValid rejects cleared target endpoints with TARGET.       | holds |       |
| manager-9  | idle                                   | askUnknown  | idle      | rejectedTarget    | While idle, askUnknown rejects missing target names with TARGET.            | holds |       |
| manager-10 | mounted                                | askUnknown  | mounted   | rejectedTarget    | While mounted, askUnknown rejects missing targets without dropping peers.   | holds |       |
| manager-11 | asking                                 | askUnknown  | asking    | rejectedTarget    | While asking, askUnknown rejects missing targets and preserves asks.        | holds |       |
| manager-12 | destroyed                              | askUnknown  | destroyed | rejectedTarget    | After destroy, askUnknown rejects missing target names with TARGET.         | holds |       |
| manager-13 | idle                                   | askCycle    | idle      | rejectedTarget    | While idle, askCycle rejects unmounted self-ask targets with TARGET.        | holds |       |
| manager-14 | mounted                                | askCycle    | mounted   | rejectedDeadlock  | While mounted, askCycle rejects mounted self-asks with DEADLOCK.            | holds |       |
| manager-15 | asking                                 | askCycle    | asking    | rejectedDeadlock  | While asking, askCycle rejects closing an active edge with DEADLOCK.        | holds |       |
| manager-16 | destroyed                              | askCycle    | destroyed | rejectedTarget    | After destroy, askCycle rejects cleared self-ask targets with TARGET.       | holds |       |
| manager-17 | idle                                   | answerValid | idle      | rejectedTarget    | While idle, answerValid returns a target failure for unmounted endpoints.   | holds |       |
| manager-18 | mounted                                | answerValid | mounted   | unknown           | While mounted, answerValid returns unknown with no parked record.           | holds |       |
| manager-19 | asking                                 | answerValid | mounted   | answered          | While asking, answerValid settles the ask and clears its edge.              | holds |       |
| manager-20 | destroyed                              | answerValid | destroyed | rejectedTarget    | After destroy, answerValid returns a target failure after endpoint clear.   | holds |       |
| manager-21 | idle                                   | remove      | idle      | noOp              | While idle, remove of an unmounted endpoint returns false.                  | holds |       |
| manager-22 | mounted \| asking                      | remove      | idle      | removed           | While mounted or asking, remove drops endpoints and clears any parked asks. | holds |       |
| manager-23 | destroyed                              | remove      | destroyed | noOp              | After destroy, remove returns false without changing state.                 | holds |       |
| manager-24 | idle \| mounted \| asking \| destroyed | destroy     | destroyed | destroyed         | From any state, destroy clears endpoints and stays idempotent.              | holds |       |
