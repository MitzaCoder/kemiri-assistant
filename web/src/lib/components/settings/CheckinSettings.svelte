<script lang="ts">
	import { changeId } from '#lib/offline/changes';
	import { offline } from '#lib/offline/store.svelte';
	import { offlineQuery } from '#lib/offline/query.svelte';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { ArrowRight, MessageCircleHeart, Moon, Plus, Sparkles, Sunset, X } from '@lucide/svelte';
	import {
		CLOCK_TIME,
		MAX_TIMES,
		inQuiet,
		minutesOf,
		type Checkin,
		type CheckinLanguage,
		type CheckinOverview,
		type CheckinSettings,
		type CheckinWindow
	} from '#lib/apps/checkins/types';
	import { checkInNow, getCheckins } from '#lib/checkins.remote';
	import { errorText } from '#lib/errors';
	import { encodeNotePath } from '#lib/notes/paths';
	import { m } from '#lib/paraglide/messages.js';
	import { toLocalTime } from '#lib/tasks/schedule';

	let { onsaved }: { onsaved: () => void } = $props();

	const remoteOverview = getCheckins();
	// Shown from the browser's copy when the server is out of reach, with the changes waiting to be sent.
	const overview = offlineQuery(remoteOverview, () => offline.checkins);
	/** The last overview that came, kept while the next one loads. */
	let shown = $state<CheckinOverview>();
	$effect(() => {
		if (overview.current) shown = overview.current;
	});

	$effect(() => {
		// Check-ins go out and get answered while the page is open.
		const timer = setInterval(() => {
			if (document.visibilityState === 'visible') void overview.refresh();
		}, 30_000);
		return () => clearInterval(timer);
	});

	const settings = $derived(shown?.settings);
	let now = $state(Date.now());
	$effect(() => {
		const timer = setInterval(() => (now = Date.now()), 30_000);
		return () => clearInterval(timer);
	});
	let error = $state<string>();
	let starting = $state(false);

	/** Saves a change, offline too: shown at once, and from the browser's copy until the server has it. */
	async function save(patch: Partial<CheckinSettings>) {
		if (!settings) return;
		error = undefined;
		const before = settings;
		const release = remoteOverview.withOverride((o) => ({
			...o,
			settings: { ...o.settings, ...patch }
		}));
		try {
			const outcome = await offline.submit({
				kind: 'checkins',
				id: changeId(),
				madeAt: Date.now(),
				patch,
				base: Object.fromEntries(
					Object.keys(patch).map((k) => [k, before[k as keyof CheckinSettings]])
				)
			});
			if (outcome.kind === 'refused') throw new Error(outcome.message);
			if (outcome.kind === 'needs-you') throw new Error(m.needs_you_toast());
			if (outcome.kind === 'sent') remoteOverview.set(outcome.result as CheckinOverview);
			else if (shown) shown = { ...shown, settings: { ...shown.settings, ...patch } };
			void offline.pull('checkins');
			onsaved();
		} catch (err) {
			error = m.settings_save_failed({ error: errorText(err) });
		} finally {
			release();
		}
	}

	async function startNow() {
		starting = true;
		error = undefined;
		try {
			const { sessionId } = await checkInNow();
			await goto(resolve('/(chat)/c/[id]', { id: sessionId }));
		} catch (err) {
			error = m.checkins_now_failed({ error: errorText(err) });
		} finally {
			starting = false;
		}
	}

	/** `HH:MM` of an instant, in the workspace's time zone, as the times are set in. */
	const clock = (ms: number) => toLocalTime(ms).slice(11, 16);

	/** A time with the minutes a shift moves it, wrapping around midnight. */
	function shifted(time: string, minutes: number) {
		const total = (((minutesOf(time) + minutes) % 1440) + 1440) % 1440;
		return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
	}

	function setTime(index: number, value: string) {
		if (!settings || !CLOCK_TIME.test(value) || settings.times[index] === value) return;
		const times = settings.times.map((t, i) => (i === index ? value : t));
		void save({ times: [...new Set(times)].sort((a, b) => minutesOf(a) - minutesOf(b)) });
	}

	function removeTime(index: number) {
		if (!settings) return;
		void save({ times: settings.times.filter((_, i) => i !== index) });
	}

	/** A new time three hours after the last, or noon, on a free hour. */
	function addTime() {
		if (!settings || settings.times.length >= MAX_TIMES) return;
		const last = settings.times.at(-1);
		let minute = last ? Math.min(minutesOf(last) + 180, 21 * 60) : 12 * 60;
		while (settings.times.includes(shifted('00:00', minute)) && minute < 23 * 60) minute += 60;
		const time = shifted('00:00', minute);
		if (settings.times.includes(time)) return;
		void save({ times: [...settings.times, time].sort((a, b) => minutesOf(a) - minutesOf(b)) });
	}

	const WINDOWS = [15, 30, 45, 60, 90];

	const LANGUAGES: { id: CheckinLanguage; label: () => string }[] = [
		{ id: 'auto', label: () => m.checkins_language_auto() },
		{ id: 'ro', label: () => 'Română' },
		{ id: 'en', label: () => 'English' }
	];

	const STATUS: Record<Checkin['status'], () => string> = {
		sending: () => m.checkins_status_sending(),
		pending: () => m.checkins_status_pending(),
		answered: () => m.checkins_status_answered(),
		finished: () => m.checkins_status_finished(),
		ignored: () => m.checkins_status_ignored(),
		skipped: () => m.checkins_status_skipped(),
		failed: () => m.checkins_status_failed()
	};

	const REASON: Record<NonNullable<Checkin['reason']>, () => string> = {
		phone: () => m.checkins_reason_phone(),
		burst: () => m.checkins_reason_burst(),
		window: () => m.checkins_reason_window(),
		manual: () => m.checkins_reason_manual(),
		busy: () => m.checkins_reason_busy({ assistant: offline.assistantName }),
		missed: () => m.checkins_reason_missed(),
		close: () => m.checkins_reason_close(),
		quiet: () => m.checkins_reason_quiet(),
		'nothing-new': () => m.checkins_reason_nothing_new()
	};

	function labelOf(c: { kind: Checkin['kind']; slot: string }) {
		if (c.kind === 'evening') return m.checkin_label_evening();
		if (c.kind === 'manual') return m.checkin_label_manual();
		return m.checkin_label({ time: c.slot });
	}

	type Entry =
		| { type: 'checkin'; at: number; checkin: Checkin }
		| { type: 'upcoming'; at: number; window: CheckinWindow };

	/** Today as a timeline: what went out or was skipped, then what is still to come. */
	const timeline = $derived.by((): Entry[] => {
		if (!shown) return [];
		const done: Entry[] = shown.today.map((checkin) => ({
			type: 'checkin',
			at: checkin.sentAt ?? checkin.coversFrom,
			checkin
		}));
		const upcoming: Entry[] = shown.upcoming.map((window) => ({
			type: 'upcoming',
			at: window.from,
			window
		}));
		return [...done, ...upcoming];
	});
