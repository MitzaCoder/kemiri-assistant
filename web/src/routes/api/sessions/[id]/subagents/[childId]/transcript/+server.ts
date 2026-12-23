import path from 'node:path';
import { error, json } from '@sveltejs/kit';
import { SessionId } from '#lib/server/api/chat';
import { param } from '#lib/server/api/http';
import { agentDir, cwd } from '#lib/server/pi/box';
import { chatFile } from '#lib/server/sync';
import { childSessionFile, readSubagentTranscript } from '#lib/server/sync/transcript';
import type { RequestHandler } from './$types';

/** Where a chat's children keep their sessions; see `createSubagentSession`. */
const childrenDir = (chatId: string) => path.join(agentDir, 'subagents', chatId);

/**
 * A subagent's own transcript (`SubagentTranscript`), read-only for the panel:
 * its session file under `agent/subagents/<chat>/`, found from the parent's
 * `kemiri-assistant-subagents` record. Online only, user-only; the file is read as it is
 * (images inline) and never reaches the model.
 */
export const GET: RequestHandler = async ({ params }) => {
	const chatId = param(params.id, SessionId);
	const file = chatFile(chatId);
	if (!file) error(404, 'Chat not found');
	const childFile = params.childId
		? childSessionFile(file, params.childId, childrenDir(chatId), cwd)
		: undefined;
	if (!childFile) error(404, 'Subagent not found');
	return json(await readSubagentTranscript(childFile));
};
