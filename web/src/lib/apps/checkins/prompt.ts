import type { CheckinKind } from './types';

/**
 * A check-in's chat starts with a message from the assistant to the model: a
 * bracketed header, then what the model knows about the user's day. The
 * chat recognizes it (see {@link parseCheckinPrompt}) and shows only a
 * label, as the text is for the model.
 */

export function checkinHeader(
	checkin: { id: number; kind: CheckinKind; slot: string },
	when: string
): string {
	return (
		`[Assistant check-in ${checkin.id}: ${checkin.kind} ${checkin.slot}, ${when}. ` +
		'Written by the assistant, not by the user, who sees only a label.]'
	);
}

export interface CheckinPrompt {
	id: number;
	kind: CheckinKind;
	slot: string;
	/** The whole message, for a tooltip. */
	text: string;
}

const HEADER = /^\[Assistant check-in (\d+): (time|evening|manual) (\d\d:\d\d)[^\]\n]*\]\n\n/;

export function parseCheckinPrompt(text: string): CheckinPrompt | undefined {
	const match = HEADER.exec(text);
	if (!match) return undefined;
	return { id: Number(match[1]), kind: match[2] as CheckinKind, slot: match[3], text };
}
