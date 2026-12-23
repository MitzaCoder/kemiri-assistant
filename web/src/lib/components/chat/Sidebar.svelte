<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import {
		AlarmClock,
		Boxes,
		Ticket,
		Bell,
		BellOff,
		BellRing,
		CalendarClock,
		Download,
		Languages,
		NotebookText,
		PanelLeft,
		Search,
		Settings,
		Smartphone,
		SquarePen,
		Trash2,
		TriangleAlert,
		WifiOff
	} from '@lucide/svelte';
	import { getShell } from '#lib/chat/shell.svelte';
	import { closeNotifications } from '#lib/chat/attention';
	import { tagLabel } from '#lib/chat/tag-label';
	import { countTags } from '#lib/chat/tags';
	import Orb from '#lib/components/Orb.svelte';
	import ConfirmDialog from '#lib/components/ui/ConfirmDialog.svelte';
	import { errorText } from '#lib/errors';
	import type { SessionSummary } from '#lib/pi/types';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale, locales, setLocale } from '#lib/paraglide/runtime';
	import { installPrompt } from '#lib/pwa.svelte';
	import { pushNotifications as push } from '#lib/push.svelte';
	import { getReminderSummary } from '#lib/reminders.remote';
	import { changeId, isLocal } from '#lib/offline/changes';
	import { offlineQuery } from '#lib/offline/query.svelte';
	import { offline, type ChatHit } from '#lib/offline/store.svelte';
	import { clockTime } from '#lib/chat/time';

	let {
		sessions,
		activeId,
		onnavigate,
		oncollapse
	}: {
		sessions: SessionSummary[] | undefined;
		activeId: string | undefined;
		onnavigate?: () => void;
		oncollapse?: () => void;
	} = $props();

	const FILTER_KEY = 'kemiri-assistant-chat-filter';
	const shell = getShell();

	/** Suggestions waiting, counted next to Reminders; the triage run adds them in the background. */
	const reminderSummary = offlineQuery(getReminderSummary(), () =>
		offline.reminders
			? { suggested: offline.reminders.filter((r) => r.status === 'suggested').length }
			: undefined
	);
	$effect(() => {
		const timer = setInterval(() => {
			if (document.visibilityState === 'visible') void reminderSummary.refresh();
		}, 60_000);
		return () => clearInterval(timer);
	});
	const toReview = $derived(reminderSummary.current?.suggested ?? 0);

	/** Tags in use, most used first, with how many chats have each. */
	const tagCounts = $derived(countTags(sessions ?? []));

	/** The tag the list is filtered by, remembered on this device. */
	let filter = $state<string | undefined>(
		(typeof localStorage !== 'undefined' && localStorage.getItem(FILTER_KEY)) || undefined
	);
	// A tag no chat has anymore filters nothing.
	const active = $derived(tagCounts.some(([tag]) => tag === filter) ? filter : undefined);

	function setFilter(tag: string | undefined) {
		filter = tag;
		if (tag) localStorage.setItem(FILTER_KEY, tag);
		else localStorage.removeItem(FILTER_KEY);
	}

	const shown = $derived(active ? sessions?.filter((s) => s.tags.includes(active)) : sessions);

	const groups = $derived.by(() => {
		// A local-midnight timestamp, recomputed whenever the list changes.
		// eslint-disable-next-line svelte/prefer-svelte-reactivity
		const startOfToday = new Date().setHours(0, 0, 0, 0);
		const day = 86_400_000;
		const buckets: { label: string; items: SessionSummary[] }[] = [
			{ label: m.today(), items: [] },
			{ label: m.yesterday(), items: [] },
			{ label: m.previous_7_days(), items: [] },
			{ label: m.previous_30_days(), items: [] },
			{ label: m.older(), items: [] }
		];
		for (const s of shown ?? []) {
			const i =
				s.modified >= startOfToday
					? 0
					: s.modified >= startOfToday - day
						? 1
						: s.modified >= startOfToday - 7 * day
							? 2
							: s.modified >= startOfToday - 30 * day
								? 3
								: 4;
			buckets[i].items.push(s);
		}
		return buckets.filter((b) => b.items.length);
	});

	/** The search over chats' names and what they say, from the browser's copies, offline too. */
	let query = $state('');
	let hits = $state<ChatHit[]>();
	$effect(() => {
		const q = query.trim();
		void sessions;
		if (!q) {
			hits = undefined;
			return;
		}
		// A result that lands after the query changed or was cleared must not show.
		let stale = false;
		const timer = setTimeout(() => {
			void offline.search(q).then((found) => {
				if (!stale) hits = found;
			});
		}, 150);
		return () => {
			stale = true;
			clearTimeout(timer);
		};
	});

	// The chat asked about, while the dialog is up.
	let deleting = $state<SessionSummary>();
	let deletingBusy = $state(false);
	let deleteError = $state<string>();

	async function remove(session: SessionSummary) {
		deletingBusy = true;
		deleteError = undefined;
		try {
			if (isLocal(session.id)) await offline.dropChat(session.id);
			else {
				// Offline, it goes when the network is back; the list hides it meanwhile.
				const outcome = await offline.submit({
					kind: 'delete-chat',
					id: changeId(),
					madeAt: Date.now(),
					chat: session.id,
					base: session.revision
				});
				if (outcome.kind === 'refused') throw new Error(outcome.message);
			}
			shell.refreshSessions();
			void offline.pull('chats');
			void closeNotifications(session.id).catch(() => {});
			if (session.id === activeId) await goto(resolve('/(chat)'));
		} catch (err) {
			deleteError = m.chat_delete_failed({ error: errorText(err) });
		} finally {
			deleting = undefined;
			deletingBusy = false;
		}
	}

	const notesActive = $derived(page.route.id?.startsWith('/(chat)/notes') ?? false);
	const settingsActive = $derived(page.route.id?.startsWith('/(chat)/settings') ?? false);

	const nextLocale = $derived(locales[(locales.indexOf(getLocale()) + 1) % locales.length]);
