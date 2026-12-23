# Continue here

Read `AGENTS.md` for the layout and test rules. Start with `CONTRIBUTING.md`
and `DEV-NOTES.md` before running a scratch server. Never test against live
chats, a notes vault or a paired device. Keep local facts and session logs
out of commits.

- `DECISIONS.md` records design constraints. `ROADMAP.md` lists ideas, not
  release promises. Check the web and Android READMEs for current behaviour.
- Changes to pairing, origins or tools need denial tests as well as a
  successful request. `AUTH.md` describes the contract. After building web,
  `bun test cli` also exercises approval on two origins with a fake model
  when bubblewrap is installed.
- Train connector tests use a fake site. Never use real accounts or orders
  as fixtures. Recheck upstream notices when updating dependencies.
- When changing isolation, test stock alternatives and the installed browser
  paths. A successful namespace launch alone does not exercise the hard-link census.
- Use the unit test script rather than bare Vitest for temporary directory
  cleanup. See `CONTRIBUTING.md` for keeping failed fixtures.
- Keep handoffs brief: record only unfinished work useful to another
  contributor. Use revision descriptions for completed changes.
