import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { ExtensionAPI, ExtensionContext, SessionEntry } from '@earendil-works/pi-coding-agent';
import type { GuardCheck, GuardNote, GuardReasonCode } from '#lib/pi/types';
import { parseTaskRun } from '#lib/tasks/run-prompt';
import {
	ALWAYS_ASK_RULES,
	assessCommand,
	assessFile,
	assessTool,
	CHECKER_DECIDES_RULES,
	DESTRUCTIVE_RULES,
	filesWritten,
	hostsIn,
	assistantPaths,
	runTargets,
	type Assessment,
	type Rule,
	type RuleContext
} from './command-rules';
import { userMessagesOf, type CheckLocale, type Checker, type CheckVerdict } from './checker';
import { pauseScriptClock, resumeScriptClock } from './codemode';
import { resolvePath } from './shell';
import {
	actionOf,
	describeCall,
	extractUntrusted,
	needsConfirmation,
	sourceLabel,
	sourcesOfCall,
	taintOf,
	untrustedNote,
	untrustedOf,
	withUntrusted,
	type UntrustedPolicy
} from './untrusted';

const TITLES: Record<string, string> = {
	bash: 'Run a command?',
	write: 'Write a file?',
	edit: 'Edit a file?'
};

export const DECLINED =
	'The user did not allow this. Do not try it again or another way to the same end; tell the ' +
	'user what you wanted to do and why.';

export const NO_UI = 'Blocked: this needs the user to confirm it, and nobody can be asked here.';

export const SKIPPED =
	'Skipped: this needed the user to confirm it and nobody answered in time. Carry on without ' +
	'it, and say in your reply what you skipped and why.';

/** The custom session entry that records each decision (`GuardRecord`). */
export const GUARD_ENTRY = 'kemiri-assistant-guard';

/**
 * How the guard settled one call, kept in the chat's session (never sent to
 * the model) for "Allow for this chat" and for reviewing the guard later.
 */
export interface GuardRecord {
	toolCallId: string;
	tool: string;
	/** Sources of the chat's untrusted content; empty in a clean chat. */
	sources: string[];
	/**
	 * `free`: ran as read-only or in the workspace; `allowed`: covered by an
	 * earlier "Allow for this chat"; `checked`: the checker let it run;
	 * `asked`: the user was asked; `no-ui`: blocked, nobody could be asked.
	 */
	outcome: 'free' | 'allowed' | 'checked' | 'asked' | 'no-ui';
	rules: Rule[];
	scope?: string[];
	verdict?: Omit<CheckVerdict, 'model' | 'ms'> & { model: string; ms: number };
	/** Why the checker could not check. */
	error?: string;
	answer?: 'once' | 'chat' | 'no' | 'skipped';
	/** Asked in a scheduled run that nobody was watching. */
	unattended?: boolean;
	at: number;
}

export interface GuardQuestion {
	title: string;
	message: string;
	check: GuardCheck;
	/** The id of the call this asks about, so the chat can mark it (a nested call's id). */
	toolCallId: string;
	/** The child this asks about, when a subagent's call is being checked. */
	subagentId?: string;
}

/** What the app running the chat offers the guard. */
export interface GuardHost {
	/** Asks the user about a call; undefined when this chat cannot ask. */
	ask?(
		ctx: ExtensionContext
	): ((q: GuardQuestion, signal?: AbortSignal) => Promise<'once' | 'chat' | 'no'>) | undefined;
	/** Someone has the chat on screen. */
	attended?(ctx: ExtensionContext): boolean;
	/** The language the user reads the app in. */
	locale?(ctx: ExtensionContext): CheckLocale;
}

export interface GuardPolicy extends UntrustedPolicy {
	readScript?: (file: string) => Promise<Buffer>;
	/** The box; defaults to the cwd's parent. */
	agentDir?: string;
	/** Judges calls the rules do not settle; without it they ask. */
	checker?: Checker;
	host?: GuardHost;
	/**
	 * Called while one of this chat's guard dialogs waits for an answer, so a
	 * time limit that must not count the wait can pause (a codemode script's
	 * own clock is paused by the codemode module; this covers a subagent).
	 */
	onWait?(ctx: ExtensionContext, waiting: boolean): void;
	/** How long a scheduled run nobody watches waits for an answer before skipping the call. */
	unattendedWaitMs?: number;
	/**
	 * The user's own words for this chat, for `namedHosts` and the checker. A
	 * chat reads its branch; a child's branch holds the lead agent's task, not
	 * the user, so a child supplies the parent chat's messages here instead.
	 */
	userMessages?(ctx: ExtensionContext): string[];
	/**
	 * The lead agent's task, when this session is a subagent. The checker is
	 * told it is the lead's, never the user's words.
	 */
	leadTask?(ctx: ExtensionContext): string | undefined;
}

