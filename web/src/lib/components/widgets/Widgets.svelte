<script lang="ts">
	import { tick, untrack, type Component } from 'svelte';
	import { ChevronsDownUp, ChevronsUpDown, ChevronUp, Maximize2 } from '@lucide/svelte';
	import { m } from '#lib/paraglide/messages.js';
	import type { WidgetData, WidgetType } from '#lib/widgets/protocol';
	import FuelStations from './fuel/FuelStations.svelte';
	import FuelTile from './fuel/FuelTile.svelte';
	import ArtifactCard from './artifact/ArtifactCard.svelte';
	import ArtifactTile from './artifact/ArtifactTile.svelte';
	import ImageCard from './image/ImageCard.svelte';
	import ImageTile from './image/ImageTile.svelte';
	import BoardTile from './train/BoardTile.svelte';
	import JourneysTile from './train/JourneysTile.svelte';
	import PaymentTile from './train/PaymentTile.svelte';
	import SeatsTile from './train/SeatsTile.svelte';
	import TicketTile from './train/TicketTile.svelte';
	import TimetableTile from './train/TimetableTile.svelte';
	import TrainBoard from './train/TrainBoard.svelte';
	import TrainJourneys from './train/TrainJourneys.svelte';
	import TrainPayment from './train/TrainPayment.svelte';
	import TrainSeats from './train/TrainSeats.svelte';
	import TrainTicket from './train/TrainTicket.svelte';
	import TrainTimetable from './train/TrainTimetable.svelte';
	import AlertsTile from './weather/AlertsTile.svelte';
	import ComfortTile from './weather/ComfortTile.svelte';
	import ForecastTile from './weather/ForecastTile.svelte';
	import NowTile from './weather/NowTile.svelte';
	import UvTile from './weather/UvTile.svelte';
	import WeatherAlerts from './weather/WeatherAlerts.svelte';
	import WeatherComfort from './weather/WeatherComfort.svelte';
	import WeatherForecast from './weather/WeatherForecast.svelte';
	import WeatherNow from './weather/WeatherNow.svelte';
	import WeatherUv from './weather/WeatherUv.svelte';

	let {
		widgets,
		collapsed = false,
		live = false
	}: {
		/** Cards a tool call produced (see `#lib/widgets/protocol`). */
		widgets: WidgetData[];
		/** Start folded into tiles. Only the first value counts; then the user decides. */
		collapsed?: boolean;
		/** The turn is still being written: an artifact's card opens its page then, not on a reload. */
		live?: boolean;
	} = $props();

	type Face = Component<{ data: never }>;
	// Each card validates nothing: the CLI that printed it owns the shape.
	// The tile is the card folded: the few facts worth a glance.
	const registry: Record<WidgetType, { card: Face; tile: Face }> = {
		'weather.now': { card: WeatherNow, tile: NowTile },
		'weather.forecast': { card: WeatherForecast, tile: ForecastTile },
		'weather.alerts': { card: WeatherAlerts, tile: AlertsTile },
		'weather.uv': { card: WeatherUv, tile: UvTile },
		'weather.comfort': { card: WeatherComfort, tile: ComfortTile },
		'train.journeys': { card: TrainJourneys, tile: JourneysTile },
		'train.board': { card: TrainBoard, tile: BoardTile },
		'train.timetable': { card: TrainTimetable, tile: TimetableTile },
		'train.seats': { card: TrainSeats, tile: SeatsTile },
		'train.ticket': { card: TrainTicket, tile: TicketTile },
		'train.payment': { card: TrainPayment, tile: PaymentTile },
		'fuel.stations': { card: FuelStations, tile: FuelTile },
		artifact: { card: ArtifactCard, tile: ArtifactTile },
		image: { card: ImageCard, tile: ImageTile }
	};

	const uid = $props.id();
	const startOpen = untrack(() => !collapsed);
	let open = $state<boolean[]>([]);
	const isOpen = (i: number) => open[i] ?? startOpen;
	const anyOpen = $derived(widgets.some((_, i) => isOpen(i)));

	/** Tiles per row for a run of n, at most max: rows as even as they can be (5 → 3 + 2). */
	const perRow = (n: number, max: number) => Math.ceil(n / Math.ceil(n / max));
	/** For each tile, how many tiles are in its run between unfolded cards. */
	const runs = $derived.by(() => {
		const length: number[] = [];
		let start = 0;
		for (let i = 0; i <= widgets.length; i++) {
			if (i < widgets.length && !isOpen(i)) continue;
			for (let j = start; j < i; j++) length[j] = i - start;
			start = i + 1;
		}
		return length;
	});

	let group: HTMLElement;
	const items: HTMLElement[] = [];
	/** Names the items for a view transition, only while one runs. */
	let morphing = $state(false);

	const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

	/** Fold or unfold cards, morphing each between tile and card where the browser can. */
	async function set(indices: number[], value: boolean, focus: HTMLElement | undefined) {
		const apply = async () => {
			for (const i of indices) open[i] = value;
			await tick();
		};
		if (!document.startViewTransition || reducedMotion()) {
			await apply();
		} else {
			morphing = true;
			await tick();
			document.documentElement.classList.add('widget-morph');
			await document.startViewTransition(apply).finished;
			document.documentElement.classList.remove('widget-morph');
			morphing = false;
		}
		// After the chat's follow-to-bottom has had its say.
		requestAnimationFrame(() => reveal(focus));
	}

	/** Scroll what the user just folded or unfolded into view, top first. */
	function reveal(el: HTMLElement | undefined) {
		if (!el) return;
		let port = el.parentElement;
		while (port && !/auto|scroll/.test(getComputedStyle(port).overflowY)) port = port.parentElement;
		const view = port?.getBoundingClientRect() ?? { top: 0, bottom: innerHeight };
		const box = el.getBoundingClientRect();
		const behavior = reducedMotion() ? 'instant' : 'smooth';
		if (box.top < view.top) el.scrollIntoView({ block: 'start', behavior });
		else if (box.bottom > view.bottom)
			el.scrollIntoView({ block: box.height > view.bottom - view.top ? 'start' : 'end', behavior });
	}
