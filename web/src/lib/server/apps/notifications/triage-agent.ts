import { namedPrompt } from '#lib/server/pi/assistant-name';
import type { Api, Model } from '@earendil-works/pi-ai';
import {
	createAgentSession,
	DefaultResourceLoader,
	SessionManager,
	type ModelRuntime,
	type SettingsManager
} from '@earendil-works/pi-coding-agent';
import type { ThinkingLevel } from '#lib/pi/types';
import { guardExtension } from '#lib/server/pi/guard';
import {
	TRIAGE_SYSTEM_PROMPT,
	TRIAGE_TOOLS,
	type TriageAgentInput,
	type TriageAgentResult
} from './triage';

// Kept free of SvelteKit imports, like the guard, so tests can run it with a scripted model.

export interface TriageSessionOptions {
	cwd: string;
	agentDir: string;
	/** Where the run's session files go, apart from the chats. */
	sessionDir: string;
	modelRuntime: ModelRuntime;
	settingsManager: SettingsManager;
	model: Model<Api>;
	thinkingLevel?: ThinkingLevel;
}

/**
 * Runs the triage model, or another contained step over notifications
 * (`TriageAgentInput`): a pi session of its own with nothing of the box
 * but the model, a short system prompt instead of the coding one, and
 * only the step's contained tools. No skills, no AGENTS.md, no bash or
 * file tools; the guard is loaded all the same, told the chat is
 * untrusted from the start, as a second line should a tool be added.
 */
export async function runTriageSession(
	input: TriageAgentInput,
	options: TriageSessionOptions
): Promise<TriageAgentResult> {
	const { cwd, agentDir, modelRuntime, settingsManager } = options;
	const tools = input.tools ?? TRIAGE_TOOLS;
	for (const [name, trust] of Object.entries(tools))
		if (!trust.contained) throw new Error(`Tool ${name} is not contained.`);
	const resourceLoader = new DefaultResourceLoader({
		cwd: agentDir,
		agentDir,
		settingsManager,
		noExtensions: true,
		noSkills: true,
		noPromptTemplates: true,
		noThemes: true,
		noContextFiles: true,
		systemPrompt: namedPrompt(input.systemPrompt ?? TRIAGE_SYSTEM_PROMPT, agentDir),
		extensionFactories: [
			{ name: 'kemiri-assistant-triage', factory: input.extension, hidden: true },
			{
				name: 'kemiri-assistant-guard',
				factory: guardExtension({
					cwd,
					skills: [],
					dirs: [],
					tools,
					tainted: ['phone.notifications']
				}),
				hidden: true
			}
		]
	});
	await resourceLoader.reload();
	const { session } = await createAgentSession({
		cwd,
		agentDir,
		modelRuntime,
		settingsManager,
		resourceLoader,
		sessionManager: SessionManager.create(cwd, options.sessionDir),
		model: options.model,
		thinkingLevel: options.thinkingLevel ?? 'low',
		tools: Object.keys(tools),
		// Not only the tool allowlist: a box setting cannot re-enable scripts here.
		excludeTools: ['codemode']
	});
	// A timeout or a caller abort stops the session rather than leaving it running.
	const { signal } = input;
	const stop = () => void session.abort().catch(() => {});
	signal?.addEventListener('abort', stop, { once: true });
	try {
		// No UI: nobody is there to answer, and nothing in the run needs asking.
		await session.bindExtensions({});
		session.setSessionName(input.name);
		await session.prompt(input.prompt);
		const last = session.messages.findLast((message) => message.role === 'assistant');
		const error =
			last?.stopReason === 'error'
				? (last.errorMessage ?? 'The model failed.')
				: last?.stopReason === 'aborted'
					? 'Stopped.'
					: undefined;
		return { session: session.sessionFile, error };
	} finally {
		signal?.removeEventListener('abort', stop);
		session.dispose();
	}
}
