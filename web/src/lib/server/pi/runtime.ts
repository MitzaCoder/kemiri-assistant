import { assistantName, setAssistantName } from './assistant-name';
import { realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { agentDir, cwd, modelUsesFile } from './box';
import {
	createAgentSession,
	ModelRuntime,
	SessionManager,
	SettingsManager
} from '@earendil-works/pi-coding-agent';
import { getSupportedThinkingLevels, type Api, type Model } from '@earendil-works/pi-ai';
import type {
	ChatDefaults,
	ModelCatalog,
	ModelInfo,
	ModelRef,
	Settings,
	ThinkingLevel
} from '#lib/pi/types';
import { MODEL_USES, type ModelChoice, type ModelUse } from '#lib/pi/uses';
import { TIME_ZONE } from '#lib/tasks/schedule';
import { resolveDefaults, resolveUse, sameModel } from './defaults';
import { allowedModels } from './fences';
import { modelUseStore } from './uses';

export { agentDir, cwd };

export const settings = () => SettingsManager.create(agentDir, agentDir);

// Survive Vite HMR in dev: module state is re-created, globalThis is not.
const store = globalThis as typeof globalThis & {
	__kemiriAssistantModelRuntime?: Promise<ModelRuntime>;
	__kemiriAssistantModelsVersion?: Promise<string>;
	__kemiriAssistantModelsRefresh?: Promise<unknown>;
	__kemiriAssistantExtensionProviders?: Promise<void>;
};

const modelsPath = path.join(agentDir, 'models.json');

/**
 * Identifies the current models.json. It is a home-manager symlink into the
 * Nix store, so a switch changes the resolved path rather than the mtime.
 */
async function modelsVersion(): Promise<string> {
	try {
		const file = await realpath(modelsPath);
		const { mtimeMs, size } = await stat(file);
		return `${file}:${mtimeMs}:${size}`;
	} catch {
		return 'missing';
	}
}

/**
 * One shared runtime, backed by the box's auth.json and models.json.
 * Reloads models.json when it changes, so edits don't need a server restart.
 */
export async function getModelRuntime(): Promise<ModelRuntime> {
	if (!store.__kemiriAssistantModelRuntime) {
		store.__kemiriAssistantModelsVersion = modelsVersion();
		store.__kemiriAssistantModelRuntime = ModelRuntime.create({
			authPath: path.join(agentDir, 'auth.json'),
			modelsPath
		});
		return store.__kemiriAssistantModelRuntime;
	}

	const runtime = await store.__kemiriAssistantModelRuntime;
	const [known, current] = await Promise.all([
		store.__kemiriAssistantModelsVersion,
		modelsVersion()
	]);
	if (known !== current) {
		store.__kemiriAssistantModelsVersion = Promise.resolve(current);
		store.__kemiriAssistantModelsRefresh = runtime
			.refresh({ allowNetwork: false })
			.catch((err) => console.error('Failed to reload models.json', err));
	}
	await store.__kemiriAssistantModelsRefresh;
	return runtime;
}

/**
 * Providers added by extensions (e.g. pi-claude-bridge) register themselves
 * on the shared runtime when a session loads extensions. Load a throwaway
 * in-memory session once so the catalog includes them from the start.
 */
function loadExtensionProviders(): Promise<void> {
	store.__kemiriAssistantExtensionProviders ??= (async () => {
		const { session } = await createAgentSession({
			cwd: agentDir,
			agentDir,
			modelRuntime: await getModelRuntime(),
			sessionManager: SessionManager.inMemory(cwd)
		});
		session.dispose();
	})().catch((err) => console.error('Failed to load extension providers', err));
	return store.__kemiriAssistantExtensionProviders;
}

export function toModelRef(model: Model<Api>): ModelRef {
	return { provider: model.provider, id: model.id };
}

export function thinkingLevelsOf(model: Model<Api> | undefined): ThinkingLevel[] {
	return model?.reasoning ? getSupportedThinkingLevels(model) : ['off'];
}

async function allowed(): Promise<readonly Model<Api>[]> {
	return allowedModels(await getModelRuntime(), settings().getEnabledModels());
}

/** Finds a model the box allows; every model choice goes through here. */
export async function findModel(ref: ModelRef): Promise<Model<Api> | undefined> {
	return (await allowed()).find(sameModel(ref));
}

/** The model and effort of new chats, from the box's settings.json. */
async function chatDefaults(allowed: readonly Model<Api>[]): Promise<ChatDefaults> {
	const saved = settings();
	return resolveDefaults(allowed, {
		provider: saved.getDefaultProvider(),
		id: saved.getDefaultModel(),
		thinkingLevel: saved.getDefaultThinkingLevel()
	});
}

/**
 * The web app's settings. Those of chats are kept in the box's settings.json,
 * where the terminal reads them too: pi's `defaultProvider`, `defaultModel`
 * and `defaultThinkingLevel`. The other parts' are the web app's own (`uses.ts`).
 */
export async function getSettings(): Promise<Settings> {
	const models = await allowed();
	const chats = await chatDefaults(models);
	const saved = modelUseStore(modelUsesFile).all();
	const uses = Object.fromEntries(
		MODEL_USES.map((use) => [use, resolveUse(models, chats, use, saved[use])])
	) as Settings['uses'];
	return { ...chats, uses, assistantName: assistantName(agentDir) };
}

/**
 * The model a part runs with and its effort, the chats' when it picked none
 * or the box no longer allows the one it did. Undefined when the box allows
 * no model at all.
 */
export async function modelFor(
	use: ModelUse
): Promise<{ model: Model<Api>; thinkingLevel: ThinkingLevel } | undefined> {
	const { runs } = (await getSettings()).uses[use];
	const model = await findModel(runs.model);
	return model && { model, thinkingLevel: runs.thinkingLevel };
}

/**
 * The model a subagent runs on: the `subagents` use in Settings → Models
 * (`#lib/pi/uses`), qfe at medium unless the user picked another.
 */
export async function subagentModel(): Promise<
	{ model: Model<Api>; thinkingLevel: ThinkingLevel } | undefined
> {
	return modelFor('subagents');
}

export interface SettingsChange extends Partial<ChatDefaults> {
	assistantName?: string;
	uses?: Partial<Record<ModelUse, Partial<ModelChoice>>>;
}

/**
 * Saves what is given. The effort is kept as asked, like pi's TUI does, so
 * a model without it does not lose it for the next one.
 */
export async function updateSettings({
	assistantName: name,
	defaultModel,
	defaultThinkingLevel,
	uses
}: SettingsChange): Promise<Settings> {
	const picked = [defaultModel, ...Object.values(uses ?? {}).map((choice) => choice?.model)];
	for (const model of picked) {
		if (model && !(await findModel(model))) {
			throw new Error(`Unknown model ${model.provider}/${model.id}`);
		}
	}
	if (defaultModel || defaultThinkingLevel) {
		const saved = settings();
		if (defaultModel) saved.setDefaultModelAndProvider(defaultModel.provider, defaultModel.id);
		if (defaultThinkingLevel) saved.setDefaultThinkingLevel(defaultThinkingLevel);
		await saved.flush();
		const [failure] = saved.drainErrors();
		if (failure) throw failure.error;
	}
	if (name !== undefined) setAssistantName(agentDir, name);
	const store = modelUseStore(modelUsesFile);
	for (const use of MODEL_USES) {
		const change = uses?.[use];
		if (change) store.set(use, change);
	}
	return getSettings();
}

export async function getModelCatalog(): Promise<ModelCatalog> {
	await loadExtensionProviders();
	const available = await allowed();
	const favorites = new Set(settings().getEnabledModels() ?? []);

	const models: ModelInfo[] = available.map((model) => ({
		provider: model.provider,
		id: model.id,
		name: model.name,
		reasoning: model.reasoning,
		input: model.input,
		contextWindow: model.contextWindow,
		thinkingLevels: thinkingLevelsOf(model),
		favorite: favorites.has(`${model.provider}/${model.id}`)
	}));

	return {
		transcription: !!process.env.ASR_BASE_URL,
		speech: !!process.env.TTS_BASE_URL,
		models,
		timeZone: TIME_ZONE,
		...(await getSettings())
	};
}
