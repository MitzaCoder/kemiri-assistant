<script lang="ts">
	import { CreditCard } from '@lucide/svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { fmtDate, fmtLei, hm, type PaymentCard } from './train';

	let { data }: { data: PaymentCard } = $props();

	const first = $derived(data.legs[0]);
	const last = $derived(data.legs.at(-1));
</script>

<div class="widget-tile pay">
	<div class="tile-main">
		<p class="tile-label">
			<CreditCard /><span>{fmtDate(data.date || first?.dep || '')}</span>
		</p>
		<p class="route">
			<span class="from">{data.from}</span><span class="to"
				><span class="text-(--fg-subtle)">→</span> {data.to}</span
			>
		</p>
		<p class="times">{hm(first?.dep)} <span>→ {hm(last?.arr) || '—'}</span></p>
		<div class="tile-foot">
			<p class="flex items-center gap-1">
				<b class="text-(--fg)">{fmtLei(data.amount_lei)} lei</b>
				<span class="opacity-50">·</span>
				<span class="pay-label">{m.t_pay_short()}</span>
			</p>
		</div>
	</div>
</div>

<style>
	.pay {
		--tile-accent: var(--color-accent-2);
		background:
			linear-gradient(
				150deg,
				color-mix(in oklab, var(--color-accent-2) 10%, transparent),
				transparent 60%
			),
			var(--surface);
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
	.pay-label {
		font-weight: 700;
		color: var(--color-accent-2);
	}
</style>
