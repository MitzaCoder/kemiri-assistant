<script lang="ts">
	import { TrainFront } from '@lucide/svelte';
	import { m } from '#lib/paraglide/messages.js';
	import {
		dayOffset,
		fmtDate,
		fmtDuration,
		fmtLei,
		hm,
		localMillis,
		todayIso,
		type JourneysCard
	} from './train';

	let { data }: { data: JourneysCard } = $props();

	const journeys = $derived([...(data.journeys ?? [])].sort((a, b) => a.dep.localeCompare(b.dep)));
	/** The next to leave if the search is for today, else the first. */
	const lead = $derived(
		(data.date === todayIso()
			? journeys.find((j) => localMillis(j.dep) >= Date.now())
			: undefined) ?? journeys[0]
	);
	const later = $derived(
		lead ? journeys.slice(journeys.indexOf(lead) + 1, journeys.indexOf(lead) + 5) : []
	);
	const fastest = $derived(Math.min(...journeys.map((j) => j.duration_min).filter((d) => d > 0)));
	const prices = $derived(
		journeys.map((j) => j.price_lei).filter((p): p is number => p !== undefined)
	);
</script>

<div class="widget-tile">
	<div class="tile-main">
		<p class="tile-label"><TrainFront /><span>{fmtDate(data.date)}</span></p>
		<div class="route">
			<p>{data.from}</p>
			<p><span class="text-(--fg-subtle)">→</span> {data.to}</p>
		</div>
		{#if lead}
			{@const plus = dayOffset(lead.dep, lead.arr)}
			<p class="times">
				<span class="dep">{hm(lead.dep)}</span>
				<span class="arr"
					>→ {hm(lead.arr)}{#if plus > 0}<sup>+{plus}</sup>{/if}</span
				>
			</p>
		{/if}
		<div class="tile-foot">
			<p>{m.t_options({ n: journeys.length })}</p>
			{#if prices.length}
				<p>{m.t_from_price({ price: fmtLei(Math.min(...prices)) })}</p>
			{:else if Number.isFinite(fastest)}
				<p>{m.t_fastest()} · {fmtDuration(fastest)}</p>
			{/if}
		</div>
	</div>

	{#if later.length}
		<div class="tile-side">
			<p class="tile-caption">{m.t_later()}</p>
			<ol class="later">
				{#each later as j (j.dep + j.legs.map((l) => l.number).join())}
					<li>
						<span class="t">{hm(j.dep)}</span>
						<span class="t dim">{hm(j.arr)}</span>
						<span class="meta">
							{fmtDuration(j.duration_min)} ·
							{j.changes === 0
								? m.t_direct()
								: j.changes === 1
									? m.t_change_one()
									: m.t_changes({ n: j.changes })}
						</span>
						{#if j.price_lei !== undefined}<span class="price">{fmtLei(j.price_lei)}</span>{/if}
					</li>
				{/each}
			</ol>
		</div>
	{/if}
</div>

<style>
	.route {
		min-width: 0;
		font-size: 0.8rem;
		font-weight: 650;
		line-height: 1.3;
	}
	.route p {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.times {
		display: flex;
		align-items: baseline;
		gap: 0.3rem;
		margin-top: 0.15rem;
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
	}
	.dep {
		font-size: 1.45rem;
		font-weight: 650;
		letter-spacing: -0.02em;
		line-height: 1;
	}
	.arr {
		font-size: 0.8rem;
		font-weight: 600;
		color: var(--fg-muted);
	}
	.arr sup {
		margin-left: 0.1rem;
		font-size: 0.6rem;
		color: var(--warning);
	}
	.later {
		display: flex;
		flex-direction: column;
		gap: 0.2rem;
		overflow: hidden;
	}
	.later li {
		display: flex;
		align-items: baseline;
		gap: 0.5rem;
		min-width: 0;
		padding: 0.2rem 0.45rem;
		border-radius: 0.5rem;
		background: color-mix(in oklab, var(--surface-2) 60%, transparent);
		font-size: 0.74rem;
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
	}
	.t {
		font-weight: 650;
	}
	.t.dim {
		color: var(--fg-muted);
		font-weight: 500;
	}
	.t.dim::before {
		content: '→ ';
		color: var(--fg-subtle);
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
	}
	/* Short of room, the price stays and the duration goes. */
	@container tile (max-width: 26rem) {
		.later li:has(.price) .meta {
			visibility: hidden;
		}
	}
</style>
