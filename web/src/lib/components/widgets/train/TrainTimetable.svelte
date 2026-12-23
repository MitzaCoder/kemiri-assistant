<script lang="ts">
	import { ArrowRight, ChevronDown, Radio, TrainFront } from '@lucide/svelte';
	import { m } from '#lib/paraglide/messages.js';
	import RankBadge from './RankBadge.svelte';
	import { fmtDate, hm, rankColor, type TimetableCard } from './train';

	let { data }: { data: TimetableCard } = $props();

	let expanded = $state(false);
	const live = $derived(data.live);
	const tracking = $derived(!!live?.tracking);
	const norm = (s: string) =>
		s
			.normalize('NFD')
			.replace(/\p{Diacritic}/gu, '')
			.toLowerCase();
	/** Index of the stop the train last left, from "between A - B" or "passing X". */
	const position = $derived.by(() => {
		if (!tracking || !live) return -1;
		const name = live.between?.[0] ?? live.passing;
		if (!name) return -1;
		return data.stops.findIndex((s) => norm(s.station) === norm(name));
	});
	const moving = $derived(!!live?.between && position >= 0);

	// Long routes show the ends and the stretch around the train until expanded.
	const COLLAPSE_OVER = 12;
	function visible(i: number) {
		const n = data.stops.length;
		if (expanded || n <= COLLAPSE_OVER) return true;
		if (i < 2 || i >= n - 2) return true;
		return position >= 0 && i >= position - 1 && i <= position + 2;
	}
	const hiddenCount = $derived(data.stops.filter((_, i) => !visible(i)).length);
	const color = $derived(rankColor(data.rank));
</script>

