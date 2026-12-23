<script lang="ts">
	import type { Snippet } from 'svelte';

	interface Props {
		title?: string;
		/** Shown after the title, for a count. */
		count?: number;
		hint?: string;
		actions?: Snippet;
		id?: string;
		class?: string;
		children: Snippet;
	}

	let { title, count, hint, actions, id, class: className = '', children }: Props = $props();
</script>

<section {id} class="mt-7 first:mt-0 {className}">
	{#if title}
		<div class="mb-2.5 flex items-end justify-between gap-2">
			<div class="min-w-0">
				<h2 class="text-subtle text-[0.6875rem] font-semibold tracking-[0.08em] uppercase">
					{title}{#if count !== undefined}<span class="kemiri-assistant-num text-muted ml-1.5"
							>{count}</span
						>{/if}
				</h2>
				{#if hint}
					<p class="text-subtle mt-0.5 text-xs">{hint}</p>
				{/if}
			</div>
			{#if actions}
				<div class="flex shrink-0 items-center gap-1">{@render actions()}</div>
			{/if}
		</div>
	{/if}
	{@render children()}
</section>
