import { EventEmitter } from 'node:events';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// `OggEncoder` spawns ffmpeg; the tests drive a fake child instead.
const spawn = vi.fn();
vi.mock('node:child_process', () => ({ spawn }));

const { OggEncoder } = await import('./encoder');

/** A stdin that always reports backpressure, so `write` must wait for drain or close. */
class FakeStdin extends EventEmitter {
	destroyed = false;
	writable = true;
	write = vi.fn(() => false);
	end = vi.fn();
}

function fakeChild(stdin: FakeStdin) {
	const child = new EventEmitter() as EventEmitter & {
		stdin: FakeStdin;
		stdout: EventEmitter;
		stderr: EventEmitter;
		kill: ReturnType<typeof vi.fn>;
	};
	child.stdin = stdin;
	child.stdout = new EventEmitter();
	child.stderr = new EventEmitter();
	child.kill = vi.fn();
	return child;
}

beforeEach(() => spawn.mockReset());

describe('writing to an ffmpeg that is gone', () => {
	it('resolves instead of waiting for a close that already happened', async () => {
		const stdin = new FakeStdin();
		spawn.mockReturnValue(fakeChild(stdin));
		const encoder = new OggEncoder(() => {});

		// ffmpeg exited between the backpressure and the wait: 'close' has fired.
		stdin.writable = false;
		stdin.destroyed = true;
		stdin.emit('close');

		await expect(encoder.write(Buffer.from('pcm'))).resolves.toBeUndefined();
	});
});
