<script lang="ts">
	import type { ContextUsage } from '#lib/pi/types';
	import { m } from '#lib/paraglide/messages.js';

	/** How full the model's context window is. */
	let { usage }: { usage: ContextUsage } = $props();

	const percent = $derived(Math.min(100, Math.max(0, usage.percent ?? 0)));
	const compact = new Intl.NumberFormat(undefined, {
		notation: 'compact',
		maximumFractionDigits: 1
	});
	const r = 7;
	const circumference = 2 * Math.PI * r;
	const color = $derived(
		percent > 85 ? 'var(--danger)' : percent > 65 ? 'var(--warning)' : 'var(--color-accent-2)'
	);
</script>

{#if usage.percent !== null}
	<span
		class="flex items-center gap-1.5 px-1.5 text-xs text-(--fg-subtle)"
		title={m.context_usage({
			tokens: compact.format(usage.tokens ?? 0),
			window: compact.format(usage.contextWindow),
			percent: Math.round(percent)
		})}
	>
		<svg viewBox="0 0 18 18" class="size-4.5 -rotate-90">
			<circle cx="9" cy="9" {r} fill="none" stroke="var(--border-strong)" stroke-width="2.25" />
			<circle
				cx="9"
				cy="9"
				{r}
				fill="none"
				stroke={color}
				stroke-width="2.25"
				stroke-linecap="round"
				stroke-dasharray={circumference}
				stroke-dashoffset={circumference * (1 - percent / 100)}
				class="transition-[stroke-dashoffset] duration-500"
			/>
		</svg>
		<span class="tabular-nums max-sm:hidden">{Math.round(percent)}%</span>
	</span>
{/if}
