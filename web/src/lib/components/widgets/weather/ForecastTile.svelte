<script lang="ts">
	import { CalendarDays } from '@lucide/svelte';
	import { m } from '#lib/paraglide/messages.js';
	import SkyIcon from './SkyIcon.svelte';
	import { daysBetween, fmtTemp, prettyPlace, weekday, type ForecastCard } from './weather';

	let { data }: { data: ForecastCard } = $props();

	const first = $derived(data.days[0]);

	const now = new Date();
	const todayIso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

	function dayName(date: string) {
		const offset = daysBetween(todayIso, date);
		if (offset === 0) return m.w_today();
		if (offset === 1) return m.w_tomorrow();
		return weekday(date);
	}
</script>

{#snippet days()}
	<ol class="tile-fit days">
		{#each data.days as d (d.date)}
			<li class:today={daysBetween(todayIso, d.date) === 0}>
				<span class="name">{weekday(d.date, 'short').replace('.', '')}</span>
				<SkyIcon sky={d.sky} size={26} animated={false} label={d.text} />
				<span class="hi">{fmtTemp(d.max)}</span>
				<span class="lo">{fmtTemp(d.min)}</span>
			</li>
		{/each}
	</ol>
{/snippet}

<div class="widget-tile">
	<div class="tile-main">
		<p class="tile-label"><CalendarDays /><span>{prettyPlace(data.place)}</span></p>
		<div class="tile-narrow">{@render days()}</div>
		<!-- Wide, the first day gets the main column and the days move aside. -->
		{#if first}
			<div class="first">
				<div class="flex items-center justify-between">
					<span class="tile-hero">{fmtTemp(first.max)}</span>
					<SkyIcon sky={first.sky} size={40} animated={false} label={first.text} />
				</div>
				<p class="text-xs font-semibold capitalize">
					{dayName(first.date)} · {fmtTemp(first.min)}
				</p>
			</div>
		{/if}
		<div class="tile-foot">
			<p>{m.w_forecast_days({ n: data.days.length })}</p>
		</div>
	</div>
	<div class="tile-side">
		<p class="tile-caption">{m.w_forecast_days({ n: data.days.length })}</p>
		{@render days()}
	</div>
</div>

<style>
	.first {
		display: none;
	}
	@container tile (min-width: 18rem) {
		.first {
			display: block;
		}
		.tile-main .tile-foot {
			display: none;
		}
	}
	/* As many days as the width has room for. */
	.days {
		--fit: 1.9rem;
		margin: 0.1rem -0.3rem 0;
	}
	.tile-side .days {
		margin-top: auto;
	}
	li {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 0.05rem;
		padding: 0.2rem 0 0.25rem;
		border-radius: 0.6rem;
		font-variant-numeric: tabular-nums;
	}
	li.today {
		background: color-mix(in oklab, var(--color-accent-2) 9%, transparent);
	}
	.name {
		font-size: 0.6rem;
		font-weight: 700;
		letter-spacing: 0.04em;
		text-transform: uppercase;
		color: var(--fg-subtle);
	}
	.today .name {
		color: var(--color-accent-2);
	}
	.hi {
		font-size: 0.78rem;
		font-weight: 650;
	}
	.lo {
		font-size: 0.68rem;
		color: var(--fg-subtle);
	}
</style>
