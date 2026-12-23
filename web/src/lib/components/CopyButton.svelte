<script lang="ts">
	import { Check, Copy } from '@lucide/svelte';
	import { copyText } from '#lib/clipboard';
	import { m } from '#lib/paraglide/messages.js';

	let { text, class: className = '' }: { text: string | (() => string); class?: string } = $props();

	let copied = $state(false);
	let timer: ReturnType<typeof setTimeout> | undefined;

	async function copy() {
		if (!(await copyText(typeof text === 'function' ? text() : text))) return;
		copied = true;
		clearTimeout(timer);
		timer = setTimeout(() => (copied = false), 1500);
	}
</script>

<button
	type="button"
	class="icon-btn {className}"
	onclick={copy}
	aria-label={copied ? m.copied() : m.copy()}
	title={copied ? m.copied() : m.copy()}
>
	{#if copied}
		<Check class="size-3.5 text-emerald-500" />
	{:else}
		<Copy class="size-3.5" />
	{/if}
</button>
