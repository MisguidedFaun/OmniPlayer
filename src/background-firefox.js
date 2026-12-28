'use strict';

const beforeSendHeadersOptions = [ 'requestHeaders', 'blocking' ];

for (const option of Object.keys(chrome.webRequest.OnBeforeSendHeadersOptions)) {
	if (chrome.webRequest.OnBeforeSendHeadersOptions[option] === 'extraHeaders') {
		beforeSendHeadersOptions.push('extraHeaders');
		break;
	}
}

chrome.webRequest.onBeforeSendHeaders.addListener(request => {
	// Only our own pages, including the players inside split view.
	const initiator = request.initiator || request.originUrl || request.documentUrl;
	if (!initiator || !initiator.startsWith(chrome.runtime.getURL('').slice(0, -1))) {
		return;
	}
	const remove = [ 'origin', 'referer' ];
	const requestHeaders = request.requestHeaders.filter(({name}) => !remove.includes(name.toLowerCase()));
	// Kick's streams come from live-video.net, which Twitch uses too; Kick's have this name.
	const site = /^https:\/\/(?:(?:web\.)?kick\.com\/|fa723fc1b171\.)/.test(request.url) ? 'https://kick.com' : /^https:\/\/www\.youtube\.com\//.test(request.url) ? 'https://www.youtube.com' : /^https:\/\/[^/]+\.(?:tiktok|tiktokcdn(?:-\w+)?)\.com\//.test(request.url) ? 'https://www.tiktok.com' : 'https://www.twitch.tv';
	requestHeaders.push({
		name: 'Origin',
		value: site
	}, {
		name: 'Referer',
		value: `${site}/`
	});
	return {
		requestHeaders
	};
}, {
	urls: chrome.runtime.getManifest().permissions.filter(permission => permission.includes(':')),
	types: [ 'xmlhttprequest' ]
}, beforeSendHeadersOptions);

// YouTube's embedded player refuses to work on a page that does not say who it is.
chrome.webRequest.onBeforeSendHeaders.addListener(request => {
	const initiator = request.originUrl || request.documentUrl;
	if (!initiator || !initiator.startsWith(chrome.runtime.getURL(''))) {
		return;
	}
	return {
		requestHeaders: request.requestHeaders.filter(({name}) => name.toLowerCase() !== 'referer').concat({
			name: 'Referer',
			value: 'https://omniplayer.invalid/'
		})
	};
}, {
	urls: [ 'https://www.youtube.com/embed/*' ],
	types: [ 'sub_frame' ]
}, beforeSendHeadersOptions);

const headersReceivedOptions = [ 'responseHeaders', 'blocking' ];

for (const option of Object.keys(chrome.webRequest.OnHeadersReceivedOptions)) {
	if (chrome.webRequest.OnHeadersReceivedOptions[option] === 'extraHeaders') {
		headersReceivedOptions.push('extraHeaders');
		break;
	}
}

const ourOrigin = chrome.runtime.getURL('');

//! Removes what prevents the document from loading into <iframe>: X-Frame-Options and the frame-ancestors directive.
chrome.webRequest.onHeadersReceived.addListener(response => {
	if (response.frameId <= 0) {
		return;
	}
	// Only for frames inside our own pages (player, or a player pane of split view). Otherwise any
	// website could embed these logged-in Twitch pages (clickjacking, and reading the followed list).
	if (Array.isArray(response.frameAncestors) && response.frameAncestors.length) {
		if (!response.frameAncestors.every(({url}) => typeof url == 'string' && url.startsWith(ourOrigin))) {
			return;
		}
	} else {
		const parent = response.documentUrl || response.initiator || response.originUrl;
		if (response.parentFrameId !== 0 || !parent || !parent.startsWith(ourOrigin)) {
			return;
		}
	}
	return {
		responseHeaders: response.responseHeaders.flatMap(header => {
			const headerName = header.name.toLowerCase();
			if (headerName === 'x-frame-options') {
				return [];
			}
			if (headerName !== 'content-security-policy' || typeof header.value != 'string') {
				return [ header ];
			}
			// The rest of the page's policy stays in force. A comma separates policies, a semicolon directives.
			const value = header.value.split(',').map(policy => policy.split(';').filter(directive => directive.trim() && !/^\s*frame-ancestors(\s|$)/i.test(directive)).join(';')).filter(Boolean).join(',');
			return value ? [ {
				name: header.name,
				value
			} ] : [];
		})
	};
}, {
	urls: [ 'https://www.twitch.tv/directory/following/live?tw5followed*', 'https://www.twitch.tv/popout/*/chat', 'https://www.twitch.tv/embed/*/chat', 'https://www.twitch.tv/*/chat?*', 'https://www.twitch.tv/popout/', 'https://www.youtube.com/live_chat?*', 'https://www.tiktok.com/*omniplayer=*' ],
	types: [ 'sub_frame' ]
}, headersReceivedOptions);

