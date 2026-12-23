<script lang="ts">
	import { untrack } from 'svelte';
	import { connection, persisted } from '../runtime/index';

	interface Props {
		id: string;
		/** State key holding `{ [id]: true }`; share it across cards. */
		stateKey?: string;
		label?: string;
		class?: string;
	}

	let { id, stateKey = 'favorites', label = 'Favourite', class: className = '' }: Props = $props();
	const favorites = persisted<Record<string, boolean>>(
		untrack(() => stateKey),
		{}
	);
	const on = $derived(Boolean(favorites.value[id]));

	function toggle() {
		favorites.value = { ...favorites.value, [id]: !on };
	}
</script>

<button
	type="button"
	class="hover:bg-surface-2 grid h-8 w-8 shrink-0 place-items-center rounded-lg text-lg leading-none transition disabled:opacity-40 {className}"
	aria-pressed={on}
	aria-label={label}
	title={label}
	disabled={connection.readOnly}
	onclick={toggle}
>
	<span class={on ? 'text-warning' : 'text-subtle'}>{on ? '★' : '☆'}</span>
</button>
