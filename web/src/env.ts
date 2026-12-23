import { defineEnvVars } from '@sveltejs/kit/env';

/** An IANA zone name (`Europe/Bucharest`), checked with the runtime's own zone data. */
function timeZone(value: string | undefined): string {
	const zone = value?.trim() || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
	try {
		new Intl.DateTimeFormat('en-GB', { timeZone: zone });
	} catch {
		throw new Error(`"${zone}" is not an IANA time zone name, such as Europe/Bucharest`);
	}
	return zone;
}

export const variables = defineEnvVars({
	DATABASE_URL: { description: 'The database connection string.' },
	KEMIRI_ASSISTANT_PUBLIC_URLS: {
		description:
			'Comma-separated URLs the server is reachable at, each without a trailing slash, e.g. `https://kemiri-assistant.example.ts.net,http://192.168.1.10:3000`. Every one is an origin the app trusts, and `GET /.well-known/kemiri-assistant` reports them; `kemiri-assistant serve --tailscale` adds its `ts.net` URL. Defaults to the dev server, `http://localhost:5173`.'
	},
	KEMIRI_ASSISTANT_SERVER_NAME: {
		description:
			'The server’s display name, answered by `GET /.well-known/kemiri-assistant`. Defaults to `Kemiri Assistant`. Does not rename the assistant.',
		schema: (value) => value?.trim() || undefined
	},
	BETTER_AUTH_SECRET: {
		description:
			'Secret used to sign tokens. For production use 32 characters generated with high entropy. See [Better Auth installation](https://www.better-auth.com/docs/installation).'
	},
	KEMIRI_ASSISTANT_AGENT_DIR: {
		description:
			"pi agent dir of the Kemiri Assistant box: settings, models, auth, AGENTS.md, skills, extensions and sessions. Replaces the user's `~/.pi/agent` for this app. Defaults to `agent/` next to the app directory.",
		schema: (value) => value || undefined
	},
	PI_CWD: {
		description:
			"Working directory for pi sessions: the agent's tools start here and sessions are grouped by it. Defaults to `workspace/` in the agent dir.",
		schema: (value) => value || undefined
	},
	KEMIRI_ASSISTANT_NOTES: {
		description:
			'The Obsidian vault the `personal-notes` skill writes to, shown read-only on the notes page. Defaults to `~/Notes`.',
		schema: (value) => value || undefined
	},
	KEMIRI_ASSISTANT_TIME_ZONE: {
		public: true,
		description:
			"The IANA time zone task schedules are written and shown in, e.g. `Europe/Bucharest`. Defaults to the server's own zone.",
		schema: timeZone
	},
	PUSH_ORIGINS: {
		description:
			'Additional trusted HTTPS origins for Web Push, separated by commas. Include the port for self-hosted distributors.',
		schema: (value) => value || undefined
	},
	FIREBASE_SERVICE_ACCOUNT: {
		description:
			"Path to the Firebase project's service account key (JSON), for push notifications to the Android app through FCM. Optional with UnifiedPush.",
		schema: (value) => value || undefined
	},
	ASR_BASE_URL: {
		description:
			'Base URL of the llama-swap serving the speech-to-text models for voice messages (see `src/lib/asr/engines.ts`). Defaults to the local one.',
		schema: (value) => value || 'http://127.0.0.1:12434/v1'
	},
	ASR_LANGUAGES: {
		description:
			'Comma-separated languages voice messages are spoken in, as Qwen3-ASR names them. Qwen3-ASR and Canary re-transcribe a clip detected as anything else in the most likely of these; Cohere Transcribe, which cannot detect, uses the first one it supports. Defaults to `Romanian,English`; set it to an empty string to always trust detection.',
		schema: (value) => value ?? 'Romanian,English'
	},
	TTS_BASE_URL: {
		description:
			'Base URL of the llama-swap serving the text-to-speech models replies are read aloud with (`breeze-tts-2`, `omnivoice`; see `src/lib/server/speech/`). Defaults to the local one.',
		schema: (value) => value || 'http://127.0.0.1:12434/v1'
	},
	GLINER_URL: {
		description:
			'Base URL of gliner-serve, the classifier that sets aside phone notifications needing nothing from the user before the triage model reads them (see `src/lib/server/apps/notifications/prefilter.ts`). Defaults to the local one; when it is down, the model reads everything.',
		schema: (value) => value || 'http://127.0.0.1:8710'
	}
});