<article class="widget-card" style:--rank={color}>
	<header class="flex items-center justify-between gap-3 px-4 pt-3.5 pb-2.5">
		<div class="flex min-w-0 items-center gap-2.5">
			<RankBadge rank={data.rank} number={data.number} />
			<div class="min-w-0">
				<h3 class="flex min-w-0 items-center gap-1.5 text-sm font-semibold">
					<span class="truncate">{data.origin ?? data.stops[0]?.station}</span>
					<ArrowRight class="size-3.5 shrink-0 text-(--fg-subtle)" />
					<span class="truncate">{data.destination ?? data.stops.at(-1)?.station}</span>
				</h3>
				<p class="truncate text-xs text-(--fg-subtle)">
					{fmtDate(data.date)}{data.operator ? ` · ${data.operator}` : ''}{data.name
						? ` · ${data.name}`
						: ''}
				</p>
			</div>
		</div>
	</header>

	{#if live}
		<div class="live" class:on={tracking} class:late={(live.delay_min ?? 0) > 0}>
			{#if tracking}
				<span class="pulse"><Radio class="size-3.5" /></span>
				<div class="min-w-0">
					<p class="text-sm font-semibold">
						{#if (live.delay_min ?? 0) > 0}{m.t_delayed({
								n: live.delay_min ?? 0
							})}{:else}{m.t_on_time_long()}{/if}
					</p>
					<p class="truncate text-xs opacity-80">
						{#if live.between}{m.t_between({
								a: live.between[0],
								b: live.between[1]
							})}{:else if live.passing}{m.t_passing({ station: live.passing })}{/if}
						{#if live.report_time}· {m.t_reported({ time: live.report_time })}{/if}
					</p>
				</div>
			{:else}
				<span class="pulse off"><Radio class="size-3.5" /></span>
				<p class="text-xs">{m.t_no_live()}</p>
			{/if}
		</div>
	{/if}

	<ol class="stops">
		{#each data.stops as s, i (i)}
			{#if visible(i)}
				{@const passed = position >= 0 && i <= position}
				{@const ends = i === 0 || i === data.stops.length - 1}
				<li class:passed class:ends class:current={i === position}>
					<span class="when">
						{#if s.arr && s.dep && s.arr !== s.dep}
							<small>{hm(s.arr)}</small>
						{/if}
						<b>{hm(s.dep || s.arr)}</b>
					</span>
					<span class="rail"><i></i></span>
					<span class="min-w-0">
						<span class="name">{s.station}</span>
						{#if s.note}<span class="note">{s.note}</span>{/if}
					</span>
					<span class="side">
						{#if s.delay_min}<b class="delay">+{s.delay_min}′</b>{/if}
						{#if s.platform}<span class="plat">{m.t_platform_n({ n: s.platform })}</span>{/if}
						{#if s.km !== undefined}<span class="km">{s.km} km</span>{/if}
					</span>
				</li>
				{#if moving && i === position}
					<li
						class="train-here"
						aria-label={m.t_between({ a: live?.between?.[0] ?? '', b: live?.between?.[1] ?? '' })}
					>
						<span></span>
						<span class="rail"><TrainFront class="size-4" /></span>
						<span class="text-xs font-semibold">{m.t_train_here()}</span>
						<span></span>
					</li>
				{/if}
			{:else if visible(i - 1)}
				<li class="gap">
					<span></span>
					<span class="rail"><i></i></span>
					<button type="button" onclick={() => (expanded = true)}
						>{m.t_more_stops({ n: hiddenCount })}</button
					>
					<span></span>
				</li>
			{/if}
		{/each}
	</ol>

	{#if expanded && data.stops.length > COLLAPSE_OVER}
		<button type="button" class="less" onclick={() => (expanded = false)}>
			<ChevronDown class="size-3.5 rotate-180" />{m.t_show_less()}
		</button>
	{/if}
</article>

<style>
	.live {
		display: flex;
		align-items: center;
		gap: 0.65rem;
		margin: 0 0.85rem 0.5rem;
		padding: 0.55rem 0.8rem;
		border-radius: 0.9rem;
		color: var(--fg-muted);
		background: var(--surface-2);
	}
	.live.on {
		color: color-mix(in oklab, var(--success) 70%, var(--fg));
		background: color-mix(in oklab, var(--success) 11%, transparent);
	}
	.live.on.late {
		color: color-mix(in oklab, var(--warning) 75%, var(--fg));
		background: color-mix(in oklab, var(--warning) 12%, transparent);
	}
	.pulse {
		position: relative;
		display: grid;
		place-items: center;
		width: 1.8rem;
		height: 1.8rem;
		flex-shrink: 0;
		border-radius: 50%;
		background: color-mix(in oklab, currentColor 16%, transparent);
	}
	.pulse:not(.off)::after {
		content: '';
		position: absolute;
		inset: 0;
		border-radius: inherit;
		border: 2px solid currentColor;
		animation: ping 1.8s cubic-bezier(0, 0, 0.2, 1) infinite;
	}
	.stops {
		padding: 0.1rem 0.6rem 0.75rem;
	}
	.stops li {
		display: grid;
		grid-template-columns: 3.3rem 1.25rem minmax(0, 1fr) auto;
		align-items: center;
		gap: 0.55rem;
		min-height: 2.1rem;
		padding: 0 0.4rem;
		border-radius: 0.6rem;
	}
	.when {
		display: flex;
		flex-direction: column;
		align-items: flex-end;
		line-height: 1.1;
		font-variant-numeric: tabular-nums;
	}
	.when b {
		font-size: 0.85rem;
		font-weight: 650;
	}
	.when small {
		font-size: 0.64rem;
		color: var(--fg-subtle);
	}
	.rail {
		position: relative;
		align-self: stretch;
		display: grid;
		place-items: center;
	}
	.rail::before {
		content: '';
		position: absolute;
		top: 0;
		bottom: 0;
		left: 50%;
		width: 3px;
		transform: translateX(-50%);
		background: color-mix(in oklab, var(--rank) 35%, var(--border));
	}
	li:first-child .rail::before {
		top: 50%;
	}
	li:last-child .rail::before {
		bottom: 50%;
	}
	.passed .rail::before,
	.train-here .rail::before {
		background: var(--rank);
	}
	.rail i {
		position: relative;
		width: 0.7rem;
		height: 0.7rem;
		border-radius: 50%;
		background: var(--surface);
		border: 2.5px solid color-mix(in oklab, var(--rank) 60%, var(--fg-subtle));
	}
	.ends .rail i {
		width: 0.95rem;
		height: 0.95rem;
		border-width: 3px;
		border-color: var(--rank);
	}
	.passed .rail i {
		background: var(--rank);
		border-color: var(--rank);
	}
	.name {
		display: block;
		font-size: 0.86rem;
		font-weight: 500;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.ends .name {
		font-weight: 700;
	}
	.passed .name,
	.passed .when {
		color: var(--fg-subtle);
	}
	.note {
		display: block;
		font-size: 0.68rem;
		color: var(--fg-subtle);
	}
	.side {
		display: flex;
		align-items: center;
		gap: 0.4rem;
		font-size: 0.7rem;
		color: var(--fg-subtle);
		font-variant-numeric: tabular-nums;
	}
	.delay {
		color: var(--warning);
		font-weight: 700;
	}
	.plat {
		padding: 0.05rem 0.35rem;
		border-radius: 0.3rem;
		background: var(--surface-2);
		color: var(--fg-muted);
		font-weight: 600;
	}
	.km {
		min-width: 3rem;
		text-align: right;
	}
	.train-here {
		min-height: 1.9rem !important;
		color: var(--rank);
	}
	.train-here .rail :global(svg) {
		position: relative;
		padding: 0.15rem;
		width: 1.35rem;
		height: 1.35rem;
		border-radius: 0.45rem;
		color: white;
		background: var(--rank);
		box-shadow: 0 0 0 4px color-mix(in oklab, var(--rank) 20%, transparent);
		animation: bob 1.6s ease-in-out infinite;
	}
	.gap button {
		justify-self: start;
		font-size: 0.72rem;
		font-weight: 600;
		color: var(--color-accent-2);
	}
	.gap .rail::before {
		background: repeating-linear-gradient(
			180deg,
			color-mix(in oklab, var(--rank) 40%, var(--border)) 0 3px,
			transparent 3px 6px
		);
	}
	.gap .rail i {
		display: none;
	}
	.less {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 0.35rem;
		width: 100%;
		padding: 0.55rem;
		border-top: 1px solid var(--border);
		font-size: 0.75rem;
		font-weight: 600;
		color: var(--fg-muted);
	}
	@keyframes ping {
		75%,
		100% {
			transform: scale(1.7);
			opacity: 0;
		}
	}
	@keyframes bob {
		50% {
			transform: translateY(3px);
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.pulse::after,
		.train-here .rail :global(svg) {
			animation: none;
		}
	}
</style>
