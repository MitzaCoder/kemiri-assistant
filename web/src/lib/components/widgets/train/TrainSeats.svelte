<script lang="ts">
	import { ArrowRight, Armchair, Info } from '@lucide/svelte';
	import { m } from '#lib/paraglide/messages.js';
	import RankBadge from './RankBadge.svelte';
	import {
		fmtDate,
		hm,
		SEAT_FACES_FRONT,
		SEAT_FIRST_CLASS,
		SEAT_FREE,
		SEAT_TABLE,
		type SeatsCard
	} from './train';

	let { data }: { data: SeatsCard } = $props();

	const candidates = $derived(data.candidates ?? []);
	let picked = $state(0);
	let carOverride = $state<string>();
	const candidate = $derived(candidates[picked]);
	const bestCar = $derived(
		[...data.cars].sort((a, b) => b.free - a.free)[0]?.car ?? data.cars[0]?.car
	);
	const carNo = $derived(carOverride ?? candidate?.car ?? bestCar);
	const car = $derived(data.cars.find((c) => c.car === carNo) ?? data.cars[0]);
	const chosen = $derived(new Set(candidate?.seats ?? []));

	// Geometry: rows run left (front of the car) to right; columns 1-2 above
	// the aisle, 3-4 below it.
	const W = 24;
	const H = 21;
	const STEP = 30;
	const CABIN_GAP = 10;
	const PAD_X = 34;
	const TOP = 16;
	const LANE_Y: Record<number, number> = { 1: 0, 2: 24, 3: 62, 4: 86 };

	const layout = $derived.by(() => {
		if (!car)
			return {
				seats: [],
				width: 0,
				dividers: [] as number[],
				tables: [] as { x: number; y: number }[]
			};
		const rows = [...new Set(car.seats.map((s) => s[1]))].sort((a, b) => a - b);
		const x: Record<number, number> = {};
		const dividers: number[] = [];
		let cursor = PAD_X;
		let lastCabin: string | undefined;
		for (const r of rows) {
			const cabin = car.seats.find((s) => s[1] === r)?.[4];
			if (lastCabin !== undefined && cabin !== lastCabin) {
				dividers.push(cursor - (STEP - W) / 2 + CABIN_GAP / 2);
				cursor += CABIN_GAP;
			}
			lastCabin = cabin;
			x[r] = cursor;
			cursor += STEP;
		}
		const seats = car.seats.map(([num, row, col, flags]) => ({
			num,
			ref: `${car.car}/${num}`,
			x: x[row],
			y: TOP + (LANE_Y[col] ?? 0),
			free: (flags & SEAT_FREE) !== 0,
			table: (flags & SEAT_TABLE) !== 0,
			front: (flags & SEAT_FACES_FRONT) !== 0,
			first: (flags & SEAT_FIRST_CLASS) !== 0
		}));
		// A table sits in front of a table seat: toward the car front (left) if it faces front.
		const tables = seats
			.filter((s) => s.table)
			.map((s) => ({
				x: s.front ? s.x - (STEP - W) / 2 - 2 : s.x + W + (STEP - W) / 2 - 2,
				y: s.y
			}));
		return { seats, width: cursor + PAD_X / 2, dividers, tables };
	});
	const HEIGHT = TOP * 2 + LANE_Y[4] + H;
	const wrongClass = (first: boolean) => data.class !== undefined && (data.class === 1) !== first;
	const arrangementLabel = (a: string) => a.replaceAll('-', ' ');
</script>

