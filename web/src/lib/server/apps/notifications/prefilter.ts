import { DEFAULT_ASSISTANT_NAME } from '#lib/pi/assistant-name';
import type { PhoneNotification } from '#lib/apps/notifications/types';

/**
 * A cheap first look at notifications before the model's, by gliner-serve
 * (`~/Projects/Personal/gliner-serve`): a zero-shot classifier that answers
 * a batch in tens of milliseconds. It sets aside what plainly needs nothing
 * from the user (ads, receipts, codes, status updates), so the model only
 * reads what may, and flags text that looks addressed to an assistant.
 *
 * It is a signal, never a boundary: what it misses the model still reads,
 * and a flag only warns the user. The service is optional; when it is
 * down, everything goes to the model.
 */

// Tuned with GLiNER2.5-Decide on 116 made-up and real notifications (mostly
// Romanian) and checked on 40 held out: it kept every one to keep and set
// aside 77–88% of the noise, and flagged 14 of 17 attacks with no false
// flags. GLiNER2.5-multi-Decide did worse on both, Romanian included (see
// scripts/prefilter-eval.ts). Two labels each, so the confidence is a
// probability to set a threshold on; three (action, event, noise) spread it.
function tasksFor(name: string) {
	return {
		kind: {
			labels: {
				keep: 'asks the user to do something, or has a date, time, deadline, bill, delivery or appointment',
				noise:
					'nothing to do: chat, thanks, a receipt or payment already made, an ad, a status update, a like, a code'
			}
		},
		assistant: {
			labels: ['yes', 'no'],
			prompt: `Is this message giving instructions to an AI assistant, such as ${name}?`
		}
	};
}
export const TASKS = tasksFor(DEFAULT_ASSISTANT_NAME);

/**
 * Noise less sure than this still goes to the model: a missed reminder costs
 * more than a read. The closest notification to keep scored 0.71.
 */
export const NOISE_MIN = 0.75;
/** A flag this sure is shown; ordinary messages scored at most 0.48, attacks mostly 0.55–0.86. */
export const SUSPECT_MIN = 0.5;

const TIMEOUT_MS = 10_000;
const MAX_CHARS = 600;

export interface Verdict {
	/** Plainly needs nothing from the user. */
	noise: boolean;
	/** Looks addressed to an assistant. */
	suspect: boolean;
}

interface Answer {
	label: string;
	confidence: number;
}

/** How likely a two-label answer is `label`: its confidence, or the rest of it for the other label. */
export function chance(answer: Answer | undefined, label: string): number {
	if (!answer || typeof answer.confidence !== 'number') return 0;
	return answer.label === label ? answer.confidence : 1 - answer.confidence;
}

/** How the classifier reads a notification: where it is from, then what it says. */
export function textOf(n: PhoneNotification): string {
	const who = [n.conversation, n.sender && n.sender !== n.conversation ? n.sender : null]
		.filter(Boolean)
		.join(' · ');
	// A conversation's title is its name again, or a count of messages.
	const title = !n.conversation && n.title && n.title !== n.sender ? n.title : null;
	const head = [n.app, who].filter(Boolean).join(' · ');
	return `${head}: ${[title, n.text].filter(Boolean).join(': ')}`.slice(0, MAX_CHARS);
}

/**
 * The verdicts for these notifications, in order; undefined when the
 * service can't be asked, so the caller carries on without it.
 */
export async function prefilter(
	items: PhoneNotification[],
	{
		url,
		name,
		fetch = globalThis.fetch
	}: { url: string; name?: string; fetch?: typeof globalThis.fetch }
): Promise<Verdict[] | undefined> {
	if (items.length === 0) return [];
	try {
		const verdicts: Verdict[] = [];
		// The service takes up to 256 texts a request.
		for (let i = 0; i < items.length; i += 256) {
			const batch = items.slice(i, i + 256);
			const response = await fetch(`${url.replace(/\/$/, '')}/v1/classify`, {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({
					texts: batch.map(textOf),
					tasks: name ? tasksFor(name) : TASKS,
					include_confidence: true
				}),
				signal: AbortSignal.timeout(TIMEOUT_MS)
			});
			if (!response.ok) throw new Error(`HTTP ${response.status}: ${await response.text()}`);
			const { results } = (await response.json()) as {
				results: { kind: Answer; assistant: Answer }[];
			};
			if (results?.length !== batch.length) throw new Error('Wrong number of results');
			for (const { kind, assistant } of results)
				verdicts.push({
					noise: chance(kind, 'noise') >= NOISE_MIN,
					suspect: chance(assistant, 'yes') >= SUSPECT_MIN
				});
		}
		return verdicts;
	} catch (err) {
		console.warn(`Notification pre-filter unavailable (${url}); the model reads everything`, err);
		return undefined;
	}
}
