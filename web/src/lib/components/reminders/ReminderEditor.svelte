<script lang="ts" module>
	import type { PhoneNotification } from '#lib/apps/notifications/types';
	import type { Reminder } from '#lib/apps/reminders/types';

	/**
	 * What the editor is for: a new reminder, about notifications (which
	 * the assistant drafts it from) or from scratch, or one to change: a
	 * suggestion to accept, one set, or one from the history to set again.
	 */
	export type ReminderTarget =
		{ kind: 'new'; sources?: PhoneNotification[] } | { kind: 'edit'; reminder: Reminder };
</script>

<script lang="ts">
	import { onMount } from 'svelte';
	import { fade, fly } from 'svelte/transition';
	import {
		AlarmClock,
		ArrowUp,
		CalendarClock,
		Check,
		CircleCheck,
		RotateCcw,
		Sparkles,
		Trash2,
		TriangleAlert,
		X
	} from '@lucide/svelte';
	import { portal } from '#lib/actions/portal';
	import { whoOf } from '#lib/apps/notifications/types';
	import { timePresets, type PresetId } from '#lib/apps/reminders/times';
	import { clockTime, fullTime } from '#lib/chat/time';
	import Orb from '#lib/components/Orb.svelte';
	import { errorText } from '#lib/errors';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime';
	import { offline } from '#lib/offline/store.svelte';
	import { draftReminder } from '#lib/reminders.remote';
	import { formatRunTime, fromLocalTime, TIME_ZONE, toLocalTime } from '#lib/tasks/schedule';
	import ReminderOrigin from './ReminderOrigin.svelte';

	/**
	 * Sets a reminder, or changes one: its text, its time from quick
	 * choices or any other, or what the user tells the assistant to write or
	 * change, which a model drafts (`server/apps/notifications/drafts.ts`)
	 * for them to look over. A new one about notifications starts as
	 * the assistant's draft of them.
	 */
	let { target, onclose }: { target: ReminderTarget; onclose: (changed: boolean) => void } =
		$props();

	// Each target gets its own editor (keyed by the caller), so the first values are enough.
	// svelte-ignore state_referenced_locally
	const reminder = target.kind === 'edit' ? target.reminder : undefined;
	// svelte-ignore state_referenced_locally
	const sources: (PhoneNotification | Reminder['notifications'][number])[] =
		target.kind === 'new' ? (target.sources ?? []) : target.reminder.notifications;
	const status = reminder?.status;
	/** Setting it again, from the history. */
	const again = status !== undefined && status !== 'suggested' && status !== 'set';

	let text = $state(reminder?.text ?? '');
	let at = $state(reminder?.at ?? 0);
	/** What the user changed themselves, which a draft arriving later leaves alone. */
	let typed = $state(false);
	let picked = $state(false);
	/** The "other time" field is open, with the time as typed. */
	let other = $state<string>();
	let asking = $state('');
	/** What the assistant is doing: writing the first draft, or changing it as asked. */
	let drafting = $state<'new' | 'change'>();
	let note = $state<{ text: string; tone: 'info' | 'warning' | 'danger' }>();
	let busy = $state(false);
	let now = $state(Date.now());
	$effect(() => {
		const timer = setInterval(() => (now = Date.now()), 30_000);
		return () => clearInterval(timer);
	});

	const presets = $derived(timePresets(now));
	const presetLabels: Record<PresetId, () => string> = {
		hour: m.reminder_preset_hour,
		evening: m.reminder_preset_evening,
		tomorrow: m.reminder_preset_tomorrow
	};
	const past = $derived(at > 0 && at <= now);
	const ready = $derived(text.trim() !== '' && at > now && !busy);
	const ids = sources.map((n) => n.id);
	/** A reminder the user writes themselves, with nothing for the assistant to draft from. */
	// svelte-ignore state_referenced_locally
	const blank = target.kind === 'new' && ids.length === 0;

	let textarea = $state<HTMLTextAreaElement>();

	/** A preset's time: its label says the day. */
	const hourOf = (ms: number) =>
		new Intl.DateTimeFormat(getLocale(), {
			timeZone: TIME_ZONE,
			hour: '2-digit',
			minute: '2-digit',
			hourCycle: 'h23'
		}).format(ms);

	onMount(() => {
		if (target.kind !== 'new' || blank) {
			textarea?.focus();
			return;
		}
		drafting = 'new';
		draftReminder({ notifications: ids })
			.then((draft) => {
				if (!typed) text = draft.text;
				if (!picked) at = draft.at;
				if (!draft.drafted)
					note = {
						text: m.reminder_draft_failed({
							assistant: offline.assistantName,
							error: draft.error ?? ''
						}),
						tone: 'warning'
					};
			})
			.catch((err) => (note = { text: errorText(err), tone: 'danger' }))
			.finally(() => {
				drafting = undefined;
				textarea?.focus();
			});
	});

	$effect(() => {
		// Grow with the text, up to five lines.
		void text;
		if (!textarea) return;
		textarea.style.height = 'auto';
		// scrollHeight leaves the border out, which would bring a scrollbar at one line.
		const border = textarea.offsetHeight - textarea.clientHeight;
		textarea.style.height = `${Math.min(textarea.scrollHeight + border, 132)}px`;
	});

	function pick(ms: number) {
		at = ms;
		picked = true;
		other = undefined;
	}

	function openOther() {
		other = toLocalTime(at > now ? at : presets[0].at);
	}

	function typedOther(value: string) {
		other = value;
		const ms = fromLocalTime(value);
		if (ms !== undefined) {
			at = ms;
			picked = true;
		}
	}

	async function ask(event: SubmitEvent) {
		event.preventDefault();
		const instruction = asking.trim();
		if (!instruction || drafting) return;
		drafting = 'change';
		note = undefined;
		const fresh = !text.trim();
		try {
			const draft = await draftReminder({
				notifications: ids,
				current: text.trim() && at > 0 ? { text: text.trim(), at } : undefined,
				instruction
			});
			if (draft.drafted) {
				text = draft.text;
				at = draft.at;
				typed = picked = true;
				other = undefined;
				asking = '';
				note = {
					text: fresh
						? m.reminder_drafted({ assistant: offline.assistantName })
						: m.reminder_changed({ assistant: offline.assistantName }),
					tone: 'info'
				};
			} else {
				const failed = fresh ? m.reminder_draft_new_failed : m.reminder_change_failed;
				note = {
					text: failed({ assistant: offline.assistantName, error: draft.error ?? '' }),
					tone: 'danger'
				};
			}
		} catch (err) {
			const failed = fresh ? m.reminder_draft_new_failed : m.reminder_change_failed;
			note = {
				text: failed({ assistant: offline.assistantName, error: errorText(err) }),
				tone: 'danger'
			};
		} finally {
			drafting = undefined;
		}
	}

	async function run(fn: () => Promise<unknown>) {
		busy = true;
		note = undefined;
		try {
			await fn();
			onclose(true);
		} catch (err) {
			note = { text: errorText(err), tone: 'danger' };
		} finally {
			busy = false;
		}
	}

	// Offline too: set at once on screen, sent when the network is back. Drafting needs the server.
	const save = () =>
		run(() =>
			reminder
				? offline.remind(reminder, 'set', { text: text.trim(), at })
				: offline.remind(undefined, 'create', { text: text.trim(), at, notifications: ids })
		);

	const act = (action: 'done' | 'cancel') =>
		reminder && run(() => offline.remind(reminder, action));

	const remove = () => reminder && run(() => offline.remind(reminder, 'delete'));

	// svelte-ignore state_referenced_locally
	const title = again
		? m.reminder_again()
		: target.kind === 'new'
			? m.reminder_new()
			: m.reminder_edit();
