import { beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * `speechOf`: which TTS model a reply warms, and the forget race, where the
 * delete lands while a reply's audio is being looked up or loaded. No job may
 * be left reading a deleted chat.
 */
const h = vi.hoisted(() => {
	const state: { onLanguageNamed: ((lang: string) => void) | undefined } = {
		onLanguageNamed: undefined
	};
	class FakeJob {
		readonly result: Promise<{ lang: string; text: string; plain: number }>;
		cancel = vi.fn();
		constructor(deps: { onLanguageNamed?: (lang: string) => void } = {}) {
			this.result = Promise.resolve({ lang: 'en', text: '', plain: 0 });
			state.onLanguageNamed = deps.onLanguageNamed;
		}
	}
	return {
		FakeJob,
		state,
		getSession: vi.fn(),
		replyState: vi.fn(),
		guessLanguage: vi.fn(),
		warmModels: vi.fn(),
		open: vi.fn(),
		forget: vi.fn()
	};
});

vi.mock('$app/env/private', () => ({ TTS_BASE_URL: 'http://tts' }));
vi.mock('#lib/server/llama-swap', () => ({ warmModels: h.warmModels, warmModel: vi.fn() }));
vi.mock('#lib/server/pi/box', () => ({ agentDir: '/tmp/agent', chatsDir: '/tmp/chats' }));
vi.mock('#lib/server/pi/runtime', () => ({
	getModelRuntime: async () => ({}),
	modelFor: () => ({})
}));
vi.mock('#lib/server/pi/sessions', () => ({ getSession: h.getSession }));
vi.mock('./encoder', () => ({
	OggEncoder: class {
		write = async () => {};
		end = async () => {};
		kill = () => {};
	}
}));
vi.mock('./follow', () => ({ replyState: h.replyState }));
vi.mock('./writer', () => ({ createWriter: () => () => {}, guessLanguage: h.guessLanguage }));
vi.mock('./tts', () => ({
	speak: () => {},
	voiceFor: async () => undefined,
	ttsModelFor: (lang: string) => (lang === 'en' ? 'breeze-tts-2' : 'omnivoice')
}));
vi.mock('./store', () => ({
	SpeechStore: class {
		open = h.open;
		forget = h.forget;
		kept = async () => undefined;
	}
}));
vi.mock('./job', () => ({ SpeechJob: h.FakeJob }));

const { speechOf, forgetSpeech } = await import('./index');

const fakeLive = (messages: unknown[] = []) => ({
	watch: () => () => {},
	session: { state: {}, messages, isStreaming: false }
});

const user = (text: string, timestamp = 1) => ({ role: 'user', content: text, timestamp });
const assistant = (timestamp = 3) => ({ role: 'assistant', content: [], timestamp });

beforeEach(() => {
	h.state.onLanguageNamed = undefined;
	h.getSession.mockReset();
	h.replyState.mockReset().mockReturnValue({ done: true, final: 3, text: 'hi' });
	h.guessLanguage.mockReset();
	h.warmModels.mockReset();
	h.open.mockReset().mockResolvedValue({ write: vi.fn(), finish: vi.fn(), fail: vi.fn() });
	h.forget.mockReset().mockResolvedValue(undefined);
});

describe('a chat forgotten while a reply is starting to be read', () => {
	it('never starts a job when the forget lands before the load', async () => {
		h.getSession.mockResolvedValue(fakeLive());

		const speaking = speechOf('chat-forget-before', 3);
		const forgotten = forgetSpeech('chat-forget-before');

		await forgotten;
		await expect(speaking).resolves.toBeUndefined();
		expect(h.forget).toHaveBeenCalledWith('chat-forget-before');
	});

	it('never starts a job when the forget lands while it loads', async () => {
		let release!: (live: unknown) => void;
		h.getSession.mockReturnValue(new Promise((resolve) => (release = resolve)));

		const speaking = speechOf('chat-forget-during', 3);
		// Let `speechOf` get past its store lookup and into `starting`.
		await Promise.resolve();
		const forgotten = forgetSpeech('chat-forget-during');
		release(fakeLive());

		await forgotten;
		await expect(speaking).resolves.toBeUndefined();
		expect(h.open).not.toHaveBeenCalled();
	});

	it('drops the file it opened when the forget lands just after', async () => {
		let releaseOpen!: (file: unknown) => void;
		h.open.mockReturnValue(new Promise((resolve) => (releaseOpen = resolve)));
		h.getSession.mockResolvedValue(fakeLive());
		const fail = vi.fn(async () => {});

		const speaking = speechOf('chat-forget-open', 3);
		// Past the store lookup, through the loaded session, onto the open.
		await Promise.resolve();
		await Promise.resolve();
		const forgotten = forgetSpeech('chat-forget-open');
		releaseOpen({ write: vi.fn(), finish: vi.fn(), fail });

		await forgotten;
		await expect(speaking).resolves.toBeUndefined();
		expect(fail).toHaveBeenCalled();
	});
});

describe('warming the model a reply is read with', () => {
	it('warms the model of the language guessed from the question and the reply', async () => {
		h.getSession.mockResolvedValue(fakeLive([user('Ai mesaje noi?'), assistant(3)]));
		h.replyState.mockReturnValue({ done: false, final: 0, text: 'Da, trei.' });
		h.guessLanguage.mockReturnValue('ro');

		await speechOf('chat-guess-ro', 3);

		expect(h.guessLanguage).toHaveBeenCalledWith('Ai mesaje noi? Da, trei.');
		expect(h.warmModels.mock.calls).toEqual([['http://tts', ['omnivoice']]]);
	});

	it('warms Breeze when the guess is English', async () => {
		h.getSession.mockResolvedValue(fakeLive([user('Any news?'), assistant(3)]));
		h.replyState.mockReturnValue({ done: false, final: 0, text: 'Three.' });
		h.guessLanguage.mockReturnValue('en');

		await speechOf('chat-guess-en', 3);

		expect(h.warmModels.mock.calls).toEqual([['http://tts', ['breeze-tts-2']]]);
	});

	it('warms the model the writer names when the guess got it wrong', async () => {
		h.getSession.mockResolvedValue(fakeLive([user('Any news?'), assistant(3)]));
		h.replyState.mockReturnValue({ done: false, final: 0, text: 'Three.' });
		h.guessLanguage.mockReturnValue('en');
		await speechOf('chat-named-other', 3);

		// The writer named Romanian once it had written the first block.
		h.state.onLanguageNamed?.('ro');

		expect(h.warmModels.mock.calls).toEqual([
			['http://tts', ['breeze-tts-2']],
			['http://tts', ['omnivoice']]
		]);
	});

	it('warms nothing more when the named language is the same model', async () => {
		h.getSession.mockResolvedValue(fakeLive([user('Ai mesaje?'), assistant(3)]));
		h.replyState.mockReturnValue({ done: false, final: 0, text: 'Da.' });
		h.guessLanguage.mockReturnValue('ro');
		await speechOf('chat-named-same', 3);

		// French is a different language but the same OmniVoice model.
		h.state.onLanguageNamed?.('fr');

		expect(h.warmModels.mock.calls).toEqual([['http://tts', ['omnivoice']]]);
	});
});
