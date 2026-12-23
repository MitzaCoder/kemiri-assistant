import { encode } from 'uqr';

/**
 * A QR code drawn for a terminal: two rows per line with half blocks, so it is
 * square in a monospace font and scans from a phone held to the screen. Dark
 * modules are the drawn blocks; a quiet zone is included.
 */
export function terminalQr(text: string): string {
	const { data, size } = encode(text, { ecc: 'M', border: 2 });
	const lines: string[] = [];
	for (let y = 0; y < size; y += 2) {
		let line = '';
		for (let x = 0; x < size; x++) {
			const top = data[y]?.[x] ?? false;
			const bottom = data[y + 1]?.[x] ?? false;
			line += top ? (bottom ? '█' : '▀') : bottom ? '▄' : ' ';
		}
		lines.push(line);
	}
	return lines.join('\n');
}
