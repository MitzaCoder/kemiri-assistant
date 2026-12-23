---
name: personal-notes
description: Save and look up the user's personal notes and facts in their Obsidian vault (the directory in $KEMIRI_ASSISTANT_NOTES, `~/Notes` by default). Use when the user explicitly asks to remember, save, note down or memorise something ("ține minte", "notează", "salvează"), to update or forget a saved fact, or asks what they saved earlier or about something their notes likely answer.
---

# Personal notes

The vault is the directory in `$KEMIRI_ASSISTANT_NOTES`, a folder of Obsidian-flavoured
Markdown that the user also reads and edits in Obsidian; when it is unset, it
is `~/Notes`. It is a jj repo (colocated with git), so every change is
reviewable and revertible.

Every command below starts by naming it, because your shell starts in the
workspace and a variable you set in one command is gone in the next:

```bash
vault="${KEMIRI_ASSISTANT_NOTES:-$HOME/Notes}"
```

## When to write

- Only when the user explicitly asks to save something. Never save facts on
  your own initiative, even ones that seem useful.
- A check-in is the exception: in a chat that starts with `[Assistant
  check-in …]`, what the user answers counts as asking to save it. Save it
  as they answer, not only at the end.
- Never store secrets: passwords, PINs, card numbers, API tokens, recovery
  codes. Suggest Bitwarden instead.
- Keep real personal data out of anything outside the vault (fixtures, logs,
  other repos).

## Layout

| Path | For |
|---|---|
| `Facts/<Topic>.md` | Short facts grouped by topic: `Car`, `Home`, `Health`, `Office`, … |
| `Knowledge/<Title>.md` | Longer write-ups: how something works, a fix, a procedure |
| `Journal/YYYY-MM-DD.md` | Things tied to a day ("note that today …") |

Create folders on first use. Reuse existing topics before inventing new
ones: list them first (`vault="${KEMIRI_ASSISTANT_NOTES:-$HOME/Notes}"; eza "$vault/Facts"`). File names are Title Case and
must not contain `/ \ : * ? " < > | # ^ [ ]`.

Every note starts with frontmatter:

```markdown
---
created: 2026-09-24
updated: 2026-09-24
tags: [fact]
---
```

Tags: `fact` for `Facts/`, `knowledge` for `Knowledge/`, `journal` for
`Journal/`, plus topical tags when they help (`car`, `home`, …). Bump
`updated` on every edit.

Write in the language the user used.

**Always record an observation in the journal, linking to the topic page.**
Journal entries carry the date in the file name, so no date or timestamp on
the bullet; link the related Facts page with a wikilink:

```markdown
- Fuel [[Car]]: 31.20 l / 402 km, 8.10 per litre (source: pump photo + odometer)
```

`Facts/<Topic>.md` stays a short, timeless summary: the current value or a
range, no dates, linking to journal entries only when the detail lives there.

```markdown
- Consum real: ~6.5–6.8 l/100km — măsurători în [[2026-09-25]]
```

- Put a source on a bullet only when it did not come from the user in
  conversation: an external source (manual, vendor, third party) or a stated
  guess. Otherwise `jj log` already holds the provenance.

## Saving

1. Search first so you update instead of duplicating:
   `vault="${KEMIRI_ASSISTANT_NOTES:-$HOME/Notes}"; rg -i -n '<keywords>' "$vault" --glob '*.md'`.
2. If the new fact replaces an older one, edit the old bullet in place and
   tell the user what changed. The old value stays in jj history.
3. Edit files directly with the file tools. Obsidian picks up changes on
   its own; the app does not need to be running.
4. Commit only the files you touched, so manual edits the user has in
   progress stay out of the commit:

   ```bash
   vault="${KEMIRI_ASSISTANT_NOTES:-$HOME/Notes}"; jj -R "$vault" commit -m 'facts(car): add tyre pressure' 'root:"Facts/Car.md"'
   ```

   Always pass paths as `root:"…"`: plain paths resolve against the current
   directory (outside the vault) and break on spaces. Repeat the argument
   for each file.

   Message style: `facts(<topic>): …`, `knowledge: …`, `journal: …`. Never
   push.
5. Reply with the file and the exact text saved.

To forget something, delete the bullet (or the note, if it becomes empty)
and commit with `facts(<topic>): remove …`.

## Looking things up

- Full text: `vault="${KEMIRI_ASSISTANT_NOTES:-$HOME/Notes}"; rg -i -n '<keywords>' "$vault" --glob '*.md'`. Try synonyms and
  both Romanian and English words before saying nothing was found.
- By tag: `vault="${KEMIRI_ASSISTANT_NOTES:-$HOME/Notes}"; rg -l '^tags:.*\bfact\b' "$vault" --glob '*.md'`.
- Recent changes: `vault="${KEMIRI_ASSISTANT_NOTES:-$HOME/Notes}"; jj -R "$vault" log -n 10`.

Quote what the note says and name the file. If notes and the user's current
message disagree, ask which is right before changing anything.

## Obsidian CLI

`obsidian-cli` controls the running Obsidian app (link-aware moves,
backlinks, Bases queries). It launches the GUI if Obsidian is not running,
so only use it when the app is already running
(`pgrep -f 'obsidian/app.asar' || pgrep -x Obsidian`), and prefer plain file
edits. When renaming a note without it, update every `[[Old Name]]` link:
`rg -l '\[\[Old Name(\|.*)?\]\]' "$vault"`.