const UNATTENDED_WAIT_MS = 10 * 60_000;

/** Why the guard asks, most serious first. */
function reasonsFor(rules: Rule[], verdict?: CheckVerdict, error?: string): GuardCheck['reasons'] {
	const reasons: GuardCheck['reasons'] = rules.map((code) => ({ code }));
	if (verdict?.risk === 'high')
		reasons.push({ code: 'checker', ...(verdict.reason ? { text: verdict.reason } : {}) });
	if (!verdict) reasons.push({ code: 'unchecked', ...(error ? { text: error } : {}) });
	return reasons;
}

const REASON_TEXT: Record<GuardReasonCode, string> = {
	'sends-data': 'It could send data to a site you did not name.',
	deletes: 'It deletes files or data.',
	system: 'It changes the system: services, permissions or settings.',
	'assistant-files': "It changes the assistant's own files.",
	'runs-written-file': 'It runs a file written in this chat.',
	'train-order': 'This can reserve or release seats or start checkout.',
	'serves-network':
		'It makes this computer answer on the network: a server, a listener or a tunnel.',
	checker: 'The command checker thinks it could do harm.',
	unchecked: 'The command checker could not look at it.'
};

/** The question as plain text, for apps that do not show `check`. */
function messageOf(check: GuardCheck, tool: string, input: Record<string, unknown>) {
	const parts = [];
	if (check.explanation) parts.push(check.explanation);
	parts.push(
		check.reasons
			.map((r) => `• ${r.code === 'checker' && r.text ? r.text : REASON_TEXT[r.code]}`)
			.join('\n')
	);
	parts.push(describeCall(tool, input));
	if (check.sources.length)
		parts.push(
			`This chat has read content that others wrote (${check.sources.join(', ')}), which could be ` +
				'steering the assistant. Allow this only if it is what you asked for.'
		);
	return parts.join('\n\n');
}

/** Files the chat has written or edited, which running asks about. */
export async function writtenOn(
	branch: readonly SessionEntry[],
	cwd: string
): Promise<Set<string>> {
	const written = new Set<string>();
	for (const entry of branch) {
		if (entry.type === 'message' && entry.message.role === 'assistant') {
			for (const part of entry.message.content) {
				if (part.type !== 'toolCall') continue;
				const args = part.arguments as Record<string, unknown>;
				if ((part.name === 'write' || part.name === 'edit') && typeof args.path === 'string') {
					const file = resolvePath(args.path.replace(/^@/, ''), cwd);
					if (file) written.add(file);
				} else if (part.name === 'bash' && typeof args.command === 'string') {
					for (const file of await filesWritten(args.command, cwd)) written.add(file);
				}
			}
		} else if (entry.type === 'message' && entry.message.role === 'toolResult') {
			// Files a `codemode` script wrote, which nested results do not keep as tool calls.
			const recorded = (entry.message.details as { written?: unknown } | undefined)?.written;
			if (Array.isArray(recorded))
				for (const file of recorded) if (typeof file === 'string') written.add(file);
		} else if (entry.type === 'message' && entry.message.role === 'custom') {
			// Files a subagent wrote, carried on its results message.
			const recorded = (entry.message.details as { written?: unknown } | undefined)?.written;
			if (Array.isArray(recorded))
				for (const file of recorded) if (typeof file === 'string') written.add(file);
		} else if (entry.type === 'custom_message') {
			// Files a subagent wrote, carried on its results message.
			const recorded = (entry.details as { written?: unknown } | undefined)?.written;
			if (Array.isArray(recorded))
				for (const file of recorded) if (typeof file === 'string') written.add(file);
		}
	}
	return written;
}

/** The outermost call a nested one belongs to, from its `<outer>/<n>` id. */
function outermostOf(toolCallId: string): string | undefined {
	const at = toolCallId.indexOf('/');
	return at === -1 ? undefined : toolCallId.slice(0, at);
}

