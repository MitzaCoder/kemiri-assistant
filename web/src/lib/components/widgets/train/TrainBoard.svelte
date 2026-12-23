<script lang="ts">
	import { ChevronDown } from '@lucide/svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { rankColor, todayIso, fmtDate, type BoardCard } from './train';

	/** A station board in the style of the LED panels in Romanian stations. */
	let { data }: { data: BoardCard } = $props();

	const SHOWN = 10;
	let tab = $state<'departures' | 'arrivals'>('departures');
	let expanded = $state(false);

	const rows = $derived(data[tab]);
	const shown = $derived(expanded ? rows : rows.slice(0, SHOWN));
	const more = $derived(tab === 'departures' ? data.more_departures : data.more_arrivals);
	const today = $derived(data.date === todayIso());

	// A ticking clock, like the one on the real boards (only for today's board).
	let now = $state(new Date());
	$effect(() => {
		if (!today) return;
		const timer = setInterval(() => (now = new Date()), 1000);
		return () => clearInterval(timer);
	});
	const clock = $derived(
		`${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
	);
</script>

<article class="board">
	<header>
		<div class="min-w-0">
			<h3 class="station">{data.station}</h3>
			<p class="date">{today ? m.w_today() : fmtDate(data.date)}</p>
		</div>
		{#if today}
			<span class="clock" aria-label={clock}>
				{clock.slice(0, 2)}<i class:off={now.getSeconds() % 2 === 1}>:</i>{clock.slice(3)}
			</span>
		{/if}
	</header>

	<div class="tabs" role="tablist">
		{#each [['departures', m.t_departures()], ['arrivals', m.t_arrivals()]] as const as [key, label] (key)}
			<button
				type="button"
				role="tab"
				aria-selected={tab === key}
				class:active={tab === key}
				onclick={() => {
					tab = key;
					expanded = false;
				}}
			>
				{label}
				<small
					>{data[key].length}{(key === 'departures' ? data.more_departures : data.more_arrivals)
						? '+'
						: ''}</small
				>
			</button>
		{/each}
	</div>

	<div class="grid-head">
		<span>{m.t_time()}</span>
		<span>{m.t_train()}</span>
		<span>{tab === 'departures' ? m.t_to() : m.t_from()}</span>
		<span class="right">{m.t_platform()}</span>
		<span class="right">{m.t_status()}</span>
	</div>

	{#if rows.length === 0}
		<p class="empty">{m.t_board_empty()}</p>
	{/if}

	<ol>
		{#each shown as r, i (tab + i + r.train)}
			<li style:animation-delay="{Math.min(i, 12) * 30}ms">
				<span class="led time">{r.time}</span>
				<span class="train">
					<i style:background={rankColor(r.rank)}>{r.rank}</i>
					<span class="led dim">{r.train}</span>
				</span>
				<span class="led dest" title={r.operator}>{r.station}</span>
				<span class="led right">{r.platform ?? ''}</span>
				<span class="right">
					{#if r.delay_min && r.delay_min > 0}
						<b class="status late" class:very={r.delay_min >= 30}>+{r.delay_min}′</b>
					{:else if r.on_time}
						<b class="status ok">{m.t_on_time()}</b>
					{/if}
				</span>
			</li>
		{/each}
	</ol>

	{#if rows.length > SHOWN || more}
		<button
			type="button"
			class="more"
			onclick={() => (expanded = !expanded)}
			disabled={rows.length <= SHOWN}
		>
			{#if rows.length > SHOWN}
				<ChevronDown class="size-3.5 transition-transform {expanded ? 'rotate-180' : ''}" />
				{expanded ? m.t_show_less() : m.t_show_all({ n: rows.length })}
			{/if}
			{#if more && (expanded || rows.length <= SHOWN)}<span class="opacity-70"
					>· {m.t_more_later({ n: more })}</span
				>{/if}
		</button>
	{/if}
</article>

<style>
	.board {
		--amber: #ffb52e;
		--amber-dim: #d99a2b;
		position: relative;
		overflow: hidden;
		border-radius: 1.25rem;
		color: #e8edf7;
		background:
			radial-gradient(120% 60% at 50% -10%, rgb(255 181 46 / 0.08), transparent 60%),
			linear-gradient(180deg, #0d1322, #080c16);
		border: 1px solid #1c2438;
		box-shadow:
			0 18px 40px -20px rgb(0 0 0 / 0.7),
			inset 0 1px 0 rgb(255 255 255 / 0.05);
	}
	/* Faint scanlines, like an LED matrix. */
	.board::after {
		content: '';
		position: absolute;
		inset: 0;
		pointer-events: none;
		background: repeating-linear-gradient(0deg, rgb(0 0 0 / 0.16) 0 1px, transparent 1px 3px);
		mix-blend-mode: multiply;
	}
	header {
		display: flex;
		align-items: flex-end;
		justify-content: space-between;
		gap: 1rem;
		padding: 0.9rem 1.1rem 0.6rem;
	}
	.station {
		font-size: 1.1rem;
		font-weight: 700;
		letter-spacing: 0.01em;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.date {
		font-size: 0.72rem;
		color: #8a93a8;
		text-transform: capitalize;
	}
	.clock {
		font-family: var(--font-mono);
		font-size: 1.6rem;
		font-weight: 600;
		color: var(--amber);
		text-shadow: 0 0 10px rgb(255 181 46 / 0.55);
		font-variant-numeric: tabular-nums;
		line-height: 1;
	}
	.clock i {
		font-style: normal;
		transition: opacity 0.2s;
	}
	.clock i.off {
		opacity: 0.2;
	}
	.tabs {
		display: flex;
		gap: 0.25rem;
		margin: 0 0.9rem;
		padding: 0.2rem;
		border-radius: 0.75rem;
		background: rgb(255 255 255 / 0.05);
	}
	.tabs button {
		flex: 1;
		padding: 0.35rem 0.5rem;
		border-radius: 0.55rem;
		font-size: 0.78rem;
		font-weight: 650;
		color: #8a93a8;
		transition:
			background 0.15s,
			color 0.15s;
	}
	.tabs button.active {
		color: #0b0f1a;
		background: var(--amber);
		box-shadow: 0 0 14px -2px rgb(255 181 46 / 0.6);
	}
	.tabs small {
		font-weight: 600;
		opacity: 0.7;
	}
	.grid-head,
	li {
		display: grid;
		grid-template-columns: 3.1rem 6.6rem minmax(0, 1fr) 2.6rem 3.9rem;
		align-items: center;
		gap: 0.5rem;
		padding: 0 1.1rem;
	}
	.grid-head {
		margin-top: 0.65rem;
		padding-bottom: 0.35rem;
		font-size: 0.6rem;
		font-weight: 700;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: #6b7489;
		border-bottom: 1px solid #1c2438;
	}
	.right {
		text-align: right;
		justify-self: end;
	}
	ol {
		position: relative;
		z-index: 1;
	}
	li {
		height: 2.2rem;
		animation: flip 0.35s cubic-bezier(0.2, 0.8, 0.2, 1) both;
	}
	li:nth-child(even) {
		background: rgb(255 255 255 / 0.025);
	}
	.led {
		font-family: var(--font-mono);
		color: var(--amber);
		text-shadow: 0 0 6px rgb(255 181 46 / 0.45);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
		font-variant-numeric: tabular-nums;
	}
	.time {
		font-size: 0.95rem;
		font-weight: 600;
	}
	.dest {
		font-size: 0.86rem;
		font-weight: 500;
	}
	.dim {
		color: var(--amber-dim);
		font-size: 0.8rem;
	}
	.train {
		display: flex;
		align-items: center;
		gap: 0.35rem;
		min-width: 0;
	}
	.train i {
		flex-shrink: 0;
		padding: 0.08rem 0.28rem;
		border-radius: 0.3rem;
		font-style: normal;
		font-family: var(--font-mono);
		font-size: 0.6rem;
		font-weight: 800;
		color: white;
	}
	.status {
		font-size: 0.72rem;
		font-weight: 700;
		white-space: nowrap;
	}
	.status.ok {
		color: #4ade80;
		text-shadow: 0 0 6px rgb(74 222 128 / 0.4);
	}
	.status.late {
		color: #fb923c;
		text-shadow: 0 0 6px rgb(251 146 60 / 0.45);
		font-family: var(--font-mono);
		font-size: 0.85rem;
	}
	.status.late.very {
		color: #f87171;
		animation: blink 1.6s ease-in-out infinite;
	}
	.empty {
		padding: 1rem 1.1rem;
		font-size: 0.85rem;
		color: #8a93a8;
	}
	.more {
		position: relative;
		z-index: 1;
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 0.35rem;
		width: 100%;
		padding: 0.6rem;
		border-top: 1px solid #1c2438;
		font-size: 0.75rem;
		font-weight: 600;
		color: #8a93a8;
	}
	.more:not(:disabled):hover {
		color: var(--amber);
	}
	@keyframes flip {
		from {
			opacity: 0;
			transform: perspective(400px) rotateX(-70deg);
			transform-origin: top;
		}
	}
	@keyframes blink {
		50% {
			opacity: 0.45;
		}
	}
	@media (max-width: 480px) {
		.grid-head,
		li {
			grid-template-columns: 2.9rem 5rem minmax(0, 1fr) 1.7rem 3.1rem;
			gap: 0.35rem;
			padding: 0 0.75rem;
		}
		.time {
			font-size: 0.84rem;
		}
		.dest {
			font-size: 0.78rem;
		}
		.dim {
			font-size: 0.72rem;
		}
		.status.ok {
			font-size: 0.66rem;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		li,
		.status.late.very {
			animation: none;
		}
	}
</style>
