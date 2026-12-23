<script lang="ts">
	import { Clock, Satellite, ShieldHalf, Sun } from '@lucide/svelte';
	import { m } from '#lib/paraglide/messages.js';
	import SkyIcon from './SkyIcon.svelte';
	import { fmtNumber, hourOf, prettyPlace, UV_COLORS, uvLevel, type UvCard } from './weather';

	let { data }: { data: UvCard } = $props();

	const MAX = 12;
	const R = 80;
	const CX = 100;
	const CY = 100;
	/** Position on the gauge arc for a UV value (left = 0, right = 12+). */
	function at(uv: number, r = R): [number, number] {
		const a = Math.PI - (Math.min(Math.max(uv, 0), MAX) / MAX) * Math.PI;
		return [CX + r * Math.cos(a), CY - r * Math.sin(a)];
	}
	/** Gradient offset along x for a UV value, so colors change at the WHO boundaries. */
	const offset = (uv: number) => (1 - Math.cos((Math.PI * uv) / MAX)) / 2;
	const stops: [number, string][] = [
		[0, UV_COLORS[0]],
		[3, UV_COLORS[1]],
		[6, UV_COLORS[2]],
		[8.5, UV_COLORS[3]],
		[11, UV_COLORS[4]]
	];

	const value = $derived(data.is_day ? data.uv : 0);
	const level = $derived(uvLevel(value));
	const maxLevel = $derived(uvLevel(data.uv_max));
	const marker = $derived(at(value));
	const peak = $derived(at(data.uv_max, R + 14));
	const categories = [m.w_uv_0, m.w_uv_1, m.w_uv_2, m.w_uv_3, m.w_uv_4];
	const advice = [
		m.w_uv_advice_0,
		m.w_uv_advice_1,
		m.w_uv_advice_2,
		m.w_uv_advice_3,
		m.w_uv_advice_4
	];
	const burn = ['> 60 min', '30–60 min', '20–30 min', '10–20 min', '< 10 min'];

	const hours = $derived(
		data.hourly.filter((h) => {
			const hour = Number(hourOf(h.t).slice(0, 2));
			return hour >= 6 && hour <= 20;
		})
	);
	const scale = $derived(Math.max(data.uv_max, 4));
	const currentHour = $derived(hourOf(data.time).slice(0, 2));
	const uid = $props.id();
</script>

