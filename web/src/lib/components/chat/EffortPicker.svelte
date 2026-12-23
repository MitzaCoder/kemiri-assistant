<script lang="ts" module>
	import type { ThinkingLevel } from '#lib/pi/types';

	const ORDER: ThinkingLevel[] = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];

	/** Number of lit bars (out of 4) for a level, for a quick visual cue. */
	function intensity(level: ThinkingLevel): number {
		return { off: 0, minimal: 1, low: 1, medium: 2, high: 3, xhigh: 4, max: 4 }[level];
	}
</script>

<script lang="ts">
	import { Check, ChevronDown, Link } from '@lucide/svelte';
	import Menu from '#lib/components/ui/Menu.svelte';
	import { m } from '#lib/paraglide/messages.js';

	let {
		levels,
		value,
		onchange,
		disabled = false,
		align = 'start',
		side = 'above',
		labeled = false,
		follow
	}: {
		levels: ThinkingLevel[];
		value: ThinkingLevel;
		onchange: (level: ThinkingLevel) => void;
		disabled?: boolean;
		/** Which edge of the trigger the menu lines up with. */
		align?: 'start' | 'end';
		side?: 'above' | 'below';
		/** Shows the level's name on small screens too. */
		labeled?: boolean;
		/**
		 * An entry above the levels for taking another setting's effort,
		 * `level`, picked when `on`; `value` is then that level.
		 */
		follow?: { label: string; level: ThinkingLevel; on: boolean; select: () => void };
	} = $props();

	let open = $state(false);
	const sorted = $derived([...levels].sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b)));

	const labels: Record<ThinkingLevel, () => string> = {
		off: m.effort_off,
		minimal: m.effort_minimal,
		low: m.effort_low,
		medium: m.effort_medium,
		high: m.effort_high,
		xhigh: m.effort_xhigh,
		max: m.effort_max
	};
</script>

{#snippet bars(level: ThinkingLevel)}
	<span class="flex h-3 items-end gap-[2px]" aria-hidden="true">
		{#each [1, 2, 3, 4] as bar (bar)}
			<span
				class="w-[3px] rounded-full {bar <= intensity(level) ? 'bar-on' : 'bg-(--border-strong)'}"
				style:height="{35 + bar * 16}%"
			></span>
		{/each}
	</span>
{/snippet}

{#if sorted.length > 1 || (sorted.length === 1 && sorted[0] !== 'off')}
	<Menu bind:open title={m.effort()} width="w-56" {align} {side}>
		{#snippet trigger({ toggle })}
			<button
				type="button"
				class="chip"
				onclick={toggle}
				disabled={disabled || (sorted.length < 2 && !follow)}
				aria-haspopup="dialog"
				title={m.effort()}
			>
				{#if follow?.on}<Link class="size-3 shrink-0 text-(--fg-subtle)" />{/if}
				{@render bars(value)}
				<span class={labeled ? '' : 'max-sm:hidden'}>{labels[value]()}</span>
				{#if sorted.length > 1}<ChevronDown class="size-3 opacity-60" />{/if}
			</button>
		{/snippet}

		{#snippet children({ close })}
			<div class="p-1.5">
				<p
					class="px-2.5 pt-1.5 pb-1 text-[0.6875rem] font-semibold tracking-wide text-(--fg-subtle) uppercase max-sm:hidden"
				>
					{m.effort()}
				</p>
				{#if follow}
					<button
						type="button"
						class="flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left text-sm transition-colors hover:bg-(--surface-2) {follow.on
							? 'bg-(--surface-2)'
							: ''}"
						onclick={() => {
							follow.select();
							close();
						}}
					>
						<Link class="size-3.5 text-(--fg-subtle)" />
						<span class="flex-1 font-medium">
							{follow.label}
							<span class="font-normal text-(--fg-subtle)">· {labels[follow.level]()}</span>
						</span>
						<Check class="size-4 {follow.on ? 'text-(--color-accent-2)' : 'invisible'}" />
					</button>
				{/if}
				{#each sorted as level (level)}
					{@const selected = !follow?.on && level === value}
					<button
						type="button"
						class="flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left text-sm transition-colors hover:bg-(--surface-2) {selected
							? 'bg-(--surface-2)'
							: ''}"
						onclick={() => {
							onchange(level);
							close();
						}}
					>
						{@render bars(level)}
						<span class="flex-1 font-medium">{labels[level]()}</span>
						<Check class="size-4 {selected ? 'text-(--color-accent-2)' : 'invisible'}" />
					</button>
				{/each}
			</div>
		{/snippet}
	</Menu>
{/if}

<style>
	.bar-on {
		background: var(--grad);
		background-size: 400% 100%;
	}
</style>
