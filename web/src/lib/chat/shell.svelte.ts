import { createContext } from 'svelte';
import type { ImageContent, ModelCatalog } from '#lib/pi/types';
import type { PendingPrompt } from './chat-state.svelte';

/** The artifact whose page sits beside the chat (or over it on a phone). */
export interface OpenArtifact {
	id: string;
	title: string;
}

/** Layout state shared between the chat shell and the chat view. */
export class Shell {
	isolation = $state<'on' | 'off' | 'unavailable' | 'error'>();
	isolationReason = $state<string>();
	private isolationRequest = 0;
	async toolIsolation(choice?: 'isolate' | 'allow-host-access') {
		const id = ++this.isolationRequest;
		try {
			const response = await fetch(
				'/api/tool-isolation',
				choice
					? {
							method: 'POST',
							headers: { 'content-type': 'application/json' },
							body: JSON.stringify({ choice })
						}
					: { cache: 'no-store' }
			);
			if (!response.ok) throw Error();
			const { status, reason } = await response.json();
			if (id === this.isolationRequest) this.isolationReason = reason;
			if (id === this.isolationRequest) this.isolation = status;
		} catch {
			if (id === this.isolationRequest && this.isolation !== 'off') this.isolation = 'error';
		}
	}

	/** Mobile/tablet drawer. */
	drawerOpen = $state(false);
	/** Desktop sidebar hidden by the user. */
	collapsed = $state(false);
	/**
	 * The artifact open next to the chat. A card opens it; `ask` from a page
	 * keeps it while it moves the chat. Cleared by the panel's back button.
	 */
	artifact = $state<OpenArtifact>();
	/** What a page's `ask` put in a composer, or one the chat that is not there yet keeps. */
	// Read once by the chat that takes it; nothing renders from it.
	// eslint-disable-next-line svelte/prefer-svelte-reactivity
	private prefills = new Map<string, string>();
	/** Bumped when a prefill arrives, so the composer that is already open takes it. */
	prefillTick = $state(0);

	/**
	 * The first prompt of a chat created on the start page, shown optimistically
	 * by the chat page until the server echoes it back.
	 */
	// Read once by the next page; nothing renders from it, so it need not be reactive.
	// eslint-disable-next-line svelte/prefer-svelte-reactivity
	private handoffs = new Map<string, PendingPrompt>();

	/** The models and the defaults of new chats; the settings page changes the latter. */
	catalog = $state<ModelCatalog>()!;

	constructor(
		catalog: ModelCatalog,
		readonly refreshSessions: () => void
	) {
		this.catalog = catalog;
	}

	handoff(id: string, text: string, images: ImageContent[]) {
		this.handoffs.set(id, { text, images });
	}

	takeHandoff(id: string): PendingPrompt | undefined {
		const prompt = this.handoffs.get(id);
		this.handoffs.delete(id);
		return prompt;
	}

	/** Opens an artifact's page beside the chat. */
	openArtifact(id: string, title: string) {
		this.artifact = { id, title };
	}

	closeArtifact() {
		this.artifact = undefined;
	}

	/** Puts `text` in `chat`'s composer (`'new'` for a chat not started yet), to read and send. */
	prefill(chat: string, text: string) {
		this.prefills.set(chat, text);
		this.prefillTick++;
	}

	takePrefill(chat: string): string | undefined {
		const text = this.prefills.get(chat);
		this.prefills.delete(chat);
		return text;
	}
}

export const [getShell, setShell] = createContext<Shell>();
