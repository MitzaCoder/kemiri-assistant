export function modelUnavailable(error: string): boolean {
	return /connection (?:error|refused|failed)|ECONNREFUSED|fetch failed|failed to fetch|unable to connect|ENOTFOUND|EHOSTUNREACH/i.test(
		error
	);
}
