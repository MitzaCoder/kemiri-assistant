import path from 'node:path';

// Only the server declares accounts. Neither the box nor SKILL.md supplies code,
// destinations or flags to an authenticated process.
export const accounts = {
	'internet-search': { script: 'search', label: 'Brave Search', email: false },
	interregional: { script: 'irc', label: 'Interregional', email: true }
};
export type Account = keyof typeof accounts;
export const accountIds = Object.keys(accounts) as Account[];

// A deliberately small subset of bash. Recognize the *whole* command, never
// fragments extracted from a shell program. No expansion, redirects or pipes.
export function accountCommand(command: string, cwd: string, skills: string) {
	const payPrefix = 'IRC_ALLOW_PAYMENT=1 ';
	const pay = command.startsWith(payPrefix);
	const source = pay ? command.slice(payPrefix.length) : command;
	if (/[\p{Cc}\p{Cf}]/u.test(source)) return;
	const words = source.trim().match(/"[^"$`\\]*"|'[^']*'|[\p{L}\p{M}\p{N}_.,:+@%/=-]+/gu);
	if (!words || words.join(' ') !== source.trim()) return;
	const [file, ...args] = words.map((w) => (/^['"]/.test(w) ? w.slice(1, -1) : w));
	const id = accountIds.find((id) => {
		const script = path.join(skills, id, 'scripts', accounts[id].script);
		return file === script || file === path.relative(cwd, script);
	});
	if (!id || !args.length || args.some((a) => /^--(open|rules|raw)(=|$)/.test(a))) return;
	const cart = id === 'interregional' && args[0] === 'cart';
	if (
		id === 'interregional' &&
		!['search', 'stations', 'seats', 'discounts', 'orders', 'login', 'whoami', 'cart'].includes(
			args[0]
		)
	)
		return;
	if (
		cart &&
		!['show', 'status', 'new', 'passengers', 'seats', 'order', 'pay', 'clear', 'release'].includes(
			args[1]
		)
	)
		return;
	if (pay !== (cart && args[1] === 'pay')) return;
	return { id, args, pay, changesOrder: cart && ['order', 'release', 'pay'].includes(args[1]) };
}
