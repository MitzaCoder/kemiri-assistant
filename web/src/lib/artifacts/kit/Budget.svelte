<script lang="ts">
	import { untrack } from 'svelte';
	import { connection, persisted } from '../runtime/index';
	import { money } from './format';
	import type { BudgetItem } from './types';

	interface Props {
		items: BudgetItem[];
		/** Every currency the page shows a total in. */
		currencies: string[];
		/** Units of each currency per 1 base, including the base as 1. */
		rates: Record<string, number>;
		base?: string;
		/** State key for the paid ticks and the chosen base. */
		stateKey?: string;
		class?: string;
	}

	let {
		items,
		currencies,
		rates,
		base = currencies[0] ?? 'EUR',
		stateKey = 'budget',
		class: className = ''
	}: Props = $props();

	const key = untrack(() => stateKey);
	const initialBase = untrack(() => base);
	const paid = persisted<Record<string, boolean>>(`${key}:paid`, {});
	const chosenBase = persisted<string>(`${key}:base`, initialBase);
	const activeBase = $derived(chosenBase.value || initialBase);

	/** One amount in the base currency. */
	function toBase(item: BudgetItem): number {
		const rate = rates[item.currency] ?? 1;
		return item.amount / rate;
	}

	const paidTotal = $derived(
		items.filter((item) => paid.value[item.id]).reduce((sum, item) => sum + toBase(item), 0)
	);
	const allTotal = $derived(items.reduce((sum, item) => sum + toBase(item), 0));

	function toggle(id: string) {
		paid.value = { ...paid.value, [id]: !paid.value[id] };
	}
</script>

<div class="flex flex-col gap-3 {className}">
	<div class="grid grid-cols-1 gap-2 sm:grid-cols-3">
		{#each currencies as currency (currency)}
			<div class="kemiri-assistant-card p-3">
				<span class="text-subtle text-[0.6875rem] font-semibold tracking-wide uppercase"
					>{currency}</span
				>
				<p class="kemiri-assistant-num text-fg mt-0.5 text-2xl leading-none font-light">
					{money(allTotal * (rates[currency] ?? 1), currency)}
				</p>
				<p class="kemiri-assistant-num text-subtle mt-1 text-xs">
					paid {money(paidTotal * (rates[currency] ?? 1), currency)}
				</p>
			</div>
		{/each}
	</div>

	<div class="kemiri-assistant-card overflow-hidden">
		<div class="border-line flex items-center justify-between gap-2 border-b px-3 py-2">
			<span class="text-subtle text-[0.6875rem] font-semibold tracking-wide uppercase">Lines</span>
			<label class="text-subtle flex items-center gap-1.5 text-xs">
				in
				<select
					bind:value={chosenBase.value}
					class="border-line bg-surface text-fg h-7 rounded-lg border px-1.5 text-xs"
				>
					{#each currencies as currency (currency)}
						<option value={currency}>{currency}</option>
					{/each}
				</select>
			</label>
		</div>
		<ul class="divide-line divide-y">
			{#each items as item (item.id)}
				<li class="flex items-center gap-2.5 px-3 py-2.5">
					<button
						type="button"
						class="grid h-5 w-5 shrink-0 place-items-center rounded-md border text-[0.7rem] transition {paid
							.value[item.id]
							? 'border-success bg-success text-white'
							: 'border-line-strong text-transparent'}"
						aria-pressed={Boolean(paid.value[item.id])}
						aria-label={paid.value[item.id] ? 'Mark unpaid' : 'Mark paid'}
						disabled={connection.readOnly}
						onclick={() => toggle(item.id)}
					>
						✓
					</button>
					<div class="min-w-0 flex-1">
						<p class="text-fg truncate text-sm">{item.label}</p>
						{#if item.kind || item.note}
							<p class="text-subtle text-xs">{item.note ?? item.kind}</p>
						{/if}
					</div>
					<div class="shrink-0 text-right">
						<p class="kemiri-assistant-num text-fg text-sm">{money(item.amount, item.currency)}</p>
						{#if item.currency !== activeBase}
							<p class="kemiri-assistant-num text-subtle text-[0.6875rem]">
								≈ {money(toBase(item) * (rates[activeBase] ?? 1), activeBase)}
							</p>
						{/if}
					</div>
				</li>
			{/each}
		</ul>
	</div>

	<p class="text-subtle px-1 text-[0.6875rem]">
		Rates: 1 {activeBase} = {Object.entries(rates)
			.filter(([currency]) => currency !== activeBase)
			.map(([currency, rate]) => `${rate} ${currency}`)
			.join(', ')}
	</p>
</div>
