import type { ExtensionFactory } from '@earendil-works/pi-coding-agent';
import type { WidgetData } from '#lib/widgets/protocol';

/** What the guard (`server/pi/guard.ts`) needs to know about an app's agent tool. */
export interface ToolTrust {
	/** It only reads, so it runs without asking even in an untrusted chat. */
	readOnly?: boolean;
	/**
	 * Its only effect is data the user sees and judges before anything
	 * happens (a proposal to accept or dismiss), so it runs without asking
	 * even in an untrusted chat. Such a tool takes typed fields, runs no
	 * command, reaches no network and sends nothing anywhere.
	 */
	contained?: boolean;
	/** Its output is text others wrote: calling it makes the chat untrusted, under this source. */
	untrusted?: string;
}

/**
 * What devices keep of an app to show it offline (`docs/OFFLINE.md`,
 * `#lib/sync/types`), served by `/api/sync/<name>`.
 */
export interface OfflineDataset<T = unknown> {
	/**
	 * Changes whenever what `read` gives does. Cheap: every sync asks for
	 * every dataset's, and the server compares them every few seconds to
	 * nudge the phones.
	 */
	version(): string | Promise<string>;
	/**
	 * The data. `since` is a version the device has, for a dataset that can
	 * send only what changed since; others ignore it.
	 */
	read(since?: string): T | Promise<T>;
}

/**
 * A Kemiri Assistant app: one self-contained feature (phone notifications; later
 * workouts, meals, a budget) with its own database file, API routes,
 * screens on the web and Android, and tools for the agent.
 */
export interface AssistantApp {
	id: string;
	/** Agent tools, loaded as a pi extension in every web chat and scheduled run. */
	extension?: ExtensionFactory;
	/** How the guard treats each of the extension's tools; a tool left out asks when untrusted. */
	tools?: Record<string, ToolTrust>;
	/** What devices keep to show the app's screens offline; every app with screens has one. */
	offline?: OfflineDataset;
	/** Directories of data others wrote: reading them makes a chat untrusted. */
	untrustedDirs?: readonly { path: string; source: string }[];
	/** The user sent a message to a chat (from the web or Android), at `at` ms. */
	onUserMessage?: (sessionId: string, at: number) => void;
	/** A tool call in a chat made cards (`#lib/widgets/protocol`), their files kept. */
	onCards?: (cards: WidgetData[], sessionId: string) => void;
	/** A chat was deleted. */
	onChatDeleted?: (sessionId: string) => void;
	/** Starts background work, like deleting old data; returns what stops it. */
	start?: () => () => void;
}
