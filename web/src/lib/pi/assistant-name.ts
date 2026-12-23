export const DEFAULT_ASSISTANT_NAME = 'Kemiri';

// A single word. No whitespace, control characters, markup, delimiters or punctuation.
export function validAssistantName(value: string): boolean {
	return /^\p{L}{1,24}$/u.test(value);
}
