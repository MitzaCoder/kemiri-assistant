<script lang="ts">
	import { Image } from '@lucide/svelte';
	import { mediaUrl } from '#lib/media';
	import type { ImageCardData } from './image';

	/** An image card folded: a thumbnail and its caption. */
	let { data }: { data: ImageCardData } = $props();
</script>

<div class="widget-tile image-tile">
	<img src={mediaUrl(data.image)} alt="" loading="lazy" decoding="async" />
	<div class="tile-main">
		<p class="tile-label"><Image /><span>{data.caption || data.image.name}</span></p>
	</div>
</div>

<style>
	.image-tile {
		flex-direction: row;
		align-items: center;
		gap: 0.6rem;
	}
	img {
		width: 2.5rem;
		height: 2.5rem;
		flex-shrink: 0;
		object-fit: cover;
		border-radius: 0.5rem;
		border: 1px solid var(--border);
	}
</style>
