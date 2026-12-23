<script lang="ts">
	import { Sun } from '@lucide/svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { fmtNumber, hourOf, prettyPlace, UV_COLORS, uvLevel, type UvCard } from './weather';

	let { data }: { data: UvCard } = $props();

	const MAX = 12;
	const value = $derived(data.is_day ? data.uv : 0);
	const level = $derived(uvLevel(value));
	const categories = [m.w_uv_0, m.w_uv_1, m.w_uv_2, m.w_uv_3, m.w_uv_4];

	// Daylight hours only, as on the card.
	const hours = $derived(
		data.hourly.filter((h) => {
			const hour = Number(hourOf(h.t).slice(0, 2));
			return hour >= 6 && hour <= 20;
		})
	);
	const scale = $derived(Math.max(data.uv_max, 4));
	const currentHour = $derived(hourOf(data.time).slice(0, 2));
</script>

<div class="widget-tile uv" style:--uv={UV_COLORS[level]}>
	<div class="tile-main">
		<p class="tile-label"><Sun /><span>{prettyPlace(data.place)}</span></p>
		<div class="flex items-baseline gap-1.5">
			<span class="tile-hero">{fmtNumber(value, 1)}</span>
			<span class="category">{categories[level]()}</span>
		</div>
		<span class="scale" aria-hidden="true">
			<i style:left="{(Math.min(value, MAX) / MAX) * 100}%"></i>
		</span>
		<div class="tile-foot">
			<p class="clamp">
				{data.is_day
					? m.w_uv_peak({ uv: fmtNumber(data.uv_max, 1), time: data.uv_max_time ?? '' })
					: m.w_uv_night()}
			</p>
		</div>
	</div>

	{#if hours.length}
		<div class="tile-side">
			<p class="tile-caption">{m.w_today()}</p>
			<ol class="chart" aria-hidden="true">
				{#each hours as h (h.t)}
					{@const hour = hourOf(h.t).slice(0, 2)}
					<li class:now={data.is_day && hour === currentHour}>
						<i
							style:height="{Math.max((h.uv / scale) * 100, 3)}%"
							style:background={UV_COLORS[uvLevel(h.uv)]}
						></i>
						<span>{Number(hour) % 3 === 0 ? Number(hour) : ''}</span>
					</li>
				{/each}
			</ol>
		</div>
	{/if}
</div>

<style>
	.uv {
		--tile-accent: #f59e0b;
	}
	.tile-hero {
		font-weight: 500;
		color: color-mix(in oklab, var(--uv) 70%, var(--fg));
	}
	.category {
		font-size: 0.72rem;
		font-weight: 650;
		color: var(--fg-muted);
	}
	.scale {
		position: relative;
		height: 5px;
		margin: 0.35rem 0 0.1rem;
		border-radius: 999px;
		/* The WHO bands: 0–3, 3–6, 6–8, 8–11, 11+. */
		background: linear-gradient(
			90deg,
			#4ade80 0 25%,
			#facc15 25% 50%,
			#fb923c 50% 66%,
			#ef4444 66% 92%,
			#a855f7 92%
		);
	}
	.scale i {
		position: absolute;
		top: 50%;
		width: 11px;
		height: 11px;
		border-radius: 50%;
		background: white;
		border: 2.5px solid var(--uv);
		box-shadow: 0 1px 4px rgb(0 0 0 / 0.25);
		transform: translate(-50%, -50%);
	}
	.chart {
		display: flex;
		flex: 1;
		align-items: stretch;
		gap: 3px;
		min-height: 4rem;
	}
	.chart li {
		display: flex;
		flex: 1;
		flex-direction: column;
		justify-content: flex-end;
		align-items: center;
		gap: 0.2rem;
		min-width: 0;
	}
	.chart i {
		width: 100%;
		max-width: 0.9rem;
		border-radius: 3px 3px 1px 1px;
		opacity: 0.75;
	}
	.chart li.now i {
		opacity: 1;
		box-shadow:
			0 0 0 2px var(--surface),
			0 0 0 3.5px var(--fg-muted);
	}
	.chart span {
		height: 0.8rem;
		font-size: 0.6rem;
		color: var(--fg-subtle);
		font-variant-numeric: tabular-nums;
	}
</style>
