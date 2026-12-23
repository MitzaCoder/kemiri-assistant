<script lang="ts">
	import { isolationWarning } from '#lib/chat/isolation';
	import { onMount } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { page } from '$app/state';
	import { fade, fly } from 'svelte/transition';
	import { portal } from '#lib/actions/portal';
	import { getSessions } from '#lib/chat.remote';
	import { Shell, setShell } from '#lib/chat/shell.svelte';
	import Sidebar from '#lib/components/chat/Sidebar.svelte';
	import ArtifactViewer from '#lib/components/artifacts/ArtifactViewer.svelte';
	import NeedsYouDialog from '#lib/components/offline/NeedsYouDialog.svelte';
	import { offline } from '#lib/offline/store.svelte';
	import { offlineQuery } from '#lib/offline/query.svelte';

	let { data, children } = $props();

	// The chat list: the server's, or offline the browser's copy, with what waits to be sent.
	const sessions = offlineQuery(getSessions(), () => offline.chats);
	// The catalog is loaded once per visit; the shell outlives page navigations.
	// svelte-ignore state_referenced_locally
	const shell = setShell(new Shell(data.catalog, () => void sessions.refresh()));

	onMount(() => {
		const refresh = () => void shell.toolIsolation();
		refresh();
		window.addEventListener('focus', refresh);
		return () => window.removeEventListener('focus', refresh);
	});
	const activeId = $derived(page.params.id);

	$effect(() => {
		// Close the drawer after navigating (e.g. picking a chat on a phone).
		void page.url.pathname;
		shell.drawerOpen = false;
	});
</script>

<div class="aurora pointer-events-none fixed inset-0 -z-10" aria-hidden="true">
	<div class="blob blob-1"></div>
	<div class="blob blob-2"></div>
	<div class="blob blob-3"></div>
</div>

<div class="flex h-dvh overflow-hidden">
	{#if !shell.collapsed}
		<aside
			class="hidden w-72 shrink-0 border-r border-(--border) bg-(--surface)/50 backdrop-blur-xl lg:block"
			transition:fly={{ x: -288, duration: 200, opacity: 1 }}
		>
			<Sidebar sessions={sessions.current} {activeId} oncollapse={() => (shell.collapsed = true)} />
		</aside>
	{/if}

	<main class="flex min-w-0 flex-1 flex-col">
		{#if shell.isolation === 'off' || shell.isolation === 'unavailable'}
			<div
				role="status"
				class="shrink-0 bg-amber-100 px-4 py-2 text-center text-sm font-medium text-amber-950 dark:bg-amber-950 dark:text-amber-100"
			>
				{shell.isolation === 'off'
					? m.tool_isolation_off()
					: isolationWarning(shell.isolationReason)}
			</div>
		{/if}
		<div class="min-h-0 flex-1">{@render children()}</div>
	</main>

	{#if shell.artifact && !(page.route.id ?? '').startsWith('/(chat)/artifacts')}
		<!-- The artifact's page beside the chat on a wide screen, over it on a phone. -->
		<aside
			class="fixed inset-0 z-30 flex flex-col border-(--border) bg-(--bg) lg:static lg:z-auto lg:w-[42%] lg:max-w-[46rem] lg:shrink-0 lg:border-l"
		>
			<ArtifactViewer
				id={shell.artifact.id}
				onclose={() => shell.closeArtifact()}
				ondeleted={() => shell.closeArtifact()}
			/>
		</aside>
	{/if}
</div>

{#if shell.drawerOpen}
	<div use:portal class="lg:hidden">
		<div
			class="fixed inset-0 z-40 bg-black/40 backdrop-blur-[2px]"
			transition:fade={{ duration: 180 }}
			onclick={() => (shell.drawerOpen = false)}
			role="presentation"
		></div>
		<aside
			class="fixed inset-y-0 left-0 z-50 w-[min(20rem,85vw)] border-r border-(--border) shadow-(--shadow-lg) glass"
			transition:fly={{ x: -320, duration: 240, opacity: 1 }}
		>
			<Sidebar
				sessions={sessions.current}
				{activeId}
				onnavigate={() => (shell.drawerOpen = false)}
			/>
		</aside>
	</div>
{/if}

<NeedsYouDialog />

<svelte:window onkeydown={(e) => e.key === 'Escape' && (shell.drawerOpen = false)} />

<style>
	.aurora {
		overflow: hidden;
	}
	.blob {
		position: absolute;
		border-radius: 9999px;
		filter: blur(100px);
		opacity: 0.3;
	}
	.blob-1 {
		width: 38rem;
		height: 30rem;
		top: -18rem;
		left: 10%;
		background: var(--color-accent-1);
	}
	.blob-2 {
		width: 34rem;
		height: 28rem;
		top: -18rem;
		right: 5%;
		background: var(--color-accent-3);
		opacity: 0.25;
	}
	.blob-3 {
		width: 40rem;
		height: 20rem;
		bottom: -16rem;
		left: 35%;
		background: var(--color-accent-2);
		opacity: 0.16;
	}
	@media (prefers-color-scheme: dark) {
		.blob-1 {
			opacity: 0.2;
		}
		.blob-2 {
			opacity: 0.17;
		}
		.blob-3 {
			opacity: 0.12;
		}
	}
</style>
