<script lang="ts">
	import Markdown from '#lib/components/markdown/Markdown.svelte';
	import sample from './sample.md?raw';

	let source = $state(sample);
	let streaming = $state(false);

	/** Replay the sample in small random chunks, like a model stream. */
	async function replay() {
		streaming = true;
		source = '';
		for (let i = 0; i < sample.length;) {
			const step = 2 + Math.floor(Math.random() * 10);
			source = sample.slice(0, (i += step));
			await new Promise((r) => setTimeout(r, 12));
		}
		streaming = false;
	}
</script>

<main class="mx-auto max-w-3xl px-4 py-8">
	<button class="chip mb-6 border border-(--border)" onclick={replay} disabled={streaming}>
		{streaming ? 'Streaming…' : 'Replay as stream'}
	</button>
	<Markdown {source} {streaming} />
</main>
