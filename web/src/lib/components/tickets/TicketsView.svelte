<script lang="ts">
	import { offline } from '#lib/offline/store.svelte';
	import { offlineQuery } from '#lib/offline/query.svelte';
	import { resolve } from '$app/paths';
	import { MessageSquare, Ticket } from '@lucide/svelte';
	import Orb from '#lib/components/Orb.svelte';
	import PageHeader from '#lib/components/ui/PageHeader.svelte';
	import { errorText } from '#lib/errors';
	import TrainTicket from '#lib/components/widgets/train/TrainTicket.svelte';
	import type { TicketCard } from '#lib/components/widgets/train/train';
	import { m } from '#lib/paraglide/messages.js';
	import { getTickets } from '#lib/tickets.remote';

	/** The train tickets still to travel on, with their codes and PDFs, the next first. */
	const tickets = offlineQuery(getTickets(), () => offline.tickets);

	$effect(() => {
		document.title = `${m.tickets()} · Kemiri Assistant`;
	});
</script>

<div class="flex h-full min-w-0 flex-col">
	<PageHeader title={m.tickets()} />

	<div class="min-h-0 flex-1 overflow-y-auto overscroll-contain">
		<div class="mx-auto flex w-full max-w-3xl flex-col gap-4 px-4 pt-2 pb-8 sm:px-6">
			<p class="text-sm text-(--fg-muted)">
				{m.tickets_intro({ assistant: offline.assistantName })}
			</p>
			{#if tickets.current}
				{#each tickets.current as ticket (ticket.orderId)}
					<section class="flex flex-col gap-1.5">
						<TrainTicket data={ticket.card as unknown as TicketCard} />
						{#if ticket.chat}
							<a
								class="flex items-center gap-1.5 self-end px-1 text-xs text-(--fg-subtle) hover:text-(--fg)"
								href={resolve('/(chat)/c/[id]', { id: ticket.chat })}
							>
								<MessageSquare class="size-3.5" />{m.tickets_open_chat()}
							</a>
						{/if}
					</section>
				{:else}
					<div class="flex flex-col items-center gap-3 py-12 text-center text-(--fg-subtle)">
						<Ticket class="size-8" />
						<p class="text-sm">{m.tickets_empty({ assistant: offline.assistantName })}</p>
					</div>
				{/each}
			{:else if tickets.error}
				<p class="text-sm text-(--danger)" role="alert">
					{m.tickets_failed({ error: errorText(tickets.error) })}
				</p>
			{:else}
				<div class="flex justify-center py-12"><Orb size={32} active /></div>
			{/if}
		</div>
	</div>
</div>
