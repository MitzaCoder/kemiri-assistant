import { homedir } from 'node:os';
import { existsSync, readFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { KEMIRI_ASSISTANT_AGENT_DIR, KEMIRI_ASSISTANT_NOTES, PI_CWD } from '$app/env/private';

/**
 * The Kemiri Assistant box: its own pi agent dir with settings, models, auth, AGENTS.md,
 * skills, extensions and sessions, instead of the user's ~/.pi/agent.
 */
export const agentDir = KEMIRI_ASSISTANT_AGENT_DIR
	? path.resolve(KEMIRI_ASSISTANT_AGENT_DIR)
	: path.resolve(process.cwd(), '..', 'agent');

/** Where the agent works: its tools start here and sessions are grouped by it. */
export const cwd = PI_CWD ? path.resolve(PI_CWD) : path.join(agentDir, 'workspace');

/** The user's position from the apps, for skill CLIs (see `location.ts`). */
export const locationDir = path.join(agentDir, 'location');

/** Chat data pi's session files have no place for: their tags (`tags.ts`). */
export const chatsDir = path.join(agentDir, 'chats');

/** The model each part of the app besides chats uses (`uses.ts`). */
export const modelUsesFile = path.join(agentDir, 'model-uses.db');

/** Where Kemiri Assistant apps keep their data, each in its own directory (`#lib/server/apps`). */
export const appsDir = path.join(agentDir, 'apps');

/** What keeping devices in sync needs (`#lib/server/sync`): the phones to nudge. */
export const syncDir = path.join(agentDir, 'sync');

// Parts of the pi SDK call getAgentDir() themselves, some at import time (its
// tools bin dir), so this module must load before the SDK: hooks.server.ts
// imports it first.
process.env.PI_CODING_AGENT_DIR = agentDir;
// Inherited by every command the agent runs, chats and scheduled tasks alike.
process.env.KEMIRI_ASSISTANT_LOCATION_DIR = locationDir;
// The `personal-notes` skill writes to the vault the notes page shows; unset,
// it falls back to the same `~/Notes` (`#lib/server/notes/vault`).
if (KEMIRI_ASSISTANT_NOTES)
	process.env.KEMIRI_ASSISTANT_NOTES = path.resolve(KEMIRI_ASSISTANT_NOTES);
export const notesConfigured = !!KEMIRI_ASSISTANT_NOTES;
export const notesFile = path.join(agentDir, 'notes-folder');
if (!KEMIRI_ASSISTANT_NOTES && existsSync(notesFile))
	process.env.KEMIRI_ASSISTANT_NOTES = readFileSync(notesFile, 'utf8');
mkdirSync(cwd, { recursive: true });

export const toolRoots = {
	workspace: cwd,
	skills: path.join(agentDir, 'skills'),
	location: locationDir,
	notes: process.env.KEMIRI_ASSISTANT_NOTES || path.join(homedir(), 'Notes'),
	artifacts: path.join(agentDir, 'artifacts'),
	web: process.cwd()
};
