<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import SkyIcon from './SkyIcon.svelte';
	import { fmtTemp, hourOf, smoothPath, tempColor, type HourPoint } from './weather';

	/** The next hours on a glass strip: icon, temperature curve, chance of precipitation. */
	let { hours }: { hours: HourPoint[] } = $props();

	const COL = 50;
	const TOP = 22; // room for the labels above the curve
	const BAND = 44;
	const HEIGHT = TOP + BAND + 6;

	const points = $derived(hours.filter((h) => h.temp !== null));
	const temps = $derived(points.map((h) => h.temp as number));
	const lo = $derived(Math.min(...temps));
	const hi = $derived(Math.max(...temps));
	const width = $derived(hours.length * COL);

	const y = (t: number) => TOP + (hi === lo ? BAND / 2 : (1 - (t - lo) / (hi - lo)) * BAND);
	const coords = $derived(
		hours.flatMap((h, i) =>
			h.temp === null ? [] : [[i * COL + COL / 2, y(h.temp)] as [number, number]]
		)
	);
	const line = $derived(smoothPath(coords));
	const area = $derived(
		coords.length ? `${line} L${coords.at(-1)![0]},${HEIGHT} L${coords[0][0]},${HEIGHT} Z` : ''
	);
	const uid = $props.id();
</script>

<div class="strip" role="group" aria-label={m.w_next_hours()}>
	<div class="track" style:width="{width}px">
		<div class="row labels">
			{#each hours as h, i (h.t)}
				<span class:now={i === 0}>{i === 0 ? m.w_now() : hourOf(h.t).slice(0, 2)}</span>
			{/each}
		</div>
		<div class="row icons">
			{#each hours as h (h.t)}
				<span><SkyIcon sky={h.sky} day={h.day} size={26} animated={false} /></span>
			{/each}
		</div>
		<svg class="curve" {width} height={HEIGHT} viewBox="0 0 {width} {HEIGHT}" aria-hidden="true">
			<defs>
				<linearGradient
					id="{uid}-stroke"
					x1="0"
					y1={TOP}
					x2="0"
					y2={TOP + BAND}
					gradientUnits="userSpaceOnUse"
				>
					<stop offset="0%" stop-color={tempColor(hi)} />
					<stop offset="100%" stop-color={tempColor(lo)} />
				</linearGradient>
				<linearGradient id="{uid}-fill" x1="0" y1="0" x2="0" y2="1">
					<stop offset="0%" stop-color="white" stop-opacity="0.28" />
					<stop offset="100%" stop-color="white" stop-opacity="0" />
				</linearGradient>
			</defs>
			<path d={area} fill="url(#{uid}-fill)" />
			<path
				d={line}
				fill="none"
				stroke="url(#{uid}-stroke)"
				stroke-width="2.5"
				stroke-linecap="round"
			/>
			{#each coords as [cx, cy], i (cx)}
				<circle {cx} {cy} r={i === 0 ? 3.5 : 2} fill="white" opacity={i === 0 ? 1 : 0.75} />
				<text x={cx} y={cy - 8} text-anchor="middle">{fmtTemp(temps[i])}</text>
			{/each}
		</svg>
		<div class="row pops">
			{#each hours as h (h.t)}
				{@const pop = h.pop ?? 0}
				<span title={m.w_pop()}>
					<i style:height="{Math.max(2, pop * 0.14)}px" style:opacity={pop >= 10 ? 1 : 0.25}></i>
					<b style:visibility={pop >= 10 ? 'visible' : 'hidden'}>{Math.round(pop)}%</b>
				</span>
			{/each}
		</div>
	</div>
</div>

<style>
	.strip {
		overflow-x: auto;
		scrollbar-width: none;
		overscroll-behavior-x: contain;
		mask-image: linear-gradient(
			90deg,
			transparent,
			black 12px,
			black calc(100% - 24px),
			transparent
		);
		padding: 0 0.25rem;
	}
	.strip::-webkit-scrollbar {
		display: none;
	}
	.track {
		display: flex;
		flex-direction: column;
	}
	.row {
		display: flex;
	}
	.row > span {
		flex: 0 0 50px;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: flex-end;
	}
	.labels span {
		font-size: 0.72rem;
		font-weight: 500;
		color: rgb(255 255 255 / 0.7);
		font-variant-numeric: tabular-nums;
	}
	.labels .now {
		color: white;
		font-weight: 650;
	}
	.icons span {
		padding: 0.3rem 0 0;
	}
	.curve {
		display: block;
		margin-top: -2px;
	}
	.curve text {
		font-size: 12px;
		font-weight: 600;
		fill: white;
		font-variant-numeric: tabular-nums;
	}
	.pops span {
		height: 26px;
		gap: 2px;
	}
	.pops i {
		width: 14px;
		border-radius: 3px 3px 1px 1px;
		background: linear-gradient(to top, #60a5fa, #93c5fd);
	}
	.pops b {
		font-size: 0.64rem;
		font-weight: 650;
		color: #e0edff;
		line-height: 1;
	}
</style>
