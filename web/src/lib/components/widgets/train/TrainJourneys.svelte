<script lang="ts">
	import { ArrowRight, ChevronDown, Armchair, TrainFront } from '@lucide/svelte';
	import { m } from '#lib/paraglide/messages.js';
	import RankBadge from './RankBadge.svelte';
	import {
		dayOffset,
		fmtDate,
		fmtDuration,
		fmtLei,
		hm,
		localMillis,
		minutesBetween,
		rankColor,
		todayIso,
		type Journey,
		type JourneysCard
	} from './train';

	let { data }: { data: JourneysCard } = $props();

	const SHOWN = 6;
	let expanded = $state(false);

	const journeys = $derived([...(data.journeys ?? [])].sort((a, b) => a.dep.localeCompare(b.dep)));
	const shown = $derived(expanded ? journeys : journeys.slice(0, SHOWN));
	/** The lowest value, or undefined when there's no real winner (fewer than two distinct values). */
	const best = (xs: number[]) => (new Set(xs).size > 1 ? Math.min(...xs) : undefined);
	const fastest = $derived(best(journeys.map((j) => j.duration_min).filter((d) => d > 0)));
	const cheapest = $derived(
		best(journeys.map((j) => j.price_lei).filter((p): p is number => p !== undefined))
	);
	/** The first option still to leave, if the search is for today. */
	const next = $derived(
		data.date === todayIso() ? journeys.find((j) => localMillis(j.dep) >= Date.now()) : undefined
	);

	/** Leg and transfer segments as fractions of the journey. */
	function segments(j: Journey) {
		const total = Math.max(minutesBetween(j.dep, j.arr), 1);
		const out: {
			kind: 'leg' | 'wait';
			start: number;
			width: number;
			color: string;
			label?: string;
		}[] = [];
		j.legs.forEach((l, i) => {
			if (!l.dep || !l.arr) return;
			const start = minutesBetween(j.dep, l.dep) / total;
			const width = minutesBetween(l.dep, l.arr) / total;
			out.push({ kind: 'leg', start, width, color: rankColor(l.rank) });
			const nextLeg = j.legs[i + 1];
			if (nextLeg?.dep) {
				const wait = minutesBetween(l.arr, nextLeg.dep);
				out.push({
					kind: 'wait',
					start: start + width,
					width: wait / total,
					color: '',
					label: `${l.to} · ${wait} min`
				});
			}
		});
		// No leg times (summary data): one bar for the whole journey.
		if (out.length === 0)
			out.push({ kind: 'leg', start: 0, width: 1, color: rankColor(j.legs[0]?.rank) });
		return out;
	}
</script>

