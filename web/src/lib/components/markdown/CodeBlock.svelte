<script lang="ts">
	import CopyButton from '#lib/components/CopyButton.svelte';
	import { highlight, normalizeLang } from '#lib/markdown/highlight';

	let {
		code,
		lang = '',
		streaming = false,
		bare = false
	}: {
		code: string;
		lang?: string;
		/** Highlighting is throttled while the code is still arriving. */
		streaming?: boolean;
		/** Without the header, e.g. inside tool cards that have their own. */
		bare?: boolean;
	} = $props();

	let html = $state<string>();
	let running = false;
	let dirty = false;

	const label = $derived(normalizeLang(lang));

	async function run() {
		if (running) {
			dirty = true;
			return;
		}
		running = true;
		try {
			do {
				dirty = false;
				const source = code;
				const language = lang;
				const result = await highlight(source, language);
				if (source === code && language === lang) html = result;
				else dirty = true;
				if (streaming && dirty) await new Promise((r) => setTimeout(r, 120));
			} while (dirty);
		} catch {
			html = undefined;
		} finally {
			running = false;
		}
	}

	$effect(() => {
		void code;
		void lang;
		run();
	});
</script>

<div class="code-block" class:bare>
	{#if !bare}
		<div class="code-head">
			<span class="code-lang">{label === 'plaintext' ? 'text' : label}</span>
			<CopyButton text={() => code} />
		</div>
	{/if}
	{#if html}
		<!-- Shiki output: code is escaped by the highlighter. -->
		<!-- eslint-disable-next-line svelte/no-at-html-tags -->
		{@html html}
	{:else}
		<pre class="shiki"><code>{code}</code></pre>
	{/if}
</div>
