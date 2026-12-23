<script lang="ts">
	import { Check, CircleAlert, CircleStop, LoaderCircle, ShieldAlert, X } from '@lucide/svelte';
	import type { SubagentStatus } from '#lib/pi/types';

	let {
		status,
		waiting = false,
		label
	}: { status: SubagentStatus; waiting?: boolean; label?: string } = $props();
</script>

<span class="contents" title={label}>
	{#if waiting}
		<ShieldAlert class="size-3.5 shrink-0 text-(--warning)" />
	{:else if status === 'running'}
		<LoaderCircle class="size-3.5 shrink-0 animate-spin text-(--color-accent-2)" />
	{:else if status === 'done'}
		<Check class="size-3.5 shrink-0 text-(--success)" />
	{:else if status === 'failed'}
		<X class="size-3.5 shrink-0 text-(--danger)" />
	{:else if status === 'interrupted'}
		<CircleAlert class="size-3.5 shrink-0 text-(--warning)" />
	{:else}
		<CircleStop class="size-3.5 shrink-0 text-(--fg-subtle)" />
	{/if}
</span>
