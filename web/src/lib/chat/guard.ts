import type { GuardCheck, GuardNote, GuardReasonCode } from '#lib/pi/types';
import { m } from '#lib/paraglide/messages.js';
import type { Locale } from '#lib/paraglide/runtime';

// In the app's language, or in `locale` (the server writing a push).

/** The dialog's title for a call the guard asks about. */
export function guardTitle(check: GuardCheck, locale?: Locale): string {
	const options = { locale };
	switch (check.tool) {
		case 'bash':
			return m.guard_title_bash({}, options);
		case 'write':
			return m.guard_title_write({}, options);
		case 'edit':
			return m.guard_title_edit({}, options);
		default:
			return m.guard_title_tool({ tool: check.tool }, options);
	}
}

const REASONS: Record<GuardReasonCode, (inputs: object, options: { locale?: Locale }) => string> = {
	'sends-data': m.guard_reason_sends_data,
	deletes: m.guard_reason_deletes,
	system: m.guard_reason_system,
	'assistant-files': m.guard_reason_assistant_files,
	'runs-written-file': m.guard_reason_runs_written_file,
	'train-order': m.guard_reason_train_order,
	'serves-network': m.guard_reason_serves_network,
	checker: m.guard_reason_checker,
	unchecked: m.guard_reason_unchecked
};

/** A reason the guard asks, in words: the checker's own when it gave them. */
export function reasonText(reason: GuardCheck['reasons'][number], locale?: Locale): string {
	if (reason.code === 'checker' && reason.text) return reason.text;
	return (REASONS[reason.code] ?? REASONS.checker)({}, { locale });
}

/** The command checker's note on a tool result, if it has one. */
export function guardNoteOf(details: unknown): GuardNote | undefined {
	const note = (details as { guard?: Partial<GuardNote> } | null | undefined)?.guard;
	return typeof note?.explanation === 'string' && note.explanation
		? { explanation: note.explanation, asked: note.asked === true }
		: undefined;
}
