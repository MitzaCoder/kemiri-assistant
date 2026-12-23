<script lang="ts">
	import type { Snippet } from 'svelte';

	interface Props {
		variant?: 'primary' | 'soft' | 'ghost' | 'danger';
		size?: 'sm' | 'md';
		disabled?: boolean;
		type?: 'button' | 'submit';
		onclick?: (event: MouseEvent) => void;
		class?: string;
		children: Snippet;
	}

	let {
		variant = 'soft',
		size = 'md',
		disabled = false,
		type = 'button',
		onclick,
		class: className = '',
		children
	}: Props = $props();

	const variants: Record<NonNullable<Props['variant']>, string> = {
		primary: 'bg-accent-2 text-white hover:brightness-110',
		soft: 'bg-surface-2 text-fg hover:bg-line',
		ghost: 'text-muted hover:bg-surface-2 hover:text-fg',
		danger: 'bg-danger/12 text-danger hover:bg-danger/20'
	};
	const sizes: Record<NonNullable<Props['size']>, string> = {
		sm: 'h-8 px-2.5 text-[0.8125rem]',
		md: 'h-10 px-3.5 text-sm'
	};
</script>

<button
	{type}
	{disabled}
	{onclick}
	class="inline-flex items-center justify-center gap-1.5 rounded-xl font-medium transition disabled:opacity-40 {sizes[
		size
	]} {variants[variant]} {className}"
>
	{@render children()}
</button>
