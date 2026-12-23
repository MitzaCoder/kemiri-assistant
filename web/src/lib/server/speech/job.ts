import type { ReplyState } from './follow';
import { silence } from './tts';
import { blocksOf, sentencesOf, type Block, type Piece } from './writer';

// Kept free of SvelteKit imports, like the apps' stores, so tests can load it alone.

/** A reply as it changes: what it is now, and a promise for its next change. */
export interface Follower {
	current(): ReplyState | undefined;
	/** Resolves when the reply has changed since `current()` was last called. */
	changed(): Promise<void>;
	close(): void;
}

export interface Encoder {
	write(pcm: Buffer): Promise<void>;
	end(): Promise<void>;
	kill(): void;
}

export interface JobDeps {
	/** The block's spoken text, piece by piece (`createWriter`). */
	write: (
		block: Block,
		before: string,
		lang: string | undefined,
		signal: AbortSignal,
		first: boolean
	) => AsyncIterable<Piece>;
	speak: (text: string, lang: string, signal: AbortSignal) => AsyncIterable<Buffer>;
	encoder: (onData: (chunk: Buffer) => void) => Encoder;
	/** The reply's language, once the writer names it: warms its model, if not the one warmed. */
	onLanguageNamed?: (lang: string) => void;
}

/** What is kept of a reply read aloud, beside its audio. */
export interface SpokenReply {
	lang: string;
	/** What was read. */
	text: string;
	/** Blocks read as plain text, without the model. */
	plain: number;
}

/** Pauses after a clause cut at a comma, a sentence and a block, in ms. */
const CLAUSE_PAUSE = 100;
const SENTENCE_PAUSE = 250;
const BLOCK_PAUSE = 450;

/** The longest piece of text read in one request. */
const MAX_SENTENCE = 300;

type Listener = (chunk: Buffer | null, error?: Error) => void;

/**
 * One reply being read aloud: it follows the reply while it is written,
 * has each finished block written for the ear (`writer.ts`), reads it piece
 * by piece as that comes, and gives the Ogg Opus stream to whoever listens.
 * It reads to the end even when nobody listens any more, so the reply is
 * kept whole for replay.
 */
export class SpeechJob {
	private readonly chunks: Buffer[] = [];
	private readonly listeners = new Set<Listener>();
	private readonly abort = new AbortController();
	private finished: { error?: Error } | undefined;
	lang: string | undefined;
	private spoken = '';
	private plain = 0;
	/** Settles with what was read once the reply is read, or rejects. */
	readonly result: Promise<SpokenReply>;

	constructor(
		private readonly deps: JobDeps,
		private readonly follower: Follower,
		/** Each chunk of audio, as it comes: to the file kept. */
		private readonly sink: (chunk: Buffer) => void
	) {
		this.result = this.run().then(
			(spoken) => {
				this.finish();
				return spoken;
			},
			(err: Error) => {
				this.finish(err);
				throw err;
			}
		);
		// Callers that only listen still see the error; this keeps it from going unhandled.
		this.result.catch(() => {});
	}

	get done() {
		return this.finished !== undefined;
	}

	/** Bytes of audio so far. */
	get size() {
		return this.chunks.reduce((n, c) => n + c.length, 0);
	}

	/**
	 * Listens from the start: what was made so far, then each chunk, then
	 * `null` (or an error) at the end. Returns a function to stop listening.
	 */
	listen(listener: Listener): () => void {
		for (const chunk of this.chunks) listener(chunk);
		if (this.finished) {
			listener(null, this.finished.error);
			return () => {};
		}
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	}

	/** Stops reading: the chat is gone. */
	cancel() {
		this.abort.abort(new Error('Stopped'));
	}

	private emit(chunk: Buffer) {
		this.chunks.push(chunk);
		this.sink(chunk);
		for (const listener of this.listeners) listener(chunk);
	}

	private finish(error?: Error) {
		this.finished = { error };
		this.follower.close();
		for (const listener of this.listeners) listener(null, error);
		this.listeners.clear();
	}

	private async run(): Promise<SpokenReply> {
		const { signal } = this.abort;
		const aborted = new Promise<never>((_, reject) =>
			signal.addEventListener('abort', () => reject(signal.reason), { once: true })
		);
		aborted.catch(() => {});
		const encoder = this.deps.encoder((chunk) => this.emit(chunk));
		try {
			let read = 0;
			for (;;) {
				const state = this.follower.current();
				if (!state) throw new Error('The reply is gone.');
				const blocks = blocksOf(state.text, state.final);
				for (; read < blocks.length; read++) {
					signal.throwIfAborted();
					await this.read(blocks[read], encoder, read > 0, signal);
				}
				// Done, its every block is final, so all were read.
				if (state.done) break;
				await Promise.race([this.follower.changed(), aborted]);
			}
			await encoder.end();
			return { lang: this.lang ?? 'en', text: this.spoken, plain: this.plain };
		} catch (err) {
			encoder.kill();
			throw err;
		}
	}

	private async read(block: Block, encoder: Encoder, after: boolean, signal: AbortSignal) {
		const said: string[] = [];
		let plain = false;
		let pause = after ? BLOCK_PAUSE : 0;
		for await (const piece of this.deps.write(block, this.spoken, this.lang, signal, !after)) {
			if (!this.lang) {
				this.lang = piece.lang;
				this.deps.onLanguageNamed?.(piece.lang);
			}
			// The model's version failed partway: what follows reads the block again, as written.
			if (piece.plain && !plain) {
				plain = true;
				said.length = 0;
				this.plain++;
			}
			for (const sentence of sentencesOf(piece.text, MAX_SENTENCE)) {
				if (pause) await encoder.write(silence(pause));
				for await (const pcm of this.deps.speak(sentence, this.lang, signal))
					await encoder.write(pcm);
				pause = SENTENCE_PAUSE;
			}
			said.push(piece.text);
			pause = piece.full ? SENTENCE_PAUSE : CLAUSE_PAUSE;
		}
		if (said.length) {
			const text = said.join(' ');
			this.spoken = this.spoken ? `${this.spoken}\n\n${text}` : text;
		}
	}
}
