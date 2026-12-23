/**
 * The voice-speaking signal for the g4e engine that shares 63:00.0 with the
 * speech models (`docs/VOICE.md`; the contract is `card-sharing.md` in
 * `~/Projects/Personal/inference-engines/docs/`).
 *
 * The engine reads `voice_speaking_until_ns` from `/dev/shm/g4e-share-63:00.0`
 * and, while it is in the future, runs its work on that card on an 8-CU stream
 * paced to <= 250 GB/s instead of at full speed, so a spoken reply keeps up.
 * We set the deadline to `now + 2 s` when a reply's audio starts reaching a
 * player, refresh it while the audio keeps coming, and clear it when the reply
 * ends, errors or is stopped. The deadline expires on its own, so a crash
 * cannot hold the engine back for longer than the horizon.
 *
 * A reply's stream `hold()`s the signal for as long as it is played and
 * `release()`s it at the end; the deadline clears only when the last hold lets
 * go, so the web and the phone playing different replies do not clear each
 * other. Everything here is a silent no-op when the file cannot be opened or is
 * not a g4e share file: the assistant never depends on the engine running.
 */
import fs from 'node:fs';
import { createRequire } from 'node:module';

/** The file the engine, gliner-serve and the assistant share. */
export const SHARE_PATH = '/dev/shm/g4e-share-63:00.0';

/** How long a set or refreshed deadline lasts, in ms. */
export const SPEAKING_HORIZON_MS = 2000;
/** How often the deadline is refreshed while playing, in ms. */
export const SPEAKING_REFRESH_MS = 500;

const CLOCK_MONOTONIC = 1;
const MAGIC = 0x48533447; // "G4SH"
const VERSION = 1;
const HEADER_BYTES = 64;
const FLAGS_OFFSET = 12;
const FLAG_VOICE = 0x2;
const VOICE_OFFSET = 32;

/** CLOCK_MONOTONIC in nanoseconds; the clock the shared file uses. */
export type MonotonicClock = () => bigint;

/**
 * `process.hrtime.bigint()` is absolute CLOCK_MONOTONIC on Node (which runs the
 * server) but nanoseconds since process start on Bun, so on Bun the clock comes
 * from libc through `bun:ffi` instead.
 */
function defaultClock(): MonotonicClock | undefined {
	const bun = (process.versions as { bun?: string }).bun;
	if (!bun) return () => process.hrtime.bigint();
	try {
		// The module name is built at runtime so bundlers do not try to resolve it.
		const require = createRequire(import.meta.url);
		const { dlopen, FFIType, ptr } = require(`bun:${'ffi'}`);
		const libc = dlopen('libc.so.6', {
			clock_gettime: { args: [FFIType.i32, FFIType.ptr], returns: FFIType.i32 }
		});
		const ts = new BigInt64Array(2);
		return () => {
			libc.symbols.clock_gettime(CLOCK_MONOTONIC, ptr(ts));
			return ts[0] * 1_000_000_000n + ts[1];
		};
	} catch {
		return undefined;
	}
}

/** One active reply's hold on the signal. */
export interface Speaking {
	/** Keeps the deadline alive while audio keeps arriving. */
	refresh(): void;
	/** Lets go; the deadline clears once every hold has. */
	release(): void;
}

export interface VoiceSpeakingOptions {
	/** The shared file; tests point it at a temp file. */
	path?: string;
	/** CLOCK_MONOTONIC in ns; defaults to hrtime, or libc under Bun. */
	clock?: MonotonicClock;
	/** How long a set or refreshed deadline lasts, in ms. */
	horizonMs?: number;
	/** How often the deadline is refreshed while playing, in ms. */
	refreshMs?: number;
}

/**
 * One process's voice field in the shared file. The file is opened on first use
 * and its header initialized if it is new or short; a file that already carries
 * a different magic or version is left alone.
 */
export class VoiceSpeaking {
	private readonly path: string;
	private readonly clock: MonotonicClock | undefined;
	private readonly horizonMs: number;
	private readonly refreshMs: number;
	private fd: number | undefined;
	private tried = false;
	private holds = 0;
	private timer: ReturnType<typeof setInterval> | undefined;

