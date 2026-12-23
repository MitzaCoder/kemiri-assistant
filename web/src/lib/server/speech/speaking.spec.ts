import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { VoiceSpeaking, type MonotonicClock } from './speaking';

/**
 * The layout from the card-sharing contract (`docs/card-sharing.md`) and
 * `card_share.h`, kept here on purpose: a reader that uses these offsets is
 * what the C++ engine does.
 */
const OFFSETS = {
	magic: 0,
	version: 4,
	headerBytes: 6,
	totalBytes: 8,
	flags: 12,
	createdRealtime: 16,
	glinerBusyUntil: 24,
	voiceSpeakingUntil: 32
} as const;
const MAGIC = 0x48533447;
const VOICE_FLAG = 0x2;
const GLINER_FLAG = 0x1;

/** Reads a share file the way the C++ `CardShare` does. */
function readShare(file: string) {
	const raw = fs.readFileSync(file);
	return {
		magic: raw.readUInt32LE(OFFSETS.magic),
		version: raw.readUInt16LE(OFFSETS.version),
		headerBytes: raw.readUInt16LE(OFFSETS.headerBytes),
		totalBytes: raw.readUInt32LE(OFFSETS.totalBytes),
		flags: raw.readUInt32LE(OFFSETS.flags),
		glinerBusyUntil: raw.readBigUInt64LE(OFFSETS.glinerBusyUntil),
		voiceSpeakingUntil: raw.readBigUInt64LE(OFFSETS.voiceSpeakingUntil)
	};
}

const dirs: string[] = [];

/** A scratch directory that is removed after the test. */
function scratch(): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'g4e-speaking-'));
	dirs.push(dir);
	return dir;
}