<article class="widget-card">
	<header class="flex items-center justify-between gap-3 px-4 pt-3.5">
		<div class="flex min-w-0 items-center gap-2">
			<span class="widget-icon sun"><Sun class="size-3.5" /></span>
			<div class="min-w-0">
				<h3 class="truncate text-sm font-semibold">{m.w_uv_title()} · {prettyPlace(data.place)}</h3>
				<p class="text-xs text-(--fg-subtle)">{m.w_model_at({ m: fmtNumber(data.elevation_m) })}</p>
			</div>
		</div>
		<span class="badge"><Satellite class="size-3" />Open-Meteo</span>
	</header>

	<div class="gauge">
		<svg viewBox="0 0 200 118" role="img" aria-label="UV {fmtNumber(value, 1)}">
			<defs>
				<linearGradient
					id="{uid}-arc"
					x1="20"
					y1="0"
					x2="180"
					y2="0"
					gradientUnits="userSpaceOnUse"
				>
					{#each stops as [uv, color] (uv)}
						<stop offset={offset(uv)} stop-color={color} />
					{/each}
				</linearGradient>
				<filter id="{uid}-glow" x="-50%" y="-50%" width="200%" height="200%">
					<feGaussianBlur stdDeviation="3" />
				</filter>
			</defs>
			<path d="M20,100 A80,80 0 0 1 180,100" class="track" />
			<path
				d="M20,100 A80,80 0 0 1 180,100"
				fill="none"
				stroke="url(#{uid}-arc)"
				stroke-width="12"
				stroke-linecap="round"
				opacity={data.is_day ? 1 : 0.45}
			/>
			{#if data.uv_max > 0}
				<g class="peak">
					<circle cx={peak[0]} cy={peak[1]} r="3" fill={UV_COLORS[maxLevel]} />
				</g>
			{/if}
			<circle
				cx={marker[0]}
				cy={marker[1]}
				r="10"
				fill={UV_COLORS[level]}
				filter="url(#{uid}-glow)"
				opacity="0.8"
			/>
			<circle
				cx={marker[0]}
				cy={marker[1]}
				r="7.5"
				fill="white"
				stroke={UV_COLORS[level]}
				stroke-width="4"
			/>
			<text x="20" y="116" text-anchor="middle" class="end">0</text>
			<text x="180" y="116" text-anchor="middle" class="end">11+</text>
		</svg>
		<div class="center">
			{#if data.is_day}
				<span class="value">{fmtNumber(value, 1)}</span>
				<span class="category" style:color={UV_COLORS[level]}>{categories[level]()}</span>
			{:else}
				<SkyIcon sky="clear" day={false} size={46} />
				<span class="category text-(--fg-muted)">{m.w_uv_night()}</span>
			{/if}
		</div>
	</div>

	{#if data.uv_max > 0}
		<p class="-mt-1 text-center text-xs text-(--fg-muted)">
			{m.w_uv_peak({ uv: fmtNumber(data.uv_max, 1), time: data.uv_max_time ?? '' })}
		</p>
	{/if}

	{#if hours.some((h) => h.uv > 0)}
		<div class="bars" aria-hidden="true">
			{#each hours as h (h.t)}
				{@const hour = hourOf(h.t).slice(0, 2)}
				<span class:current={data.is_day && hour === currentHour}>
					<i
						style:height="{Math.max(2, (h.uv / scale) * 44)}px"
						style:background={h.uv > 0 ? UV_COLORS[uvLevel(h.uv)] : 'var(--border-strong)'}
					></i>
					<b>{Number(hour) % 3 === 0 ? hour : ''}</b>
				</span>
			{/each}
		</div>
	{/if}

	<div class="advice">
		{#if data.is_day || data.uv_max >= 3}
			{@const lv = data.is_day ? level : maxLevel}
			<p class="flex gap-2">
				<ShieldHalf class="mt-0.5 size-3.5 shrink-0" style="color: {UV_COLORS[lv]}" />{advice[lv]()}
			</p>
			{#if data.is_day}
				<p class="flex gap-2 text-(--fg-subtle)">
					<Clock class="mt-0.5 size-3.5 shrink-0" />{m.w_uv_burn({ time: burn[level] })}
				</p>
			{/if}
		{/if}
	</div>
</article>

<style>
	.sun {
		color: #f59e0b !important;
		background: color-mix(in oklab, #f59e0b 15%, transparent) !important;
	}
	.gauge {
		position: relative;
		width: min(100%, 17rem);
		margin: 0.5rem auto 0;
	}
	.gauge svg {
		display: block;
		width: 100%;
		overflow: visible;
	}
	.track {
		fill: none;
		stroke: color-mix(in oklab, var(--fg) 8%, transparent);
		stroke-width: 18;
		stroke-linecap: round;
	}
	.end {
		font-size: 9px;
		font-weight: 600;
		fill: var(--fg-subtle);
	}
	.center {
		position: absolute;
		left: 0;
		right: 0;
		bottom: 0.4rem;
		display: flex;
		flex-direction: column;
		align-items: center;
	}
	.value {
		font-size: 2.6rem;
		font-weight: 250;
		line-height: 1;
		letter-spacing: -0.03em;
		font-variant-numeric: tabular-nums;
	}
	.category {
		margin-top: 0.2rem;
		font-size: 0.8rem;
		font-weight: 700;
		filter: saturate(1.2) brightness(0.9);
	}
	@media (prefers-color-scheme: dark) {
		.category {
			filter: none;
		}
	}
	.bars {
		display: flex;
		align-items: flex-end;
		justify-content: center;
		gap: 3px;
		margin: 0.75rem 1rem 0;
		height: 62px;
	}
	.bars span {
		display: flex;
		flex: 1 1 0;
		max-width: 18px;
		flex-direction: column;
		align-items: center;
		justify-content: flex-end;
		gap: 3px;
		height: 100%;
	}
	.bars i {
		width: 100%;
		border-radius: 4px 4px 2px 2px;
		opacity: 0.85;
	}
	.bars .current i {
		opacity: 1;
		box-shadow:
			0 0 0 2px var(--surface),
			0 0 0 3.5px var(--fg);
	}
	.bars b {
		height: 0.8rem;
		font-size: 0.6rem;
		font-weight: 600;
		color: var(--fg-subtle);
		font-variant-numeric: tabular-nums;
	}
	.advice {
		display: flex;
		flex-direction: column;
		gap: 0.35rem;
		margin: 0.6rem 0.75rem 0.75rem;
		padding: 0.6rem 0.75rem;
		border-radius: 0.875rem;
		font-size: 0.8rem;
		line-height: 1.45;
		color: var(--fg-muted);
		background: var(--surface-2);
	}
	.advice:empty {
		display: none;
	}
</style>
