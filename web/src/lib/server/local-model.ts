import { randomUUID } from 'node:crypto';
import { realpathSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { validContext, localRequest, modelUrl, listModels, testModel } from './local-inference';

export function writePrivate(file: string, value: string) {
	const temp = file + '.setup-' + randomUUID();
	writeFileSync(temp, value, { mode: 0o600, flag: 'wx' });
	renameSync(temp, file);
}

const provider = 'kemiri-local';
interface Model {
	id: string;
	contextWindow?: number;
	input?: string[];
	maxTokens?: number;
}
interface Server {
	baseUrl: string;
	apiKey: string;
	models: Model[];
}
function configuration(dir: string) {
	const modelFile = realpathSync(join(dir, 'models.json'));
	const settingsFile = realpathSync(join(dir, 'settings.json'));
	const models = JSON.parse(readFileSync(modelFile, 'utf8'));
	const settings = JSON.parse(readFileSync(settingsFile, 'utf8'));
	models.providers ??= {};
	const server: Server | undefined = models.providers[provider];
	return { modelFile, settingsFile, models, settings, server };
}

export function localChoices(dir: string) {
	const { server, settings } = configuration(dir);
	return {
		address: server?.baseUrl ?? '',
		hasKey: !!server?.apiKey && server.apiKey !== 'local',
		allowed:
			server?.models.map((m) => ({
				id: m.id,
				context: m.contextWindow,
				images: m.input?.includes('image') ?? false
			})) ?? [],
		selected: settings.defaultProvider === provider ? settings.defaultModel : ''
	};
}

interface Choice {
	id: string;
	context?: number;
	images: boolean;
}
function limits({ id, context = 16384, images }: Choice) {
	if (!validContext(context) || typeof images !== 'boolean') throw Error('invalid');
	return {
		id,
		contextWindow: context,
		maxTokens: Math.max(1, Math.min(8192, Math.floor(context / 4))),
		input: images ? ['text', 'image'] : ['text']
	};
}

// Only the setup-managed provider is changed. Read again after the network
// test so another device's model choices aren't lost during a slow load.
export function saveLocalModel(
	dir: string,
	action: string,
	choice: Choice,
	connection?: { baseUrl: string; key: string; replace: boolean }
) {
	const { modelFile, settingsFile, models, settings, server } = configuration(dir);
	const same = server && (!connection || connection.baseUrl === server.baseUrl);
	if (server && !same && !connection?.replace) throw Error('replace');
	const entries = same ? server.models : [];
	const index = entries.findIndex((m) => m.id === choice.id);
	if (action === 'connect' && connection) {
		const model = limits(choice);
		if (index < 0) entries.push(model);
		else entries[index] = model;
		models.providers[provider] = {
			baseUrl: connection.baseUrl,
			apiKey: connection.key || 'local',
			api: 'openai-completions',
			models: entries
		};
	} else if (index < 0) throw Error('invalid');
	else if (action === 'remove' && entries.length > 1) entries.splice(index, 1);
	else if (action === 'edit') entries[index] = limits(choice);
	else if (action !== 'default') throw Error('invalid');
	const previous: string[] = settings.enabledModels ?? [];
	settings.enabledModels = [
		...previous.filter((item) => !item.startsWith(provider + '/')),
		...entries.map((m) => provider + '/' + m.id)
	];
	const selected = action === 'default' ? choice.id : settings.defaultModel;
	if (action === 'default' || action === 'connect' || settings.defaultProvider === provider) {
		settings.defaultProvider = provider;
		settings.defaultModel = entries.find((m) => m.id === selected)?.id ?? entries[0].id;
	}
	// Pi's stock reserve can exceed an entire local context.
	const smallest = Math.min(...entries.map((m) => m.contextWindow ?? 16384));
	settings.compaction ??= {};
	settings.compaction.reserveTokens = Math.min(
		settings.compaction.reserveTokens ?? 16384,
		Math.max(1, Math.floor(smallest / 4))
	);
	writePrivate(modelFile, JSON.stringify(models, null, 2) + '\n');
	writePrivate(settingsFile, JSON.stringify(settings, null, 2) + '\n');
	return localChoices(dir);
}

export async function inspectServer(
	dir: string,
	address: string,
	key: string,
	id?: string,
	replace = false
) {
	const baseUrl = modelUrl(address);
	const { server } = configuration(dir);
	if (!key && server?.baseUrl === baseUrl) key = server.apiKey === 'local' ? '' : server.apiKey;
	const request = await localRequest(baseUrl, key);
	const path = new URL(baseUrl).pathname;
	const listed = await listModels(request, path);
	if (!id)
		return {
			ids: [...new Set(listed.map((m) => m.id))],
			replace: !!server && server.baseUrl !== baseUrl
		};
	const model = listed.find((m) => m.id === id);
	if (!model) throw Error('address');
	const choice = await testModel(request, path, model);
	const choices = saveLocalModel(dir, 'connect', choice, { baseUrl, key, replace });
	return { choices, unknown: !choice.context };
}
