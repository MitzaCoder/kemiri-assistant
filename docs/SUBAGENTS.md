# Subagents: the plan

A chat
starts background child agents, and their results come back later as a
message that starts a new turn. This file keeps the decisions, the design
and the order of work, and what is done.

## What was decided

- **Model**: the `subagents` use in Settings → Models, at medium thinking
  by default. It follows the chats' model unless picked; an earlier
  built-in default at low effort gave up early, which set medium. Command
  checks and spoken replies use the local model server's four active slots
  too (`--max-active 4`, as `MAX_RUNNING_SUBAGENTS`). The owner can raise
  the level in Settings, and the model may pick the thinking level per task,
  never the model.
- **How many**: at most 4 children at once on the server, 3 per chat. A
  new child waits to start while a command check or a spoken reply is in
  flight, so the user's waits come first; a running child is never
  stopped for them.
- **Which chats**: the user's chats only. Not check-ins, scheduled tasks,
  triage or drafts.
- **Starting one never asks**, like the `codemode` call: every call a
  child makes is checked on its own by the guard.
- **Time limit**: a child's working clock is five minutes, from its
  first token or tool call. Queueing on the shared engine and the first
  prompt's prefill do not count, nor does time it waits for the user's
  answer to a guard dialog, as for codemode scripts. A separate, generous
  backstop (ten minutes) covers the wait for that first output, so a
  child cannot hang forever. Five minutes was set from the trial (the
  longest child worked 80 s, typical ones 2–28 s); the trial also showed
  the first response can be slow, which the backstop and the low default
  effort address.
- **After a server restart**: a child that was running is reported as
  interrupted, not resumed.
- **Transcripts** are kept, apart from the chat list, and the user can
  look into one (second step).

## Design

Children are built like the assistant's chats, never with pi's defaults: the
dev extension's `createAgentSessionServices` alone would give a child
none of the box's fences, guard, codemode or app tools.

- **The same parts as a chat.** `sessions.ts` `start()` builds the
  resource loader (`boxFences`) and the ordered extensions (widgets,
  location, written, codemode, apps, the guard last). Children share that
  list, without the subagents extension, tasks and check-ins, with
  `cwd` the box workspace, and a short worker briefing before the box's
  `AGENTS.md`.
- **Tools**: read, bash, edit, write, grep, find, ls, codemode and the
  apps' tools (notifications, reminders), as an allowlist. No subagent
  tools, so no recursion; no tasks, no `checkin_finish`.
- **Guard dialogs** from a child go through the parent's `LiveSession`
  (`ui.ask`), named after the child and tied to the `subagents_start`
  call, so they show in the parent chat and are pushed when nobody
  watches, with nothing new on the push side.
- **Taint, both ways**:
  - A child of a tainted chat starts tainted (`policy.tainted`), as its
    task may carry an injection; so does a child the parent steers after
    the parent became tainted.
  - A child's untrusted sources, written files and widget cards come back
    on its results message (`details`). That message is a
    `custom_message` entry, which `taintOf` (`untrusted.ts`) and
    `writtenOn` (`guard.ts`) do not read today: they must, or a child
    reading a web page leaves the parent chat clean.
- **Results** are a custom message that starts a turn, as in the dev
  extension: at once when the chat is idle, before it settles when it is
  running, on the next input after an abort.
- **Lifecycle**: a chat with running children is never unloaded as idle
  (`sessions.ts`, `IDLE_TTL_MS`); child sessions live in
  `agent/subagents/<chat>/`, out of the chat list, and go when the chat
  is deleted; a `kemiri-assistant-subagents` entry per child on the parent records
  it, so a restart finds children left running and reports them.
