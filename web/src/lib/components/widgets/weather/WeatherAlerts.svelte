<script lang="ts">
	import { ChevronRight, Globe, MapPin, ShieldCheck, TriangleAlert } from '@lucide/svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime';
	import { localTime, relativeTime, type AlertItem, type AlertsCard } from './weather';

	let { data }: { data: AlertsCard } = $props();

	const alerts = $derived([
		...data.nowcasting.map((a) => ({ ...a, live: true })),
		...data.general.map((a) => ({ ...a, live: false }))
	]);
	const calm = $derived(alerts.length === 0 && !data.errors?.length);
	const ma = $derived(data.meteoalarm);

	const levelLabel = (level: AlertItem['level']) =>
		({
			info: m.w_level_info,
			yellow: m.w_level_yellow,
			orange: m.w_level_orange,
			red: m.w_level_red
		})[level]();

	const when = (iso: string) =>
		new Intl.DateTimeFormat(getLocale(), {
			day: 'numeric',
			month: 'short',
			hour: '2-digit',
			minute: '2-digit'
		}).format(localTime(iso));

	function timeline(a: AlertItem) {
		if (!a.from || !a.until) return undefined;
		const now = Date.now();
		const from = localTime(a.from);
		const until = localTime(a.until);
		const progress = Math.min(1, Math.max(0, (now - from) / Math.max(until - from, 1)));
		const status =
			now < from
				? m.w_starts({ when: relativeTime(a.from) })
				: now > until
					? m.w_ended()
					: m.w_ends({ when: relativeTime(a.until) });
		return { progress, status, active: now >= from && now <= until };
	}

	/** ANM writes "conform textului" (as in the text) when a field is only in the message. */
	const meaningful = (s: string | undefined) => !!s && !/^conform textului/i.test(s);
</script>

