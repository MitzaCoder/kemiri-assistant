<script lang="ts">
	import { Clock, MapPin, ShieldCheck, TriangleAlert } from '@lucide/svelte';
	import { m } from '#lib/paraglide/messages.js';
	import type { AlertItem, AlertsCard } from './weather';

	let { data }: { data: AlertsCard } = $props();

	const RANK = { info: 0, yellow: 1, orange: 2, red: 3 } as const;
	/** Most severe first; nowcasting wins ties, being the more immediate. */
	const alerts = $derived(
		[...data.nowcasting, ...data.general]
			.map((a, i) => ({ ...a, live: i < data.nowcasting.length }))
			.sort((a, b) => RANK[b.level] - RANK[a.level])
	);
	const top = $derived(alerts[0]);
	const levelLabel = (level: AlertItem['level']) =>
		({
			info: m.w_level_info,
			yellow: m.w_level_yellow,
			orange: m.w_level_orange,
			red: m.w_level_red
		})[level]();
	const meaningful = (s: string | undefined) => !!s && !/^conform textului/i.test(s);
</script>

{#if top}
	<div class="widget-tile alerts" data-level={top.level}>
		<div class="tile-main">
			<p class="tile-label">
				<TriangleAlert /><span>{m.w_alerts_short()}</span>
				{#if data.nowcasting.length}<i class="live" title={m.w_live()}></i>{/if}
			</p>
			<div class="flex items-center gap-2">
				<span class="tile-hero count">{alerts.length}</span>
				<span class="level">{levelLabel(top.level)}</span>
			</div>
			<div class="tile-foot tile-narrow">
				{#if meaningful(top.phenomena)}<p class="clamp">{top.phenomena}</p>{/if}
			</div>
		</div>

		<ol class="tile-side">
			{#each alerts.slice(0, 3) as a, i (i)}
				<li data-level={a.level}>
					<p class="phen">
						<i class="dot"></i><span
							>{meaningful(a.phenomena) ? a.phenomena : levelLabel(a.level)}</span
						>
					</p>
					{#if meaningful(a.zone)}
						<p class="zone"><MapPin class="size-3 shrink-0" /><span>{a.zone}</span></p>
					{/if}
					{#if meaningful(a.interval)}
						<p class="zone"><Clock class="size-3 shrink-0" /><span>{a.interval}</span></p>
					{/if}
					{#if alerts.length === 1 && a.body?.[0]}
						<p class="body">{a.body[0]}</p>
					{/if}
				</li>
			{/each}
		</ol>
	</div>
{:else}
	<div class="widget-tile calm">
		<div class="tile-main">
			<p class="tile-label"><ShieldCheck /><span>{m.w_alerts_short()}</span></p>
			<span class="ok"><ShieldCheck class="size-5" /></span>
			<div class="tile-foot tile-narrow">
				<p class="clamp">{m.w_no_alerts()}</p>
			</div>
		</div>
		<div class="tile-side justify-center">
			<p class="text-sm font-semibold">{m.w_no_alerts()}</p>
			<p class="text-xs text-(--fg-subtle)">{m.w_no_nowcasting()}</p>
		</div>
	</div>
{/if}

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
	.alerts {
		--tile-accent: var(--level);
		border-color: color-mix(in oklab, var(--level) 30%, transparent);
		background: linear-gradient(
			160deg,
			color-mix(in oklab, var(--level) 16%, var(--surface)),
			color-mix(in oklab, var(--level) 4%, var(--surface)) 75%
		);
	}
	.count {
		font-weight: 600;
		color: color-mix(in oklab, var(--level) 75%, var(--fg));
	}
	.level {
		padding: 0.1rem 0.45rem;
		border-radius: 999px;
		font-size: 0.6rem;
		font-weight: 750;
		letter-spacing: 0.05em;
		text-transform: uppercase;
		white-space: nowrap;
		color: color-mix(in oklab, var(--level) 70%, black);
		background: color-mix(in oklab, var(--level) 85%, white);
	}
	.live {
		flex-shrink: 0;
		width: 0.45rem;
		height: 0.45rem;
		border-radius: 50%;
		background: var(--danger);
		animation: beacon 1.2s ease-in-out infinite;
	}
	.alerts .clamp {
		color: var(--fg-muted);
	}
	.alerts .tile-side {
		gap: 0.45rem;
		/* Clear of the expand icon. */
		padding-top: 1.1rem;
	}
	.tile-side li {
		min-width: 0;
	}
	.phen,
	.zone {
		display: flex;
		align-items: center;
		gap: 0.4rem;
		min-width: 0;
	}
	.phen span,
	.zone span {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.phen {
		font-size: 0.76rem;
		font-weight: 600;
	}
	.phen span::first-letter {
		text-transform: uppercase;
	}
	.zone {
		margin-left: 0.85rem;
		font-size: 0.68rem;
		color: var(--fg-subtle);
		gap: 0.25rem;
	}
	.body {
		display: -webkit-box;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		overflow: hidden;
		margin: 0.3rem 0 0 0.85rem;
		font-size: 0.7rem;
		line-height: 1.4;
		color: var(--fg-muted);
	}
	.dot {
		flex-shrink: 0;
		width: 0.45rem;
		height: 0.45rem;
		border-radius: 50%;
		background: var(--level);
		box-shadow: 0 0 6px var(--level);
	}
	.calm {
		--tile-accent: var(--success);
	}
	.ok {
		display: grid;
		place-items: center;
		width: 2.25rem;
		height: 2.25rem;
		margin-top: 0.15rem;
		border-radius: 999px;
		color: var(--success);
		background: color-mix(in oklab, var(--success) 13%, transparent);
		box-shadow: 0 0 0 4px color-mix(in oklab, var(--success) 6%, transparent);
	}
	@keyframes beacon {
		50% {
			opacity: 0.35;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.live {
			animation: none;
		}
	}
</style>
