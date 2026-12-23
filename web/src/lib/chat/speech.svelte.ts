import { offline } from '#lib/offline/store.svelte';
import { keepSpeech, keptSpeech, speechPath, trimSpeech } from '#lib/offline/speech';

/**
 * Replies read aloud (see "Speech" in the README): one player for the
 * app, so a reply started in one chat stops when another starts. The audio
 * is the server's stream while the reply is read, so it plays from the
 * first sentence, even of a reply still being written; once the server
 * kept it whole, it is kept here too, for replay offline.
 */

export type SpeechStatus = 'idle' | 'loading' | 'playing' | 'paused' | 'error';

/** Speeds the speed button goes through, in order. */
export const SPEEDS = [1, 1.25, 1.5, 1.75, 2, 0.75] as const;
const SPEED_KEY = 'kemiri-assistant.speech.rate';

/** How long to keep asking the server for a reply's whole audio after it started. */
const KEEP_FOR_MS = 15 * 60_000;

const keyOf = (chat: string, turn: number) => speechPath(chat, turn);

class SpeechPlayer {
	/** The reply playing or paused. */
	current = $state<{ chat: string; turn: number }>();
	status = $state<SpeechStatus>('idle');
	rate = $state<number>(1);
	/** Replies kept for offline, by `speechPath`. */
	kept = $state.raw<ReadonlySet<string>>(new Set());

	private audio: HTMLAudioElement | undefined;
	private keeping = new Map<string, AbortController>();
	private started = false;

	private start() {
		if (this.started || typeof window === 'undefined') return;
		this.started = true;
		const saved = Number(localStorage.getItem(SPEED_KEY));
		if ((SPEEDS as readonly number[]).includes(saved)) this.rate = saved;
		void keptSpeech().then((kept) => (this.kept = kept));
		const session = navigator.mediaSession;
		session?.setActionHandler('play', () => this.resume());
		session?.setActionHandler('pause', () => this.pause());
		session?.setActionHandler('stop', () => this.stop());
	}

	/** Loads what is kept; call once on the page. */
	init() {
		this.start();
	}

	is(chat: string, turn: number) {
		return this.current?.chat === chat && this.current.turn === turn;
	}

	isKept(chat: string, turn: number) {
		return this.kept.has(keyOf(chat, turn));
	}

	/** Plays a reply from its start; `title` names it on the lock screen and media keys. */
	play(chat: string, turn: number, title?: string) {
		this.start();
		this.stop();
		const audio = new Audio(speechPath(chat, turn));
		audio.preload = 'auto';
		audio.playbackRate = this.rate;
		audio.preservesPitch = true;
		this.audio = audio;
		this.current = { chat, turn };
		this.status = 'loading';
		const mine = () => this.audio === audio;
		audio.addEventListener('playing', () => mine() && (this.status = 'playing'));
		audio.addEventListener('waiting', () => mine() && (this.status = 'loading'));
		audio.addEventListener('pause', () => {
			if (mine() && this.status !== 'idle' && !audio.ended) this.status = 'paused';
		});
		audio.addEventListener('ended', () => mine() && this.finish());
		audio.addEventListener('error', () => {
			if (!mine()) return;
			this.status = 'error';
			this.release();
		});
		if (navigator.mediaSession && typeof MediaMetadata !== 'undefined')
			navigator.mediaSession.metadata = new MediaMetadata({
				title: title || 'Kemiri Assistant',
				artist: offline.assistantName
			});
		audio.play().catch(() => {
			if (mine()) this.status = 'error';
		});
		this.keep(chat, turn);
	}

	/** Plays, pauses or resumes a reply, as its button does. */
	toggle(chat: string, turn: number, title?: string) {
		if (!this.is(chat, turn) || this.status === 'idle' || this.status === 'error')
			this.play(chat, turn, title);
		else if (this.status === 'paused') this.resume();
		else this.pause();
	}

	pause() {
		this.audio?.pause();
	}

	resume() {
		if (this.audio) void this.audio.play().catch(() => (this.status = 'error'));
	}

	/** Stops reading, as dictation does: the reply starts over when played again. */
	stop() {
		if (!this.audio) return;
		this.status = 'idle';
		this.release();
		this.current = undefined;
	}

	/** The next speed; the one playing changes at once. */
	nextRate() {
		const at = SPEEDS.indexOf(this.rate as (typeof SPEEDS)[number]);
		this.rate = SPEEDS[(at + 1) % SPEEDS.length];
		localStorage.setItem(SPEED_KEY, String(this.rate));
		if (this.audio) this.audio.playbackRate = this.rate;
	}

	/** The offline store let go of every chat but `chats`: their replies' audio goes too. */
	async trim(chats: ReadonlySet<string>) {
		this.kept = await trimSpeech(chats);
	}

	private finish() {
		this.status = 'idle';
		this.release();
		this.current = undefined;
	}

	private release() {
		const audio = this.audio;
		this.audio = undefined;
		if (!audio) return;
		audio.pause();
		// Closes the stream; the server still reads the reply to the end and keeps it.
		audio.removeAttribute('src');
		audio.load();
		if (navigator.mediaSession) navigator.mediaSession.metadata = null;
	}

	/** Keeps the reply's audio for offline once the server has it whole, played to the end or not. */
	private keep(chat: string, turn: number) {
		const key = keyOf(chat, turn);
		if (this.kept.has(key) || this.keeping.has(key)) return;
		const abort = new AbortController();
		this.keeping.set(key, abort);
		const timer = setTimeout(() => abort.abort(), KEEP_FOR_MS);
		void keepSpeech(chat, turn, { signal: abort.signal })
			.then((kept) => {
				if (kept) this.kept = new Set([...this.kept, key]);
			})
			.catch(() => {})
			.finally(() => {
				clearTimeout(timer);
				this.keeping.delete(key);
			});
	}
}

export const speech = new SpeechPlayer();
