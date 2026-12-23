import { goto } from '$app/navigation';
import { getLocale } from '#lib/paraglide/runtime';
import { m } from '#lib/paraglide/messages.js';
import { offline } from '#lib/offline/store.svelte';
import { deletePushSubscription, getPushKey, savePushSubscription } from '#lib/push.remote';

type State = 'unsupported' | 'blocked' | 'off' | 'on';

const WANTED_KEY = 'kemiri-assistant-notifications';

function decodeKey(base64url: string) {
	const base64 = base64url.replace(/-/g, '+').replace(/_/g, '/');
	return Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
}

function sameKey(a: ArrayBuffer | null, b: Uint8Array) {
	if (!a || a.byteLength !== b.length) return false;
	const bytes = new Uint8Array(a);
	return bytes.every((byte, i) => byte === b[i]);
}

async function save(subscription: PushSubscription, confirm: boolean) {
	const { endpoint, keys } = subscription.toJSON();
	if (!endpoint || !keys?.p256dh || !keys.auth) throw new Error('Incomplete push subscription');
	await savePushSubscription({
		subscription: { endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth } },
		locale: getLocale(),
		confirm
	});
}

/**
 * Push notifications for this browser, turned on from the sidebar. The server
 * sends one when a run ends or an extension asks a question while nobody is
 * looking at the chat. Needs the service worker on a secure origin; on iPhone
 * and iPad, only the app added to the Home Screen can subscribe.
 */
class PushNotifications {
	state = $state<State>('unsupported');
	busy = $state(false);
	error = $state<string>();
	private syncing = Promise.resolve();

	constructor() {
		if (typeof window === 'undefined') return;
		if (!('serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window))
			return;
		navigator.serviceWorker.addEventListener('message', (event) => {
			// A notification was clicked while the app was open (see the service worker).
			if (event.data?.type === 'open' && typeof event.data.url === 'string')
				void goto(event.data.url);
		});
		// Never resolves without a service worker (e.g. `vite dev` started before it existed).
		void navigator.serviceWorker.ready.then(async (registration) => {
			await this.sync(registration);
			// Android asks again for installed apps, and the page's request may settle first.
			const status = await navigator.permissions?.query({ name: 'notifications' });
			if (status) status.onchange = () => void this.sync(registration);
		});
	}

	/** Whether the user turned notifications on here, kept across reloads. */
	private get wanted() {
		return localStorage.getItem(WANTED_KEY) === '1';
	}

	private set wanted(value: boolean) {
		if (value) localStorage.setItem(WANTED_KEY, '1');
		else localStorage.removeItem(WANTED_KEY);
	}

	/**
	 * Brings the subscription in line with the permission: subscribes once it
	 * is granted after the user asked for notifications, re-sends it in case
	 * the server lost it, and renews it if the server key changed.
	 */
	private sync(registration: ServiceWorkerRegistration) {
		// One at a time: the click and the permission watcher can both ask.
		this.syncing = this.syncing.then(() => this.syncNow(registration));
		return this.syncing;
	}

	private async syncNow(registration: ServiceWorkerRegistration) {
		try {
			if (Notification.permission === 'denied') {
				this.state = 'blocked';
				return;
			}
			const granted = Notification.permission === 'granted';
			const key = decodeKey(await getPushKey());
			let subscription = await registration.pushManager.getSubscription();
			if (subscription && !sameKey(subscription.options.applicationServerKey, key)) {
				await subscription.unsubscribe();
				subscription = null;
			}
			if (subscription) {
				await save(subscription, false);
				this.state = 'on';
			} else if (granted && this.wanted) {
				subscription = await registration.pushManager.subscribe({
					userVisibleOnly: true,
					applicationServerKey: key
				});
				await save(subscription, true);
				this.state = 'on';
			} else {
				this.state = 'off';
			}
		} catch (err) {
			// Offline: nothing is wrong with notifications; they sync again with the next load.
			if (!(await offline.check())) return;
			this.fail(err);
		}
	}

	private fail(err: unknown) {
		console.error('Push notifications failed', err);
		// Brave has no push service until the user turns on Google's (FCM) in its settings.
		if (err instanceof DOMException && err.name === 'AbortError' && 'brave' in navigator) {
			this.error = m.notifications_brave_push();
			return;
		}
		this.error = m.notifications_failed({
			error: err instanceof Error ? err.message : String(err)
		});
	}

	async enable() {
		this.busy = true;
		this.error = undefined;
		this.wanted = true;
		try {
			// First, while the click still counts as a user gesture (Safari requires it).
			const permission = await Notification.requestPermission();
			if (permission === 'denied') {
				this.state = 'blocked';
				return;
			}
			// Without a grant yet, the permission watcher finishes once it comes.
			if (permission === 'granted') await this.sync(await navigator.serviceWorker.ready);
		} catch (err) {
			this.fail(err);
		} finally {
			this.busy = false;
		}
	}

	async disable() {
		this.busy = true;
		this.error = undefined;
		this.wanted = false;
		try {
			const registration = await navigator.serviceWorker.ready;
			const subscription = await registration.pushManager.getSubscription();
			if (subscription) {
				await subscription.unsubscribe();
				await deletePushSubscription(subscription.endpoint);
			}
			this.state = 'off';
		} catch (err) {
			this.fail(err);
		} finally {
			this.busy = false;
		}
	}
}

export const pushNotifications = new PushNotifications();
