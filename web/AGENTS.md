## Project Configuration

- **Language**: TypeScript
- **Package Manager**: bun
- **Add-ons**: prettier, eslint, vitest, playwright, tailwindcss, sveltekit-adapter, drizzle, better-auth, experimental, ai-tools, paraglide

---

You are able to use the Svelte MCP server, where you have access to comprehensive Svelte 5 and SvelteKit documentation. Here's how to use the available tools effectively:

## Available Svelte MCP Tools:

### 1. list-sections

Use this FIRST to discover all available documentation sections. Returns a structured list with titles, use_cases, and paths.
When asked about Svelte or SvelteKit topics, ALWAYS use this tool at the start of the chat to find relevant sections.

### 2. get-documentation

Retrieves full documentation content for specific sections. Accepts single or multiple sections.
After calling the list-sections tool, you MUST analyze the returned documentation sections (especially the use_cases field) and then use the get-documentation tool to fetch ALL documentation sections that are relevant for the user's task.

### 3. svelte-autofixer

Analyzes Svelte code and returns issues and suggestions.
You MUST use this tool whenever writing Svelte code before sending it to the user. Keep calling it until no issues or suggestions are returned.

### 4. playground-link

Generates a Svelte Playground link with the provided code.
After completing the code, ask the user if they want a playground link. Only call this tool after user confirmation and NEVER if code was written to files in their project.

---

## Project notes

- SvelteKit 3 (pre-release): `Handle`/`Reroute` come from `@sveltejs/kit/hooks`,
  `event.request` is read-only, `resolve()` takes route IDs with groups
  (`/(chat)/c/[id]`), and `#lib` replaces `$lib` (mirrored in tsconfig `paths`).
- The pi SDK runs in-process on the server (`src/lib/server/pi/`). Keep browser
  code free of SDK imports; shared shapes live in `src/lib/pi/types.ts`.
- Server singletons (model runtime, session registry) live on `globalThis` so
  they survive Vite HMR.
- UI strings go through Paraglide: add keys to both `messages/en.json` and
  `messages/ro.json`.
- Base CSS belongs in `@layer base`; unlayered rules would beat Tailwind
  utilities.
- Verify UI changes in a browser at phone, tablet and desktop sizes, in light
  and dark mode; `/dev/markdown` exercises the markdown renderer.
