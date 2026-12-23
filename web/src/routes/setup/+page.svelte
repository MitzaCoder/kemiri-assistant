<script lang="ts">
	import { isolationWarning } from '#lib/chat/isolation';
	import { onMount } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { validAssistantName } from '#lib/pi/assistant-name';
	let info = $state<{
		tools: boolean;
		isolation: string;
		go: boolean;
		python: boolean;
		browser: boolean;
		model: string;
		locked: boolean;
		docker: boolean;
	}>();
	type Choice = { id: string; context?: number; images: boolean };
	let choices = $state<{ address: string; hasKey: boolean; allowed: Choice[]; selected: string }>({
		address: '',
		hasKey: false,
		allowed: [],
		selected: ''
	});
	let adding = $state(false);
	let selected = $state('');
	let replace = $state(false);
	let unknown = $state('');
	let testing = $state(false);
	let tested = $state('');
	let step = $state('');
	let address = $state('');
	let key = $state('');
	let ids = $state<string[]>([]);
	let name = $state('');
	let folder = $state('');
	let busy = $state(false);
	let error = $state('');
	onMount(() => {
		fetch('/api/setup')
			.then((r) => r.json())
			.then((data) => {
				if (data.step === 'ready') {
					void send('finish');
					return;
				}
				info = data;
				choices = data.choices;
				address = choices.address;
				step = data.step;
				folder = data.folder;
				name = data.name;
			})
			.catch(() => (error = m.setup_error()));
	});
	async function send(action: string, id?: string, choice?: Choice) {
		testing = action === 'connect';
		busy = true;
		error = '';
		try {
			const response = await fetch('/api/setup', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({
					action,
					address,
					key,
					id,
					folder,
					name,
					replace,
					context: choice?.context,
					images: choice?.images
				})
			});
			const result = await response.json();
			if (!response.ok) {
				const messages: Record<string, string> = {
					key: m.setup_key_error(),
					empty: m.setup_empty(),
					folder: m.setup_folder_error(),
					address: info?.docker ? m.setup_docker_bad() : m.setup_bad(),
					stream: m.setup_stream(),
					public: m.setup_public(),
					replace: m.setup_replace()
				};
				error = messages[result.reason] ?? m.setup_error();
				return;
			}
			if (action === 'finish') location.replace('/');
			if (action === 'probe') {
				ids = result.ids;
				replace = result.replace;
				selected = ids.find((id) => !choices.allowed.some((c) => c.id === id)) ?? ids[0];
			}
			if (result.choices) {
				choices = result.choices;
				if (action === 'connect') {
					key = '';
					address = choices.address;
					adding = false;
					replace = false;
					unknown = result.unknown ? (id ?? '') : '';
					tested = id ?? '';
					selected = ids.find((id) => !choices.allowed.some((c) => c.id === id)) ?? ids[0];
				}
				if (action === 'edit' && id === unknown) unknown = '';
			}

			if (result.step) {
				step = result.step;
				key = '';
			}
		} catch {
			error = m.setup_error();
		} finally {
			busy = false;
			testing = false;
		}
	}
	let saves = Promise.resolve();
	function rename() {
		if (!name || validAssistantName(name)) saves = saves.then(() => send('name'));
	}
	async function finish() {
		await saves;
		if (error) await send('name');
		if (!error) await send('finish');
	}
</script>