{#if calm}
	<article class="widget-card calm">
		<span class="ok"><ShieldCheck class="size-4" /></span>
		<div class="min-w-0 flex-1">
			<p class="text-sm font-semibold">{m.w_no_alerts()}</p>
			<p class="text-xs text-(--fg-subtle)">{m.w_no_nowcasting()}</p>
		</div>
		{#if ma && !ma.error}
			{@render counts()}
		{/if}
	</article>
{:else}
	<article class="widget-card">
		<header class="flex items-center justify-between gap-3 px-4 pt-3.5 pb-2.5">
			<div class="flex items-center gap-2">
				<span class="widget-icon warn"><TriangleAlert class="size-3.5" /></span>
				<h3 class="text-sm font-semibold">{m.w_alerts_title()}</h3>
				{#if alerts.length}<span class="count">{alerts.length}</span>{/if}
			</div>
			{#if ma && !ma.error}
				{@render counts()}
			{/if}
		</header>

		<div class="flex flex-col gap-2 px-2.5 pb-2.5">
			{#each alerts as a, i (i)}
				{@const t = timeline(a)}
				<section class="alert" data-level={a.level} style:animation-delay="{i * 60}ms">
					<div class="flex flex-wrap items-center gap-1.5">
						<span class="level">{levelLabel(a.level)}</span>
						<span class="text-xs font-medium text-(--fg-muted)">{a.kind}</span>
						{#if a.live}<span class="live"><i></i>{m.w_live()}</span>{/if}
					</div>
					{#if meaningful(a.phenomena)}
						<p class="phen">{a.phenomena}</p>
					{/if}
					{#if meaningful(a.zone)}
						<p class="zone"><MapPin class="mt-0.5 size-3 shrink-0" /><span>{a.zone}</span></p>
					{/if}
					{#if meaningful(a.interval)}
						<p class="text-xs text-(--fg-muted)">{a.interval}</p>
					{/if}
					{#if t && a.from && a.until}
						<div class="timeline">
							<span>{when(a.from)}</span>
							<span class="track"
								><i style:width="{t.progress * 100}%" class:active={t.active}></i></span
							>
							<span>{when(a.until)}</span>
						</div>
						<p class="status">{t.status}</p>
					{/if}
					{#if a.body?.length}
						<details>
							<summary><ChevronRight class="chev size-3.5" />{m.w_full_text()}</summary>
							{#each a.body as paragraph, pi (pi)}
								<p>{paragraph}</p>
							{/each}
						</details>
					{/if}
				</section>
			{/each}
			{#each data.errors ?? [] as error, i (i)}
				<p class="px-2 text-xs text-(--warning)">⚠ {error}</p>
			{/each}
		</div>

		{#if ma?.entries.length}
			<details class="ma px-4 pb-3">
				<summary><ChevronRight class="chev size-3.5" /><Globe class="size-3.5" />MeteoAlarm</summary
				>
				<ul>
					{#each ma.entries as e, i (i)}
						<li data-level={['info', 'info', 'yellow', 'orange', 'red'][e.level] ?? 'info'}>
							<i></i>
							<span class="min-w-0 flex-1 truncate">{e.areas.join(', ')}</span>
							<span class="shrink-0 text-(--fg-subtle)">{e.severity}</span>
						</li>
					{/each}
				</ul>
			</details>
		{/if}
	</article>
{/if}

{#snippet counts()}
	<span class="counts" title="MeteoAlarm">
		<Globe class="size-3 text-(--fg-subtle)" />
		<b data-level="yellow">{ma!.yellow}</b>
		<b data-level="orange">{ma!.orange}</b>
		<b data-level="red">{ma!.red}</b>
	</span>
{/snippet}

<style>
	[data-level='info'] {
		--level: #0ea5e9;
	}
	[data-level='yellow'] {
		--level: #eab308;
	}
	[data-level='orange'] {
		--level: #f97316;
	}
	[data-level='red'] {
		--level: #ef4444;
	}

	.calm {
		display: flex;
		align-items: center;
		gap: 0.75rem;
		padding: 0.7rem 1rem;
		border-radius: 1.1rem;
	}
	.ok {
		display: grid;
		place-items: center;
		width: 2rem;
		height: 2rem;
		border-radius: 999px;
		color: var(--success);
		background: color-mix(in oklab, var(--success) 13%, transparent);
		box-shadow: 0 0 0 4px color-mix(in oklab, var(--success) 6%, transparent);
	}
	.warn {
		color: var(--warning) !important;
		background: color-mix(in oklab, var(--warning) 14%, transparent) !important;
	}
	.count {
		display: grid;
		place-items: center;
		min-width: 1.25rem;
		height: 1.25rem;
		padding: 0 0.3rem;
		border-radius: 999px;
		font-size: 0.68rem;
		font-weight: 700;
		background: var(--surface-2);
		color: var(--fg-muted);
	}
	.counts {
		display: inline-flex;
		align-items: center;
		gap: 0.3rem;
	}
	.counts b {
		display: grid;
		place-items: center;
		min-width: 1.35rem;
		height: 1.35rem;
		padding: 0 0.3rem;
		border-radius: 0.45rem;
		font-size: 0.7rem;
		font-weight: 700;
		color: color-mix(in oklab, var(--level) 75%, var(--fg));
		background: color-mix(in oklab, var(--level) 16%, transparent);
	}
	.alert {
		position: relative;
		display: flex;
		flex-direction: column;
		gap: 0.3rem;
		padding: 0.7rem 0.85rem 0.75rem 1.05rem;
		border-radius: 1rem;
		background: linear-gradient(
			100deg,
			color-mix(in oklab, var(--level) 13%, transparent),
			color-mix(in oklab, var(--level) 4%, transparent) 70%
		);
		border: 1px solid color-mix(in oklab, var(--level) 24%, transparent);
		animation: var(--animate-rise);
		overflow: hidden;
	}
	.alert::before {
		content: '';
		position: absolute;
		left: 0;
		top: 0;
		bottom: 0;
		width: 4px;
		background: var(--level);
		box-shadow: 0 0 14px 1px var(--level);
	}
	.alert[data-level='red']::before {
		animation: beacon 1.8s ease-in-out infinite;
	}
	.level {
		padding: 0.1rem 0.5rem;
		border-radius: 999px;
		font-size: 0.66rem;
		font-weight: 750;
		letter-spacing: 0.05em;
		text-transform: uppercase;
		color: color-mix(in oklab, var(--level) 70%, black);
		background: color-mix(in oklab, var(--level) 85%, white);
	}
	.live {
		display: inline-flex;
		align-items: center;
		gap: 0.3rem;
		font-size: 0.66rem;
		font-weight: 700;
		letter-spacing: 0.05em;
		text-transform: uppercase;
		color: var(--danger);
	}
	.live i {
		width: 0.45rem;
		height: 0.45rem;
		border-radius: 50%;
		background: currentColor;
		animation: beacon 1.2s ease-in-out infinite;
	}
	.phen {
		font-size: 0.92rem;
		font-weight: 600;
		line-height: 1.35;
	}
	.phen::first-letter {
		text-transform: uppercase;
	}
	.zone {
		display: flex;
		gap: 0.35rem;
		font-size: 0.78rem;
		color: var(--fg-muted);
	}
	.timeline {
		display: grid;
		grid-template-columns: auto 1fr auto;
		align-items: center;
		gap: 0.5rem;
		margin-top: 0.25rem;
		font-size: 0.68rem;
		color: var(--fg-subtle);
		font-variant-numeric: tabular-nums;
	}
	.track {
		height: 4px;
		border-radius: 999px;
		background: color-mix(in oklab, var(--fg) 10%, transparent);
		overflow: hidden;
	}
	.track i {
		display: block;
		height: 100%;
		border-radius: inherit;
		background: color-mix(in oklab, var(--level) 55%, var(--fg-subtle));
	}
	.track i.active {
		background: var(--level);
		box-shadow: 0 0 8px var(--level);
	}
	.status {
		font-size: 0.72rem;
		font-weight: 600;
		color: color-mix(in oklab, var(--level) 60%, var(--fg));
	}
	details summary {
		display: inline-flex;
		align-items: center;
		gap: 0.3rem;
		margin-top: 0.2rem;
		font-size: 0.75rem;
		font-weight: 600;
		color: var(--fg-muted);
		cursor: pointer;
		list-style: none;
		user-select: none;
	}
	details summary::-webkit-details-marker {
		display: none;
	}
	details :global(.chev) {
		transition: transform 0.15s;
	}
	details[open] :global(.chev) {
		transform: rotate(90deg);
	}
	.alert details p {
		margin-top: 0.45rem;
		font-size: 0.8rem;
		line-height: 1.55;
		color: var(--fg-muted);
	}
	.ma ul {
		margin-top: 0.5rem;
		display: flex;
		flex-direction: column;
		gap: 0.25rem;
		max-height: 14rem;
		overflow-y: auto;
	}
	.ma li {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		font-size: 0.75rem;
	}
	.ma li i {
		width: 0.5rem;
		height: 0.5rem;
		border-radius: 50%;
		flex-shrink: 0;
		background: var(--level);
	}
	@keyframes beacon {
		50% {
			opacity: 0.35;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.alert::before,
		.live i {
			animation: none;
		}
	}
</style>