<article class="widget-card">
	<header class="flex items-center justify-between gap-3 px-4 pt-3.5 pb-2">
		<div class="flex min-w-0 items-center gap-2.5">
			<RankBadge rank={data.rank} number={data.train} />
			<div class="min-w-0">
				<h3 class="flex min-w-0 items-center gap-1.5 text-sm font-semibold">
					<span class="truncate">{data.from}</span>
					<ArrowRight class="size-3.5 shrink-0 text-(--fg-subtle)" />
					<span class="truncate">{data.to}</span>
				</h3>
				<p class="text-xs text-(--fg-subtle)">
					{fmtDate(data.departs)} · {hm(data.departs)}{data.class
						? ` · ${m.t_class_n({ n: data.class })}`
						: ''}
				</p>
			</div>
		</div>
		<span class="badge"><Armchair class="size-3" />{m.t_seat_map()}</span>
	</header>

	<div class="cars" role="tablist" aria-label={m.t_cars()}>
		{#each data.cars as c (c.car)}
			<button
				type="button"
				role="tab"
				aria-selected={c.car === car?.car}
				class:active={c.car === car?.car}
				class:has-pick={candidate?.car === c.car}
				onclick={() => (carOverride = c.car)}
			>
				<span class="flex items-baseline gap-1">
					<b>{c.car}</b>
					{#if c.classes.includes(1)}<small class="first">1</small>{/if}
				</span>
				<span class="fill"><i style:width="{(c.free / Math.max(c.total, 1)) * 100}%"></i></span>
				<small>{c.free}/{c.total}</small>
			</button>
		{/each}
	</div>

	{#if car}
		<div class="scroller">
			<svg
				width={layout.width}
				height={HEIGHT}
				viewBox="0 0 {layout.width} {HEIGHT}"
				role="img"
				aria-label={m.t_car_n({ n: car.car })}
			>
				<!-- Car body with a nose at the front end, windows along both sides. -->
				<rect class="body" x="6" y="3" width={layout.width - 10} height={HEIGHT - 6} rx="18" />
				{#each layout.seats.filter((s) => s.y === TOP) as s (s.ref + 'w')}
					<rect class="window" x={s.x + 3} y="4.5" width={W - 6} height="3" rx="1.5" />
				{/each}
				{#each layout.seats.filter((s) => s.y === TOP + LANE_Y[4]) as s (s.ref + 'w')}
					<rect class="window" x={s.x + 3} y={HEIGHT - 7.5} width={W - 6} height="3" rx="1.5" />
				{/each}
				<text class="front" x="14" y={HEIGHT / 2 + 3}>◀</text>
				{#each layout.dividers as x (x)}
					<line class="divider" x1={x} x2={x} y1="10" y2={HEIGHT - 10} />
				{/each}
				{#each layout.tables as t, i (i)}
					<rect class="table" x={t.x} y={t.y + 3} width="4" height={H - 6} rx="1.5" />
				{/each}
				{#each layout.seats as s (s.ref)}
					{@const pick = chosen.has(s.ref)}
					<g
						class="seat"
						class:free={s.free}
						class:pick
						class:dim={wrongClass(s.first)}
						transform="translate({s.x} {s.y})"
					>
						<title>{s.ref}{s.free ? '' : ` · ${m.t_taken()}`}</title>
						<rect class="cushion" width={W} height={H} rx="5" />
						<!-- The backrest is behind the passenger: right if they face the car front. -->
						<rect class="back" x={s.front ? W - 5 : 0} width="5" height={H} rx="2.5" />
						<text x={s.front ? (W - 5) / 2 : 5 + (W - 5) / 2} y={H / 2 + 3.2}>{s.num}</text>
					</g>
				{/each}
			</svg>
		</div>
	{/if}

	<div class="legend">
		<span><i class="lg free"></i>{m.t_free()}</span>
		<span><i class="lg taken"></i>{m.t_taken()}</span>
		{#if candidates.length}<span><i class="lg pick"></i>{m.t_suggested()}</span>{/if}
		<span><i class="lg table"></i>{m.t_table()}</span>
		<span class="ml-auto flex items-center gap-1" title={m.t_front_note()}
			>◀ {m.t_car_front()} <Info class="size-3" /></span
		>
	</div>

	{#if candidates.length}
		<ol class="cands">
			{#each candidates as c, i (c.rank)}
				<li>
					<button
						type="button"
						class:active={i === picked}
						onclick={() => {
							picked = i;
							carOverride = undefined;
						}}
					>
						<span class="rank">{c.rank}</span>
						<span class="min-w-0 flex-1">
							<span class="seats">{c.seats.join(' · ')}</span>
							<span class="how"
								>{arrangementLabel(c.arrangement)}{#if c.unmet?.length}
									· {m.t_gave_up({ what: c.unmet.join(', ') })}{/if}</span
							>
						</span>
						<span class="score"><i style:width="{c.score}%"></i></span>
						<b class="text-xs tabular-nums">{c.score}</b>
					</button>
				</li>
			{/each}
		</ol>
	{/if}
</article>

<style>
	.cars {
		display: flex;
		gap: 0.4rem;
		padding: 0.2rem 1rem 0.6rem;
		overflow-x: auto;
		scrollbar-width: none;
	}
	.cars button {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 0.2rem;
		min-width: 3.9rem;
		padding: 0.4rem 0.55rem;
		border-radius: 0.7rem 0.7rem 0.45rem 0.45rem;
		border: 1px solid var(--border);
		background: var(--surface-2);
		font-size: 0.8rem;
		transition:
			border-color 0.15s,
			background 0.15s;
	}
	.cars button.active {
		border-color: var(--color-accent-2);
		background: color-mix(in oklab, var(--color-accent-2) 10%, var(--surface));
	}
	.cars button.has-pick:not(.active) {
		border-color: color-mix(in oklab, var(--color-accent-2) 45%, var(--border));
	}
	.cars small {
		font-size: 0.64rem;
		color: var(--fg-subtle);
		font-variant-numeric: tabular-nums;
	}
	.cars .first {
		padding: 0 0.25rem;
		border-radius: 0.25rem;
		color: #b45309;
		background: color-mix(in oklab, #f59e0b 20%, transparent);
		font-weight: 700;
	}
	.fill {
		width: 100%;
		height: 3px;
		border-radius: 999px;
		background: color-mix(in oklab, var(--fg) 12%, transparent);
		overflow: hidden;
	}
	.fill i {
		display: block;
		height: 100%;
		background: var(--success);
	}
	.scroller {
		overflow-x: auto;
		padding: 0 0.75rem;
		scrollbar-width: thin;
	}
	svg {
		display: block;
		margin: 0 auto;
	}
	.body {
		fill: color-mix(in oklab, var(--surface-2) 70%, var(--bg));
		stroke: var(--border-strong);
		stroke-width: 1.5;
	}
	.window {
		fill: color-mix(in oklab, #38bdf8 45%, transparent);
	}
	.front {
		font-size: 10px;
		fill: var(--fg-subtle);
	}
	.divider {
		stroke: var(--border-strong);
		stroke-width: 1.5;
		stroke-dasharray: 3 3;
	}
	.table {
		fill: color-mix(in oklab, #b45309 55%, var(--fg-subtle));
	}
	.seat .cushion {
		fill: color-mix(in oklab, var(--fg) 14%, transparent);
	}
	.seat .back {
		fill: color-mix(in oklab, var(--fg) 22%, transparent);
	}
	.seat text {
		font-size: 8.5px;
		font-weight: 650;
		text-anchor: middle;
		fill: var(--fg-subtle);
		font-variant-numeric: tabular-nums;
	}
	.seat.free .cushion {
		fill: var(--surface);
		stroke: color-mix(in oklab, var(--success) 55%, var(--border-strong));
		stroke-width: 1.2;
	}
	.seat.free .back {
		fill: color-mix(in oklab, var(--success) 45%, var(--border-strong));
	}
	.seat.free text {
		fill: var(--fg);
	}
	.seat.dim {
		opacity: 0.35;
	}
	.seat.pick .cushion {
		fill: var(--color-accent-2);
		stroke: white;
		stroke-width: 1.5;
		filter: drop-shadow(0 0 5px color-mix(in oklab, var(--color-accent-2) 80%, transparent));
	}
	.seat.pick .back {
		fill: color-mix(in oklab, var(--color-accent-2) 60%, black);
	}
	.seat.pick text {
		fill: white;
	}
	.legend {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.4rem 0.9rem;
		padding: 0.6rem 1rem 0.2rem;
		font-size: 0.7rem;
		color: var(--fg-subtle);
	}
	.legend > span {
		display: inline-flex;
		align-items: center;
		gap: 0.35rem;
	}
	.lg {
		width: 0.8rem;
		height: 0.75rem;
		border-radius: 0.2rem;
	}
	.lg.free {
		background: var(--surface);
		border: 1.2px solid color-mix(in oklab, var(--success) 55%, var(--border-strong));
	}
	.lg.taken {
		background: color-mix(in oklab, var(--fg) 14%, transparent);
	}
	.lg.pick {
		background: var(--color-accent-2);
	}
	.lg.table {
		width: 0.3rem;
		background: color-mix(in oklab, #b45309 55%, var(--fg-subtle));
	}
	.cands {
		display: flex;
		flex-direction: column;
		gap: 0.3rem;
		padding: 0.5rem 0.75rem 0.8rem;
	}
	.cands button {
		display: flex;
		align-items: center;
		gap: 0.6rem;
		width: 100%;
		padding: 0.45rem 0.6rem;
		border-radius: 0.8rem;
		border: 1px solid transparent;
		text-align: left;
		transition:
			background 0.15s,
			border-color 0.15s;
	}
	.cands button:hover {
		background: var(--surface-2);
	}
	.cands button.active {
		border-color: color-mix(in oklab, var(--color-accent-2) 45%, transparent);
		background: color-mix(in oklab, var(--color-accent-2) 8%, var(--surface));
	}
	.rank {
		display: grid;
		place-items: center;
		width: 1.4rem;
		height: 1.4rem;
		flex-shrink: 0;
		border-radius: 50%;
		font-size: 0.7rem;
		font-weight: 700;
		background: var(--surface-2);
	}
	.active .rank {
		color: white;
		background: var(--color-accent-2);
	}
	.seats {
		display: block;
		font-family: var(--font-mono);
		font-size: 0.8rem;
		font-weight: 650;
	}
	.how {
		display: block;
		font-size: 0.68rem;
		color: var(--fg-subtle);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.score {
		width: 3.5rem;
		height: 4px;
		flex-shrink: 0;
		border-radius: 999px;
		background: color-mix(in oklab, var(--fg) 10%, transparent);
		overflow: hidden;
	}
	.score i {
		display: block;
		height: 100%;
		background: linear-gradient(90deg, var(--color-accent-1), var(--color-accent-2));
	}
</style>
