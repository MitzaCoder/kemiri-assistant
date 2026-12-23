import { describe, expect, it } from 'vitest';
import type { Api, Model } from '@earendil-works/pi-ai';
import { NO_MODEL, resolveDefaults, resolveUse } from './defaults';

const model = (provider: string, id: string, reasoning = true) =>
	({ provider, id, reasoning }) as Model<Api>;

const saved = model('llama-swap', 'gemma');
const plain = model('llama-swap', 'plain', false);

describe('resolveDefaults', () => {
	it('uses the saved model and effort', () => {
		expect(
			resolveDefaults([saved], {
				provider: 'llama-swap',
				id: 'gemma',
				thinkingLevel: 'high'
			})
		).toEqual({
			defaultModel: { provider: 'llama-swap', id: 'gemma' },
			defaultThinkingLevel: 'high'
		});
	});

	it('falls back to the first allowed model, and to none when the box allows none', () => {
		const gone = { provider: 'llama-swap', id: 'gone' };
		expect(resolveDefaults([saved], gone).defaultModel).toEqual({
			provider: 'llama-swap',
			id: 'gemma'
		});
		expect(resolveDefaults([], gone)).toEqual({
			defaultModel: NO_MODEL,
			defaultThinkingLevel: 'medium'
		});
	});

	it('keeps the effort to what the model has', () => {
		const settings = { provider: 'llama-swap', id: 'plain', thinkingLevel: 'high' } as const;
		expect(resolveDefaults([plain], settings).defaultThinkingLevel).toBe('off');
		// Models without a mapping for xhigh and max stop at high.
		expect(
			resolveDefaults([saved], { ...settings, id: 'gemma', thinkingLevel: 'max' })
				.defaultThinkingLevel
		).toBe('high');
	});

	it('defaults the effort to medium', () => {
		expect(resolveDefaults([saved], {}).defaultThinkingLevel).toBe('medium');
	});
});

describe('resolveUse', () => {
	const chats = {
		defaultModel: { provider: 'llama-swap', id: 'gemma' },
		defaultThinkingLevel: 'high'
	} as const;
	const none = { model: null, thinkingLevel: null };

	it('follows the chats when nothing is picked, or triage and drafts at a low effort', () => {
		expect(resolveUse([saved], chats, 'tasks', none)).toEqual({
			...none,
			runs: { model: chats.defaultModel, thinkingLevel: 'high' },
			unavailable: false
		});
		expect(resolveUse([saved], chats, 'guard', none).runs).toEqual({
			model: chats.defaultModel,
			thinkingLevel: 'off'
		});
		expect(resolveUse([saved], chats, 'drafts', none).runs.thinkingLevel).toBe('low');
	});

	it('uses what is picked, the effort fitted to the model', () => {
		const choice = {
			model: { provider: 'llama-swap', id: 'plain' },
			thinkingLevel: 'max'
		} as const;
		expect(resolveUse([saved, plain], chats, 'triage', choice)).toEqual({
			...choice,
			runs: { model: choice.model, thinkingLevel: 'off' },
			unavailable: false
		});
		expect(
			resolveUse([saved], chats, 'triage', { model: null, thinkingLevel: 'minimal' }).runs
		).toEqual({ model: chats.defaultModel, thinkingLevel: 'minimal' });
	});

	it('keeps off for the parts that switch thinking off themselves, not for the others', () => {
		const reasoner = {
			...model('local', 'reasoner'),
			thinkingLevelMap: { off: null, minimal: null, low: 'low', medium: 'medium', xhigh: 'xhigh' }
		} as Model<Api>;
		const off = { model: null, thinkingLevel: 'off' } as const;
		const onReasoner = { ...chats, defaultModel: { provider: 'local', id: 'reasoner' } };
		expect(resolveUse([reasoner], onReasoner, 'guard', off).runs.thinkingLevel).toBe('off');
		expect(resolveUse([reasoner], onReasoner, 'speech', off).runs.thinkingLevel).toBe('off');
		expect(resolveUse([reasoner], onReasoner, 'triage', off).runs.thinkingLevel).toBe('low');
	});

	it('runs the chats’ model in place of one the box no longer allows, and says so', () => {
		const gone = { model: { provider: 'llama-swap', id: 'gone' }, thinkingLevel: null };
		expect(resolveUse([saved], chats, 'checkins', gone)).toEqual({
			...gone,
			runs: { model: chats.defaultModel, thinkingLevel: 'high' },
			unavailable: true
		});
	});
});