/** What the nested calls of one outermost call produced, for its result. */
interface NestedEffects {
	sources: Set<string>;
	widgets: unknown[];
	written: Set<string>;
}

/** Widget cards a tool result carried (`details.widgets`, set by the widgets extension). */
function widgetsOf(details: unknown): unknown[] {
	const widgets = (details as { widgets?: unknown } | null | undefined)?.widgets;
	return Array.isArray(widgets) ? widgets : [];
}

/** Files a call wrote or edited, as the guard's `written` set spells them. */
async function writtenByCall(
	tool: string,
	input: Record<string, unknown>,
	cwd: string
): Promise<string[]> {
	if ((tool === 'write' || tool === 'edit') && typeof input.path === 'string') {
		const file = resolvePath(input.path.replace(/^@/, ''), cwd);
		return file ? [file] : [];
	}
	if (tool === 'bash' && typeof input.command === 'string') return filesWritten(input.command, cwd);
	return [];
}

/** Adds what nested calls produced to the outermost result's details. */
function withNested(details: unknown, effects: NestedEffects): unknown {
	const base =
		details && typeof details === 'object' && !Array.isArray(details)
			? { ...(details as Record<string, unknown>) }
			: {};
	if (effects.widgets.length) {
		const existing = Array.isArray(base.widgets) ? base.widgets : [];
		base.widgets = [...existing, ...effects.widgets];
	}
	if (effects.written.size) {
		const existing = Array.isArray(base.written) ? base.written : [];
		base.written = [...new Set([...existing, ...effects.written])];
	}
	return base;
}

/** "Allow for this chat" answers on the branch: what they cover. */
function allowancesOn(branch: readonly SessionEntry[]): Set<string> {
	const allowed = new Set<string>();
	for (const entry of branch) {
		if (entry.type !== 'custom' || entry.customType !== GUARD_ENTRY) continue;
		const record = entry.data as Partial<GuardRecord> | undefined;
		if (record?.answer === 'chat') for (const s of record.scope ?? []) allowed.add(s);
	}
	return allowed;
}

/** The run was started by the scheduler, not by the user writing. */
function scheduledRun(branch: readonly SessionEntry[]) {
	const last = userMessagesOf(branch, 1)[0];
	return last !== undefined && parseTaskRun(last) !== undefined;
}

function withGuard(details: unknown, note: GuardNote): unknown {
	if (details === undefined || details === null) return { guard: note };
	if (typeof details === 'object' && !Array.isArray(details))
		return { ...(details as Record<string, unknown>), guard: note };
	return { guard: note, details };
}

/**
 * Guards chats against prompt injection (see `untrusted.ts`) and against
 * harmful calls: marks tool results that bring in untrusted content, in
 * their `details.untrusted` (kept in the session), with a note for the
 * model; and decides for each tool call whether it runs, is checked or asks.
 *
 * - In a chat with untrusted content on its branch, a call that is not
 *   read-only, contained or free (`command-rules.ts`) goes to the command
 *   checker (`checker.ts`), which explains it; it asks the user when the
 *   checker finds it harmful, when it cannot check, or when a rule says so,
 *   unless an earlier "Allow for this chat" covers it and no rule does.
 * - In a clean chat only calls that break a destructive rule are checked,
 *   and asked about when the checker finds them harmful; a server, a
 *   listener or a tunnel (`ALWAYS_ASK_RULES`) always asks.
 * - A scheduled run nobody watches waits `unattendedWaitMs` for an answer,
 *   then skips the call.
 *
 * The dialog shows exactly what would run. The checker's explanation goes
 * to the tool result's `details.guard` for the app to show; every decision
 * is kept in the session as a `kemiri-assistant-guard` entry. A chat that starts out
 * untrusted (`policy.tainted`) is so from its first step.
 *
 * Load it last: `tool_call` handlers may change a call's arguments, and the
 * user must confirm the ones that run.
 */
