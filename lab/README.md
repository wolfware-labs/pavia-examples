# Protocol lab

Run this command from the repository root after installing the [prerequisites](../README.md#prerequisites).

```sh
./run.sh lab
```

Open the URL it prints. If the demo already uses port 4173, run `PAVIA_PORT=0 ./run.sh lab` to get a free port. Press Ctrl-C in the terminal to stop the page and server.

The **Frames** log starts with `sent HELLO` and `received WELCOME`. The page and server now share a session. Each time you press **Start**, look for a new `CALL`. Its stream number, such as `#2`, ties the following frames to that call. The caption under each frame explains who did what.

## Try the four shapes

Leave both checkboxes off for the first run. Select a shape, press **Start**, and follow its row below.

| Shape | What to do | What to look for |
| --- | --- | --- |
| Unary call | Wait three seconds. | `lab/wait` gets one `RESULT`. The answer is “done after 3 s”. |
| Server stream | Watch the count reach 10. | `lab/count` sends one `ITEM` every 300 ms. The page sends `CREDIT` as it reads. The server sends `END` after item 10. |
| Client stream | Press **Send an item** three times, then **Finish sending**. | The page sends 1, 2, and 3 as separate `ITEM` frames. The server sends `CREDIT` back. After the page sends `END`, `lab/sum` answers with `RESULT`. The sum is 6. |
| Two-way stream | Send three items one at a time. Wait for each echo, then press **Finish sending**. | `lab/echo` sends an `ITEM` back for each one it receives. Both sides send `CREDIT`. The page sends `END` first, then the server sends its own `END`. |

A `CREDIT` caption says how many more bytes the other side can send on that stream. The byte count on the frame line measures the frame payload itself. For example, the server grants one byte of credit when it reads the number 1, even though the frame takes several bytes.

## Stop a call

Start any shape and press **Cancel** before it finishes. For a client or two-way stream, leave **Finish sending** alone. The page sends `CANCEL`. The server replies with `ERROR` and status `CANCELLED`. An `ITEM` already in flight can arrive after `CANCEL`. That is rare on a local connection. The log shows it and the page ignores it.

## Let the deadline pass

Check **1 s deadline** and start another call. The `CALL` caption shows a 1000 ms deadline. For a client or two-way stream, leave the call open for more than a second.

For server, client, and two-way streams, the page enforces the deadline. It sends `CANCEL` with the caption “1000 ms passed: this page enforces the deadline, so it cancels the call”. The client reports `DEADLINE_EXCEEDED` to the page, and the server replies with `ERROR CANCELLED`. The result reads “Deadline passed after 1000 ms (enforced by this page)”. Pavia tracks deadlines across a whole stream in [#91](https://github.com/wolfware-labs/pavia/issues/91).

For a unary call, the result reads “Deadline passed after 1000 ms” whether the server ends the call at the deadline with `ERROR DEADLINE_EXCEEDED` or replies with `ERROR CANCELLED` because the page’s `CANCEL` arrived first.

## Ask for a typed error

Clear **1 s deadline**, check **End with an error**, then repeat a row from the table. The server sends `ERROR` with status `FAILED_PRECONDITION` where it would normally send its `RESULT` or `END`. The result line reads the item count from the typed detail `EndedOnRequest`.

The unary call reports zero items. The server stream reports ten. The client and two-way streams report how many items you sent, even when their values add up to a different number. Both accept up to 1,000 items per call. Item 1,001 ends the call with `INVALID_ARGUMENT`.

The page starts every call here. Pavia tracks server-started streams in [#88](https://github.com/wolfware-labs/pavia/issues/88).
