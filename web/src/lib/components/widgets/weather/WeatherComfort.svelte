<script lang="ts">
	import { Droplets, Moon, Satellite, Sun, Thermometer, Wind } from '@lucide/svelte';
	import { m } from '#lib/paraglide/messages.js';
	import SkyIcon from './SkyIcon.svelte';
	import {
		fmtNumber,
		fmtTemp,
		prettyPlace,
		tempColor,
		tempGradient,
		type ComfortCard
	} from './weather';

	let { data }: { data: ComfortCard } = $props();

	const sunny = $derived(data.is_day && data.sun_boost >= 0.5);
	const readings = $derived([
		{ key: 'air', label: m.w_air(), value: data.temp },
		{ key: 'shade', label: m.w_shade(), value: data.feels },
		...(sunny ? [{ key: 'sun', label: m.w_in_sun(), value: data.sun_feel }] : [])
	]);
	const lo = $derived(Math.floor(Math.min(...readings.map((r) => r.value)) - 4));
	const hi = $derived(Math.ceil(Math.max(lo + 14, Math.max(...readings.map((r) => r.value)) + 4)));
	const pct = (t: number) => ((t - lo) / (hi - lo)) * 100;
</script>

<article class="widget-card">
	<header class="flex items-center justify-between gap-3 px-4 pt-3.5">
		<div class="flex min-w-0 items-center gap-2">
			<span class="widget-icon"><Thermometer class="size-3.5" /></span>
			<div class="min-w-0">
				<h3 class="truncate text-sm font-semibold">
					{m.w_comfort_title()} · {prettyPlace(data.place)}
				</h3>
				<p class="text-xs text-(--fg-subtle)">{m.w_model_at({ m: fmtNumber(data.elevation_m) })}</p>
			</div>
		</div>
		<span class="flex shrink-0 items-center gap-1.5 text-xs font-medium text-(--fg-muted)">
			<SkyIcon sky={data.sky} day={data.is_day} size={28} />
			<span class="hidden sm:inline">{data.condition}</span>
		</span>
	</header>

	<div class="readings" style:grid-template-columns="repeat({readings.length}, minmax(0, 1fr))">
		{#each readings as r (r.key)}
			<div class="reading">
				<span class="label">
					<i style:background={tempColor(r.value)} class:sun={r.key === 'sun'}></i>{r.label}
				</span>
				<span class="value">{r.key === 'sun' ? '~' : ''}{fmtTemp(r.value, 1)}</span>
			</div>
		{/each}
	</div>

	<div class="scale">
		<div class="bar" style:background={tempGradient(lo, hi)}></div>
		{#each readings as r (r.key)}
			<span
				class="mark"
				data-key={r.key}
				style:left="{pct(r.value)}%"
				title="{r.label} {fmtTemp(r.value, 1)}"
			>
				{#if r.key === 'sun'}<Sun class="size-3" />{:else if r.key === 'shade'}<span class="dot"
					></span>{:else}<span class="dot solid"></span>{/if}
			</span>
		{/each}
		<div class="ends"><span>{fmtTemp(lo)}</span><span>{fmtTemp(hi)}</span></div>
	</div>

	<div class="chips">
		<span><Droplets class="size-3.5" />{fmtNumber(data.humidity)}%</span>
		<span><Wind class="size-3.5" />{fmtNumber(data.wind_kmh, 1)} km/h</span>
		{#if data.is_day}
			<span title={m.w_radiation()}
				><Sun class="size-3.5" />{fmtNumber(data.radiation_direct)} / {fmtNumber(
					data.radiation_global
				)} W/m²</span
			>
		{:else}
			<span><Moon class="size-3.5" />{m.w_night_no_sun()}</span>
		{/if}
		<span class="ml-auto"><Satellite class="size-3.5" />Open-Meteo</span>
	</div>
	{#if sunny}
		<p class="px-4 pb-3 text-[0.7rem] text-(--fg-subtle)">{m.w_sun_estimate()}</p>
	{/if}
</article>

<style>
	.readings {
		display: grid;
		gap: 0.5rem;
		margin: 0.85rem 1rem 0;
	}
	.reading {
		display: flex;
		flex-direction: column;
		gap: 0.1rem;
	}
	.label {
		display: flex;
		align-items: center;
		gap: 0.35rem;
		font-size: 0.66rem;
		font-weight: 650;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: var(--fg-subtle);
	}
	.label i {
		width: 0.5rem;
		height: 0.5rem;
		border-radius: 50%;
	}
	.value {
		font-size: 1.9rem;
		font-weight: 250;
		line-height: 1.1;
		letter-spacing: -0.03em;
		font-variant-numeric: tabular-nums;
	}
	.scale {
		position: relative;
		margin: 0.9rem 1.1rem 0;
		padding-top: 0.2rem;
	}
	.bar {
		height: 8px;
		border-radius: 999px;
		opacity: 0.9;
	}
	.mark {
		position: absolute;
		top: 0.45rem;
		display: grid;
		place-items: center;
		width: 1rem;
		height: 1rem;
		border-radius: 50%;
		transform: translate(-50%, -50%);
		background: var(--c);
		border: 3px solid var(--surface);
		box-shadow: 0 1px 5px rgb(0 0 0 / 0.3);
		color: white;
	}
	.mark[data-key='sun'] {
		width: 1.4rem;
		height: 1.4rem;
		border-width: 2px;
	}
	.label i.sun {
		box-shadow: 0 0 0 2px color-mix(in oklab, #f59e0b 35%, transparent);
	}
	.ends {
		display: flex;
		justify-content: space-between;
		margin-top: 0.3rem;
		font-size: 0.64rem;
		font-weight: 600;
		color: var(--fg-subtle);
		font-variant-numeric: tabular-nums;
	}
	.chips {
		display: flex;
		flex-wrap: wrap;
		gap: 0.4rem;
		margin: 0.75rem 0.75rem 0.8rem;
	}
	.chips span {
		display: inline-flex;
		align-items: center;
		gap: 0.3rem;
		height: 1.75rem;
		padding: 0 0.6rem;
		border-radius: 999px;
		font-size: 0.74rem;
		font-weight: 550;
		color: var(--fg-muted);
		background: var(--surface-2);
		font-variant-numeric: tabular-nums;
	}
</style>
