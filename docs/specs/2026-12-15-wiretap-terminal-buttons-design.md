# Terminal buttons and answer buttons

Status: approved by the owner on 2026-12-16.

Execution method: one task at a time (subagent-driven).

## What and why

The Wiretap tab shows the real Claude Code terminal. The owner dropped the separate chat window and asked for buttons on
the terminal instead: Stop, `/compact`, `/clear`, saved prompts, and buttons for the choices Claude offers. They work in
the running terminal session, so nothing starts a second Claude.

## What the GM sees

```
[clear screen] [copy] [A-] [A+] [restart]
[Stop] [Compact] [New session] [Saved prompts v] [edit]
+--------------------------------------------------+
| Which wall style should I use?                   |
| [Stone]  [Wood]  [Cave]                          |
+--------------------------------------------------+
 terminal (the same question is shown here too)
```

- **Stop** sends Esc.
- **Compact** types `/compact` and sends it.
- **New session** asks "Are you sure?", then types `/clear` and sends it.
- **Saved prompts** lists the GM's prompts. Picking one puts its text in Claude's input box and does not send it. Edit
  opens a window to add, change, reorder and remove prompts. They are stored per browser.
- **A question from Claude** appears as a panel. One question with one answer takes one click. Several questions, or a
  question that allows several answers, take picks and a Submit button. The GM types a free answer in the terminal.
- **A permission request** shows the tool and what it would do, with Allow and Deny. "Don't ask again" and plan approval
  stay in the terminal.
- The second row and the panel show only while the running command is `claude`.

## Goals and limits

- The terminal stays fully usable: every question can be answered there or with the buttons, whichever comes first.
- The other buttons only type. They cannot see whether Claude is ready or whether text is half typed.
- Not included: reading the screen, message bubbles, and buttons for other command-line programs.

## Approaches

- **Claude Code hooks (picked by the owner).** Claude sends each question to the sidecar as data and takes the answer
  back. Real labels; most work.
- **Read the terminal screen and type numbers.** No sidecar change, but it depends on how Claude Code draws its screen
  and could press the wrong answer.
- **Fixed number keys.** Simple, but without labels.

## Measured with the real claude (2.1.348, 2026-12-15, throwaway test, one run per case)

- The `PermissionRequest` hook fires for Claude's questions (`AskUserQuestion`) and for permission requests. While it
  waits, the terminal shows its own prompt, so one hook serves both.
- Answering through the hook works: `allow` with `updatedInput.answers` for a question, `allow` or `deny` for a
  permission.
- Answered first in the terminal: after a yes or a picked option, `PostToolUse` arrives and the hook connection stays
  open; after a No or Esc, Claude closes the hook connection.
- A late `allow` after the terminal had answered changed nothing.
- Hooks passed with `--settings` ran beside the owner's own hooks.
- `PreToolUse` is not used: while it waits, the terminal shows only a spinner and the question cannot be answered there.

## How it is built

- **Settings file:** next to the MCP config, the sidecar writes a Claude settings file with the `PermissionRequest` and
  `PostToolUse` HTTP hooks and adds `--settings` to the launch. A command that already passes `--settings` is left
  alone and gets no answer buttons.
- **Sidecar:** a new loopback route on the MCP HTTP server, with the same Host and Origin checks as `/mcp`, holds each
  request, sends it to the GM clients over the terminal socket, and returns the first answer. It removes the panel when
  Claude closes the connection, when `PostToolUse` arrives for the same call, and when the terminal ends. A client that
  reconnects gets the open questions again. Several at once queue, oldest first.
- **Client:** the panel also disappears when the GM presses Enter, Esc or a number in the terminal, because
  `PostToolUse` arrives only after the tool has finished.
- **Text:** hidden characters in a request are shown as escapes with the existing helper in `shared/logText.js`, and
  long text scrolls.
- **Saved prompts:** pasted as one bracketed paste. xterm's own paste is used when the terminal saw Claude switch
  bracketed paste on; otherwise the markers are sent by hand, so a prompt of several lines does not send itself early.
- **Failure:** when the sidecar is gone or the hook times out, the question is still answered in the terminal.

## Measured before the plan (2.1.348, 2026-12-16, one run per case)

- A question that allows several answers takes the picks joined with a comma and a space ("Wood, Cave"), or an array,
  which Claude joins the same way. Two questions in one request work, keyed by the question text.
- `/compact` and `/clear` typed with Enter in one write both ran (`PreCompact` manual, `SessionEnd` clear).
- When the hook times out, Claude closes the connection and the terminal prompt still takes an answer.
- A late `deny` sent after the terminal had said yes changed nothing.
- A bracketed paste of two lines stayed in the input box and was not sent.
- A `PermissionRequest` carries no call id. Its keys are `session_id`, `tool_name`, `tool_input`, `prompt_id` and
  others, so `PostToolUse` is matched by session, tool name and input. The `PostToolUse` input of a question has an
  added `answers` field, so a question is matched by its `questions`.

## Left to the builder

Names, icons, file layout, the protocol event names, and the tests (unit, integration, and one e2e with the real
`claude` per kind of question).