</script>

<svelte:window
	onkeydown={(e) => {
		if (e.key === 'Escape') {
			e.stopPropagation();
			onclose(false);
		}
	}}
/>

<div
	use:portal
	class="fixed inset-0 z-50 grid place-items-end bg-black/45 backdrop-blur-sm sm:place-items-center sm:p-3"
	transition:fade={{ duration: 150 }}
	onclick={(e) => e.target === e.currentTarget && onclose(false)}
	role="presentation"
>
	<div
		class="sheet flex max-h-[92dvh] w-full flex-col overflow-hidden border border-(--border) bg-(--bg) shadow-(--shadow-lg) sm:max-w-md sm:rounded-3xl"
		transition:fly={{ y: 40, duration: 200 }}
		role="dialog"
		aria-modal="true"
		aria-labelledby="reminder-title"
	>
		<header class="flex items-center gap-3 px-5 pt-4 pb-2">
			<span class="badge grid size-8 shrink-0 place-items-center rounded-full">
				<AlarmClock class="size-4" />
			</span>
			<h2 id="reminder-title" class="min-w-0 flex-1 truncate text-base font-semibold">
				{title}
			</h2>
			<button
				type="button"
				class="icon-btn size-9"
				aria-label={m.reminder_close()}
				title={m.reminder_close()}
				onclick={() => onclose(false)}><X class="size-4.5" /></button
			>
		</header>

		<div class="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 pt-1 pb-4">
			{#if sources.length}
				<ul class="sources flex max-h-32 flex-col gap-1.5 overflow-y-auto rounded-xl px-3 py-2">
					{#each sources.toReversed() as n (n.id)}
						<li class="min-w-0">
							<p class="flex items-baseline gap-2 text-xs text-(--fg-subtle)">
								<span class="min-w-0 flex-1 truncate">{n.app} · {whoOf(n)}</span>
								<time title={fullTime(n.postedAt)} class="shrink-0 tabular-nums"
									>{clockTime(n.postedAt)}</time
								>
							</p>
							{#if n.text}
								<p class="wrap line-clamp-2 text-sm text-(--fg-muted)">{n.text}</p>
							{/if}
						</li>
					{/each}
				</ul>
			{/if}
			{#if reminder}
				<p class="-mt-2 flex px-1">
					<ReminderOrigin {reminder} onnavigate={() => onclose(false)} />
				</p>
			{/if}

			{#if reminder?.suspect}
				<p class="warning flex gap-2 rounded-xl px-3 py-2 text-xs" role="note">
					<TriangleAlert class="mt-px size-3.5 shrink-0" />
					<span>{m.reminder_suspect({ assistant: offline.assistantName })}</span>
				</p>
			{/if}

			<label class="flex flex-col gap-1.5">
				<span class="label">{m.reminder_text()}</span>
				<span class="relative">
					<textarea
						bind:this={textarea}
						bind:value={text}
						oninput={() => (typed = true)}
						onkeydown={(e) => {
							// The text is one line: Enter sets the reminder.
							if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
								e.preventDefault();
								if (ready) void save();
							}
						}}
						rows="1"
						maxlength="300"
						class="field w-full resize-none"
						class:shimmer={drafting === 'new' && !text}
						placeholder={drafting === 'new'
							? m.reminder_drafting({ assistant: offline.assistantName })
							: m.reminder_text_placeholder()}
						disabled={drafting === 'change'}></textarea>
				</span>
			</label>

			<div class="flex flex-col gap-2">
				<p class="flex items-baseline gap-2">
					<span class="label">{m.reminder_time()}</span>
					{#if at > 0}
						<time
							class={['text-sm font-medium', past && 'text-(--warning)']}
							datetime={new Date(at).toISOString()}>{formatRunTime(at, getLocale())}</time
						>
					{:else if drafting === 'new'}
						<span class="shimmer h-4 w-28 rounded"></span>
					{/if}
				</p>
				<div class="flex flex-wrap gap-1.5" role="group" aria-label={m.reminder_time()}>
					{#each presets as preset (preset.id)}
						<button
							type="button"
							class="option"
							aria-pressed={at === preset.at && other === undefined}
							disabled={drafting === 'change'}
							onclick={() => pick(preset.at)}
						>
							{presetLabels[preset.id]()}
							<span class="text-(--fg-subtle) tabular-nums">{hourOf(preset.at)}</span>
						</button>
					{/each}
					<button
						type="button"
						class="option"
						aria-pressed={other !== undefined || (at > 0 && !presets.some((p) => p.at === at))}
						disabled={drafting === 'change'}
						onclick={openOther}
					>
						<CalendarClock class="size-3.5" />
						{m.reminder_preset_other()}
					</button>
				</div>
				{#if other !== undefined}
					<label class="flex flex-col gap-1 text-xs text-(--fg-subtle)" transition:fade>
						<span>{TIME_ZONE}</span>
						<input
							type="datetime-local"
							class="field max-w-64"
							value={other}
							oninput={(e) => typedOther(e.currentTarget.value)}
						/>
					</label>
				{/if}
				{#if past}
					<p class="text-xs text-(--warning)">{m.reminder_past()}</p>
				{/if}
			</div>

			<form class="ask flex items-center gap-2 rounded-2xl py-1 pr-1 pl-3" onsubmit={ask}>
				<Sparkles class="size-4 shrink-0 text-(--color-accent-2)" />
				<input
					bind:value={asking}
					class="h-9 min-w-0 flex-1 bg-transparent outline-none"
					placeholder={blank ? m.reminder_ask_new_placeholder() : m.reminder_ask_placeholder()}
					aria-label={blank
						? m.reminder_ask_new({ assistant: offline.assistantName })
						: m.reminder_ask({ assistant: offline.assistantName })}
					maxlength="500"
					disabled={drafting !== undefined}
					enterkeyhint="send"
				/>
				<button
					type="submit"
					class="send grid size-8 shrink-0 place-items-center rounded-full"
					aria-label={m.reminder_ask_send({ assistant: offline.assistantName })}
					title={m.reminder_ask_send({ assistant: offline.assistantName })}
					disabled={!asking.trim() || drafting !== undefined}
				>
					{#if drafting === 'change'}
						<Orb size={16} active />
					{:else}
						<ArrowUp class="size-4" />
					{/if}
				</button>
			</form>
			{#if drafting === 'change'}
				<p class="-mt-2 px-1 text-xs text-(--fg-subtle)" role="status">
					{text.trim()
						? m.reminder_changing({ assistant: offline.assistantName })
						: m.reminder_drafting({ assistant: offline.assistantName })}
				</p>
			{/if}

			{#if note}
				<p
					class={[
						'-mt-1 px-1 text-xs',
						{
							info: 'text-(--fg-subtle)',
							warning: 'text-(--warning)',
							danger: 'text-(--danger)'
						}[note.tone]
					]}
					role={note.tone === 'danger' ? 'alert' : 'status'}
				>
					{note.text}
				</p>
			{/if}
		</div>

		<footer
			class="flex items-center gap-2 border-t border-(--border) px-5 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
		>
			{#if status === 'suggested'}
				<button type="button" class="btn ghost" disabled={busy} onclick={() => act('cancel')}>
					<X class="size-4" />
					{m.reminder_dismiss()}
				</button>
			{:else if status === 'set'}
				<button type="button" class="btn ghost" disabled={busy} onclick={() => act('cancel')}>
					<X class="size-4" />
					<span class="hidden sm:inline">{m.reminder_cancel()}</span>
					<span class="sm:hidden">{m.cancel()}</span>
				</button>
				<button type="button" class="btn ghost" disabled={busy} onclick={() => act('done')}>
					<CircleCheck class="size-4" />
					{m.reminder_mark_done()}
				</button>
			{:else if again}
				<button type="button" class="btn ghost" disabled={busy} onclick={remove}>
					<Trash2 class="size-4" />
					{m.reminder_remove()}
				</button>
			{/if}
			<button type="button" class="btn primary ml-auto" disabled={!ready} onclick={save}>
				{#if again}<RotateCcw class="size-4" />{:else}<Check class="size-4" />{/if}
				{again
					? m.reminder_again()
					: status === 'set'
						? m.reminder_save()
						: status === 'suggested'
							? m.reminder_accept()
							: m.reminder_set()}
			</button>
		</footer>
	</div>
</div>

<style>
	.sheet {
		border-radius: 1.5rem 1.5rem 0 0;
	}
	@media (min-width: 640px) {
		.sheet {
			border-radius: 1.5rem;
		}
	}
	.badge {
		color: var(--color-accent-2);
		background: color-mix(in oklab, var(--color-accent-2) 14%, transparent);
	}
	.sources {
		background: color-mix(in oklab, var(--fg) 4%, transparent);
	}
	.wrap {
		overflow-wrap: anywhere;
	}
	.label {
		font-size: 0.6875rem;
		font-weight: 600;
		letter-spacing: 0.025em;
		text-transform: uppercase;
		color: var(--fg-subtle);
	}
	.field {
		border-radius: 0.75rem;
		border: 1px solid var(--border);
		background: var(--bg);
		padding: 0.5rem 0.75rem;
		font-size: 1rem;
		line-height: 1.4;
		color: var(--fg);
		outline: none;
		transition: border-color 0.15s;
	}
	.field:focus {
		border-color: var(--color-accent-2);
	}
	.field:disabled {
		opacity: 0.6;
	}
	.option {
		display: inline-flex;
		align-items: center;
		gap: 0.375rem;
		height: 2.25rem;
		padding: 0 0.8rem;
		border-radius: 999px;
		border: 1px solid var(--border);
		font-size: 0.8125rem;
		font-weight: 500;
		color: var(--fg-muted);
		transition:
			background 0.15s,
			border-color 0.15s,
			color 0.15s;
	}
	.option:hover {
		background: var(--surface-2);
		color: var(--fg);
	}
	.option[aria-pressed='true'] {
		border-color: var(--color-accent-2);
		background: color-mix(in oklab, var(--color-accent-2) 10%, transparent);
		color: var(--fg);
	}
	.option:disabled {
		opacity: 0.5;
	}
	.ask {
		border: 1px solid color-mix(in oklab, var(--color-accent-2) 30%, var(--border));
		background: color-mix(in oklab, var(--color-accent-2) 4%, var(--bg));
		transition: border-color 0.15s;
	}
	.ask:focus-within {
		border-color: var(--color-accent-2);
	}
	.ask input {
		font-size: 1rem;
	}
	.send {
		color: white;
		background: var(--grad);
		transition: opacity 0.15s;
	}
	.send:disabled {
		opacity: 0.35;
	}
	@media (min-width: 640px) {
		.field,
		.ask input {
			font-size: 0.875rem;
		}
	}
	.btn {
		display: inline-flex;
		align-items: center;
		gap: 0.4rem;
		height: 2.5rem;
		padding: 0 1.1rem;
		border-radius: 999px;
		font-size: 0.875rem;
		font-weight: 550;
		transition:
			background 0.15s,
			opacity 0.15s;
	}
	.btn.ghost {
		padding: 0 0.8rem;
		color: var(--fg-muted);
	}
	.btn.ghost:hover {
		background: var(--surface-2);
		color: var(--fg);
	}
	.btn.primary {
		color: white;
		background: var(--grad);
	}
	.btn:disabled {
		opacity: 0.5;
	}
	.shimmer {
		background: linear-gradient(
			90deg,
			color-mix(in oklab, var(--fg) 4%, transparent) 25%,
			color-mix(in oklab, var(--color-accent-2) 14%, transparent) 50%,
			color-mix(in oklab, var(--fg) 4%, transparent) 75%
		);
		background-size: 200% 100%;
		animation: shimmer 1.4s linear infinite;
	}
	span.shimmer {
		display: inline-block;
	}
	@keyframes shimmer {
		from {
			background-position: 200% 0;
		}
		to {
			background-position: -200% 0;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.shimmer {
			animation: none;
		}
	}
	.warning {
		border: 1px solid color-mix(in oklab, var(--warning) 40%, transparent);
		background: color-mix(in oklab, var(--warning) 8%, transparent);
	}
	.warning :global(svg) {
		color: var(--warning);
	}
</style>
