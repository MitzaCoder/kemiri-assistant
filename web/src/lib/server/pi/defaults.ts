import { clampThinkingLevel, type Api, type Model } from '@earendil-works/pi-ai';
import type { ChatDefaults, ModelRef, ThinkingLevel } from '#lib/pi/types';
import {
	DEFAULT_USE_EFFORT,
	OFF_USES,
	type ModelChoice,
	type ModelUse,
	type ModelUseInfo
} from '#lib/pi/uses';

/** The box allows no model: its settings.json names no provider, or none has credentials. */
export const NO_MODEL: ModelRef = { provider: '', id: '' };

const FALLBACK_THINKING_LEVEL: ThinkingLevel = 'medium';

export const sameModel = (a: ModelRef) => (b: ModelRef) =>
	a.provider === b.provider && a.id === b.id;

/**
 * The defaults new chats get from what settings.json says: the model it names
 * if the box allows it, else the first one it does. None, and new chats have
 * no model until one is configured.
 */
export function resolveDefaults(
	allowed: readonly Model<Api>[],
	saved: { provider?: string; id?: string; thinkingLevel?: ThinkingLevel }
): ChatDefaults {
	const { provider, id } = saved;
	const model =
		(provider && id ? allowed.find(sameModel({ provider, id })) : undefined) ?? allowed[0];
	const level = saved.thinkingLevel ?? FALLBACK_THINKING_LEVEL;
	if (!model) return { defaultModel: NO_MODEL, defaultThinkingLevel: level };
	return {
		defaultModel: { provider: model.provider, id: model.id },
		defaultThinkingLevel: clampThinkingLevel(model, level)
	};
}

/**
 * What a part runs with (`#lib/pi/uses`): its picked model if the box still
 * allows it, else the chats'; its picked effort, else its default or the
 * chats', fitted to the model.
 */
export function resolveUse(
	allowed: readonly Model<Api>[],
	chats: ChatDefaults,
	use: ModelUse,
	saved: ModelChoice
): ModelUseInfo {
	const picked = saved.model ? allowed.find(sameModel(saved.model)) : undefined;
	const model = picked ?? allowed.find(sameModel(chats.defaultModel));
	const level = saved.thinkingLevel ?? DEFAULT_USE_EFFORT[use] ?? chats.defaultThinkingLevel;
	return {
		...saved,
		runs: {
			model: model ? { provider: model.provider, id: model.id } : chats.defaultModel,
			thinkingLevel:
				model && !(level === 'off' && OFF_USES.includes(use) && model.reasoning)
					? clampThinkingLevel(model, level)
					: level
		},
		unavailable: Boolean(saved.model && !picked)
	};
}
