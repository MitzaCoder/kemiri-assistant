import { homedir } from 'node:os';
import path from 'node:path';
import { Type } from '@earendil-works/pi-ai';
import { defineTool, type ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { FINISH_TOOL } from './prompt';
import type { CheckinStore } from './store';

/** Where a file tool's `path` points: `~/` is home, anything relative is from the agent's cwd. */
export function resolveToolPath(input: unknown, cwd: string): string | undefined {
	const value = (input as { path?: unknown } | undefined)?.path;
	if (typeof value !== 'string' || !value) return undefined;
	const expanded = value === '~' ? homedir() : value.replace(/^~(?=\/)/, homedir());
	return path.resolve(cwd, expanded);
}

/** The vault-relative path of a file in the vault; undefined outside it. */
export function inVault(file: string, vault: string): string | undefined {
	const rel = path.relative(vault, file);
	return rel && !rel.startsWith('..') && !path.isAbsolute(rel)
		? rel.split(path.sep).join('/')
		: undefined;
}

/** What the model is told when it reaches for a tool before the user answered. */
export const NOT_YET =
	'In a check-in, use no tools before the user answers: write the question now. ' +
	"Reading the phone's notifications would make this chat untrusted, and every save would then wait for the user to confirm it.";

/**
 * Check-ins in every chat: the tool that ends one when the user says they
 * are done, a note of the files a check-in's chat writes in the vault, so
 * the evening summary knows what the day's check-ins saved, and no tools
 * before the user answers: the question needs none, and one that reads
 * what others wrote (the notifications) would make the chat untrusted.
 */
export function checkinsExtension(
	store: () => CheckinStore,
	options: { cwd: string; vault: string; now?: () => number }
) {
	const now = options.now ?? Date.now;
	return (pi: ExtensionAPI) => {
		pi.registerTool(
			defineTool({
				name: FINISH_TOOL,
				label: 'Finish the check-in',
				description:
					"Ends this chat's check-in. Call it only when the user says they are done " +
					'("gata", "that\'s all"), never on your own, and only in a check-in chat.',
				promptSnippet: 'End a check-in once the user says they are done',
				parameters: Type.Object({}),
				async execute(_id, _params, _signal, _onUpdate, ctx) {
					const checkin = store().bySession(ctx.sessionManager.getSessionId());
					if (!checkin) throw new Error('This chat is not a check-in; there is nothing to finish.');
					store().finish(checkin.id, now());
					return {
						content: [{ type: 'text' as const, text: 'The check-in is finished.' }],
						details: undefined
					};
				}
			})
		);

		pi.on('tool_call', (_event, ctx) => {
			const checkin = store().bySession(ctx.sessionManager.getSessionId());
			if (checkin && checkin.answeredAt === null) return { block: true, reason: NOT_YET };
		});

		pi.on('tool_result', (event, ctx) => {
			if (event.isError || (event.toolName !== 'write' && event.toolName !== 'edit')) return;
			const file = resolveToolPath(event.input, options.cwd);
			const rel = file && inVault(file, options.vault);
			if (!rel) return;
			const checkin = store().bySession(ctx.sessionManager.getSessionId());
			if (checkin) store().wrote(checkin.id, rel, now());
		});
	};
}
