<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { LoaderCircle, Pause, Pencil, Play, Trash2, WifiOff, Zap } from '@lucide/svelte';
	import Markdown from '#lib/components/markdown/Markdown.svelte';
	import { errorText } from '#lib/errors';
	import { isLocal } from '#lib/offline/changes';
	import { offline } from '#lib/offline/store.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime';
	import { formatRunTime, fromLocalTime } from '#lib/tasks/schedule';
	import { getTasks, runTaskNow } from '#lib/tasks.remote';
	import type { TaskInfo, TaskStatus } from '#lib/tasks/types';

	let { task, onedit }: { task: TaskInfo; onedit: () => void } = $props();

	/** Prompts taller than this are cut off with a fade until expanded. */
	const PROMPT_MAX_PX = 128;

	let busy = $state(false);
	let expanded = $state(false);
	let promptHeight = $state(0);
	const overflowing = $derived(promptHeight > PROMPT_MAX_PX + 16);
	let error = $state<string>();

	const time = (ms: number) => formatRunTime(ms, getLocale());

	const STATUS: Record<TaskStatus, () => string> = {
		running: m.task_status_running,
		done: m.task_status_done,
		failed: m.task_status_failed,
		missed: m.task_status_missed
	};

	const schedule = $derived.by(() => {
		const s = task.schedule;
		if (s.kind === 'cron') return m.task_schedule_cron({ cron: s.cron });
		const at = fromLocalTime(s.at);
		return m.task_schedule_once({ time: at === undefined ? s.at : time(at) });
	});

	/** A one-time task whose time has passed can't be resumed, only edited. */
	const expired = $derived(
		task.schedule.kind === 'once' && (fromLocalTime(task.schedule.at) ?? 0) <= Date.now()
	);

	async function act(fn: () => Promise<unknown>) {
		busy = true;
		error = undefined;
		try {
			await fn();
			void getTasks().refresh();
		} catch (err) {
			error = errorText(err);
		} finally {
			busy = false;
		}
	}

	const runNow = () =>
		act(async () => {
			const id = await runTaskNow(task.id);
			await goto(resolve('/(chat)/c/[id]', { id }));
		});

	// Offline too: done at once on screen, sent when the network is back.
	const toggle = () => act(() => offline.task(task, 'enabled', { enabled: !task.enabled }));
	const remove = () =>
		confirm(m.task_delete_confirm({ title: task.title })) &&
		act(() => offline.task(task, 'delete'));
</script>

<article
	class="rounded-2xl border border-(--border) bg-(--surface)/60 p-4"
	class:paused={!task.enabled}
>
	<div class="flex items-start gap-3">
		<div class="min-w-0 flex-1">
			<h2 class="truncate font-semibold">{task.title}</h2>
			<p class="mt-0.5 text-sm text-(--fg-muted)">
				{schedule}
				<span class="text-(--fg-subtle)">
					· {task.sessionId ? m.task_runs_in_chat() : m.task_runs_new_chat()}
				</span>
			</p>
		</div>
		<span class="badge shrink-0" class:live={task.enabled && task.nextRunAt}>
			{#if task.enabled && task.nextRunAt}
				{m.task_next({ time: time(task.nextRunAt) })}
			{:else if expired}
				{m.task_finished()}
			{:else}
				{m.task_paused()}
			{/if}
		</span>
	</div>

	<div
		class="prompt mt-3 overflow-hidden text-(--fg-muted)"
		class:clamped={overflowing && !expanded}
		style:max-height={overflowing && !expanded ? `${PROMPT_MAX_PX}px` : undefined}
	>
		<div bind:clientHeight={promptHeight}>
			<Markdown source={task.prompt} />
		</div>
	</div>
	{#if overflowing}
		<button
			type="button"
			class="mt-1 text-xs font-medium text-(--color-accent-2) hover:underline"
			aria-expanded={expanded}
			onclick={() => (expanded = !expanded)}
		>
			{expanded ? m.task_show_less() : m.task_show_more()}
		</button>
	{/if}

	{#if task.lastRunAt || task.running}
		<p class="mt-3 flex flex-wrap items-center gap-x-1.5 text-xs text-(--fg-subtle)">
			{#if task.running}
				<LoaderCircle class="size-3.5 animate-spin text-(--color-accent-3)" />
			{/if}
			{#if task.lastRunAt}
				<span>{m.task_last_run({ time: time(task.lastRunAt) })}</span>
			{/if}
			{#if task.lastStatus}
				<span
					class:text-(--success)={task.lastStatus === 'done'}
					class:text-(--danger)={task.lastStatus === 'failed' || task.lastStatus === 'missed'}
					>· {STATUS[task.lastStatus]()}</span
				>
			{/if}
			{#if task.lastSessionId}
				<a
					href={resolve('/(chat)/c/[id]', { id: task.lastSessionId })}
					class="underline-offset-2 hover:text-(--fg) hover:underline">· {m.task_open_chat()}</a
				>
			{/if}
		</p>
		{#if task.lastError && task.lastStatus !== 'done'}
			<p class="mt-1 text-xs text-(--danger)">{task.lastError}</p>
		{/if}
	{/if}

	{#if error}
		<p class="mt-2 text-xs text-(--danger)" role="alert">{error}</p>
	{/if}
	{#if offline.pendingTasks.has(task.id)}
		<p class="mt-2 flex items-center gap-1.5 text-xs text-(--fg-subtle)">
			<WifiOff class="size-3" />
			{m.change_waiting()}
		</p>
	{/if}

	<div class="mt-3 -mb-1 flex flex-wrap gap-1">
		<!-- A run needs the server, and a task made offline is not there yet. -->
		<button
			type="button"
			class="chip h-8"
			onclick={runNow}
			disabled={busy || task.running || !offline.reachable || isLocal(task.id)}
		>
			<Zap class="size-3.5" />
			{m.task_run_now()}
		</button>
		<button type="button" class="chip h-8" onclick={onedit} disabled={busy}>
			<Pencil class="size-3.5" />
			{m.task_edit()}
		</button>
		{#if task.enabled || !expired}
			<button type="button" class="chip h-8" onclick={toggle} disabled={busy}>
				{#if task.enabled}
					<Pause class="size-3.5" />
					{m.task_pause()}
				{:else}
					<Play class="size-3.5" />
					{m.task_resume()}
				{/if}
			</button>
		{/if}
		<button type="button" class="chip danger ml-auto h-8" onclick={remove} disabled={busy}>
			<Trash2 class="size-3.5" />
			{m.task_delete()}
		</button>
	</div>
</article>

<style>
	.prompt :global(.md) {
		font-size: 0.875rem;
		line-height: 1.65;
	}
	/* Headings in a prompt stay below the task's own title. */
	.prompt :global(.md :is(h1, h2, h3, h4)) {
		margin: 0.5em 0 0.25em;
		font-size: 0.9375rem;
	}
	.clamped {
		mask-image: linear-gradient(to bottom, black 55%, transparent);
	}
	.paused h2 {
		color: var(--fg-muted);
	}
	.badge {
		border-radius: 999px;
		background: var(--surface-2);
		padding: 0.2rem 0.6rem;
		font-size: 0.75rem;
		font-weight: 550;
		color: var(--fg-subtle);
	}
	.badge.live {
		background: color-mix(in oklab, var(--color-accent-2) 14%, transparent);
		color: var(--color-accent-2);
	}
	.chip:disabled {
		opacity: 0.5;
	}
	.chip.danger:hover {
		color: var(--danger);
	}
</style>
