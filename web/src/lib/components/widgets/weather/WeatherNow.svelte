<script lang="ts">
	import {
		ArrowDown,
		ArrowRight,
		ArrowUp,
		Droplets,
		Gauge,
		Info,
		Navigation2,
		RadioTower,
		Satellite,
		Sun,
		Sunrise,
		Sunset
	} from '@lucide/svelte';
	import { m } from '#lib/paraglide/messages.js';
	import HourlyStrip from './HourlyStrip.svelte';
	import Scene from './Scene.svelte';
	import SkyIcon from './SkyIcon.svelte';
	import { compass } from './compass';
	import { fmtNumber, fmtTemp, hourOf, prettyPlace, sceneGradient, type NowCard } from './weather';

	let { data }: { data: NowCard } = $props();

	const station = $derived(data.source === 'anm');
	const trendIcon = { up: ArrowUp, down: ArrowDown, steady: ArrowRight };
	const TrendIcon = $derived(data.pressure_trend ? trendIcon[data.pressure_trend] : undefined);
	const meta = $derived(
		[
			station ? m.w_source_station() : m.w_source_model(),
			data.elevation_m !== undefined ? `${fmtNumber(data.elevation_m)} m` : '',
			hourOf(data.observed)
		].filter(Boolean)
	);
</script>

