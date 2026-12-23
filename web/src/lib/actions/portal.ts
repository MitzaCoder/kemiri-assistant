/**
 * Move an element to `document.body`, e.g. overlays rendered inside
 * containers whose `backdrop-filter` or `transform` would otherwise become
 * the containing block of `position: fixed` children.
 */
export function portal(node: HTMLElement) {
	document.body.appendChild(node);
	return {
		destroy() {
			node.remove();
		}
	};
}
