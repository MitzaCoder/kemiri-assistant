import { spawn, type ChildProcessByStdio } from 'node:child_process';
import type { Readable, Writable } from 'node:stream';
import { SAMPLE_RATE } from './tts';

// Kept free of SvelteKit imports, like the apps' stores, so tests can load it alone.

/**
 * PCM from text-to-speech, as Ogg Opus while it comes: what browsers'
 * `<audio>` and Android's ExoPlayer play as it grows. Speech at 32 kbit/s,
 * pages flushed every 100 ms so playback can start on the first sentence.
 */
export class OggEncoder {
	private readonly ffmpeg: ChildProcessByStdio<Writable, Readable, Readable>;
	private stderr = '';
	/** Settles once ffmpeg has written the last page. */
	readonly done: Promise<void>;

	constructor(onData: (chunk: Buffer) => void) {
		const args = ['-hide_banner', '-loglevel', 'error', '-nostdin'];
		args.push('-f', 's16le', '-ar', String(SAMPLE_RATE), '-ac', '1', '-i', 'pipe:0');
		args.push('-c:a', 'libopus', '-b:a', '32k', '-application', 'voip', '-frame_duration', '20');
		args.push('-page_duration', '100000', '-flush_packets', '1', '-f', 'ogg', 'pipe:1');
		this.ffmpeg = spawn('ffmpeg', args, { stdio: ['pipe', 'pipe', 'pipe'] });
		this.ffmpeg.stdout.on('data', onData);
		this.ffmpeg.stderr.on('data', (chunk: Buffer) => (this.stderr += chunk));
		// A write after ffmpeg died fails here rather than as an uncaught error.
		this.ffmpeg.stdin.on('error', () => {});
		this.done = new Promise((resolve, reject) => {
			this.ffmpeg.on('error', reject);
			this.ffmpeg.on('close', (code) =>
				code === 0
					? resolve()
					: reject(new Error(`ffmpeg failed: ${this.stderr.trim().split('\n').at(-1) ?? code}`))
			);
		});
		// Killed when reading fails, ffmpeg's end is then nobody's to wait for: unhandled, it would
		// take the server down. `end()` still gives the failure to who waits.
		this.done.catch(() => {});
	}

	/** Waits while ffmpeg is behind, so a long reply does not pile up in memory. */
	async write(pcm: Buffer): Promise<void> {
		// ffmpeg gone: stdin takes no more, and neither 'drain' nor 'close' will come again.
		if (!this.ffmpeg.stdin.writable) return;
		if (this.ffmpeg.stdin.write(pcm)) return;
		await new Promise<void>((resolve) => {
			const go = () => {
				this.ffmpeg.stdin.off('drain', go);
				this.ffmpeg.stdin.off('close', go);
				resolve();
			};
			this.ffmpeg.stdin.once('drain', go);
			this.ffmpeg.stdin.once('close', go);
		});
	}

	/** No more audio: finishes the stream. */
	end(): Promise<void> {
		this.ffmpeg.stdin.end();
		return this.done;
	}

	kill() {
		this.ffmpeg.kill('SIGKILL');
	}
}
