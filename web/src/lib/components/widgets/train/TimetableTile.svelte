<script lang="ts">
	import { TrainFront } from '@lucide/svelte';
	import { m } from '#lib/paraglide/messages.js';
	import RankBadge from './RankBadge.svelte';
	import { fmtDate, hm, rankColor, type TimetableCard } from './train';

	let { data }: { data: TimetableCard } = $props();

	const live = $derived(data.live?.tracking ? data.live : undefined);
	const late = $derived((live?.delay_min ?? 0) > 0);
	const first = $derived(data.stops[0]);
	const last = $derived(data.stops.at(-1));

	const norm = (s: string) =>
		s
			.normalize('NFD')
			.replace(/\p{Diacritic}/gu, '')
			.toLowerCase();
	/** Stops along the line by distance (or evenly, without km). */
	const total = $derived(last?.km ?? 0);
	const at = (i: number) =>
		total > 0
			? ((data.stops[i].km ?? 0) / total) * 100
			: (i / Math.max(data.stops.length - 1, 1)) * 100;
	/** Where the train is: between the stop it left and the next, or at a stop. */
	const position = $derived.by(() => {
		const name = live?.between?.[0] ?? live?.passing;
		if (!name) return undefined;
		const i = data.stops.findIndex((s) => norm(s.station) === norm(name));
		if (i < 0) return undefined;
		return live?.between && i < data.stops.length - 1 ? (at(i) + at(i + 1)) / 2 : at(i);
	});
</script>

<div class="widget-tile" style:--rank={rankColor(data.rank)}>
	<div class="tile-main">
		<div class="tile-label"><RankBadge rank={data.rank} number={data.number} size="sm" /></div>
		<div class="route">
			<p>{data.origin ?? first?.station}</p>
			<p><span class="text-(--fg-subtle)">→</span> {data.destination ?? last?.station}</p>
		</div>
		{#if live}
			<p class="status" class:late>
				<i></i>{late ? `+${live.delay_min} min` : m.t_on_time_long()}
			</p>
		{:else}
			<p class="times">{hm(first?.dep)} <span>→ {hm(last?.arr)}</span></p>
		{/if}
		<div class="tile-foot">
			{#if live?.between}
				<p>{live.between[0]} – {live.between[1]}</p>
			{:else if live?.passing}
				<p>{m.t_passing({ station: live.passing })}</p>
			{:else}
				<p>{fmtDate(data.date)}</p>
			{/if}
		</div>
	</div>

	<div class="tile-side">
		<p class="tile-caption">
			{m.t_stops({ n: data.stops.length })}{total ? ` · ${total} km` : ''}
		</p>
		<div class="line" aria-hidden="true">
			<span class="rail"></span>
			{#if position !== undefined}
				<span class="done" style:width="{position}%"></span>
			{/if}
			{#each data.stops as s, i (i)}
				<i
					class="stop"
					class:passed={position !== undefined && at(i) <= position}
					style:left="{at(i)}%"
					title={s.station}
				></i>
			{/each}
			{#if position !== undefined}
				<span class="train" style:left="{position}%"><TrainFront class="size-3" /></span>
			{/if}
		</div>
		<div class="ends">
			<div class="min-w-0">
				<p class="t">{hm(first?.dep)}</p>
				<p class="name">{first?.station}</p>
			</div>
			<div class="min-w-0 text-right">
				<p class="t">{hm(last?.arr)}</p>
				<p class="name">{last?.station}</p>
			</div>
		</div>
	</div>
</div>

<style>
	.route {
		min-width: 0;
		font-size: 0.8rem;
		font-weight: 650;
		line-height: 1.3;
	}
	.route p {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.times {
		font-size: 1.45rem;
		font-weight: 650;
		letter-spacing: -0.02em;
		line-height: 1;
		margin-top: 0.15rem;
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
	}
	.times span {
		font-size: 0.8rem;
		font-weight: 600;
		letter-spacing: 0;
		color: var(--fg-muted);
	}
	.status {
		--state: var(--success);
		display: flex;
		align-items: center;
		gap: 0.4rem;
		margin-top: 0.15rem;
		font-size: 1.05rem;
		font-weight: 700;
		color: var(--state);
		white-space: nowrap;
	}
	.status.late {
		--state: var(--warning);
	}
	.status i {
		width: 0.5rem;
		height: 0.5rem;
		border-radius: 50%;
		background: var(--state);
		box-shadow: 0 0 0 3px color-mix(in oklab, var(--state) 22%, transparent);
		animation: pulse 1.6s ease-in-out infinite;
	}
	@keyframes pulse {
		50% {
			box-shadow: 0 0 0 5px color-mix(in oklab, var(--state) 8%, transparent);
		}
	}

	/* The route as a line: stops by distance, the stretch already run, the train. */
	.line {
		position: relative;
		height: 1.5rem;
		margin: auto 0.35rem 0;
	}
	.rail,
	.done {
		position: absolute;
		top: 50%;
		left: 0;
		height: 3px;
		border-radius: 999px;
		transform: translateY(-50%);
	}
	.rail {
		right: 0;
		background: color-mix(in oklab, var(--fg) 12%, transparent);
	}
	.done {
		background: var(--rank);
	}
	.stop {
		position: absolute;
		top: 50%;
		width: 7px;
		height: 7px;
		border-radius: 50%;
		background: var(--surface);
		border: 1.5px solid color-mix(in oklab, var(--fg) 30%, transparent);
		transform: translate(-50%, -50%);
	}
	.stop.passed {
		border-color: var(--rank);
		background: var(--rank);
	}
	.train {
		position: absolute;
		top: 50%;
		display: grid;
		place-items: center;
		width: 1.35rem;
		height: 1.35rem;
		border-radius: 50%;
		color: white;
		background: var(--rank);
		box-shadow: 0 0 0 3px color-mix(in oklab, var(--rank) 25%, transparent);
		transform: translate(-50%, -50%);
	}
	.ends {
		display: flex;
		justify-content: space-between;
		gap: 0.75rem;
	}
	.ends .t {
		font-size: 0.8rem;
		font-weight: 650;
		font-variant-numeric: tabular-nums;
	}
	.ends .name {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-size: 0.66rem;
		color: var(--fg-subtle);
	}
	@media (prefers-reduced-motion: reduce) {
		.status i {
			animation: none;
		}
	}
</style>
