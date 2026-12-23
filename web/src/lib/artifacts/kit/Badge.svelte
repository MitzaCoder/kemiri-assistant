<script lang="ts">
	import type { Snippet } from 'svelte';

	interface Props {
		tone?: 'neutral' | 'accent' | 'success' | 'warning' | 'danger';
		class?: string;
		children: Snippet;
	}

	let { tone = 'neutral', class: className = '', children }: Props = $props();

	const tones: Record<NonNullable<Props['tone']>, string> = {
		neutral: 'bg-surface-2 text-muted border-line',
		accent: 'bg-accent-2/12 text-accent-2 border-accent-2/25',
		success: 'bg-success/12 text-success border-success/25',
		warning: 'bg-warning/12 text-warning border-warning/25',
		danger: 'bg-danger/12 text-danger border-danger/25'
	};
</script>

<span
	class="inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[0.6875rem] font-semibold {tones[
		tone
	]} {className}"
>
	{@render children()}
</span>
