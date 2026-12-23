<script lang="ts">
	import { Armchair } from '@lucide/svelte';
	import { m } from '#lib/paraglide/messages.js';
	import RankBadge from './RankBadge.svelte';
	import { hm, type SeatsCard } from './train';

	let { data }: { data: SeatsCard } = $props();

	const free = $derived(data.cars.reduce((n, c) => n + c.free, 0));
	const best = $derived(data.candidates?.[0]);
</script>

<div class="widget-tile">
	<div class="tile-main">
		<div class="tile-label">
			<RankBadge rank={data.rank} number={data.train} size="sm" /><span>{hm(data.departs)}</span>
		</div>
		<p class="route">
			<span class="from">{data.from}</span><span class="to"
				><span class="text-(--fg-subtle)">→</span> {data.to}</span
			>
		</p>
		<div class="flex items-baseline gap-1.5">
			<span class="tile-hero">{free}</span>
			<span class="text-xs font-semibold text-(--fg-muted)">{m.t_free_seats()}</span>
		</div>
		<!-- One bar per car, filled by its share of free seats. -->
		<span class="cars small" aria-hidden="true">
			{#each data.cars as c (c.car)}
				<i class:pick={best?.car === c.car}
					><b style:height="{(c.free / Math.max(c.total, 1)) * 100}%"></b></i
				>
			{/each}
		</span>
		<div class="tile-foot">
			{#if best}
				<p class="flex items-center gap-1 font-semibold text-(--success)">
					<Armchair class="size-3 shrink-0" />{best.seats.join(' · ')}
				</p>
			{/if}
		</div>
	</div>

	<!-- Wider, the cars get their numbers and counts. -->
	<div class="tile-side">
		<p class="tile-caption">{m.t_cars()}</p>
		<ol class="cars wide">
			{#each data.cars as c (c.car)}
				<li class:pick={best?.car === c.car}>
					<small>{c.free}</small>
					<i><b style:height="{(c.free / Math.max(c.total, 1)) * 100}%"></b></i>
					<span
						>{c.car}{#if c.classes.includes(1)}<sup>1</sup>{/if}</span
					>
				</li>
			{/each}
		</ol>
	</div>
</div>

<style>
	/* The origin gives way first: the destination says more. */
	.route {
		display: flex;
		gap: 0.25rem;
		min-width: 0;
		font-size: 0.78rem;
		font-weight: 650;
		white-space: nowrap;
	}
	.route span {
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.route .to {
		flex-shrink: 0;
		max-width: 70%;
	}
	.tile-hero {
		font-weight: 500;
	}
	.cars {
		display: flex;
		gap: 3px;
		height: 0.9rem;
		margin-top: 0.15rem;
	}
	.cars i {
		position: relative;
		flex: 1;
		max-width: 1.4rem;
		overflow: hidden;
		border-radius: 3px;
		background: color-mix(in oklab, var(--fg) 8%, transparent);
	}
	.cars b {
		position: absolute;
		inset: auto 0 0;
		background: color-mix(in oklab, var(--color-accent-2) 55%, transparent);
	}
	.cars .pick b {
		background: var(--success);
	}
	@container tile (min-width: 18rem) {
		.cars.small {
			display: none;
		}
	}
	.cars.wide {
		flex: 1;
		gap: 0.4rem;
		height: auto;
	}
	.wide li {
		display: flex;
		flex: 1;
		flex-direction: column;
		align-items: center;
		gap: 0.2rem;
		max-width: 3.5rem;
		min-width: 0;
	}
	.wide i {
		width: 100%;
		max-width: none;
		flex: 1;
		border-radius: 4px;
	}
	.wide small,
	.wide span {
		font-size: 0.64rem;
		font-variant-numeric: tabular-nums;
		color: var(--fg-subtle);
	}
	.wide span {
		font-weight: 700;
		color: var(--fg-muted);
	}
	.wide sup {
		margin-left: 0.05rem;
		color: var(--color-accent-2);
	}
	.wide .pick span,
	.wide .pick small {
		color: var(--success);
	}
</style>
