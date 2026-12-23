<script lang="ts">
	interface Option {
		value: string;
		label: string;
	}

	interface Props {
		value?: string;
		options: Option[];
		label?: string;
		class?: string;
	}

	let { value = $bindable(''), options, label, class: className = '' }: Props = $props();
</script>

<label class="inline-flex items-center gap-1.5 {className}">
	{#if label}
		<span class="text-subtle text-xs">{label}</span>
	{/if}
	<select
		bind:value
		class="border-line bg-surface text-fg h-9 rounded-xl border px-2 text-[0.8125rem] focus-visible:border-accent-2 focus-visible:outline-none"
	>
		{#each options as option (option.value)}
			<option value={option.value}>{option.label}</option>
		{/each}
	</select>
</label>