</script>

<div class="group my-3" bind:this={group}>
	{#if widgets.length > 1}
		<div class="mb-1.5 flex justify-end">
			<button
				type="button"
				class="fold-all"
				onclick={() =>
					set(
						widgets.map((_, i) => i),
						!anyOpen,
						group
					)}
			>
				{#if anyOpen}
					<ChevronsDownUp class="size-3.5" />{m.widgets_collapse_all()}
				{:else}
					<ChevronsUpDown class="size-3.5" />{m.widgets_expand_all()}
				{/if}
			</button>
		</div>
	{/if}

	<div class="tiles">
		{#each widgets as widget, i (i)}
			{@const face = registry[widget.type]}
			<div
				bind:this={items[i]}
				class="item animate-rise scroll-my-3"
				class:open={isOpen(i)}
				style:animation-delay="{i * 70}ms"
				style:--c2={perRow(runs[i] ?? 1, 2)}
				style:--c3={perRow(runs[i] ?? 1, 3)}
				style:--c4={perRow(runs[i] ?? 1, 4)}
				style:view-transition-name={morphing ? `widget-${uid}-${i}` : undefined}
				style:view-transition-class={morphing ? 'widget' : undefined}
			>
				{#if isOpen(i)}
					<button
						type="button"
						class="fold"
						onclick={() => set([i], false, items[i])}
						aria-label={m.widget_collapse()}
						title={m.widget_collapse()}
					>
						<ChevronUp class="size-3.5" />
					</button>
					<svelte:boundary onerror={(error) => console.error('Widget card failed', widget, error)}>
						{#if widget.type === 'artifact'}
							<ArtifactCard data={widget as never} {live} />
						{:else}
							<face.card data={widget as never} />
						{/if}
						{#snippet failed()}
							<p class="widget-card px-4 py-3 text-sm text-(--fg-muted)">{m.widget_failed()}</p>
						{/snippet}
					</svelte:boundary>
				{:else}
					<button
						type="button"
						class="unfold"
						onclick={() => set([i], true, items[i])}
						aria-expanded="false"
						title={m.widget_expand()}
					>
						<svelte:boundary
							onerror={(error) => console.error('Widget tile failed', widget, error)}
						>
							{#if widget.type === 'artifact'}
								<ArtifactTile data={widget as never} />
							{:else}
								<face.tile data={widget as never} />
							{/if}
							{#snippet failed()}
								<span class="widget-card block px-4 py-3 text-sm text-(--fg-muted)"
									>{m.widget_failed()}</span
								>
							{/snippet}
						</svelte:boundary>
						<span class="expand-icon" aria-hidden="true"><Maximize2 class="size-3" /></span>
					</button>
				{/if}
			</div>
		{/each}
	</div>
</div>

<style>
	/* Tiles share each row, up to two on a phone and four at full width, and
	   grow to fill it; an unfolded card takes a row of its own. */
	.group {
		container: widgets / inline-size;
	}
	.tiles {
		--gap: 0.625rem;
		display: flex;
		flex-wrap: wrap;
		gap: var(--gap);
	}
	.item {
		--cols: var(--c2);
		position: relative;
		/* Half a pixel short, so rounding never pushes the last tile of a row down. */
		flex: 1 1 calc((100% - (var(--cols) - 1) * var(--gap)) / var(--cols) - 0.5px);
		min-width: 0;
	}
	.item.open {
		flex-basis: 100%;
	}
	@container widgets (min-width: 29rem) {
		.item {
			--cols: var(--c3);
		}
	}
	@container widgets (min-width: 38rem) {
		.item {
			--cols: var(--c4);
		}
	}

	.unfold {
		/* Tiles lay themselves out by their own width. */
		container: tile / inline-size;
		position: relative;
		display: block;
		width: 100%;
		height: 100%;
		border-radius: 1.25rem;
		text-align: left;
		transition:
			transform 0.2s cubic-bezier(0.2, 0.8, 0.2, 1),
			box-shadow 0.2s;
	}
	.unfold:focus-visible {
		outline: 2px solid var(--color-accent-2);
		outline-offset: 2px;
	}
	.unfold:active {
		transform: scale(0.97);
	}
	.expand-icon {
		position: absolute;
		top: 0.6rem;
		right: 0.6rem;
		display: grid;
		place-items: center;
		width: 1.25rem;
		height: 1.25rem;
		border-radius: 999px;
		color: var(--fg-subtle);
		background: color-mix(in oklab, var(--fg) 7%, transparent);
		opacity: 0.8;
		transition:
			opacity 0.2s,
			color 0.2s;
	}
	/* Tiles on dark or colored ground (weather scenes, the station board). */
	.unfold:has(:global(.ink-light)) .expand-icon {
		color: rgb(255 255 255 / 0.85);
		background: rgb(255 255 255 / 0.16);
	}

	/* Collapses an unfolded card: a tab on its top edge. */
	.fold {
		position: absolute;
		top: 0;
		left: 50%;
		z-index: 2;
		display: grid;
		place-items: center;
		width: 2.5rem;
		height: 1.25rem;
		border: 1px solid var(--border);
		border-radius: 999px;
		color: var(--fg-subtle);
		background: var(--bg);
		box-shadow: 0 2px 8px -3px rgb(0 0 0 / 0.2);
		transform: translate(-50%, -50%);
		transition:
			opacity 0.2s,
			color 0.15s,
			border-color 0.15s;
	}
	.fold:hover {
		color: var(--fg);
		border-color: var(--border-strong);
	}
	.fold:focus-visible {
		outline: 2px solid var(--color-accent-2);
		outline-offset: 2px;
	}

	.fold-all {
		display: inline-flex;
		align-items: center;
		gap: 0.3rem;
		height: 1.5rem;
		padding: 0 0.55rem;
		border-radius: 999px;
		font-size: 0.72rem;
		font-weight: 600;
		color: var(--fg-subtle);
		transition:
			background 0.15s,
			color 0.15s;
	}
	.fold-all:hover {
		background: var(--surface-2);
		color: var(--fg);
	}

	/* With a mouse, controls wait for the pointer; on touch they stay visible. */
	@media (hover: hover) {
		.unfold:hover {
			transform: translateY(-2px);
			box-shadow: 0 14px 28px -18px rgb(76 29 149 / 0.45);
		}
		.expand-icon {
			opacity: 0;
		}
		.unfold:hover .expand-icon,
		.unfold:focus-visible .expand-icon {
			opacity: 1;
		}
		.fold {
			opacity: 0;
		}
		.item:hover .fold,
		.fold:focus-visible {
			opacity: 1;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.unfold,
		.unfold:hover,
		.unfold:active {
			transform: none;
		}
	}
</style>
