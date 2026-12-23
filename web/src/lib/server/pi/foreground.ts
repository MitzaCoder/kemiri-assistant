// Kept free of SvelteKit imports, like the guard, so tests can load it alone.

/**
 * Work the user is waiting on, on a model the whole box shares (qfe): a
 * command check while they watch a guard dialog, and a reply being written
 * for the ear. Subagents wait to start while any of it is in flight, so the
 * user's waits come first; a child already running is never stopped for it.
 *
 * The count lives on `globalThis` so Vite HMR does not lose it, and so every
 * module sees the same one.
 */

interface Foreground {
	count: number;
	waiters: Set<() => void>;
}

const store = globalThis as typeof globalThis & { __kemiriAssistantForeground?: Foreground };
const state: Foreground = (store.__kemiriAssistantForeground ??= { count: 0, waiters: new Set() });

/**
 * How long a wait for foreground work lasts before it starts anyway. A
 * dropped speech stream must not block a subagent forever.
 */
export const FOREGROUND_WAIT_MS = 60_000;

/**
 * Marks the start of a wait; call the returned function when it is over.
 * Idempotent, so a caller may release twice without unbalancing the count.
 */
export function beginForeground(): () => void {
	state.count++;
	let done = false;
	return () => {
		if (done) return;
		done = true;
		state.count--;
		if (state.count > 0) return;
		for (const wake of state.waiters) wake();
		state.waiters.clear();
	};
}

/**
 * Resolves once nothing is in flight, or after `timeoutMs` (default
 * `FOREGROUND_WAIT_MS`) so a leaked count cannot block starts forever.
 */
export async function whenForegroundIdle(timeoutMs = FOREGROUND_WAIT_MS): Promise<void> {
	if (state.count === 0) return;
	await new Promise<void>((resolve) => {
		const holder: { timer?: ReturnType<typeof setTimeout> } = {};
		const wake = () => {
			if (holder.timer) clearTimeout(holder.timer);
			state.waiters.delete(wake);
			resolve();
		};
		holder.timer = setTimeout(wake, timeoutMs);
		holder.timer.unref?.();
		state.waiters.add(wake);
	});
}
