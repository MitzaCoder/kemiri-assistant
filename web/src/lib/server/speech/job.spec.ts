import { describe, expect, it, vi } from 'vitest';
import type { ReplyState } from './follow';
import { SpeechJob, type Follower, type JobDeps } from './job';

/** A reply that changes when the test says so. */
function reply(first: ReplyState) {
	let state: ReplyState | undefined = first;
	let changed: (() => void) | undefined;
	let fresh = false;
	const follower: Follower = {
		current: () => {
			fresh = false;
			return state;
		},
		changed: () => (fresh ? Promise.resolve() : new Promise<void>((r) => (changed = r))),
		close: vi.fn()
	};
	return {
		follower,
		set(next: ReplyState | undefined) {
			state = next;
			fresh = true;
			changed?.();
		}
	};
}

const done = (text: string): ReplyState => ({ text, final: text.length, done: true });

/** Deps that "read" text as its bytes and pass PCM through as the encoded audio. */
function deps(overrides: Partial<JobDeps> = {}) {
	const spoken: { text: string; lang: string }[] = [];
	const ended = vi.fn(async () => {});
	const killed = vi.fn();
	const value: JobDeps = {
		write: async function* (block, _before, lang) {
			yield {
				text: block.markdown.replace(/\*/g, ''),
				lang: lang ?? 'ro',
				plain: false,
				full: true
			};
		},
		speak: async function* (text, lang) {
			spoken.push({ text, lang });
			yield Buffer.from(text);
		},
		encoder: (onData) => ({
			write: async (pcm) => {
				// Pauses are zeros; the test only looks at the speech.
				if (pcm.some((b) => b !== 0)) onData(pcm);
			},
			end: ended,
			kill: killed
		}),
		...overrides
	};
	return { value, spoken, ended, killed };
}

describe('SpeechJob', () => {
	it('reads a finished reply block by block, sentence by sentence, in its language', async () => {
		const { follower } = reply(done('Bună! Ce **faci**?\n\nE soare.'));
		const d = deps();
		const sink = vi.fn();
		const job = new SpeechJob(d.value, follower, sink);
		expect(await job.result).toEqual({ lang: 'ro', text: 'Bună! Ce faci?\n\nE soare.', plain: 0 });
		expect(d.spoken).toEqual([
			{ text: 'Bună!', lang: 'ro' },
			{ text: 'Ce faci?', lang: 'ro' },
			{ text: 'E soare.', lang: 'ro' }
		]);
		expect(sink.mock.calls.map(([c]) => String(c))).toEqual(['Bună!', 'Ce faci?', 'E soare.']);
		expect(d.ended).toHaveBeenCalled();
		expect(follower.close).toHaveBeenCalled();
	});

	it('names the reply’s language once, as the writer first says it', async () => {
		const { follower } = reply(done('Unu.\n\nDoi.'));
		const onLanguageNamed = vi.fn();
		const d = deps({ onLanguageNamed });
		expect(await new SpeechJob(d.value, follower, () => {}).result).toEqual({
			lang: 'ro',
			text: 'Unu.\n\nDoi.',
			plain: 0
		});
		expect(onLanguageNamed.mock.calls).toEqual([['ro']]);
	});

	it('reads a reply while it is written, a block once it is finished', async () => {
		const r = reply({ text: 'Mă uit la vreme.\n\nE so', final: 0, done: false });
		const d = deps();
		const job = new SpeechJob(d.value, r.follower, () => {});
		await vi.waitFor(() => expect(d.spoken.map((s) => s.text)).toEqual(['Mă uit la vreme.']));
		r.set(done('Mă uit la vreme.\n\nE soare.'));
		await job.result;
		expect(d.spoken.map((s) => s.text)).toEqual(['Mă uit la vreme.', 'E soare.']);
	});

	it('gives a listener what was made so far, then the rest, then the end', async () => {
		const r = reply({ text: 'Unu.\n\nDoi', final: 0, done: false });
		const job = new SpeechJob(deps().value, r.follower, () => {});
		await vi.waitFor(() => expect(job.size).toBeGreaterThan(0));
		const heard: (string | null)[] = [];
		job.listen((chunk) => heard.push(chunk && String(chunk)));
		r.set(done('Unu.\n\nDoi.'));
		await job.result;
		expect(heard).toEqual(['Unu.', 'Doi.', null]);
		// Once done, a new listener gets it all at once.
		const late: (string | null)[] = [];
		job.listen((chunk) => late.push(chunk && String(chunk)));
		expect(late).toEqual(['Unu.', 'Doi.', null]);
	});

	it('fails when the reply is gone, and tells its listeners', async () => {
		const r = reply({ text: 'Unu.\n\nDoi', final: 0, done: false });
		const d = deps();
		const job = new SpeechJob(d.value, r.follower, () => {});
		const errors: (Error | undefined)[] = [];
		job.listen((chunk, err) => chunk === null && errors.push(err));
		await vi.waitFor(() => expect(job.size).toBeGreaterThan(0));
		r.set(undefined);
		await expect(job.result).rejects.toThrow('The reply is gone.');
		expect(errors).toHaveLength(1);
		expect(d.killed).toHaveBeenCalled();
	});

	it('stops when cancelled', async () => {
		const r = reply({ text: 'Unu.\n\nDoi', final: 0, done: false });
		const job = new SpeechJob(deps().value, r.follower, () => {});
		await vi.waitFor(() => expect(job.size).toBeGreaterThan(0));
		job.cancel();
		await expect(job.result).rejects.toThrow('Stopped');
		expect(job.done).toBe(true);
	});

	it('counts the blocks read without the model', async () => {
		const { follower } = reply(done('Unu.\n\nDoi.'));
		const d = deps({
			write: async function* (block) {
				yield { text: block.markdown, lang: 'en', plain: true, full: true };
			}
		});
		expect((await new SpeechJob(d.value, follower, () => {}).result).plain).toBe(2);
	});
});
