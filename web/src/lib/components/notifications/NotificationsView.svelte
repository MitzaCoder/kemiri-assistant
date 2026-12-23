<script lang="ts">
	import { offline } from '#lib/offline/store.svelte';
	import { offlineQuery } from '#lib/offline/query.svelte';
	import { notificationList } from '#lib/offline/views';
	import { tick } from 'svelte';
	import { slide } from 'svelte/transition';
	import { SvelteSet } from 'svelte/reactivity';
	import { page } from '$app/state';
	import {
		AlarmClock,
		BellPlus,
		ChevronDown,
		ChevronUp,
		Search,
		Smartphone,
		Sparkles,
		TriangleAlert
	} from '@lucide/svelte';
	import { groupsOf, type NotificationGroup } from '#lib/apps/notifications/groups';
	import {
		deviceWarning,
		whoOf,
		type NotificationList,
		type PhoneNotification
	} from '#lib/apps/notifications/types';
	import { clockTime, fullTime } from '#lib/chat/time';
	import Orb from '#lib/components/Orb.svelte';
	import ReminderEditor, {
		type ReminderTarget
	} from '#lib/components/reminders/ReminderEditor.svelte';
	import PageHeader from '#lib/components/ui/PageHeader.svelte';
	import { errorText } from '#lib/errors';
	import { getNotifications } from '#lib/notifications.remote';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime';
	import { formatRunTime } from '#lib/tasks/schedule';

	/**
	 * What the phone showed in the last 30 days, newest first, by day,
	 * narrowed by app or by words, each with the reminder about it, if
	 * any; a bell sets one. `?n=` shows one notification.
	 */

	const PAGE = 200;
	/** How far back `?n=` looks for its notification. */
	const MAX_LIMIT = 500;

	let typed = $state('');
	/** What was typed, once typing pauses, so each key does not ask the server. */
	let text = $state('');
	/** A package, or nothing for all apps. */
	let app = $state<string>();
	let limit = $state(PAGE);

	$effect(() => {
		const value = typed.trim();
		const timer = setTimeout(() => (text = value), 250);
		return () => clearTimeout(timer);
	});

	// The server's list, or offline the browser's copy, searched the same way.
	const list = $derived(
		offlineQuery(getNotifications({ app, text: text || undefined, limit }), () =>
			offline.notifications
				? {
						...notificationList(offline.notifications, offline.reminders ?? [], {
							app,
							text,
							limit
						}),
						devices: offline.phones ?? []
					}
				: undefined
		)
	);
	/** The last list that came, kept while the next one loads so the page doesn't blink. */
	let shown = $state<NotificationList>();
	$effect(() => {
		if (list.current) shown = list.current;
	});

	$effect(() => {
		document.title = `${m.phone_notifications()} · Kemiri Assistant`;
	});

	$effect(() => {
		// The phone sends new ones as they come; poll while the page is on screen.
		const query = list;
		const timer = setInterval(() => {
			if (document.visibilityState === 'visible') void query.refresh();
		}, 10_000);
		return () => clearInterval(timer);
	});

	function dayOf(ms: number) {
		const date = new Date(ms);
		const today = new Date();
		const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
		if (date.toDateString() === today.toDateString()) return m.today();
		if (date.toDateString() === yesterday.toDateString()) return m.yesterday();
		return new Intl.DateTimeFormat(getLocale(), {
			weekday: 'long',
			day: 'numeric',
			month: 'long'
		}).format(date);
	}

	const days = $derived.by(() => {
		const runs: { label: string; items: PhoneNotification[] }[] = [];
		for (const item of shown?.notifications ?? []) {
			const label = dayOf(item.postedAt);
			if (runs.at(-1)?.label !== label) runs.push({ label, items: [] });
			runs.at(-1)!.items.push(item);
		}
		return runs.map((day) => ({ ...day, groups: groupsOf(day.items, by) }));
	});

	/** Phones that stopped sending, so the list may be missing some. */
	const warnings = $derived(
		(shown?.devices ?? []).flatMap((device) => deviceWarning(device) ?? [])
	);

	const warningTexts = {
		disconnected: m.phone_notifications_disconnected,
		'no-access': m.phone_notifications_no_access,
		quiet: m.phone_notifications_quiet
	};

	/** With the list narrowed to one app, neighbours are grouped by conversation instead. */
	const by = $derived(app ? 'conversation' : 'app');
	/** Groups open, by id (`NotificationGroup.id`). */
	const expanded = new SvelteSet<number>();
	/** Groups show this many of their newest while closed. */
	const PREVIEW = 2;

	/** Each notification's suggestion or reminder set, the soonest if it has several. */
	const reminderOf = $derived(
		new Map(
			(shown?.reminders ?? [])
				.flatMap((r) => r.notifications.map((n) => [n.id, r] as const))
				// A later entry wins: reversed, the soonest does.
				.reverse()
		)
	);

	/** The reminder editor, keyed so each target gets a fresh one. */
	let editing = $state<{ key: string; target: ReminderTarget }>();

	function remind(item: PhoneNotification) {
		const reminder = reminderOf.get(item.id);
		editing = reminder
			? { key: `r${reminder.id}`, target: { kind: 'edit', reminder } }
			: { key: `n${item.id}`, target: { kind: 'new', sources: [item] } };
	}

	/** The notification `?n=` asks for (a reminder's link): its group opens and it scrolls into view. */
	const wanted = $derived(Number(page.url.searchParams.get('n')) || undefined);
	let flashed = $state<number>();
	$effect(() => {
		const id = wanted;
		if (!id || !shown || flashed === id) return;
		if (!shown.notifications.some((n) => n.id === id)) {
			// Older than the page shows: look further back, up to a point.
			if (shown.notifications.length >= limit && limit < MAX_LIMIT)
				limit = Math.min(limit + PAGE, MAX_LIMIT);
			return;
		}
		flashed = id;
		const group = days.flatMap((d) => d.groups).find((g) => g.items.some((n) => n.id === id));
		if (group && group.items.length > 1) expanded.add(group.id);
		// After a group or the history opens (a 180 ms slide), so it lands in the middle.
		void tick().then(() =>
			setTimeout(
				() => document.getElementById(`notification-${id}`)?.scrollIntoView({ block: 'center' }),
				220
			)
		);
	});

	function closeEditor(changed: boolean) {
		editing = undefined;
		if (changed) void list.refresh();
	}

	/** Who a notification is from, as a line in a group already named by it. */
	function whoIn(group: NotificationGroup, n: PhoneNotification) {
		if (by === 'app') return whoOf(n);
		return n.sender && n.sender !== group.title ? n.sender : undefined;
	}

	const removals = {
		opened: m.phone_notifications_opened,
		dismissed: m.phone_notifications_dismissed,
		app: m.phone_notifications_withdrawn,
		other: m.phone_notifications_gone
	};
