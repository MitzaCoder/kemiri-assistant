<script lang="ts">
	/** Renders pi's display diff: lines of `[+- ]<line number> <text>`, `...` for gaps. */
	let { diff }: { diff: string } = $props();

	const lines = $derived(
		diff.split('\n').map((line) => {
			const marker = line[0];
			const match = /^[+\- ](\s*\d+)?\s?(.*)$/.exec(line);
			const kind = marker === '+' ? 'add' : marker === '-' ? 'del' : 'ctx';
			if (!match || /^\s*\.\.\.$/.test(line))
				return { kind: 'gap' as const, number: '', text: '⋯' };
			return { kind, number: match[1]?.trim() ?? '', text: match[2] ?? '' };
		})
	);
</script>

<div class="diff overflow-x-auto font-mono text-[0.78rem] leading-[1.6]">
	{#each lines as line, i (i)}
		<div class="flex min-w-max {line.kind}">
			<span class="w-10 shrink-0 pr-2 text-right text-(--fg-subtle) select-none">{line.number}</span
			>
			<span class="w-4 shrink-0 text-center select-none"
				>{line.kind === 'add' ? '+' : line.kind === 'del' ? '−' : ''}</span
			>
			<span class="pr-4 whitespace-pre">{line.text}</span>
		</div>
	{/each}
</div>

<style>
	.diff {
		padding: 0.5rem 0;
		tab-size: 4;
	}
	.add {
		background: color-mix(in oklab, var(--success) 13%, transparent);
	}
	.add span:nth-child(2) {
		color: var(--success);
	}
	.del {
		background: color-mix(in oklab, var(--danger) 12%, transparent);
	}
	.del span:nth-child(2) {
		color: var(--danger);
	}
	.gap {
		color: var(--fg-subtle);
	}
</style>
