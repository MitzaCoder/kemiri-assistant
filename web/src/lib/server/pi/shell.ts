import { createRequire } from 'node:module';
import { homedir, userInfo } from 'node:os';
import path from 'node:path';
import { Language, Parser, type Node } from 'web-tree-sitter';

// Kept free of SvelteKit imports, like untrusted.ts, so tests can load it alone.

/**
 * What a bash command does, as far as its text tells: the programs it runs
 * with their words, the files it writes through redirections, and what it
 * has that this reading does not follow. Parsed with tree-sitter's bash
 * grammar; what does not parse is `complex`, which the guard treats as
 * unknown rather than harmless.
 */
export interface ShellCommand {
	invocations: Invocation[];
	/** Files written through redirections (`>`, `>>`, `&>`, …): absolute, or undefined when built at run time. */
	writes: (string | undefined)[];
	/** It reads or writes `/dev/tcp` or `/dev/udp`, bash's own network. */
	network: boolean;
	/** Why the reading is incomplete: parse errors, functions, variables that change later commands. */
	complex: string[];
}

/** One word of a command. */
export interface Word {
	/** Its text after quoting and escapes, or undefined when the shell builds it at run time ($X, $(…)). */
	text?: string;
	/** Unquoted glob or brace characters: the shell may turn it into other words. */
	expands?: boolean;
}

/** One program a command runs. */
export interface Invocation {
	/** The program as written (`ls`, `./cfr`, `~/bin/x` with `~` expanded); undefined when built at run time. */
	name?: string;
	args: Word[];
	/** The directory it runs in, following `cd` before it; undefined when that cannot be told. */
	cwd?: string;
	/** Variables set just for it (`FOO=1 cmd`). */
	env: string[];
	/** It reads what a command before it in a pipeline writes. */
	piped: boolean;
	/** The program whose arguments it was found in (`sudo x`, `find -exec x`, `bash -c "x"`). */
	wrappedBy?: string;
}

interface State {
	cwd?: string;
}

let parser: Promise<Parser> | undefined;

function bashParser(): Promise<Parser> {
	parser ??= (async () => {
		const require = createRequire(import.meta.url);
		await Parser.init({ locateFile: () => require.resolve('web-tree-sitter/tree-sitter.wasm') });
		const language = await Language.load(require.resolve('tree-sitter-bash/tree-sitter-bash.wasm'));
		const p = new Parser();
		p.setLanguage(language);
		return p;
	})();
	return parser;
}

function username() {
	try {
		return userInfo().username;
	} catch {
		return undefined;
	}
}

/**
 * A leading `~` as bash expands it: `~` and `~me` are the user's home. Another
 * user's (`~root`), `~+` and `~-` are undefined, as this reading cannot tell
 * where they lead.
 */
function expandHome(text: string): string | undefined {
	if (!text.startsWith('~')) return text;
	const slash = text.indexOf('/');
	const user = text.slice(1, slash < 0 ? undefined : slash);
	if (user !== '' && user !== username()) return undefined;
	return path.join(homedir(), slash < 0 ? '' : text.slice(slash));
}

/** A path as a program would see it, from `cwd`; undefined when that cannot be told. */
export function resolvePath(given: string, cwd: string | undefined): string | undefined {
	const expanded = expandHome(given);
	if (expanded === undefined) return undefined;
	if (path.isAbsolute(expanded)) return path.normalize(expanded);
	return cwd === undefined ? undefined : path.resolve(cwd, expanded);
}

