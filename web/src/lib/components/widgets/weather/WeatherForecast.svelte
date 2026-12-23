<script lang="ts">
	import { CalendarDays, Droplet, Satellite, ShieldCheck } from '@lucide/svelte';
	import { m } from '#lib/paraglide/messages.js';
	import SkyIcon from './SkyIcon.svelte';
	import {
		dayMonth,
		daysBetween,
		fmtTemp,
		prettyPlace,
		tempColor,
		weekday,
		type ForecastCard
	} from './weather';

	let { data }: { data: ForecastCard } = $props();

	const official = $derived(data.source === 'anm');
	const temps = $derived(
		data.days.flatMap((d) => [d.min, d.max]).filter((t): t is number => t !== null)
	);
	const lo = $derived(Math.min(...temps));
	const hi = $derived(Math.max(...temps));
	const span = $derived(Math.max(hi - lo, 1));

	const now = new Date();
	const todayIso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

	function dayName(date: string) {
		const offset = daysBetween(todayIso, date);
		if (offset === 0) return m.w_today();
		if (offset === 1) return m.w_tomorrow();
		return weekday(date);
	}
	const pct = (t: number) => ((t - lo) / span) * 100;
</script>

<article class="widget-card">
	<header class="flex items-center justify-between gap-3 px-4 pt-3.5 pb-2">
		<div class="flex min-w-0 items-center gap-2">
			<span class="widget-icon"><CalendarDays class="size-3.5" /></span>
			<div class="min-w-0">
				<h3 class="truncate text-sm font-semibold">{prettyPlace(data.place)}</h3>
				<p class="text-xs text-(--fg-subtle)">{m.w_forecast_days({ n: data.days.length })}</p>
			</div>
		</div>
		<span class="badge" class:official title={data.note}>
			{#if official}<ShieldCheck class="size-3" />{m.w_official_anm()}{:else}<Satellite
					class="size-3"
				/>{m.w_source_model()}{/if}
		</span>
	</header>

	<ol class="px-2 pb-2">
		{#each data.days as d, i (d.date)}
			<li class="row" style:animation-delay="{i * 45}ms">
				<div class="min-w-0">
					<p class="text-sm font-semibold capitalize">
						{dayName(d.date)}
						<span class="ml-1 text-xs font-normal text-(--fg-subtle)">{dayMonth(d.date)}</span>
					</p>
					{#if d.text}<p class="truncate text-xs text-(--fg-muted)" title={d.text}>{d.text}</p>{/if}
				</div>
				<SkyIcon sky={d.sky} size={34} animated={false} label={d.text} />
				<span class="pop" title={m.w_pop()}>
					{#if d.pop !== undefined && d.pop >= 10}
						<Droplet class="size-3 fill-current" />{Math.round(d.pop)}%
					{/if}
				</span>
				<span class="t lo">{fmtTemp(d.min)}</span>
				<span class="bar">
					{#if d.min !== null && d.max !== null}
						<i
							style:left="{pct(d.min)}%"
							style:width="{Math.max(pct(d.max) - pct(d.min), 4)}%"
							style:background="linear-gradient(90deg, {tempColor(d.min)}, {tempColor(d.max)})"
						></i>
					{/if}
				</span>
				<span class="t">{fmtTemp(d.max)}</span>
			</li>
		{/each}
	</ol>

	{#if official && data.emitted}
		<p class="px-4 pb-3 text-[0.7rem] text-(--fg-subtle)">
			{m.w_issued({ date: dayMonth(data.emitted) })}
		</p>
	{/if}
</article>

<style>
	.row {
		display: grid;
		grid-template-columns: minmax(0, 1fr) 34px 2.6rem 2.1rem minmax(3.5rem, 7.5rem) 2.1rem;
		align-items: center;
		gap: 0.5rem;
		padding: 0.4rem 0.6rem;
		border-radius: 0.875rem;
		animation: var(--animate-rise);
		transition: background 0.15s;
	}
	.row:hover {
		background: color-mix(in oklab, var(--surface-2) 70%, transparent);
	}
	.row + .row {
		border-top: 1px solid color-mix(in oklab, var(--border) 60%, transparent);
	}
	.pop {
		display: flex;
		align-items: center;
		gap: 0.15rem;
		font-size: 0.72rem;
		font-weight: 600;
		color: #3b82f6;
		font-variant-numeric: tabular-nums;
	}
	@media (prefers-color-scheme: dark) {
		.pop {
			color: #7cb4ff;
		}
	}
	.t {
		text-align: right;
		font-size: 0.9rem;
		font-weight: 600;
		font-variant-numeric: tabular-nums;
	}
	.t.lo {
		color: var(--fg-subtle);
		font-weight: 500;
	}
	.bar {
		position: relative;
		height: 6px;
		border-radius: 999px;
		background: color-mix(in oklab, var(--fg) 9%, transparent);
	}
	.bar i {
		position: absolute;
		top: 0;
		bottom: 0;
		border-radius: inherit;
		box-shadow: 0 0 10px -2px color-mix(in oklab, currentColor 30%, transparent);
	}
	@media (max-width: 420px) {
		.row {
			grid-template-columns: minmax(0, 1fr) 30px 2.3rem 1.9rem minmax(2.5rem, 4rem) 1.9rem;
			gap: 0.35rem;
		}
	}
</style>
