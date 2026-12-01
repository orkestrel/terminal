# Prompt

How does `Prompt` transition across `empty`, `parked`, and `destroyed` lifecycle states across form parking, answering, stopping, and disposal operations?

## Reading

- Each row matches the broker lifecycle state (`from`) and the incoming operation `event`.
- A blank condition cell imposes no restriction on that column; `|` matches any listed scalar value.
- `holds` rows describe implemented behavior verified against `'ruled'` and `'today'`.
- `destroyed` is terminal: after entry, every operation keeps the broker in `destroyed`.

## Axes

| column  | part      | from                                                                                             |
| ------- | --------- | ------------------------------------------------------------------------------------------------ |
| from    | condition | Broker lifecycle state before the event (`empty`, `parked`, `destroyed`)                         |
| event   | condition | Broker operation (`park`, `answerValid`, `answerInvalid`, `answerUnknown`, `stopOne`, `destroy`) |
| to      | outcome   | Broker lifecycle state after the event (`empty`, `parked`, `destroyed`)                          |
| outcome | outcome   | Operation result (`parked`, `answered`, `rejected`, `unknown`, `expired`, `noOp`, `destroyed`)   |

## Transitions

| id        | from                         | event         | to        | outcome   | why                                                                  | state | today |
| --------- | ---------------------------- | ------------- | --------- | --------- | -------------------------------------------------------------------- | ----- | ----- |
| prompt-1  | empty                        | park          | parked    | parked    | While empty, park accepts the form and keeps one parked record.      | holds |       |
| prompt-2  | parked                       | park          | parked    | parked    | While parked, park queues another form while keeping earlier forms.  | holds |       |
| prompt-3  | destroyed                    | park          | destroyed | rejected  | After destroy, park abandons the form and throws EXPIRE.             | holds |       |
| prompt-4  | empty                        | answerValid   | empty     | unknown   | While empty, answerValid finds no parked record and returns unknown. | holds |       |
| prompt-5  | parked                       | answerValid   | empty     | answered  | While parked, answerValid settles the parked form and empties it.    | holds |       |
| prompt-6  | destroyed                    | answerValid   | destroyed | unknown   | After destroy, answerValid finds no record and returns unknown.      | holds |       |
| prompt-7  | empty                        | answerInvalid | empty     | unknown   | While empty, answerInvalid reports unknown before validation runs.   | holds |       |
| prompt-8  | parked                       | answerInvalid | parked    | rejected  | While parked, answerInvalid rejects values and keeps the form open.  | holds |       |
| prompt-9  | destroyed                    | answerInvalid | destroyed | unknown   | After destroy, answerInvalid finds no record and returns unknown.    | holds |       |
| prompt-10 | empty                        | answerUnknown | empty     | unknown   | While empty, answerUnknown returns unknown for any identifier.       | holds |       |
| prompt-11 | parked                       | answerUnknown | parked    | unknown   | While parked, answerUnknown leaves unrelated parked forms pending.   | holds |       |
| prompt-12 | destroyed                    | answerUnknown | destroyed | unknown   | After destroy, answerUnknown has no records matching any identifier. | holds |       |
| prompt-13 | empty                        | stopOne       | empty     | noOp      | While empty, stopOne returns false without expiring anything.        | holds |       |
| prompt-14 | parked                       | stopOne       | empty     | expired   | While parked, stopOne expires the parked form and returns true.      | holds |       |
| prompt-15 | destroyed                    | stopOne       | destroyed | noOp      | After destroy, stopOne returns false without changing state.         | holds |       |
| prompt-16 | empty \| parked \| destroyed | destroy       | destroyed | destroyed | From any state, destroy clears parked forms and stays idempotent.    | holds |       |
