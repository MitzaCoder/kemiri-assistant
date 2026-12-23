<script lang="ts">
	import { untrack } from 'svelte';
	import { connection, persisted } from '../runtime/index';
	import type { ChecklistItem } from './types';

	interface Props {
		items: ChecklistItem[];
		/** State key for the ticks. */
		stateKey?: string;
		class?: string;
	}

	let { items, stateKey = 'checklist', class: className = '' }: Props = $props();

	const key = untrack(() => stateKey);
	const ticks = persisted<Record<string, boolean>>(key, {});

	const groups = $derived.by(() => {
		// eslint-disable-next-line svelte/prefer-svelte-reactivity
		const map = new Map<string, ChecklistItem[]>();
		for (const item of items) {
			const group = item.group ?? '';
			map.set(group, [...(map.get(group) ?? []), item]);
		}
		return [...map.entries()];
	});
	const doneCount = $derived(items.filter((item) => ticks.value[item.id]).length);

	function toggle(id: string) {
		ticks.value = { ...ticks.value, [id]: !ticks.value[id] };
	}
</script>

<div class="flex flex-col gap-2 {className}">
	<div class="flex items-center gap-2">
		<div class="bg-surface-2 h-1.5 min-w-0 flex-1 overflow-hidden rounded-full">
			<div
				class="h-full rounded-full bg-accent-2 transition-[width]"
				style="width: {items.length ? Math.round((doneCount / items.length) * 100) : 0}%"
			></div>
		</div>
		<span class="kemiri-assistant-num text-subtle shrink-0 text-xs">{doneCount}/{items.length}</span
		>
	</div>

	{#each groups as [group, list] (group)}
		<div class="kemiri-assistant-card overflow-hidden">
			{#if group}
				<div class="border-line border-b px-3 py-1.5">
					<span class="text-subtle text-[0.6875rem] font-semibold tracking-wide uppercase"
						>{group}</span
					>
				</div>
			{/if}
			<ul class="divide-line divide-y">
				{#each list as item (item.id)}
					<li>
						<button
							type="button"
							class="hover:bg-surface-2/40 flex w-full items-start gap-2.5 px-3 py-2.5 text-left disabled:opacity-60"
							aria-pressed={Boolean(ticks.value[item.id])}
							disabled={connection.readOnly}
							onclick={() => toggle(item.id)}
						>
							<span
								class="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-md border text-[0.7rem] transition {ticks
									.value[item.id]
									? 'border-success bg-success text-white'
									: 'border-line-strong text-transparent'}"
							>
								✓
							</span>
							<span class="min-w-0 flex-1">
								<span
									class="block text-sm {ticks.value[item.id]
										? 'text-subtle line-through'
										: 'text-fg'}">{item.label}</span
								>
								{#if item.note}
									<span class="text-subtle mt-0.5 block text-xs">{item.note}</span>
								{/if}
							</span>
						</button>
					</li>
				{/each}
			</ul>
		</div>
	{/each}
</div>
