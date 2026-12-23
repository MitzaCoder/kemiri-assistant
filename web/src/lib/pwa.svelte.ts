/** Chromium's install prompt event; not in the DOM typings. */
interface BeforeInstallPromptEvent extends Event {
	prompt(): Promise<void>;
	userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

/**
 * Offers "Install app" where the browser supports it (Chrome, Edge, Samsung
 * Internet). Safari has no install API: there it is Share → Add to Home Screen.
 */
class InstallPrompt {
	#event = $state<BeforeInstallPromptEvent>();

	/** The browser would install the app right now. */
	get available() {
		return !!this.#event;
	}

	constructor() {
		if (typeof window === 'undefined') return;
		window.addEventListener('beforeinstallprompt', (e) => {
			e.preventDefault();
			this.#event = e as BeforeInstallPromptEvent;
		});
		window.addEventListener('appinstalled', () => (this.#event = undefined));
	}

	async install() {
		const event = this.#event;
		if (!event) return;
		// A prompt can be shown only once; the browser fires a fresh event if still installable.
		this.#event = undefined;
		await event.prompt();
	}
}

export const installPrompt = new InstallPrompt();