<article class="widget-card">
	<header class="flex items-center justify-between gap-3 px-4 pt-3.5 pb-2">
		<div class="flex min-w-0 items-center gap-2">
			<span class="widget-icon"><TrainFront class="size-3.5" /></span>
			<div class="min-w-0">
				<h3 class="flex min-w-0 items-center gap-1.5 text-sm font-semibold">
					<span class="truncate">{data.from}</span>
					<ArrowRight class="size-3.5 shrink-0 text-(--fg-subtle)" />
					<span class="truncate">{data.to}</span>
				</h3>
				<p class="text-xs text-(--fg-subtle)">
					{fmtDate(data.date)} · {m.t_options({ n: journeys.length })}
				</p>
			</div>
		</div>
		<span class="badge">{data.source === 'cfr' ? 'Mersul Trenurilor' : 'Interregional'}</span>
	</header>

	{#if journeys.length === 0}
		<p class="px-4 pb-4 text-sm text-(--fg-muted)">{m.t_no_journeys()}</p>
	{/if}

	<ol class="flex flex-col gap-1.5 px-2.5 pb-2.5">
		{#each shown as j, i (j.dep + j.legs.map((l) => l.number).join())}
			{@const plus = dayOffset(j.dep, j.arr)}
			<li class="journey" class:next={j === next} style:animation-delay="{Math.min(i, 8) * 40}ms">
				<div class="times">
					<span class="time">{hm(j.dep)}</span>
					<div class="track" aria-hidden="true">
						{#each segments(j) as s, si (si)}
							{#if s.kind === 'leg'}
								<i
									class="leg"
									style:left="{s.start * 100}%"
									style:width="{s.width * 100}%"
									style:background={s.color}
								></i>
							{:else}
								<i
									class="wait"
									style:left="{s.start * 100}%"
									style:width="{s.width * 100}%"
									title={s.label}
								></i>
							{/if}
						{/each}
						<b class="dot start"></b><b class="dot end"></b>
					</div>
					<span class="time"
						>{hm(j.arr)}{#if plus > 0}<sup>+{plus}</sup>{/if}</span
					>
				</div>

				<div class="meta">
					<span class="truncate">{j.from}</span>
					<span class="center">
						{fmtDuration(j.duration_min)} ·
						{#if j.changes === 0}{m.t_direct()}{:else if j.changes === 1}{m.t_change_one()}{:else}{m.t_changes(
								{ n: j.changes }
							)}{/if}
					</span>
					<span class="truncate text-right">{j.to}</span>
				</div>

				<div class="foot">
					<div class="flex min-w-0 flex-wrap items-center gap-1.5">
						{#each j.legs as l, li (li)}
							<RankBadge rank={l.rank} number={l.number} size="sm" />
							{#if l.delay_min}<span class="delay">+{l.delay_min}′</span>{/if}
						{/each}
						{#if j.legs.length === 1 && j.legs[0].operator}
							<span class="truncate text-xs text-(--fg-subtle)">{j.legs[0].operator}</span>
						{/if}
						{#if j.legs.some((l) => l.seat_choice)}
							<span class="text-(--fg-subtle)" title={m.t_seat_choice()}
								><Armchair class="size-3.5" /></span
							>
						{/if}
					</div>
					<div class="flex shrink-0 items-center gap-1.5">
						{#if j === next}<span class="tag next-tag">{m.t_next()}</span>{/if}
						{#if fastest !== undefined && j.duration_min === fastest}<span class="tag"
								>{m.t_fastest()}</span
							>{/if}
						{#if cheapest !== undefined && j.price_lei === cheapest}<span class="tag cheap"
								>{m.t_cheapest()}</span
							>{/if}
						{#if j.price_lei !== undefined}<span class="price"
								>{fmtLei(j.price_lei)} <small>lei</small></span
							>{/if}
					</div>
				</div>
			</li>
		{/each}
	</ol>

	{#if journeys.length > SHOWN}
		<button type="button" class="more" onclick={() => (expanded = !expanded)}>
			<ChevronDown class="size-3.5 transition-transform {expanded ? 'rotate-180' : ''}" />
			{expanded ? m.t_show_less() : m.t_show_all({ n: journeys.length })}
		</button>
	{/if}
</article>

<style>
	.journey {
		display: flex;
		flex-direction: column;
		gap: 0.35rem;
		padding: 0.65rem 0.8rem 0.6rem;
		border-radius: 1rem;
		background: color-mix(in oklab, var(--surface-2) 55%, transparent);
		border: 1px solid transparent;
		animation: var(--animate-rise);
		transition:
			border-color 0.15s,
			background 0.15s;
	}
	.journey:hover {
		border-color: var(--border-strong);
	}
	.journey.next {
		border-color: color-mix(in oklab, var(--color-accent-2) 45%, transparent);
		background: color-mix(in oklab, var(--color-accent-2) 7%, var(--surface));
	}
	.times {
		display: grid;
		grid-template-columns: auto 1fr auto;
		align-items: center;
		gap: 0.75rem;
	}
	.time {
		font-size: 1.15rem;
		font-weight: 650;
		letter-spacing: -0.01em;
		font-variant-numeric: tabular-nums;
	}
	.time sup {
		margin-left: 0.1rem;
		font-size: 0.6rem;
		color: var(--warning);
	}
	.track {
		position: relative;
		height: 6px;
		border-radius: 999px;
		background: color-mix(in oklab, var(--fg) 7%, transparent);
	}
	.leg,
	.wait {
		position: absolute;
		top: 0;
		bottom: 0;
		border-radius: 999px;
	}
	.leg {
		box-shadow: 0 0 8px -1px color-mix(in oklab, currentColor 20%, transparent);
	}
	.wait {
		background: repeating-linear-gradient(90deg, var(--fg-subtle) 0 3px, transparent 3px 6px);
		opacity: 0.7;
		top: 2px;
		bottom: 2px;
	}
	.dot {
		position: absolute;
		top: 50%;
		width: 10px;
		height: 10px;
		border-radius: 50%;
		background: var(--surface);
		border: 2.5px solid var(--fg);
		transform: translate(-50%, -50%);
	}
	.dot.start {
		left: 0;
	}
	.dot.end {
		left: 100%;
		background: var(--fg);
	}
	.meta {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
		gap: 0.5rem;
		font-size: 0.74rem;
		color: var(--fg-muted);
	}
	.center {
		color: var(--fg-subtle);
		white-space: nowrap;
	}
	.foot {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem;
		margin-top: 0.1rem;
	}
	.delay {
		font-size: 0.7rem;
		font-weight: 700;
		color: var(--warning);
	}
	.tag {
		padding: 0.1rem 0.45rem;
		border-radius: 999px;
		font-size: 0.64rem;
		font-weight: 700;
		letter-spacing: 0.03em;
		text-transform: uppercase;
		color: var(--color-accent-2);
		background: color-mix(in oklab, var(--color-accent-2) 12%, transparent);
	}
	.tag.cheap {
		color: var(--success);
		background: color-mix(in oklab, var(--success) 12%, transparent);
	}
	.next-tag {
		color: white;
		background: var(--color-accent-2);
	}
	.price {
		font-size: 0.95rem;
		font-weight: 700;
		font-variant-numeric: tabular-nums;
	}
	.price small {
		font-size: 0.68rem;
		font-weight: 500;
		color: var(--fg-subtle);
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
</style>
