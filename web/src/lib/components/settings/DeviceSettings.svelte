<script lang="ts">
	import { goto } from '$app/navigation';
	import { Download } from '@lucide/svelte';
	import { authClient } from '#lib/auth-client';
	import { deviceName } from '#lib/auth/device-name';
	import { clockTime } from '#lib/chat/time';
	import { deviceLocation as location } from '#lib/location.svelte';
	import { offline } from '#lib/offline/store.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime';
	import { installPrompt } from '#lib/pwa.svelte';
	import { pushNotifications as push } from '#lib/push.svelte';
	import { getDevices, revokeDevice as revokeSession } from '#lib/devices.remote';
	import { createPairing } from '#lib/pairing.remote';
	import { errorText } from '#lib/errors';
	import { copyText } from '#lib/clipboard';
	import QrCode from '#lib/components/QrCode.svelte';

	const devices = getDevices();
	const signedInDevices = $derived(devices.current ?? []);
	let deviceError = $state<string>();
	let busyDevice = $state<string>();

	let pairing = $state<{ browser: string[]; app: string; expiresAt: number }>();
	let pairingBusy = $state(false);
	let pairingError = $state<string>();
	let copiedLink = $state<string>();

	async function addDevice() {
		pairingBusy = true;
		pairingError = undefined;
		try {
			pairing = await createPairing();
		} catch (err) {
			pairingError = m.auth_add_device_failed({ error: errorText(err) });
		} finally {
			pairingBusy = false;
		}
	}

	async function copyLink(link: string) {
		if (await copyText(link)) {
			copiedLink = link;
			setTimeout(() => (copiedLink = undefined), 2000);
		}
	}

	async function revoke(id: string) {
		busyDevice = id;
		deviceError = undefined;
		try {
			await revokeSession({ id });
		} catch (err) {
			deviceError = m.auth_device_revoke_failed({ error: errorText(err) });
		} finally {
			busyDevice = undefined;
		}
	}

	async function signOut() {
		busyDevice = 'sign-out';
		deviceError = undefined;
		try {
			const { error } = await authClient.signOut();
			if (error) throw new Error(error.message ?? error.statusText);
			await goto('/pair', { invalidateAll: true });
		} catch (err) {
			deviceError = errorText(err);
		} finally {
			busyDevice = undefined;
		}
	}

	const locationStatus = $derived(
		{
			on: m.settings_location_on(),
			off: m.settings_location_off({ assistant: offline.assistantName }),
			ask: m.settings_location_ask(),
			blocked: m.settings_location_blocked(),
			unsupported: m.settings_location_unsupported()
		}[location.state]
	);
	const locationOn = $derived(location.state === 'on' || location.state === 'ask');

	const pushStatus = $derived(
		{
			on: m.settings_notifications_on(),
			off: m.settings_notifications_off(),
			blocked: m.settings_notifications_blocked(),
			unsupported: m.settings_notifications_unsupported()
		}[push.state]
	);

	const sizeFormat = new Intl.NumberFormat(getLocale(), {
		notation: 'compact',
		style: 'unit',
		unit: 'byte'
	});
	let copySize = $state<number>();
	$effect(() => {
		// Measure again when a sync finishes or what is kept changes.
		void offline.syncedAt;
		void offline.kept;
		void navigator.storage?.estimate?.().then((estimate) => (copySize = estimate.usage));
	});
	const offlineState = $derived(
		offline.syncing
			? m.settings_offline_syncing()
			: offline.syncedAt === undefined
				? m.settings_offline_never()
				: m.settings_offline_state({
						size: sizeFormat.format(copySize ?? 0),
						time: clockTime(offline.syncedAt)
					})
	);
</script>