<svelte:head><title>{m.setup_title()} · Kemiri Assistant</title></svelte:head>
<main class="grid min-h-dvh place-items-center px-5 py-10">
	<div class="w-full max-w-md">
		<header class="mb-5 flex items-center gap-3 text-sm font-medium text-(--fg-muted)">
			<span class="size-8 rounded-xl bg-(image:--grad)"></span>Kemiri Assistant · {m.setup_title()}
		</header>
		{#if info}
			<fieldset
				disabled={busy && step !== 'name'}
				class="flex min-w-0 flex-col gap-4 rounded-3xl border border-(--border) bg-(--surface)/80 p-6 text-sm"
			>
				{#if step === 'model'}
					<h1>{choices.allowed.length ? m.setup_managed() : m.setup_model()}</h1>
					{#if choices.allowed.length}
						{#each choices.allowed as choice (choice.id)}
							<div class="space-y-3 rounded-xl border border-(--border) p-3">
								<div class="flex items-center justify-between gap-2">
									<strong class="min-w-0 break-all">{choice.id}</strong>
									<label class="flex shrink-0 items-center gap-1.5 text-xs"
										><input
											type="radio"
											name="default"
											checked={choices.selected === choice.id}
											onchange={() => send('default', choice.id)}
										/>{choices.selected === choice.id
											? m.setup_default()
											: m.setup_make_default()}</label
									>
								</div>
								<div class="flex flex-wrap items-end gap-3 text-xs">
									<label class="min-w-24 flex-1"
										>{m.setup_limit()}<input
											type="number"
											min="1"
											value={choice.context}
											onchange={(event) =>
												send('edit', choice.id, {
													...choice,
													context: event.currentTarget.valueAsNumber
												})}
										/></label
									>
									<label class="flex items-center gap-1.5 pb-2.5"
										><input
											type="checkbox"
											checked={choice.images}
											onchange={(event) =>
												send('edit', choice.id, { ...choice, images: event.currentTarget.checked })}
										/>{m.setup_images()}</label
									>
								</div>
								{#if unknown === choice.id}<p class="text-xs">{m.setup_unknown()}</p>{/if}
								{#if (choice.context ?? 0) < 16384}<p
										class="rounded-lg bg-amber-500/10 p-2 text-xs leading-relaxed"
									>
										{m.setup_small()}
									</p>{/if}
								<div class="flex items-center justify-between gap-2 text-xs">
									{#if tested === choice.id}<span role="status">✓ {m.setup_reply()}</span>{/if}
									{#if choices.allowed.length > 1}<button
											class="remove"
											onclick={() => send('remove', choice.id)}>{m.setup_remove()}</button
										>{/if}
								</div>
							</div>
						{/each}
					{/if}
					{#if choices.allowed.length && !adding}
						<button
							class="subtle"
							onclick={() => {
								adding = true;
								error = '';
								if (!ids.length) void send('probe');
							}}>+ {m.setup_more()}</button
						>
					{:else}
						{#if !choices.allowed.length}<p>
								{info.docker ? m.setup_docker_hint() : m.setup_hint()}
							</p>{/if}
						<label
							>{m.setup_address()}<input
								type="url"
								placeholder={info.docker
									? 'http://host.docker.internal:11434/v1'
									: 'http://127.0.0.1:8080/v1'}
								bind:value={address}
								oninput={() => {
									ids = [];
									key = '';
								}}
							/></label
						>
						<label
							>{m.setup_key()}<input
								autocomplete="off"
								type="password"
								placeholder={choices.hasKey && address === choices.address
									? m.setup_key_saved()
									: ''}
								bind:value={key}
								oninput={() => (ids = [])}
							/></label
						>
						{#if ids.length}
							<label
								>{m.setup_select()}<select bind:value={selected}
									>{#each ids as id (id)}<option value={id}>{id}</option>{/each}</select
								></label
							>
							<p class="text-xs">{replace ? m.setup_replace() : m.setup_explain()}</p>
							<button class="primary" onclick={() => send('connect', selected)}
								>{testing
									? m.setup_wait()
									: choices.allowed.some((c) => c.id === selected)
										? m.setup_again()
										: m.setup_allow()}</button
							>
						{:else}<button class="primary" disabled={!address} onclick={() => send('probe')}
								>{m.setup_test()}</button
							>{/if}
					{/if}
					{#if choices.allowed.length || info.model}<button
							class:primary={!adding}
							onclick={() => send('continue')}>{m.setup_continue()}</button
						>{/if}
				{:else if step === 'notes'}
					<h1>{m.setup_notes()}</h1>
					<p>{m.setup_notes_hint()}</p>
					<label>{m.setup_folder()}<input bind:value={folder} /></label>
					<button class="primary" onclick={() => send('notes')}>{m.setup_next()}</button>
					<button onclick={() => send('skip')}>{m.setup_skip()}</button>
				{:else}
					<h1>{m.setup_name()}</h1>
					<p>{m.setup_name_hint()}</p>
					{#if info.docker && info.locked}<p>{m.setup_docker_notes({ folder })}</p>{/if}
					<label
						>{m.settings_assistant_name()}<input
							bind:value={name}
							oninput={(event) => {
								name = event.currentTarget.value;
								rename();
							}}
							maxlength="24"
							aria-invalid={!!name && !validAssistantName(name)}
						/></label
					>
					<button class="primary" disabled={!!name && !validAssistantName(name)} onclick={finish}
						>{m.setup_start()}</button
					>
				{/if}
			</fieldset>
			{#if !info.tools || !info.go || !info.browser || !info.python}
				<details class="mt-5 px-2 text-sm text-(--fg-muted)">
					<summary class="cursor-pointer font-medium">{m.setup_optional()}</summary>
					<ul class="mt-2 list-disc space-y-1 pl-5">
						{#if !info.tools}<li>
								{isolationWarning(info.isolation)}
							</li>{/if}
						{#if info.docker}
							{#if !info.go || !info.browser || !info.python}<li>
									{m.setup_docker_missing()}
								</li>{/if}
						{:else}{#if !info.go}<li>
									{m.setup_go()}
								</li>{/if}{#if !info.browser}<li>{m.setup_browser()}</li>{/if}{#if !info.python}<li>
									{m.setup_python()}
								</li>{/if}{/if}
					</ul>
				</details>
			{/if}
		{/if}
		{#if error}<p role="alert" class="mt-4 text-sm">{error}</p>{/if}
	</div>
</main>

<style>
	h1 {
		font-size: 1.35rem;
		line-height: 1.3;
		font-weight: 600;
		letter-spacing: -0.03em;
	}
	p {
		color: var(--fg-muted);
	}
	label {
		font-weight: 500;
	}
	select,
	input,
	button {
		width: 100%;
		border-radius: 0.8rem;
		padding: 0.75rem;
		font: inherit;
	}
	select,
	input {
		display: block;
		margin-top: 0.4rem;
		border: 1px solid var(--border);
		font-weight: 400;
		background: var(--surface);
	}
	button {
		cursor: pointer;
		font-weight: 600;
	}
	button:disabled {
		opacity: 0.55;
		cursor: default;
	}
	.primary {
		background: var(--fg);
		color: var(--bg);
	}
	input[type='radio'],
	input[type='checkbox'] {
		width: 1rem;
		height: 1rem;
		accent-color: var(--accent);
		margin: 0;
		padding: 0;
		cursor: pointer;
	}
	input[type='number'] {
		padding: 0.55rem;
		width: 100%;
		min-width: 0;
	}
	.remove {
		width: auto;
		margin-left: auto;
		padding: 0;
		color: var(--fg-muted);
	}
	.subtle {
		border: 1px solid var(--border);
	}
</style>
