<script lang="ts">
	import { Droplets, RadioTower, Wind } from '@lucide/svelte';
	import { m } from '#lib/paraglide/messages.js';
	import SkyIcon from './SkyIcon.svelte';
	import { fmtNumber, fmtTemp, hourOf, prettyPlace, sceneGradient, type NowCard } from './weather';

	let { data }: { data: NowCard } = $props();

	const today = $derived(
		data.today && data.today.min !== null && data.today.max !== null ? data.today : undefined
	);
	const hours = $derived((data.hourly ?? []).slice(0, 24));
</script>

<div class="widget-tile ink-light now" style:background={sceneGradient(data.sky, data.is_day)}>
	<div class="tile-main">
		<p class="tile-label">
			{#if data.source === 'anm'}<RadioTower />{/if}<span>{prettyPlace(data.place)}</span>
		</p>
		<div class="flex items-center justify-between">
			<span class="tile-hero">{fmtTemp(data.temp)}</span>
			<span class="-my-1 -mr-1.5">
				<SkyIcon sky={data.sky} day={data.is_day} size={48} label={data.condition} />
			</span>
		</div>
		<div class="tile-foot">
			{#if data.condition}<p class="font-medium text-white">{data.condition}</p>{/if}
			{#if today}<p>{m.w_min_max({ min: fmtTemp(today.min), max: fmtTemp(today.max) })}</p>{/if}
		</div>
	</div>

	<div class="tile-side">
		{#if hours.length}
			<p class="tile-caption">{m.w_hours_ahead()}</p>
			<ol class="tile-fit hours">
				{#each hours as h (h.t)}
					<li>
						<span class="hour">{hourOf(h.t).slice(0, 2)}</span>
						<SkyIcon sky={h.sky} day={h.day} size={24} animated={false} />
						<span class="t">{fmtTemp(h.temp)}</span>
					</li>
				{/each}
			</ol>
		{/if}
		<p class="stats">
			{#if data.feels !== undefined}<span>{m.w_feels_like({ temp: fmtTemp(data.feels) })}</span
				>{/if}
			{#if data.wind_kmh !== undefined}<span
					><Wind class="size-3" />{fmtNumber(data.wind_kmh)} km/h</span
				>{/if}
			{#if data.humidity !== undefined}<span
					><Droplets class="size-3" />{fmtNumber(data.humidity)}%</span
				>{/if}
		</p>
	</div>
</div>

<style>
	.now {
		--tile-accent: currentColor;
		color: white;
		border-color: rgb(255 255 255 / 0.12);
		box-shadow:
			0 12px 28px -18px rgb(15 23 42 / 0.6),
			inset 0 1px 0 rgb(255 255 255 / 0.18);
		text-shadow: 0 1px 2px rgb(0 0 0 / 0.12);
	}
	.now .tile-label {
		color: rgb(255 255 255 / 0.9);
	}
	.now .tile-hero {
		font-weight: 250;
	}
	.now .tile-foot,
	.now .tile-caption {
		color: rgb(255 255 255 / 0.72);
	}
	.now .tile-side {
		border-color: rgb(255 255 255 / 0.18);
	}
	.hours {
		--fit: 2.25rem;
	}
	.hours li {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 0.1rem;
		font-variant-numeric: tabular-nums;
	}
	.hour {
		font-size: 0.64rem;
		color: rgb(255 255 255 / 0.7);
	}
	.t {
		font-size: 0.78rem;
		font-weight: 600;
	}
	.stats {
		display: flex;
		flex-wrap: wrap;
		gap: 0.2rem 0.75rem;
		margin-top: auto;
		font-size: 0.7rem;
		color: rgb(255 255 255 / 0.8);
	}
	.stats span {
		display: inline-flex;
		align-items: center;
		gap: 0.25rem;
		white-space: nowrap;
	}
</style>
