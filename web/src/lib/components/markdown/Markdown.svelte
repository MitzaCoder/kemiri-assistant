<script lang="ts">
	import { toBlocks } from '#lib/markdown/parse';
	import CodeBlock from './CodeBlock.svelte';
	import Mermaid from './Mermaid.svelte';

	let {
		source,
		streaming = false,
		class: className = ''
	}: { source: string; streaming?: boolean; class?: string } = $props();

	const blocks = $derived(toBlocks(source, streaming));
</script>

<div class="md {className}" class:streaming>
	{#each blocks as block (block.key)}
		{#if block.kind === 'code'}
			{#if block.lang.trim().toLowerCase() === 'mermaid'}
				<Mermaid code={block.code} closed={block.closed} />
			{:else}
				<CodeBlock code={block.code} lang={block.lang} streaming={!block.closed} />
			{/if}
		{:else}
			<!-- Sanitized with DOMPurify in toBlocks(). -->
			<!-- eslint-disable-next-line svelte/no-at-html-tags -->
			{@html block.html}
		{/if}
	{/each}
</div>
