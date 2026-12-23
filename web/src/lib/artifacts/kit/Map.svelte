<script lang="ts">
	import { untrack } from 'svelte';
	import { clamp } from './format';
	import type { MapMarker } from './types';

	interface Props {
		markers: MapMarker[];
		/** Initial centre: `[lat, lon]`, or the first marker. */
		center?: [number, number];
		zoom?: number;
		/** `{z}`/`{x}`/`{y}` are replaced; defaults to the app's cached OSM tiles. */
		tileUrl?: string;
		height?: number;
		activeId?: string;
		onselect?: (id: string) => void;
		class?: string;
	}

	let {
		markers,
		center,
		zoom = 13,
		tileUrl = '/api/apps/artifacts/tiles/{z}/{x}/{y}.png',
		height = 320,
		activeId,
		onselect,
		class: className = ''
	}: Props = $props();

	const initial = untrack(() => ({ center, markers, zoom, height }));
	const first =
		initial.center ??
		(initial.markers[0] ? [initial.markers[0].lat, initial.markers[0].lon] : [50.087, 14.42]);
	const view = $state({ lat: first[0], lon: first[1], zoom: initial.zoom });
	let width = $state(0);
	let heightPx = $state(initial.height);

	const TILE = 256;
	const MIN_ZOOM = 2;
	const MAX_ZOOM = 18;

	function lonToX(lon: number, zoom: number): number {
		return ((lon + 180) / 360) * 2 ** zoom;
	}

	function latToY(lat: number, zoom: number): number {
		const sin = Math.sin((clamp(lat, -85.05, 85.05) * Math.PI) / 180);
		return (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * 2 ** zoom;
	}

	function xToLon(x: number, zoom: number): number {
		return (x / 2 ** zoom) * 360 - 180;
	}

	function yToLat(y: number, zoom: number): number {
		const n = Math.PI - (2 * Math.PI * y) / 2 ** zoom;
		return (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
	}

	const scale = $derived(2 ** view.zoom);
	const centerX = $derived(lonToX(view.lon, view.zoom));
	const centerY = $derived(latToY(view.lat, view.zoom));
	const left = $derived(centerX - width / (2 * TILE));
	const top = $derived(centerY - heightPx / (2 * TILE));

	const tiles = $derived.by(() => {
		if (!width || !heightPx) return [];
		const minX = Math.floor(left);
		const maxX = Math.ceil(left + width / TILE) - 1;
		const minY = Math.max(0, Math.floor(top));
		const maxY = Math.min(scale - 1, Math.ceil(top + heightPx / TILE) - 1);
		const out: { key: string; url: string; x: number; y: number }[] = [];
		for (let x = minX; x <= maxX; x += 1) {
			for (let y = minY; y <= maxY; y += 1) {
				const wrapped = ((x % scale) + scale) % scale;
				out.push({
					key: `${x}:${y}`,
					url: tileUrl
						.replace('{z}', String(view.zoom))
						.replace('{x}', String(wrapped))
						.replace('{y}', String(y)),
					x: (x - left) * TILE,
					y: (y - top) * TILE
				});
			}
		}
		return out;
	});

	const pinned = $derived(
		markers.map((marker) => ({
			...marker,
			x: (lonToX(marker.lon, view.zoom) - left) * TILE,
			y: (latToY(marker.lat, view.zoom) - top) * TILE
		}))
	);

	let dragging = false;
	let startX = 0;
	let startY = 0;
	let startCenterX = 0;
	let startCenterY = 0;

	function pointerdown(event: PointerEvent) {
		dragging = true;
		startX = event.clientX;
		startY = event.clientY;
		startCenterX = centerX;
		startCenterY = centerY;
		(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
	}

	function pointermove(event: PointerEvent) {
		if (!dragging) return;
		const nextX = startCenterX - (event.clientX - startX) / TILE;
		const nextY = clamp(startCenterY - (event.clientY - startY) / TILE, 0, scale);
		view.lon = xToLon(nextX, view.zoom);
		view.lat = yToLat(nextY, view.zoom);
	}

	function pointerup() {
		dragging = false;
	}

	function zoomBy(delta: number) {
		view.zoom = clamp(view.zoom + delta, MIN_ZOOM, MAX_ZOOM);
	}
</script>

<div
	class="kemiri-assistant-card relative overflow-hidden {className}"
	bind:clientWidth={width}
	bind:clientHeight={heightPx}
	style="height: {height}px"
>
	<div
		class="absolute inset-0 cursor-grab touch-none active:cursor-grabbing"
		role="application"
		aria-label="Map"
		onpointerdown={pointerdown}
		onpointermove={pointermove}
		onpointerup={pointerup}
		onpointercancel={pointerup}
	>
		{#each tiles as tile (tile.key)}
			<img
				src={tile.url}
				alt=""
				width={TILE}
				height={TILE}
				loading="lazy"
				draggable={false}
				class="pointer-events-none absolute select-none"
				style="left: {tile.x}px; top: {tile.y}px"
			/>
		{/each}

		{#each pinned as marker (marker.id)}
			{#if marker.x > -40 && marker.x < width + 40 && marker.y > -40 && marker.y < heightPx + 40}
				<button
					type="button"
					class="absolute -translate-x-1/2 -translate-y-full"
					style="left: {marker.x}px; top: {marker.y}px"
					title={marker.title ?? marker.id}
					onpointerdown={(event) => event.stopPropagation()}
					onclick={() => onselect?.(marker.id)}
				>
					<span
						class="block rounded-full border-2 border-white px-1.5 py-0.5 text-[0.6875rem] font-semibold text-white shadow-md {marker.id ===
						activeId
							? 'bg-accent-3'
							: 'bg-accent-2'}"
					>
						{marker.title ?? '•'}
					</span>
				</button>
			{/if}
		{/each}
	</div>

	<div
		class="border-line bg-bg/90 absolute top-2 right-2 flex flex-col overflow-hidden rounded-xl border backdrop-blur"
	>
		<button
			type="button"
			class="text-fg hover:bg-surface-2 grid h-8 w-8 place-items-center text-lg"
			aria-label="Zoom in"
			onclick={() => zoomBy(1)}>+</button
		>
		<button
			type="button"
			class="border-line text-fg hover:bg-surface-2 grid h-8 w-8 place-items-center border-t text-lg"
			aria-label="Zoom out"
			onclick={() => zoomBy(-1)}>−</button
		>
	</div>

	<p class="text-subtle absolute bottom-1 left-2 text-[0.625rem]">© OpenStreetMap</p>
</div>
