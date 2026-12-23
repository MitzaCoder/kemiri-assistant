<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { modelUnavailable } from '#lib/chat/model-error';
	let { error }: { error?: string } = $props();
</script>

<div class="min-w-0 break-words">
	{#if error && modelUnavailable(error)}
		{m.model_unreachable()}
	{:else}
		{m.error_generic()}
	{/if}
	{#if error}
		<details class="mt-1">
			<summary class="cursor-pointer">{m.artifact_show_details()}</summary>
			<pre class="text-xs break-all whitespace-pre-wrap">{error}</pre>
		</details>
	{/if}
</div>
