import {
	createCodemodeExtension,
	type ExtensionAPI,
	type ToolDefinition
} from '@earendil-works/pi-coding-agent';

// Kept free of SvelteKit imports, like the guard, so tests can load it alone.

/**
 * The `codemode` tool, as the web app loads it: the real pi extension, but
 * with `models` off (a script must not reach a model the box's
 * `enabledModels` did not allow) and with a time limit a script cannot run
 * past. The limit counts only time the script is actually working: while a
 * nested call waits for the user's answer to a guard dialog the clock is
 * paused (`pauseScriptClock`), so thinking about a confirmation does not
 * kill the script.
 *
 * `codemode` registers inactive; the box's `settings.json` turns it on for a
 * trial with `"defaultTools": ["+codemode"]` (the built-in is fenced off, so
 * this registered tool is the one that loads).
 */

/** How long a script may work, excluding time it waits on a guard dialog. */
export const SCRIPT_TIMEOUT_MS = 5 * 60_000;

export interface AssistantCodemodeOptions {
	/** How long a script may work; `SCRIPT_TIMEOUT_MS` when unset. */
	timeoutMs?: number;
	/** Expose `models` to scripts; never on in the web app. */
	models?: boolean;
}

interface ScriptClock {
	limitMs: number;
	/** Active time spent before the last pause. */
	spentMs: number;
	/** When the current (unpaused) run started. */
	since: number;
	timer?: ReturnType<typeof setTimeout>;
	/** Nested calls currently waiting on a guard dialog. */
	waiting: Set<string>;
	stopped: boolean;
	abort(): void;
}

const clocks = new Map<string, ScriptClock>();

const clockKey = (sessionId: string, outerId: string) => `${sessionId}\u0000${outerId}`;

function schedule(clock: ScriptClock) {
	clock.since = performance.now();
	clock.timer = setTimeout(
		() => {
			clock.stopped = true;
			clock.abort();
		},
		Math.max(0, clock.limitMs - clock.spentMs)
	);
	clock.timer.unref?.();
}

/**
 * A nested call of the script began waiting for the user to answer a guard
 * dialog: stop counting the script's time until it answers.
 */
export function pauseScriptClock(sessionId: string, outerId: string, waiter: string) {
	const clock = clocks.get(clockKey(sessionId, outerId));
	if (!clock || clock.stopped) return;
	if (clock.waiting.size === 0) {
		clearTimeout(clock.timer);
		clock.spentMs += performance.now() - clock.since;
	}
	clock.waiting.add(waiter);
}

/** The dialog was answered (or the call settled): count the script's time again. */
export function resumeScriptClock(sessionId: string, outerId: string, waiter: string) {
	const clock = clocks.get(clockKey(sessionId, outerId));
	if (!clock || clock.stopped) return;
	if (!clock.waiting.delete(waiter)) return;
	if (clock.waiting.size === 0) schedule(clock);
}

/**
 * The codemode tool as the web app runs it. `createCodemodeExtension` builds
 * the definition but offers no seam for the time limit, so capture what it
 * registers (through a pi that only records the tool, forwarding everything
 * else to the real one) and wrap its `execute`.
 */
function codemodeDefinition(pi: ExtensionAPI, options: AssistantCodemodeOptions): ToolDefinition {
	let captured: ToolDefinition | undefined;
	const capture = {
		registerTool: (tool: ToolDefinition) => {
			captured = tool;
		}
	};
	const forwarding = new Proxy(capture, {
		get(target, property, receiver) {
			if (property in target) return Reflect.get(target, property, receiver);
			const value = (pi as unknown as Record<string | symbol, unknown>)[property];
			return typeof value === 'function'
				? (value as (...args: unknown[]) => unknown).bind(pi)
				: value;
		}
	}) as unknown as ExtensionAPI;
	createCodemodeExtension({ models: options.models ?? false })(forwarding);
	if (!captured) throw new Error('The codemode extension registered no tool.');
	return captured;
}

export function assistantCodemodeExtension(options: AssistantCodemodeOptions = {}) {
	return (pi: ExtensionAPI) => {
		const definition = codemodeDefinition(pi, options);
		const execute = definition.execute;
		definition.execute = async (toolCallId, params, signal, onUpdate, ctx) => {
			const limitMs = options.timeoutMs ?? SCRIPT_TIMEOUT_MS;
			const controller = new AbortController();
			const combined = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
			const clock: ScriptClock = {
				limitMs,
				spentMs: 0,
				since: performance.now(),
				waiting: new Set(),
				stopped: false,
				abort: () => controller.abort(new Error(`timed out after ${limitMs} ms`))
			};
			const key = clockKey(ctx.sessionManager.getSessionId(), toolCallId);
			clocks.set(key, clock);
			schedule(clock);
			try {
				return await execute(toolCallId, params, combined, onUpdate, ctx);
			} finally {
				clock.stopped = true;
				clearTimeout(clock.timer);
				clocks.delete(key);
			}
		};
		pi.registerTool(definition);
	};
}
