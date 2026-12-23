import path from 'node:path';
import { readFileSync, realpathSync } from 'node:fs';
import {
	resolveModelScopeWithDiagnostics,
	type DefaultResourceLoader,
	type ModelRuntime
} from '@earendil-works/pi-coding-agent';
import type { Api, Model } from '@earendil-works/pi-ai';

// Kept free of SvelteKit imports so scripts/box-report.ts can load it too.

type LoaderOptions = ConstructorParameters<typeof DefaultResourceLoader>[0];

/**
 * pi 1.0's built-in extensions. The web app builds sessions through the SDK,
 * which adds none of them, but the box's settings could name one and a future
 * pi could load them by default. Disabling them here keeps a session's tools
 * exactly what the `kemiri-assistant-*` and app extensions register, so the guard sees
 * every call. The CLI (`scripts/kemiri-assistant`) still has them; this is the web app's.
 */
export const BUILTIN_EXTENSIONS = ['mcp', 'llama.cpp', 'codemode', 'tool-search'] as const;

function realpathOr(file: string) {
	try {
		return realpathSync(file);
	} catch {
		return path.resolve(file);
	}
}

function inside(dir: string, file: string) {
	return file.startsWith(`${dir}${path.sep}`);
}

/**
 * The owner's own facts, in the box but not in the repository: where they are,
 * their workplace, their notes vault. `AGENTS.md` says what the assistant does, this
 * says who for; `AGENTS.local.example.md` is the tracked shape of it.
 */
export const LOCAL_INSTRUCTIONS = 'AGENTS.local.md';

/** The local instructions, or nothing when the box has none (a fresh clone). */
function localInstructions(agentDir: string): { path: string; content: string } | undefined {
	const file = path.join(agentDir, LOCAL_INSTRUCTIONS);
	try {
		const content = readFileSync(file, 'utf8');
		return content.trim() ? { path: file, content } : undefined;
	} catch {
		return undefined;
	}
}

/**
 * Keeps pi to what the box provides. Besides the agent dir, pi reads AGENTS.md
 * from every ancestor of the cwd and skills from ~/.agents and ancestor
 * `.agents` dirs; those are dropped here. Box skills may be symlinks. The
 * owner's local instructions come last, after the box's `AGENTS.md`: they are
 * the more specific ones. pi downloads nothing by that name, so the file is
 * read here, at each reload (a new chat picks up an edit).
 */
export function boxFences(
	agentDir: string
): Pick<LoaderOptions, 'agentsFilesOverride' | 'skillsOverride' | 'disabledBuiltinExtensions'> {
	const skillsDir = path.join(agentDir, 'skills');
	const realSkillsDir = realpathOr(skillsDir);
	return {
		agentsFilesOverride: ({ agentsFiles }) => {
			const boxFiles = agentsFiles.filter((file) => path.dirname(file.path) === agentDir);
			const local = localInstructions(agentDir);
			return {
				agentsFiles:
					local && !boxFiles.some((file) => file.path === local.path)
						? [...boxFiles, local]
						: boxFiles
			};
		},
		skillsOverride: ({ skills, diagnostics }) => ({
			skills: skills.filter(
				(skill) =>
					inside(skillsDir, path.resolve(skill.filePath)) ||
					inside(realSkillsDir, realpathOr(skill.filePath))
			),
			diagnostics
		}),
		// Belt to the SDK's braces: a web session loads no built-in extension.
		disabledBuiltinExtensions: [...BUILTIN_EXTENSIONS]
	};
}

/**
 * Models the box allows: the `enabledModels` patterns of its settings.json,
 * among those with credentials. pi itself only uses that list for cycling.
 * Without patterns the box allows none: a missing setting must not open
 * every provider pi has credentials for.
 */
export async function allowedModels(
	runtime: ModelRuntime,
	patterns: string[] | undefined
): Promise<readonly Model<Api>[]> {
	if (!patterns?.length) return [];
	const { scopedModels } = await resolveModelScopeWithDiagnostics(patterns, runtime);
	return scopedModels.map((x) => x.model);
}
