<script lang="ts" module>
	let counter = 0;
	let mermaidModule: Promise<typeof import('mermaid').default> | undefined;
	let initializedTheme: string | undefined;

	async function renderDiagram(code: string, dark: boolean): Promise<string> {
		mermaidModule ??= import('mermaid').then((mod) => mod.default);
		const mermaid = await mermaidModule;
		const theme = dark ? 'dark' : 'light';
		if (initializedTheme !== theme) {
			mermaid.initialize({
				startOnLoad: false,
				securityLevel: 'strict',
				theme: 'base',
				fontFamily: 'Inter Variable, ui-sans-serif, system-ui, sans-serif',
				themeVariables: dark
					? {
							darkMode: true,
							background: '#09090f',
							primaryColor: '#1e1b4b',
							primaryTextColor: '#ecebf5',
							primaryBorderColor: '#818cf8',
							secondaryColor: '#3b0f4a',
							secondaryBorderColor: '#e879f9',
							tertiaryColor: '#15141f',
							tertiaryBorderColor: '#22d3ee',
							lineColor: '#a78bfa',
							textColor: '#ecebf5',
							edgeLabelBackground: '#15141f'
						}
					: {
							background: '#fbfaff',
							primaryColor: '#eef2ff',
							primaryTextColor: '#1a1830',
							primaryBorderColor: '#6366f1',
							secondaryColor: '#fae8ff',
							secondaryBorderColor: '#d946ef',
							tertiaryColor: '#ecfeff',
							tertiaryBorderColor: '#22d3ee',
							lineColor: '#8b5cf6',
							textColor: '#1a1830',
							edgeLabelBackground: '#fbfaff'
						}
			});
			initializedTheme = theme;
		}
		const { svg } = await mermaid.render(`mermaid-${++counter}`, code);
		return svg;
	}
</script>

<script lang="ts">
	import { Code, Workflow } from '@lucide/svelte';
	import CopyButton from '#lib/components/CopyButton.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import CodeBlock from './CodeBlock.svelte';

	let { code, closed }: { code: string; closed: boolean } = $props();

	let svg = $state<string>();
	let failed = $state(false);
	let showSource = $state(false);

	const dark = typeof window !== 'undefined' && matchMedia('(prefers-color-scheme: dark)').matches;

	$effect(() => {
		if (!closed) return;
		const source = code;
		failed = false;
		renderDiagram(source, dark).then(
			(result) => {
				if (source === code) svg = result;
			},
			() => {
				if (source === code) failed = true;
			}
		);
	});
</script>

{#if !closed || failed || showSource || !svg}
	<div class="relative">
		<CodeBlock {code} lang="mermaid" streaming={!closed} />
		{#if closed && !failed && svg}
			<button
				type="button"
				class="icon-btn absolute top-1.5 right-10"
				onclick={() => (showSource = false)}
				aria-label={m.show_diagram()}
				title={m.show_diagram()}
			>
				<Workflow class="size-3.5" />
			</button>
		{/if}
	</div>
{:else}
	<figure class="code-block mermaid-block">
		<div class="code-head">
			<span class="code-lang">mermaid</span>
			<span class="flex items-center gap-0.5">
				<button
					type="button"
					class="icon-btn"
					onclick={() => (showSource = true)}
					aria-label={m.show_source()}
					title={m.show_source()}
				>
					<Code class="size-3.5" />
				</button>
				<CopyButton text={() => code} />
			</span>
		</div>
		<!-- Rendered with securityLevel 'strict' (mermaid sanitizes labels). -->
		<!-- eslint-disable-next-line svelte/no-at-html-tags -->
		<div class="mermaid-svg">{@html svg}</div>
	</figure>
{/if}
