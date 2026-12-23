# Contributing

Use a disposable Linux checkout, Node 24, Bun 1.4, Go 1.24+, Python 3,
bubblewrap and Chromium. See [web development](web/README.md#development)
for local settings and [Android](android/README.md#environment) for JDK 21
and SDK 37. Use made-up data and a scratch vault, never a running instance.
Read [development notes](docs/DEV-NOTES.md) before trying a real model.

```sh
(cd web && bun install --frozen-lockfile && bun run build &&
  bun run test:unit -- --run --project server && bun run check && bun run lint)
bun test cli
for mod in agent/skills/*/go.mod; do (cd "${mod%/*}" && go test ./...) || exit 1; done
(cd android && ./gradlew testDebugUnitTest)
node scripts/notices.mjs --check
```

Build with a fresh secret and a disposable database as in [CI](.github/workflows/ci.yml).
After dependency changes regenerate notices with `node scripts/notices.mjs`.
Use a short imperative title like `fix(chat): explain failed connections`.
Describe why, include a regression test and show visible changes in the pull request.

## Temporary test files

The web unit script, Bun CLI tests and Android unit workers each own a
private temporary directory. Use the commands above rather than invoking
Vitest directly. For a failing test, prefix the command with
`KEEP_TEST_FILES=1`, for example `KEEP_TEST_FILES=1 bun test cli`.
The runner prints the directory (for Android, see test standard error).
Remove only that directory after inspection. Explicit per-test cleanup
still runs. A forced kill (`SIGKILL`) can prevent cleanup.

## Skills and accounts

- Add `agent/skills/<name>/SKILL.md`. Follow `vremea` for Go wrappers.
  Register trust, summary and read-only commands as described in
  [AGENTS.md](AGENTS.md#skill-clis). Test hostile content and denial paths.
- For an account, extend `account-command.ts` and `skill-accounts.ts` in
  `web/src/lib/server/pi/`. Restrict commands, destinations and arguments.
  Pass credentials to a trusted connector on private stdin, never through
  prompts, logs or the environment. Test replacement, removal and refusal.
  Check **Settings → General → Skill accounts** on both clients. See
  [Skill accounts](web/README.md#skill-accounts) for the storage contract.
