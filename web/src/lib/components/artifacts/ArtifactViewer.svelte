<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import {
		ArrowLeft,
		Download,
		ExternalLink,
		Ellipsis,
		History,
		MessageSquare,
		RefreshCw,
		ShieldAlert,
		SquarePen,
		Trash2,
		TriangleAlert,
		WifiOff,
		X
	} from '@lucide/svelte';
	import { artifactApi, exportUrl } from '#lib/apps/artifacts/api';
	import { primeArtifactFrames } from '#lib/apps/artifacts/offline';
	import type { ArtifactDetail } from '#lib/apps/artifacts/types';
	import { getShell } from '#lib/chat/shell.svelte';
	import { clockTime, fullTime } from '#lib/chat/time';
	import ConfirmDialog from '#lib/components/ui/ConfirmDialog.svelte';
	import Menu from '#lib/components/ui/Menu.svelte';
	import { errorText } from '#lib/errors';
	import { offline } from '#lib/offline/store.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import ArtifactApprovals from './ArtifactApprovals.svelte';
	import ArtifactFrame from './ArtifactFrame.svelte';
	import ArtifactVersions from './ArtifactVersions.svelte';
	import { artifactIcon } from './icons';

	/**
	 * An artifact: its built page in a sandboxed frame, with its approvals,
	 * versions, export and delete at hand, and a way into the chat that works
	 * on it. Fills its container; the chat layout puts it beside the chat (or
	 * over it on a phone), and `/(chat)/artifacts/[id]` gives it a page.
	 */
	let {
		id,
		onclose,
		onback,
		ondeleted
	}: {
		id: string;
		/** Given in the panel: shows the panel's close button. */
		onclose?: () => void;
		/** Given on its own page: shows a back button to the list. */
		onback?: () => void;
		ondeleted?: () => void;
	} = $props();

	const shell = getShell();

	let detail = $state<ArtifactDetail>();
	let error = $state<string>();
	let approvals = $state(false);
	let versions = $state(false);
	let deleting = $state(false);
	let deleteBusy = $state(false);
	let refreshing = $state(false);
	let runtimeOpen = $state(false);

	async function load() {
		try {
			detail = (await artifactApi.detail(id)).artifact;
			error = undefined;
			// Keep this build for read-only offline, even if the list was never opened.
			void primeArtifactFrames([detail]);
		} catch (err) {
			// Offline: the browser's summary is enough to open the kept, read-only page.
			const summary = offline.artifacts?.find((a) => a.id === id);
			if (summary) {
				detail = {
					...summary,
					connect: [],
					links: [],
					refresh: null,
					errors: [],
					runtimeErrors: [],
					chats: []
				};
				error = undefined;
			} else {
				error = errorText(err);
			}
		}
	}

	$effect(() => {
		void id;
		// The browser's copy may land after the first try; retry when it does.
		void offline.artifacts;
		void load();
	});

	const Icon = $derived(artifactIcon(detail?.icon));
	const pending = $derived(
		(detail?.pending.connect.length ?? 0) + (detail?.pending.refresh ? 1 : 0)
	);
	const broken = $derived(detail?.build && !detail.build.ok);
	const exportHref = $derived(detail ? exportUrl(detail.id) : '#');
	const chat = $derived(page.route.id === '/(chat)/c/[id]' ? page.params.id : undefined);

	/** Open (or start) the chat that works on the artifact. */
	function openChat(withText?: string) {
		if (!detail) return;
		const reference = m.artifact_reference({ title: detail.title, id: detail.id });
		const target = detail.chats.find((c) => c.id === chat)?.id ?? detail.chats[0]?.id;
		// On a phone the panel covers the chat: let the composer show.
		const wide = matchMedia('(min-width: 1024px)').matches;
		if (target) {
			if (withText) shell.prefill(target, `${reference}: ${withText}`);
			if (target !== chat) void goto(resolve('/(chat)/c/[id]', { id: target }));
			if (!wide) onclose?.();
			return;
		}
		shell.prefill('new', `${reference}: ${withText ?? ''}`.trimEnd());
		if (page.route.id !== '/(chat)') void goto(resolve('/(chat)'));
		if (!wide) onclose?.();
	}

	/** The page's `ask`: the chat it sits next to, else the newest that worked on it, else a new one. */
	function ask(text: string) {
		openChat(text);
	}

	async function onApproveLink(host: string) {
		try {
			detail = (await artifactApi.approve(id, { link: host })).artifact;
		} catch {
			// The link dialog already opened the page; keeping the list fresh is enough.
		}
	}

	async function remove() {
		deleteBusy = true;
		try {
			await artifactApi.remove(id);
			deleting = false;
			ondeleted?.();
			onclose?.();
			if (!ondeleted && !onclose) void goto(resolve('/(chat)/artifacts'));
		} catch (err) {
			error = errorText(err);
			deleting = false;
		} finally {
			deleteBusy = false;
		}
	}

	async function refresh() {
		refreshing = true;
		try {
			const { artifact } = await artifactApi.refresh(id);
			detail = artifact;
		} catch (err) {
			error = errorText(err);
		} finally {
			refreshing = false;
		}
	}
