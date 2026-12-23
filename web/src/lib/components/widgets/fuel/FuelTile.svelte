<script lang="ts">
	import { Fuel } from '@lucide/svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { brandColor, fmtPrice, fuelName, where, type FuelCard } from './fuel';

	let { data }: { data: FuelCard } = $props();

	const best = $derived(data.stations[0]);
	const others = $derived(data.stations.slice(1, 5));
</script>

<div class="widget-tile" style:--tile-accent="var(--success)">
	<div class="tile-main">
		<p class="tile-label"><Fuel /><span>{fuelName(data.fuel)}</span></p>
		{#if best}
			<p class="tile-hero">{fmtPrice(best.price)}<small>lei</small></p>
			<p class="brand">
				<i style:background={brandColor(best.network)}></i>
				<b>{best.brand}</b>
				<span>{best.name}</span>
			</p>
			<div class="tile-foot">
				<p>{where(data, best)}</p>
				<p>{m.f_stations({ n: data.total })}</p>
			</div>
		{:else}
			<p class="tile-foot clamp">{m.f_none()}</p>
		{/if}
	</div>

	{#if others.length}
		<div class="tile-side">
			<p class="tile-caption">{data.destination?.name ?? m.f_here()}</p>
			<ol class="others">
				{#each others as s (s.id + s.product)}
					<li>
						<i style:background={brandColor(s.network)}></i>
						<span class="name" title={s.brand}>{s.name}</span>
						<span class="meta">{where(data, s)}</span>
						<span class="price">{fmtPrice(s.price)}</span>
					</li>
				{/each}
			</ol>
		</div>
	{/if}
</div>

<style>
	.tile-hero small {
		margin-left: 0.2rem;
		font-size: 0.8rem;
		font-weight: 500;
		letter-spacing: 0;
		color: var(--fg-subtle);
	}
	.brand {
		display: flex;
		align-items: center;
		gap: 0.35rem;
		min-width: 0;
		font-size: 0.78rem;
		white-space: nowrap;
	}
	.brand i,
	.others i {
		flex-shrink: 0;
		width: 0.5rem;
		height: 0.5rem;
		border-radius: 50%;
	}
	.brand b {
		font-weight: 650;
	}
	.brand span {
		overflow: hidden;
		text-overflow: ellipsis;
		color: var(--fg-muted);
	}
	.others {
		display: flex;
		flex-direction: column;
		gap: 0.2rem;
		overflow: hidden;
	}
	.others li {
		display: flex;
		align-items: center;
		gap: 0.45rem;
		min-width: 0;
		padding: 0.2rem 0.45rem;
		border-radius: 0.5rem;
		background: color-mix(in oklab, var(--surface-2) 60%, transparent);
		font-size: 0.74rem;
		white-space: nowrap;
	}
	.name {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		font-weight: 600;
	}
	.meta {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		font-size: 0.68rem;
		color: var(--fg-subtle);
	}
	.price {
		font-weight: 650;
		font-variant-numeric: tabular-nums;
	}
	/* Short of room, the price stays and the distance goes. */
	@container tile (max-width: 26rem) {
		.meta {
			visibility: hidden;
		}
	}
</style>
