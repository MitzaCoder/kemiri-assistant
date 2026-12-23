<script lang="ts">
	import { offline } from '#lib/offline/store.svelte';
	import { offlineQuery } from '#lib/offline/query.svelte';
	import { CalendarClock, Plus } from '@lucide/svelte';
	import Orb from '#lib/components/Orb.svelte';
	import PageHeader from '#lib/components/ui/PageHeader.svelte';
	import { errorText } from '#lib/errors';
	import { m } from '#lib/paraglide/messages.js';
	import { getTasks } from '#lib/tasks.remote';
	import TaskCard from './TaskCard.svelte';
	import TaskForm from './TaskForm.svelte';

	const tasks = offlineQuery(getTasks(), () => offline.tasks);

	/** A task id, `new`, or nothing: at most one form is open. */
	let editing = $state<string>();

	$effect(() => {
		document.title = `${m.tasks_title()} · Kemiri Assistant`;
	});

	$effect(() => {
		// Runs start and finish on the server; poll while the page is on screen.
		const timer = setInterval(() => {
			if (document.visibilityState === 'visible') void tasks.refresh();
		}, 10_000);
		return () => clearInterval(timer);
	});
</script>

<div class="flex h-full min-w-0 flex-col">
	<PageHeader title={m.tasks_title()}>
		{#snippet actions()}
			<button
				type="button"
				class="icon-btn size-9"
				onclick={() => (editing = 'new')}
				aria-label={m.task_new()}
				title={m.task_new()}
			>
				<Plus class="size-5" />
			</button>
		{/snippet}
	</PageHeader>

	<div class="min-h-0 flex-1 overflow-y-auto overscroll-contain">
		<div class="mx-auto flex w-full max-w-3xl flex-col gap-3 px-4 pt-2 pb-8 sm:px-6">
			<p class="text-sm text-(--fg-muted)">{m.tasks_intro({ assistant: offline.assistantName })}</p>

			{#if editing === 'new'}
				<TaskForm ondone={() => (editing = undefined)} />
			{/if}

			{#if tasks.current}
				{#each tasks.current as task (task.id)}
					{#if editing === task.id}
						<TaskForm {task} ondone={() => (editing = undefined)} />
					{:else}
						<TaskCard {task} onedit={() => (editing = task.id)} />
					{/if}
				{:else}
					{#if editing !== 'new'}
						<div class="flex flex-col items-center gap-3 py-12 text-center text-(--fg-subtle)">
							<CalendarClock class="size-8" />
							<p class="text-sm">{m.tasks_empty()}</p>
							<button
								type="button"
								class="chip border border-(--border)"
								onclick={() => (editing = 'new')}
							>
								<Plus class="size-4" />
								{m.task_new()}
							</button>
						</div>
					{/if}
				{/each}
			{:else if tasks.error}
				<p class="text-sm text-(--danger)" role="alert">
					{m.tasks_failed({ error: errorText(tasks.error) })}
				</p>
			{:else}
				<div class="flex justify-center py-12"><Orb size={32} active /></div>
			{/if}
		</div>
	</div>
</div>
