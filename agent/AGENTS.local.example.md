# The owner's facts

Copy this file to `AGENTS.local.md` next to it (gitignored) and fill in your own
facts. The web app appends it after `AGENTS.md` in every chat's system prompt, so
the assistant knows who it is working for and where they are. Only facts belong here:
the rules stay in `AGENTS.md`, which is the same for everyone. Edit the copy, not
this file; a chat that is already open keeps the instructions it started with.

## Where the user is

Home: <the area or town you are in when no position note arrives: your town,
city or district>. The app adds the device's position to a message when it knows
it; this is the fallback.

## Workplace

- <office name or address> — <latitude>, <longitude> (plus code <code>)
- <entrance, parking, or other place at work the assistant may need> — <latitude>, <longitude>

Use these for location-dependent questions (weather at the office, directions,
parking, travel times) instead of the home ones.

## The notes vault

The `personal-notes` skill writes to <the vault, e.g. `~/Notes`>; it is set as
`KEMIRI_ASSISTANT_NOTES` in the app's environment, and this line is here for the times
the assistant has to name the path.

## Place names

<Anywhere a place the user says could mean more than one thing, and which one
they mean by default — a town that shares its name with a mountain station, a
"centre" that is one district and not another. Short, because the assistant reads it
in every chat.>