</script>

<nav class="flex h-full flex-col" aria-label={m.chats()}>
	<div class="flex items-center gap-2.5 px-4 pt-[calc(env(safe-area-inset-top)+0.875rem)] pb-3">
		<Orb size={24} />
		<span class="text-gradient text-lg font-bold tracking-tight">Kemiri Assistant</span>
		{#if oncollapse}
			<button
				type="button"
				class="icon-btn ml-auto"
				onclick={oncollapse}
				aria-label={m.hide_sidebar()}
				title={m.hide_sidebar()}
			>
				<PanelLeft class="size-4" />
			</button>
		{/if}
	</div>

	<div class="px-3 pb-2">
		<a
			href={resolve('/(chat)')}
			onclick={onnavigate}
			class="new-chat flex h-10 items-center gap-2.5 rounded-xl px-3 text-sm font-medium transition-colors"
		>
			<SquarePen class="size-4" />
			{m.new_chat()}
		</a>
		{#if offline.needsYou.length}
			<button
				type="button"
				onclick={() => (offline.needsYouOpen = true)}
				class="item mt-1 flex h-10 w-full items-center gap-2.5 rounded-xl px-3 text-sm transition-colors"
			>
				<TriangleAlert class="size-4 text-(--warning)" />
				<span class="flex-1 text-left">{m.needs_you_title()}</span>
				<span class="badge">{offline.needsYou.length}</span>
			</button>
		{/if}
		<a
			href={resolve('/(chat)/reminders')}
			onclick={onnavigate}
			class="item mt-1 flex h-10 items-center gap-2.5 rounded-xl px-3 text-sm transition-colors"
			class:active={page.route.id === '/(chat)/reminders'}
			aria-current={page.route.id === '/(chat)/reminders' ? 'page' : undefined}
		>
			<AlarmClock class="size-4" />
			<span class="flex-1">{m.reminders()}</span>
			{#if toReview}
				<span class="badge" title={m.reminders_badge({ count: toReview })}>{toReview}</span>
			{/if}
		</a>
		<a
			href={resolve('/(chat)/tickets')}
			onclick={onnavigate}
			class="item mt-1 flex h-10 items-center gap-2.5 rounded-xl px-3 text-sm transition-colors"
			class:active={page.route.id === '/(chat)/tickets'}
			aria-current={page.route.id === '/(chat)/tickets' ? 'page' : undefined}
		>
			<Ticket class="size-4" />
			{m.tickets()}
		</a>
		<a
			href={resolve('/(chat)/artifacts')}
			onclick={onnavigate}
			class="item mt-1 flex h-10 items-center gap-2.5 rounded-xl px-3 text-sm transition-colors"
			class:active={(page.route.id ?? '').startsWith('/(chat)/artifacts')}
			aria-current={(page.route.id ?? '').startsWith('/(chat)/artifacts') ? 'page' : undefined}
		>
			<Boxes class="size-4" />
			{m.artifacts()}
		</a>
		<a
			href={resolve('/(chat)/tasks')}
			onclick={onnavigate}
			class="item mt-1 flex h-10 items-center gap-2.5 rounded-xl px-3 text-sm transition-colors"
			class:active={page.route.id === '/(chat)/tasks'}
			aria-current={page.route.id === '/(chat)/tasks' ? 'page' : undefined}
		>
			<CalendarClock class="size-4" />
			{m.tasks()}
		</a>
		<a
			href={resolve('/(chat)/notes')}
			onclick={onnavigate}
			class="item mt-1 flex h-10 items-center gap-2.5 rounded-xl px-3 text-sm transition-colors"
			class:active={notesActive}
			aria-current={notesActive ? 'page' : undefined}
		>
			<NotebookText class="size-4" />
			{m.notes()}
		</a>
		<a
			href={resolve('/(chat)/notifications')}
			onclick={onnavigate}
			class="item mt-1 flex h-10 items-center gap-2.5 rounded-xl px-3 text-sm transition-colors"
			class:active={page.route.id === '/(chat)/notifications'}
			aria-current={page.route.id === '/(chat)/notifications' ? 'page' : undefined}
		>
			<Smartphone class="size-4" />
			{m.phone_notifications()}
		</a>
	</div>

	<label class="search mx-3 mb-1 flex shrink-0 items-center gap-2 rounded-xl px-3">
		<Search class="size-4 shrink-0 text-(--fg-subtle)" />
		<input
			type="search"
			bind:value={query}
			placeholder={m.chats_search()}
			aria-label={m.chats_search()}
			class="h-9 min-w-0 flex-1 bg-transparent text-sm outline-none"
		/>
	</label>

	{#if tagCounts.length && !hits}
		<div
			class="filters flex shrink-0 gap-1 overflow-x-auto px-3 pt-1 pb-1"
			role="toolbar"
			aria-label={m.chats_filter()}
		>
			<button
				type="button"
				class="filter"
				aria-pressed={!active}
				onclick={() => setFilter(undefined)}
			>
				{m.chats_filter_all()}
			</button>
			{#each tagCounts as [tag, count] (tag)}
				<button
					type="button"
					class="filter"
					aria-pressed={active === tag}
					onclick={() => setFilter(active === tag ? undefined : tag)}
				>
					{tagLabel(tag)}
					<span class="count">{count}</span>
				</button>
			{/each}
		</div>
	{/if}

	<div class="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-3">
		{#if hits}
			{#each hits as hit (hit.chat.id)}
				<a
					href={resolve('/(chat)/c/[id]', { id: hit.chat.id })}
					onclick={onnavigate}
					class="item flex flex-col rounded-xl px-3 py-2 text-sm transition-colors"
					class:active={hit.chat.id === activeId}
				>
					<span class="truncate">{hit.chat.title}</span>
					{#if hit.snippet}<span class="line-clamp-2 text-xs text-(--fg-subtle)">{hit.snippet}</span
						>{/if}
				</a>
			{:else}
				<p class="px-3 py-8 text-center text-sm text-(--fg-subtle)">
					{m.chats_search_none({ query: query.trim() })}
				</p>
			{/each}
		{:else}
			{#each groups as group (group.label)}
				<p
					class="px-3 pt-4 pb-1.5 text-[0.6875rem] font-semibold tracking-wide text-(--fg-subtle) uppercase"
				>
					{group.label}
				</p>
				{#each group.items as session (session.id)}
					<div
						class="item row flex items-center rounded-xl text-sm transition-colors"
						class:active={session.id === activeId}
					>
						<a
							href={resolve('/(chat)/c/[id]', { id: session.id })}
							onclick={onnavigate}
							class="flex min-w-0 flex-1 items-center gap-2 py-2 pl-3"
							aria-current={session.id === activeId ? 'page' : undefined}
							title={session.title}
						>
							<span class="min-w-0 flex-1 truncate">{session.title}</span>
							{#if session.streaming}
								<span
									class="size-1.5 shrink-0 animate-pulse rounded-full bg-(--color-accent-3)"
									title={m.working()}
								></span>
							{/if}
						</a>
						<button
							type="button"
							class="delete mr-1 grid size-7 shrink-0 place-items-center rounded-lg"
							onclick={() => (deleting = session)}
							aria-label={m.chat_delete()}
							title={m.chat_delete()}
						>
							<Trash2 class="size-3.5" />
						</button>
					</div>
				{/each}
			{:else}
				{#if sessions}
					<p class="px-3 py-8 text-center text-sm text-(--fg-subtle)">
						{active ? m.chats_filter_empty() : m.no_chats()}
					</p>
				{:else}
					{#each [0, 1, 2, 3, 4] as i (i)}
						<div
							class="mx-3 my-3 h-4 animate-pulse rounded bg-(--surface-2)"
							style:width="{85 - i * 9}%"
						></div>
					{/each}
				{/if}
			{/each}
		{/if}
	</div>

	{#if !offline.reachable}
		<p
			class="flex items-center gap-1.5 border-t border-(--border) px-4 py-2 text-xs text-(--warning)"
		>
			<WifiOff class="size-3.5 shrink-0" />
			{offline.syncedAt
				? m.offline_banner({ time: clockTime(offline.syncedAt) })
				: m.offline_banner_never()}
		</p>
	{/if}
	{#if push.error || deleteError}
		<p class="border-t border-(--border) px-4 py-2 text-xs text-(--danger)" role="alert">
			{deleteError ?? push.error}
		</p>
	{/if}
	<div
		class="flex items-center justify-between gap-2 border-t border-(--border) px-4 py-2.5 pb-[calc(env(safe-area-inset-bottom)+0.625rem)] text-xs text-(--fg-subtle)"
	>
		<span class="truncate">pi · {m.workspace_label()}</span>
		<div class="flex shrink-0 items-center gap-1">
			{#if installPrompt.available}
				<button
					type="button"
					class="chip h-7 px-2 text-xs"
					onclick={() => installPrompt.install()}
					title={m.install_app_hint()}
				>
					<Download class="size-3.5" />
					{m.install_app()}
				</button>
			{/if}
			{#if push.state !== 'unsupported'}
				{@const label =
					push.state === 'on'
						? m.notifications_disable()
						: push.state === 'blocked'
							? m.notifications_blocked()
							: m.notifications_enable({ assistant: offline.assistantName })}
				<button
					type="button"
					class="chip h-7 px-2 text-xs"
					class:on={push.state === 'on'}
					onclick={() => (push.state === 'on' ? push.disable() : push.enable())}
					disabled={push.busy || push.state === 'blocked'}
					aria-label={label}
					aria-pressed={push.state === 'on'}
					title={label}
				>
					{#if push.state === 'on'}
						<BellRing class="size-3.5" />
					{:else if push.state === 'blocked'}
						<BellOff class="size-3.5" />
					{:else}
						<Bell class="size-3.5" />
					{/if}
				</button>
			{/if}
			<button
				type="button"
				class="chip h-7 px-2 text-xs"
				onclick={() => setLocale(nextLocale)}
				title={m.language()}
			>
				<Languages class="size-3.5" />
				{getLocale().toUpperCase()}
			</button>
			<a
				href={resolve('/(chat)/settings/[[section]]', {})}
				onclick={onnavigate}
				class="chip h-7 px-2 text-xs"
				class:on={settingsActive}
				aria-current={settingsActive ? 'page' : undefined}
				aria-label={m.settings()}
				title={m.settings()}
			>
				<Settings class="size-3.5" />
			</a>
		</div>
	</div>
</nav>

{#if deleting}
	{@const session = deleting}
	<ConfirmDialog
		title={m.chat_delete_confirm({ title: session.title })}
		message={m.chat_delete_body()}
		confirm={m.chat_delete_action()}
		danger
		busy={deletingBusy}
		onconfirm={() => remove(session)}
		oncancel={() => (deleting = undefined)}
	/>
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
	.filters {
		scrollbar-width: none;
		mask-image: linear-gradient(to right, black calc(100% - 1.5rem), transparent);
	}
	.filter {
		display: inline-flex;
		flex-shrink: 0;
		align-items: center;
		gap: 0.3125rem;
		height: 1.75rem;
		padding: 0 0.625rem;
		border: 1px solid var(--border);
		border-radius: 999px;
		font-size: 0.75rem;
		font-weight: 500;
		white-space: nowrap;
		color: var(--fg-muted);
		transition:
			background 0.15s,
			color 0.15s,
			border-color 0.15s;
	}
	.filter:hover {
		color: var(--fg);
	}
	.filter[aria-pressed='true'] {
		border-color: color-mix(in oklab, var(--color-accent-2) 60%, transparent);
		background: color-mix(in oklab, var(--color-accent-2) 14%, transparent);
		color: var(--fg);
	}
	.filter .count {
		font-variant-numeric: tabular-nums;
		color: var(--fg-subtle);
	}
	.new-chat {
		background: color-mix(in oklab, var(--color-accent-2) 10%, transparent);
		color: var(--fg);
	}
	.new-chat:hover {
		background: color-mix(in oklab, var(--color-accent-2) 18%, transparent);
	}
	.chip.on {
		color: var(--color-accent-2);
	}
	.chip:disabled {
		opacity: 0.5;
	}
	.item {
		color: var(--fg-muted);
	}
	.item:hover {
		background: var(--surface-2);
		color: var(--fg);
	}
	/* Shown on hover or focus; on touch screens, on the open chat only. */
	.delete {
		color: var(--fg-subtle);
		opacity: 0;
		transition:
			opacity 0.15s,
			color 0.15s,
			background 0.15s;
	}
	.delete:hover {
		color: var(--danger);
		background: color-mix(in oklab, var(--danger) 12%, transparent);
	}
	.row:focus-within .delete,
	.row.active .delete {
		opacity: 1;
	}
	@media (hover: hover) {
		.row:hover .delete {
			opacity: 1;
		}
	}
	.badge {
		min-width: 1.25rem;
		height: 1.25rem;
		padding: 0 0.375rem;
		border-radius: 999px;
		font-size: 0.6875rem;
		font-weight: 600;
		line-height: 1.25rem;
		text-align: center;
		font-variant-numeric: tabular-nums;
		color: white;
		background: var(--color-accent-2);
	}
	.item.active {
		background: var(--surface-2);
		color: var(--fg);
		font-weight: 550;
		box-shadow: inset 2px 0 0 var(--color-accent-2);
	}
</style>
