<script lang="ts">
	import Badge from './Badge.svelte';
	import Link from './Link.svelte';
	import { image as imageSrc } from '../runtime/index';
	import type { Place } from './types';

	interface Props {
		place: Place;
		/** Jump to it on the map. */
		onshow?: (place: Place) => void;
		class?: string;
	}

	let { place, onshow, class: className = '' }: Props = $props();
</script>

<article class="kemiri-assistant-card p-3 {className}">
	{#if place.image}
		<img
			src={imageSrc(place.image)}
			alt=""
			loading="lazy"
			class="border-line mb-2.5 h-36 w-full rounded-xl border object-cover"
		/>
	{/if}
	<div class="flex items-start gap-2">
		<div class="min-w-0 flex-1">
			<div class="flex flex-wrap items-center gap-1.5">
				<h3 class="text-fg text-sm font-semibold">{place.name}</h3>
				{#if place.kind}<Badge tone="accent">{place.kind}</Badge>{/if}
			</div>
			{#if place.address}
				<p class="text-subtle mt-0.5 text-xs">{place.address}</p>
			{/if}
			{#if place.hours}
				<p class="kemiri-assistant-num text-muted mt-0.5 text-xs">{place.hours}</p>
			{/if}
			{#if place.note}
				<p class="text-fg mt-1 text-[0.8125rem] leading-snug">{place.note}</p>
			{/if}
			{#if place.tags?.length}
				<div class="mt-1.5 flex flex-wrap gap-1">
					{#each place.tags as tag (tag)}
						<Badge>{tag}</Badge>
					{/each}
				</div>
			{/if}
			{#if place.url}
				<div class="mt-1.5 text-xs">
					<Link href={place.url}>{place.url.replace(/^https?:\/\//, '').split('/')[0]}</Link>
				</div>
			{/if}
		</div>
		<div class="flex shrink-0 flex-col items-end gap-1">
			{#if onshow && place.lat !== undefined && place.lon !== undefined}
				<button
					type="button"
					class="border-line text-muted hover:bg-surface-2 hover:text-fg rounded-lg border px-2 py-1 text-[0.6875rem]"
					onclick={() => onshow(place)}
				>
					Map
				</button>
			{/if}
		</div>
	</div>
</article>
