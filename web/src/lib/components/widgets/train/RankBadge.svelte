<script lang="ts">
	import { rankColor } from './train';

	/** A train's category and number, colored by category: "IR 16593". */
	let {
		rank,
		number,
		size = 'md'
	}: { rank?: string; number: string; size?: 'sm' | 'md' } = $props();
</script>

<span class="badge {size}" style:--rank={rankColor(rank)}>
	{#if rank}<b>{rank}</b>{/if}<span>{number}</span>
</span>

<style>
	.badge {
		display: inline-flex;
		flex-shrink: 0;
		align-items: stretch;
		overflow: hidden;
		border-radius: 0.45rem;
		font-family: var(--font-mono);
		font-weight: 650;
		line-height: 1;
		border: 1px solid color-mix(in oklab, var(--rank) 45%, transparent);
		background: color-mix(in oklab, var(--rank) 10%, transparent);
		white-space: nowrap;
	}
	.badge > * {
		display: grid;
		place-items: center;
		padding: 0.22rem 0.38rem;
	}
	.badge b {
		color: white;
		background: var(--rank);
		font-weight: 750;
		letter-spacing: 0.02em;
	}
	.badge span {
		color: color-mix(in oklab, var(--rank) 55%, var(--fg));
	}
	.md {
		font-size: 0.72rem;
	}
	.sm {
		font-size: 0.64rem;
	}
	.sm > * {
		padding: 0.16rem 0.3rem;
	}
</style>
