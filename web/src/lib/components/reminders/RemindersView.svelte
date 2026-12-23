<script lang="ts" module>
	import { SvelteSet } from 'svelte/reactivity';

	/**
	 * Reminder rows open for details, kept while the app runs, the way
	 * `NeedsYou` keeps what is unfolded; not across restarts.
	 */
	const openRows = new SvelteSet<number>();
</script>

<script lang="ts">
	import { tick } from 'svelte';
	import { slide } from 'svelte/transition';
	import { page } from '$app/state';
	import {
		AlarmClock,
		CalendarClock,
		Check,
		ChevronDown,
		CircleCheck,
		Clock,
		Ellipsis,
		Pencil,
		Plus,
		RotateCcw,
		Search,
		Sparkles,
		Trash2,
		TriangleAlert,
		WifiOff,
		X
	} from '@lucide/svelte';
	import { byDay, byDayOf } from '#lib/apps/reminders/days';
	import { DEFAULT_SECTIONS, loadSections, saveSections } from '#lib/apps/reminders/sections';
	import { timePresets, type PresetId } from '#lib/apps/reminders/times';
	import type { Reminder, ReminderList, ReminderStatus } from '#lib/apps/reminders/types';
	import { whoOf } from '#lib/apps/notifications/types';
	import { clockTime, fullTime } from '#lib/chat/time';
	import Orb from '#lib/components/Orb.svelte';
	import Menu from '#lib/components/ui/Menu.svelte';
	import PageHeader from '#lib/components/ui/PageHeader.svelte';
	import { errorText } from '#lib/errors';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime';
	import { getReminders } from '#lib/reminders.remote';
	import { offline } from '#lib/offline/store.svelte';
	import { offlineQuery } from '#lib/offline/query.svelte';
	import { reminderList, remindersEmpty } from '#lib/offline/views';
	import { formatRunTime, TIME_ZONE } from '#lib/tasks/schedule';
	import ReminderEditor, { type ReminderTarget } from './ReminderEditor.svelte';
	import ReminderOrigin from './ReminderOrigin.svelte';

	/**
	 * Every reminder (`apps/reminders`): what the assistant suggests from
	 * notifications, to review; what is set, by day; and the history,
	 * folded away, to look back through and set again. `?id=` shows one.
	 */

	const HISTORY_PAGE = 30;
	/** Suggestions shown before "Show more". */
	const PREVIEW = 3;

	let typed = $state('');
	/** What was typed, once typing pauses, so each key does not ask the server. */
	let text = $state('');
	let historyLimit = $state(HISTORY_PAGE);
	let allSuggestions = $state(false);

	$effect(() => {
		const value = typed.trim();
		const timer = setTimeout(() => (text = value), 250);
		return () => clearTimeout(timer);
	});

	// The server's list, or offline the browser's copy, searched the same way, with what waits to be sent.
	const list = $derived(
		offlineQuery(getReminders({ text: text || undefined, history: historyLimit }), () =>
			offline.reminders
				? reminderList(offline.reminders, text || undefined, historyLimit)
				: undefined
		)
	);
	/** The last list that came, kept while the next one loads so the page doesn't blink. */
	let shown = $state<ReminderList>();
	$effect(() => {
		if (list.current) shown = list.current;
	});

	$effect(() => {
		document.title = `${m.reminders()} · Kemiri Assistant`;
	});

	let now = $state(Date.now());
	$effect(() => {
		// Reminders go off and suggestions come while the page is open.
		const query = list;
		const timer = setInterval(() => {
			now = Date.now();
			if (document.visibilityState === 'visible') void query.refresh();
		}, 15_000);
		return () => clearInterval(timer);
	});

	/** Which sections are open, kept on this device (`localStorage`). */
	const storage = typeof localStorage === 'undefined' ? undefined : localStorage;
	const openSections = $state({ ...DEFAULT_SECTIONS, ...loadSections(storage) });
	$effect(() => {
		// Read each one so the effect runs on any change.
		saveSections(storage, {
			suggested: openSections.suggested,
			upcoming: openSections.upcoming,
			history: openSections.history
		});
	});
	const toggle = (section: 'suggested' | 'upcoming' | 'history') => {
		openSections[section] = !openSections[section];
	};

	const searching = $derived(text !== '');
	const empty = $derived(shown !== undefined && !searching && remindersEmpty(shown));
	const noMatches = $derived(searching && shown !== undefined && remindersEmpty(shown));

	// While searching, a section shows only when it has hits, and open; the saved state is untouched.
	const showSuggested = $derived((shown?.suggested.length ?? 0) > 0);
	const showUpcoming = $derived((shown?.upcoming.length ?? 0) > 0 || !searching);
	const showHistory = $derived((shown?.historyCount ?? 0) > 0);
	const suggestedOpen = $derived(searching ? showSuggested : openSections.suggested);
	const upcomingOpen = $derived(searching ? showUpcoming : openSections.upcoming);
	const historyOpen = $derived(searching ? showHistory : openSections.history);

	const days = $derived(byDay(shown?.upcoming ?? [], now));
	/** The history, by the day it closed, newest first. */
	const historyDays = $derived(byDayOf(shown?.history ?? [], (r) => r.closedAt ?? r.at, now));
	const presets = $derived(timePresets(now));
	const presetLabels: Record<PresetId, () => string> = {
		hour: m.reminder_preset_hour,
		evening: m.reminder_preset_evening,
		tomorrow: m.reminder_preset_tomorrow
	};
	const statusLabels: Record<ReminderStatus, () => string> = {
		suggested: m.reminders_review,
		set: m.reminders_upcoming,
		fired: m.reminder_status_fired,
		done: m.reminder_status_done,
		dismissed: m.reminder_status_dismissed,
		cancelled: m.reminder_status_cancelled
	};

	const hourOf = (ms: number) =>
		new Intl.DateTimeFormat(getLocale(), {
			timeZone: TIME_ZONE,
			hour: '2-digit',
			minute: '2-digit',
			hourCycle: 'h23'
		}).format(ms);

	function dayLabel(day: { day: string; kind: string }) {
		if (day.kind === 'today') return m.today();
		if (day.kind === 'tomorrow') return m.tomorrow();
		const [year, month, date] = day.day.split('-').map(Number);
		return new Intl.DateTimeFormat(getLocale(), {
			weekday: 'long',
			day: 'numeric',
			month: 'long',
			timeZone: 'UTC'
		}).format(Date.UTC(year, month - 1, date));
	}

	let busy = $state<number>();
	let errors = $state<Record<number, string>>({});

	async function act(r: Reminder, fn: () => Promise<unknown>) {
		busy = r.id;
		delete errors[r.id];
		try {
			await fn();
			await list.refresh();
		} catch (err) {
			errors[r.id] = errorText(err);
		} finally {
			busy = undefined;
		}
	}

	// Offline too: done at once on screen, sent when the network is back.
	const setAt = (r: Reminder, at: number) => act(r, () => offline.remind(r, 'set', { at }));
	const accept = (r: Reminder) => act(r, () => offline.remind(r, 'set'));
	const done = (r: Reminder) => act(r, () => offline.remind(r, 'done'));
	const cancel = (r: Reminder) => act(r, () => offline.remind(r, 'cancel'));
	const remove = (r: Reminder) =>
		confirm(m.reminder_remove_confirm({ text: r.text })) &&
		act(r, () => offline.remind(r, 'delete'));

	/** The editor, keyed so each target gets a fresh one. */
	let editing = $state<{ key: string; target: ReminderTarget }>();
	const edit = (r: Reminder) =>
		(editing = { key: `r${r.id}:${r.status}`, target: { kind: 'edit', reminder: r } });
	const create = () => (editing = { key: `new${Date.now()}`, target: { kind: 'new' } });

	function closeEditor(changed: boolean) {
		editing = undefined;
		if (changed) void list.refresh();
	}

	/** The reminder `?id=` asks for, shown once it is in the list. */
	const wanted = $derived(Number(page.url.searchParams.get('id')) || undefined);
	let flashed = $state<number>();
	$effect(() => {
		const id = wanted;
		if (!id || !shown || flashed === id) return;
		const all = [...shown.suggested, ...shown.upcoming, ...shown.history];
		if (!all.some((r) => r.id === id)) return;
		flashed = id;
		openRows.add(id);
		if (shown.history.some((r) => r.id === id)) openSections.history = true;
		else if (shown.upcoming.some((r) => r.id === id)) openSections.upcoming = true;
		else {
			openSections.suggested = true;
			if (shown.suggested.findIndex((r) => r.id === id) >= PREVIEW) allSuggestions = true;
		}
		// After a group or the history opens (a 180 ms slide), so it lands in the middle.
		void tick().then(() =>
			setTimeout(() => {
				const row = document.getElementById(`reminder-${id}`);
				row?.scrollIntoView({ block: 'center' });
				row?.focus();
			}, 220)
		);
	});
