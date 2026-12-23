import path from 'node:path';
import { TTS_BASE_URL } from '$app/env/private';
import { userText } from '#lib/chat/transcript';
import type { AgentMessage, AssistantMessage } from '#lib/pi/types';
import { warmModels } from '#lib/server/llama-swap';
import { agentDir, chatsDir } from '#lib/server/pi/box';
import type { LiveSession } from '#lib/server/pi/live-session';
import { getModelRuntime, modelFor } from '#lib/server/pi/runtime';
import { getSession } from '#lib/server/pi/sessions';
import { beginForeground } from '#lib/server/pi/foreground';
import { OggEncoder } from './encoder';
import { replyState } from './follow';
import { SpeechJob, type Follower } from './job';
import { SpeechStore, type KeptSpeech } from './store';
import { speak, ttsModelFor, voiceFor, type Voice } from './tts';
import { createWriter, guessLanguage } from './writer';

/**
 * Replies read aloud (see "Speech" in the README): a reply's audio, read
 * while it is written and kept once it is read to the end.
 */

/** Where the reference clips of the voices are: `<lang>.wav` and `<lang>.txt`. */
export const voicesDir = path.join(agentDir, 'voices');

const store = new SpeechStore(path.join(chatsDir, 'speech'));

const write = createWriter({
	model: () => modelFor('speech'),
	stream: async function* (model, context, options) {
		// A reply is being written for the ear: the user is waiting, so subagents wait to start.
		const end = beginForeground();
		try {
			yield* (await getModelRuntime()).streamSimple(model, context, options);
		} finally {
			end();
		}
	}
});

// Survive Vite HMR in dev: module state is re-created, globalThis is not.
const registry = globalThis as typeof globalThis & {
	__kemiriAssistantSpeech?: Map<string, SpeechJob>;
};
const jobs = (registry.__kemiriAssistantSpeech ??= new Map());

/** Chats whose audio was dropped: no reply is read for one again. Chat ids are never reused. */
const forgotten = new Set<string>();

/** How long a reply's text settles before it is looked at again: deltas come many a second. */
const SETTLE_MS = 150;

/** Follows the reply at `turn` of a loaded chat as it is written. */
function follow(live: LiveSession, turn: number): Follower {
	let version = 0;
	let seen = -1;
	let waiting: (() => void) | undefined;
	let timer: ReturnType<typeof setTimeout> | undefined;
	const stop = live.watch(() => {
		timer ??= setTimeout(() => {
			timer = undefined;
			version++;
			waiting?.();
		}, SETTLE_MS);
	});
	return {
		current() {
			seen = version;
			const { session } = live;
			const streaming = session.state.streamingMessage;
			return replyState(
				session.messages as unknown as AgentMessage[],
				streaming?.role === 'assistant' ? (streaming as unknown as AssistantMessage) : undefined,
				session.isStreaming,
				turn
			);
		},
		changed() {
			if (version > seen) return Promise.resolve();
			return new Promise<void>((resolve) => (waiting = resolve));
		},
		close() {
			if (timer) clearTimeout(timer);
			stop();
		}
	};
}

/** The text of the user message the reply at `turn` answers, to guess the language of both. */
function userTextBeforeReply(messages: AgentMessage[], turn: number): string {
	let text = '';
	for (const message of messages) {
		if (message.role === 'user') text = userText(message);
		else if (message.role === 'assistant' && message.timestamp === turn) break;
	}
	return text;
}

async function start(chat: string, turn: number): Promise<SpeechJob | undefined> {
	if (forgotten.has(chat)) return undefined;
	const live = await getSession(chat);
	if (!live || forgotten.has(chat)) return undefined;
	const follower = follow(live, turn);
	const reply = follower.current();
	if (!reply) {
		follower.close();
		return undefined;
	}
	// The spoken version names the language only once it is written (`writer.ts`),
	// so guess it from the question and what the reply said so far, and load that
	// one model now: the load runs while the first block is written.
	const guess = guessLanguage(
		`${userTextBeforeReply(live.session.messages as unknown as AgentMessage[], turn)} ${reply.text}`
	);
	let warmed = ttsModelFor(guess);
	warmModels(TTS_BASE_URL, [warmed]);
	const file = await store.open(chat, turn);
	// Forgotten while it loaded: no file is kept, and no job reads it.
	if (forgotten.has(chat)) {
		await file.fail();
		return undefined;
	}
	const voices = new Map<string, Promise<Voice | undefined>>();
	const voice = (lang: string) => {
		if (!voices.has(lang)) voices.set(lang, voiceFor(voicesDir, lang));
		return voices.get(lang)!;
	};
	const job = new SpeechJob(
		{
			write,
			speak: async function* (text, lang, signal) {
				yield* speak(TTS_BASE_URL, { text, lang, voice: await voice(lang), signal });
			},
			encoder: (onData) => new OggEncoder(onData),
			// The writer may name a language the guess got wrong: load its model right
			// away too, so the first `speak()` does not wait for a cold start.
			onLanguageNamed: (lang) => {
				const model = ttsModelFor(lang);
				if (model === warmed) return;
				warmed = model;
				warmModels(TTS_BASE_URL, [model]);
			}
		},
		follower,
		file.write
	);
	const key = `${chat}:${turn}`;
	jobs.set(key, job);
	job.result
		.then(
			(spoken) => file.finish(spoken),
			(err: Error) => {
				// A deleted chat stops its reading; anything else is worth knowing about.
				if (err.message !== 'Stopped') console.error(`Failed to read ${key} aloud`, err);
				return file.fail();
			}
		)
		// Not kept is not fatal: the reply is read again when asked.
		.catch((err) => console.error(`Failed to keep the audio of ${key}`, err))
		.finally(() => {
			if (jobs.get(key) === job) jobs.delete(key);
		});
	return job;
}

const starting = new Map<string, Promise<SpeechJob | undefined>>();

/**
 * A reply's audio: kept, when it was read to the end; else the job reading
 * it, started if none is. Undefined when the chat or the reply is gone.
 */
export async function speechOf(
	chat: string,
	turn: number
): Promise<{ kept: KeptSpeech } | { job: SpeechJob } | undefined> {
	const key = `${chat}:${turn}`;
	const running = jobs.get(key);
	if (running) return { job: running };
	const kept = await store.kept(chat, turn);
	if (kept) return { kept };
	let job = starting.get(key);
	if (!job) {
		job = start(chat, turn).finally(() => starting.delete(key));
		starting.set(key, job);
	}
	const started = await job;
	return started && { job: started };
}

/** A deleted chat's replies stop being read, and their audio goes. */
export async function forgetSpeech(chat: string): Promise<void> {
	forgotten.add(chat);
	const prefix = `${chat}:`;
	// A job still being started is not in `jobs` yet: wait for it, so the store is dropped after it settles.
	await Promise.allSettled(
		[...starting].filter(([key]) => key.startsWith(prefix)).map(([, job]) => job)
	);
	for (const [key, job] of jobs) if (key.startsWith(prefix)) job.cancel();
	await Promise.allSettled(
		[...jobs].filter(([key]) => key.startsWith(prefix)).map(([, job]) => job.result)
	);
	await store.forget(chat);
}
