<script lang="ts">
	import type { Snippet } from 'svelte';

	interface Props {
		/** The page title; omit it when the page draws its own header. */
		title?: string;
		subtitle?: string;
		/** Buttons or chips on the right of the title. */
		actions?: Snippet;
		/** Widen the reading column (a dense comparison page). */
		wide?: boolean;
		class?: string;
		children: Snippet;
	}

	let { title, subtitle, actions, wide = false, class: className = '', children }: Props = $props();
</script>

<main class="mx-auto w-full px-4 pt-5 pb-28 sm:px-6 {wide ? 'max-w-6xl' : 'max-w-3xl'} {className}">
	{#if title}
		<header class="mb-5 flex items-start gap-3">
			<div class="min-w-0 flex-1">
				<h1 class="text-gradient text-2xl font-semibold tracking-tight sm:text-3xl">{title}</h1>
				{#if subtitle}
					<p class="text-muted mt-1 text-sm">{subtitle}</p>
				{/if}
			</div>
			{#if actions}
				<div class="flex shrink-0 items-center gap-1.5">{@render actions()}</div>
			{/if}
		</header>
	{/if}
	{@render children()}
</main>