</script>

{#snippet menu(r: Reminder)}
	<Menu title={r.text} align="end" side="below" width="w-64">
		{#snippet trigger({ toggle, open })}
			<button
				type="button"
				class="icon-btn size-9"
				aria-expanded={open}
				aria-label={m.reminder_actions({ text: r.text })}
				title={m.reminder_actions({ text: r.text })}
				disabled={busy === r.id}
				onclick={toggle}><Ellipsis class="size-4.5" /></button
			>
		{/snippet}
		{#snippet children({ close })}
			<div class="flex flex-col py-1.5">
				<p class="heading px-4 pt-1.5 pb-1">{m.reminder_move()}</p>
				{#each presets as preset (preset.id)}
					<button
						type="button"
						class="item"
						onclick={() => {
							close();
							void setAt(r, preset.at);
						}}
					>
						<Clock class="size-4" />
						<span class="flex-1">{presetLabels[preset.id]()}</span>
						<span class="text-(--fg-subtle) tabular-nums">{hourOf(preset.at)}</span>
					</button>
				{/each}
				<hr class="my-1.5 border-(--border)" />
				<button
					type="button"
					class="item"
					onclick={() => {
						close();
						edit(r);
					}}
				>
					<Pencil class="size-4" />
					{m.reminder_edit_action()}
				</button>
				<button
					type="button"
					class="item"
					onclick={() => {
						close();
						void cancel(r);
					}}
				>
					<X class="size-4" />
					{m.reminder_cancel()}
				</button>
			</div>
		{/snippet}
	</Menu>
{/snippet}

{#snippet error(r: Reminder)}
	{#if errors[r.id]}
		<p class="text-xs text-(--danger)" role="alert">{errors[r.id]}</p>
	{/if}
	{#if offline.pendingReminders.has(r.id)}
		<p class="flex items-center gap-1.5 text-xs text-(--fg-subtle)">
			<WifiOff class="size-3" />
			{m.change_waiting()}
		</p>
	{/if}
{/snippet}

{#snippet suspect()}
	<span class="suspect" title={m.reminder_suspect({ assistant: offline.assistantName })}>
		<TriangleAlert class="size-3 shrink-0" />
		{m.reminder_suspect_short({ assistant: offline.assistantName })}
	</span>
{/snippet}

{#snippet expander(r: Reminder)}
	<button
		type="button"
		class="icon-btn size-9 shrink-0"
		aria-expanded={openRows.has(r.id)}
		aria-controls="reminder-details-{r.id}"
		aria-label={m.reminder_details({ text: r.text })}
		title={m.reminder_details({ text: r.text })}
		onclick={() => {
			if (openRows.has(r.id)) openRows.delete(r.id);
			else openRows.add(r.id);
		}}
	>
		<ChevronDown class={['size-4.5 transition-transform', openRows.has(r.id) && 'rotate-180']} />
	</button>
{/snippet}

{#snippet details(r: Reminder, due: boolean)}
	<div class="flex flex-col gap-1.5 pt-1">
		{#if r.notifications.length}
			<ul class="sources flex flex-col gap-1.5 rounded-xl px-3 py-2">
				{#each r.notifications.toReversed() as n (n.id)}
					<li class="min-w-0">
						<p class="flex items-baseline gap-2 text-xs text-(--fg-subtle)">
							<span class="min-w-0 flex-1 truncate">{n.app} · {whoOf(n)}</span>
							<time title={fullTime(n.postedAt)} class="shrink-0 tabular-nums"
								>{clockTime(n.postedAt)}</time
							>
						</p>
						{#if n.text}
							<p class="wrap text-sm whitespace-pre-line text-(--fg-muted)">{n.text}</p>
						{/if}
					</li>
				{/each}
			</ul>
		{/if}
		<p class="flex min-w-0 px-1"><ReminderOrigin reminder={r} /></p>
		{#if r.suspect}
			<p class="warning flex gap-2 rounded-xl px-3 py-2 text-xs" role="note">
				<TriangleAlert class="mt-px size-3.5 shrink-0" />
				<span>{m.reminder_suspect({ assistant: offline.assistantName })}</span>
			</p>
		{/if}
		<p class="flex flex-wrap gap-x-3 gap-y-0.5 px-1 text-xs text-(--fg-subtle)">
			{#if due}<span>{m.reminder_due({ time: formatRunTime(r.at, getLocale()) })}</span>{/if}
			<span>{m.reminder_created({ time: formatRunTime(r.createdAt, getLocale()) })}</span>
			{#if r.editedAt !== r.createdAt}
				<span>{m.reminder_edited({ time: formatRunTime(r.editedAt, getLocale()) })}</span>
			{/if}
		</p>
	</div>
{/snippet}

<div class="flex h-full min-w-0 flex-col">
	<PageHeader title={m.reminders()}>
		{#snippet actions()}
			<button type="button" class="chip new" onclick={create} title={m.reminder_new()}>
				<Plus class="size-4" />
				<span class="hidden sm:inline">{m.reminder_new()}</span>
			</button>
		{/snippet}
	</PageHeader>

	<div class="min-h-0 flex-1 overflow-y-auto overscroll-contain">
		<div class="mx-auto flex w-full max-w-3xl flex-col gap-3 px-4 pt-2 pb-8 sm:px-6">
			{#if list.error && !shown}
				<p class="text-sm text-(--danger)" role="alert">
					{m.reminders_failed({ error: errorText(list.error) })}
				</p>
			{:else if !shown}
				<div class="flex justify-center py-12"><Orb size={32} active /></div>
			{:else if empty}
				<div class="flex flex-col items-center gap-3 px-6 py-16 text-center">
					<span class="badge grid size-12 place-items-center rounded-full">
						<AlarmClock class="size-6" />
					</span>
					<p class="font-medium">{m.reminders_empty_title()}</p>
					<p class="max-w-sm text-sm text-(--fg-subtle)">
						{m.reminders_empty({ assistant: offline.assistantName })}
					</p>
					<button type="button" class="btn primary mt-2" onclick={create}>
						<Plus class="size-4" />
						{m.reminder_new()}
					</button>
				</div>
			{:else}
				<label class="search flex items-center gap-2 rounded-xl px-3.5">
					<Search class="size-4 shrink-0 text-(--fg-subtle)" />
					<input
						type="search"
						bind:value={typed}
						placeholder={m.reminders_search()}
						aria-label={m.reminders_search()}
						class="h-10 min-w-0 flex-1 bg-transparent outline-none"
					/>
				</label>

				{#if list.error}
					<p class="warning flex items-center gap-2 rounded-xl px-3 py-2 text-xs" role="status">
						<TriangleAlert class="size-3.5 shrink-0" />
						<span>{m.reminders_refresh_failed()}</span>
						<span aria-hidden="true">·</span>
						<button
							type="button"
							class="font-medium text-(--color-accent-2) hover:underline"
							onclick={() => void list.refresh()}>{m.retry()}</button
						>
					</p>
				{/if}

				{#if noMatches}
					<div class="flex flex-col items-center gap-3 px-6 py-16 text-center">
						<span class="badge grid size-12 place-items-center rounded-full">
							<Search class="size-6" />
						</span>
						<p class="font-medium">{m.reminders_no_match()}</p>
					</div>
				{:else}
					{#if showSuggested}
						{@const all = shown.suggested.length}
						{@const visible =
							allSuggestions || searching ? shown.suggested : shown.suggested.slice(0, PREVIEW)}
						<section class="flex flex-col gap-2" aria-labelledby="review-title">
							<button
								id="review-title"
								type="button"
								class="heading toggle flex w-full items-center gap-1.5 rounded-lg px-1 pt-2 pb-1 text-left"
								aria-expanded={suggestedOpen}
								aria-controls="reminders-suggested"
								disabled={searching}
								onclick={() => toggle('suggested')}
							>
								<Sparkles class="size-3.5" />
								{m.reminders_review()}
								<span class="count">{all}</span>
								<ChevronDown
									class={['size-3.5 transition-transform', suggestedOpen && 'rotate-180']}
								/>
							</button>
							<p class="-mt-1 px-1 text-xs text-(--fg-subtle)">
								{m.reminders_review_hint({ assistant: offline.assistantName })}
							</p>
							<div id="reminders-suggested" class="flex flex-col gap-2">
								{#if suggestedOpen}
									<ul class="card suggestions">
										{#each visible as r (r.id)}
											{@const past = r.at <= now}
											{@const open = openRows.has(r.id)}
											<li
												id="reminder-{r.id}"
												tabindex="-1"
												class="flex items-start gap-2 py-3 pr-2 pl-4"
												class:flash={flashed === r.id}
											>
												<div class="flex min-w-0 flex-1 flex-col gap-1.5">
													<button
														type="button"
														class="wrap text-left text-[0.9375rem] font-medium hover:text-(--color-accent-2)"
														disabled={busy === r.id}
														onclick={() => edit(r)}>{r.text}</button
													>
													<p
														class="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-(--fg-subtle)"
													>
														<span class="status {r.status}">{statusLabels[r.status]()}</span>
														<span class="flex items-center gap-1" class:late={past}>
															<Clock class="size-3 shrink-0" />
															<time
																datetime={new Date(r.at).toISOString()}
																class:line-through={past}>{formatRunTime(r.at, getLocale())}</time
															>
														</span>
														<span class="flex min-w-0"><ReminderOrigin reminder={r} compact /></span
														>
														{#if r.suspect}{@render suspect()}{/if}
													</p>
													{@render error(r)}
													<div id="reminder-details-{r.id}">
														{#if open}{@render details(r, false)}{/if}
													</div>
												</div>
												{#if past}
													<button
														type="button"
														class="chip shrink-0"
														disabled={busy === r.id}
														title={m.reminder_past()}
														onclick={() => edit(r)}
													>
														<CalendarClock class="size-3.5" />
														<span class="hidden sm:inline">{m.reminder_pick_time()}</span>
													</button>
												{:else}
													<button
														type="button"
														class="btn primary small shrink-0"
														disabled={busy === r.id}
														aria-label={m.reminder_accept()}
														title={m.reminder_accept()}
														onclick={() => accept(r)}
													>
														<Check class="size-3.5" />
														<span class="hidden sm:inline">{m.reminder_accept()}</span>
													</button>
												{/if}
												<button
													type="button"
													class="icon-btn size-9 shrink-0"
													aria-label={m.reminder_dismiss()}
													title={m.reminder_dismiss()}
													disabled={busy === r.id}
													onclick={() => cancel(r)}><X class="size-4.5" /></button
												>
												{@render expander(r)}
											</li>
										{/each}
									</ul>
									{#if all > PREVIEW && !searching}
										<div class="flex justify-center">
											<button
												type="button"
												class="chip"
												onclick={() => (allSuggestions = !allSuggestions)}
											>
												{allSuggestions
													? m.reminders_show_fewer()
													: m.reminders_show_more({ count: all - PREVIEW })}
												<ChevronDown
													class={['size-3.5 transition-transform', allSuggestions && 'rotate-180']}
												/>
											</button>
										</div>
									{/if}
								{/if}
							</div>
						</section>
					{/if}

					{#if showUpcoming}
						<section class="flex flex-col gap-2" aria-labelledby="upcoming-title">
							<button
								id="upcoming-title"
								type="button"
								class="heading toggle flex w-full items-center gap-1.5 rounded-lg px-1 pt-2 pb-1 text-left"
								aria-expanded={upcomingOpen}
								aria-controls="reminders-upcoming"
								disabled={searching}
								onclick={() => toggle('upcoming')}
							>
								{m.reminders_upcoming()}
								<span class="count">{shown.upcoming.length}</span>
								<ChevronDown
									class={['size-3.5 transition-transform', upcomingOpen && 'rotate-180']}
								/>
							</button>
							<div id="reminders-upcoming" class="flex flex-col gap-2">
								{#if upcomingOpen}
									{#each days as day (day.day)}
										<div class="flex flex-col gap-1">
											<p class="day px-1" class:today={day.kind === 'today'}>{dayLabel(day)}</p>
											<ul class="card">
												{#each day.items as r (r.id)}
													{@const open = openRows.has(r.id)}
													<li
														id="reminder-{r.id}"
														tabindex="-1"
														class="flex items-start gap-1 py-2 pr-1.5 pl-4"
														class:flash={flashed === r.id}
													>
														<time
															class="w-12 shrink-0 pt-1.5 text-sm font-semibold tabular-nums"
															class:late={r.at <= now}
															datetime={new Date(r.at).toISOString()}
															title={formatRunTime(r.at, getLocale())}>{hourOf(r.at)}</time
														>
														<div class="flex min-w-0 flex-1 flex-col gap-0.5 py-1">
															<button
																type="button"
																class="wrap text-left text-[0.9375rem] font-medium hover:text-(--color-accent-2)"
																onclick={() => edit(r)}>{r.text}</button
															>
															<p
																class="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-(--fg-subtle)"
															>
																<span class="status {r.status}">{statusLabels[r.status]()}</span>
																<span class="flex min-w-0"
																	><ReminderOrigin reminder={r} compact /></span
																>
																{#if r.suspect}{@render suspect()}{/if}
															</p>
															{@render error(r)}
															<div id="reminder-details-{r.id}">
																{#if open}{@render details(r, false)}{/if}
															</div>
														</div>
														<button
															type="button"
															class="icon-btn done size-9 shrink-0"
															aria-label={m.reminder_mark_done()}
															title={m.reminder_mark_done()}
															disabled={busy === r.id}
															onclick={() => done(r)}><CircleCheck class="size-4.5" /></button
														>
														{@render menu(r)}
														{@render expander(r)}
													</li>
												{/each}
											</ul>
										</div>
									{:else}
										<p class="px-1 text-sm text-(--fg-subtle)">{m.reminders_upcoming_empty()}</p>
									{/each}
								{/if}
							</div>
						</section>
					{/if}

					{#if showHistory}
						<section class="flex flex-col gap-2" aria-labelledby="history-title">
							<button
								id="history-title"
								type="button"
								class="heading toggle flex w-full items-center gap-1.5 rounded-lg px-1 pt-2 pb-1 text-left"
								aria-expanded={historyOpen}
								aria-controls="reminders-history"
								disabled={searching}
								onclick={() => toggle('history')}
							>
								{m.reminders_history()}
								<span class="count muted">{shown.historyCount}</span>
								<ChevronDown
									class={['size-3.5 transition-transform', historyOpen && 'rotate-180']}
								/>
							</button>
							<div id="reminders-history" class="flex flex-col gap-2">
								{#if historyOpen}
									<div class="flex flex-col gap-2" transition:slide={{ duration: 180 }}>
										{#each historyDays as day (day.day)}
											<div class="flex flex-col gap-1">
												<p class="day px-1" class:today={day.kind === 'today'}>{dayLabel(day)}</p>
												<ul class="card">
													{#each day.items as r (r.id)}
														{@const open = openRows.has(r.id)}
														{@const closed = r.closedAt ?? r.at}
														<li
															id="reminder-{r.id}"
															tabindex="-1"
															class="past flex items-start gap-1 py-2.5 pr-1.5 pl-4"
															class:flash={flashed === r.id}
														>
															<div class="flex min-w-0 flex-1 flex-col gap-1">
																<p class="wrap text-sm" class:crossed={r.status !== 'fired'}>
																	{r.text}
																</p>
																<p
																	class="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-(--fg-subtle)"
																>
																	<span class="status {r.status}">{statusLabels[r.status]()}</span>
																	<span aria-hidden="true">·</span>
																	<time datetime={new Date(closed).toISOString()}
																		>{hourOf(closed)}</time
																	>
																	<span class="flex min-w-0"
																		><ReminderOrigin reminder={r} compact /></span
																	>
																	{#if r.suspect}{@render suspect()}{/if}
																</p>
																{@render error(r)}
																<div id="reminder-details-{r.id}">
																	{#if open}{@render details(r, true)}{/if}
																</div>
															</div>
															<button
																type="button"
																class="icon-btn size-9 shrink-0"
																aria-label={m.reminder_again()}
																title={m.reminder_again()}
																disabled={busy === r.id}
																onclick={() => edit(r)}><RotateCcw class="size-4" /></button
															>
															<button
																type="button"
																class="icon-btn size-9 shrink-0"
																aria-label={m.reminder_remove()}
																title={m.reminder_remove()}
																disabled={busy === r.id}
																onclick={() => remove(r)}><Trash2 class="size-4" /></button
															>
															{@render expander(r)}
														</li>
													{/each}
												</ul>
											</div>
										{/each}
										{#if shown.history.length < shown.historyCount}
											<div class="flex justify-center">
												<button
													type="button"
													class="chip"
													onclick={() => (historyLimit += HISTORY_PAGE)}
												>
													{m.reminders_more()}
												</button>
											</div>
										{/if}
									</div>
								{/if}
							</div>
						</section>
					{/if}
				{/if}
			{/if}
		</div>
	</div>
</div>

{#if editing}
	{#key editing.key}
		<ReminderEditor target={editing.target} onclose={closeEditor} />
	{/key}
{/if}

<style>
	.search {
		border: 1px solid var(--border);
		background: var(--bg);
		transition: border-color 0.15s;
	}
	.search:focus-within {
		border-color: var(--color-accent-2);
	}
	.search input {
		font-size: 1rem;
	}
	@media (min-width: 640px) {
		.search input {
			font-size: 0.875rem;
		}
	}
	.heading {
		font-size: 0.6875rem;
		font-weight: 600;
		letter-spacing: 0.025em;
		text-transform: uppercase;
		color: var(--fg-subtle);
	}
	.toggle:hover:not(:disabled) {
		color: var(--fg);
	}
	.toggle:disabled {
		cursor: default;
	}
	.day {
		font-size: 0.8125rem;
		font-weight: 600;
		color: var(--fg-muted);
	}
	.day.today {
		color: var(--color-accent-2);
	}
	.count {
		min-width: 1.25rem;
		height: 1.25rem;
		padding: 0 0.4rem;
		border-radius: 999px;
		font-size: 0.6875rem;
		line-height: 1.25rem;
		text-align: center;
		letter-spacing: 0;
		color: var(--color-accent-2);
		background: color-mix(in oklab, var(--color-accent-2) 14%, transparent);
	}
	.count.muted {
		color: var(--fg-muted);
		background: var(--surface-2);
	}
	.card {
		overflow: hidden;
		border: 1px solid var(--border);
		border-radius: 1rem;
		background: color-mix(in oklab, var(--surface) 60%, transparent);
	}
	.card > li + li {
		border-top: 1px solid var(--border);
	}
	.suggestions {
		border-color: color-mix(in oklab, var(--color-accent-2) 30%, var(--border));
		background: color-mix(in oklab, var(--color-accent-2) 5%, var(--surface));
	}
	.suggestions > li + li {
		border-top-color: color-mix(in oklab, var(--color-accent-2) 18%, var(--border));
	}
	/* What the notification said, set off like a quote. */
	.sources {
		background: color-mix(in oklab, var(--fg) 4%, transparent);
	}
	.sources > li + li {
		padding-top: 0.375rem;
		border-top: 1px solid var(--border);
	}
	.wrap {
		overflow-wrap: anywhere;
	}
	.late {
		color: var(--warning);
	}
	.done:hover {
		color: var(--color-accent-2);
	}
	.past .crossed {
		color: var(--fg-muted);
		text-decoration: line-through;
		text-decoration-color: color-mix(in oklab, var(--fg-subtle) 60%, transparent);
	}
	.status {
		font-weight: 600;
	}
	.status.fired {
		color: var(--color-accent-2);
	}
	.status.done {
		color: var(--success, var(--color-accent-2));
	}
	.suspect {
		display: inline-flex;
		align-items: center;
		gap: 0.3rem;
		padding: 0.1rem 0.5rem;
		border-radius: 999px;
		font-size: 0.6875rem;
		font-weight: 500;
		color: var(--warning);
		background: color-mix(in oklab, var(--warning) 12%, transparent);
	}
	.badge {
		color: var(--color-accent-2);
		background: color-mix(in oklab, var(--color-accent-2) 14%, transparent);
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
	}
	.btn.small {
		height: 2rem;
		padding: 0 0.9rem;
		font-size: 0.8125rem;
	}
	.btn.primary {
		color: white;
		background: var(--grad);
	}
	.btn:disabled,
	.chip:disabled,
	.icon-btn:disabled {
		opacity: 0.5;
	}
	.new {
		color: var(--fg);
	}
	.item {
		display: flex;
		width: 100%;
		align-items: center;
		gap: 0.625rem;
		min-height: 2.75rem;
		padding: 0 1rem;
		font-size: 0.875rem;
		text-align: left;
		color: var(--fg);
		transition: background 0.15s;
	}
	.item:hover {
		background: var(--surface-2);
	}
	.item :global(svg) {
		color: var(--fg-subtle);
	}
	.warning {
		border: 1px solid color-mix(in oklab, var(--warning) 40%, transparent);
		background: color-mix(in oklab, var(--warning) 8%, transparent);
	}
	.warning :global(svg) {
		color: var(--warning);
	}
	.flash {
		animation: flash 2.4s ease-out;
	}
	@keyframes flash {
		0%,
		30% {
			box-shadow: inset 0 0 0 2px var(--color-accent-2);
		}
		100% {
			box-shadow: inset 0 0 0 2px transparent;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.flash {
			animation: none;
		}
	}
</style>
