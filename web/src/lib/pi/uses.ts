import { DEFAULT_ASSISTANT_NAME } from './assistant-name';
import type { ChatDefaults, ModelInfo, ModelRef, Settings, ThinkingLevel } from './types';

/**
 * The parts of the app besides chats that run a model, each with its own
 * choice in Settings → Models. Chats keep theirs in the box's settings.json.
 */
export const MODEL_USES = [
	'tasks',
	'checkins',
	'triage',
	'drafts',
	'guard',
	'speech',
	'subagents'
] as const;
export type ModelUse = (typeof MODEL_USES)[number];

/**
 * The effort a part runs with when none is picked, if not the chats'.
 * Triage and drafts read notifications, which a low effort does well
 * enough and much faster; they run as agent sessions, and the chat models
 * have no `off` there. A draft is waited for, and so is every command
 * check (`guard`), which needs no thinking at all, and every reply read
 * aloud (`speech`, see `#lib/server/speech`). Subagents run in the
 * background, several at once, on the same server as the chat; medium
 * keeps a child on its job (at low they gave up early) and the server
 * decodes them together. The user can change it in Settings, and a task
 * may still pick its own level.
 */
export const DEFAULT_USE_EFFORT: Partial<Record<ModelUse, ThinkingLevel>> = {
	triage: 'low',
	drafts: 'low',
	guard: 'off',
	speech: 'off',
	subagents: 'medium'
};

/**
 * The parts that call the model directly and turn `off` into
 * `chat_template_kwargs.enable_thinking: false` themselves, so `off` is open
 * to them on any reasoning model, even one whose `thinkingLevelMap` has no
 * `off` (pi would fit `off` to `low` for those).
 */
export const OFF_USES: readonly ModelUse[] = ['guard', 'speech'];

/** The efforts a part can pick on a model: its own, and `off` where the part does it itself. */
export function levelsFor(use: ModelUse, levels: ThinkingLevel[]): ThinkingLevel[] {
	return OFF_USES.includes(use) && levels.length && !levels.includes('off')
		? ['off', ...levels]
		: levels;
}

/** A part's choice as saved: `null` follows the chats' (or `DEFAULT_USE_EFFORT`). */
export interface ModelChoice {
	model: ModelRef | null;
	thinkingLevel: ThinkingLevel | null;
}

/** A part's choice, and what it runs with. */
export interface ModelUseInfo extends ModelChoice {
	/** The model it runs with: the one picked, or the chats' when none is or it is gone. */
	runs: { model: ModelRef; thinkingLevel: ThinkingLevel };
	/** The picked model is no longer allowed, so the chats' runs in its place. */
	unavailable: boolean;
}

/** A change to Settings → Models, as `PATCH /api/settings` takes it: only what it names changes. */
export type SettingsPatch = Partial<ChatDefaults> & {
	assistantName?: string;
	uses?: Partial<Record<ModelUse, Partial<ModelChoice>>>;
};

const ORDER: ThinkingLevel[] = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];

/** The level the model has closest to `level`, up first, as the server fits it (pi's `clampThinkingLevel`). */
export function fitLevel(levels: ThinkingLevel[], level: ThinkingLevel): ThinkingLevel {
	if (!levels.length || levels.includes(level)) return level;
	const at = ORDER.indexOf(level);
	const up = ORDER.slice(at).find((x) => levels.includes(x));
	return (
		up ??
		ORDER.slice(0, at)
			.reverse()
			.find((x) => levels.includes(x)) ??
		levels[0]
	);
}

/**
 * The settings as they will be once `patch` is saved, near enough to show
 * meanwhile (the page while it saves, the browser's copy while it waits
 * offline). `models` are the ones the box allows.
 */
export function patchedSettings<S extends Settings>(
	s: S,
	patch: SettingsPatch,
	models: ModelInfo[]
): S {
	const find = (ref: ModelRef | null | undefined) =>
		ref ? models.find((x) => x.provider === ref.provider && x.id === ref.id) : undefined;
	// The model a part follows when none is picked: the chats'.
	const followed = (chats: ChatDefaults): ModelRef => chats.defaultModel;
	const { uses: changes, ...chats } = patch;
	const next = { ...s, ...chats, uses: { ...s.uses } };
	for (const [use, change] of Object.entries(changes ?? {}) as [ModelUse, ModelChoice][]) {
		const choice = { ...s.uses[use], ...change };
		const model = choice.model ?? followed(next);
		next.uses[use] = {
			...choice,
			runs: {
				model,
				thinkingLevel: fitLevel(
					levelsFor(use, find(model)?.thinkingLevels ?? []),
					choice.thinkingLevel ?? DEFAULT_USE_EFFORT[use] ?? next.defaultThinkingLevel
				)
			},
			unavailable: false
		};
	}
	return next;
}

/** What the settings `patch` names are in `s`, for `base`: a change made offline names what it changed from. */
export function settingsBase(patch: SettingsPatch, s: Settings): SettingsPatch {
	const base: SettingsPatch = {};
	if (patch.assistantName !== undefined)
		base.assistantName = s.assistantName ?? DEFAULT_ASSISTANT_NAME;
	if (patch.defaultModel !== undefined) base.defaultModel = s.defaultModel;
	if (patch.defaultThinkingLevel !== undefined) base.defaultThinkingLevel = s.defaultThinkingLevel;
	for (const [use, change] of Object.entries(patch.uses ?? {}) as [ModelUse, ModelChoice][]) {
		const was: Partial<ModelChoice> = {};
		if ('model' in change) was.model = s.uses[use]?.model ?? null;
		if ('thinkingLevel' in change) was.thinkingLevel = s.uses[use]?.thinkingLevel ?? null;
		(base.uses ??= {})[use] = was;
	}
	return base;
}
