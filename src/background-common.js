'use strict';

// Shared by the Firefox background page and the Chrome service worker.

// In Firefox only browser.* returns promises, chrome.* does not.
const api = globalThis.browser || chrome;

api.runtime.onMessage.addListener((oMessage, oSender, fnReply) => {
	if (oMessage.sRequest === 'StartPlayer' && oSender.frameId === 0) {
		const oParams = {
			url: `${api.runtime.getURL('player.html')}${oMessage.sUrl}`
		};
		if (oMessage.bReplace) {
			oParams.loadReplace = true;
		}
		api.tabs.update(oSender.tab.id, oParams);
	}
});
// Third-party emotes (BetterTTV and 7TV) for the chat panel (opt-in setting bBttvEmotes).
// Emote lists are cached in storage.local so the APIs are called at most once a day for global
// emotes and every few hours per channel; the images themselves are cached by the browser.
// Each emote is sent to the chat as [code, provider, id], provider 'b' = BetterTTV, '7' = 7TV.
const EMOTES_TTL_GLOBAL = 24 * 3600e3;
const EMOTES_TTL_CHANNEL = 6 * 3600e3;
const EMOTES_TTL_USER_ID = 30 * 24 * 3600e3;
const EMOTES_MAX_CHANNELS = 150;
const EMOTES_CHANNEL_PREFIXES = [ 'bttv:ch:', 'stv:ch:', 'emotes:id:' ];
const emotesPending = new Map();

function emotesFromBttv(aEmotes) {
	return Array.isArray(aEmotes) ? aEmotes.filter(e => e && typeof e.id == 'string' && /^[0-9a-f]{24}$/.test(e.id) && typeof e.code == 'string' && e.code).map(e => [ e.code, 'b', e.id ]) : [];
}
function emotesFrom7tv(oSet) {
	const aEmotes = oSet && oSet.emotes;
	return Array.isArray(aEmotes) ? aEmotes.filter(e => e && typeof e.id == 'string' && /^[0-9A-Za-z]{20,32}$/.test(e.id) && typeof e.name == 'string' && e.name).map(e => [ e.name, '7', e.id ]) : [];
}
async function emotesFetchJson(url) {
	const response = await fetch(url, {
		credentials: 'omit',
		cache: 'no-cache'
	});
	if (response.status === 404) {
		return null;
	}
	if (!response.ok) {
		throw new Error(`HTTP ${response.status} ${url}`);
	}
	return response.json();
}
async function emotesTwitchUserId(login) {
	const response = await fetch('https://gql.twitch.tv/gql', {
		method: 'POST',
		credentials: 'omit',
		headers: {
			'Client-ID': 'kimne78kx3ncx6brgo4mv6wki5h1ko'
		},
		body: JSON.stringify({
			query: 'query($login: String!) { user(login: $login) { id } }',
			variables: {
				login
			}
		})
	});
	if (!response.ok) {
		throw new Error(`HTTP ${response.status} gql`);
	}
	const json = await response.json();
	const id = json && json.data && json.data.user && json.data.user.id;
	return typeof id == 'string' && /^\d+$/.test(id) ? id : '';
}
// Returns the cached value if fresh; otherwise loads it, falling back to the stale copy if loading fails.
async function emotesCached(key, ttl, load) {
	const stored = (await api.storage.local.get(key))[key];
	if (stored && Date.now() - stored.t < ttl) {
		return stored.v;
	}
	if (emotesPending.has(key)) {
		return emotesPending.get(key);
	}
	const promise = (async () => {
		try {
			const value = await load();
			await api.storage.local.set({
				[key]: {
					t: Date.now(),
					v: value
				}
			});
			if (EMOTES_CHANNEL_PREFIXES.some(prefix => key.startsWith(prefix))) {
				emotesPruneChannels().catch(() => {});
			}
			return value;
		} catch (error) {
			console.warn('[OmniPlayer] emotes:', error);
			if (stored) {
				return stored.v;
			}
			throw error;
		} finally {
			emotesPending.delete(key);
		}
	})();
	emotesPending.set(key, promise);
	return promise;
}
async function emotesPruneChannels() {
	const all = await api.storage.local.get(null);
	for (const prefix of EMOTES_CHANNEL_PREFIXES) {
		const keys = Object.keys(all).filter(key => key.startsWith(prefix) && all[key] && Number.isFinite(all[key].t));
		if (keys.length > EMOTES_MAX_CHANNELS) {
			keys.sort((a, b) => all[a].t - all[b].t);
			await api.storage.local.remove(keys.slice(0, keys.length - EMOTES_MAX_CHANNELS));
		}
	}
}
async function emotesForChannel(login) {
	const getUserId = () => emotesCached('emotes:id:' + login, EMOTES_TTL_USER_ID, async () => {
		const id = await emotesTwitchUserId(login);
		if (!id) {
			throw new Error(`No Twitch user ${login}`);
		}
		return id;
	});
	const lists = await Promise.all([
		emotesCached('bttv:global', EMOTES_TTL_GLOBAL, async () => emotesFromBttv(await emotesFetchJson('https://api.betterttv.net/3/cached/emotes/global'))),
		emotesCached('stv:global', EMOTES_TTL_GLOBAL, async () => emotesFrom7tv(await emotesFetchJson('https://7tv.io/v3/emote-sets/global'))),
		emotesCached('bttv:ch:' + login, EMOTES_TTL_CHANNEL, async () => {
			const json = await emotesFetchJson(`https://api.betterttv.net/3/cached/users/twitch/${await getUserId()}`);
			return json ? emotesFromBttv(json.channelEmotes).concat(emotesFromBttv(json.sharedEmotes)) : [];
		}),
		emotesCached('stv:ch:' + login, EMOTES_TTL_CHANNEL, async () => {
			const json = await emotesFetchJson(`https://7tv.io/v3/users/twitch/${await getUserId()}`);
			return json ? emotesFrom7tv(json.emote_set) : [];
		})
	].map(promise => promise.catch(() => [])));
	// Later lists win for the same code: channel emotes over global ones.
	return [].concat(...lists);
}
api.runtime.onMessage.addListener((oMessage, oSender, fnReply) => {
	if (oMessage && oMessage.sRequest === 'ChatEmotes' && typeof oMessage.sLogin == 'string' && /^[a-z0-9_]{1,25}$/.test(oMessage.sLogin)) {
		emotesForChannel(oMessage.sLogin).then(aEmotes => fnReply({
			aEmotes
		}), () => fnReply({
			aEmotes: []
		}));
		return true;
	}
});

