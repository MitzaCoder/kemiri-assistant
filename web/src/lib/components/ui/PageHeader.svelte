<script lang="ts">
	import type { Snippet } from 'svelte';
	import { Menu as MenuIcon, PanelLeft } from '@lucide/svelte';
	import { getShell } from '#lib/chat/shell.svelte';
	import { m } from '#lib/paraglide/messages.js';

	/** A page's top bar: the drawer or sidebar button, a title, and actions on the right. */
	let { title, leading, actions }: { title: string; leading?: Snippet; actions?: Snippet } =
		$props();

	const shell = getShell();
</script>

<header
	class="relative z-10 flex h-[calc(3.5rem+env(safe-area-inset-top))] shrink-0 items-center gap-1 px-2 pt-[env(safe-area-inset-top)] sm:px-3"
>
	<button
		type="button"
		class="icon-btn size-9 lg:hidden"
		onclick={() => (shell.drawerOpen = true)}
		aria-label={m.show_chats()}
	>
		<MenuIcon class="size-5" />
	</button>
	{#if shell.collapsed}
		<button
			type="button"
			class="icon-btn hidden size-9 lg:grid"
			onclick={() => (shell.collapsed = false)}
			aria-label={m.show_sidebar()}
			title={m.show_sidebar()}
		>
			<PanelLeft class="size-4.5" />
		</button>
	{/if}
	{@render leading?.()}
	<h1 class="min-w-0 flex-1 truncate px-1.5 text-[0.9375rem] font-semibold">{title}</h1>
	{@render actions?.()}
</header>