</script>

{#snippet row(item: PhoneNotification, inGroup: boolean)}
	{@const reminder = reminderOf.get(item.id)}
	<div
		id="notification-{item.id}"
		class="notification flex flex-col gap-0.5 py-3 pr-2 pl-4"
		class:gone={item.removal}
		class:flash={flashed === item.id}
	>
		<div class="flex items-baseline gap-2 pr-2">
			<span class="min-w-0 flex-1 truncate text-[0.9375rem] font-medium">{whoOf(item)}</span>
			<time
				class="shrink-0 text-xs text-(--fg-subtle) tabular-nums"
				datetime={new Date(item.postedAt).toISOString()}
				title={fullTime(item.postedAt)}>{clockTime(item.postedAt)}</time
			>
		</div>
		<div class="flex items-end gap-1">
			<div class="flex min-w-0 flex-1 flex-col gap-0.5">
				{#if item.text}
					<p class="text line-clamp-4 text-sm whitespace-pre-line text-(--fg-muted)">
						{item.text}
					</p>
				{/if}
				{#if !inGroup || item.removal || item.own}
					<p class="flex gap-1.5 text-xs text-(--fg-subtle)">
						{#if !inGroup}<span>{item.app}</span>{/if}
						{#if item.removal}
							{#if !inGroup}<span aria-hidden="true">·</span>{/if}
							<span>{removals[item.removal]()}</span>
						{/if}
						{#if item.own}
							{#if !inGroup || item.removal}<span aria-hidden="true">·</span>{/if}
							<span>{m.phone_notifications_own()}</span>
						{/if}
					</p>
				{/if}
				{#if reminder}
					{@const suggested = reminder.status === 'suggested'}
					<button
						type="button"
						class="reminder mt-1 flex max-w-full items-center gap-1.5 self-start rounded-full py-1 pr-2.5 pl-2 text-xs"
						class:suggested
						title={suggested
							? m.phone_notifications_suggested({
									assistant: offline.assistantName,
									text: reminder.text
								})
							: m.phone_notifications_has_reminder({ text: reminder.text })}
						onclick={() => remind(item)}
					>
						{#if suggested}<Sparkles class="size-3.5 shrink-0" />{:else}<AlarmClock
								class="size-3.5 shrink-0"
							/>{/if}
						<span class="min-w-0 truncate font-medium">{reminder.text}</span>
						<span class="shrink-0 text-(--fg-subtle)"
							>{formatRunTime(reminder.at, getLocale())}</span
						>
					</button>
				{/if}
			</div>
			{#if !reminder}
				<button
					type="button"
					class="icon-btn remind -my-1.5 size-9 shrink-0"
					aria-label={m.phone_notifications_remind()}
					title={m.phone_notifications_remind()}
					onclick={() => remind(item)}
				>
					<BellPlus class="size-4" />
				</button>
			{/if}
		</div>
	</div>
{/snippet}

<div class="flex h-full min-w-0 flex-col">
	<PageHeader title={m.phone_notifications()} />

	<div class="min-h-0 flex-1 overflow-y-auto overscroll-contain">
		<div class="mx-auto flex w-full max-w-3xl flex-col gap-3 px-4 pt-2 pb-8 sm:px-6">
			{#each warnings as warning, i (i)}
				<p class="warning flex gap-2.5 rounded-xl px-3.5 py-2.5 text-sm" role="status">
					<TriangleAlert class="mt-0.5 size-4 shrink-0" />
					<span title={fullTime(warning.since)}
						>{warningTexts[warning.kind]({ time: clockTime(warning.since) })}</span
					>
				</p>
			{/each}

			{#if list.error && !shown}
				<p class="text-sm text-(--danger)" role="alert">{errorText(list.error)}</p>
			{:else if !shown}
				<div class="flex justify-center py-12"><Orb size={32} active /></div>
			{:else if shown.apps.length === 0}
				<div class="flex flex-col items-center gap-3 py-12 text-center text-(--fg-subtle)">
					<Smartphone class="size-8" />
					<p class="text-sm">{m.phone_notifications_empty()}</p>
					<p class="max-w-md text-xs">
						{m.phone_notifications_intro({ assistant: offline.assistantName })}
					</p>
				</div>
			{:else}
				<label class="search flex items-center gap-2 rounded-xl px-3.5">
					<Search class="size-4 shrink-0 text-(--fg-subtle)" />
					<input
						type="search"
						bind:value={typed}
						placeholder={m.phone_notifications_filter()}
						aria-label={m.phone_notifications_filter()}
						class="h-10 min-w-0 flex-1 bg-transparent outline-none"
					/>
				</label>

				{#if shown.apps.length > 1}
					<div class="flex flex-wrap gap-1 text-sm" role="radiogroup">
						{#each [undefined, ...shown.apps.map((a) => a.package)] as value (value ?? '')}
							<button
								type="button"
								role="radio"
								aria-checked={app === value}
								class="segment h-8 px-3"
								class:on={app === value}
								onclick={() => {
									app = value;
									limit = PAGE;
								}}
								>{value
									? shown.apps.find((a) => a.package === value)?.app
									: m.phone_notifications_all()}</button
							>
						{/each}
					</div>
				{/if}

				{#each days as day (day.label)}
					<p
						class="px-1 pt-2 text-[0.6875rem] font-semibold tracking-wide text-(--fg-subtle) uppercase"
					>
						{day.label}
					</p>
					<ul class="list overflow-hidden rounded-2xl border border-(--border) bg-(--surface)/60">
						{#each day.groups as group (group.id)}
							{@const count = group.items.length}
							{#if count === 1}
								<li>{@render row(group.items[0], false)}</li>
							{:else if expanded.has(group.id)}
								<li>
									<button
										type="button"
										class="head flex w-full items-center gap-2 py-2.5 pr-3 pl-4 text-left"
										aria-expanded="true"
										onclick={() => expanded.delete(group.id)}
									>
										<span class="min-w-0 truncate text-[0.9375rem] font-semibold"
											>{group.title}</span
										>
										<span class="count">{count}</span>
										<span class="flex-1"></span>
										<span class="less flex items-center gap-1 text-xs font-medium">
											{m.phone_notifications_show_less()}
											<ChevronUp class="size-3.5" />
										</span>
									</button>
									<ul class="members ml-4" transition:slide={{ duration: 180 }}>
										{#each group.items as item (item.id)}
											<li>{@render row(item, true)}</li>
										{/each}
									</ul>
									{#if count > 4}
										<button
											type="button"
											class="less flex w-full items-center justify-center gap-1 py-2 text-xs font-medium"
											onclick={() => expanded.delete(group.id)}
										>
											{m.phone_notifications_show_less()}
											<ChevronUp class="size-3.5" />
										</button>
									{/if}
								</li>
							{:else}
								<li>
									<button
										type="button"
										class="closed flex w-full flex-col gap-1 px-4 py-3 text-left"
										aria-expanded="false"
										aria-label={m.phone_notifications_group({ count, app: group.title })}
										onclick={() => expanded.add(group.id)}
									>
										<span class="flex w-full items-center gap-2">
											<span class="min-w-0 truncate text-[0.9375rem] font-semibold"
												>{group.title}</span
											>
											<span class="count">{count}</span>
											<span class="flex-1"></span>
											<time
												class="shrink-0 text-xs text-(--fg-subtle) tabular-nums"
												datetime={new Date(group.items[0].postedAt).toISOString()}
												title={fullTime(group.items[0].postedAt)}
												>{clockTime(group.items[0].postedAt)}</time
											>
											<ChevronDown class="-mr-1 size-4 shrink-0 text-(--fg-subtle)" />
										</span>
										{#each group.items.slice(0, PREVIEW) as item (item.id)}
											{@const who = whoIn(group, item)}
											<span class="block w-full truncate text-sm text-(--fg-muted)">
												{#if who}<span class="font-medium text-(--fg)">{who}</span>{/if}
												{item.text ?? item.title ?? ''}
											</span>
										{/each}
										{#if count > PREVIEW}
											<span class="text-xs text-(--fg-subtle)">
												{m.phone_notifications_group_more({ count: count - PREVIEW })}
											</span>
										{/if}
									</button>
								</li>
							{/if}
						{/each}
					</ul>
				{:else}
					<p class="py-8 text-center text-sm text-(--fg-subtle)">
						{m.phone_notifications_no_match()}
					</p>
				{/each}

				{#if shown.notifications.length >= limit}
					<div class="flex justify-center">
						<button type="button" class="older h-9 px-4 text-sm" onclick={() => (limit += PAGE)}>
							{m.phone_notifications_older()}
						</button>
					</div>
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
	.segment,
	.older {
		border-radius: 999px;
		color: var(--fg-muted);
		font-weight: 500;
		transition:
			background 0.15s,
			color 0.15s;
	}
	.segment:hover,
	.older:hover {
		color: var(--fg);
		background: var(--surface-2);
	}
	.segment.on {
		background: var(--surface-2);
		color: var(--fg);
	}
	.list > li + li,
	.members > li + li {
		border-top: 1px solid var(--border);
	}
	.members {
		border-left: 2px solid color-mix(in oklab, var(--color-accent-2) 35%, transparent);
	}
	.count {
		flex-shrink: 0;
		min-width: 1.25rem;
		height: 1.25rem;
		padding: 0 0.4rem;
		border-radius: 999px;
		font-size: 0.6875rem;
		font-weight: 600;
		line-height: 1.25rem;
		text-align: center;
		color: var(--color-accent-2);
		background: color-mix(in oklab, var(--color-accent-2) 14%, transparent);
	}
	.closed,
	.head {
		transition: background 0.15s;
	}
	.closed:hover,
	.head:hover {
		background: var(--surface-2);
	}
	.less {
		color: var(--fg-subtle);
	}
	.less:hover,
	.head:hover .less {
		color: var(--fg);
	}
	/* The bell shows on hover where there is one, and faintly on touch screens. */
	@media (hover: hover) {
		.remind {
			opacity: 0;
		}
		.notification:hover .remind,
		.remind:focus-visible {
			opacity: 1;
		}
	}
	@media (hover: none) {
		.remind {
			opacity: 0.55;
		}
	}
	.reminder {
		color: var(--fg-muted);
		background: var(--surface-2);
		transition: background 0.15s;
	}
	.reminder :global(svg) {
		color: var(--fg-subtle);
	}
	.reminder.suggested {
		color: var(--fg);
		background: color-mix(in oklab, var(--color-accent-2) 12%, transparent);
	}
	.reminder.suggested :global(svg) {
		color: var(--color-accent-2);
	}
	.reminder:hover {
		background: color-mix(in oklab, var(--color-accent-2) 18%, transparent);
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
	.text {
		overflow-wrap: anywhere;
	}
	.gone {
		opacity: 0.72;
	}
	.warning {
		border: 1px solid color-mix(in oklab, var(--warning) 40%, transparent);
		background: color-mix(in oklab, var(--warning) 8%, transparent);
	}
	.warning :global(svg) {
		color: var(--warning);
	}
</style>
