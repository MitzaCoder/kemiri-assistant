type State = 'unsupported' | 'off' | 'ask' | 'on' | 'blocked';

/** A GPS fix as messages carry it (`Location` in `server/pi/location.ts`). */
export interface Fix {
	lat: number;
	lon: number;
	accuracy?: number;
	heading?: number;
	speed?: number;
	at: number;
}

const OFF_KEY = 'kemiri-assistant-location-off';
/** A fix this recent goes with a message as is; older, a new one is asked for. */
const FRESH_MS = 60_000;
/** What a message waits for a fix; longer while the browser asks for permission. */
const WAIT_MS = 5_000;
const ASK_WAIT_MS = 15_000;

function toFix({ coords, timestamp }: GeolocationPosition): Fix {
	const known = (n: number | null) => (n === null || Number.isNaN(n) ? undefined : n);
	return {
		lat: coords.latitude,
		lon: coords.longitude,
		accuracy: known(coords.accuracy),
		heading: known(coords.heading),
		speed: known(coords.speed),
		at: Math.round(timestamp)
	};
}

/**
 * This device's position, sent with each message so skills can answer "near
 * me" (see `server/pi/location.ts`). On unless turned off in Settings; the
 * browser asks for permission with the first message. While the page is
 * visible and permission is granted, the position is watched, so a message
 * rarely waits for a fix.
 */
class DeviceLocation {
	state = $state<State>('unsupported');
	private permission: PermissionState | undefined;
	private last: GeolocationPosition | undefined;
	private watchId: number | undefined;

	constructor() {
		if (typeof window === 'undefined' || !('geolocation' in navigator)) return;
		this.sync();
		navigator.permissions
			?.query({ name: 'geolocation' })
			.then((status) => {
				this.permission = status.state;
				this.sync();
				status.onchange = () => {
					this.permission = status.state;
					this.sync();
				};
			})
			.catch(() => {});
		document.addEventListener('visibilitychange', () => this.sync());
	}

	private get wanted() {
		return localStorage.getItem(OFF_KEY) !== '1';
	}

	private set wanted(value: boolean) {
		if (value) localStorage.removeItem(OFF_KEY);
		else localStorage.setItem(OFF_KEY, '1');
	}

	private sync() {
		this.state = !this.wanted
			? 'off'
			: this.permission === 'denied'
				? 'blocked'
				: this.permission === 'granted'
					? 'on'
					: 'ask';
		const watch = this.state === 'on' && document.visibilityState === 'visible';
		if (watch && this.watchId === undefined) {
			this.watchId = navigator.geolocation.watchPosition(
				(position) => (this.last = position),
				() => {},
				{ enableHighAccuracy: true, maximumAge: 15_000 }
			);
		} else if (!watch && this.watchId !== undefined) {
			navigator.geolocation.clearWatch(this.watchId);
			this.watchId = undefined;
		}
	}

	private locate(wait: number) {
		return new Promise<GeolocationPosition>((resolve, reject) => {
			// The API's own timeout starts only once permission is given.
			const timer = setTimeout(() => reject(new Error('timeout')), wait);
			navigator.geolocation.getCurrentPosition(
				(position) => {
					clearTimeout(timer);
					resolve(position);
				},
				(err) => {
					clearTimeout(timer);
					reject(err);
				},
				{ enableHighAccuracy: true, maximumAge: FRESH_MS, timeout: WAIT_MS }
			);
		});
	}

	/** A fix for the message about to be sent; undefined when there is none to give. */
	async current(): Promise<Fix | undefined> {
		if (this.state === 'unsupported' || this.state === 'off' || this.state === 'blocked') return;
		if (this.last && Date.now() - this.last.timestamp < FRESH_MS) return toFix(this.last);
		try {
			this.last = await this.locate(this.state === 'on' ? WAIT_MS : ASK_WAIT_MS);
			// Browsers without the Permissions API tell only by answering.
			this.permission ??= 'granted';
			this.sync();
			return toFix(this.last);
		} catch (err) {
			if ((err as GeolocationPositionError).code === 1) {
				// Dismissing the prompt is refused too, but the browser asks again next time.
				const status = await navigator.permissions?.query({ name: 'geolocation' }).catch(() => {});
				this.permission = status?.state ?? 'denied';
				this.sync();
			}
			return undefined;
		}
	}

	/** Turns it on and asks the browser now, rather than with the next message. */
	async enable() {
		this.wanted = true;
		this.sync();
		await this.current();
	}

	disable() {
		this.wanted = false;
		this.last = undefined;
		this.sync();
	}
}

export const deviceLocation = new DeviceLocation();
