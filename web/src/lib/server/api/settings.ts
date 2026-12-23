import { validAssistantName, DEFAULT_ASSISTANT_NAME } from '#lib/pi/assistant-name';
import { error } from '@sveltejs/kit';
import * as v from 'valibot';
import type { ModelUse } from '#lib/pi/uses';
import { findModel, getSettings, updateSettings } from '#lib/server/pi/runtime';
import { Conflict } from '#lib/server/sync/conflict';
import { merge3 } from '#lib/sync/merge';
import type { Settings } from '#lib/pi/types';
import { ModelRef, ThinkingLevel } from './chat';

/**
 * Settings actions shared by the browser's remote functions
 * (`#lib/settings.remote`) and the JSON API (`src/routes/api/settings`).
 */

/** A part's choice: what it names changes, and `null` goes back to following the chats'. */
const ModelChoicePatch = v.object({
	model: v.optional(v.nullable(ModelRef)),
	thinkingLevel: v.optional(v.nullable(ThinkingLevel))
});

export const SettingsPatch = v.object({
	assistantName: v.optional(v.pipe(v.string(), v.check(validAssistantName))),
	defaultModel: v.optional(ModelRef),
	defaultThinkingLevel: v.optional(ThinkingLevel),
	uses: v.optional(
		v.partial(
			v.object({
				tasks: ModelChoicePatch,
				checkins: ModelChoicePatch,
				triage: ModelChoicePatch,
				drafts: ModelChoicePatch,
				guard: ModelChoicePatch,
				speech: ModelChoicePatch,
				subagents: ModelChoicePatch
			} satisfies Record<ModelUse, typeof ModelChoicePatch>)
		)
	)
});

type Patch = v.InferOutput<typeof SettingsPatch>;

/** A patch's values by where they are: `defaultModel`, `uses.triage.model`, … */
function flat(patch: Patch): Record<string, unknown> {
	const out: Record<string, unknown> = {};
	if (patch.assistantName !== undefined) out.assistantName = patch.assistantName;
	if (patch.defaultModel !== undefined) out.defaultModel = patch.defaultModel;
	if (patch.defaultThinkingLevel !== undefined)
		out.defaultThinkingLevel = patch.defaultThinkingLevel;
	for (const [use, choice] of Object.entries(patch.uses ?? {}))
		for (const [key, value] of Object.entries(choice ?? {}))
			if (value !== undefined) out[`uses.${use}.${key}`] = value;
	return out;
}

/** The settings as a patch would name them: the chats' model and effort, and each part's pick (`null` follows). */
function flatSettings(settings: Settings): Record<string, unknown> {
	const out: Record<string, unknown> = {
		assistantName: settings.assistantName ?? DEFAULT_ASSISTANT_NAME,
		defaultModel: settings.defaultModel,
		defaultThinkingLevel: settings.defaultThinkingLevel
	};
	for (const [use, info] of Object.entries(settings.uses)) {
		out[`uses.${use}.model`] = info.model ?? null;
		out[`uses.${use}.thinkingLevel`] = info.thinkingLevel ?? null;
	}
	return out;
}

/**
 * Saves what the patch names and returns all settings. `base`, the values
 * a device saw when the user changed them offline: one changed elsewhere
 * since, to another value, is a `Conflict`.
 */
export async function update(patch: Patch, base?: Patch) {
	if (base) {
		const current = await getSettings();
		const { conflicts } = merge3(flat(base), flat(patch), flatSettings(current));
		if (conflicts.length)
			throw new Conflict('The settings were changed elsewhere.', current, conflicts);
	}
	const picked = [patch.defaultModel, ...Object.values(patch.uses ?? {}).map((x) => x?.model)];
	for (const model of picked) {
		if (model && !(await findModel(model))) {
			error(400, `Unknown model ${model.provider}/${model.id}`);
		}
	}
	return updateSettings(patch);
}
