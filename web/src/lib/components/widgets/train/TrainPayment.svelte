<script lang="ts">
	import { CreditCard, ExternalLink, TrainFront } from '@lucide/svelte';
	import { m } from '#lib/paraglide/messages.js';
	import RankBadge from './RankBadge.svelte';
	import { fmtDate, fmtLei, hm, localMillis, type PaymentCard } from './train';

	/**
	 * The operator's payment page, ready for the user to pay on: the order and
	 * the amount, and a button that opens it. The card takes no card data — the
	 * browser's saved card and the bank's 3-D Secure do the rest, outside the chat.
	 */
	let { data }: { data: PaymentCard } = $props();

	const first = $derived(data.legs[0]);
	const last = $derived(data.legs.at(-1));

	let now = $state(Date.now());
	$effect(() => {
		if (!data.hold_until) return;
		const timer = setInterval(() => (now = Date.now()), 1000);
		return () => clearInterval(timer);
	});
	const holdLeft = $derived(data.hold_until ? localMillis(data.hold_until) - now : 0);
	const holdText = $derived.by(() => {
		if (holdLeft <= 0) return m.t_hold_expired();
		const s = Math.floor(holdLeft / 1000);
		return m.t_hold_left({ time: `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` });
	});
</script>

<article class="widget-card pay">
	<header class="head">
		<span class="widget-icon"><CreditCard class="size-4" /></span>
		<div class="who">
			<p class="title">Interregional Călători</p>
			<p class="route">
				{data.from} <span aria-hidden="true">→</span>
				{data.to}
			</p>
		</div>
		<div class="sum">
			{#if data.order_id}<span class="order">#{data.order_id}</span>{/if}
			<p class="amount">{fmtLei(data.amount_lei)}<small>lei</small></p>
		</div>
	</header>

	<div class="facts">
		<div>
			<span>{m.t_date()}</span>
			<b>{fmtDate(data.date || first?.dep || '')}</b>
		</div>
		<div>
			<span>{m.t_train()}</span>
			<b class="flex flex-wrap gap-1">
				{#each data.legs as l (l.train)}<RankBadge
						rank={l.rank}
						number={l.train}
						size="sm"
					/>{/each}
			</b>
		</div>
		<div>
			<span>{m.t_seats()}</span>
			<b class="font-mono">{data.legs.flatMap((l) => l.seats ?? []).join(' · ') || '—'}</b>
		</div>
		<div>
			<span>{m.t_time()}</span>
			<b>{hm(first?.dep)} → {hm(last?.arr) || '—'}</b>
		</div>
	</div>

	<a class="open" href={data.url} target="_blank" rel="noopener noreferrer">
		<CreditCard class="size-4 shrink-0" />
		<span>{m.t_pay_open()}</span>
		<ExternalLink class="size-3.5 shrink-0 opacity-70" />
	</a>

	<p class="note">
		<TrainFront class="inline size-3 align-[-0.1em]" />
		{m.t_pay_safe()}
	</p>
	{#if data.hold_until}
		<p class="hold" class:gone={holdLeft <= 0}>{holdText}</p>
	{/if}
</article>

<style>
	.pay {
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
		padding: 0.9rem 1rem 0.95rem;
	}
	.head {
		display: flex;
		align-items: flex-start;
		gap: 0.6rem;
	}
	.who {
		flex: 1 1 auto;
		min-width: 0;
	}
	.title {
		font-size: 0.72rem;
		font-weight: 700;
		letter-spacing: 0.04em;
		text-transform: uppercase;
		color: var(--fg-subtle);
	}
	.route {
		margin-top: 0.15rem;
		font-size: 0.95rem;
		font-weight: 650;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.route span {
		color: var(--fg-subtle);
	}
	.sum {
		display: flex;
		flex-direction: column;
		align-items: flex-end;
		gap: 0.1rem;
		flex-shrink: 0;
	}
	.order {
		font-family: var(--font-mono);
		font-size: 0.66rem;
		color: var(--fg-subtle);
	}
	.amount {
		font-size: 1.5rem;
		font-weight: 750;
		line-height: 1;
		letter-spacing: -0.02em;
		font-variant-numeric: tabular-nums;
	}
	.amount small {
		margin-left: 0.2rem;
		font-size: 0.68rem;
		font-weight: 600;
		color: var(--fg-subtle);
	}
	.facts {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(5.5rem, 1fr));
		gap: 0.5rem 0.75rem;
	}
	.facts div {
		display: flex;
		flex-direction: column;
		gap: 0.15rem;
		min-width: 0;
	}
	.facts span {
		font-size: 0.6rem;
		font-weight: 700;
		letter-spacing: 0.07em;
		text-transform: uppercase;
		color: var(--fg-subtle);
	}
	.facts b {
		font-size: 0.82rem;
		font-weight: 650;
	}
	/* The whole card's reason to exist: one obvious place to tap. */
	.open {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 0.45rem;
		min-height: 2.6rem;
		padding: 0.5rem 0.9rem;
		border-radius: 0.9rem;
		font-size: 0.9rem;
		font-weight: 700;
		color: white;
		background: var(--color-accent-2);
		transition:
			filter 0.15s,
			transform 0.15s;
	}
	.open:hover {
		filter: brightness(1.08);
	}
	.open:active {
		transform: scale(0.985);
	}
	.open:focus-visible {
		outline: 2px solid var(--color-accent-2);
		outline-offset: 2px;
	}
	.note {
		font-size: 0.68rem;
		line-height: 1.4;
		color: var(--fg-subtle);
	}
	.hold {
		font-size: 0.7rem;
		font-weight: 700;
		color: var(--warning);
		font-variant-numeric: tabular-nums;
	}
	.hold.gone {
		color: var(--fg-subtle);
	}
</style>
