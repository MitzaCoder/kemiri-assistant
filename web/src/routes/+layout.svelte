<script lang="ts">
	import type { Path } from '$app/types';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { locales, localizeHref } from '#lib/paraglide/runtime';
	import '@fontsource-variable/inter';
	import '@fontsource-variable/jetbrains-mono';
	import './layout.css';
	import favicon from '#lib/assets/favicon.svg';

	let { children } = $props();

	// `resolve` takes each path as its own argument list; past 25 paths
	// TypeScript no longer matches a union of them against those lists.
	const resolvePath = (path: Path) =>
		resolve<Path>(...([path] as Parameters<typeof resolve<Path>>));
</script>

<svelte:head><link rel="icon" href={favicon} /></svelte:head>
{@render children()}

<div style="display:none">
	{#each locales as locale (locale)}
		<a href={resolvePath(localizeHref(page.url.pathname, { locale }) as Path)}>{locale}</a>
	{/each}
</div>