	constructor(options: VoiceSpeakingOptions = {}) {
		this.path = options.path ?? SHARE_PATH;
		this.clock = options.clock ?? defaultClock();
		this.horizonMs = options.horizonMs ?? SPEAKING_HORIZON_MS;
		this.refreshMs = options.refreshMs ?? SPEAKING_REFRESH_MS;
	}

	/** Starts, or joins, speaking: sets the deadline and returns a handle. */
	hold(): Speaking {
		this.holds++;
		this.refresh();
		this.timer ??= setInterval(() => this.refresh(), this.refreshMs);
		(this.timer as { unref?: () => void }).unref?.();
		let released = false;
		return {
			refresh: () => {
				if (!released) this.refresh();
			},
			release: () => {
				if (released) return;
				released = true;
				this.holds--;
				if (this.holds <= 0) this.clear();
			}
		};
	}

	/** Refreshes the deadline for every holder; no-op when nobody is speaking. */
	private refresh(): void {
		if (this.holds <= 0 || !this.clock) return;
		this.write(this.clock() + BigInt(this.horizonMs) * 1_000_000n);
	}

	/** Clears the deadline and stops the refresh timer. */
	private clear(): void {
		if (this.timer) {
			clearInterval(this.timer);
			this.timer = undefined;
		}
		this.write(0n);
	}

	/** Opens once and initializes the header, or gives up silently. */
	private open(): number | undefined {
		if (this.tried) return this.fd;
		this.tried = true;
		let fd: number | undefined;
		try {
			fd = fs.openSync(this.path, fs.constants.O_RDWR | fs.constants.O_CREAT, 0o666);
			// The file is shared across users: umask must not take the bits away.
			try {
				fs.fchmodSync(fd, 0o666);
			} catch {
				// Someone else owns it; keep going with what we have.
			}
			if (fs.fstatSync(fd).size < HEADER_BYTES) {
				fs.writeSync(fd, header(), 0, HEADER_BYTES, 0);
			} else {
				const head = Buffer.alloc(HEADER_BYTES);
				fs.readSync(fd, head, 0, HEADER_BYTES, 0);
				if (head.readUInt32LE(0) !== MAGIC || head.readUInt16LE(4) !== VERSION) {
					fs.closeSync(fd);
					return undefined;
				}
			}
			this.fd = fd;
		} catch {
			if (fd !== undefined) {
				try {
					fs.closeSync(fd);
				} catch {
					// Already closed.
				}
			}
			this.fd = undefined;
		}
		return this.fd;
	}

	private write(until: bigint): void {
		const fd = this.open();
		if (fd === undefined) return;
		try {
			const deadline = Buffer.alloc(8);
			deadline.writeBigUInt64LE(until, 0);
			fs.writeSync(fd, deadline, 0, 8, VOICE_OFFSET);
			if (until !== 0n) {
				// The flag is advisory; OR it in so gliner's bit0 is not cleared.
				const flags = Buffer.alloc(4);
				fs.readSync(fd, flags, 0, 4, FLAGS_OFFSET);
				flags.writeUInt32LE(flags.readUInt32LE(0) | FLAG_VOICE, 0);
				fs.writeSync(fd, flags, 0, 4, FLAGS_OFFSET);
			}
		} catch {
			// The file went away or is not writable: silent no-op.
		}
	}
}

/** The 64-byte header the file starts with. */
function header(): Buffer {
	const hdr = Buffer.alloc(HEADER_BYTES);
	hdr.writeUInt32LE(MAGIC, 0);
	hdr.writeUInt16LE(VERSION, 4);
	hdr.writeUInt16LE(HEADER_BYTES, 6);
	hdr.writeUInt32LE(HEADER_BYTES, 8);
	return hdr;
}

/**
 * The process's signal, shared by every reply being read aloud. On
 * `globalThis` so Vite HMR does not make a second one, which would clear the
 * first one's deadline while a reply still plays.
 */
const registry = globalThis as typeof globalThis & {
	__kemiriAssistantVoiceSpeaking?: VoiceSpeaking;
};
export const voiceSpeaking = (registry.__kemiriAssistantVoiceSpeaking ??= new VoiceSpeaking());
