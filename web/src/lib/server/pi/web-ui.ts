import {
	initTheme,
	type ExtensionUIContext,
	type ExtensionUIDialogOptions,
	type Theme
} from '@earendil-works/pi-coding-agent';
import type { GuardCheck, UiRequest, UiResponse, WireEvent } from '#lib/pi/types';

// Where pi's initTheme() stores the active theme (a global Symbol.for key).
const THEME_KEY = Symbol.for('@earendil-works/pi-coding-agent:theme');

/**
 * Extensions may format text with the TUI theme even outside the TUI, and
 * pi reads `ui.theme` eagerly when binding, so provide the default theme.
 */
function getTheme(): Theme {
	const global = globalThis as Record<symbol, Theme | undefined>;
	if (!global[THEME_KEY]) initTheme();
	return global[THEME_KEY]!;
}

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

interface PendingRequest {
	request: UiRequest;
	resolve: (response: UiResponse) => void;
}

/**
 * Bridges pi's extension UI to the browser, like pi's RPC mode does for
 * its host: dialogs become `ui_request` events answered through
 * `respond()`, and fire-and-forget calls become notifications, status
 * lines and text widgets. TUI-only features (custom components, themes,
 * editor hooks) are no-ops.
 */
export class WebUi {
	readonly statuses = new Map<string, string>();
	readonly widgets = new Map<string, string[]>();
	private readonly pending = new Map<string, PendingRequest>();

	constructor(private readonly emit: (event: WireEvent) => void) {}

	get requests(): UiRequest[] {
		return [...this.pending.values()].map((p) => p.request);
	}

	get hasPending(): boolean {
		return this.pending.size > 0;
	}

	respond(id: string, response: UiResponse): boolean {
		const pending = this.pending.get(id);
		if (!pending) return false;
		pending.resolve(response);
		return true;
	}

	/** Resolve every open dialog as cancelled, e.g. when the session is disposed. */
	cancelAll() {
		for (const id of [...this.pending.keys()]) this.respond(id, { cancelled: true });
	}

	private dialog<T>(
		opts: ExtensionUIDialogOptions | undefined,
		fallback: T,
		request: DistributiveOmit<UiRequest, 'id'>,
		parse: (response: UiResponse) => T
	): Promise<T> {
		if (opts?.signal?.aborted) return Promise.resolve(fallback);
		const id = crypto.randomUUID();

		return new Promise<T>((resolve) => {
			let timer: ReturnType<typeof setTimeout> | undefined;
			const finish = (value: T) => {
				if (timer) clearTimeout(timer);
				opts?.signal?.removeEventListener('abort', onAbort);
				this.pending.delete(id);
				this.emit({ type: 'ui_resolved', id });
				resolve(value);
			};
			const onAbort = () => finish(fallback);

			opts?.signal?.addEventListener('abort', onAbort, { once: true });
			if (opts?.timeout) timer = setTimeout(onAbort, opts.timeout);

			const full = { ...request, id } as UiRequest;
			this.pending.set(id, {
				request: full,
				resolve: (response) => finish('cancelled' in response ? fallback : parse(response))
			});
			this.emit({ type: 'ui_request', request: full });
		});
	}

	/**
	 * Asks about a call the guard stopped (`guard.ts`): a confirmation that
	 * carries `check`, answered "once", "for this chat" (when `check.scope`
	 * offers it) or no. `toolCallId` names the call, so the chat marks a nested
	 * one. A dismissed or stopped dialog is a no.
	 */
	ask(
		question: {
			title: string;
			message: string;
			check: GuardCheck;
			toolCallId?: string;
			subagentId?: string;
		},
		signal?: AbortSignal
	): Promise<'once' | 'chat' | 'no'> {
		return this.dialog({ signal }, 'no' as const, { method: 'confirm', ...question }, (r) =>
			'confirmed' in r && r.confirmed ? (r.forChat && question.check.scope ? 'chat' : 'once') : 'no'
		);
	}

	readonly context: ExtensionUIContext = {
		select: (title, options, opts) =>
			this.dialog(opts, undefined, { method: 'select', title, options }, (r) =>
				'value' in r ? r.value : undefined
			),
		confirm: (title, message, opts) =>
			this.dialog(opts, false, { method: 'confirm', title, message }, (r) =>
				'confirmed' in r ? r.confirmed : false
			),
		input: (title, placeholder, opts) =>
			this.dialog(opts, undefined, { method: 'input', title, placeholder }, (r) =>
				'value' in r ? r.value : undefined
			),
		editor: (title, prefill) =>
			this.dialog(undefined, undefined, { method: 'editor', title, prefill }, (r) =>
				'value' in r ? r.value : undefined
			),
		notify: (message, type) => this.emit({ type: 'notify', message, level: type ?? 'info' }),
		setStatus: (key, text) => {
			if (text === undefined) this.statuses.delete(key);
			else this.statuses.set(key, text);
			this.emit({ type: 'status', key, text });
		},
		setWidget: (key: string, content: unknown) => {
			// Only plain text widgets can be shown outside the TUI.
			if (content !== undefined && !Array.isArray(content)) return;
			if (content === undefined) this.widgets.delete(key);
			else this.widgets.set(key, content as string[]);
			this.emit({ type: 'widget', key, lines: content as string[] | undefined });
		},
		onTerminalInput: () => () => {},
		setWorkingMessage: () => {},
		setWorkingVisible: () => {},
		setWorkingIndicator: () => {},
		setHiddenThinkingLabel: () => {},
		setFooter: () => {},
		setHeader: () => {},
		setTitle: () => {},
		custom: async () => undefined as never,
		pasteToEditor: () => {},
		setEditorText: () => {},
		getEditorText: () => '',
		addAutocompleteProvider: () => {},
		setEditorComponent: () => {},
		getEditorComponent: () => undefined,
		get theme(): Theme {
			return getTheme();
		},
		getAllThemes: () => [],
		getTheme: () => undefined,
		setTheme: () => ({ success: false, error: 'Themes are not available in the web UI' }),
		getToolsExpanded: () => false,
		setToolsExpanded: () => {}
	};
}