// Toolbar button: open the channel in the current tab in the player. A fallback for when Twitch
// changes its page and our button in its header disappears.
(api.action || api.browserAction).onClicked.addListener(oTab => {
	const oMatch = /^https:\/\/(?:www|m)\.twitch\.tv\/([a-zA-Z0-9_]{1,25})\/?(?:[?#]|$)/.exec(oTab.url || '');
	if (oMatch && ![ 'directory', 'downloads', 'jobs', 'search', 'settings', 'subscriptions', 'turbo', 'videos', 'wallet', 'drops', 'inventory' ].includes(oMatch[1].toLowerCase())) {
		api.tabs.update(oTab.id, {
			url: `${api.runtime.getURL('player.html')}?channel=${encodeURIComponent(oMatch[1].toLowerCase())}`
		});
		return;
	}
	const sCode = codeFromUrl(oTab.url || '');
	if (sCode) {
		api.tabs.update(oTab.id, {
			url: `${api.runtime.getURL('player.html')}?channel=${encodeURIComponent(sCode)}`
		});
	} else {
		api.tabs.create({
			url: 'https://www.twitch.tv/'
		});
	}
});

// Live alerts: a notification when one of the chosen channels goes live. Needs no sign-in.
// Only this script writes oLiveAlerts: { login: { sName, sStream, nSeenAt, nSetAt } }, where sStream is the id
// of the stream seen last ('' if none, null if not checked yet), nSeenAt the time it was seen live and nSetAt
// the time the viewer chose the channel (missing if that was before version 1.9).
const ALERTS_KEY = 'oLiveAlerts';
// { login: time } of the channels that were turned off.
const ALERTS_OFF_KEY = 'oLiveAlertsOff';
// In storage.sync, which the browser shares between the viewer's computers, every channel has an item of its
// own, so that changes on two computers don't overwrite each other: { sName, nSetAt } or { nOffAt }.
const ALERTS_SYNC_PREFIX = 'alert.';
const ALERTS_OFF_KEEP_TIME = 365 * 86400e3;
const ALERTS_OFF_KEEP_COUNT = 150;
const ALERTS_MAX_NAME = 100;
const ALERTS_ALARM = 'live-alerts';
const ALERTS_INTERVAL_MINUTES = 1;
const ALERTS_MAX_PER_REQUEST = 100;
// A stream that drops and comes back soon is not news.
const ALERTS_QUIET_AFTER_LIVE = 15 * 60e3;
// A site that does not answer must not hold up the others.
const ALERTS_WAIT = 15e3;
let alertsQueue = Promise.resolve();
let alertsChecking = false;

// Changes are made one after another, so that none is lost.
function alertsRun(task) {
	const result = alertsQueue.then(task);
	alertsQueue = result.catch(error => console.warn('[OmniPlayer] live alerts:', error));
	return result;
}
async function alertsGet() {
	return (await api.storage.local.get(ALERTS_KEY))[ALERTS_KEY] || {};
}
function alertsSave(alerts) {
	return api.storage.local.set({
		[ALERTS_KEY]: alerts
	});
}
// The answer of Kick in the form of Twitch's, null if there is no such channel.
async function alertsQueryKick(login) {
	const response = await fetch(`https://kick.com/api/v2/channels/${login.slice(5)}`, {
		credentials: 'omit',
		cache: 'no-store',
		headers: {
			Accept: 'application/json'
		}
	});
	if (response.status === 404) {
		return null;
	}
	if (!response.ok) {
		throw new Error(`HTTP ${response.status} kick`);
	}
	const {user, livestream} = await response.json();
	return {
		displayName: user && user.username,
		profileImageURL: user && user.profile_pic,
		broadcastSettings: {
			title: livestream && livestream.session_title
		},
		stream: livestream ? {
			id: String(livestream.id),
			game: {
				displayName: livestream.categories && livestream.categories[0] && livestream.categories[0].name
			}
		} : null
	};
}
async function alertsQueryYouTube(login) {
	const {bExists, sIdVideo} = await findVideoYouTube(login);
	if (!bExists) {
		return null;
	}
	const metadata = sIdVideo ? await getMetadataYouTube(sIdVideo) : {};
	return {
		displayName: nameFromCode(login),
		broadcastSettings: {
			title: metadata.sTitle
		},
		stream: metadata.bLive ? {
			id: sIdVideo
		} : null
	};
}
async function alertsQueryTikTok(login) {
	const room = await getRoomTikTok(login.slice(TIKTOK_PREFIX.length));
	return room && {
		displayName: room.sName,
		broadcastSettings: {
			title: room.sTitle
		},
		stream: room.bLive ? {
			id: room.sIdRoom
		} : null
	};
}
function alertsLimit(promise) {
	let timer;
	return Promise.race([ promise, new Promise((_, fail) => {
		timer = setTimeout(() => fail(new Error('no answer')), ALERTS_WAIT);
	}) ]).finally(() => clearTimeout(timer));
}
// fnFound is called for each part of the answer as soon as it is there. A channel that is missing from all
// of them could not be asked for.
async function alertsQuery(all, fnFound = () => {}) {
	const users = new Map();
	const run = async query => {
		try {
			const found = await alertsLimit(query());
			for (const [login, user] of found) {
				users.set(login, user);
			}
			await fnFound(found);
		} catch (error) {
			// Alone (the bell was clicked) it is an error, in a check the other channels go on.
			if (all.length === 1) {
				throw error;
			}
			console.warn('[OmniPlayer] live alerts:', error);
		}
	};
	const logins = all.filter(login => !login.includes(':'));
	const parts = all.filter(login => login.includes(':')).map(login => async () => new Map([ [ login, await (login.startsWith(KICK_PREFIX) ? alertsQueryKick : login.startsWith(TIKTOK_PREFIX) ? alertsQueryTikTok : alertsQueryYouTube)(login) ] ]));
	for (let i = 0; i < logins.length; i += ALERTS_MAX_PER_REQUEST) {
		parts.push(() => alertsQueryTwitch(logins.slice(i, i + ALERTS_MAX_PER_REQUEST)));
	}
	await Promise.all(parts.map(run));
	return users;
}
async function alertsQueryTwitch(logins) {
	const users = new Map();
	const response = await fetch('https://gql.twitch.tv/gql', {
		method: 'POST',
		credentials: 'omit',
		headers: {
			'Client-ID': 'kimne78kx3ncx6brgo4mv6wki5h1ko'
		},
		body: JSON.stringify({
			query: 'query($logins: [String!]) { users(logins: $logins) { login displayName profileImageURL(width: 70) broadcastSettings { title } stream { id game { displayName } } } }',
			variables: {
				logins
			}
		})
	});
	if (!response.ok) {
		throw new Error(`HTTP ${response.status} gql`);
	}
	const json = await response.json();
	if (!json.data || !Array.isArray(json.data.users)) {
		throw new Error('unexpected answer');
	}
	for (const user of json.data.users) {
		if (user) {
			users.set(user.login, user);
		}
	}
	return users;
}
// The setting nLiveNotice, as in common.js. NOTICE_AUTO: a player that the viewer can see shows the news itself.
// If none does, the system's notification is used, so that nothing gets lost: the tab is hidden, the browser is
// minimized or no player is open.
const NOTICE_AUTO = 0, NOTICE_DESKTOP = 2, NOTICE_PLAYER = 3;
async function alertsWhere() {
	return (await api.storage.local.get('nLiveNotice')).nLiveNotice || NOTICE_AUTO;
}
const ALERTS_WAIT_FOR_PLAYER = 2e3;
async function alertsNotify(login, user) {
	const game = user.stream.game && user.stream.game.displayName;
	const title = user.broadcastSettings && user.broadcastSettings.title;
	const news = {
		sLogin: login,
		sName: user.displayName || login,
		sText: game || title || '',
		sMessage: [ game, title ].filter(text => text).join('\n'),
		sAvatar: user.profileImageURL || ''
	};
	const where = await alertsWhere();
	const shown = where !== NOTICE_DESKTOP && await Promise.race([ api.runtime.sendMessage({
		sRequest: 'LiveNotice',
		...news
	}).catch(() => false), new Promise(resolve => setTimeout(resolve, ALERTS_WAIT_FOR_PLAYER, false)) ]);
	if (where === NOTICE_AUTO ? shown !== true : where !== NOTICE_PLAYER) {
		await alertsNotifyOnDesktop(news);
	}
}
function alertsNotifyOnDesktop(news) {
	return api.notifications.create(`live:${news.sLogin}`, {
		type: 'basic',
		iconUrl: api.runtime.getURL('icons/128.png'),
		title: api.i18n.getMessage('J0776').replace('%', () => news.sName),
		message: news.sMessage
	});
}
async function alertsCheck() {
	if (!(await getAgreed()).bAgreedBefore) {
		return;
	}
	const logins = Object.keys(await alertsGet());
	if (!logins.length || alertsChecking) {
		return;
	}
	alertsChecking = true;
	// Only the changes wait in the queue, not the answers of the sites: a bell is saved at once.
	try {
		await alertsQuery(logins, users => alertsRun(() => alertsUpdate(users)));
	} finally {
		alertsChecking = false;
	}
}
async function alertsUpdate(users) {
	const alerts = await alertsGet();
	const now = Date.now();
	const news = [];
	for (const [login, user] of users) {
		const alert = alerts[login];
		if (!user || !alert) {
			continue;
		}
		alert.sName = user.displayName || login;
		if (user.stream) {
			if (alert.sStream !== null && alert.sStream !== user.stream.id && now - alert.nSeenAt > ALERTS_QUIET_AFTER_LIVE) {
				news.push([ login, user ]);
			}
			alert.sStream = user.stream.id;
			alert.nSeenAt = now;
		} else if (alert.sStream === null) {
			alert.sStream = '';
		}
	}
	// Saved first: a notification that fails must not come back every minute.
	await alertsSave(alerts);
	for (const [login, user] of news) {
		alertsNotify(login, user).catch(error => console.warn('[OmniPlayer] live alerts:', error));
	}
}
async function alertsSchedule() {
	if (!Object.keys(await alertsGet()).length) {
		await api.alarms.clear(ALERTS_ALARM);
	} else if (!await api.alarms.get(ALERTS_ALARM)) {
		await api.alarms.create(ALERTS_ALARM, {
			delayInMinutes: ALERTS_INTERVAL_MINUTES,
			periodInMinutes: ALERTS_INTERVAL_MINUTES
		});
	}
}
async function alertsSet(login, alert) {
	const alerts = await alertsGet();
	const off = await alertsGetOff();
	// Later than every choice before it, also if the clock of another computer is ahead.
	const now = Math.max(Date.now(), (alerts[login] && alerts[login].nSetAt || 0) + 1, (off[login] || 0) + 1);
	if (alert) {
		alerts[login] = {
			...alert,
			nSetAt: now
		};
		delete off[login];
	} else {
		delete alerts[login];
		off[login] = now;
	}
	await api.storage.local.set({
		[ALERTS_KEY]: alerts,
		[ALERTS_OFF_KEY]: {
			...off
		}
	});
	await alertsSchedule();
	await alertsSync();
}
// Without a prototype, because a channel can be called "constructor".
async function alertsGetOff() {
	return Object.assign(Object.create(null), (await api.storage.local.get(ALERTS_OFF_KEY))[ALERTS_OFF_KEY]);
}
// Brings this computer and storage.sync to the same list. For each channel the latest choice counts. A channel
// that is missing on one side was never turned off there, so it is added. Runs in the queue of the changes.
async function alertsSync() {
	if (!(await getAgreed()).bAgreed) {
		return;
	}
	try {
		await alertsSyncNow();
	} catch (error) {
		// Without it the list still works on this computer.
		console.warn('[OmniPlayer] live alerts, sync:', error);
	}
}
async function alertsSyncNow() {
	const shared = Object.create(null);
	const time = value => Number.isFinite(value) && value > 0 ? value : 0;
	for (const [key, value] of Object.entries(await api.storage.sync.get(null))) {
		const login = key.startsWith(ALERTS_SYNC_PREFIX) ? key.slice(ALERTS_SYNC_PREFIX.length) : '';
		if (CODE_CHANNEL.test(login) && value && typeof value == 'object') {
			shared[login] = {
				off: value.nOffAt !== undefined,
				at: time(value.nOffAt === undefined ? value.nSetAt : value.nOffAt),
				sName: typeof value.sName == 'string' && value.sName ? value.sName.slice(0, ALERTS_MAX_NAME) : nameFromCode(login)
			};
		}
	}
	const alerts = await alertsGet();
	const off = await alertsGetOff();
	const here = Object.create(null);
	for (const [login, at] of Object.entries(off)) {
		here[login] = {
			off: true,
			at: time(at)
		};
	}
	for (const [login, {sName, nSetAt}] of Object.entries(alerts)) {
		here[login] = {
			off: false,
			at: time(nSetAt),
			sName
		};
	}
	const latest = Object.create(null);
	for (const login of new Set([ ...Object.keys(here), ...Object.keys(shared) ])) {
		const a = here[login], b = shared[login];
		// At the same time, on wins.
		latest[login] = !b || a && (a.at > b.at || a.at === b.at && !a.off) ? a : b;
	}
	// Channels turned off long ago are forgotten, in the same way on every computer.
	const forgotten = Object.entries(latest).filter(([, {off}]) => off).sort(([, a], [, b]) => b.at - a.at).
		filter(([, {at}], i) => i >= ALERTS_OFF_KEEP_COUNT || Date.now() - at > ALERTS_OFF_KEEP_TIME).map(([login]) => login);
	for (const login of forgotten) {
		delete latest[login];
	}
	const differs = (a, b) => !a || a.off !== b.off || a.at !== b.at;
	const set = {};
	let changed = false;
	for (const [login, item] of Object.entries(latest)) {
		if (differs(shared[login], item)) {
			set[ALERTS_SYNC_PREFIX + login] = item.off ? {
				nOffAt: item.at
			} : {
				sName: item.sName,
				nSetAt: item.at
			};
		}
		if (differs(here[login], item)) {
			changed = true;
			if (item.off) {
				delete alerts[login];
				off[login] = item.at;
			} else {
				// What is live now is not news here.
				alerts[login] = {
					sStream: null,
					nSeenAt: 0,
					...alerts[login],
					sName: item.sName,
					nSetAt: item.at
				};
				delete off[login];
			}
		}
	}
	for (const login of forgotten) {
		if (off[login] !== undefined) {
			delete off[login];
			changed = true;
		}
	}
	if (changed) {
		await api.storage.local.set({
			[ALERTS_KEY]: alerts,
			[ALERTS_OFF_KEY]: {
				...off
			}
		});
		await alertsSchedule();
	}
	const remove = forgotten.filter(login => shared[login]).map(login => ALERTS_SYNC_PREFIX + login);
	if (remove.length) {
		await api.storage.sync.remove(remove);
	}
	if (Object.keys(set).length) {
		await api.storage.sync.set(set);
	}
}
// Answers false if there is no such channel. A channel that is known to exist is saved before it is asked for.
async function alertsTurnOn(login, known) {
	const start = {
		sName: login.slice(login.indexOf(':') + 1),
		sStream: null,
		nSeenAt: 0
	};
	if (known) {
		await alertsRun(() => alertsSet(login, start));
	}
	let user;
	try {
		user = (await alertsQuery([ login ])).get(login);
	} catch (error) {
		console.warn('[OmniPlayer] live alerts:', error);
		if (!known) {
			await alertsRun(() => alertsSet(login, start));
		}
		return true;
	}
	if (!user) {
		return known;
	}
	if (!known) {
		await alertsRun(() => alertsSet(login, start));
	}
	// If the channel is live now, only its next stream is news.
	await alertsRun(() => alertsUpdate(new Map([ [ login, user ] ])));
	return true;
}
api.runtime.onMessage.addListener((oMessage, oSender, fnReply) => {
	if (oMessage && oMessage.sRequest === 'LiveAlert' && typeof oMessage.sLogin == 'string' && CODE_CHANNEL.test(oMessage.sLogin)) {
		(oMessage.bOn === true ? alertsTurnOn(oMessage.sLogin, oMessage.bKnown === true) : alertsRun(() => alertsSet(oMessage.sLogin, null))).then(bFound => fnReply({
			bFound
		}), () => fnReply({
			bFound: true
		}));
		return true;
	}
});
// The player was hidden or closed before it could show these.
api.runtime.onMessage.addListener(oMessage => {
	if (oMessage && oMessage.sRequest === 'LiveNoticesNotShown' && Array.isArray(oMessage.aoNews)) {
		for (const news of oMessage.aoNews) {
			alertsNotifyOnDesktop(news).catch(error => console.warn('[OmniPlayer] live alerts:', error));
		}
	}
});
// Whether the channel is live now, for the message of the sleep timer. Without an answer it counts as live.
api.runtime.onMessage.addListener((oMessage, oSender, fnReply) => {
	if (oMessage && oMessage.sRequest === 'IsLive' && typeof oMessage.sLogin == 'string' && CODE_CHANNEL.test(oMessage.sLogin)) {
		alertsQuery([ oMessage.sLogin ]).then(users => {
			const user = users.get(oMessage.sLogin);
			fnReply({
				bLive: !user || Boolean(user.stream)
			});
		}, () => fnReply({
			bLive: true
		}));
		return true;
	}
});
api.alarms.onAlarm.addListener(alarm => {
	if (alarm.name === ALERTS_ALARM) {
		alertsCheck().catch(error => console.warn('[OmniPlayer] live alerts:', error));
	}
});
api.notifications.onClicked.addListener(id => {
	const login = id.startsWith('live:') ? id.slice(5) : '';
	if (CODE_CHANNEL.test(login)) {
		api.notifications.clear(id);
		api.tabs.create({
			url: `${api.runtime.getURL('player.html')}?channel=${encodeURIComponent(login)}`
		}).then(tab => api.windows.update(tab.windowId, {
			focused: true
		}));
	}
});
// Alarms do not always survive a restart of the browser.
alertsRun(alertsSchedule);
alertsRun(alertsSync);
api.storage.onChanged.addListener((oChanges, sArea) => {
	if (sArea === 'sync' ? Object.keys(oChanges).some(sKey => sKey.startsWith(ALERTS_SYNC_PREFIX)) : sArea === 'local' && oChanges.nAgreed) {
		alertsRun(alertsSync);
	}
});
api.runtime.onStartup.addListener(() => alertsCheck().catch(error => console.warn('[OmniPlayer] live alerts:', error)));

// The browser forgets a changed icon when it closes, so it is set at every start.
function updateIcon() {
	api.storage.local.get(Object.keys(COLORS_ICON)).then(oItems => {
		const [ sColor, sColorLetters ] = getColorsIcon(oItems);
		const asSizes = [ '16', '32', '48' ];
		const bDefault = sColor === COLORS_ICON.sColorIcon && sColorLetters === COLORS_ICON.sColorIconLetters;
		return (api.action || api.browserAction).setIcon(bDefault ? {
			path: Object.fromEntries(asSizes.map(sSize => [ sSize, `/icons/${sSize}.png` ]))
		} : {
			imageData: Object.fromEntries(asSizes.map(sSize => [ sSize, createPixelsIcon(Number(sSize), sColor, sColorLetters) ]))
		});
	}).catch(oError => console.error(oError));
}
updateIcon();
api.storage.onChanged.addListener((oChanges, sArea) => {
	if (sArea === 'local' && Object.keys(COLORS_ICON).some(sKey => oChanges[sKey])) {
		updateIcon();
	}
});
