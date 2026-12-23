<script lang="ts">
	import ModelError from './ModelError.svelte';
	import { untrack } from 'svelte';
	import { goto, snapshot } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { ArrowDown, Menu as MenuIcon, PanelLeft, SquarePen, Tag } from '@lucide/svelte';
	import Menu from '#lib/components/ui/Menu.svelte';
	import Orb from '#lib/components/Orb.svelte';
	import { errorText } from '#lib/errors';
	import { abortRun, getSessions, respondToUi } from '#lib/chat.remote';
	import { ChatState } from '#lib/chat/chat-state.svelte';
	import { clockTime } from '#lib/chat/time';
	import { changeId, isLocal, localId, type QueuedMessage } from '#lib/offline/changes';
	import { offline } from '#lib/offline/store.svelte';
	import { offlineQuery } from '#lib/offline/query.svelte';
	import { WifiOff } from '@lucide/svelte';
	import { getShell } from '#lib/chat/shell.svelte';
	import { countTags } from '#lib/chat/tags';
	import { buildTranscript, toolResults, userText } from '#lib/chat/transcript';
	import { waitingSubagents } from '#lib/chat/subagents';
	import { deviceLocation } from '#lib/location.svelte';
	import type { ImageContent, ModelInfo, ModelRef, ThinkingLevel } from '#lib/pi/types';
	import { m } from '#lib/paraglide/messages.js';
	import AssistantTurn from './AssistantTurn.svelte';
	import Composer from './Composer.svelte';
	import ContextRing from './ContextRing.svelte';
	import EmptyState from './EmptyState.svelte';
	import EventCard from './EventCard.svelte';
	import SubagentsPanel from './SubagentsPanel.svelte';
	import Toasts from './Toasts.svelte';
	import UiDialog from './UiDialog.svelte';
	import TagEditor from './TagEditor.svelte';
	import UserMessage from './UserMessage.svelte';

	let { id }: { id?: string } = $props();

	const shell = getShell();
	const { catalog } = shell;

	let chat = $state<ChatState>();
	$effect(() => {
		if (!id) {
			chat = undefined;
			return;
		}
		const state = new ChatState(id, () => offline.copyOf(id));
		state.pendingPrompt = shell.takeHandoff(id);
		void offline.opened(id);
		// Started offline: the model it will be made with. Read once: the chat does not start over as the queue moves.
		untrack(() => {
			const made = offline.queue.changes.find((c) => c.kind === 'chat' && c.chat === id);
			if (made?.kind === 'chat')
				state.assume(made.model, made.thinkingLevel, findModel(made.model)?.thinkingLevels ?? []);
		});
		state.onSettled = () => shell.refreshSessions();
		state.onDeleted = () => {
			shell.refreshSessions();
			void goto(resolve('/(chat)'));
		};
		// Untracked: what connecting reads (whether the copy is shown) must not start the chat over.
		untrack(() => state.connect());
		chat = state;
		stick = true;
		return () => state.dispose();
	});

	// Model and effort for a chat that does not exist yet.
	let draftModel = $state<ModelRef>(catalog.defaultModel);
	let draftLevel = $state<ThinkingLevel>(catalog.defaultThinkingLevel);

	const findModel = (ref: ModelRef | undefined) =>
		catalog.models.find((x) => x.provider === ref?.provider && x.id === ref?.id);
	const modelName = (provider: string, modelId: string) =>
		findModel({ provider, id: modelId })?.name ?? modelId;

	const model = $derived(chat ? chat.model : draftModel);
	const thinkingLevel = $derived(chat ? chat.thinkingLevel : draftLevel);
	const thinkingLevels = $derived(
		chat?.loaded ? chat.thinkingLevels : (findModel(draftModel)?.thinkingLevels ?? [])
	);

	const items = $derived(chat ? buildTranscript(chat.messages, chat.streamingMessage) : []);
	/** Written offline, not sent yet. */
	const waiting = $derived(chat ? offline.queued(chat.id) : []);
	// A chat started offline that the server made: it is that chat from now on.
	$effect(() => {
		const real = id && isLocal(id) ? offline.queue.ids[id] : undefined;
		if (real) void goto(resolve('/(chat)/c/[id]', { id: real }), { replaceState: true });
	});
	const lastTurn = $derived(items.findLast((item) => item.kind === 'turn')?.key);
	const results = $derived(chat ? toolResults(chat.messages) : new Map());
	const cwd = $derived(chat?.cwd);
	/** Nested calls a guard question is about, so their cards show they wait for the user. */
	const waitingCalls = $derived(
		new Set(
			(chat?.uiRequests ?? []).flatMap((r) =>
				r.method === 'confirm' && r.toolCallId ? [r.toolCallId] : []
			)
		)
	);
	/** Child ids a guard question is about, so the panel marks the child waiting. */
	const waitingSubagentIds = $derived(waitingSubagents(chat?.uiRequests ?? []));
	/** Widgets other than the subagents status lines, which the panel replaces on the web. */
	const otherWidgets = $derived(
		Object.entries(chat?.widgets ?? {}).filter(([key]) => key !== 'subagents')
	);
	const empty = $derived(
		!chat || (chat.loaded && items.length === 0 && !chat.pendingPrompt && waiting.length === 0)
	);
	const title = $derived.by(() => {
		if (!chat) return m.new_chat();
		if (chat.name) return chat.name;
		const first = chat.messages.find((x) => x.role === 'user');
		const text = first ? userText(first) : (chat.pendingPrompt?.text ?? waiting[0]?.text);
		return text?.replace(/\s+/g, ' ').trim().slice(0, 80) || m.new_chat();
	});
	const working = $derived(
		!!chat?.isStreaming && !chat.streamingMessage && Object.keys(chat.runningTools).length === 0
	);

	let composer = $state<Composer>();

	// What a page's `ask` put here (`shell.prefill`): in the box, for the user to read and send.
	$effect(() => {
		if (!composer) return;
		void shell.prefillTick;
		const text = shell.takePrefill(id ?? 'new');
		if (text) composer.setText(text);
	});

	/** Keep level valid when switching models in a draft chat (sessions clamp server-side). */
	function clampLevel(info: ModelInfo, level: ThinkingLevel): ThinkingLevel {
		if (info.thinkingLevels.includes(level)) return level;
		if (info.thinkingLevels.includes('medium')) return 'medium';
		return info.thinkingLevels.at(-1) ?? 'off';
	}

	/** A chat's model or effort: at once (the change comes back over the stream), or when the network is back, shown meanwhile. */
	async function changeChat(model?: ModelInfo, level?: ThinkingLevel) {
		const state = chat;
		if (!state) return;
		const ref = model && { provider: model.provider, id: model.id };
		const assume = () =>
			state.assume(
				ref ?? state.model!,
				level ?? (model ? clampLevel(model, state.thinkingLevel) : state.thinkingLevel),
				model?.thinkingLevels ?? state.thinkingLevels
			);
		if (isLocal(state.id)) {
			await offline.changeNewChat(state.id, ref, level);
			assume();
			return;
		}
		const outcome = await offline.submit({
			kind: 'chat-model',
			id: changeId(),
			madeAt: Date.now(),
			chat: state.id,
			model: ref,
			thinkingLevel: level
		});
		if (outcome.kind === 'queued') assume();
		else if (outcome.kind === 'refused') state.toast(outcome.message, 'error');
		else if (outcome.kind === 'needs-you') state.toast(m.needs_you_toast(), 'error');
	}

	function onModelChange(info: ModelInfo) {
		if (!chat) {
			draftModel = { provider: info.provider, id: info.id };
			draftLevel = clampLevel(info, draftLevel);
			return;
		}
		void changeChat(info);
	}

	function onThinkingChange(level: ThinkingLevel) {
		if (!chat) {
			draftLevel = level;
			return;
		}
		void changeChat(undefined, level);
	}

	let startError = $state<string>();

	const sessions = offlineQuery(getSessions(), () => offline.chats);
	const tags = $derived(sessions.current?.find((s) => s.id === id)?.tags ?? []);
	/** Tags on other chats, most used first, to pick from. */
	const knownTags = $derived(countTags(sessions.current ?? []).map(([tag]) => tag));
	let tagsOpen = $state(false);

	async function onsend(text: string, images: ImageContent[], behavior: 'steer' | 'followUp') {
		// Asked for alongside the rest; usually at hand, since it is watched.
		const locating = deviceLocation.current();
		const madeAt = Date.now();
		const message = async (
			chat: string,
			behavior?: 'steer' | 'followUp'
		): Promise<QueuedMessage> => {
			const fix = await locating;
			return {
				kind: 'message',
				id: changeId(),
				madeAt,
				chat,
				text,
				images,
				behavior,
				location: fix ?? undefined
			};
		};
		if (!chat) {
			startError = undefined;
			try {
				const local = localId();
				const made = await offline.submit({
					kind: 'chat',
					id: changeId(),
					madeAt,
					chat: local,
					model: draftModel,
					thinkingLevel: draftLevel
				});
				if (made.kind === 'refused') throw new Error(made.message);
				if (made.kind === 'needs-you') return false;
				if (made.kind === 'queued') {
					// Offline: the chat and its first message wait for the network, shown meanwhile.
					await offline.submit(await message(local));
					await offline.moveVoice('new', local);
					await goto(resolve('/(chat)/c/[id]', { id: local }));
					return true;
				}
				const newId = made.result as string;
				await offline.moveVoice('new', newId);
				shell.handoff(newId, text, images);
				const sent = await offline.submit(await message(newId));
				if (sent.kind === 'refused') throw new Error(sent.message);
				await goto(resolve('/(chat)/c/[id]', { id: newId }));
				shell.refreshSessions();
				return true;
			} catch (err) {
				startError = errorText(err);
				return false;
			}
		}

		const state = chat;
		if (!state.isStreaming) state.pendingPrompt = { text, images };
		stick = true;
		scrollToBottom('smooth');
		const outcome = await offline.submit(await message(state.id, behavior));
		if (outcome.kind === 'sent') return true;
		state.pendingPrompt = undefined;
		if (outcome.kind === 'refused') {
			state.toast(outcome.message, 'error');
			return false;
		}
		if (outcome.kind === 'needs-you') state.toast(m.needs_you_toast(), 'error');
		// Queued: shown as waiting to be sent instead.
		return true;
	}

	async function onstop() {
		if (!chat) return;
		try {
			const restored = await abortRun(chat.id);
			if (restored.length && composer) {
				const current = composer.getText().trim();
				composer.setText([...restored, ...(current ? [current] : [])].join('\n\n'));
			}
		} catch (err) {
			chat.toast(errorText(err), 'error');
		}
	}

	// ------------------------------------------------------------ scrolling

	let scroller = $state<HTMLElement>();
	let content = $state<HTMLElement>();
	/** Follow new output while the user is at the bottom. */
	let stick = $state(true);

	function scrollToBottom(behavior: ScrollBehavior = 'instant') {
		scroller?.scrollTo({ top: scroller.scrollHeight, behavior });
	}

	function onscroll() {
		// Scrolling back to a saved position is not the user leaving or reaching the bottom.
		if (!scroller || restoreTop !== undefined) return;
		stick = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 80;
	}

	/**
	 * Where to scroll back to, e.g. after going back from a note: held while
	 * the transcript loads and lays out, until the user scrolls themselves.
	 */
	let restoreTop: number | undefined;
	let restoreTimer: ReturnType<typeof setTimeout> | undefined;

	// Coming back (from a note the chat links, say) lands where you were, not at the bottom.
	snapshot<number | undefined>({
		id: 'chat-scroll',
		capture: () => (stick || !scroller ? undefined : scroller.scrollTop),
		restore: (top) => {
			if (top === undefined) return;
			restoreTop = top;
			stick = false;
			applyRestore();
		}
	});

	function applyRestore() {
		if (restoreTop === undefined || !scroller || !chat?.loaded) return;
		scroller.scrollTop = restoreTop;
		// Code highlighting, diagrams and widgets settle soon after the transcript renders.
		restoreTimer ??= setTimeout(() => {
			restoreTop = undefined;
			restoreTimer = undefined;
			onscroll();
		}, 1000);
	}

	function cancelRestore() {
		clearTimeout(restoreTimer);
		restoreTimer = undefined;
		restoreTop = undefined;
	}

	$effect(() => {
		const el = scroller;
		if (!el) return;
		el.addEventListener('wheel', cancelRestore, { passive: true });
		el.addEventListener('touchstart', cancelRestore, { passive: true });
		return () => {
			el.removeEventListener('wheel', cancelRestore);
			el.removeEventListener('touchstart', cancelRestore);
		};
	});

	$effect(() => {
		if (!content) return;
		const observer = new ResizeObserver(() => {
			if (restoreTop !== undefined) applyRestore();
			else if (stick) scrollToBottom();
		});
		observer.observe(content);
		return () => observer.disconnect();
	});

	$effect(() => {
		document.title = chat ? `${title} · Kemiri Assistant` : 'Kemiri Assistant';
	});
