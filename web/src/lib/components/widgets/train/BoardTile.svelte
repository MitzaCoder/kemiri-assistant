<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { fmtDate, rankColor, todayIso, type BoardCard } from './train';

	/** The station board shrunk to its next few departures; wider, it grows columns. */
	let { data }: { data: BoardCard } = $props();

	const rows = $derived(data.departures.slice(0, 3));
</script>

<div class="widget-tile ink-light board">
	<div class="tile-label">
		<span class="station">{data.station}</span>
	</div>
	<p class="caption">
		{m.t_departures()} · {data.date === todayIso() ? m.w_today() : fmtDate(data.date, false)}
	</p>
	<ol>
		{#each rows as r, i (i)}
			<li>
				<span class="time">{r.time}</span>
				<span class="train" style:--rank={rankColor(r.rank)}><b>{r.rank}</b>{r.train}</span>
				<span class="dest">{r.station}</span>
				{#if r.platform}<span class="platform">{r.platform}</span>{/if}
				{#if r.delay_min}<span class="late">+{r.delay_min}′</span>{:else}<span class="ok"
						>{m.t_on_time()}</span
					>{/if}
			</li>
		{:else}
			<li class="dest">{m.t_board_empty()}</li>
		{/each}
	</ol>
</div>

<style>
	.board {
		--amber: #ffb52e;
		color: #e8edf7;
		border-color: #1c2438;
		background:
			radial-gradient(120% 60% at 50% -10%, rgb(255 181 46 / 0.1), transparent 60%),
			linear-gradient(180deg, #0d1322, #080c16);
		box-shadow:
			0 14px 30px -20px rgb(0 0 0 / 0.7),
			inset 0 1px 0 rgb(255 255 255 / 0.05);
	}
	/* Faint scanlines, like the full board. */
	.board::after {
		content: '';
		position: absolute;
		inset: 0;
		pointer-events: none;
		background: repeating-linear-gradient(0deg, rgb(0 0 0 / 0.16) 0 1px, transparent 1px 3px);
		mix-blend-mode: multiply;
	}
	.station {
		font-size: 0.85rem;
		font-weight: 700;
		color: #e8edf7;
	}
	.caption {
		margin-top: -0.2rem;
		font-size: 0.62rem;
		font-weight: 600;
		letter-spacing: 0.05em;
		text-transform: uppercase;
		color: #8a93a8;
	}
	ol {
		display: flex;
		flex-direction: column;
		gap: 0.2rem;
		margin-top: auto;
	}
	li {
		display: flex;
		align-items: baseline;
		gap: 0.4rem;
		min-width: 0;
		font-size: 0.7rem;
	}
	.time {
		font-family: var(--font-mono);
		font-weight: 600;
		color: var(--amber);
		text-shadow: 0 0 8px rgb(255 181 46 / 0.45);
	}
	.dest {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: #c9d1e2;
	}
	.late {
		font-family: var(--font-mono);
		font-size: 0.64rem;
		font-weight: 700;
		color: #ff6b6b;
	}
	/* Train, platform and "on time" only when there is room. */
	.train,
	.platform,
	.ok {
		display: none;
	}
	.train {
		align-items: baseline;
		gap: 0.25rem;
		min-width: 4.2rem;
		font-family: var(--font-mono);
		font-size: 0.64rem;
		color: #aab3c5;
	}
	.train b {
		padding: 0 0.2rem;
		border-radius: 0.2rem;
		font-weight: 750;
		color: white;
		background: var(--rank);
	}
	.platform {
		font-family: var(--font-mono);
		font-size: 0.64rem;
		color: #aab3c5;
	}
	.ok {
		font-size: 0.64rem;
		font-weight: 600;
		color: #4ade80;
	}
	@container tile (min-width: 18rem) {
		.train {
			display: inline-flex;
		}
		.ok {
			display: inline;
		}
		li {
			font-size: 0.76rem;
			gap: 0.6rem;
		}
	}
	@container tile (min-width: 26rem) {
		.platform {
			display: inline;
		}
	}
</style>
