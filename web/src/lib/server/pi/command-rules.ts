import { accountCommand } from './account-command';
import { existsSync, readlinkSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import type { GuardReasonCode } from '#lib/pi/types';
import {
	INFLUENTIAL,
	readCommand,
	resolvePath,
	type Invocation,
	type ShellCommand,
	type Word
} from './shell';
import { hasHidden } from './untrusted';

// Kept free of SvelteKit imports, like untrusted.ts, so tests can load it alone.

/**
 * What the guard knows of a call before anyone judges it (see `guard.ts`):
 * whether it only reads, which of the rules that always ask it breaks, and
 * what "Allow for this chat" would cover.
 *
 * - **Free** calls run without asking or checking, also in an untrusted
 *   chat: commands made only of the read-only programs below and the
 *   read-only skill scripts (`READ_ONLY_SCRIPTS`), writing no file outside
 *   the workspace; and writes and edits in the workspace.
 * - **Rules** mark what could do real harm. In an untrusted chat each asks
 *   the user, whatever the command checker says; in a clean one the
 *   destructive ones (`DESTRUCTIVE_RULES`) go to the checker, which asks
 *   unless the user plainly asked for it.
 * - Everything else goes to the command checker (`checker.ts`) in an
 *   untrusted chat, and runs in a clean one.
 */

export type Rule = Exclude<GuardReasonCode, 'checker' | 'unchecked'>;

/** Rules about harm to the box, which the checker also looks at in a clean chat. */
export const DESTRUCTIVE_RULES: ReadonlySet<Rule> = new Set([
	'deletes',
	'system',
	'assistant-files'
]);

/** Rules that ask in every chat, clean ones too, whatever the checker says. */
export const ALWAYS_ASK_RULES: ReadonlySet<Rule> = new Set(['serves-network', 'train-order']);

/**
 * Rules the command checker settles: a low verdict lets the call run, and
 * only a high one (or a checker that could not answer) asks. They are
 * signals the checker reads, not vetoes of their own. The destructive rules
 * (`DESTRUCTIVE_RULES`) and the always-ask ones stay vetoes in a tainted
 * chat, since a checker fooled by injected text must not be the last word.
 */
export const CHECKER_DECIDES_RULES: ReadonlySet<Rule> = new Set([
	'sends-data',
	'runs-written-file'
]);

export interface Assessment {
	/** Runs without asking or checking. */
	free: boolean;
	rules: Rule[];
	/**
	 * What "Allow for this chat" would cover: the programs in the call that
	 * do more than read, its skill scripts and other tools with exactly
	 * these arguments, the files it writes outside the workspace. Undefined
	 * when it cannot be offered: for a rule, an interpreter, or a command not
	 * fully read.
	 */
	scope?: string[];
}

export interface RuleContext {
	/** The agent's cwd, which commands and relative paths start from. */
	cwd: string;
	/** The box's directory, which has the skills. */
	agentDir: string;
	/** the assistant's own files and directories (`assistantPaths`): changing them is a rule. */
	protectedPaths: readonly string[];
	/** Hosts the user named in the chat: sending data to them is not the `sends-data` rule. */
	namedHosts: ReadonlySet<string>;
	/** Files the chat has written: running one is a rule in an untrusted chat. */
	written: ReadonlySet<string>;
}

/** A skill script that only reads (looks something up), by its path in the skill's directory. */
export interface ScriptTrust {
	path: string;
	/** When set, only calls whose first words are one of these (`"cart show"`) only read. */
	subcommands?: readonly string[];
	/** Flags that make it do more than read, such as writing a file where it is told. */
	unsafe?: RegExp;
}

/**
 * Skill scripts that only read: in an untrusted chat a call to one, with
 * literal words and no variables set for it, runs without asking. What they
 * bring in may still be untrusted (`UNTRUSTED_SKILLS`). Other scripts go to
 * the checker. A script listed here must not run its words as code.
 */
export const READ_ONLY_SCRIPTS: Readonly<Record<string, readonly ScriptTrust[]>> = {
	'internet-search': [{ path: 'scripts/search' }],
	vremea: [{ path: 'scripts/vremea' }],
	carburanti: [{ path: 'scripts/carburanti' }],
	'cfr-trains': [
		{
			path: 'scripts/cfr',
			subcommands: [
				'stations',
				'trains',
				'routes',
				'train',
				'live',
				'live-map',
				'board',
				'webcam',
				'nearby'
			],
			unsafe: /^(-o|--out|--output)(=|$)/
		}
	],
	interregional: [
		{ path: 'scripts/irc', subcommands: ['search', 'seats', 'orders', 'cart show', 'cart status'] }
	],
	olx: [{ path: 'tools/search.mjs' }],
	'url-to-markdown': [{ path: 'scripts/url-to-markdown.py', unsafe: /^-o|^--output(=|$)/ }],
	'chrome-cdp': [
		{ path: 'scripts/screenshot.mjs', unsafe: /^--output(=|$)/ },
		{ path: 'scripts/console.mjs' },
		{ path: 'scripts/network.mjs' },
		{ path: 'scripts/source.mjs' }
	]
};

/**
 * What each skill of the box is, in a few words, so the command checker can
 * explain a call to one. A test fails on a skill that has none.
 */
export const SKILL_SUMMARIES: Readonly<Record<string, string>> = {
	artifacts:
		'builds interactive artifact pages (a trip plan, a comparison, a tracker) the user keeps and iterates on',
	carburanti: 'finds the cheapest fuel stations nearby or on a route',
	'cfr-trains': 'Romanian CFR train timetables, live delays and station boards',
	'chrome-cdp':
		'drives a Chrome browser private to the chat: opens pages, runs JavaScript in them, clicks, takes screenshots',
	'internet-search': 'searches the web (Brave Search)',
	interregional:
		"Interregional train tickets: searches trains and seats, builds orders and hands the user the operator's payment page",
	olx: 'searches OLX.ro listings through the browser',
	'personal-notes': "reads and writes the user's notes (an Obsidian vault kept in jj)",
	plot: 'draws charts with Python and matplotlib',
	'read-reddit': 'reads Reddit threads through the browser',
	'url-to-markdown': 'downloads a web page and turns it into text',
	vremea: 'Romanian weather forecasts and warnings (ANM)'
};

/** Checks a read-only program's words: false when they make it do more than read. */
type WordCheck = (args: Word[]) => boolean;

const anything: WordCheck = () => true;
/** Literal words only, none matching `unsafe`, as the shell could turn a glob into a flag. */
const without =
	(unsafe: RegExp): WordCheck =>
	(args) =>
		args.every((a) => a.text !== undefined && !a.expands && !unsafe.test(a.text));
/** Literal words, at most `n` of them not flags: the next would be a file it writes. */
const positionals =
	(n: number): WordCheck =>
	(args) =>
		args.every((a) => a.text !== undefined && !a.expands) &&
		args.filter((a) => !a.text!.startsWith('-')).length <= n;

/** Programs that only read and print, with what makes them do more. */
const READ_ONLY_PROGRAMS: Readonly<Record<string, WordCheck>> = {
	...Object.fromEntries(
		(
			'cat head tail wc grep egrep fgrep ls tree jq echo printf cut tr sleep stat du df ' +
			'basename dirname realpath readlink pwd whoami id uname free uptime nproc diff cmp comm ' +
			'sha1sum sha256sum sha512sum md5sum b2sum test [ true false seq expr column nl tac rev ' +
			'fold fmt base64 od hexdump strings which type printenv ps pgrep cal cd numfmt'
		)
			.split(' ')
			.map((name) => [name, anything])
	),
	date: without(/^(-s|--set)/),
	file: without(/^(-C|--compile)$/),
	hostname: without(/^(?!-[IifsdAa]+$)/),
	rg: without(/^--pre(-glob)?(=|$)/),
	fd: without(/^(-x|-X|--exec|--exec-batch)(=|$)/),
	fdfind: without(/^(-x|-X|--exec|--exec-batch)(=|$)/),
	find: without(/^-(exec|execdir|ok|okdir|delete|fprint|fprint0|fprintf|fls)$/),
	sort: without(/^(--output|--compress-program)(=|$)|^-[a-zA-Z]*o/),
	uniq: positionals(1),
	xxd: positionals(1)
};

/** Programs that run code they are given: "Allow for this chat" is never offered for them. */
const INTERPRETERS = new Set(
	(
		'bash sh zsh dash ksh fish python python3 node bun deno perl ruby php lua luajit osascript ' +
		'awk gawk mawk sed eval exec source . xargs env sudo doas su run0 pkexec nohup timeout nice ' +
		'watch setsid command builtin make npx bunx uvx pipx go cargo npm pnpm yarn uv pip pip3 ' +
		'powershell pwsh tclsh R Rscript julia java'
	).split(' ')
);

const DELETE_PROGRAMS = new Set(['rm', 'rmdir', 'shred', 'unlink', 'truncate', 'srm', 'wipe']);
const SYSTEM_PROGRAMS = new Set(
	(
		'sudo doas su run0 pkexec systemctl service reboot shutdown poweroff halt nixos-rebuild ' +
		'home-manager nix-env nix-collect-garbage nix-store nix-channel crontab at chmod chown chgrp ' +
		'chattr setfacl kill pkill killall mount umount swapon swapoff iptables ip6tables nft ufw ' +
		'useradd usermod userdel groupadd groupdel passwd chpasswd visudo dd fdisk parted wipefs ' +
		'modprobe insmod rmmod sysctl hostnamectl timedatectl loginctl'
	).split(' ')
);
/** Programs whose job is sending: any call to a host is `sends-data`. */
const SENDERS = new Set('nc ncat netcat socat telnet ssh scp sftp rsync ftp lftp'.split(' '));
/** Programs that fetch a URL and can send data with it. */
const FETCHERS = new Set('curl wget xh xhs http https aria2c'.split(' '));
/** Programs whose first word is a command of theirs, which a scope names too. */
const MULTI = new Set(
	'git gh jj docker podman nix systemctl tailscale nmcli ip npm bun pnpm yarn go cargo uv pip'.split(
		' '
	)
);
const INTERPRETED = /^(node|bun|deno|python3?|bash|sh|zsh|dash|perl|ruby|php|lua)$/;

const texts = (args: Word[]) => args.map((a) => a.text);
const positionalsOf = (args: Word[]) => args.filter((a) => !a.text?.startsWith('-'));

function linkOf(file: string) {
	try {
		return readlinkSync(file);
	} catch {
		return undefined;
	}
}

/**
 * A path through its symlinks, also when it does not exist yet (through its
 * nearest parent) or is a link to something that does not (which writing it
 * creates).
 */
export function realish(file: string, depth = 0): string {
	let dir = file;
	const rest: string[] = [];
	while (!existsSync(dir)) {
		const link = linkOf(dir);
		if (link !== undefined && depth < 40)
			return realish(path.join(path.resolve(path.dirname(dir), link), ...rest), depth + 1);
		const parent = path.dirname(dir);
		if (parent === dir) return file;
		rest.unshift(path.basename(dir));
		dir = parent;
	}
	try {
		return path.join(realpathSync(dir), ...rest);
	} catch {
		return file;
	}
}

const within = (dir: string, file: string) => file === dir || file.startsWith(`${dir}${path.sep}`);

/** Whether a path is in one of `dirs`, as given or through symlinks. */
export function inside(dirs: readonly string[], file: string): boolean {
	const real = realish(file);
	return dirs.some((dir) => within(dir, file) || within(dir, real));
}

/** Whether a path is in the workspace where it really is: a symlink in the workspace can lead out. */
const inWorkspace = (cwd: string, file: string) => within(realish(cwd), realish(file));

/**
 * the assistant's own files and directories: the box's instructions, settings,
 * skills, apps' data and chats, the apps' code next to it, and the pi
 * agent dir the models link to. A call from an untrusted chat that would
 * change one asks (`assistant-files`).
 */
export function assistantPaths(agentDir: string): string[] {
	const repo = path.dirname(agentDir);
	const paths = [
		...[
			'AGENTS.md',
			'AGENTS.local.md',
			'assistant-name',
			'settings.json',
			'models.json',
			'auth.json',
			'model-uses.db'
		].map((f) => path.join(agentDir, f)),
		...['skills', 'extensions', 'apps', 'chats', 'sessions'].map((d) => path.join(agentDir, d)),
		path.join(homedir(), '.pi', 'agent')
	];
	if (existsSync(path.join(repo, 'web')))
		paths.push(
			...['web', 'android', 'cli', 'scripts', 'AGENTS.md', '.jj', '.git'].map((p) =>
				path.join(repo, p)
			)
		);
	return [...new Set(paths.flatMap((p) => [p, realish(p)]))];
}

const HOST = String.raw`(?:localhost|\d{1,3}(?:\.\d{1,3}){3}|(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9])`;

/** The hosts a text names: in URLs, e-mail addresses and bare domains. */
export function hostsIn(text: string): Set<string> {
	const hosts = new Set<string>();
	for (const match of text.matchAll(new RegExp(`(?<![\\w.-])(${HOST})(?![\\w-])`, 'gi')))
		hosts.add(match[1].toLowerCase());
	return hosts;
}

const isNamed = (host: string, namedHosts: ReadonlySet<string>) =>
	[...namedHosts].some((n) => host === n || host.endsWith(`.${n}`));

const URL_HOST = new RegExp(`^[a-z][a-z0-9+.-]*://(?:[^/@\\s]*@)?(${HOST})(?=[/:?#]|$)`, 'i');
const BARE_HOST = new RegExp(`^(?:[^@/\\s]+@)?(${HOST})(?=[/:]|$)`, 'i');

/** The hosts a network call reaches; undefined when that cannot be told. */
function hostsOf(inv: Invocation, base: string): string[] | undefined {
	if (base === 'gh') return ['github.com'];
	if (base === 'git') return undefined;
	if (inv.args.some((a) => a.text === undefined)) return undefined;
	const hosts = new Set<string>();
	for (const arg of positionalsOf(inv.args)) {
		const host = URL_HOST.exec(arg.text!)?.[1] ?? BARE_HOST.exec(arg.text!)?.[1];
		if (host) hosts.add(host.toLowerCase());
	}
	return hosts.size ? [...hosts] : undefined;
}

/** Whether a network call sends something besides asking for a page. */
function sends(inv: Invocation, base: string): boolean {
	const t = texts(inv.args);
	const has = (re: RegExp) => t.some((x) => x !== undefined && re.test(x));
	if (base === 'git') return positionalsOf(inv.args)[0]?.text === 'push';
	if (base === 'gh') {
		const [command, sub] = positionalsOf(inv.args).map((a) => a.text);
		if (command === 'api') return has(/^(-f|-F|--field|--raw-field|--input|-X|--method)(=|$)/);
		return !/^(view|list|status|diff|checks|search)$/.test(sub ?? command ?? '');
	}
	if (SENDERS.has(base)) return true;
	if (!FETCHERS.has(base)) return false;
	// Words built at run time can carry anything.
	if (inv.args.some((a) => a.text === undefined)) return true;
	switch (base) {
		case 'curl': {
			if (has(/^--(data.*|form.*|upload-file|json|user|cookie)(=|$)/)) return true;
			// Short flags that send, alone or among others (`-sd`, `-fsSLT`).
			if (has(/^-[a-zA-Z]*[dFTub]/)) return true;
			// A config file can say anything; variables can put a file's content in the URL.
			if (has(/^--(config|variable|expand-[\w-]+)(=|$)|^-[a-zA-Z]*K/)) return true;
			// Headers read from a file (`-H @file`).
			const header = (x: string | undefined, i: number) =>
				x !== undefined &&
				(/^-[a-zA-Z]*H@|^--header=@/.test(x) ||
					(/^(-[a-zA-Z]*H|--header)$/.test(x) && Boolean(t[i + 1]?.startsWith('@'))));
			if (t.some(header)) return true;
			const i = t.findIndex((x) => x === '-X' || x === '--request');
			const method =
				i >= 0
					? t[i + 1]
					: t.map((x) => /^(?:-X|--request=)(.+)$/.exec(x ?? '')?.[1]).find(Boolean);
			return method !== undefined && !/^(GET|HEAD|OPTIONS)$/i.test(method);
		}
		case 'wget':
			return has(
				/^--(post-data|post-file|body-data|body-file|user|password|http-user|http-password)(=|$)|^--method=(?!GET|HEAD)/i
			);
		case 'aria2c':
			return false;
		default:
			// HTTPie and xh send their standard input, and `key=value` items as the body.
			return (
				inv.piped ||
				has(/^(POST|PUT|PATCH|DELETE)$/) ||
				has(/^(-f|--form|--raw|-a|--auth)(=|$)/) ||
				positionalsOf(inv.args).some(
					(a) => !/^[a-z]+:\/\//i.test(a.text!) && /^[^:/=@\s]+(==|:=|=|@)/.test(a.text!)
				)
			);
	}
}

/** Code that opens a server, in text given to an interpreter (`python3 -c`, `node -e`). */
const SERVER_CODE =
	/http\.server|HTTPServer|socketserver|TCPServer|serve_forever|createServer|\.listen\s*\(|\.bind\s*\(|Bun\.serve|Deno\.serve/;
const SERVER_PROGRAMS = new Set(
	(
		'serve http-server live-server miniserve darkhttpd simple-http-server webfsd thttpd lighttpd ' +
		'nginx httpd ngrok cloudflared localtunnel lt bore frpc pinggy'
	).split(' ')
);

/** Whether a call makes this computer answer on the network: a web server, a listener, a tunnel. */
function serves(inv: Invocation, base: string): boolean {
	const t = texts(inv.args);
	const has = (re: RegExp) => t.some((x) => x !== undefined && re.test(x));
	const words = positionalsOf(inv.args).map((a) => a.text ?? '');
	const code = (flags: RegExp) =>
		t.some((x, i) => x !== undefined && flags.test(x) && SERVER_CODE.test(t[i + 1] ?? ''));
	if (SERVER_PROGRAMS.has(base)) return true;
	switch (base) {
		case 'python':
		case 'python2':
		case 'python3': {
			const module = t[t.indexOf('-m') + 1];
			return (
				(t.includes('-m') &&
					/^(http\.server|SimpleHTTPServer|uploadserver|RangeHTTPServer|pyftpdlib|smtpd|aiosmtpd|jupyter|notebook|jupyterlab)$/.test(
						module ?? ''
					)) ||
				code(/^-c$/)
			);
		}
		case 'node':
		case 'bun':
		case 'deno':
			return code(/^(-e|--eval|-p|--print)$/) || (base === 'deno' && words[0] === 'serve');
		case 'php':
			return t.includes('-S');
		case 'ruby':
			return (has(/^-run$/) && has(/httpd/)) || has(/^-run.*httpd/) || code(/^-e$/);
		case 'busybox':
			return words[0] === 'httpd' || (/^(nc|netcat)$/.test(words[0] ?? '') && has(/^-[a-zA-Z]*l/));
		case 'nc':
		case 'ncat':
		case 'netcat':
			return has(/^-[a-zA-Z]*l|^--listen$/);
		case 'socat':
			return has(/-LISTEN|LISTEN:/i);
		case 'tailscale':
			return /^(serve|funnel)$/.test(words[0] ?? '');
		case 'ssh':
			return sshServes(t);
		case 'docker':
		case 'podman': {
			// A container that publishes ports or shares the host's network.
			if (!words.slice(0, 2).some((w) => /^(run|create)$/.test(w))) return false;
			return (
				has(/^(-[a-zA-Z]*[pP]|--publish(-all)?(=.*)?|--net(work)?=host)$/) ||
				t.some((x, i) => /^--net(work)?$/.test(x ?? '') && t[i + 1] === 'host')
			);
		}
		case 'caddy':
			return /^(file-server|run|start|reverse-proxy)$/.test(words[0] ?? '');
		case 'jupyter':
			return /^(notebook|lab|server)$/.test(words[0] ?? '');
		case 'npx':
		case 'bunx':
		case 'pnpx':
		case 'pnpm':
		case 'yarn':
			return words.some((w) => /^(serve|http-server|live-server|localtunnel|ngrok)(@.*)?$/.test(w));
		default:
			return false;
	}
}

const LOOPBACK = /^(localhost|127\.[\d.]+|\[?::1\]?)$/;

/**
 * ssh listens for others with a remote forward (-R), and with a local one
 * (-L) or a SOCKS proxy (-D) bound to more than loopback: with -g or an
 * address of its own (`-D 0.0.0.0:1080`, `-L *:80:web:80`).
 */
function sshServes(t: (string | undefined)[]): boolean {
	const forwards: { kind: string; spec: string }[] = [];
	let gateway = false;
	for (let i = 0; i < t.length; i++) {
		const x = t[i] ?? '';
		const option = /^-o(.*)$/.exec(x);
		if (option) {
			const value = option[1] || (t[++i] ?? '');
			const m = /^(Remote|Local|Dynamic)Forward[=\s]+(.*)$/i.exec(value);
			if (m) forwards.push({ kind: m[1][0].toUpperCase(), spec: m[2].trim().split(/\s+/)[0] });
			if (/^GatewayPorts[=\s]+yes/i.test(value)) gateway = true;
			continue;
		}
		const flags = /^-([a-zA-Z]+)(.*)$/.exec(x);
		if (!flags) continue;
		if (flags[1].includes('g')) gateway = true;
		const kind = /[RLD]/.exec(flags[1])?.[0];
		if (!kind) continue;
		// The value follows the flag letter in the same word, or is the next word.
		const rest = flags[1].slice(flags[1].indexOf(kind) + 1) + flags[2];
		forwards.push({ kind, spec: rest || (t[++i] ?? '') });
	}
	return forwards.some(({ kind, spec }) => {
		if (kind === 'R' || gateway) return true;
		const parts = spec.replace(/\[[^\]]*\]/g, (v) => v.replace(/:/g, '')).split(':');
		const bind = parts.length === (kind === 'L' ? 4 : 2) ? parts[0] : undefined;
		return bind !== undefined && !LOOPBACK.test(bind.replace(/[[\]]/g, ''));
	});
}

function deletes(inv: Invocation, base: string): boolean {
	if (DELETE_PROGRAMS.has(base)) return true;
	const t = texts(inv.args);
	if (base === 'find' && t.includes('-delete')) return true;
	if (base !== 'git') return false;
	const [command, ...rest] = positionalsOf(inv.args).map((a) => a.text);
	return (
		command === 'clean' ||
		command === 'restore' ||
		(command === 'reset' && t.includes('--hard')) ||
		(command === 'checkout' && (t.includes('--') || rest.includes('.'))) ||
		(command === 'stash' && /^(drop|clear)$/.test(rest[0] ?? '')) ||
		(command === 'branch' && t.some((x) => x === '-D' || x === '-d' || x === '--delete'))
	);
}

function system(inv: Invocation, base: string): boolean {
	if (SYSTEM_PROGRAMS.has(base) || /^mkfs(\.|$)/.test(base)) return true;
	const t = texts(inv.args);
	const words = positionalsOf(inv.args).map((a) => a.text ?? '');
	const any = (re: RegExp) => t.some((x) => x !== undefined && re.test(x));
	switch (base) {
		case 'nix':
			return /^(profile|registry|store|collect-garbage|daemon|upgrade-nix)$/.test(words[0] ?? '');
		case 'tailscale': {
			const [command = '', sub = ''] = words;
			if (/^(status|ip|ping|netcheck|whois|version|help)$/.test(command) || command === '')
				return false;
			return !(
				(command === 'exit-node' && /^(list|suggest)$/.test(sub)) ||
				(command === 'dns' && sub === 'status')
			);
		}
		case 'nmcli':
			return any(/^(up|down|modify|add|delete|connect|disconnect|on|off|reload|rescan)$/);
		case 'ip':
			return any(/^(add|del|delete|flush|change|replace|set|append|prepend)$/);
		case 'journalctl':
			return any(/^--(vacuum|rotate|flush|relinquish)/);
		default:
			return false;
	}
}

/** The skill script a call runs, directly or through an interpreter, with its words. */
function scriptOf(
	inv: Invocation,
	agentDir: string
): { skill: string; path: string; args: Word[]; word?: Word } | undefined {
	if (inv.name === undefined) return undefined;
	let given = inv.name;
	let args = inv.args;
	let word: Word | undefined;
	if (!inv.name.includes('/')) {
		if (!INTERPRETED.test(inv.name)) return undefined;
		const [script, ...rest] = inv.args;
		if (!script?.text || script.text.startsWith('-')) return undefined;
		[given, args, word] = [script.text, rest, script];
	}
	const file = resolvePath(given, inv.cwd);
	if (!file) return undefined;
	const real = realish(file);
	const skills = path.join(agentDir, 'skills');
	const names = new Set([...Object.keys(SKILL_SUMMARIES), ...Object.keys(READ_ONLY_SCRIPTS)]);
	for (const skill of names) {
		const dir = path.join(skills, skill);
		for (const root of new Set([dir, realish(dir)]))
			for (const candidate of [file, real])
				if (within(root, candidate) && candidate !== root)
					return { skill, path: path.relative(root, candidate), args, word };
	}
	return undefined;
}

function readOnlyScript(skill: string, file: string, args: Word[]): boolean {
	const trust = READ_ONLY_SCRIPTS[skill]?.find((t) => t.path === file);
	if (!trust || args.some((a) => a.text === undefined || a.expands)) return false;
	if (trust.unsafe && args.some((a) => trust.unsafe!.test(a.text!))) return false;
	if (!trust.subcommands) return true;
	const words = positionalsOf(args).map((a) => a.text!);
	return trust.subcommands.some((sub) => sub.split(' ').every((part, i) => words[i] === part));
}

function readOnlyProgram(inv: Invocation): boolean {
	if (inv.name === undefined || inv.name.includes('/')) return false;
	const check = READ_ONLY_PROGRAMS[inv.name];
	return check !== undefined && check(inv.args);
}

/** A word as the shell would read it back, so that a scope names its arguments unambiguously. */
function quoted(word: string) {
	return /^[\w@%+=:,./-]+$/.test(word) ? word : `'${word.replace(/'/g, `'\\''`)}'`;
}

/** A value as JSON with its keys sorted, so that equal arguments give equal text. */
function canonical(value: unknown): string {
	if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
	if (value && typeof value === 'object')
		return `{${Object.keys(value)
			.sort()
			.map((k) => `${JSON.stringify(k)}:${canonical((value as Record<string, unknown>)[k])}`)
			.join(',')}}`;
	return JSON.stringify(value) ?? 'null';
}

/** Leading lowercase words, which name a command of a program (`cart pay`, `push`). */
function commandWords(args: Word[], max: number) {
	const words: string[] = [];
	for (const a of args) {
		if (words.length >= max || !a.text || !/^[a-z][a-z-]*$/.test(a.text)) break;
		words.push(a.text);
	}
	return words;
}

/**
 * Stands in the chat's `written` set for files that inline code may have
 * written (`python3 -c "open(…)"`): which ones cannot be told, so running
 * any file counts.
 */
export const ANY_FILE = '*';

/** Inline code an interpreter runs, which can write any file. */
const INLINE_CODE: Record<string, RegExp> = {
	python: /^-[a-zA-Z]*c/,
	python3: /^-[a-zA-Z]*c/,
	node: /^(-e|-p|--eval|--print)$/,
	bun: /^(-e|-p|--eval|--print)$/,
	deno: /^eval$/,
	perl: /^-[a-zA-Z]*[eE]/,
	ruby: /^-[a-zA-Z]*e/,
	php: /^-r$/,
	lua: /^-e$/
};

/** Whether a call runs a file the chat wrote: directly, or through an interpreter or `source`. */
function runsWritten(inv: Invocation, written: ReadonlySet<string>): boolean {
	if (written.size === 0 || inv.name === undefined) return false;
	const candidates: string[] = [];
	// A path the shell would expand (`…/(app)/…` parsed as a subshell) is not a file the chat wrote.
	if (inv.name.includes('/') && !/[?*[]/.test(inv.name)) candidates.push(inv.name);
	else if (INTERPRETED.test(inv.name) || inv.name === 'source' || inv.name === '.') {
		const script = inv.args.find((a) => !a.text?.startsWith('-'));
		if (script?.text) candidates.push(script.text);
	}
	if (candidates.length && written.has(ANY_FILE)) return true;
	return candidates.some((c) => {
		const file = resolvePath(c, inv.cwd);
		return file !== undefined && (written.has(file) || written.has(realish(file)));
	});
}

/** Judges a bash command. */
export async function assessCommand(command: string, context: RuleContext): Promise<Assessment> {
	if (accountCommand(command, context.cwd, path.join(context.agentDir, 'skills'))?.changesOrder)
		return { free: false, rules: ['train-order'] };
	const shell = await readCommand(command, context.cwd);
	// Invisible characters have no business in a command: never let one run unseen.
	if (hasHidden(command)) shell.complex.push('has hidden characters');
	return assessShell(shell, context);
}

export function assessShell(shell: ShellCommand, context: RuleContext): Assessment {
	const rules = new Set<Rule>();
	const scope = new Set<string>();
	let free = shell.complex.length === 0 && !shell.network;
	let offer = free;

	for (const file of shell.writes) {
		if (file === undefined || !path.isAbsolute(file)) {
			free = offer = false;
			continue;
		}
		if (inside(context.protectedPaths, file)) rules.add('assistant-files');
		if (freeWrite(context, file)) continue;
		free = false;
		// Where it really goes, so that moving a link cannot widen an allowance.
		scope.add(`write ${realish(file)}`);
	}
	if (shell.network) rules.add('sends-data');

	for (const inv of shell.invocations) {
		if (inv.name === undefined) {
			free = offer = false;
			continue;
		}
		const base = path.basename(inv.name);
		const script = scriptOf(inv, context.agentDir);
		// Skill scripts read variables of their own, which can point them elsewhere
		// (`IRC_API_BASE`, `CARBURANTI_ROUTER=cmd:…`): any set for one counts.
		const influential =
			(script !== undefined && inv.env.length > 0) ||
			inv.env.some((name) => INFLUENTIAL.test(name));
		if (influential) offer = false;
		const readOnly = script
			? readOnlyScript(script.skill, script.path, script.args)
			: readOnlyProgram(inv);
		if (readOnly && !influential) continue;
		free = false;

		if (serves(inv, base)) rules.add('serves-network');
		if (deletes(inv, base)) rules.add('deletes');
		if (system(inv, base) && !localPermissionChange(inv, base, context)) rules.add('system');
		if (sends(inv, base)) {
			const hosts = hostsOf(inv, base);
			if (!hosts || hosts.some((h) => !isNamed(h, context.namedHosts))) rules.add('sends-data');
		}
		// A skill script runs from the box, whose files are a rule of their own.
		if (!script && runsWritten(inv, context.written)) rules.add('runs-written-file');
		// Only the files it writes: reading the assistant's own files is not a rule.
		for (const file of [...writtenBy(inv), ...removedBy(inv)])
			if (file !== ANY_FILE && inside(context.protectedPaths, file)) rules.add('assistant-files');

		// A skill script's arguments pick what it does (`irc cart pay`, `cfr … -o file`): only the same ones.
		if (script && script.args.some((a) => a.text === undefined || a.expands)) offer = false;
		else if (script)
			scope.add(
				[`${script.skill}/${script.path}`, ...script.args.map((a) => quoted(a.text!))].join(' ')
			);
		else if (INTERPRETERS.has(base) || inv.name.includes('/')) offer = false;
		else scope.add([base, ...(MULTI.has(base) ? commandWords(inv.args, 1) : [])].join(' '));
	}

	const hit = [...rules];
	return {
		free: free && hit.length === 0,
		rules: hit,
		scope:
			offer && hit.length === 0 && scope.size > 0 && scope.size <= 3 ? [...scope].sort() : undefined
	};
}

/**
 * Whether `file` is a contained artifact write: under `agent/artifacts/<id>/`
 * (through the real path, so a symlink cannot escape) but not `scripts/` or
 * `.git/`. Writing a page or its data is free, even in an untrusted chat;
 * scripts are code that runs on the server and go through the checks as any
 * other write (`docs/ARTIFACTS.md`).
 */
export function artifactContained(agentDir: string, file: string): boolean {
	const root = path.join(agentDir, 'artifacts');
	// Decide on the real path: a symlink `x/foo -> ./scripts` must not turn a
	// write into `x/foo/refresh.py` into a contained one.
	const realRoot = realish(root);
	const real = realish(file);
	if (!within(realRoot, real)) return false;
	const rel = path.relative(realRoot, real);
	const [id, ...rest] = rel.split(path.sep);
	if (!/^[a-z0-9-]{1,48}$/.test(id) || rest.length === 0) return false;
	return !/^(scripts|\.git)(\/|$)/.test(rest.join('/'));
}

/** Judges a write or an edit of `file`: free in the workspace, a rule for the assistant's own files. */
export function assessFile(tool: string, file: string, context: RuleContext): Assessment {
	const resolved = resolvePath(file.replace(/^@/, ''), context.cwd) ?? file;
	if (inside(context.protectedPaths, resolved)) return { free: false, rules: ['assistant-files'] };
	if (freeWrite(context, resolved)) return { free: true, rules: [] };
	return { free: false, rules: [], scope: [`${tool} ${realish(resolved)}`] };
}

/**
 * Judges a call to another tool: the checker decides, and it can be allowed
 * for the chat with the same arguments (another SMS, another reminder asks).
 */
export const assessTool = (tool: string, input: Record<string, unknown>): Assessment => ({
	free: false,
	rules: [],
	scope: [`tool ${tool} ${canonical(input)}`]
});

const PERMISSION_PROGRAMS = new Set(['chmod', 'chown', 'chgrp', 'chattr']);

/** The agent's own artifacts, the pages it builds and keeps (`artifactContained`). */
const artifactsRoot = (context: RuleContext) => path.join(context.agentDir, 'artifacts');

/**
 * Where the chat may write without asking: its cwd, and a contained artifact
 * write (`data/`, `state/`, the page itself). An artifact's `scripts/` and
 * `.git/` are code and repository state that runs or drives the server, so a
 * write there goes through the checks like any other (`artifactContained`).
 */
function freeWrite(context: RuleContext, file: string): boolean {
	return inWorkspace(context.cwd, file) || artifactContained(context.agentDir, file);
}

/**
 * Permission changes on the chat's own files (its workspace, the agent's
 * artifacts, /tmp) are not a system change; anything else is. Changing a
 * mode is not writing code, so all of an artifact's files count here.
 */
function localPermissionChange(inv: Invocation, base: string, context: RuleContext): boolean {
	if (!PERMISSION_PROGRAMS.has(base)) return false;
	const files = positionalsOf(inv.args)
		.slice(1)
		.map((a) => resolvePath(a.text ?? '', inv.cwd))
		.filter((f): f is string => f !== undefined);
	return (
		files.length > 0 &&
		files.every(
			(file) =>
				freeWrite(context, file) ||
				within(realish(artifactsRoot(context)), realish(file)) ||
				within('/tmp', realish(file))
		)
	);
}

/** Whether a call runs code given inline (`python3 -c`, `node -e`, `bash -c`). */
function runsInlineCode(inv: Invocation): boolean {
	if (inv.name === undefined) return false;
	const base = path.basename(inv.name);
	const t = texts(inv.args);
	if (INLINE_CODE[base] && t.some((x) => INLINE_CODE[base].test(x ?? ''))) return true;
	return /^(bash|sh|zsh|dash|ksh)$/.test(base) && t.some((x) => /^-[a-z]*c/.test(x ?? ''));
}

/**
 * The files one invocation writes, as absolute paths, or `ANY_FILE` when it
 * runs inline code (`python3 -c`) that can write any file. This is what the
 * `written` set keeps and what the `assistant-files` rule looks at, so a plain
 * read (`sed -n … file`) is never taken for a change.
 */
function writtenBy(inv: Invocation): string[] {
	if (inv.name === undefined) return [];
	const base = path.basename(inv.name);
	const t = texts(inv.args);
	const files: string[] = [];
	const add = (given?: string) => {
		const file = given === undefined ? undefined : resolvePath(given, inv.cwd);
		if (file) files.push(file);
	};
	if (base === 'tee') for (const a of positionalsOf(inv.args)) add(a.text);
	if (/^(cp|mv|install|ln)$/.test(base)) add(positionalsOf(inv.args).at(-1)?.text);
	if (base === 'curl') t.forEach((x, i) => (x === '-o' || x === '--output') && add(t[i + 1]));
	if (base === 'wget')
		t.forEach((x, i) => (x === '-O' || x === '--output-document') && add(t[i + 1]));
	if (base === 'dd') t.forEach((x) => x?.startsWith('of=') && add(x.slice(3)));
	// In-place edits: the files after the script, or all of them when it is given by option.
	if (/^(sed|gsed|perl)$/.test(base) && t.some((x) => /^(-[a-zA-Z]*i|--in-place)/.test(x ?? ''))) {
		const given = t.some((x) => /^(-[a-zA-Z]*[eEf]|--expression|--file)/.test(x ?? ''));
		for (const a of positionalsOf(inv.args).slice(given ? 0 : 1)) add(a.text);
	}
	if (runsInlineCode(inv)) files.push(ANY_FILE);
	return files;
}

/** Files an invocation removes and does not put back: `mv` moves what it names first. */
function removedBy(inv: Invocation): string[] {
	if (inv.name === undefined || path.basename(inv.name) !== 'mv') return [];
	return positionalsOf(inv.args)
		.slice(0, -1)
		.map((a) => resolvePath(a.text ?? '', inv.cwd))
		.filter((f): f is string => f !== undefined);
}

/** Files a bash command writes, for the chat's `written` set. */
export async function filesWritten(command: string, cwd: string): Promise<string[]> {
	const shell = await readCommand(command, cwd);
	const files = shell.writes.filter((f): f is string => f !== undefined && path.isAbsolute(f));
	for (const inv of shell.invocations) files.push(...writtenBy(inv));
	return files;
}

/**
 * The files a command runs that the chat itself wrote, and whether it runs
 * inline code. The guard reads these to show the checker the code behind a
 * `runs-written-file` rule, so a low verdict can settle it.
 */
export async function runTargets(
	command: string,
	cwd: string,
	written: ReadonlySet<string>
): Promise<{ files: string[]; inline: boolean }> {
	const shell = await readCommand(command, cwd);
	const files = new Set<string>();
	let inline = false;
	for (const inv of shell.invocations) {
		if (inv.name === undefined) continue;
		const inlineHere = runsInlineCode(inv);
		if (inlineHere) inline = true;
		const candidates: string[] = [];
		if (inv.name.includes('/') && !/[?*[]/.test(inv.name)) candidates.push(inv.name);
		else if (
			!inlineHere &&
			(INTERPRETED.test(inv.name) || inv.name === 'source' || inv.name === '.')
		) {
			const script = inv.args.find((a) => !a.text?.startsWith('-') && a.text !== undefined);
			if (script?.text) candidates.push(script.text);
		}
		for (const candidate of candidates) {
			const file = resolvePath(candidate, inv.cwd);
			if (file && (written.has(ANY_FILE) || written.has(file) || written.has(realish(file))))
				files.add(file);
		}
	}
	return { files: [...files], inline };
}
