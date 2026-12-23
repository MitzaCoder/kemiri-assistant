<script lang="ts">
	import { Check, FileDown, Maximize2, TrainFront, Users } from '@lucide/svelte';
	import QrCode from '#lib/components/QrCode.svelte';
	import { mediaUrl } from '#lib/media';
	import { m } from '#lib/paraglide/messages.js';
	import RankBadge from './RankBadge.svelte';
	import TicketCodes from './TicketCodes.svelte';
	import {
		fmtDate,
		fmtLei,
		hm,
		localMillis,
		ticketCodes,
		type TicketCard,
		type TicketStage
	} from './train';

	/**
	 * An order as a boarding pass. Nothing is ordered or paid from here; a paid
	 * one shows the codes the conductor scans, full screen, and its PDF.
	 */
	let { data }: { data: TicketCard } = $props();

	const codes = $derived(
		data.stage === 'paid'
			? ticketCodes(data, { extra: m.t_code_extra(), reservation: m.t_code_reservation() })
			: []
	);
	let showing = $state<number>();

	/** Moves the full-screen codes to the page's body, clear of the chat's scrolling and transforms. */
	function portal(node: HTMLElement) {
		document.body.appendChild(node);
		return { destroy: () => node.remove() };
	}

	const first = $derived(data.legs[0]);
	const last = $derived(data.legs.at(-1));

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
	const steps = [m.t_step_cart, m.t_step_reserved, m.t_step_paid];
	const step = $derived(
		({ draft: 0, held: 1, released: 1, paying: 1, paid: 2, canceled: 1 } as const)[data.stage]
	);
	const amount = $derived(data.amount_lei ?? data.fare_total_lei);
</script>

