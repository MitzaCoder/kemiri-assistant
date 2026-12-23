<script lang="ts">
	import { untrack } from 'svelte';
	import { connection, persisted } from '../runtime/index';
	import type { Activity, PlanDay } from './types';

	interface Props {
		days: PlanDay[];
		/** State key for the user's moves and ticks. */
		stateKey?: string;
		class?: string;
	}

	let { days, stateKey = 'plan', class: className = '' }: Props = $props();

	const key = untrack(() => stateKey);
	const moves = persisted<Record<string, string>>(`${key}:moves`, {});
	const done = persisted<Record<string, boolean>>(`${key}:done`, {});

	const indexOfDay = $derived(new Map(days.map((day, index) => [day.id, index])));

	/** The data's days with the user's moves applied. */
	const placed = $derived.by(() => {
		const groups = days.map((day) => ({ ...day, activities: [] as Activity[] }));
		for (const day of days) {
			for (const activity of day.activities) {
				const target = moves.value[activity.id] ?? day.id;
				const at = indexOfDay.get(target) ?? indexOfDay.get(day.id) ?? 0;
				groups[at].activities.push(activity);
			}
		}
		return groups;
	});

	function move(id: string, from: number, delta: number) {
		const target = placed[from + delta];
		if (!target) return;
		moves.value = { ...moves.value, [id]: target.id };
	}

	function tick(id: string) {
		done.value = { ...done.value, [id]: !done.value[id] };
	}
</script>

<div class="flex flex-col gap-4 {className}">
	{#each placed as day, dayIndex (day.id)}
		<div class="kemiri-assistant-card overflow-hidden">
			<div class="border-line flex items-baseline justify-between gap-2 border-b px-3 py-2">
				<h3 class="text-fg text-sm font-semibold">{day.label}</h3>
				<span class="kemiri-assistant-num text-subtle text-xs">{day.activities.length} stops</span>
			</div>
			{#if day.activities.length === 0}
				<p class="text-subtle px-3 py-4 text-center text-xs">Nothing planned.</p>
			{:else}
				<ul class="divide-line divide-y">
					{#each day.activities as activity (activity.id)}
						<li class="flex items-start gap-2 px-3 py-2.5">
							<button
								type="button"
								class="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-md border text-[0.7rem] transition {done
									.value[activity.id]
									? 'border-success bg-success text-white'
									: 'border-line-strong hover:border-success text-transparent'}"
								aria-pressed={Boolean(done.value[activity.id])}
								aria-label={done.value[activity.id] ? 'Mark not done' : 'Mark done'}
								disabled={connection.readOnly}
								onclick={() => tick(activity.id)}
							>
								✓
							</button>
							<div class="min-w-0 flex-1">
								<div class="flex items-baseline gap-2">
									{#if activity.time}
										<span class="kemiri-assistant-num shrink-0 text-xs font-semibold text-accent-2"
											>{activity.time}</span
										>
									{/if}
									<span
										class="min-w-0 flex-1 text-sm {done.value[activity.id]
											? 'text-subtle line-through'
											: 'text-fg'}">{activity.title}</span
									>
								</div>
								{#if activity.place || activity.note}
									<p class="text-subtle mt-0.5 text-xs">
										{activity.place ?? activity.note}
									</p>
								{/if}
							</div>
							<div class="flex shrink-0 items-center gap-0.5">
								<button
									type="button"
									class="text-subtle hover:bg-surface-2 hover:text-fg grid h-7 w-7 place-items-center rounded-lg disabled:opacity-30"
									aria-label="Move to previous day"
									disabled={connection.readOnly || dayIndex === 0}
									onclick={() => move(activity.id, dayIndex, -1)}
								>
									↑
								</button>
								<button
									type="button"
									class="text-subtle hover:bg-surface-2 hover:text-fg grid h-7 w-7 place-items-center rounded-lg disabled:opacity-30"
									aria-label="Move to next day"
									disabled={connection.readOnly || dayIndex === placed.length - 1}
									onclick={() => move(activity.id, dayIndex, 1)}
								>
									↓
								</button>
							</div>
						</li>
					{/each}
				</ul>
			{/if}
		</div>
	{/each}
</div>
