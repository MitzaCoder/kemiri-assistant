import type { MediaFile } from '#lib/media';
import { MAX_MEDIA_BYTES } from '../media';
import { WIDGET_PREFIX } from '#lib/widgets/protocol';
import { execFile } from 'node:child_process';
import { mkdirSync, lstatSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { accounts, accountIds, type Account, type accountCommand } from './account-command';
import { isolationStatus, isolationErrors, type ToolRoots } from './tool-fence';

interface Credential {
	secret: string;
	email?: string;
	generation: string;
}
function directory(roots: ToolRoots) {
	const box = path.dirname(roots.skills);
	const dir = path.join(path.dirname(box), `.${path.basename(box)}-skill-accounts`);
	for (const root of Object.values(roots))
		if (root && (dir === root || dir.startsWith(root + '/') || root.startsWith(dir + '/')))
			throw Error('Skill account directory overlaps a tool grant');
	mkdirSync(dir, { recursive: true, mode: 0o700 });
	const stat = lstatSync(dir);
	if (!stat.isDirectory() || stat.mode & 0o077) throw Error('Unsafe skill account directory');
	return dir;
}
function read(roots: ToolRoots, id: Account): Credential | undefined {
	const file = path.join(directory(roots), id + '.json');
	try {
		const stat = lstatSync(file);
		if (!stat.isFile() || stat.mode & 0o077) throw Error('Unsafe credential file');
		const value = JSON.parse(readFileSync(file, 'utf8'));
		if (!value?.secret || !/^state-[a-f0-9-]{36}$/.test(value.generation))
			throw Error('Invalid account');
		return value;
	} catch (e) {
		if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
	}
}
export function accountStatus(roots: ToolRoots) {
	return accountIds.map((id) => ({
		id,
		label: accounts[id].label,
		email: accounts[id].email,
		saved: !!read(roots, id)
	}));
}
interface ActiveAccount {
	generation: string;
	stop: AbortController;
	build: Promise<void>;
	tail: Promise<void>;
	count: number;
}
const running = new Map<string, ActiveAccount>();
export function changeAccount(
	roots: ToolRoots,
	body: { id: Account; secret?: string; email?: string; remove?: boolean }
) {
	if (!accountIds.includes(body?.id)) return false;
	const { id, secret, email, remove } = body;
	const dir = directory(roots),
		file = path.join(dir, id + '.json');
	const old = read(roots, id);
	if (remove === true) rmSync(file, { force: true });
	else {
		if (typeof secret !== 'string' || !secret.trim() || /[\r\n\0]/.test(secret)) return false;
		if (accounts[id].email && (typeof email !== 'string' || !/^\S+@\S+$/.test(email))) return false;
		if (!accounts[id].email && !/^[!-~]+$/.test(secret)) return false;
		const generation = 'state-' + crypto.randomUUID();
		const tmp = file + '.' + crypto.randomUUID();
		try {
			writeFileSync(
				tmp,
				JSON.stringify({ secret, email: accounts[id].email ? email : undefined, generation }),
				{ flag: 'wx', mode: 0o600 }
			);
			renameSync(tmp, file);
		} finally {
			rmSync(tmp, { force: true });
		}
	}
	if (old) {
		running.get(old.generation)?.stop.abort();
		rmSync(path.join(dir, old.generation), { recursive: true, force: true });
	}
	return true;
}

// Reject complete buffered results, including widget lines, before any pi update.
function echoed(output: string, value: string) {
	const encoded = Buffer.from(value);
	const forms = [
		value,
		JSON.stringify(value).slice(1, -1),
		encodeURIComponent(value),
		new URLSearchParams({ v: value }).toString().slice(2),
		encoded.toString('base64'),
		encoded.toString('base64url')
	];
	return forms.some((s) => output.includes(s));
}
// Build only the installation's code. Concurrent callers share the build, not
// the subprocess or its stdin. Revocation belongs to the whole generation.
async function buildConnector(roots: ToolRoots, id: Account, binary: string, signal: AbortSignal) {
	await promisify(execFile)('go', ['build', '-trimpath', '-o', binary, '.'], {
		cwd: path.resolve(roots.web, '../agent/skills', id),
		signal,
		env: {
			HOME: process.env.HOME,
			PATH: process.env.PATH,
			CGO_ENABLED: '0',
			GOWORK: 'off',
			GOENV: 'off',
			GOPROXY: 'off',
			GOTOOLCHAIN: 'local'
		}
	});
}
function tokens(state: string) {
	try {
		const t = JSON.parse(readFileSync(path.join(state, 'token.json'), 'utf8'));
		return [t.access_token, t.refresh_token].filter(
			(v): v is string => typeof v === 'string' && !!v
		);
	} catch (e) {
		if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
		return [];
	}
}

type Operation = NonNullable<ReturnType<typeof accountCommand>>;
function executeConnector(
	binary: string,
	state: string,
	credential: Credential,
	operation: Operation,
	signal: AbortSignal
) {
	return new Promise<{ stdout: string; stderr: string; code: number }>((resolve, reject) => {
		const child = execFile(
			binary,
			operation.args,
			{
				cwd: state,
				signal,
				killSignal: 'SIGKILL',
				// An orders listing carries at most five base64 PDFs in addition to the text.
				maxBuffer:
					8 * 1024 * 1024 +
					(operation.id === 'interregional' && operation.args[0] === 'orders'
						? 5 * Math.ceil(MAX_MEDIA_BYTES / 3) * 4
						: 0),
				env: {
					HOME: state,
					IRC_STATE_DIR: state,
					IRC_ALLOW_PAYMENT: operation.pay ? '1' : '0',
					KEMIRI_ASSISTANT_WIDGETS: '1',
					KEMIRI_ASSISTANT_UNTRUSTED: '1',
					SSL_CERT_FILE: process.env.SSL_CERT_FILE
				}
			},
			(err, stdout, stderr) => {
				if (!err) resolve({ stdout, stderr, code: 0 });
				else if (typeof err.code === 'number') resolve({ stdout, stderr, code: err.code });
				else reject(Error());
			}
		);
		child.stdin?.on('error', () => reject(Error()));
		child.stdin?.end(JSON.stringify({ email: credential.email, password: credential.secret }));
	});
}

// Only the explicit error record can reach the model. In particular no
// subprocess diagnostics, raw HTTP response or login page is passed through.
function failureMessage(stdout: string, code: number, hint: string) {
	const record = JSON.parse(stdout);
	if (record.exit_code !== code || typeof record.error !== 'string') throw Error();
	return record.error.replace(/[\r\n]+/g, ' ') + (code === 4 ? ' ' + hint : '');
}

function checkOutput(output: string, secrets: string[]) {
	const decoded = output.replace(/\\u([0-9a-f]{4})/gi, (_, hex) =>
		String.fromCharCode(parseInt(hex, 16))
	);
	if (secrets.some((s) => echoed(output, s) || echoed(decoded, s))) throw Error();
}

type KeepTicket = (pdf: Buffer, name: string) => Promise<MediaFile>;

// Called only on the trusted connector's private stream, never on a card
// parsed from shell output. No path, URL, filename or media id from a tool.
async function keepOrderPDFs(
	lines: string[],
	secrets: string[],
	signal: AbortSignal,
	keep?: KeepTicket
) {
	const cards = lines.map((line) => JSON.parse(line.slice(WIDGET_PREFIX.length)));
	const attachments = cards.map((card) => {
		const encoded = card.pdf_bytes;
		delete card.pdf_bytes;
		delete card.pdf;
		checkOutput(JSON.stringify(card), secrets);
		if (
			card.type !== 'train.ticket' ||
			card.stage !== 'paid' ||
			!Number.isSafeInteger(card.order_id) ||
			card.order_id <= 0 ||
			typeof encoded !== 'string'
		)
			return;
		const bytes = Buffer.from(encoded, 'base64');
		if (bytes.length > MAX_MEDIA_BYTES || bytes.toString('ascii', 0, 5) !== '%PDF-') return;
		try {
			checkOutput(bytes.toString('utf8'), secrets);
		} catch {
			return;
		}
		return bytes;
	});
	for (const [index, card] of cards.entries()) {
		signal.throwIfAborted();
		const pdf = attachments[index];
		if (pdf && keep)
			card.pdf = await keep(pdf, `comanda-${card.order_id}.pdf`).catch(() => undefined);
	}
	return cards.map((card) => WIDGET_PREFIX + JSON.stringify(card));
}

export async function useAccount(
	roots: ToolRoots,
	operation: Operation,
	signal?: AbortSignal,
	keep?: KeepTicket
) {
	const { id } = operation;
	const hint = `Check ${accounts[id].label} in Settings → General → Skill accounts.`;
	let job: ActiveAccount | undefined;
	let release: (() => void) | undefined;
	try {
		const status = isolationStatus(roots);
		if (status !== 'on' && status !== 'off') return isolationErrors[status];
		const credential = read(roots, id);
		if (!credential) return 'Account not set. ' + hint;
		const { generation } = credential;
		const dir = directory(roots),
			state = path.join(dir, generation),
			binary = path.join(dir, id);
		mkdirSync(state, { recursive: true, mode: 0o700 });
		if (!lstatSync(state).isDirectory()) throw Error();
		job = running.get(generation);
		if (!job) {
			const stop = new AbortController();
			job = {
				generation,
				stop,
				build: buildConnector(roots, id, binary, stop.signal),
				tail: Promise.resolve(),
				count: 0
			};
			running.set(generation, job);
		}
		job.count++;
		const cancel = signal ? AbortSignal.any([signal, job.stop.signal]) : job.stop.signal;
		// A train command can update both cart and token cache. Queue before the
		// first await, so commands run in arrival order. Searches share no state.
		const previous = job.tail;
		if (id === 'interregional')
			job.tail = new Promise<void>((resolve) => {
				release = resolve;
			});
		await Promise.all([previous, job.build]);
		cancel.throwIfAborted();
		const secrets = [credential.secret, ...tokens(state)];
		const { stdout, stderr, code } = await executeConnector(
			binary,
			state,
			credential,
			operation,
			cancel
		);
		cancel.throwIfAborted();
		secrets.push(...tokens(state));
		const text = code ? failureMessage(stdout, code, hint) : stdout;
		if (text.includes(WIDGET_PREFIX)) throw Error();
		const cards =
			!code && id === 'interregional'
				? stderr.split('\n').filter((line) => line.startsWith(WIDGET_PREFIX))
				: [];
		checkOutput(text, secrets);
		const delivered =
			cards.length && operation.args[0] === 'orders'
				? await keepOrderPDFs(cards, secrets, cancel, keep)
				: cards;
		cancel.throwIfAborted();
		const output = [text, ...delivered].join('\n');
		checkOutput(output, secrets);
		return `@@kemiri-assistant-untrusted ${JSON.stringify({ source: id })}\n` + output;
	} catch {
		if (job?.stop.signal.aborted)
			return 'Account changed. The operation was stopped. Check the current status before retrying.';
		return 'Skill request failed. No safe result was available. ' + hint;
	} finally {
		release?.();
		if (job && --job.count === 0) running.delete(job.generation);
	}
}
