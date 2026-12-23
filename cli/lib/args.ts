/** A small option parser: enough for a handful of flags, no dependency. */
import { CliError } from './errors';

export interface FlagSpec {
	/** Flags that take no value. */
	boolean?: string[];
	/** Flags that take the next argument or `=value`. */
	value?: string[];
}

export interface ParsedArgs {
	flags: Record<string, string | boolean>;
	positional: string[];
	/** Everything after `--`, passed on untouched. */
	rest: string[];
}

export function parseArgs(argv: string[], spec: FlagSpec = {}): ParsedArgs {
	const booleanFlags = new Set(spec.boolean ?? []);
	const valueFlags = new Set(spec.value ?? []);
	const flags: Record<string, string | boolean> = {};
	const positional: string[] = [];
	let rest: string[] | null = null;

	for (let index = 0; index < argv.length; index++) {
		const arg = argv[index]!;
		if (rest) {
			rest.push(arg);
			continue;
		}
		if (arg === '--') {
			rest = [];
			continue;
		}
		if (!arg.startsWith('--')) {
			positional.push(arg);
			continue;
		}
		const body = arg.slice(2);
		const equals = body.indexOf('=');
		const name = equals === -1 ? body : body.slice(0, equals);
		const inline = equals === -1 ? undefined : body.slice(equals + 1);

		if (booleanFlags.has(name)) {
			if (inline !== undefined && inline !== 'true' && inline !== 'false') {
				throw new CliError(`--${name} takes no value`);
			}
			flags[name] = inline === undefined ? true : inline === 'true';
			continue;
		}
		if (valueFlags.has(name)) {
			const value = inline ?? argv[++index];
			if (value === undefined) throw new CliError(`--${name} needs a value`);
			flags[name] = value;
			continue;
		}
		throw new CliError(`Unknown option --${name}`, 'Run `kemiri-assistant --help`.');
	}

	return { flags, positional, rest: rest ?? [] };
}

export function flagNumber(flags: Record<string, string | boolean>, name: string): number | undefined {
	const value = flags[name];
	if (value === undefined || value === false) return undefined;
	if (value === true) throw new CliError(`--${name} needs a port number`);
	const number = Number(value);
	if (!Number.isInteger(number) || number < 1 || number > 65535) {
		throw new CliError(`--${name} needs a port number (1-65535), not "${value}"`);
	}
	return number;
}

export function enabled(flags: Record<string, string | boolean>, name: string): boolean {
	return flags[name] === true;
}
