<script lang="ts">
	import { Ticket, Users } from '@lucide/svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { fmtDate, fmtLei, hm, localMillis, type TicketCard, type TicketStage } from './train';

	let { data }: { data: TicketCard } = $props();

	const first = $derived(data.legs[0]);
	const last = $derived(data.legs.at(-1));
	const amount = $derived(data.amount_lei ?? data.fare_total_lei);

	let now = $state(Date.now());
	$effect(() => {
		if (data.stage !== 'held' || !data.hold_until) return;
		const timer = setInterval(() => (now = Date.now()), 1000);
		return () => clearInterval(timer);
	});
	const holdLeft = $derived(data.hold_until ? localMillis(data.hold_until) - now : 0);
	const holdText = $derived.by(() => {
		if (holdLeft <= 0) return m.t_hold_expired();
		const s = Math.floor(holdLeft / 1000);
		return m.t_hold_left({ time: `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` });
	});

	const stampLabel: Record<TicketStage, () => string> = {
		draft: m.t_stage_draft,
		held: m.t_stage_held,
		released: m.t_stage_released,
		paying: m.t_stage_paying,
		paid: m.t_stage_paid,
		canceled: m.t_stage_canceled
	};
</script>

<div class="widget-tile ticket" data-stage={data.stage}>
	<div class="tile-main">
		<p class="tile-label">
			<Ticket /><span>{fmtDate(data.date || first?.dep || '')}</span>
		</p>
		<p class="route">
			<span class="from">{data.from}</span><span class="to"
				><span class="text-(--fg-subtle)">→</span> {data.to}</span
			>
		</p>
		<p class="times">{hm(first?.dep)} <span>→ {hm(last?.arr) || '—'}</span></p>
		<span class="stamp">{stampLabel[data.stage]()}</span>
		<div class="tile-foot">
			{#if data.stage === 'held' && data.hold_until}
				<p class="font-semibold text-(--warning) tabular-nums">{holdText}</p>
			{:else}
				<p class="flex items-center gap-1">
					{#if amount !== undefined}<b class="text-(--fg)">{fmtLei(amount)} lei</b>
						<span class="opacity-50">·</span>{/if}
					<Users class="size-3 shrink-0" />{data.passengers.length}
				</p>
			{/if}
		</div>
	</div>

	<div class="tile-side">
		<p class="tile-caption">{m.t_passengers()}</p>
		<ol class="people">
			{#each data.passengers.slice(0, 4) as p, i (i)}
				<li>
					<span class="name">{p.name}</span>
					{#if p.seat}<span class="seat">{p.seat}</span>{/if}
				</li>
			{/each}
		</ol>
	</div>
</div>

<style>
	.ticket {
		--stage: var(--color-accent-2);
		--tile-accent: var(--stage);
		background:
			linear-gradient(150deg, color-mix(in oklab, var(--stage) 10%, transparent), transparent 60%),
			var(--surface);
	}
	[data-stage='held'],
	[data-stage='paying'] {
		--stage: var(--warning);
	}
	[data-stage='paid'] {
		--stage: var(--success);
	}
	[data-stage='released'],
	[data-stage='canceled'] {
		--stage: var(--fg-subtle);
	}
	/* The stub's torn edge, down the right side. */
	.ticket::before {
		content: '';
		position: absolute;
		top: 0.9rem;
		right: -5px;
		bottom: 0.9rem;
		width: 10px;
		background: radial-gradient(circle 3px, var(--bg) 96%, transparent) 0 0 / 10px 9px repeat-y;
	}
	/* The origin gives way first: the destination says more. */
	.route {
		display: flex;
		gap: 0.25rem;
		min-width: 0;
		font-size: 0.78rem;
		font-weight: 650;
		white-space: nowrap;
	}
	.route span {
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.route .to {
		flex-shrink: 0;
		max-width: 70%;
	}
	.times {
		font-size: 1.45rem;
		font-weight: 700;
		letter-spacing: -0.02em;
		line-height: 1;
		margin-top: 0.1rem;
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
	}
	.times span {
		font-size: 0.8rem;
		font-weight: 600;
		letter-spacing: 0;
		color: var(--fg-muted);
	}
	.people {
		display: flex;
		flex-direction: column;
		gap: 0.25rem;
		overflow: hidden;
	}
	.people li {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 0.5rem;
		min-width: 0;
		padding-bottom: 0.25rem;
		border-bottom: 1px dashed var(--border-strong);
		font-size: 0.76rem;
	}
	.people li:last-child {
		border-bottom: 0;
	}
	.name {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-weight: 600;
	}
	.seat {
		flex-shrink: 0;
		font-family: var(--font-mono);
		font-size: 0.7rem;
		font-weight: 650;
		color: var(--stage);
	}
	.stamp {
		align-self: flex-start;
		margin-top: 0.15rem;
		padding: 0.05rem 0.45rem;
		border: 1.5px solid var(--stage);
		border-radius: 0.35rem;
		font-size: 0.6rem;
		font-weight: 800;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: var(--stage);
		transform: rotate(-3deg);
	}
</style>
