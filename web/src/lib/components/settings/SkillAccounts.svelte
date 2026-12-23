<script lang="ts">
	import { onMount } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	let { onsaved }: { onsaved: () => void } = $props();
	type Account = { id: string; label: string; email: boolean; saved: boolean };
	let accounts = $state<Account[]>([]);
	let busy = $state(false);
	let failed = $state(false);
	// No offline queue or remote query cache. Drafts live only in these inputs.
	async function request(body?: Record<string, unknown>) {
		busy = true;
		failed = false;
		try {
			const response = await fetch('/api/skill-accounts', {
				redirect: 'error',
				cache: 'no-store',
				...(body
					? {
							method: 'POST',
							headers: { 'content-type': 'application/json' },
							body: JSON.stringify(body)
						}
					: {})
			});
			if (!response.ok) throw Error();
			accounts = await response.json();
			if (body) onsaved();
			return true;
		} catch {
			failed = true;
			return false;
		} finally {
			busy = false;
		}
	}
	onMount(() => {
		void request();
	});
	async function save(form: HTMLFormElement, id: string, remove = false) {
		const fields = new FormData(form);
		if (
			await request(
				remove ? { id, remove } : { id, email: fields.get('email'), secret: fields.get('secret') }
			)
		)
			form.reset();
	}
	const field =
		'min-w-0 flex-1 rounded-lg border border-(--border) bg-(--surface) px-3 py-2 text-base focus:border-(--accent) sm:text-sm';
</script>

<section class="flex flex-col gap-1">
	<h2 class="settings-heading">{m.skill_accounts()}</h2>
	<div class="settings-card">
		{#each accounts as account (account.id)}
			<form
				class="flex flex-col gap-2 p-4"
				autocomplete="off"
				method="post"
				onsubmit={(e) => {
					e.preventDefault();
					void save(e.currentTarget, account.id);
				}}
			>
				<div class="flex items-center gap-2 text-sm">
					<strong class="font-medium">{account.label}</strong><span
						class="text-xs text-(--fg-subtle)"
						>{account.saved ? m.settings_saved() : m.skill_missing()}</span
					>
					{#if account.saved}<button
							type="button"
							class="ms-auto text-red-600"
							disabled={busy}
							onclick={(e) => void save(e.currentTarget.form!, account.id, true)}
							>{m.skill_remove()}</button
						>{/if}
				</div>
				<div class="flex flex-wrap gap-2">
					{#if account.email}<input
							class={field + ' basis-full sm:basis-32'}
							required
							disabled={busy}
							type="email"
							name="email"
							aria-label={m.skill_email()}
							placeholder={m.skill_email()}
							spellcheck="false"
						/>{/if}
					<input
						class={field}
						required
						disabled={busy}
						autocomplete="new-password"
						name="secret"
						type="password"
						aria-label={account.email ? m.skill_password() : m.skill_key()}
						placeholder={account.email ? m.skill_password() : m.skill_key()}
					/>
					<button
						class="rounded-lg border border-(--border) px-3 py-2 text-sm font-medium"
						disabled={busy}>{account.saved ? m.skill_replace() : m.skill_save()}</button
					>
				</div>
			</form>
		{/each}
	</div>
	<p class="px-2 pt-1 text-xs text-(--fg-subtle)">{m.skill_hint()}</p>
	{#if failed}<p class="text-sm text-red-600" role="alert">{m.skill_failed()}</p>{/if}
</section>
