import { createWriteStream, type WriteStream } from 'node:fs';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { SpokenReply } from './job';

// Kept free of SvelteKit imports, like the apps' stores, so tests can load it alone.

/** A reply's audio kept whole, and what was read. */
export interface KeptSpeech extends SpokenReply {
	turn: number;
	/** The Ogg Opus file. */
	file: string;
	size: number;
	createdAt: number;
}

/**
 * Replies read aloud, kept for replay: `<dir>/<chat>/<turn>.ogg` and
 * `<turn>.json` beside it, written once the reply is read to the end (until
 * then the audio is `<turn>.ogg.part`). They go with the chat.
 */
export class SpeechStore {
	constructor(readonly dir: string) {}

	private paths(chat: string, turn: number) {
		const dir = path.join(this.dir, chat);
		return {
			dir,
			audio: path.join(dir, `${turn}.ogg`),
			meta: path.join(dir, `${turn}.json`)
		};
	}

	/** The reply's audio, if it was read to the end. */
	async kept(chat: string, turn: number): Promise<KeptSpeech | undefined> {
		const { audio, meta } = this.paths(chat, turn);
		try {
			const [info, saved] = await Promise.all([stat(audio), readFile(meta, 'utf8')]);
			return {
				...(JSON.parse(saved) as Omit<KeptSpeech, 'file' | 'size'>),
				file: audio,
				size: info.size
			};
		} catch {
			return undefined;
		}
	}

	/** A file to write the reply's audio to while it is read; `finish` keeps it, `fail` drops it. */
	async open(chat: string, turn: number) {
		const { dir, audio, meta } = this.paths(chat, turn);
		await mkdir(dir, { recursive: true });
		const part = `${audio}.part`;
		const out: WriteStream = createWriteStream(part);
		// A failed write (the chat deleted meanwhile) must not take the server down; `finish` reports it.
		let failed: Error | undefined;
		out.on('error', (err) => (failed ??= err));
		const closed = () =>
			new Promise<void>((resolve, reject) => {
				out.once('error', reject);
				out.end(resolve);
			});
		return {
			write: (chunk: Buffer) => void out.write(chunk),
			finish: async (spoken: SpokenReply) => {
				await closed();
				if (failed) throw failed;
				await rename(part, audio);
				const saved = { ...spoken, turn, createdAt: Date.now() };
				await writeFile(meta, JSON.stringify(saved));
			},
			fail: async () => {
				await closed().catch(() => {});
				await rm(part, { force: true });
			}
		};
	}

	/** Drops every reply of a chat. */
	async forget(chat: string): Promise<void> {
		await rm(path.join(this.dir, chat), { recursive: true, force: true });
	}
}
