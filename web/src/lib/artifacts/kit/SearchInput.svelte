<script lang="ts">
	interface Props {
		value?: string;
		placeholder?: string;
		label?: string;
		class?: string;
	}

	let {
		value = $bindable(''),
		placeholder = 'Search…',
		label = 'Search',
		class: className = ''
	}: Props = $props();
</script>

<label class="relative block {className}">
	<span class="sr-only">{label}</span>
	<input
		type="search"
		bind:value
		{placeholder}
		class="border-line bg-surface text-fg placeholder:text-subtle h-10 w-full rounded-xl border px-3 pr-8 text-sm focus-visible:border-accent-2 focus-visible:outline-none"
	/>
	{#if value}
		<button
			type="button"
			aria-label="Clear"
			class="text-subtle hover:bg-surface-2 hover:text-fg absolute top-1/2 right-1.5 grid h-6 w-6 -translate-y-1/2 place-items-center rounded-lg"
			onclick={() => (value = '')}
		>
			✕
		</button>
	{/if}
</label>