const unescape = (text: string) => text.replace(/\\(.)/gs, '$1');
const globs = (text: string) => /[*?[]/.test(text.replace(/\\./gs, ''));
const named = (node: Node) => node.namedChildren.filter((c): c is Node => c !== null);

/** The text of a word, if the shell does not build it at run time. */
function wordOf(node: Node, first = true): Word {
	switch (node.type) {
		case 'word': {
			// An escaped or quoted `~` is not expanded; nor is one whose user name has quotes in it.
			const tilde = first && node.text.startsWith('~');
			if (tilde && /^[^/]*\\/.test(node.text)) return {};
			return {
				text: tilde ? expandHome(unescape(node.text)) : unescape(node.text),
				expands: globs(node.text)
			};
		}
		case 'number':
			return { text: node.text };
		case 'raw_string':
			return { text: node.text.slice(1, -1) };
		case 'string': {
			const parts = named(node);
			if (parts.some((c) => c.type !== 'string_content')) return {};
			return { text: parts.map((c) => c.text.replace(/\\([$`"\\\n])/g, '$1')).join('') };
		}
		case 'concatenation': {
			let text = '';
			let expands = false;
			for (const [i, part] of named(node).entries()) {
				const word = wordOf(part, i === 0);
				if (word.text === undefined) return {};
				text += word.text;
				expands ||= Boolean(word.expands) || (part.type === 'word' && part.text === '{');
			}
			return { text, expands };
		}
		case 'brace_expression':
			return { text: node.text, expands: true };
		default:
			return {};
	}
}

const OUTPUT_REDIRECTS = new Set(['>', '>>', '&>', '&>>', '>|', '<>']);
const DEVICES = new Set(['/dev/null', '/dev/stdout', '/dev/stderr', '/dev/tty']);

/** Variables that change what later commands run or how: setting them makes a command not simple. */
export const INFLUENTIAL =
	/^(PATH|IFS|LD_\w+|BASH_ENV|ENV|PROMPT_COMMAND|PS4|SHELLOPTS|BASHOPTS|GLOBIGNORE|CDPATH|HOME|PYTHON\w*|NODE_\w+|PERL5\w*|RUBY\w*|GIT_\w+)$/;

/** Nodes `statement` reads, also when they are inside one it does not follow (`case`). */
const STATEMENTS = new Set([
	'command',
	'pipeline',
	'list',
	'redirected_statement',
	'subshell',
	'compound_statement',
	'if_statement',
	'while_statement',
	'for_statement',
	'c_style_for_statement',
	'case_statement',
	'function_definition',
	'negated_command',
	'test_command',
	'variable_assignment'
]);

class Reader {
	readonly result: ShellCommand = { invocations: [], writes: [], network: false, complex: [] };

	constructor(private readonly parse: (text: string) => Node | undefined) {}

	statement(node: Node, state: State, piped = false) {
		switch (node.type) {
			case 'program':
			case 'list':
			case 'compound_statement':
			case 'do_group':
			case 'else_clause':
			case 'elif_clause':
			case 'if_statement':
			case 'while_statement':
			case 'negated_command':
				for (const child of named(node)) this.statement(child, state);
				return;
			case 'subshell': {
				const inner = { ...state };
				for (const child of named(node)) this.statement(child, inner);
				return;
			}
			case 'pipeline':
				// Each part of a pipeline runs in a subshell of its own.
				named(node).forEach((child, i) => this.statement(child, { ...state }, i > 0));
				return;
			case 'redirected_statement':
				for (const child of named(node)) {
					if (child.type.endsWith('_redirect')) this.redirect(child, state);
					else this.statement(child, state, piped);
				}
				return;
			case 'for_statement':
			case 'c_style_for_statement': {
				const variable = node.childForFieldName('variable');
				if (variable && INFLUENTIAL.test(variable.text)) this.complex(`sets ${variable.text}`);
				for (const child of named(node)) {
					if (child.type === 'do_group' || child.type === 'compound_statement')
						this.statement(child, state);
					else this.substitutions(child, state);
				}
				return;
			}
			case 'test_command':
				this.substitutions(node, state);
				return;
			case 'variable_assignment': {
				const name = node.childForFieldName('name')?.text ?? '';
				if (INFLUENTIAL.test(name)) this.complex(`sets ${name}`);
				this.substitutions(node, state);
				return;
			}
			case 'command':
				this.command(node, state, piped);
				return;
			case 'comment':
				return;
			case 'function_definition': {
				this.complex('defines a function');
				// Its commands run wherever it is called: read them all the same.
				const body = node.childForFieldName('body');
				const inner = { ...state };
				if (body) this.statement(body, inner);
				// A call could change the directory: what follows starts from an unknown one.
				if (inner.cwd !== state.cwd) state.cwd = undefined;
				return;
			}
			default:
				if (node.type.endsWith('_redirect')) return this.redirect(node, state);
				// Anything else (case, declarations, arithmetic) still has its commands read.
				this.complex(`uses ${node.type}`);
				this.nested(node, state);
		}
	}

	/** The commands and substitutions anywhere in a node this reading does not follow. */
	nested(node: Node, state: State) {
		for (const child of named(node)) {
			if (STATEMENTS.has(child.type)) this.statement(child, state);
			else if (child.type === 'command_substitution' || child.type === 'process_substitution')
				this.substitutions(child, state);
			else this.nested(child, state);
		}
	}

	/** Command and process substitutions run too, wherever they are. */
	substitutions(node: Node, state: State) {
		if (node.type === 'command_substitution' || node.type === 'process_substitution') {
			const inner = { ...state };
			for (const child of named(node)) this.statement(child, inner);
			return;
		}
		for (const child of named(node)) this.substitutions(child, state);
	}

	redirect(node: Node, state: State) {
		if (node.type !== 'file_redirect') {
			// Heredocs and here-strings are input; a heredoc can carry a redirect of its own.
			for (const child of named(node)) {
				if (child.type === 'file_redirect') this.redirect(child, state);
				else this.substitutions(child, state);
			}
			return;
		}
		const op = node.children.find((c) => c !== null && !c.isNamed)?.type ?? '';
		const target = named(node).find((c) => c.type !== 'file_descriptor');
		if (!target) return;
		this.substitutions(target, state);
		const word = wordOf(target);
		if (word.text !== undefined && /^\/dev\/(tcp|udp)\//.test(word.text))
			this.result.network = true;
		if (op === '>&' || op === '<&') {
			// `2>&1` duplicates a descriptor; `>& file` writes a file.
			if (op === '<&' || (word.text !== undefined && /^(\d+|-)$/.test(word.text))) return;
		} else if (!OUTPUT_REDIRECTS.has(op)) return;
		const file = word.text === undefined ? undefined : resolvePath(word.text, state.cwd);
		if (file && DEVICES.has(file)) return;
		this.result.writes.push(word.text === undefined ? undefined : (file ?? word.text));
	}

	command(node: Node, state: State, piped: boolean) {
		const env: string[] = [];
		let name: Word | undefined;
		const args: Word[] = [];
		for (const child of named(node)) {
			if (child.type === 'variable_assignment') {
				env.push(child.childForFieldName('name')?.text ?? '');
				this.substitutions(child, state);
			} else if (child.type === 'command_name') {
				const inner = named(child)[0];
				name = inner ? wordOf(inner) : {};
				this.substitutions(child, state);
			} else if (child.type.endsWith('_redirect')) {
				this.redirect(child, state);
			} else {
				args.push(wordOf(child));
				this.substitutions(child, state);
			}
		}
		const invocation: Invocation = { name: name?.text, args, cwd: state.cwd, env, piped };
		this.result.invocations.push(invocation);
		if (name?.text === 'cd' || name?.text === 'pushd') {
			const [dir, ...rest] = args;
			// `CDPATH=… cd x` and `HOME=… cd` go elsewhere.
			if (env.length > 0) state.cwd = undefined;
			else if (dir === undefined) state.cwd = name.text === 'cd' ? homedir() : undefined;
			else if (rest.length === 0 && dir.text !== undefined && dir.text !== '-' && !dir.expands)
				state.cwd = resolvePath(dir.text, state.cwd);
			else state.cwd = undefined;
		} else if (name?.text === 'popd' || name?.text === 'source' || name?.text === '.') {
			// A sourced script can change the directory too.
			state.cwd = undefined;
		}
		this.unwrap(invocation);
	}

	/** Programs that run other programs from their arguments. */
	unwrap(outer: Invocation) {
		const base = outer.name === undefined ? undefined : path.basename(outer.name);
		if (!base) return;
		const texts = outer.args.map((a) => a.text);
		const add = (from: number, until = outer.args.length) => {
			const words = outer.args.slice(from, until);
			if (words.length === 0) return;
			const inner: Invocation = {
				name: words[0].text,
				args: words.slice(1),
				cwd: outer.cwd,
				env: [],
				piped: outer.piped,
				wrappedBy: base
			};
			this.result.invocations.push(inner);
			this.unwrap(inner);
		};
		// The index of the program after a wrapper's options (skipping the values of `valued` ones).
		const program = (valued = /^$/) => {
			for (let i = 0; i < texts.length;) {
				const t = texts[i];
				if (t === undefined) return -1;
				if (t === '--') return i + 1;
				if (!t.startsWith('-') || t === '-') return i;
				i += valued.test(t) ? 2 : 1;
			}
			return -1;
		};
		const at = (i: number) => i >= 0 && add(i);
		switch (base) {
			case 'sudo':
			case 'doas':
			case 'run0':
			case 'pkexec':
				return at(
					program(
						/^-[ugpCDhrtRTU]$|^--(user|group|prompt|chdir|host|role|type|chroot|command-timeout|other-user|close-from|property|description|slice|unit|nice|machine|setenv)$/
					)
				);
			case 'env': {
				let i = program(/^-[uSC]$|^--(unset|chdir|split-string)$/);
				while (i >= 0 && /^[A-Za-z_]\w*=/.test(texts[i] ?? '')) i++;
				return at(i);
			}
			case 'nohup':
			case 'command':
			case 'builtin':
			case 'setsid':
			case 'chronic':
			case 'unbuffer':
				return at(program());
			case 'exec':
				return at(program(/^-a$/));
			case 'time':
				return at(program(/^-[fo]$|^--(format|output)$/));
			case 'stdbuf':
				return at(program(/^-[ioe]$|^--(input|output|error)$/));
			case 'nice':
				return at(program(/^-n$|^--adjustment$/));
			case 'ionice':
				return at(program(/^-[cnpPu]$|^--(class|classdata|pid|pgid|uid)$/));
			case 'watch': {
				// watch hands its words to `sh -c`, unless told to run them as they are.
				const i = program(/^-[nq]$|^--(interval|equexit)$/);
				if (i < 0) return;
				if (texts.some((t) => t === '-x' || t === '--exec')) return add(i);
				return this.script(outer, base, outer.args.slice(i));
			}
			case 'timeout': {
				const i = program(/^-[sk]$|^--(signal|kill-after)$/);
				return at(i < 0 ? i : i + 1);
			}
			case 'xargs':
				return at(
					program(
						// `-e`, `-i`, `-l` and their long forms take a value only when it is attached.
						/^-[aEdILnPsJRS]$|^--(arg-file|delimiter|max-args|max-procs|max-chars|process-slot-var)$/
					)
				);
			case 'find':
			case 'fd':
			case 'fdfind': {
				const exec =
					base === 'find' ? /^-(exec|execdir|ok|okdir)$/ : /^(-x|-X|--exec|--exec-batch)$/;
				texts.forEach((t, i) => {
					if (t === undefined || !exec.test(t)) return;
					let end = i + 1;
					while (end < texts.length && texts[end] !== ';' && texts[end] !== '+') end++;
					add(i + 1, end);
				});
				return;
			}
			case 'bash':
			case 'sh':
			case 'zsh':
			case 'dash':
			case 'ksh':
			case 'eval': {
				if (base === 'eval') return this.script(outer, base, outer.args);
				const c = texts.findIndex((t) => t !== undefined && /^-[a-z]*c[a-z]*$/.test(t));
				if (c >= 0) this.script(outer, base, outer.args.slice(c + 1, c + 2));
			}
		}
	}

	/** Words a program runs as a shell script (`bash -c`, `eval`, `watch`). */
	script(outer: Invocation, base: string, script: Word[]) {
		if (script.some((w) => w.text === undefined)) {
			this.complex(`${base} runs text built at run time`);
			return;
		}
		const tree = this.parse(script.map((w) => w.text).join(' '));
		if (!tree || tree.hasError) {
			this.complex(`${base} runs text that does not parse`);
			return;
		}
		const before = this.result.invocations.length;
		this.statement(tree, { cwd: outer.cwd }, outer.piped);
		for (const inner of this.result.invocations.slice(before)) inner.wrappedBy ??= base;
	}

	complex(why: string) {
		if (!this.result.complex.includes(why)) this.result.complex.push(why);
	}
}

/** Reads a bash command as run from `cwd`. */
export async function readCommand(command: string, cwd: string): Promise<ShellCommand> {
	const p = await bashParser();
	const reader = new Reader((text) => p.parse(text)?.rootNode ?? undefined);
	const tree = p.parse(command);
	if (!tree) return { ...reader.result, complex: ['does not parse'] };
	if (tree.rootNode.hasError) reader.complex('does not parse');
	reader.statement(tree.rootNode, { cwd });
	return reader.result;
}
