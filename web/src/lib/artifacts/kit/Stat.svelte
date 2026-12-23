<script lang="ts">
	import type { Snippet } from 'svelte';

	interface Props {
		label: string;
		value: string | number;
		unit?: string;
		note?: string;
		tone?: 'neutral' | 'accent' | 'success' | 'warning' | 'danger';
		class?: string;
		children?: Snippet;
	}

	let {
		label,
		value,
		unit,
		note,
		tone = 'neutral',
		class: className = '',
		children
	}: Props = $props();

	const tones: Record<NonNullable<Props['tone']>, string> = {
		neutral: 'text-fg',
		accent: 'text-accent-2',
		success: 'text-success',
		warning: 'text-warning',
		danger: 'text-danger'
	};
</script>

<div class="kemiri-assistant-card flex flex-col gap-0.5 p-3 {className}">
	<span class="text-subtle text-[0.6875rem] font-semibold tracking-wide uppercase">{label}</span>
	<span class="kemiri-assistant-num text-2xl leading-none font-light tracking-tight {tones[tone]}">
		{value}{#if unit}<span class="text-muted ml-0.5 text-sm">{unit}</span>{/if}
	</span>
	{#if note}
		<span class="text-subtle text-xs">{note}</span>
	{/if}
	{@render children?.()}
</div>