<article class="ticket" data-stage={data.stage}>
	<div class="main">
		<header class="flex items-center justify-between gap-2">
			<span class="flex items-center gap-1.5 text-xs font-semibold text-(--fg-subtle)">
				<TrainFront class="size-3.5" />Interregional Călători
			</span>
			{#if data.order_id}<span class="font-mono text-[0.68rem] text-(--fg-subtle)"
					>#{data.order_id}</span
				>{/if}
		</header>

		<div class="route">
			<div class="min-w-0">
				<p class="big">{hm(first?.dep)}</p>
				<p class="place">{data.from}</p>
			</div>
			<div class="line" aria-hidden="true"><i></i><TrainFront class="size-4" /><i></i></div>
			<div class="min-w-0 text-right">
				<p class="big">{hm(last?.arr) || '—'}</p>
				<p class="place">{data.to}</p>
			</div>
		</div>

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
			{#if first?.class}
				<div>
					<span>{m.t_class()}</span>
					<b>{first.class}</b>
				</div>
			{/if}
			<div>
				<span>{m.t_seats()}</span>
				<b class="font-mono">{data.legs.flatMap((l) => l.seats ?? []).join(' · ') || '—'}</b>
			</div>
		</div>

		{#if data.passengers.length}
			<ul class="people">
				<Users class="size-3.5 shrink-0 text-(--fg-subtle)" />
				{#each data.passengers as p, i (i)}
					<li>
						{p.name}
						{#if p.discount && p.discount !== 'intreg'}<small class="ml-1">· {p.discount}</small
							>{/if}
						{#if p.serial}<small class="ml-1 font-mono">· {p.serial}</small>{/if}
					</li>
				{/each}
			</ul>
		{/if}

		<ol class="steps">
			{#each steps as label, i (i)}
				<li
					class:done={i < step || data.stage === 'paid'}
					class:now={i === step && data.stage !== 'paid'}
				>
					<i
						>{#if i < step || data.stage === 'paid'}<Check class="size-2.5" />{/if}</i
					>{label()}
				</li>
			{/each}
		</ol>
	</div>

	<div class="stub">
		<span class="stamp">{stampLabel[data.stage]()}</span>
		{#if amount !== undefined}
			<p class="amount">{fmtLei(amount)}<small>lei</small></p>
			<p class="amount-note">{data.amount_lei !== undefined ? m.t_total() : m.t_fares_only()}</p>
		{/if}
		{#if data.stage === 'held' && data.hold_until}
			<p class="hold" class:gone={holdLeft <= 0}>{holdText}</p>
		{/if}
		{#if codes.length}
			<button
				type="button"
				class="code"
				onclick={() => (showing = 0)}
				title={m.t_codes_show()}
				aria-label={m.t_codes_show()}
			>
				<QrCode value={codes[0].qr} label={codes[0].title} class="size-full" />
			</button>
			<button type="button" class="show" onclick={() => (showing = 0)}>
				<Maximize2 class="inline size-3" />{m.t_codes_show()}
			</button>
		{/if}
		{#if data.pdf}
			<a class="show" href={mediaUrl(data.pdf, true)} download={data.pdf.name}>
				<FileDown class="inline size-3" />{m.t_pdf()}
			</a>
		{/if}
	</div>
</article>

{#if showing !== undefined}
	<div use:portal>
		<TicketCodes
			{codes}
			start={showing}
			route="{data.from} → {data.to}"
			onclose={() => (showing = undefined)}
		/>
	</div>
{/if}

<style>
	.ticket {
		--stage: var(--color-accent-2);
		position: relative;
		display: grid;
		grid-template-columns: minmax(0, 1fr) 8.5rem;
		border-radius: 1.25rem;
		background: var(--surface);
		border: 1px solid var(--border);
		box-shadow: 0 14px 32px -20px rgb(76 29 149 / 0.4);
		/* Notches where the stub tears off. */
		-webkit-mask:
			radial-gradient(circle 9px at calc(100% - 8.5rem) 0, transparent 98%, black) top / 100% 51%
				no-repeat,
			radial-gradient(circle 9px at calc(100% - 8.5rem) 100%, transparent 98%, black) bottom / 100%
				51% no-repeat;
		mask:
			radial-gradient(circle 9px at calc(100% - 8.5rem) 0, transparent 98%, black) top / 100% 51%
				no-repeat,
			radial-gradient(circle 9px at calc(100% - 8.5rem) 100%, transparent 98%, black) bottom / 100%
				51% no-repeat;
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
	.main {
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
		padding: 0.9rem 1rem 0.9rem 1.1rem;
		background: linear-gradient(
			120deg,
			color-mix(in oklab, var(--stage) 7%, transparent),
			transparent 55%
		);
	}
	.route {
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(3rem, 6rem) minmax(0, 1fr);
		align-items: center;
		gap: 0.6rem;
	}
	.big {
		font-size: 1.6rem;
		font-weight: 700;
		line-height: 1;
		letter-spacing: -0.02em;
		font-variant-numeric: tabular-nums;
	}
	.place {
		margin-top: 0.2rem;
		font-size: 0.78rem;
		color: var(--fg-muted);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.line {
		display: flex;
		align-items: center;
		gap: 0.3rem;
		color: var(--stage);
	}
	.line i {
		flex: 1;
		height: 2px;
		background: repeating-linear-gradient(90deg, currentColor 0 4px, transparent 4px 7px);
		opacity: 0.6;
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
	.people {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.35rem 0.75rem;
		font-size: 0.8rem;
	}
	.people small {
		color: var(--fg-subtle);
	}
	.steps {
		display: flex;
		gap: 0.25rem;
		font-size: 0.68rem;
		font-weight: 600;
		color: var(--fg-subtle);
	}
	.steps li {
		display: flex;
		flex: 1;
		align-items: center;
		gap: 0.3rem;
		padding-top: 0.45rem;
		border-top: 2px solid var(--border);
	}
	.steps li.done {
		border-color: var(--stage);
		color: var(--fg-muted);
	}
	.steps li.now {
		border-color: var(--stage);
		color: var(--fg);
	}
	.steps i {
		display: grid;
		place-items: center;
		width: 0.85rem;
		height: 0.85rem;
		border-radius: 50%;
		border: 1.5px solid currentColor;
		color: inherit;
	}
	.steps li.done i {
		color: white;
		background: var(--stage);
		border-color: var(--stage);
	}
	.stub {
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 0.3rem;
		padding: 0.9rem 0.6rem;
		border-left: 2px dashed var(--border-strong);
		background: color-mix(in oklab, var(--stage) 6%, var(--surface-2));
		text-align: center;
	}
	.stamp {
		padding: 0.2rem 0.55rem;
		border: 2px solid var(--stage);
		border-radius: 0.4rem;
		font-size: 0.64rem;
		font-weight: 800;
		letter-spacing: 0.09em;
		text-transform: uppercase;
		color: var(--stage);
		transform: rotate(-6deg);
	}
	.amount {
		margin-top: 0.35rem;
		font-size: 1.35rem;
		font-weight: 750;
		font-variant-numeric: tabular-nums;
		line-height: 1;
	}
	.amount small {
		margin-left: 0.2rem;
		font-size: 0.7rem;
		font-weight: 600;
		color: var(--fg-subtle);
	}
	.amount-note {
		font-size: 0.62rem;
		color: var(--fg-subtle);
	}
	.hold {
		margin-top: 0.2rem;
		font-size: 0.7rem;
		font-weight: 700;
		color: var(--warning);
		font-variant-numeric: tabular-nums;
	}
	.hold.gone {
		color: var(--fg-subtle);
	}
	.code {
		margin-top: 0.4rem;
		width: 5.5rem;
		height: 5.5rem;
		padding: 0.15rem;
		border-radius: 0.5rem;
		background: #fff;
		box-shadow: 0 0 0 1px var(--border);
	}
	/* Inline, so a label that wraps keeps its icon at its start and stays centered. */
	.show {
		display: inline-block;
		max-width: 100%;
		font-size: 0.66rem;
		font-weight: 650;
		line-height: 1.35;
		text-align: center;
		color: var(--color-accent-2);
	}
	.show :global(svg) {
		margin-right: 0.25rem;
		vertical-align: -0.15em;
	}
	.show:hover {
		text-decoration: underline;
	}
	@media (max-width: 460px) {
		.ticket {
			grid-template-columns: 1fr;
			-webkit-mask: none;
			mask: none;
		}
		.stub {
			flex-direction: row;
			flex-wrap: wrap;
			border-left: none;
			border-top: 2px dashed var(--border-strong);
		}
		.amount {
			margin-top: 0;
		}
	}
</style>
