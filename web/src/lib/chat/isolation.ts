import { m } from '#lib/paraglide/messages.js';
export function isolationWarning(reason?: string) {
	switch (reason) {
		case 'missing':
			return m.tool_isolation_missing();
		case 'old':
			return m.tool_isolation_old();
		case 'blocked':
			return m.tool_isolation_blocked();
		case 'unsupported':
			return m.tool_isolation_unsupported();
		default:
			return m.tool_isolation_unavailable();
	}
}