</script>

<div class="flex h-full min-h-0 flex-col">
	<header
		class="flex h-[calc(3.5rem+env(safe-area-inset-top))] shrink-0 items-center gap-2 border-b border-(--border) px-3 pt-[env(safe-area-inset-top)]"
	>
		{#if onclose}
			<button
				type="button"
				class="icon-btn size-9 shrink-0"
				onclick={onclose}
				aria-label={m.back()}
				title={m.back()}
			>
				<X class="size-4.5" />
			</button>
		{:else if onback}
			<button
				type="button"
				class="icon-btn size-9 shrink-0"
				onclick={onback}
				aria-label={m.artifacts()}
				title={m.artifacts()}
			>
				<ArrowLeft class="size-4.5" />
			</button>
		{/if}
		<span class="grid size-8 shrink-0 place-items-center rounded-xl bg-(--surface-2)">
			<Icon class="size-4" />
		</span>
		<div class="min-w-0 flex-1">
			<h1 class="truncate text-[0.9375rem] font-semibold">{detail?.title ?? m.artifact_title()}</h1>
			{#if detail}
				<p class="truncate text-xs text-(--fg-subtle)">
					{#if detail.build}
						{detail.build.ok
							? m.artifact_built({ time: clockTime(detail.build.at) })
							: m.artifact_build_failed()}
					{:else}
						{m.artifact_not_built()}
					{/if}
				</p>
			{/if}
		</div>
		{#if detail}
			<button
				type="button"
				class="icon-btn size-9 shrink-0"
				onclick={refresh}
				disabled={refreshing || !detail.refresh?.approved}
				title={detail.refresh?.approved
					? m.artifact_refresh_now()
					: m.artifact_refresh_unapproved()}
				aria-label={m.artifact_refresh_now()}
			>
				<RefreshCw class="size-4 {refreshing ? 'animate-spin' : ''}" />
			</button>
			<Menu title={m.artifact_actions()} align="end" side="below" width="w-56">
				{#snippet trigger({ toggle, open })}
					<button
						type="button"
						class="icon-btn size-9 shrink-0"
						onclick={toggle}
						aria-expanded={open}
						aria-label={m.artifact_actions()}
						title={m.artifact_actions()}
					>
						<Ellipsis class="size-4.5" />
					</button>
				{/snippet}
				{#snippet children({ close })}
					<a
						class="menu-item"
						href={exportHref}
						download
						onclick={close}
						title={m.artifact_export_hint()}
					>
						<Download class="size-4" />{m.artifact_export()}
					</a>
					<button
						type="button"
						class="menu-item"
						onclick={() => {
							versions = true;
							close();
						}}
					>
						<History class="size-4" />{m.artifact_versions()}
					</button>
					<button
						type="button"
						class="menu-item danger"
						onclick={() => {
							deleting = true;
							close();
						}}
					>
						<Trash2 class="size-4" />{m.artifact_delete()}
					</button>
				{/snippet}
			</Menu>
		{/if}
	</header>

	{#if pending > 0 || broken || error}
		<div class="flex shrink-0 flex-col gap-1.5 px-3 py-2">
			{#if pending > 0 && detail}
				<button
					type="button"
					class="banner warning"
					onclick={() => (approvals = true)}
					aria-label={m.artifact_approvals_open()}
				>
					<ShieldAlert class="size-4 shrink-0" />
					<span class="flex-1 text-left">{m.artifact_approvals_banner({ count: pending })}</span>
					<span class="chip h-7 px-2.5 text-xs">{m.artifact_review()}</span>
				</button>
			{/if}
			{#if broken || detail?.runtimeErrors.length}
				<div class="banner danger">
					<TriangleAlert class="size-4 shrink-0" />
					<span class="flex-1">
						{detail?.build && !detail.build.ok
							? m.artifact_build_broken()
							: m.artifact_runtime_errors({ count: detail?.runtimeErrors.length ?? 0 })}
					</span>
					<button
						type="button"
						class="chip h-7 px-2.5 text-xs"
						onclick={() => (runtimeOpen = !runtimeOpen)}
					>
						{runtimeOpen ? m.close() : m.artifact_show_details()}
					</button>
				</div>
			{/if}
			{#if error}
				<p class="text-sm text-(--danger)" role="alert">{error}</p>
			{/if}
		</div>
	{/if}

	{#if runtimeOpen && detail}
		<div class="max-h-48 shrink-0 overflow-y-auto border-b border-(--border) px-3 py-2">
			{#each detail.errors as issue, i (i)}
				<p class="font-mono text-xs text-(--danger)">
					{#if issue.file}{issue.file}{issue.line ? `:${issue.line}` : ''}{issue.column
							? `:${issue.column}`
							: ''}:
					{/if}{issue.message}
				</p>
			{/each}
			{#each detail.runtimeErrors as issue, i (i)}
				<div class="mt-1.5">
					<p class="text-xs text-(--danger)" title={fullTime(issue.at)}>{issue.message}</p>
					{#if issue.stack}
						<pre
							class="mt-0.5 overflow-x-auto font-mono text-[0.6875rem] text-(--fg-subtle)">{issue.stack}</pre>
					{/if}
				</div>
			{/each}
		</div>
	{/if}

	<div class="min-h-0 flex-1">
		{#if detail}
			<ArtifactFrame
				artifact={{ id: detail.id, title: detail.title }}
				links={detail.links}
				readOnly={!offline.reachable}
				onAsk={ask}
				onBuild={() => void load()}
				onManifest={() => void load()}
				{onApproveLink}
			/>
		{:else if !error}
			<div class="grid h-full place-items-center">
				<p class="shimmer-text text-sm">{m.artifact_loading()}</p>
			</div>
		{:else}
			<div class="grid h-full place-items-center px-6 text-center">
				<div class="flex flex-col items-center gap-2 text-(--fg-subtle)">
					<WifiOff class="size-6" />
					<p class="text-sm">{m.artifact_unavailable()}</p>
				</div>
			</div>
		{/if}
	</div>

	{#if detail}
		<footer class="flex shrink-0 items-center gap-2 border-t border-(--border) px-3 py-2">
			<button type="button" class="btn primary min-w-0 flex-1 gap-2" onclick={() => openChat()}>
				{#if detail.chats.length}
					<MessageSquare class="size-4" />
					<span class="truncate">{m.artifact_open_chat()}</span>
				{:else}
					<SquarePen class="size-4" />
					<span class="truncate">{m.artifact_new_chat()}</span>
				{/if}
			</button>
			{#if !offline.reachable}
				<span class="flex items-center gap-1.5 text-xs text-(--warning)">
					<WifiOff class="size-3.5" />{m.offline_short()}
				</span>
			{:else}
				<a
					class="icon-btn size-9 shrink-0"
					href={exportUrl(detail.id)}
					download
					aria-label={m.artifact_export()}
					title={m.artifact_export()}
				>
					<ExternalLink class="size-4" />
				</a>
			{/if}
		</footer>
	{/if}
</div>

{#if approvals && detail}
	<ArtifactApprovals
		{detail}
		onclose={() => (approvals = false)}
		onupdate={(next) => (detail = next)}
	/>
{/if}

{#if versions}
	<ArtifactVersions
		{id}
		onclose={() => (versions = false)}
		onrestored={(next) => {
			detail = next;
			versions = false;
		}}
	/>
{/if}

{#if deleting}
	<ConfirmDialog
		title={m.artifact_delete_confirm({ title: detail?.title ?? id })}
		message={m.artifact_delete_body()}
		confirm={m.artifact_delete()}
		danger
		busy={deleteBusy}
		onconfirm={remove}
		oncancel={() => (deleting = false)}
	/>
{/if}

<style>
	.banner {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		border-radius: 0.875rem;
		border: 1px solid var(--border);
		padding: 0.5rem 0.75rem;
		font-size: 0.8125rem;
	}
	.banner.warning {
		border-color: color-mix(in oklab, var(--warning) 45%, transparent);
		background: color-mix(in oklab, var(--warning) 10%, transparent);
		color: var(--warning);
	}
	.banner.danger {
		border-color: color-mix(in oklab, var(--danger) 45%, transparent);
		background: color-mix(in oklab, var(--danger) 8%, transparent);
		color: var(--danger);
	}
	.banner:hover {
		filter: brightness(1.04);
	}
	.btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		height: 2.5rem;
		padding: 0 1.1rem;
		border-radius: 999px;
		border: 1px solid var(--border);
		font-size: 0.875rem;
		font-weight: 550;
	}
	.btn:hover {
		background: var(--surface-2);
	}
	.btn.primary {
		border: 0;
		color: white;
		background: var(--grad);
	}
	.menu-item {
		display: flex;
		align-items: center;
		gap: 0.625rem;
		padding: 0.625rem 0.875rem;
		font-size: 0.875rem;
		color: var(--fg-muted);
	}
	.menu-item:hover {
		background: var(--surface-2);
		color: var(--fg);
	}
	.menu-item.danger {
		color: var(--danger);
	}
</style>