</script>

<div class="flex h-full min-w-0 flex-col">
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
		<h1 class="min-w-0 flex-1 truncate px-1.5 text-[0.9375rem] font-semibold">
			{#if chat}{title}{/if}
		</h1>
		{#if chat?.contextUsage}
			<ContextRing usage={chat.contextUsage} />
		{/if}
		{#if chat && !chat.connected && chat.loaded}
			<!-- Out of reach, the chat is the browser's copy; otherwise the stream is coming back. -->
			<span class="px-2 text-xs text-(--warning)"
				>{offline.reachable ? m.reconnecting() : m.offline_short()}</span
			>
		{/if}
		{#if chat && id}
			<Menu bind:open={tagsOpen} title={m.chat_tags()} align="end" side="below" width="w-72">
				{#snippet trigger({ toggle, open })}
					<button
						type="button"
						class="icon-btn relative size-9"
						class:text-(--color-accent-2)={tags.length > 0}
						onclick={toggle}
						aria-expanded={open}
						aria-label={m.chat_tags()}
						title={m.chat_tags()}
					>
						<Tag class="size-4.5" />
						{#if tags.length}
							<span
								class="absolute top-1 right-1 grid size-3.5 place-items-center rounded-full bg-(--color-accent-2) text-[0.5625rem] font-bold text-white"
								>{tags.length}</span
							>
						{/if}
					</button>
				{/snippet}
				<TagEditor sessionId={id} {tags} known={knownTags} />
			</Menu>
		{/if}
		<a
			href={resolve('/(chat)')}
			class="icon-btn size-9 {shell.collapsed ? '' : 'lg:hidden'}"
			aria-label={m.new_chat()}
			title={m.new_chat()}
		>
			<SquarePen class="size-4.5" />
		</a>
	</header>

	<div class="relative min-h-0 flex-1">
		<div
			bind:this={scroller}
			{onscroll}
			class="absolute inset-0 [scrollbar-gutter:stable] overflow-x-hidden overflow-y-auto overscroll-contain"
		>
			<div
				bind:this={content}
				class="mx-auto flex min-h-full w-full max-w-3xl flex-col px-4 sm:px-6"
			>
				{#if empty}
					<EmptyState onpick={(text) => composer?.setText(text)} />
				{:else if chat && !chat.loaded}
					<div class="flex flex-1 items-center justify-center"><Orb size={36} active /></div>
				{:else if chat}
					<div class="flex flex-col gap-6 pt-2 pb-8">
						{#each items as item (item.key)}
							{#if item.kind === 'user'}
								<UserMessage
									text={userText(item.message)}
									timestamp={item.message.timestamp}
									images={typeof item.message.content === 'string'
										? []
										: item.message.content.filter((c) => c.type === 'image')}
								/>
							{:else if item.kind === 'turn'}
								<AssistantTurn
									speechEnabled={catalog.speech}
									messages={item.messages}
									streaming={item.streaming}
									{results}
									runningTools={chat.runningTools}
									nestedCalls={chat.nestedCalls}
									waiting={waitingCalls}
									{cwd}
									notes={chat.notes}
									{modelName}
									latest={item.key === lastTurn}
									live={chat.isStreaming && item.key === lastTurn}
									chat={id && !isLocal(id) ? id : undefined}
									title={chat.name}
								/>
							{:else}
								<EventCard {item} />
							{/if}
						{/each}

						{#each waiting as queued (queued.id)}
							<div class="flex flex-col items-end gap-1">
								<UserMessage text={queued.text} images={queued.images ?? []} pending />
								<p class="flex items-center gap-1.5 text-xs text-(--fg-subtle)">
									<WifiOff class="size-3" />
									{m.queued_message({ time: clockTime(queued.madeAt) })}
								</p>
							</div>
						{/each}

						{#if chat.pendingPrompt}
							<UserMessage
								text={chat.pendingPrompt.text}
								images={chat.pendingPrompt.images}
								pending
							/>
						{/if}

						{#if working || chat.pendingPrompt || chat.retry || chat.compacting}
							<div class="flex animate-rise items-center gap-3 text-sm sm:gap-4">
								<Orb size={26} active />
								<span class="shimmer-text font-medium">
									{#if chat.compacting}
										{m.compacting()}
									{:else if chat.retry}
										{m.retrying({ attempt: chat.retry.attempt, max: chat.retry.maxAttempts })}
									{:else}
										{m.working()}
									{/if}
								</span>
							</div>
							{#if chat.retry}
								<div class="-mt-4 ml-10 text-xs break-words text-(--fg-subtle) sm:ml-[2.625rem]">
									<ModelError error={chat.retry.errorMessage} />
								</div>
							{/if}
						{/if}
					</div>
				{/if}
			</div>
		</div>

		{#if !stick && chat?.loaded && items.length}
			<button
				type="button"
				class="absolute bottom-3 left-1/2 grid size-9 -translate-x-1/2 place-items-center rounded-full border border-(--border) shadow-(--shadow-lg) glass"
				onclick={() => {
					stick = true;
					scrollToBottom('smooth');
				}}
				aria-label={m.scroll_to_bottom()}
			>
				<ArrowDown class="size-4" />
			</button>
		{/if}
	</div>

	<div
		class="mx-auto w-full max-w-3xl shrink-0 px-2 pb-[max(env(safe-area-inset-bottom),0.5rem)] sm:px-4 sm:pb-4"
	>
		{#if chat && (chat.queue.steering.length || chat.queue.followUp.length)}
			<div class="mb-2 flex flex-col gap-1 px-2">
				{#each chat.queue.steering as text, i (`s${i}`)}
					<p class="truncate text-xs text-(--fg-subtle)">
						<span class="font-semibold text-(--color-accent-2)">{m.steer()}:</span>
						{text}
					</p>
				{/each}
				{#each chat.queue.followUp as text, i (`f${i}`)}
					<p class="truncate text-xs text-(--fg-subtle)">
						<span class="font-semibold text-(--color-accent-3)">{m.follow_up()}:</span>
						{text}
					</p>
				{/each}
			</div>
		{/if}

		{#if chat && chat.subagents.length}
			<SubagentsPanel
				subagents={chat.subagents}
				waiting={waitingSubagentIds}
				{modelName}
				chat={isLocal(chat.id) ? undefined : chat.id}
				online={offline.reachable}
				cwd={chat.cwd}
				notes={chat.notes}
			/>
		{/if}

		{#if chat && (Object.keys(chat.statuses).length || otherWidgets.length)}
			<div class="mb-2 flex flex-col gap-1.5 px-2">
				{#each otherWidgets as [key, lines] (key)}
					<pre
						class="overflow-x-auto rounded-xl border border-(--border) bg-(--surface) px-3 py-2 font-mono text-xs text-(--fg-muted)">{lines.join(
							'\n'
						)}</pre>
				{/each}
				{#if Object.keys(chat.statuses).length}
					<p class="flex flex-wrap gap-x-3 text-xs text-(--fg-subtle)">
						{#each Object.entries(chat.statuses) as [key, text] (key)}
							<span>{text}</span>
						{/each}
					</p>
				{/if}
			</div>
		{/if}

		{#if startError}
			<p class="mb-2 px-3 text-sm text-(--danger)">{startError}</p>
		{/if}

		<Composer
			bind:this={composer}
			chat={id ?? 'new'}
			models={catalog.models}
			{model}
			{thinkingLevel}
			{thinkingLevels}
			streaming={chat?.isStreaming ?? false}
			disabled={!!chat && !chat.loaded}
			{onModelChange}
			{onThinkingChange}
			{onsend}
			{onstop}
		/>
	</div>
</div>

{#if chat}
	<Toasts toasts={chat.toasts} ondismiss={(toastId) => chat?.dismissToast(toastId)} />
	{#if chat.uiRequests[0]}
		{@const request = chat.uiRequests[0]}
		{#key request.id}
			<UiDialog
				{request}
				offline={!offline.reachable}
				onrespond={(response) => {
					// `request` follows the queue, which answering empties: keep the one answered.
					const state = chat;
					const asked = request;
					if (!state || !asked) return;
					void state.answer(asked, () =>
						respondToUi({ sessionId: state.id, requestId: asked.id, response })
					);
				}}
			/>
		{/key}
	{/if}
{/if}