<article class="now" style:background={sceneGradient(data.sky, data.is_day)}>
	<Scene sky={data.sky} day={data.is_day} />

	<div class="content">
		<header class="flex items-start justify-between gap-3">
			<div class="min-w-0">
				<h3 class="truncate text-[1.05rem] font-semibold tracking-tight">
					{prettyPlace(data.place)}
				</h3>
				<p class="mt-0.5 flex items-center gap-1.5 text-xs text-white/70">
					{#if station}<RadioTower class="size-3" />{:else}<Satellite class="size-3" />{/if}
					{meta.join(' · ')}
				</p>
			</div>
			{#if data.note}
				<span class="note" title={data.note}><Info class="size-3.5" /></span>
			{/if}
		</header>

		<div class="hero">
			<div class="min-w-0">
				<div class="temp">{fmtTemp(data.temp)}</div>
				{#if data.condition}
					<p class="text-[0.95rem] font-medium">{data.condition}</p>
				{/if}
				<p class="mt-0.5 text-sm text-white/75">
					{#if data.feels !== undefined}{m.w_feels_like({ temp: fmtTemp(data.feels) })}{/if}
					{#if data.today && data.today.min !== null && data.today.max !== null}
						<span class="mx-1 opacity-50">·</span>
						{m.w_min_max({ min: fmtTemp(data.today.min), max: fmtTemp(data.today.max) })}
					{/if}
				</p>
			</div>
			<div class="icon">
				<SkyIcon sky={data.sky} day={data.is_day} size={112} label={data.condition} />
			</div>
		</div>

		<div class="stats">
			{#if data.wind_kmh !== undefined}
				<div class="stat">
					<span class="label">{m.w_wind()}</span>
					<span class="value">
						{#if data.wind_from_deg !== undefined}
							<!-- The arrow points where the wind blows to. -->
							<Navigation2
								class="size-3.5 shrink-0 fill-current"
								style="transform: rotate({data.wind_from_deg + 180}deg)"
							/>
						{/if}
						{fmtNumber(data.wind_kmh)} <small>km/h</small>
						{#if data.wind_from_deg !== undefined}<small>{compass(data.wind_from_deg)}</small>{/if}
					</span>
					{#if data.gust_kmh}
						<span class="hint">{m.w_gusts({ speed: `${fmtNumber(data.gust_kmh)} km/h` })}</span>
					{/if}
				</div>
			{/if}
			{#if data.humidity !== undefined}
				<div class="stat">
					<span class="label">{m.w_humidity()}</span>
					<span class="value"
						><Droplets class="size-3.5 shrink-0" />{fmtNumber(data.humidity)}<small>%</small></span
					>
					<span class="meter"><i style:width="{data.humidity}%"></i></span>
				</div>
			{/if}
			{#if data.pressure_hpa !== undefined}
				<div class="stat">
					<span class="label">{m.w_pressure()}</span>
					<span class="value">
						<Gauge class="size-3.5 shrink-0" />{fmtNumber(data.pressure_hpa)} <small>hPa</small>
						{#if TrendIcon}<TrendIcon class="size-3.5 shrink-0 opacity-80" />{/if}
					</span>
				</div>
			{/if}
			{#if data.today?.sunrise && data.today?.sunset}
				<div class="stat">
					<span class="label">{m.w_sun()}</span>
					<span class="value">
						<Sunrise class="size-3.5 shrink-0" />{data.today.sunrise}
					</span>
					<span class="hint flex items-center gap-1"
						><Sunset class="size-3" />{data.today.sunset}</span
					>
				</div>
			{:else if data.today?.uv_max !== undefined}
				<div class="stat">
					<span class="label">UV</span>
					<span class="value"
						><Sun class="size-3.5 shrink-0" />{fmtNumber(data.today.uv_max, 1)}</span
					>
				</div>
			{/if}
		</div>

		{#if data.hourly?.length}
			<div class="hourly">
				<HourlyStrip hours={data.hourly} />
			</div>
		{/if}

		{#if data.snow}
			<p class="mt-2 text-xs text-white/75">❄ {data.snow}</p>
		{/if}
	</div>
</article>

<style>
	.now {
		position: relative;
		isolation: isolate;
		overflow: hidden;
		border-radius: 1.5rem;
		color: white;
		box-shadow:
			0 18px 40px -18px rgb(15 23 42 / 0.55),
			inset 0 1px 0 rgb(255 255 255 / 0.18);
		text-shadow: 0 1px 2px rgb(0 0 0 / 0.12);
	}
	.content {
		position: relative;
		padding: 1rem 1.1rem 0.9rem;
	}
	.hero {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem;
		margin-top: 0.25rem;
	}
	.temp {
		font-size: clamp(3.75rem, 14vw, 5rem);
		font-weight: 200;
		line-height: 1;
		letter-spacing: -0.04em;
		margin-left: -0.2rem;
	}
	.icon {
		margin: -0.75rem -0.25rem -0.5rem 0;
		filter: drop-shadow(0 8px 16px rgb(0 0 0 / 0.18));
	}
	.note {
		display: grid;
		place-items: center;
		width: 1.6rem;
		height: 1.6rem;
		border-radius: 999px;
		background: rgb(255 255 255 / 0.14);
		cursor: help;
	}
	.stats {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(7.5rem, 1fr));
		gap: 0.5rem;
		margin-top: 0.9rem;
	}
	.stat,
	.hourly {
		background: rgb(255 255 255 / 0.12);
		border: 1px solid rgb(255 255 255 / 0.14);
		backdrop-filter: blur(12px) saturate(1.3);
		-webkit-backdrop-filter: blur(12px) saturate(1.3);
		border-radius: 1rem;
	}
	.stat {
		display: flex;
		flex-direction: column;
		gap: 0.15rem;
		padding: 0.5rem 0.7rem 0.55rem;
		min-width: 0;
	}
	.label {
		font-size: 0.64rem;
		font-weight: 600;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: rgb(255 255 255 / 0.62);
	}
	.value {
		display: flex;
		align-items: center;
		gap: 0.3rem;
		font-size: 0.98rem;
		font-weight: 600;
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
	}
	.value small {
		font-size: 0.72rem;
		font-weight: 500;
		opacity: 0.75;
	}
	.hint {
		font-size: 0.7rem;
		color: rgb(255 255 255 / 0.7);
	}
	.meter {
		height: 3px;
		margin-top: 0.2rem;
		border-radius: 999px;
		background: rgb(255 255 255 / 0.18);
		overflow: hidden;
	}
	.meter i {
		display: block;
		height: 100%;
		border-radius: inherit;
		background: linear-gradient(90deg, #93c5fd, #60a5fa);
	}
	.hourly {
		margin-top: 0.6rem;
		padding: 0.55rem 0 0.35rem;
	}
</style>
