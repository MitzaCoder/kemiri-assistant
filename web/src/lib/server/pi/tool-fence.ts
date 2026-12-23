import { allowsHostTools } from './isolation-setting';
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, realpathSync } from 'node:fs';
import path from 'node:path';

/** Only pass paths chosen by the operator. Never turn a tool argument into a mount. */
export interface ToolRoots {
	workspace: string;
	skills: string;
	notes: string;
	location: string;
	artifacts: string;
	web: string;
}

const programs = [
	'bash',
	'sh',
	'env',
	'find',
	'sort',
	'awk',
	'sed',
	'grep',
	'tar',
	'gzip',
	'unzip',
	'curl',
	'git',
	'jj',
	'rg',
	'fd',
	'python3',
	'uv',
	'go',
	'node',
	'pandoc',
	'which'
];

export function executable(name: string) {
	for (const dir of (process.env.PATH ?? '').split(':')) {
		if (!path.isAbsolute(dir)) continue;
		const file = path.join(dir, name);
		if (existsSync(file)) return realpathSync(file);
	}
}

// Recreate only the missing middle links. Never bind /etc/alternatives or
// follow a host-selected alternative outside the existing runtime trees.
function alternativeLinks() {
	const dir = '/etc/alternatives';
	const flags: string[] = [];
	if (!existsSync(dir)) return flags;
	for (const name of readdirSync(dir)) {
		if (!/^(awk|which|lib(blas|lapack)\.so\.3-[\w-]+)$/.test(name)) continue;
		const link = path.join(dir, name);
		if (!existsSync(link)) continue;
		const target = realpathSync(link);
		if (/^\/usr\/(bin|lib|lib64)\//.test(target))
			flags.push('--symlink', target, '/etc/alternatives/' + name);
	}
	return flags;
}

// A whole Nix store may include machine configuration. Expose only the runtime closures.
let cachedRuntime: { mounts: string[]; searchPath: string } | undefined;
function runtime() {
	if (cachedRuntime) return cachedRuntime;
	const mounts: string[] = [];
	const bins = new Set<string>();
	const packages = new Set<string>();
	for (const name of programs) {
		const file = executable(name);
		if (!file?.startsWith('/nix/store/')) continue;
		packages.add(file.split('/').slice(0, 4).join('/'));
		bins.add(path.dirname(file));
	}
	if (packages.size) {
		const closure = execFileSync('nix-store', ['-qR', ...packages], { encoding: 'utf8' });
		const libraries: string[] = [];
		for (const dir of closure.trim().split('\n')) {
			if (!/^\/nix\/store\/[^/]+$/.test(dir)) throw Error('Invalid runtime closure');
			mounts.push('--ro-bind', dir, dir);
			// Linux Python wheels expect these libraries in the default linker path.
			// On NixOS use the runtime closure, never the server's LD_LIBRARY_PATH.
			if (/-gcc-[\d.]+-lib$|-zlib-[\d.]+$/.test(dir)) libraries.push(path.join(dir, 'lib'));
		}
		if (libraries.length) mounts.push('--setenv', 'LD_LIBRARY_PATH', libraries.join(':'));
	}
	for (const dir of [
		'/usr/bin',
		'/usr/lib',
		'/usr/lib64',
		'/usr/share',
		'/bin',
		'/lib',
		'/lib64',
		'/etc/ld.so.cache',
		'/etc/resolv.conf',
		'/etc/hosts',
		'/etc/ssl/certs',
		'/etc/ca-certificates',
		'/etc/localtime',
		'/etc/fonts'
	]) {
		if (existsSync(dir)) mounts.push('--ro-bind', dir, dir);
	}
	mounts.push(...alternativeLinks());
	bins.add('/usr/bin');
	bins.add('/bin');
	return (cachedRuntime = { mounts, searchPath: [...bins].join(':') });
}

export const isolationErrors = {
	missing:
		'Tools are blocked. Install bubblewrap 0.8.0 or newer on the Linux server and put bwrap on PATH.',
	old: 'Tools are blocked. Upgrade bubblewrap to 0.8.0 or newer for --disable-userns, or upgrade Linux.',
	unsupported:
		'Tool isolation requires Linux. Run the server on Linux with bubblewrap 0.8.0 or newer.',
	blocked:
		'The tool sandbox could not start. Run scripts/kemiri-assistant doctor on the server. For Ubuntu 24.04 see AppArmor in web/README.md. For Docker see docs/COMPOSE.md.'
} as const;

// Hard links already present at grant time are aliases, even under a bind mount.
// Check *inside* the namespace (never traverse a writable tree on the host).
// Separate mounts prevent creating links to anything outside those grants.
const checkLinks = `set -eu
for file in /proc/self/fd/*; do
  fd=\${file##*/}
  if (( fd > 2 )); then exec {fd}>&-; fi
done
mode=$1; shift
roots=()
while [ "$1" != -- ]; do roots+=("$1"); shift; done
shift
check_links() {
if (( \${#roots[@]} )); then
  set -o pipefail
  # Only emit multiply linked entries. NUL separates records; names may
  # contain spaces, colons, newlines or bytes outside the current locale.
  LC_ALL=C find "\${roots[@]}" ! -type d -links +1 -printf '%D:%i:%n:%p\\0' |
  LC_ALL=C awk -v RS='\\0' -F: '
    {
      key=$1 ":" $2
      if (key in links && links[key] != $3) exit 126
      links[key]=$3
      sub(/^[0-9]+:[0-9]+:[0-9]+:/, "")
      name[key]=$0
      seen[key]++
    }
    END {
      for (key in links) if (seen[key] != links[key]) {
        printf "Tool isolation refused a hard-linked file: %s. Remove this name from the shared folder on the server and retry. Do not edit the file.\\n", name[key] > "/dev/stderr"
        exit 126
      }
    }' || exit 126
fi
}
if [[ "$mode" == sdk ]]; then
  # Only the fixed, trusted SDK loader can start in parallel with the
  # census. EOF without the positive acknowledgement means refusal.
  exec 3< <(check_links; echo ready)
  exec "$@" -- wait-for-grants
fi
check_links
if [[ -n "\${TMPDIR:-}" ]]; then mkdir -p -- "$TMPDIR"; fi
exec "$@"`;

export interface BrowserSocket {
	path: string;
	host: boolean;
}

export function fencedCommand(
	roots: ToolRoots,
	command: string,
	args: string[],
	cwd = roots.workspace,
	profile: 'tools' | 'build' | 'artifact' | 'render' | 'browser' | 'sdk' | 'probe' = 'tools',
	browserSocket?: BrowserSocket
) {
	const host = profile !== 'probe' && allowsHostTools();
	if (browserSocket && host !== browserSocket.host)
		throw Error('Tool isolation changed. Retry the command.');
	if (host) {
		if (profile === 'browser') throw Error('Tool isolation changed. Retry the command.');
		const env: NodeJS.ProcessEnv = {
			HOME: process.env.HOME,
			PATH: process.env.PATH,
			LANG: 'C.UTF-8'
		};
		if (profile === 'tools' || profile === 'sdk')
			Object.assign(env, {
				KEMIRI_ASSISTANT_BROWSER: browserSocket?.path ?? 'unavailable',
				KEMIRI_ASSISTANT_NOTES: roots.notes,
				KEMIRI_ASSISTANT_LOCATION_DIR: roots.location,
				KEMIRI_ASSISTANT_WIDGETS: '1',
				KEMIRI_ASSISTANT_UNTRUSTED: '1'
			});
		if (profile === 'build') env.NODE_ENV = 'production';
		return { command, args, env, cwd };
	}
	const bwrap = executable('bwrap');
	if (process.platform !== 'linux' || !bwrap)
		throw Error(
			'Tool isolation is unavailable. ' +
				isolationErrors[process.platform !== 'linux' ? 'unsupported' : 'missing']
		);
	const { mounts, searchPath } = runtime();
	const env: NodeJS.ProcessEnv = {
		PATH: searchPath,
		HOME: process.env.HOME || '/home/assistant',
		LANG: 'C.UTF-8',
		KEMIRI_ASSISTANT_NOTES: roots.notes,
		KEMIRI_ASSISTANT_LOCATION_DIR: roots.location,
		KEMIRI_ASSISTANT_SKILL_CACHE: path.join(roots.workspace, '.skill-cache'),
		GOCACHE: path.join(roots.workspace, '.go-cache'),
		KEMIRI_ASSISTANT_WIDGETS: '1',
		KEMIRI_ASSISTANT_UNTRUSTED: '1',
		UV_LINK_MODE: 'copy'
	};
	const build = profile === 'build';
	if (build) env.NODE_ENV = 'production';
	const flags = [
		'--unshare-all',
		'--unshare-user',
		'--disable-userns',
		'--share-net',
		'--die-with-parent',
		'--new-session',
		'--cap-drop',
		'ALL',
		'--proc',
		'/proc',
		'--dev',
		'/dev',
		'--tmpfs',
		'/tmp',
		'--dir',
		env.HOME!,
		...mounts
	];
	// Debian's matplotlib fallback is in /etc, outside the runtime mounts.
	const plotConfig = '/usr/share/matplotlib/mpl-data/matplotlibrc';
	if (existsSync(plotConfig)) flags.push('--setenv', 'MATPLOTLIBRC', plotConfig);
	const certs = '/etc/ssl/certs/ca-certificates.crt';
	if (existsSync(certs)) {
		flags.push('--ro-bind', certs, '/etc/kemiri-ca.crt');
		env.SSL_CERT_FILE = '/etc/kemiri-ca.crt';
		env.CURL_CA_BUNDLE = env.SSL_CERT_FILE;
		env.REQUESTS_CA_BUNDLE = env.SSL_CERT_FILE;
	}
	if ((profile === 'tools' || profile === 'sdk') && browserSocket) {
		env.KEMIRI_ASSISTANT_BROWSER = '/run/kemiri-browser';
		flags.push('--ro-bind', browserSocket.path, env.KEMIRI_ASSISTANT_BROWSER);
	}
	const checked: string[] = profile === 'probe' ? ['/tmp'] : [];
	function grant(dir: string, write: boolean) {
		if (!existsSync(dir)) return;
		if (realpathSync(dir) !== dir || dir === '/' || dir === env.HOME)
			throw Error('Tool isolation requires a dedicated, non-symlink directory.');
		if (
			checked.some(
				(root) => root === dir || root.startsWith(dir + '/') || dir.startsWith(root + '/')
			)
		)
			throw Error('Tool isolation needs separate, non-overlapping grants.');
		flags.push(write ? '--bind' : '--ro-bind', dir, dir);
		checked.push(dir);
	}
	if (profile === 'tools' || profile === 'sdk') {
		env.TMPDIR = path.join(roots.workspace, '.tmp');
		grant(roots.workspace, true);
		grant(roots.skills, false);
		grant(roots.notes, true);
		grant(roots.location, false);
	}
	const chrome = profile === 'render' || profile === 'browser';
	if (!chrome) grant(roots.artifacts, !build);
	// Keep Ubuntu's host Chrome userns profile out of the sandbox. Inside,
	// Chrome must inherit the launcher's restrictions and private runtime.
	if (chrome && command === '/opt/google/chrome/chrome') {
		flags.push('--ro-bind', '/opt/google/chrome', '/run/kemiri-chrome');
		command = '/run/kemiri-chrome/chrome';
	}
	if (chrome && command.startsWith('/nix/store/')) {
		const closure = execFileSync('nix-store', ['-qR', command], { encoding: 'utf8' });
		for (const dir of closure.trim().split('\n'))
			if (!mounts.includes(dir)) flags.push('--ro-bind', dir, dir);
	}
	for (const part of build
		? [
				'node_modules',
				'package.json',
				'src/lib/artifacts',
				'src/lib/server/apps/artifacts',
				'src/lib/apps/artifacts'
			]
		: profile === 'tools' || profile === 'sdk'
			? ['node_modules']
			: []) {
		const dir = path.join(roots.web, part);
		flags.push('--ro-bind', dir, dir);
	}
	flags.push(
		'--chdir',
		profile === 'sdk' ? '/' : cwd,
		'--',
		'bash',
		'--noprofile',
		'--norc',
		'-c',
		// Chrome speaks NUL-delimited CDP on descriptors 3 and 4. Redirect inside
		// the fence so no extra descriptors need to survive Bun or bwrap.
		profile === 'browser'
			? checkLinks + ' 3<&0 4>&1 </dev/null >/dev/null'
			: profile === 'render'
				? checkLinks.replace('fd > 2', 'fd > 4')
				: checkLinks,
		'check-links',
		profile,
		...checked,
		'--',
		command,
		...args
	);
	return { command: bwrap, args: flags, env, cwd: undefined };
}

/** The configured source root stays put; an id inside it may be a symlink. */
export function artifactCommand(dir: string, command: string, args: string[], web?: string) {
	const artifacts = path.dirname(dir);
	if (path.basename(artifacts) !== 'artifacts') throw Error('Not an artifact source folder.');
	const roots = {
		workspace: dir,
		artifacts,
		web: web ?? process.cwd(),
		skills: '',
		notes: '',
		location: ''
	};
	return fencedCommand(roots, command, args, web ?? dir, web ? 'build' : 'artifact');
}

const browserFlags = [
	'--remote-debugging-pipe',
	'--headless',
	'--disable-dev-shm-usage',
	'--no-first-run',
	'--disable-background-networking',
	'--disable-extensions'
];

/** A host opt-out still uses an anonymous profile. Keep the cleanup in the
 * waiting shell: if the server is killed, Chrome sees EOF on descriptor 3
 * and the shell removes the temporary profile after Chrome exits. */
export function hostBrowserCommand(file: string) {
	if (!allowsHostTools()) throw Error('Tool isolation changed. Retry the command.');
	return {
		command: 'bash',
		args: [
			'--noprofile',
			'--norc',
			'-c',
			`set -eu
 HOME=$(mktemp -d /tmp/kemiri-chrome-XXXXXXXX)
 export HOME
 trap 'rm -rf -- "$HOME"' EXIT
 cd "$HOME"
 "$@" --user-data-dir="$HOME/profile" about:blank 3<&0 4>&1 </dev/null >/dev/null`,
			'chat-chrome',
			file,
			...browserFlags
		],
		env: { PATH: process.env.PATH, LANG: 'C.UTF-8' }
	};
}

/** Playwright supplies descriptors 3 and 4. Chat Chrome uses stdin/stdout. */
export function renderCommand(file: string, pipe = false) {
	const job = fencedCommand(
		{ workspace: '/tmp', artifacts: '', web: '', skills: '', notes: '', location: '' },
		realpathSync(file),
		pipe ? [...browserFlags, '--no-sandbox', '--user-data-dir=/tmp/profile', 'about:blank'] : [],
		'/tmp',
		pipe ? 'browser' : 'render'
	);
	if (pipe) job.env = { PATH: job.env.PATH, HOME: '/tmp', LANG: 'C.UTF-8' };
	return job;
}

// Probe a real launch before making tools available. Each subsequent job
// still has to enter its own namespace; there is no fallback on failure.
let probed: string | undefined;
export function isolationStatus(roots: ToolRoots, refresh = false) {
	if (allowsHostTools()) return 'off';
	return probeIsolation(roots, refresh).status;
}

type Probe = { status: 'on' } | { status: keyof typeof isolationErrors; detail?: string };
export function probeIsolation(
	roots: ToolRoots,
	refresh = true,
	platform: string = process.platform
): Probe {
	if (platform !== 'linux') return { status: 'unsupported' };
	const binary = executable('bwrap');
	if (!binary) return { status: 'missing' };
	if (!refresh && binary === probed) return { status: 'on' };
	probed = undefined;
	try {
		// Exercise the real census against private /tmp, not the operator's grants.
		const job = fencedCommand({ ...roots, artifacts: '' }, 'node', ['--version'], '/tmp', 'probe');
		execFileSync(job.command, job.args, {
			env: job.env,
			stdio: ['ignore', 'ignore', 'pipe'],
			timeout: 10000
		});
		probed = binary;
		return { status: 'on' };
	} catch (error) {
		const detail = (error as { stderr?: Buffer }).stderr?.toString().trim().split('\n')[0];
		try {
			const version = execFileSync(binary, ['--version'], {
				encoding: 'utf8',
				timeout: 3000,
				stdio: ['ignore', 'pipe', 'ignore']
			}).trim();
			if (/^bubblewrap 0\.[0-7]\./.test(version)) return { status: 'old', detail: version };
		} catch {
			/* The system may block even --version. */
		}
		return { status: 'blocked', detail };
	}
}