afterEach(() => {
	vi.useRealTimers();
	for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

const fixed =
	(ns: bigint): MonotonicClock =>
	() =>
		ns;

describe('VoiceSpeaking', () => {
	it('writes the deadline and the voice flag at the documented offsets', () => {
		const file = path.join(scratch(), 'share');
		const now = 1_700_000_000_000_000_000n;
		const signal = new VoiceSpeaking({ path: file, clock: fixed(now) });

		const speaking = signal.hold();

		const share = readShare(file);
		expect(share.magic).toBe(MAGIC);
		expect(share.version).toBe(1);
		expect(share.headerBytes).toBe(64);
		expect(share.totalBytes).toBe(64);
		expect(share.flags & VOICE_FLAG).toBe(VOICE_FLAG);
		expect(share.glinerBusyUntil).toBe(0n);
		expect(share.voiceSpeakingUntil).toBe(now + 2_000_000_000n);
		// What the engine asks: a deadline still in the future.
		expect(share.voiceSpeakingUntil > now).toBe(true);
		// Shared across users: gliner-serve and g4e may run as others.
		expect(fs.statSync(file).mode & 0o777).toBe(0o666);

		speaking.release();
	});

	it('refreshes the deadline and clears it to 0 when the last hold lets go', () => {
		const file = path.join(scratch(), 'share');
		let now = 1_000_000_000_000n;
		const signal = new VoiceSpeaking({ path: file, clock: () => now });

		const speaking = signal.hold();
		expect(readShare(file).voiceSpeakingUntil).toBe(now + 2_000_000_000n);

		now += 400_000_000n;
		speaking.refresh();
		expect(readShare(file).voiceSpeakingUntil).toBe(now + 2_000_000_000n);

		speaking.release();
		expect(readShare(file).voiceSpeakingUntil).toBe(0n);
	});

	it('refreshes on its own timer while playing', () => {
		vi.useFakeTimers();
		const file = path.join(scratch(), 'share');
		let now = 1_000_000_000_000n;
		const signal = new VoiceSpeaking({ path: file, clock: () => now });

		const speaking = signal.hold();
		expect(readShare(file).voiceSpeakingUntil).toBe(now + 2_000_000_000n);

		now += 1_500_000_000n;
		vi.advanceTimersByTime(500);
		expect(readShare(file).voiceSpeakingUntil).toBe(now + 2_000_000_000n);

		speaking.release();
		vi.advanceTimersByTime(2_000);
		expect(readShare(file).voiceSpeakingUntil).toBe(0n);
	});

	it('clears only when the last of two overlapping replies lets go', () => {
		const file = path.join(scratch(), 'share');
		const now = 1_000_000_000_000n;
		const signal = new VoiceSpeaking({ path: file, clock: fixed(now) });

		const web = signal.hold();
		const phone = signal.hold();
		web.release();
		expect(readShare(file).voiceSpeakingUntil).toBe(now + 2_000_000_000n);
		phone.release();
		expect(readShare(file).voiceSpeakingUntil).toBe(0n);
	});

	it('keeps gliner-serve’s flag bit when it sets its own', () => {
		const file = path.join(scratch(), 'share');
		const header = Buffer.alloc(64);
		header.writeUInt32LE(MAGIC, 0);
		header.writeUInt16LE(1, 4);
		header.writeUInt16LE(64, 6);
		header.writeUInt32LE(64, 8);
		header.writeUInt32LE(GLINER_FLAG, OFFSETS.flags);
		fs.writeFileSync(file, header);

		new VoiceSpeaking({ path: file, clock: fixed(1n) }).hold().release();

		expect(readShare(file).flags).toBe(GLINER_FLAG | VOICE_FLAG);
	});

	it('is a silent no-op when the file cannot be opened', () => {
		const file = path.join(scratch(), 'missing', 'share');
		const signal = new VoiceSpeaking({ path: file, clock: fixed(1n) });

		expect(() => {
			const speaking = signal.hold();
			speaking.refresh();
			speaking.release();
		}).not.toThrow();
		expect(fs.existsSync(file)).toBe(false);
	});

	it('leaves a file that is not a g4e share file alone', () => {
		const file = path.join(scratch(), 'share');
		const foreign = Buffer.alloc(64, 7);
		foreign.writeUInt32LE(0xdeadbeef, 0);
		fs.writeFileSync(file, foreign);

		const signal = new VoiceSpeaking({ path: file, clock: fixed(1n) });
		expect(() => signal.hold().release()).not.toThrow();

		expect(fs.readFileSync(file)).toEqual(foreign);
	});

	it('uses an absolute CLOCK_MONOTONIC deadline', () => {
		const file = path.join(scratch(), 'share');
		// No clock injected: the default one. On Node that is process.hrtime.bigint().
		const speaking = new VoiceSpeaking({ path: file }).hold();

		const left = readShare(file).voiceSpeakingUntil - process.hrtime.bigint();
		expect(left).toBeGreaterThan(1_500_000_000n);
		expect(left).toBeLessThan(2_500_000_000n);
		speaking.release();
	});
});

/**
 * The strongest cross-check available in the test suite: compile a reader that
 * includes the real `card_share.h` and reads the file through its `ShareFile`
 * struct (whose static_asserts pin the offsets). Skipped when the engine source
 * or a C++ compiler is not on this machine.
 */
const ENGINE_SRC =
	process.env.INFERENCE_ENGINES_SRC ??
	path.join(os.homedir(), 'Projects/Personal/inference-engines/engines/gemma4-26b-a4b/src');
const hasCxx =
	fs.existsSync(path.join(ENGINE_SRC, 'card_share.h')) &&
	spawnSync('g++', ['--version'], { stdio: 'ignore' }).status === 0;

describe('the C++ CardShare reader', () => {
	it.skipIf(!hasCxx)('reads the deadline Kemiri wrote', () => {
		const dir = scratch();
		const file = path.join(dir, 'share');
		const reader = path.join(dir, 'reader.cpp');
		const now = 1_700_000_000_000_000_000n;
		const speaking = new VoiceSpeaking({ path: file, clock: fixed(now) }).hold();

		fs.writeFileSync(
			reader,
			`#include <cstdint>
#include <cstdio>
#include "card_share.h"
int main(int argc, char ** argv) {
    if (argc != 2) return 2;
    std::FILE * f = std::fopen(argv[1], "rb");
    if (!f) return 3;
    g4e::ShareFile sf{};
    if (std::fread(&sf, 1, sizeof(sf), f) != sizeof(sf)) return 4;
    std::fclose(f);
    std::printf("%u %u %u %u %u %llu %llu\\n", sf.magic, sf.version, sf.header_bytes,
                sf.total_bytes, sf.flags, (unsigned long long) sf.gliner_busy_until_ns,
                (unsigned long long) sf.voice_speaking_until_ns);
    return 0;
}
`
		);
		const binary = path.join(dir, 'reader');
		const built = spawnSync('g++', ['-std=c++17', `-I${ENGINE_SRC}`, '-o', binary, reader], {
			encoding: 'utf8'
		});
		expect(built.status, built.stderr).toBe(0);

		const ran = spawnSync(binary, [file], { encoding: 'utf8' });
		expect(ran.status, ran.stderr).toBe(0);
		const [magic, version, header, total, flags, gliner, voice] = ran.stdout
			.trim()
			.split(' ')
			.map((n) => BigInt(n));
		expect(magic).toBe(BigInt(MAGIC));
		expect(version).toBe(1n);
		expect(header).toBe(64n);
		expect(total).toBe(64n);
		expect(flags & BigInt(VOICE_FLAG)).toBe(BigInt(VOICE_FLAG));
		expect(gliner).toBe(0n);
		expect(voice).toBe(now + 2_000_000_000n);
		speaking.release();
	});
});
