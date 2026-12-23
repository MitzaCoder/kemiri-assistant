<script lang="ts">
	import { ArrowRight, ChevronDown, Fuel, Navigation } from '@lucide/svelte';
	import { m } from '#lib/paraglide/messages.js';
	import {
		brandColor,
		compass,
		directions,
		fmtDuration,
		fmtKm,
		fmtPrice,
		fmtReported,
		fuelName,
		originName,
		where,
		type FuelCard
	} from './fuel';

	let { data }: { data: FuelCard } = $props();

	const SHOWN = 5;
	let expanded = $state(false);

	const stations = $derived(data.stations);
	const shown = $derived(expanded ? stations : stations.slice(0, SHOWN));
	const prices = $derived(stations.map((s) => s.price));
	const low = $derived(Math.min(...prices));
	const high = $derived(Math.max(...prices));
	/** Tagged only when prices differ: when all are equal, nothing is cheapest. */
	const tagCheapest = $derived(high > low);
</script>

<article class="widget-card">
	<header class="flex items-center justify-between gap-3 px-4 pt-3.5 pb-2">
		<div class="flex min-w-0 items-center gap-2">
			<span class="widget-icon"><Fuel class="size-3.5" /></span>
			<div class="min-w-0">
				<h3 class="truncate text-sm font-semibold">{fuelName(data.fuel)}</h3>
				{#if data.mode === 'route' && data.destination && data.route}
					<p class="flex min-w-0 items-center gap-1 text-xs text-(--fg-subtle)">
						<span class="truncate">{originName(data)}</span>
						<ArrowRight class="size-3 shrink-0" />
						<span class="truncate">{data.destination.name}</span>
						<span class="shrink-0">
							· {fmtKm(data.route.distanceKm)} km · {fmtDuration(data.route.durationMin)}
						</span>
					</p>
				{:else}
					<p class="truncate text-xs text-(--fg-subtle)">
						{data.origin.source === 'gps'
							? originName(data)
							: m.f_near({ place: data.origin.label })} · {m.f_radius({
							km: fmtKm(data.radiusKm ?? 0)
						})}
					</p>
				{/if}
			</div>
		</div>
	</header>

	{#if data.mode === 'near' && data.origin.heading !== undefined}
		<p class="px-4 pb-1.5 text-xs text-(--fg-muted)">
			{m.f_heading({ dir: compass(data.origin.heading) })}{#if data.behind}
				· {m.f_behind({ n: data.behind })}{/if}
		</p>
	{/if}

	{#if stations.length === 0}
		<p class="px-4 pb-4 text-sm text-(--fg-muted)">{m.f_none()}</p>
	{/if}

	<ol class="flex flex-col gap-1.5 px-2.5 pb-2.5">
		{#each shown as s, i (s.id + s.product)}
			<li
				class="station"
				class:cheapest={tagCheapest && s.price === low}
				style:animation-delay="{Math.min(i, 8) * 40}ms"
			>
				<div class="top">
					<span class="brand">
						<i style:background={brandColor(s.network)}></i>
						<b>{s.brand}</b>
						<span class="truncate">{s.name}</span>
					</span>
					<span class="price">{fmtPrice(s.price)} <small>{m.f_lei_litre()}</small></span>
				</div>
				<div class="mid">
					<span class="truncate"><b class="where">{where(data, s)}</b> · {s.product}</span>
					<span class="flex shrink-0 items-center gap-1.5">
						{#if data.nearest?.id === s.id && data.mode === 'near' && stations.length > 1}
							<span class="tag">{m.f_nearest()}</span>
						{/if}
						{#if tagCheapest && s.price === low}<span class="tag cheap">{m.f_cheapest()}</span>{/if}
					</span>
				</div>
				<div class="foot">
					<span class="truncate text-(--fg-subtle)">{s.address}</span>
					<span class="reported" title={m.f_reported({ time: fmtReported(s.updated) })}>
						{fmtReported(s.updated)}
					</span>
					<a
						class="nav"
						href={directions(data, s)}
						target="_blank"
						rel="noopener noreferrer"
						aria-label={m.f_navigate()}
						title={m.f_navigate()}
					>
						<Navigation class="size-3.5" />
					</a>
				</div>
			</li>
		{/each}
	</ol>

	{#if stations.length > SHOWN}
		<button type="button" class="more" onclick={() => (expanded = !expanded)}>
			<ChevronDown class="size-3.5 transition-transform {expanded ? 'rotate-180' : ''}" />
			{expanded ? m.f_show_less() : m.f_show_all({ n: stations.length })}
		</button>
	{/if}

	<p class="summary">
		{#if stations.length > 1}
			{m.f_stations({ n: data.total })} ·
			{high > low
				? m.f_price_range({ min: fmtPrice(low), max: fmtPrice(high) })
				: `${fmtPrice(low)} lei`} ·
		{/if}
		{m.f_source()}
	</p>
</article>

<style>
	.station {
		display: flex;
		flex-direction: column;
		gap: 0.2rem;
		padding: 0.6rem 0.75rem 0.55rem;
		border-radius: 1rem;
		background: color-mix(in oklab, var(--surface-2) 55%, transparent);
		border: 1px solid transparent;
		animation: var(--animate-rise);
		transition:
			border-color 0.15s,
			background 0.15s;
	}
	.station:hover {
		border-color: var(--border-strong);
	}
	.station.cheapest {
		border-color: color-mix(in oklab, var(--success) 35%, transparent);
		background: color-mix(in oklab, var(--success) 6%, var(--surface));
	}
	.top,
	.mid,
	.foot {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		min-width: 0;
	}
	.top {
		justify-content: space-between;
	}
	.brand {
		display: flex;
		align-items: center;
		gap: 0.4rem;
		min-width: 0;
		font-size: 0.85rem;
	}
	.brand i {
		flex-shrink: 0;
		width: 0.55rem;
		height: 0.55rem;
		border-radius: 50%;
	}
	.brand b {
		flex-shrink: 0;
		font-weight: 650;
	}
	.brand span {
		color: var(--fg-muted);
	}
	.price {
		flex-shrink: 0;
		font-size: 1.05rem;
		font-weight: 700;
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
	}
	.price small {
		font-size: 0.66rem;
		font-weight: 500;
		color: var(--fg-subtle);
	}
	.cheapest .price {
		color: var(--success);
	}
	.mid {
		justify-content: space-between;
		font-size: 0.74rem;
		color: var(--fg-muted);
	}
	.foot {
		font-size: 0.7rem;
	}
	.where {
		font-weight: 600;
		font-variant-numeric: tabular-nums;
	}
	.reported {
		flex-shrink: 0;
		margin-left: auto;
		color: var(--fg-subtle);
		font-variant-numeric: tabular-nums;
	}
	.nav {
		display: grid;
		flex-shrink: 0;
		place-items: center;
		width: 1.6rem;
		height: 1.6rem;
		border-radius: 999px;
		color: var(--color-accent-2);
		background: color-mix(in oklab, var(--color-accent-2) 12%, transparent);
		transition: background 0.15s;
	}
	.nav:hover {
		background: color-mix(in oklab, var(--color-accent-2) 22%, transparent);
	}
	.tag {
		padding: 0.1rem 0.45rem;
		border-radius: 999px;
		font-size: 0.62rem;
		font-weight: 700;
		letter-spacing: 0.03em;
		text-transform: uppercase;
		white-space: nowrap;
		color: var(--color-accent-2);
		background: color-mix(in oklab, var(--color-accent-2) 12%, transparent);
	}
	.tag.cheap {
		color: var(--success);
		background: color-mix(in oklab, var(--success) 12%, transparent);
	}
	.more {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 0.35rem;
		width: 100%;
		padding: 0.55rem;
		border-top: 1px solid var(--border);
		font-size: 0.78rem;
		font-weight: 600;
		color: var(--fg-muted);
		transition: background 0.15s;
	}
	.more:hover {
		background: var(--surface-2);
	}
	.summary {
		padding: 0.5rem 1rem 0.7rem;
		border-top: 1px solid var(--border);
		font-size: 0.7rem;
		color: var(--fg-subtle);
	}
</style>