</script>

{#if !settings}
	{#if overview.error}
		<p class="text-sm text-(--danger)" role="alert">
			{m.checkins_failed({ error: errorText(overview.error) })}
		</p>
	{:else}
		<div class="flex flex-col gap-3">
			{#each [0, 1, 2] as i (i)}
				<div class="h-24 animate-pulse rounded-2xl bg-(--surface-2)"></div>
			{/each}
		</div>
	{/if}
{:else}
	<section class="flex flex-col gap-1">
		<div class="hero settings-card overflow-hidden">
			<div class="flex items-start gap-3 px-4 pt-4 pb-3">
				<span class="badge grid size-10 shrink-0 place-items-center rounded-2xl">
					<MessageCircleHeart class="size-5" />
				</span>
				<p class="min-w-0 flex-1 text-sm leading-relaxed text-(--fg-muted)">
					{m.checkins_intro({ assistant: offline.assistantName })}
				</p>
			</div>
			<div class="settings-row">
				<div class="min-w-0 flex-1">
					<p class="font-medium">{m.checkins_enabled()}</p>
					<p class="text-xs text-(--fg-subtle)">{m.checkins_enabled_hint()}</p>
				</div>
				<button
					type="button"
					role="switch"
					class="switch"
					aria-checked={settings.enabled}
					aria-label={m.checkins_enabled()}
					onclick={() => save({ enabled: !settings.enabled })}
				></button>
			</div>
		</div>
		{#if error}
			<p class="px-1 pt-1 text-sm text-(--danger)" role="alert">{error}</p>
		{/if}
	</section>

	<section class="flex flex-col gap-1 pt-3">
		<div class="flex items-center justify-between gap-2 pr-1">
			<h2 class="settings-heading">{m.checkins_today()}</h2>
			<button
				type="button"
				class="chip h-7 px-2.5 text-xs text-(--color-accent-2)"
				onclick={startNow}
				disabled={starting}
			>
				<Sparkles class="size-3.5" />
				{m.checkins_now()}
			</button>
		</div>
		<div class="settings-card">
			{#if timeline.length === 0}
				<p class="px-4 py-5 text-sm text-(--fg-subtle)">
					{settings.enabled ? m.checkins_today_empty() : m.checkins_off()}
				</p>
			{:else}
				<ol class="timeline py-1">
					{#each timeline as entry (entry.type === 'checkin' ? `c${entry.checkin.id}` : `w${entry.window.kind}${entry.window.slot}`)}
						<li class="flex items-start gap-3 px-4 py-2.5">
							<span
								class="w-11 shrink-0 pt-0.5 text-sm font-medium tabular-nums"
								class:text-(--fg-subtle)={entry.type === 'upcoming'}
							>
								{entry.type === 'upcoming'
									? shifted(entry.window.slot, entry.window.shift)
									: clock(entry.at)}
							</span>
							<span
								class="dot mt-1.5 size-2.5 shrink-0 rounded-full"
								data-status={entry.type === 'checkin' ? entry.checkin.status : 'upcoming'}
							></span>
							<div class="min-w-0 flex-1">
								{#if entry.type === 'checkin'}
									{@const c = entry.checkin}
									<p class="flex flex-wrap items-baseline gap-x-2 text-sm">
										<span class="font-medium">{labelOf(c)}</span>
										<span class="status text-xs" data-status={c.status}>{STATUS[c.status]()}</span>
									</p>
									{#if c.reason || c.error}
										<p class="text-xs text-(--fg-subtle)">
											{c.error ?? (c.reason ? REASON[c.reason]() : '')}
										</p>
									{/if}
									{#if c.writes.length}
										<p class="text-xs text-(--fg-muted)">
											{m.checkins_saved_to()}
											{#each c.writes as note, i (note)}
												{#if i > 0},
												{/if}
												<a
													class="underline decoration-(--border-strong) underline-offset-2 hover:text-(--fg)"
													href={resolve('/(chat)/notes/[...path]', {
														path: encodeNotePath(note.replace(/\.md$/, ''))
													})}>{note.replace(/\.md$/, '')}</a
												>
											{/each}
										</p>
									{/if}
								{:else}
									{@const w = entry.window}
									<p class="flex flex-wrap items-baseline gap-x-2 text-sm">
										<span class="font-medium text-(--fg-muted)">{labelOf(w)}</span>
										<span class="text-xs text-(--fg-subtle)">
											{w.from <= now
												? m.checkins_open_now({ to: clock(w.to) })
												: m.checkins_upcoming({ from: clock(w.from), to: clock(w.to) })}
										</span>
									</p>
								{/if}
							</div>
							{#if entry.type === 'checkin' && entry.checkin.sessionId}
								<a
									class="chip h-7 shrink-0 px-2 text-xs"
									href={resolve('/(chat)/c/[id]', { id: entry.checkin.sessionId })}
								>
									{m.checkins_open()}
									<ArrowRight class="size-3.5" />
								</a>
							{/if}
						</li>
					{/each}
				</ol>
			{/if}
		</div>
	</section>

	<section class="flex flex-col gap-1 pt-3">
		<h2 class="settings-heading">{m.checkins_times()}</h2>
		<p class="px-1 pb-1 text-sm text-(--fg-muted)">
			{m.checkins_times_hint({ assistant: offline.assistantName })}
		</p>
		<div class="settings-card">
			<div class="flex flex-col gap-2 px-4 py-3">
				{#each settings.times as time, i (time)}
					{@const shift = settings.adaptive ? (shown?.shifts[time] ?? 0) : 0}
					{@const night = inQuiet(minutesOf(time), settings.quiet)}
					<div class="flex flex-wrap items-center gap-2">
						<input
							type="time"
							class="field"
							value={time}
							aria-label={m.checkins_times()}
							onchange={(e) => setTime(i, e.currentTarget.value)}
						/>
						<button
							type="button"
							class="icon-btn size-8"
							onclick={() => removeTime(i)}
							aria-label={m.checkins_time_remove({ time })}
							title={m.checkins_time_remove({ time })}
						>
							<X class="size-4" />
						</button>
						{#if night}
							<span class="text-xs text-(--warning)">{m.checkins_time_night()}</span>
						{:else if shift}
							<span class="text-xs text-(--fg-subtle)">
								{m.checkins_shifted({ time: shifted(time, shift) })}
							</span>
						{/if}
					</div>
				{/each}
				{#if settings.times.length < MAX_TIMES}
					<button
						type="button"
						class="chip -ml-2.5 self-start text-(--color-accent-2)"
						onclick={addTime}
					>
						<Plus class="size-4" />
						{m.checkins_time_add()}
					</button>
				{/if}
			</div>
			<div class="settings-row flex-wrap">
				<div class="min-w-0 flex-1">
					<p class="font-medium">{m.checkins_window()}</p>
					<p class="text-xs text-(--fg-subtle)">{m.checkins_window_hint()}</p>
				</div>
				<div
					class="flex shrink-0 flex-wrap gap-1"
					role="radiogroup"
					aria-label={m.checkins_window()}
				>
					{#each WINDOWS as minutes (minutes)}
						<button
							type="button"
							role="radio"
							class="choice"
							aria-checked={settings.window === minutes}
							onclick={() => save({ window: minutes })}
						>
							{m.checkins_window_value({ minutes })}
						</button>
					{/each}
				</div>
			</div>
			<div class="settings-row">
				<div class="min-w-0 flex-1">
					<p class="font-medium">{m.checkins_adaptive()}</p>
					<p class="text-xs text-(--fg-subtle)">{m.checkins_adaptive_hint()}</p>
				</div>
				<button
					type="button"
					role="switch"
					class="switch"
					aria-checked={settings.adaptive}
					aria-label={m.checkins_adaptive()}
					onclick={() => save({ adaptive: !settings.adaptive })}
				></button>
			</div>
		</div>
	</section>

	<section class="flex flex-col gap-1 pt-3">
		<h2 class="settings-heading flex items-center gap-1.5">
			<Sunset class="size-3.5" />
			{m.checkins_evening()}
		</h2>
		<p class="px-1 pb-1 text-sm text-(--fg-muted)">{m.checkins_evening_hint()}</p>
		<div class="settings-card">
			<div class="settings-row">
				<p class="min-w-0 flex-1 font-medium">{m.checkins_evening()}</p>
				<input
					type="time"
					class="field"
					value={settings.evening.at}
					aria-label={m.checkins_evening_at()}
					disabled={!settings.evening.enabled}
					onchange={(e) => {
						const at = e.currentTarget.value;
						if (CLOCK_TIME.test(at)) void save({ evening: { ...settings.evening, at } });
					}}
				/>
				<button
					type="button"
					role="switch"
					class="switch"
					aria-checked={settings.evening.enabled}
					aria-label={m.checkins_evening()}
					onclick={() =>
						save({ evening: { ...settings.evening, enabled: !settings.evening.enabled } })}
				></button>
			</div>
		</div>
	</section>

	<section class="flex flex-col gap-1 pt-3">
		<h2 class="settings-heading flex items-center gap-1.5">
			<Moon class="size-3.5" />
			{m.checkins_nights()}
		</h2>
		<p class="px-1 pb-1 text-sm text-(--fg-muted)">{m.checkins_nights_hint()}</p>
		<div class="settings-card">
			<div class="settings-row flex-wrap">
				<label class="flex items-center gap-2">
					<span class="text-(--fg-muted)">{m.checkins_nights_from()}</span>
					<input
						type="time"
						class="field"
						value={settings.quiet.from}
						onchange={(e) => {
							const from = e.currentTarget.value;
							if (CLOCK_TIME.test(from)) void save({ quiet: { ...settings.quiet, from } });
						}}
					/>
				</label>
				<label class="flex items-center gap-2">
					<span class="text-(--fg-muted)">{m.checkins_nights_to()}</span>
					<input
						type="time"
						class="field"
						value={settings.quiet.to}
						onchange={(e) => {
							const to = e.currentTarget.value;
							if (CLOCK_TIME.test(to)) void save({ quiet: { ...settings.quiet, to } });
						}}
					/>
				</label>
			</div>
		</div>
	</section>

	<section class="flex flex-col gap-1 pt-3">
		<h2 class="settings-heading">{m.checkins_language()}</h2>
		<div class="settings-card">
			<div class="settings-row">
				<div class="flex flex-wrap gap-1" role="radiogroup" aria-label={m.checkins_language()}>
					{#each LANGUAGES as language (language.id)}
						<button
							type="button"
							role="radio"
							class="choice"
							aria-checked={settings.language === language.id}
							onclick={() => save({ language: language.id })}
						>
							{language.label()}
						</button>
					{/each}
				</div>
			</div>
		</div>
		<p class="px-1 pt-1 text-xs text-(--fg-subtle)">{m.checkins_kept()}</p>
	</section>
{/if}

<style>
	.hero {
		background:
			radial-gradient(
				120% 140% at 0% 0%,
				color-mix(in oklab, var(--color-accent-3) 10%, transparent),
				transparent 60%
			),
			color-mix(in oklab, var(--surface) 60%, transparent);
	}
	.badge {
		background: var(--grad);
		color: white;
		box-shadow: 0 6px 16px -6px color-mix(in oklab, var(--color-accent-2) 60%, transparent);
	}
	.timeline li + li {
		border-top: 1px solid color-mix(in oklab, var(--border) 60%, transparent);
	}
	.dot {
		background: var(--fg-subtle);
	}
	.dot[data-status='pending'],
	.dot[data-status='sending'] {
		background: var(--color-accent-2);
		box-shadow: 0 0 0 3px color-mix(in oklab, var(--color-accent-2) 25%, transparent);
	}
	.dot[data-status='answered'],
	.dot[data-status='finished'] {
		background: var(--success);
	}
	.dot[data-status='failed'] {
		background: var(--danger);
	}
	.dot[data-status='upcoming'] {
		background: transparent;
		border: 1.5px dashed var(--border-strong);
	}
	.status {
		color: var(--fg-subtle);
	}
	.status[data-status='pending'] {
		color: var(--color-accent-2);
	}
	.status[data-status='answered'],
	.status[data-status='finished'] {
		color: var(--success);
	}
	.status[data-status='failed'] {
		color: var(--danger);
	}
	.field:disabled {
		opacity: 0.5;
	}
</style>