export function guardExtension(policy: GuardPolicy) {
	const agentDir = policy.agentDir ?? path.dirname(policy.cwd);
	const protectedPaths = assistantPaths(agentDir);

	return (pi: ExtensionAPI) => {
		// Inherited by every command the agent runs; CLIs that pass on outside
		// text print untrusted markers only when it is set.
		process.env.KEMIRI_ASSISTANT_UNTRUSTED = '1';

		/** Explanations for calls that run, until their results come. */
		const notes = new Map<string, GuardNote>();

		/** Verdicts already given in this chat, so an identical call is not checked twice. */
		const verdicts = new Map<string, CheckVerdict>();

		/** How much of a written file the checker may read; past it the call asks. */
		const CODE_CAP = 8000;
		const CODE_FILES = 4;

		/**
		 * The code behind a `runs-written-file` rule: the files the call runs
		 * that the chat wrote, and whether the whole of it is visible to the
		 * checker (inline code sits in the call text itself). Past the caps the
		 * checker cannot see all of it, so the guard does not let it decide.
		 */
		async function readRunCode(
			command: string,
			written: ReadonlySet<string>
		): Promise<{ files: { path: string; content: string }[]; seen: boolean }> {
			const { files, inline } = await runTargets(command, policy.cwd, written);
			const read: { path: string; content: string }[] = [];
			let seen = inline || files.length > 0;
			for (const file of files.slice(0, CODE_FILES)) {
				try {
					const content = policy.readScript
						? (await policy.readScript(file)).toString()
						: readFileSync(file, 'utf8');
					if (content.length > CODE_CAP) {
						seen = false;
						read.push({ path: file, content: content.slice(0, CODE_CAP) });
					} else read.push({ path: file, content });
				} catch {
					seen = false;
				}
			}
			if (files.length > CODE_FILES) seen = false;
			if (inline) {
				const description = describeCall('bash', { command });
				if (description.includes('characters not shown')) seen = false;
			}
			return { files: read, seen };
		}

		/**
		 * What the nested calls of each outermost call produced (untrusted
		 * sources, widget cards, written files). Nested results are not kept in
		 * the chat, so the outermost result carries this instead, and the chat's
		 * taint and `written` set see it after the script.
		 */
		const nested = new Map<string, NestedEffects>();
		const nestedKey = (sessionId: string, outer: string) => `${sessionId}\u0000${outer}`;
		const effectsOf = (sessionId: string, outer: string) => {
			const key = nestedKey(sessionId, outer);
			let effects = nested.get(key);
			if (!effects) {
				effects = { sources: new Set(), widgets: [], written: new Set() };
				nested.set(key, effects);
			}
			return effects;
		};
		const takeEffects = (sessionId: string, outer: string) => {
			const key = nestedKey(sessionId, outer);
			const effects = nested.get(key);
			nested.delete(key);
			return effects;
		};

		const record = (entry: Omit<GuardRecord, 'at'>) =>
			pi.appendEntry<GuardRecord>(GUARD_ENTRY, { ...entry, at: Date.now() });

		async function assess(tool: string, input: Record<string, unknown>, context: RuleContext) {
			if (tool === 'bash')
				return assessCommand(typeof input.command === 'string' ? input.command : '', context);
			if ((tool === 'write' || tool === 'edit') && typeof input.path === 'string')
				return assessFile(tool, input.path, context);
			return assessTool(tool, input);
		}

		async function check(
			tool: string,
			input: Record<string, unknown>,
			assessment: Assessment,
			tainted: boolean,
			userMessages: string[],
			ctx: ExtensionContext,
			writtenCode?: { path: string; content: string }[]
		): Promise<{ verdict?: CheckVerdict; error?: string }> {
			if (!policy.checker) return { error: 'No command checker is set up.' };
			const action = describeCall(tool, input);
			const locale = policy.host?.locale?.(ctx) ?? 'en';
			const leadTask = policy.leadTask?.(ctx);
			// An identical call in the same chat is not checked twice; the key is
			// everything the checker sees, so a verdict never carries to another.
			const key = JSON.stringify([
				tool,
				action,
				userMessages,
				leadTask,
				tainted,
				assessment.rules,
				locale,
				ctx.model?.provider,
				ctx.model?.id,
				writtenCode ?? null
			]);
			const cached = verdicts.get(key);
			if (cached) return { verdict: cached };
			try {
				const verdict = await policy.checker(
					{
						tool,
						action,
						userMessages,
						leadTask,
						tainted,
						rules: assessment.rules,
						locale,
						chatModel: ctx.model,
						...(writtenCode?.length ? { writtenCode } : {})
					},
					ctx.signal
				);
				if (verdicts.size >= 200) verdicts.delete(verdicts.keys().next().value!);
				verdicts.set(key, verdict);
				return { verdict };
			} catch (err) {
				return { error: err instanceof Error ? err.message : String(err) };
			}
		}

		pi.on('tool_call', async (event, ctx) => {
			if (!needsConfirmation(event.toolName, policy)) return;
			const branch = ctx.sessionManager.getBranch();
			const sessionId = ctx.sessionManager.getSessionId();
			const outer = event.parentToolCallId ? outermostOf(event.toolCallId) : undefined;
			// A nested call in a script that already read untrusted output is judged as in a tainted chat.
			const scriptSources = outer ? effectsOf(sessionId, outer).sources : undefined;
			const sources = [
				...new Set([
					...(policy.tainted ?? []).map(sourceLabel),
					...taintOf((id) => ctx.sessionManager.getBranch(id)),
					...(scriptSources ? [...scriptSources] : [])
				])
			];
			const tainted = sources.length > 0;
			const input = event.input as Record<string, unknown>;
			// The user's own words: a chat reads its branch, a child its parent chat.
			const userWords = policy.userMessages?.(ctx) ?? userMessagesOf(branch, Infinity);
			// Files written earlier in this same script are not on the branch yet.
			const written = tainted ? await writtenOn(branch, policy.cwd) : new Set<string>();
			if (outer) for (const file of effectsOf(sessionId, outer).written) written.add(file);
			const context: RuleContext = {
				cwd: policy.cwd,
				agentDir,
				protectedPaths,
				// The user's own words, not a child's task: a task naming a host does not exempt it.
				namedHosts: hostsIn(userWords.join('\n')),
				written
			};
			const assessment = await assess(event.toolName, input, context);
			const base = { toolCallId: event.toolCallId, tool: event.toolName, sources };

			if (assessment.free) {
				if (tainted) record({ ...base, outcome: 'free', rules: [] });
				return;
			}
			// A clean chat only has calls that could break the box checked, or that always ask.
			const rules = tainted
				? assessment.rules
				: assessment.rules.filter(
						(rule) => DESTRUCTIVE_RULES.has(rule) || ALWAYS_ASK_RULES.has(rule)
					);
			if (!tainted && rules.length === 0) return;

			const scope = rules.length === 0 ? assessment.scope : undefined;
			const allowances = allowancesOn(branch);
			const allowed = tainted && scope !== undefined && scope.every((s) => allowances.has(s));

			// A written file the call runs: the checker sees its content, so it can
			// settle the rule; without the whole code it cannot, and the call asks.
			let writtenCode: { path: string; content: string }[] | undefined;
			let codeSeen = true;
			if (
				rules.includes('runs-written-file') &&
				event.toolName === 'bash' &&
				typeof input.command === 'string'
			) {
				const collected = await readRunCode(input.command, written);
				writtenCode = collected.files;
				codeSeen = collected.seen;
			}

			const { verdict, error } = await check(
				event.toolName,
				input,
				assessment,
				tainted,
				userWords.slice(-12),
				ctx,
				writtenCode
			);
			if (ctx.signal?.aborted) return { block: true, reason: 'Stopped.' };
			const recorded = { ...base, rules, scope, verdict, error };

			const always = rules.some((rule) => ALWAYS_ASK_RULES.has(rule));
			// A tainted chat vetoes on the destructive rules whatever the checker
			// says; the other rules are the checker's to settle, so a low verdict runs.
			const veto = tainted && rules.some((rule) => DESTRUCTIVE_RULES.has(rule));
			const settles =
				verdict?.risk === 'low' &&
				!always &&
				!veto &&
				(!tainted || rules.every((rule) => CHECKER_DECIDES_RULES.has(rule))) &&
				codeSeen;
			if (allowed || settles) {
				if (verdict) notes.set(event.toolCallId, { explanation: verdict.explanation });
				record({ ...recorded, outcome: allowed ? 'allowed' : 'checked' });
				return;
			}

			const ask = ctx.hasUI ? policy.host?.ask?.(ctx) : undefined;
			if (!ctx.hasUI) {
				record({ ...recorded, outcome: 'no-ui' });
				return { block: true, reason: NO_UI };
			}

			const unattended = scheduledRun(branch) && !(policy.host?.attended?.(ctx) ?? true);
			const wait = unattended ? (policy.unattendedWaitMs ?? UNATTENDED_WAIT_MS) : undefined;
			const timer = wait === undefined ? undefined : AbortSignal.timeout(wait);
			const signals = [ctx.signal, timer].filter((s): s is AbortSignal => s !== undefined);
			const signal = signals.length ? AbortSignal.any(signals) : undefined;

			const guardCheck: GuardCheck = {
				tool: event.toolName,
				action: actionOf(event.toolName, input),
				...(verdict ? { explanation: verdict.explanation } : {}),
				reasons: reasonsFor(rules, verdict, error),
				sources,
				...(scope ? { scope } : {}),
				...(wait === undefined ? {} : { skipsAt: Date.now() + wait })
			};
			const question: GuardQuestion = {
				title: TITLES[event.toolName] ?? `Use ${event.toolName}?`,
				message: messageOf(guardCheck, event.toolName, input),
				check: guardCheck,
				toolCallId: event.toolCallId
			};

			let answer: 'once' | 'chat' | 'no';
			if (outer) pauseScriptClock(sessionId, outer, event.toolCallId);
			policy.onWait?.(ctx, true);
			try {
				answer = ask
					? await ask(question, signal)
					: (await ctx.ui.confirm(question.title, question.message, { signal }))
						? 'once'
						: 'no';
			} catch {
				answer = 'no';
			} finally {
				policy.onWait?.(ctx, false);
				if (outer) resumeScriptClock(sessionId, outer, event.toolCallId);
			}
			const skipped = answer === 'no' && timer?.aborted === true && !ctx.signal?.aborted;
			record({
				...recorded,
				outcome: 'asked',
				answer: skipped ? 'skipped' : answer,
				...(unattended ? { unattended } : {})
			});
			if (skipped) return { block: true, reason: SKIPPED };
			if (answer === 'no') return { block: true, reason: DECLINED };
			if (verdict) notes.set(event.toolCallId, { explanation: verdict.explanation, asked: true });
		});

		pi.on('tool_result', async (event, ctx) => {
			const note = notes.get(event.toolCallId);
			notes.delete(event.toolCallId);
			const sessionId = ctx.sessionManager.getSessionId();
			const outer = event.parentToolCallId ? outermostOf(event.toolCallId) : undefined;

			// The resolved box directory, so artifact data/state taint is matched even
			// when the policy left `agentDir` to default.
			const sources = new Set(sourcesOfCall(event.toolName, event.input, { ...policy, agentDir }));
			// A tool may declare sources itself (a subagent's result carries its own chat's taint).
			for (const source of untrustedOf(event.details)) sources.add(source);
			for (const block of event.content) {
				if (block.type !== 'text') continue;
				for (const source of extractUntrusted(block.text).sources) sources.add(source);
			}

			if (outer) {
				// A nested call: nested results are not kept in the chat, so collect
				// what it produced for the outermost result to carry instead.
				const effects = effectsOf(sessionId, outer);
				for (const source of sources) effects.sources.add(source);
				for (const widget of widgetsOf(event.details)) effects.widgets.push(widget);
				for (const file of await writtenByCall(event.toolName, event.input, policy.cwd))
					effects.written.add(file);
				return;
			}

			const effects = takeEffects(sessionId, event.toolCallId);
			if (effects) for (const source of effects.sources) sources.add(source);
			const nestedChanged =
				effects !== undefined && (effects.widgets.length > 0 || effects.written.size > 0);
			if (sources.size === 0 && !note && !nestedChanged) return;

			const content = event.content.map((block) => {
				if (block.type !== 'text') return block;
				const extracted = extractUntrusted(block.text);
				return extracted.sources.length ? { ...block, text: extracted.text } : block;
			});

			let details = event.details;
			if (sources.size) details = withUntrusted(details, [...sources]);
			if (note) details = withGuard(details, note);
			if (effects) details = withNested(details, effects);
			return {
				...(sources.size
					? { content: [{ type: 'text' as const, text: untrustedNote([...sources]) }, ...content] }
					: {}),
				// Replacing content without returning this would drop it (pi's tool_result runner).
				...(sources.size && event.structuredContent !== undefined
					? { structuredContent: event.structuredContent }
					: {}),
				details
			};
		});
	};
}
