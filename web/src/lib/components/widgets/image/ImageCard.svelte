<script lang="ts">
	import { mediaUrl } from '#lib/media';
	import type { ImageCardData } from './image';

	/** An image the agent showed (`show_image`, a screenshot): opens full size in a tab of its own. */
	let { data }: { data: ImageCardData } = $props();

	const alt = $derived(data.caption || data.image.name);
</script>

<figure class="image-card">
	<a href={mediaUrl(data.image)} target="_blank" rel="noopener" title={data.image.name}>
		<img
			src={mediaUrl(data.image)}
			{alt}
			width={data.image.width}
			height={data.image.height}
			loading="lazy"
			decoding="async"
		/>
	</a>
	{#if data.caption}<figcaption>{data.caption}</figcaption>{/if}
</figure>

<style>
	.image-card {
		display: flex;
		flex-direction: column;
		gap: 0.4rem;
		max-width: 100%;
	}
	.image-card a {
		display: block;
		width: fit-content;
		max-width: 100%;
		overflow: hidden;
		border-radius: 1rem;
		border: 1px solid var(--border);
		background: var(--surface);
	}
	img {
		display: block;
		max-width: 100%;
		max-height: 32rem;
		width: auto;
		height: auto;
		object-fit: contain;
	}
	figcaption {
		font-size: 0.8rem;
		color: var(--fg-muted);
	}
</style>