<section class="flex flex-col gap-1">
	<h2 class="settings-heading">{m.auth_add_device()}</h2>
	<p class="px-1 pb-1 text-sm text-(--fg-muted)">{m.auth_add_device_hint()}</p>
	<div class="settings-card">
		<div class="settings-row">
			<div class="min-w-0 flex-1">
				<p class="font-medium">{m.auth_add_device_phone()}</p>
				<p class="text-xs text-(--fg-subtle)">{m.auth_add_device_phone_hint()}</p>
			</div>
			<button
				type="button"
				class="chip shrink-0 text-(--color-accent-2)"
				disabled={pairingBusy}
				onclick={addDevice}
			>
				{pairingBusy ? m.auth_add_device_making() : m.auth_add_device()}
			</button>
		</div>
		{#if pairing}
			<div class="settings-row flex-col items-stretch gap-3">
				<QrCode value={pairing.app} label={m.auth_pair_scan()} class="mx-auto w-52" />
				<p class="text-xs text-(--fg-subtle)">{m.auth_pair_scan()}</p>
				<div class="flex flex-col gap-1">
					<p class="text-xs text-(--fg-subtle)">{m.auth_pair_browser()}</p>
					{#each pairing.browser as link (link)}
						<div class="flex items-center gap-2">
							<code
								class="min-w-0 flex-1 truncate rounded-lg bg-(--surface-2) px-2 py-1 font-mono text-xs"
								>{link}</code
							>
							<button type="button" class="chip shrink-0" onclick={() => copyLink(link)}>
								{copiedLink === link ? m.copied() : m.copy()}
							</button>
						</div>
					{/each}
				</div>
				<p class="text-xs text-(--fg-subtle)">
					{m.auth_pair_expires({ time: clockTime(pairing.expiresAt) })}
				</p>
			</div>
		{/if}
	</div>
	{#if pairingError}
		<p class="px-1 pt-1 text-sm text-(--danger)" role="alert">{pairingError}</p>
	{/if}
</section>

<section class="flex flex-col gap-1 pt-3">
	<h2 class="settings-heading">{m.auth_devices()}</h2>
	<p class="px-1 pb-1 text-sm text-(--fg-muted)">{m.auth_devices_hint()}</p>
	<div class="settings-card">
		{#if signedInDevices.length === 0}
			<p class="settings-row text-(--fg-subtle)">{m.auth_devices_none()}</p>
		{/if}
		{#each signedInDevices as device (device.id)}
			<div class="settings-row">
				<div class="min-w-0 flex-1">
					<p class="font-medium">{deviceName(device.userAgent) ?? m.auth_device_unknown()}</p>
					<p class="text-xs text-(--fg-subtle)">
						{device.current
							? m.auth_device_current()
							: m.auth_device_last_used({ time: clockTime(device.updatedAt.getTime()) })}
					</p>
				</div>
				{#if !device.current}
					<button
						type="button"
						class="chip shrink-0 text-(--danger)"
						disabled={busyDevice !== undefined}
						onclick={() => revoke(device.id)}
					>
						{m.auth_device_revoke()}
					</button>
				{/if}
			</div>
		{/each}
		<div class="settings-row">
			<div class="min-w-0 flex-1">
				<p class="font-medium">{m.auth_sign_out()}</p>
				<p class="text-xs text-(--fg-subtle)">{m.auth_owner_only()}</p>
			</div>
			<button
				type="button"
				class="chip shrink-0 text-(--danger)"
				disabled={busyDevice !== undefined}
				onclick={signOut}
			>
				{m.auth_sign_out()}
			</button>
		</div>
	</div>
	{#if deviceError}
		<p class="px-1 pt-1 text-sm text-(--danger)" role="alert">{deviceError}</p>
	{/if}
</section>

<section class="flex flex-col gap-1 pt-3">
	<h2 class="settings-heading">{m.settings_notifications()}</h2>
	<p class="px-1 pb-1 text-sm text-(--fg-muted)">
		{m.settings_notifications_hint({ assistant: offline.assistantName })}
	</p>
	<div class="settings-card">
		<div class="settings-row">
			<div class="min-w-0 flex-1">
				<p class="font-medium">{m.settings_notifications_use()}</p>
				<p class="text-xs text-(--fg-subtle)">{pushStatus}</p>
			</div>
			<button
				type="button"
				role="switch"
				class="switch"
				aria-checked={push.state === 'on'}
				aria-label={m.settings_notifications_use()}
				disabled={push.busy || push.state === 'unsupported' || push.state === 'blocked'}
				onclick={() => (push.state === 'on' ? push.disable() : push.enable())}
			></button>
		</div>
	</div>
	{#if push.error}
		<p class="px-1 pt-1 text-sm text-(--danger)" role="alert">{push.error}</p>
	{/if}
</section>

<section class="flex flex-col gap-1 pt-3">
	<h2 class="settings-heading">{m.settings_location()}</h2>
	<p class="px-1 pb-1 text-sm text-(--fg-muted)">
		{m.settings_location_hint({ assistant: offline.assistantName })}
	</p>

	<div class="settings-card">
		<div class="settings-row">
			<div class="min-w-0 flex-1">
				<p class="font-medium">{m.settings_location_use()}</p>
				<p class="text-xs text-(--fg-subtle)">{locationStatus}</p>
			</div>
			{#if location.state === 'ask'}
				<button
					type="button"
					class="chip shrink-0 text-(--color-accent-2)"
					onclick={() => location.enable()}
				>
					{m.settings_location_allow()}
				</button>
			{/if}
			<button
				type="button"
				role="switch"
				class="switch"
				aria-checked={locationOn}
				aria-label={m.settings_location_use()}
				disabled={location.state === 'unsupported' || location.state === 'blocked'}
				onclick={() => (locationOn ? location.disable() : location.enable())}
			></button>
		</div>
	</div>
	<p class="px-1 pt-1 text-xs text-(--fg-subtle)">{m.settings_location_kept()}</p>
</section>

<section class="flex flex-col gap-1 pt-3">
	<h2 class="settings-heading">{m.settings_offline()}</h2>
	<p class="px-1 pb-1 text-sm text-(--fg-muted)">{m.settings_offline_hint()}</p>
	<div class="settings-card">
		<div class="settings-row">
			<div class="min-w-0 flex-1">
				<p class="font-medium">{m.settings_offline()}</p>
				<p class="text-xs text-(--fg-subtle)">{offlineState}</p>
			</div>
			<button
				type="button"
				class="chip shrink-0 text-(--color-accent-2)"
				disabled={offline.syncing}
				onclick={() => offline.request()}
			>
				{m.settings_offline_sync()}
			</button>
		</div>
	</div>
	{#if offline.error && !offline.syncing}
		<p class="px-1 pt-1 text-sm text-(--danger)" role="alert">
			{m.settings_offline_failed({ error: offline.error })}
		</p>
	{/if}
</section>

{#if installPrompt.available}
	<section class="flex flex-col gap-1 pt-3">
		<h2 class="settings-heading">{m.settings_install()}</h2>
		<div class="settings-card">
			<div class="settings-row">
				<div class="min-w-0 flex-1">
					<p class="font-medium">{m.install_app_hint()}</p>
					<p class="text-xs text-(--fg-subtle)">{m.settings_install_hint()}</p>
				</div>
				<button
					type="button"
					class="chip shrink-0 text-(--color-accent-2)"
					onclick={() => installPrompt.install()}
				>
					<Download class="size-3.5" />
					{m.install_app()}
				</button>
			</div>
		</div>
	</section>
{/if}
