<script lang="ts">
	import { Droplets, Sun, Thermometer, Wind } from '@lucide/svelte';
	import { m } from '#lib/paraglide/messages.js';
	import SkyIcon from './SkyIcon.svelte';
	import { fmtNumber, fmtTemp, prettyPlace, tempColor, type ComfortCard } from './weather';

	let { data }: { data: ComfortCard } = $props();

	// The card's own rule: "in sun" only when the sun adds something.
	const sunny = $derived(data.is_day && data.sun_boost >= 0.5);
	const felt = $derived(sunny ? data.sun_feel : data.feels);
	const readings = $derived([
		{ key: 'air', label: m.w_air(), value: data.temp },
		{ key: 'shade', label: m.w_shade(), value: data.feels },
		...(sunny ? [{ key: 'sun', label: m.w_in_sun(), value: data.sun_feel }] : [])
	]);
</script>

<div class="widget-tile">
	<div class="tile-main">
		<p class="tile-label"><Thermometer /><span>{prettyPlace(data.place)}</span></p>
		<div class="flex items-center justify-between">
			<div class="min-w-0">
				<span class="tile-hero">{sunny ? '~' : ''}{fmtTemp(felt)}</span>
				<p class="felt">
					<i style:background={tempColor(felt)}></i>
					{#if sunny}<Sun class="size-3" />{m.w_in_sun()}{:else}{m.w_shade()}{/if}
				</p>
			</div>
			<span class="-my-1 -mr-1">
				<SkyIcon
					sky={data.sky}
					day={data.is_day}
					size={38}
					animated={false}
					label={data.condition}
				/>
			</span>
		</div>
		<div class="tile-foot">
			<p class="flex items-center gap-1">
				{m.w_air()}
				{fmtTemp(data.temp, 1)}
				<span class="opacity-50">·</span>
				<Droplets class="size-3 shrink-0" />{fmtNumber(data.humidity)}%
			</p>
		</div>
	</div>

	<div class="tile-side">
		<p class="tile-caption">{data.condition ?? m.w_comfort_title()}</p>
		<div class="readings">
			{#each readings as r (r.key)}
				<div>
					<span class="label"><i style:background={tempColor(r.value)}></i>{r.label}</span>
					<span class="value">{r.key === 'sun' ? '~' : ''}{fmtTemp(r.value, 1)}</span>
				</div>
			{/each}
		</div>
		<p class="chips">
			<span><Wind class="size-3" />{fmtNumber(data.wind_kmh, 1)} km/h</span>
			<span><Droplets class="size-3" />{fmtNumber(data.humidity)}%</span>
		</p>
	</div>
</div>

<style>
	.felt {
		display: flex;
		align-items: center;
		gap: 0.3rem;
		margin-top: 0.3rem;
		font-size: 0.72rem;
		font-weight: 600;
		color: var(--fg-muted);
	}
	.felt i,
	.label i {
		width: 0.5rem;
		height: 0.5rem;
		border-radius: 50%;
	}
	.readings {
		display: grid;
		grid-auto-columns: minmax(0, 1fr);
		grid-auto-flow: column;
		gap: 0.5rem;
		margin-top: 0.2rem;
	}
	.readings div {
		display: flex;
		flex-direction: column;
		gap: 0.15rem;
		min-width: 0;
	}
	.label {
		display: flex;
		align-items: center;
		gap: 0.3rem;
		font-size: 0.66rem;
		font-weight: 600;
		color: var(--fg-muted);
		white-space: nowrap;
	}
	.value {
		font-size: 1.1rem;
		font-weight: 600;
		font-variant-numeric: tabular-nums;
	}
	.chips {
		display: flex;
		flex-wrap: wrap;
		gap: 0.2rem 0.75rem;
		margin-top: auto;
		font-size: 0.7rem;
		color: var(--fg-subtle);
	}
	.chips span {
		display: inline-flex;
		align-items: center;
		gap: 0.25rem;
	}
</style>
