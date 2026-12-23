import { createReadStream } from 'node:fs';
import { Readable } from 'node:stream';
import { error } from '@sveltejs/kit';
import { SessionId } from '#lib/server/api/chat';
import { param } from '#lib/server/api/http';
import { rangeOf } from '#lib/offline/speech';
import { speechOf } from '#lib/server/speech';
import { voiceSpeaking, type Speaking } from '#lib/server/speech/speaking';
import type { RequestHandler } from './$types';

const OGG = 'audio/ogg; codecs=opus';

/**
 * A reply read aloud (see "Speech" in the README), named by when its first
 * message started: Ogg Opus. Asking starts reading it, if nothing is; while
 * it is read the response grows with it, from the start, whoever asks. Once
 * read to the end it is kept, and served whole, with ranges.
 */
export const GET: RequestHandler = async ({ params, request }) => {
	const chat = param(params.id, SessionId);
	const turn = Number(params.turn);
	if (!/^\d+$/.test(params.turn) || !Number.isSafeInteger(turn)) error(404, 'No such reply');
	const speech = await speechOf(chat, turn);
	if (!speech) error(404, 'No such reply');

	if ('kept' in speech) {
		const { file, size } = speech.kept;
		const headers = {
			'content-type': OGG,
			'accept-ranges': 'bytes',
			'cache-control': 'private, no-cache',
			etag: `"${speech.kept.createdAt}-${size}"`,
			'x-content-type-options': 'nosniff'
		};
		if (request.headers.get('if-none-match') === headers.etag)
			return new Response(null, { status: 304, headers });
		const range = rangeOf(request.headers.get('range'), size);
		const body = (start: number, end: number) =>
			Readable.toWeb(createReadStream(file, { start, end })) as ReadableStream;
		if (!range)
			return new Response(body(0, size - 1), {
				headers: { ...headers, 'content-length': String(size) }
			});
		return new Response(body(range.start, range.end), {
			status: 206,
			headers: {
				...headers,
				'content-length': String(range.end - range.start + 1),
				'content-range': `bytes ${range.start}-${range.end}/${size}`
			}
		});
	}

	const { job } = speech;
	let stop: (() => void) | undefined;
	let speaking: Speaking | undefined;
	const stream = new ReadableStream<Uint8Array>({
		start(controller) {
			stop = job.listen((chunk, err) => {
				// The listener may have left a moment before: the audio is still kept.
				try {
					if (chunk) {
						// Audio is on its way to a player: tell the g4e engine on 63:00.0,
						// so it makes room for the speech model while the reply is spoken.
						if (speaking) speaking.refresh();
						else speaking = voiceSpeaking.hold();
						controller.enqueue(new Uint8Array(chunk));
					} else {
						speaking?.release();
						speaking = undefined;
						if (err) controller.error(err);
						else controller.close();
					}
				} catch {
					speaking?.release();
					speaking = undefined;
					stop?.();
				}
			});
		},
		// The listener left; the reply is still read to the end and kept.
		cancel: () => {
			speaking?.release();
			speaking = undefined;
			stop?.();
		}
	});
	return new Response(stream, {
		headers: {
			'content-type': OGG,
			'accept-ranges': 'none',
			'cache-control': 'no-store',
			'x-content-type-options': 'nosniff'
		}
	});
};
