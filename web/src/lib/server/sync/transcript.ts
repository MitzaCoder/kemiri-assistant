import { SessionManager } from '@earendil-works/pi-coding-agent';
import type {
	AgentMessage,
	ImageContent,
	ModelRef,
	SubagentInfo,
	SubagentTranscript,
	TextContent,
	ThinkingLevel
} from '#lib/pi/types';
import type { ChatTranscript } from '#lib/sync/types';
import type { MediaStore } from '#lib/server/media';
import { withEndTimes } from '#lib/server/pi/end-times';
import { SUBAGENTS_ENTRY } from '#lib/pi/subagents';
import { fileRevision } from './version';

export interface TranscriptDeps {
	/** Where the images go, kept for the chat (`chat:<id>`). */
	media: MediaStore;
	/** The notes vault's names, as snapshots carry them. */
	notes: string[];
	thinkingLevels: (model: ModelRef | undefined) => Promise<ThinkingLevel[]>;
}

type Block = TextContent | ImageContent;

/**
 * A chat's copy for offline, from its session file alone: no pi session
 * starts, so no model, extension or run. The messages are those its
 * snapshot shows (the current branch, compacted, with the end times),
 * except that each image moves into the media store and stays only as its
 * id: the text is small to sync again, and each image is fetched once.
 * An image the store does not take (too big) stays inline.
 */
export async function readTranscript(file: string, deps: TranscriptDeps): Promise<ChatTranscript> {
	// Before reading: a write in between makes the copy newer than its revision, never older.
	const revision = (await fileRevision(file)) ?? '';
	const manager = SessionManager.open(file);
	const context = manager.buildSessionContext();
	const branch = manager.getBranch();
	const id = manager.getSessionId();
	const owner = `chat:${id}`;
	const media = new Set<string>();

	async function keep(block: Block): Promise<Block> {
		if (block.type !== 'image' || !block.data) return block;
		try {
			const file = await deps.media.addBytes(Buffer.from(block.data, 'base64'), owner);
			media.add(file.media);
			return { type: 'image', mimeType: block.mimeType, data: '', media: file.media };
		} catch {
			return block;
		}
	}

	const messages: AgentMessage[] = [];
	for (const message of withEndTimes(context.messages as unknown as AgentMessage[], branch)) {
		if (
			(message.role === 'user' || message.role === 'toolResult' || message.role === 'custom') &&
			Array.isArray(message.content) &&
			message.content.some((block) => block.type === 'image')
		) {
			const content: Block[] = [];
			for (const block of message.content) content.push(await keep(block));
			messages.push({ ...message, content } as AgentMessage);
		} else messages.push(message);
	}

	const model: ModelRef | undefined = context.model
		? { provider: context.model.provider, id: context.model.modelId }
		: undefined;
	// The parent's child records, last write per child: the panel's copy for offline.
	// Read every entry, not just the branch: a record is metadata, and a session
	// with only records has no branch to walk.
	const subagents = new Map<string, SubagentInfo>();
	for (const entry of manager.getEntries()) {
		if (entry.type !== 'custom' || entry.customType !== SUBAGENTS_ENTRY) continue;
		const record = entry.data as SubagentInfo | undefined;
		if (record?.id) subagents.set(record.id, record);
	}
	return {
		id,
		name: manager.getSessionName(),
		cwd: manager.getCwd(),
		notes: deps.notes,
		messages,
		model,
		thinkingLevel: context.thinkingLevel as ThinkingLevel,
		thinkingLevels: await deps.thinkingLevels(model),
		revision,
		media: [...media],
		subagents: [...subagents.values()]
	};
}

/**
 * The session file of one of a chat's children, from the parent's
 * `kemiri-assistant-subagents` record and the child sessions directory. Undefined when
 * the chat has no such record or its file is gone.
 */
export function childSessionFile(
	parentFile: string,
	childId: string,
	childrenDir: string,
	cwd: string
): string | undefined {
	let sessionId: string | undefined;
	for (const entry of SessionManager.open(parentFile).getEntries()) {
		if (entry.type !== 'custom' || entry.customType !== SUBAGENTS_ENTRY) continue;
		const record = entry.data as { id?: string; sessionId?: string } | undefined;
		if (record?.id === childId) sessionId = record.sessionId;
	}
	return sessionId ? SessionManager.findById(cwd, sessionId, childrenDir) : undefined;
}

/**
 * A subagent's own transcript, read-only in the panel. Online only: the child's
 * session file is read as it is, images inline, and it never reaches the model.
 * A child's file is small and read on demand, so nothing is cached here.
 */
export async function readSubagentTranscript(file: string): Promise<SubagentTranscript> {
	const manager = SessionManager.open(file);
	const branch = manager.getBranch();
	const context = manager.buildSessionContext();
	return {
		id: manager.getSessionId(),
		title: manager.getSessionName() ?? '',
		model: context.model
			? { provider: context.model.provider, id: context.model.modelId }
			: undefined,
		thinkingLevel: context.thinkingLevel as ThinkingLevel,
		messages: withEndTimes(context.messages as unknown as AgentMessage[], branch)
	};
}