// Fork: own right-click items for links in the player's panels. Firefox shows its video context menu
// (Take Snapshot...) for anything above a <video>, without the usual link items like "Search for".
// The player page decides when to show these items and handles the clicks (see m_LinkMenu).
browser.menus.removeAll().then(() => {
	for (const id of [ 'tw5-link-search', 'tw5-link-open', 'tw5-link-copy' ]) {
		browser.menus.create({
			id,
			title: id,
			contexts: [ 'all' ],
			documentUrlPatterns: [ chrome.runtime.getURL('player.html') + '*' ],
			visible: false
		});
	}
});

// Firefox removes a temporary add-on when it closes, and everything the add-on stored with it. Cookies
// stay, so a copy of the settings and of the channels with live alerts is kept in cookies of a host that
// does not exist and so receives them from nobody. They are put back when the storage has lost them.
const BACKUP_URL = 'https://omniplayer.invalid/';
const BACKUP_DOMAIN = 'omniplayer.invalid';
const BACKUP_COOKIE = 'backup';
const BACKUP_COOKIE_SIZE = 3000;
let backupLast = null;

async function backupCookies() {
	const cookies = await browser.cookies.getAll({
		domain: BACKUP_DOMAIN,
		firstPartyDomain: null
	});
	return cookies.filter(({name}) => name.startsWith(BACKUP_COOKIE)).sort((a, b) => a.name < b.name ? -1 : 1);
}
async function backupRead() {
	try {
		return JSON.parse(decodeURIComponent((await backupCookies()).map(({value}) => value).join('')));
	} catch (_) {
		return null;
	}
}
async function backupWrite() {
	const all = await browser.storage.local.get(null);
	const settings = {};
	for (const [name, value] of Object.entries(all)) {
		// The settings are simple values, the caches of emotes are not.
		if (typeof value != 'object') {
			settings[name] = value;
		}
	}
	const alerts = Object.entries(all[ALERTS_KEY] || {}).map(([login, {sName}]) => [ login, sName ]);
	const text = encodeURIComponent(JSON.stringify({
		settings,
		alerts
	}));
	if (text === backupLast) {
		return;
	}
	const count = Math.ceil(text.length / BACKUP_COOKIE_SIZE);
	for (let i = 0; i < count; ++i) {
		await browser.cookies.set({
			url: BACKUP_URL,
			name: BACKUP_COOKIE + String(i).padStart(3, '0'),
			value: text.slice(i * BACKUP_COOKIE_SIZE, (i + 1) * BACKUP_COOKIE_SIZE),
			secure: true,
			httpOnly: true,
			sameSite: 'strict',
			firstPartyDomain: '',
			expirationDate: Math.floor(Date.now() / 1e3) + 365 * 86400
		});
	}
	for (const {name} of (await backupCookies()).slice(count)) {
		await browser.cookies.remove({
			url: BACKUP_URL,
			name,
			firstPartyDomain: ''
		});
	}
	backupLast = text;
}
async function backupRestore() {
	const all = await browser.storage.local.get([ 'nVersionSettings', ALERTS_KEY ]);
	const lostSettings = all.nVersionSettings === undefined, lostAlerts = all[ALERTS_KEY] === undefined;
	const backup = lostSettings || lostAlerts ? await backupRead() : null;
	if (backup) {
		const save = lostSettings ? backup.settings : {};
		if (lostAlerts) {
			save[ALERTS_KEY] = Object.fromEntries(backup.alerts.map(([login, sName]) => [ login, {
				sName,
				sStream: null,
				nSeenAt: 0
			} ]));
		}
		await browser.storage.local.set(save);
		await alertsSchedule();
	}
}
alertsRun(backupRestore).then(() => alertsRun(backupWrite), () => {});
browser.storage.onChanged.addListener((changes, area) => {
	if (area !== 'local') {
		return;
	}
	if (changes[ALERTS_KEY] && changes[ALERTS_KEY].newValue === undefined) {
		alertsRun(backupRestore).catch(() => {});
	}
	alertsRun(backupWrite).catch(() => {});
});

// Firefox closes the add-on's tabs when it updates the add-on. With this listener, an update waits for reload(),
// or for the next start of Firefox, so a stream that is being watched keeps playing.
chrome.runtime.onUpdateAvailable.addListener(() => {
	if (chrome.extension.getViews({ type: 'tab' }).length === 0) {
		chrome.runtime.reload();
	}
});
