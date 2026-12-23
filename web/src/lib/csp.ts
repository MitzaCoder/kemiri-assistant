/**
 * The Content-Security-Policy of every page (set in `hooks.server.ts`): it
 * loads resources from the app only.
 *
 * Replies are markdown the model writes, and a model that read untrusted
 * content may have been steered into writing it (`server/pi/untrusted.ts`).
 * An image, style, font or frame that pointed elsewhere would send whatever
 * is in its URL there as soon as the reply shows, without anyone clicking.
 * DOMPurify keeps scripts out of markdown but lets such tags and `style`
 * attributes through; this blocks what they would load, whatever the markup.
 * Links still lead elsewhere, on a click.
 *
 * Inline scripts stay allowed for SvelteKit's start-up script; markdown has
 * none after DOMPurify.
 */
export const CONTENT_SECURITY_POLICY = [
	"default-src 'self'",
	"script-src 'self' 'unsafe-inline'",
	"style-src 'self' 'unsafe-inline'",
	"img-src 'self' data: blob:",
	"media-src 'self' data: blob:",
	"font-src 'self' data:",
	"connect-src 'self' data: blob:",
	"worker-src 'self' blob:",
	"frame-src 'self' blob:",
	"object-src 'none'",
	"base-uri 'self'",
	"form-action 'self'",
	// Pages may not be framed, not even by the app: nothing frames itself, and
	// framing the guard's Allow question would let it be answered by a click
	// the user never saw (clickjacking).
	"frame-ancestors 'none'"
].join('; ');
