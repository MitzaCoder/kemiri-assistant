<script lang="ts" module>
	const PROVIDER_LABELS: Record<string, string> = {
		'llama-swap': 'Local · llama-swap',
		'openai-codex': 'OpenAI Codex',
		'opencode-go': 'OpenCode Go',
		'claude-bridge': 'Claude'
	};

	export function providerLabel(provider: string) {
		return PROVIDER_LABELS[provider] ?? provider;
	}
</script>

<script lang="ts">
	import { Brain, Check, ChevronDown, Cpu, Image, Link, Search, Star } from '@lucide/svelte';
	import Menu from '#lib/components/ui/Menu.svelte';
	import type { ModelInfo, ModelRef } from '#lib/pi/types';
	import { m } from '#lib/paraglide/messages.js';

	let {
		models,
		value,
		onchange,
		disabled = false,
		align = 'start',
		side = 'above',
		follow
	}: {
		models: ModelInfo[];
		value: ModelRef | undefined;
		onchange: (model: ModelInfo) => void;
		disabled?: boolean;
		/** Which edge of the trigger the menu lines up with. */
		align?: 'start' | 'end';
		side?: 'above' | 'below';
		/**
		 * An entry above the models for taking another setting's model (the
		 * chats'), `model`, picked when `on`; `value` is then that model.
		 */
		follow?: { label: string; model: ModelRef; on: boolean; select: () => void };
	} = $props();

	let open = $state(false);
	let query = $state('');
	let input = $state<HTMLInputElement>();

	const current = $derived(
		models.find((x) => x.provider === value?.provider && x.id === value?.id)
	);

	const groups = $derived.by(() => {
		const q = query.trim().toLowerCase();
		const matches = models.filter(
			(x) =>
				!q ||
				`${x.name} ${x.id} ${x.provider} ${providerLabel(x.provider)}`.toLowerCase().includes(q)
		);
		const result: { label: string; models: ModelInfo[] }[] = [];
		const favorites = matches.filter((x) => x.favorite);
		if (favorites.length && !q) result.push({ label: m.favorites(), models: favorites });
		const byProvider = Map.groupBy(matches, (x) => x.provider);
		// Local models first: they are the default and the reason this app exists.
		const providers = [...byProvider.keys()].sort((a, b) =>
			a === 'llama-swap'
				? -1
				: b === 'llama-swap'
					? 1
					: providerLabel(a).localeCompare(providerLabel(b))
		);
		for (const provider of providers) {
			result.push({ label: providerLabel(provider), models: byProvider.get(provider)! });
		}
		return result;
	});

	const compact = new Intl.NumberFormat(undefined, { notation: 'compact' });

	function select(model: ModelInfo, close: () => void) {
		onchange(model);
		query = '';
		close();
	}

	$effect(() => {
		// On touch devices focusing would pop the keyboard over the list.
		if (open && !matchMedia('(pointer: coarse)').matches) {
			setTimeout(() => input?.focus({ preventScroll: true }), 50);
		}
	});
</script>

<Menu bind:open title={m.choose_model()} width="w-[26rem]" {align} {side} class="min-w-0">
	{#snippet trigger({ toggle })}
		<button
			type="button"
			class="chip max-w-[min(11rem,100%)] sm:max-w-[16rem]"
			onclick={toggle}
			{disabled}
			aria-haspopup="dialog"
		>
			{#if follow?.on}
				<Link class="size-3.5 shrink-0 text-(--fg-subtle)" />
				<span class="truncate">{follow.label}</span>
			{:else}
				<Cpu class="size-3.5 shrink-0 text-(--color-accent-2)" />
				<span class="truncate">{current?.name ?? value?.id ?? m.choose_model()}</span>
			{/if}
			<ChevronDown class="size-3 shrink-0 opacity-60" />
		</button>
	{/snippet}

	{#snippet children({ close })}
		<div class="flex items-center gap-2 border-b border-(--border) px-3.5 py-2.5">
			<Search class="size-4 text-(--fg-subtle)" />
			<input
				bind:this={input}
				bind:value={query}
				class="min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-(--fg-subtle) focus-visible:outline-none sm:text-sm"
				placeholder={m.search_models()}
				onkeydown={(e) => {
					if (e.key === 'Enter') {
						const first = groups.find((g) => g.models.length)?.models[0];
						if (first) select(first, close);
					}
				}}
			/>
		</div>
		<div class="min-h-0 flex-1 overflow-y-auto overscroll-contain p-1.5">
			{#if follow && !query.trim()}
				<button
					type="button"
					class="flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left transition-colors hover:bg-(--surface-2) {follow.on
						? 'bg-(--surface-2)'
						: ''}"
					onclick={() => {
						follow.select();
						close();
					}}
				>
					<Link class="size-4 shrink-0 text-(--fg-subtle)" />
					<span class="min-w-0 flex-1">
						<span class="block truncate text-sm font-medium">{follow.label}</span>
						<span class="block truncate font-mono text-[0.6875rem] text-(--fg-subtle)">
							{follow.model.provider}/{follow.model.id}
						</span>
					</span>
					<Check class="size-4 shrink-0 {follow.on ? 'text-(--color-accent-2)' : 'invisible'}" />
				</button>
			{/if}
			{#each groups as group (group.label)}
				<p
					class="flex items-center gap-1.5 px-2.5 pt-2.5 pb-1 text-[0.6875rem] font-semibold tracking-wide text-(--fg-subtle) uppercase"
				>
					{#if group.label === m.favorites()}<Star class="size-3" />{/if}
					{group.label}
				</p>
				{#each group.models as model (`${group.label}/${model.provider}/${model.id}`)}
					{@const selected =
						!follow?.on && model.provider === value?.provider && model.id === value?.id}
					<button
						type="button"
						class="flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left transition-colors hover:bg-(--surface-2) {selected
							? 'bg-(--surface-2)'
							: ''}"
						onclick={() => select(model, close)}
					>
						<span class="min-w-0 flex-1">
							<span class="block truncate text-sm font-medium">{model.name}</span>
							<span class="block truncate font-mono text-[0.6875rem] text-(--fg-subtle)">
								{group.label === m.favorites() ? `${model.provider}/` : ''}{model.id}
							</span>
						</span>
						<span class="flex shrink-0 items-center gap-1.5 text-(--fg-subtle)">
							{#if model.input.includes('image')}
								<span title={m.supports_images()}><Image class="size-3.5" /></span>
							{/if}
							{#if model.reasoning}
								<span title={m.supports_reasoning()}><Brain class="size-3.5" /></span>
							{/if}
							<span class="w-9 text-right font-mono text-[0.6875rem]"
								>{compact.format(model.contextWindow)}</span
							>
							<Check class="size-4 {selected ? 'text-(--color-accent-2)' : 'invisible'}" />
						</span>
					</button>
				{/each}
			{:else}
				<p class="px-3 py-6 text-center text-sm text-(--fg-subtle)">{m.no_models()}</p>
			{/each}
		</div>
	{/snippet}
</Menu>
