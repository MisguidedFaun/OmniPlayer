// FIREFOX=/path/to/firefox GECKODRIVER=/path/to/geckodriver node run-firefox.mjs [channel...]
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { start, seen, live, raid, raidTopics, hostKick } from './mock-twitch.mjs';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'altplay-ff-'));
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=mock', '-addext', 'subjectAltName=DNS:*.twitch.tv,DNS:*.ttvnw.net,DNS:*.twitchcdn.net', '-keyout', tmp + '/k', '-out', tmp + '/c'], { stdio: 'ignore' });
const server = await start({ key: fs.readFileSync(tmp + '/k'), cert: fs.readFileSync(tmp + '/c') });
const gd = spawn(process.env.GECKODRIVER || 'geckodriver', ['--port', '4455', '--allow-system-access'], { stdio: process.env.DEBUG ? 'inherit' : 'ignore', env: { ...process.env, MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: '1' } }); // Firefox 162 opens extension pages only with it
const sleep = ms => new Promise(r => setTimeout(r, ms));
await sleep(800);
let base = 'http://127.0.0.1:4455';
async function wd(method, url, data) {
	const r = await fetch(base + url, { method, headers: { 'content-type': 'application/json' }, body: data === undefined ? undefined : JSON.stringify(data) });
	const j = await r.json();
	if (j.value && j.value.error) throw new Error(j.value.error + ': ' + j.value.message.slice(0, 300));
	return j.value;
}
let UUID = '11111111-2222-4333-8444-555555555555'; const ID = 'altplay-for-twitch@altplay.invalid';
const s = await wd('POST', '/session', { capabilities: { alwaysMatch: { acceptInsecureCerts: true, 'moz:firefoxOptions': {
	binary: process.env.FIREFOX, args: ['-headless', '--width=1280', '--height=800'],
	prefs: { 'network.dns.forceResolve': '127.0.0.1', 'network.proxy.type': 0, 'extensions.webextensions.uuids': JSON.stringify({ [ID]: UUID }), 'network.stricttransportsecurity.preloadlist': false, 'security.cert_pinning.enforcement_level': 0 }
} } } });
base += '/session/' + s.sessionId;
let failed = 0;
const check = (ok, name, info = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name} ${info}`); failed += !ok; };
const js = script => wd('POST', '/execute/sync', { script, args: [] });
const go = url => wd('POST', '/url', { url });
const where = () => wd('GET', '/url');
const shot = async n => process.env.SHOTS && fs.writeFileSync(`${process.env.SHOTS}/firefox-${n}.png`, Buffer.from(await wd('GET', '/screenshot'), 'base64'));
const state = () => js(`const v = document.getElementById('eye'), r = document.querySelector('iframe[src="report.html"]');
	return { report: r ? r.contentDocument.body.innerText.slice(0, 200) + [...r.contentDocument.querySelectorAll('[name=debug-crashreport]')].map(e => { try { return JSON.parse(e.value).ReasonFinishingWork; } catch { return ''; } }).join('') : '', h: v && v.videoHeight, t: v && v.currentTime, paused: v && v.paused, frames: v && v.getVideoPlaybackQuality().totalVideoFrames, dropped: v && v.getVideoPlaybackQuality().droppedVideoFrames };`);
const player = ch => go(`moz-extension://${UUID}/player.html?channel=${ch}`);
const only = process.argv.slice(2), want = n => !only.length || only.includes(n);
async function play(ch, h) {
	await player(ch); await sleep(8000);
	const a = await state(); await sleep(4000); const b = await state();
	check(b.h === h && b.t - a.t > 3 && b.frames > a.frames && !b.report, `${ch}: plays at ${h}p`, JSON.stringify(b));
	await shot(ch);
}
try {
	await wd('POST', '/moz/addon/install', { path: path.resolve(import.meta.dirname, '../dist/firefox'), temporary: true });
	console.log('decoders:', await js(`return ['avc1.4d402a', 'hev1.1.6.L150.90', 'av01.0.12M.08'].map(c => c + ' ' + MediaSource.isTypeSupported('video/mp4;codecs="' + c + ',mp4a.40.2"')).join(', ')`));
	if (want('redirect')) {
		await go('https://www.twitch.tv/directory'); await sleep(1500);
		check(await js(`return !!document.getElementById('tw5-autoredirection')`), 'button in the Twitch header');
		await js(`document.getElementById('go').click()`); await sleep(3500);
		check((await where()).includes('player.html?channel=av1'), 'in-page navigation opens the player', await where());
		await go('https://www.twitch.tv/ts').catch(() => {}); await sleep(3000);
		check((await where()).includes('player.html?channel=ts'), 'live channel opens the player', await where());
		await go('https://www.twitch.tv/drm'); await sleep(2000);
		check((await where()).startsWith('https://www.twitch.tv/drm'), 'encrypted channel stays on Twitch', await where());
		await player('drmkey'); await sleep(4000);
		check((await where()) === 'https://www.twitch.tv/drmkey?twitch5=0', 'encrypted playlist hands over to Twitch', await where());
	}
	if (want('ts')) {
		await play('ts', 1080);
		const frames = await wd('POST', '/elements', { using: 'css selector', value: 'iframe[src*="/chat"]' });
		check(await js(`return document.querySelector('iframe[src*="/chat"]').src.includes('darkpopout')`), 'chat is dark by default');
		await wd('POST', '/frame', { id: frames[0] });
		check(await js(`return !!document.getElementById('chat')`), 'chat loads in its frame');
		await wd('POST', '/frame', { id: null });
	}
	if (want('captions')) { // The speech-to-text itself needs Mozilla's 141 MB, so only what comes before the download.
		await player('ts'); await sleep(5000);
		const set = (id, v) => js(`const e = document.getElementById('${id}'); e.value = '${v}'; e.dispatchEvent(new Event('change', { bubbles: true }))`), st = () => js(`return document.getElementById('captions-status').textContent + '|' + document.getElementById('captions-download').hidden`);
		check([ '|true', 'Captions need Firefox 160 or newer.|true' ].includes(await st()), 'captions: off at first', await st());
		await set('nCaptions', 1); await sleep(1500); const s = await st(), has = await js(`return !!window.SpeechRecognition`); check(s.startsWith(has ? 'This language has to be downloaded' : 'Captions need Firefox 160') && s.endsWith(String(!has)), 'captions: ask for the download, or say that Firefox is too old', s);
		check(await js(`return [...document.getElementById('sCaptionsLanguage').options].some(o => o.value === 'sv-SE' && o.text === 'Swedish') && getComputedStyle(document.getElementById('captions-english')).display !== 'none'`), 'captions: languages and their sizes');
		await set('nCaptions', 0); await sleep(700); await js(`document.getElementById('togglecaptions').click()`); await sleep(1200);
		check(await js(`return document.getElementById('prefs').classList.contains('windowopen') && document.getElementById('groupcaptions').checked && !document.getElementById('captions-status').hidden`), 'captions: the button opens the settings before the download');
		await set('nCaptions', 0); await sleep(700);
	}
	if (want('float')) {
		await player('ts'); await sleep(5000);
		const box = s => js(`const r = document.querySelector('${s}').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }`);
		const drag = async (s, dx, dy) => { const b = await box(s), x = Math.round(b.x + 9), y = Math.round(b.y + 9);
			await wd('POST', '/actions', { actions: [{ type: 'pointer', id: 'm', parameters: { pointerType: 'mouse' }, actions: [{ type: 'pointerMove', x, y }, { type: 'pointerDown', button: 0 }, { type: 'pointerMove', duration: 200, x: x + dx, y: y + dy }, { type: 'pointerUp', button: 0 }] }] }); await sleep(300); };
		await js(`document.getElementById('togglefloatingchat').click()`); await sleep(800);
		const a = await box('#chatbox'); await drag('#floatbar', -300, 60); const b = await box('#chatbox');
		check(Math.abs(b.x - a.x + 300) < 2 && Math.abs(b.y - a.y - 60) < 12, 'floating chat: moves', JSON.stringify([a, b]));
		await drag('#floatsize', 100, -90); const c = await box('#chatbox');
		check(Math.abs(c.w - 440) < 2 && Math.abs(c.h - 330) < 2, 'floating chat: resizes', JSON.stringify(c));
		await shot('float');
		const el = await wd('POST', '/element', { using: 'css selector', value: '#chatbox' });
		await wd('POST', '/frame', { id: el });
		const back = await js(`return getComputedStyle(document.body).backgroundColor`);
		check(/0\.45\)$/.test(back), 'floating chat: see-through', back);
		check(await js(`return +document.getElementById('bonus').dataset.n >= 1`), 'chat: channel points are claimed');
		await js(`document.querySelector('.tw5-deleted').click()`);
		check(await js(`return document.getElementById('line').innerText.includes('secret text')`), 'chat: a deleted message can be read');
		await wd('POST', '/frame', { id: null });
		await js(`document.getElementById('floatdock').click()`);
	}
	if (want('followed')) {
		await go('https://www.twitch.tv/directory'); await sleep(1500);
		await wd('POST', '/cookie', { cookie: { name: 'twilight-user', domain: '.twitch.tv', path: '/', secure: true, sameSite: 'None', value: encodeURIComponent(JSON.stringify({ id: '9', login: 'me', authToken: 'test-token', displayName: 'Me' })) } });
		await player('ts'); await sleep(5000);
		await js(`document.getElementById('togglefollowed').dispatchEvent(new MouseEvent('mouseenter'))`); await sleep(4000);
		// The panel hides itself without a moving mouse, so point at the button instead of using element click.
		const r = await js(`const r = document.getElementById('togglefollowed').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]`);
		await wd('POST', '/actions', { actions: [{ type: 'pointer', id: 'm', parameters: { pointerType: 'mouse' }, actions: [
			{ type: 'pointerMove', x: 300, y: 300 }, { type: 'pointerMove', duration: 300, x: Math.round(r[0]), y: Math.round(r[1]) }, { type: 'pause', duration: 300 }, { type: 'pointerDown', button: 0 }, { type: 'pointerUp', button: 0 }] }] });
		await sleep(1500);
		await shot('followed');
		const names = await js(`return [...document.querySelectorAll('.followed-name,#followed-list .followed-site')].map(e => e.textContent).join()`);
		check(names === 'TS,FMP4,AV1', 'followed list: the watched channel first, then most viewers', names);
		await js(`document.querySelector('.followed-item[href*=fmp4]').click()`); await sleep(6000);
		check((await where()).endsWith('channel=fmp4') && (await state()).h === 1080, 'followed list: a click switches channel', await where());
		await wd('DELETE', '/cookie');
		await go(`moz-extension://${UUID}/split.html?c=ts&c=fmp4&c=ads&c=adsboth`); await sleep(7500);
		const panes = await js(`return [...document.querySelectorAll('.pane')].map(f => { const v = f.contentDocument.getElementById('eye'); return v.videoHeight + ':' + v.paused + ':' + (v.currentTime > 2); }).join()`);
		check(panes === Array(4).fill('1080:false:true').join(), 'split view: four streams play', panes);
		await shot('split');
	}
	if (want('menu')) {
		await player('ts'); await sleep(4000);
		await wd('POST', '/actions', { actions: [{ type: 'pointer', id: 'm', parameters: { pointerType: 'mouse' }, actions: [{ type: 'pointerMove', x: 350, y: 90 }, { type: 'pointerDown', button: 2 }, { type: 'pointerUp', button: 2 }] }] }); await sleep(700);
		const b = await js(`const e = document.getElementById('mainmenu'), r = e.getBoundingClientRect(); return [e.classList.contains('windowopen'), Math.round(r.left), Math.round(r.top)].join()`);
		check(b === 'true,350,90', 'menu: opens at the pointer', b);
		const press = async (button, x, y) => { await wd('POST', '/actions', { actions: [{ type: 'pointer', id: 'm', parameters: { pointerType: 'mouse' }, actions: [{ type: 'pointerMove', x, y }, { type: 'pointerDown', button }, { type: 'pointerUp', button }] }] }); await sleep(800); };
		const set = (id, v) => js(`const e = document.getElementById('${id}'); e.value = '${v}'; e.dispatchEvent(new Event('change', { bubbles: true }))`), wnd = () => js(`return document.body.getAttribute('data-wnd-opened') || ''`), playing = () => js(`return document.getElementById('togglebroadcast').title`), full = () => js(`return !!document.fullscreenElement`);
		await press(0, 150, 300); check(await wnd() === '', 'clicks: left closes the menu'); const t0 = await playing(); await press(0, 150, 300); check(await playing() === t0, 'clicks: left does nothing');
		await set('nClickLeft', 1); await press(0, 150, 300); check(await playing() !== t0, 'clicks: left pauses', await playing()); await press(0, 150, 300); await sleep(2500); check(await playing() === t0, 'clicks: left plays again');
		await set('nClickRight', 3); await press(2, 500, 200); check(await full() && await wnd() === '', 'clicks: right is full screen'); await press(2, 500, 200); check(!await full(), 'clicks: right leaves full screen');
		await set('nClickMiddle', 4); await press(1, 500, 200); check(await wnd() === 'mainmenu', 'clicks: middle opens the menu'); await press(0, 150, 300);
		check(await js(`return !document.querySelector('script[src^=agree]') && location.pathname === '/player.html'`), 'agree: Firefox does not ask');
		await set('nClickDouble', 4); await wd('POST', '/actions', { actions: [{ type: 'pointer', id: 'm', parameters: { pointerType: 'mouse' }, actions: [{ type: 'pointerMove', x: 150, y: 300 }, { type: 'pointerDown', button: 0 }, { type: 'pointerUp', button: 0 }, { type: 'pointerDown', button: 0 }, { type: 'pointerUp', button: 0 }] }] }); await sleep(800); check(await wnd() === 'mainmenu', 'clicks: double click opens the menu'); await press(0, 700, 80); await set('nClickDouble', 3);
		await set('nClickLeft', 0); await set('nClickMiddle', 2); await set('nClickRight', 4);
	}
	if (want('offline')) {
		const st = () => js(`return [document.body.dataset.stateval, getComputedStyle(document.getElementById('offline')).display, document.getElementById('offline-title').textContent, document.getElementById('offline-alert').textContent, getComputedStyle(document.querySelector('.spinner')).display].join()`);
		await player('ts'); await sleep(6000); check((await st()).startsWith('6,none'), 'offline: no screen while playing', await st());
		live.ts = ''; for (let i = 0; i < 25 && !(await st()).startsWith('3'); i++) await sleep(1000);
		check(await st() === "3,flex,ts's stream was interrupted,Notify me when live,none", 'offline: screen when the stream ends', await st());
		await js(`document.getElementById('offline-alert').click()`); await sleep(900); check((await st()).includes('You will be notified'), 'offline: notify button', await st());
		await js(`document.getElementById('offline-alert').click(); document.getElementById('offline-followed').click()`); await sleep(500);
		check(await js(`return document.getElementById('followed-input').offsetWidth > 0`), 'offline: opens the Following menu');
		delete live.ts; for (let i = 0; i < 40 && !(await st()).startsWith('6'); i++) await sleep(1000);
		check((await st()).startsWith('6,none'), 'offline: plays again by itself', await st());
	}
	if (want('home')) {
		await go('https://www.twitch.tv/'); await sleep(1500); await js(`document.getElementById('tw5-autoredirection').click()`); await sleep(5000);
		check(/player\.html$/.test(await where()), 'home: the button opens the player', await where());
		const r = await js(`return [document.getElementById('followed').classList.contains('windowopen'), document.querySelectorAll('#chatbox').length, document.body.dataset.stateval, document.querySelector('.followed-msg') !== null].join()`);
		check(r === 'true,0,7,true', 'home: Following list open, asks to log in', r); await shot('home');
		await go('https://www.twitch.tv/'); await sleep(1500); await js(`document.getElementById('tw5-autoredirection').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 }))`);
		check(await js(`return document.getElementById('tw5-menu').offsetHeight > 0`), 'home: right click opens a menu'); await js(`document.querySelector('#tw5-menu [data-tw5=settings]').click()`); await sleep(4000);
		check((await where()).endsWith('#settings') && await js(`return document.getElementById('prefs').classList.contains('windowopen')`), 'home: menu opens the settings', await where());
	}
	if (want('icon')) {
		await player('ts'); await sleep(5000); await js(`document.querySelectorAll('#pairsicon > button')[5].click()`); await sleep(1500);
		// The toolbar icon is out of reach here: what it is made of is not.
		const r = await js(`return [decodeURIComponent(document.querySelector('link[rel=icon]').href).includes('#2f6bff'), [...createPixelsIcon(16, '#2f6bff', '#ffffff').data.slice(4 * 56, 4 * 56 + 4)].join()].join()`);
		check(r === 'true,47,107,255,255', 'icon: tab and pixels', r);
		const set = await wd('POST', '/execute/async', { script: `const done = arguments[0]; browser.browserAction.setIcon({ imageData: { 16: createPixelsIcon(16, '#2f6bff', '#ffffff') } }).then(() => done('ok'), e => done(String(e)))`, args: [] });
		check(set === 'ok', 'icon: Firefox takes the pixels', set);
		await go('https://www.twitch.tv/'); await sleep(1500); check(await js(`const e = document.querySelector('#tw5-autoredirection img'); return e.naturalWidth > 0 && decodeURIComponent(e.src).includes('#2f6bff')`), 'icon: the button in Twitch');
	}
	if (want('banners')) {
		const inChat = async script => { await wd('POST', '/frame', { id: await js(`return document.querySelector('iframe[src*="/chat"]')`) }); const r = await js(script); await wd('POST', '/frame', { id: null }); return r; };
		const st = async () => [await inChat(`return document.querySelector('#giftwrap > :first-child').getBoundingClientRect().height > 0`), await js(`return document.getElementById('hidebonusbanner').checked`)].join();
		await player('fmp4'); await sleep(6000); check(await st() === 'true,false' && await inChat(`return document.querySelectorAll('#giftwrap > .omniplayer-foldbanner').length`) === 1, 'bonus banner: shown with one arrow', await st());
		await inChat(`document.querySelector('.omniplayer-foldbanner').click()`); await sleep(1500); check(await st() === 'false,true', 'bonus banner: the arrow folds it and ticks the setting', await st());
		await player('fmp4'); await sleep(6000); check(await st() === 'false,true', 'bonus banner: stays hidden', await st());
		await js(`document.getElementById('hidebonusbanner').click()`); await sleep(1500); check(await st() === 'true,false', 'bonus banner: the setting shows it again', await st());
	}
	if (want('slept')) {
		const st = () => js(`const g = i => document.getElementById(i); return [g('slept').offsetHeight > 0, g('slept-continue').textContent.startsWith('Continue from'), document.body.dataset.stateval, g('sleep-left').textContent].join()`);
		await player('ts'); await sleep(6000); await js(`document.getElementById('sleep-minutes').value = 1; document.querySelector('#sleep-form button').click()`); await sleep(62000);
		check(/^true,true,[78],$/.test(await st()), 'sleep message: shown', await st()); await shot('slept');
		await js(`document.querySelector('[data-slept="45"]').click()`); await sleep(5000); check(await st() === 'false,true,6,45 min', 'sleep message: 45 more minutes', await st());
	}
	if (want('moon')) {
		const st = () => js(`return ['ship', 'alien', 'awake'].map(i => document.getElementById('offline-' + i).getAttribute('opacity')).join()`);
		live.ts = ''; await player('ts'); await sleep(3000); await js(`for (let i = 0; i < 3; i++) document.getElementById('offline-moon').dispatchEvent(new MouseEvent('click', { bubbles: true }))`); await sleep(300);
		check((await st()).endsWith(',1'), 'moon: wakes up', await st()); await sleep(8500); check((await st()).startsWith('1,1'), 'moon: visitor', await st()); await shot('moon'); delete live.ts;
	}
	if (want('loader')) {
		const st = () => js(`const l = document.getElementById('loader'); return [l.offsetHeight > 0, l.textContent.trim(), getComputedStyle(document.querySelector('.spinner')).display !== 'none', document.body.dataset.stateval].join()`);
		await player('ts'); await sleep(6000); check((await st()).startsWith('false') && (await st()).endsWith(',6'), 'loader: gone when it plays', await st());
		await js(`document.body.dataset.stateval = 4`); await sleep(1700); check((await st()).startsWith('true,Loading…,false'), 'loader: shown while the stream loads', await st()); await shot('loader');
	}
	if (want('looks')) {
		await player('ts'); await sleep(4000); await js(`document.querySelector('.panel [data-wnd-flip=prefs]').click(); document.getElementById('groupcolor').click()`); await sleep(700);
		const st = () => js(`const g = [...document.querySelectorAll('.groupsettings')].filter(e => e.offsetHeight > 0); return [g.length, g[0].getBoundingClientRect().left > document.querySelector('label[for=groupcolor]').getBoundingClientRect().right, document.body.classList.contains('look-neon'), document.getElementById('preset-look').value].join()`);
		check(await st() === '1,true,false,J0122', 'settings: Subtle', await st()); await shot('look-subtle');
		for (const look of ['neon', 'glass', 'terminal', 'night', 'pixel', 'paper', 'sunset', 'sakura', 'wood', 'frost', 'synthwave', 'crt', 'ink', 'ocean', 'fire']) {
			await js(`const e = document.getElementById('look-prefs'); e.value = '${look}'; e.dispatchEvent(new Event('change', { bubbles: true }))`); await sleep(700);
			check(await js(`return document.body.classList.contains('look-${look}') && document.getElementById('look-prefs').value === '${look}'`) && (await st()).startsWith('1,true'), `settings: ${look}`, await st()); await shot(`look-${look}`);
		}
	}
	if (want('raid')) {
		const st = () => js(`return [getComputedStyle(document.getElementById('raid')).display, document.getElementById('raid-title').textContent].join()`);
		await player('ts'); await sleep(6000); check(raidTopics().length === 1, 'raid: listens for the channel', raidTopics().join());
		raid('raid_update_v2', 'fmp4', 'r1'); await sleep(400); check(await st() === 'flex,Raid to FMP4', 'raid: asks', await st()); await shot('raid');
		await js(`document.getElementById('raid-stay').click()`); raid('raid_go_v2', 'fmp4', 'r1'); await sleep(400); check((await st()).startsWith('none'), 'raid: stay', await st());
		await js(`document.querySelector('input[name=followraid][value="1"]').click()`); await sleep(400);
		raid('raid_go_v2', 'fmp4', 'r2'); await sleep(8000); const a = await state(); check((await where()).includes('channel=fmp4') && a.t > 2 && !a.paused && !a.report, 'raid: setting to follow', JSON.stringify(a));
		check(await js(`return !document.getElementById('eye').muted`), 'raid: with sound after following');
	}
	if (want('host')) {
		const st = () => js(`return [getComputedStyle(document.getElementById('raid')).display, document.getElementById('raid-title').textContent].join()`);
		await player('kick:kick-one'); await sleep(7000); check(raidTopics().join() === 'channel.1', 'host: listens for the channel', raidTopics().join());
		check(seen.kick.some(k => k.path === '/api/v1/realtime/connection' && k.origin === 'https://kick.com'), 'host: Origin header');
		hostKick('kick-two'); await sleep(400); check(await st() === 'flex,Hosting KICK-TWO', 'host: asks', await st()); await js(`document.getElementById('raid-go').click()`); await sleep(7000);
		const a = await state(); check((await where()).includes('kick-two') && a.t > 2 && !a.paused && !a.report, 'host: watch the other channel', JSON.stringify(a));
		await js(`document.querySelector('input[name=followraid][value="1"]').click()`); await sleep(400); hostKick('kick-one'); await sleep(17000);
		const b = await state(); check((await where()).includes('kick-one') && b.t > 2 && !b.paused && !b.report, 'host: setting to follow', JSON.stringify(b));
	}
	if (want('kick')) {
		await player('kick:kick-one'); await sleep(8000);
		const a = await state(); check(a.h === 1080 && a.t > 3 && !a.report, 'kick: plays', JSON.stringify(a));
		check(seen.kick.length && seen.kick.every(k => k.origin === 'https://kick.com' || k.path.endsWith('/chat')), 'kick: Origin header', JSON.stringify(seen.kick.slice(0, 3)));
		await go('https://kick.com/popout/kick-one/chat');
		await wd('POST', '/cookie', { cookie: { name: 'session_token', domain: '.kick.com', path: '/', secure: true, sameSite: 'Lax', value: '1%7Ckick-token' } });
		await player('kick:kick-one'); await sleep(5000);
		await js(`document.getElementById('togglefollowed').dispatchEvent(new MouseEvent('mouseenter'))`); await sleep(4000);
		await js(`document.getElementById('togglefollowed').click()`); await sleep(1000); await shot('kick');
		const names = await js(`return [...document.querySelectorAll('.followed-name,#followed-list .followed-site')].map(e => e.textContent).join()`);
		check(names === 'KickOne,KICK', 'kick: followed channels', names);
		await js(`document.querySelector('#followed-list .followed-bell').click()`); await sleep(1500);
		const sNoBell = await js(`const sOld = document.body.className; const a = [...document.getElementById('look-prefs').options].map(e => e.value).filter(sLook => { document.body.className = sOld.replace(/look-\\w+/, 'look-' + sLook); return !getComputedStyle(document.querySelector('.followed-chip .followed-bell')).backgroundImage.includes('svg'); }); document.body.className = sOld; return a.join()`);
		check(sNoBell === '', 'kick: the bell of a live alert shows in every theme', sNoBell);
	}
	if (want('new')) {
		await player('fmp4'); await sleep(7000);
		const st = () => js(`const v = document.getElementById('eye'); return { t: v.currentTime, w: v.videoWidth, q: document.getElementById('variantbroadcast').selectedOptions[0].text }`);
		await js(`document.getElementById('toggleaudioonly').click()`); await sleep(9000);
		let a = await st(); await sleep(3000); let b = await st();
		check(b.t - a.t > 2 && b.q === 'Audio only', 'audio only: plays on', JSON.stringify(b)); await shot('audio');
		await js(`document.getElementById('showvideo').click()`); await sleep(9000); a = await st(); await sleep(3000); b = await st();
		check(b.t - a.t > 2 && b.w === 1920, 'audio only: back to video', JSON.stringify(b));
		const add = async ch => { await js(`document.getElementById('followed-input').value = '${ch}'; document.getElementById('followed-alertgo').click()`); await sleep(800); };
		await add('hevc'); await add('nosuchchannel');
		check(await js(`return document.getElementById('followed-alertlist').textContent`) === 'HEVC', 'alerts: chosen channel listed, unknown one refused');
		await js(`/* a headless browser closes it at once */ localStorage.shown = ''; chrome.notifications.onClosed.addListener(id => { localStorage.shown += id; })`);
		await js(`Object.defineProperty(document, 'hidden', { get: () => true })`); // a visible player shows it itself
		live.hevc = 's1';
		console.log('     waiting for the browser to check by itself'); await sleep(66000);
		const shown = await js(`return localStorage.shown`);
		const kept = await js(`return new Promise(r => chrome.storage.local.get('oLiveAlerts', o => r(JSON.stringify(o.oLiveAlerts))))`);
		check(kept.includes('"sStream":"s1"') && shown === 'live:hevc', 'alerts: scheduled check notifies', kept + ' ' + shown);
		await go(`moz-extension://${UUID}/split.html?c=ts&c=fmp4&c=uhd`); await sleep(6000);
		await js(`document.querySelectorAll('#chat-tabs button')[1].click()`); await sleep(500);
		check(await js(`return document.querySelector('#chats .active').src.includes('/fmp4/') && document.querySelectorAll('#chats iframe').length === 2`), 'chat tabs: choose another');
		await js(`document.querySelector('.pane').contentDocument.getElementById('sleep-minutes').value = 1; document.querySelector('.pane').contentDocument.querySelector('#sleep-form button').click()`); await sleep(400);
		const each = x => js(`return [...document.querySelectorAll('.pane')].map(f => f.contentDocument.${x}).join()`);
		check(await each(`getElementById('sleep-left').textContent`) === '1 min,1 min,1 min', 'sleep timer: set for all streams');
		await sleep(63000);
		check(await each(`getElementById('eye').paused`) === 'true,true,true', 'sleep timer: all streams stop'); await shot('slept');
	}
	if (want('keep')) {
		const kept = () => js(`return new Promise(r => chrome.storage.local.get(null, o => r(JSON.stringify(Object.keys(o.oLiveAlerts || {})) + ' v' + o.nVersionSettings)))`);
		const onScreen = () => js(`return document.getElementById('followed-alertlist').textContent`);
		const newTab = async url => { const old = await wd('GET', '/window'), { handle } = await wd('POST', '/window/new', { type: 'tab' }); await wd('POST', '/window', { handle: old }); await wd('DELETE', '/window'); await wd('POST', '/window', { handle }); await go(url).catch(() => {}); await sleep(4000); };
		const playerUrl = ch => `moz-extension://${UUID}/player.html?channel=${ch}`;
		await player('ts'); await sleep(4000);
		await js(`document.getElementById('followed-input').value = 'hevc'; document.getElementById('followed-alertgo').click()`); await sleep(1500);
		check(await kept() === '["hevc"] v2', 'alerts kept: set', await kept());
		await js(`document.getElementById('togglemute').click()`); await sleep(1000);
		for (const [name, steps] of Object.entries({
			'new tab': [], 'another channel': [playerUrl('fmp4')], 'Twitch in between': ['https://www.twitch.tv/directory'], 'from a channel page': ['https://www.twitch.tv/ts?twitch5=0'],
			'split view': [`moz-extension://${UUID}/split.html?c=ts&c=fmp4`]
		})) {
			for (const url of steps) await newTab(url);
			await newTab(playerUrl('ts'));
			check(await kept() === '["hevc"] v2' && await onScreen() === 'HEVC', `alerts kept: ${name}`, `${await kept()} ${await onScreen()}`);
		}
		console.log('     waiting for the checks by the browser'); await sleep(66000);
		await newTab(playerUrl('ts'));
		check(await kept() === '["hevc"] v2' && await onScreen() === 'HEVC', 'alerts kept: after a check', `${await kept()} ${await onScreen()}`);
	}
	if (want('stuck')) {
		const kept = () => js(`return new Promise(r => chrome.storage.local.get('oLiveAlerts', o => r(Object.keys(o.oLiveAlerts || {}).sort().join())))`);
		const set = (ch, on) => js(`chrome.runtime.sendMessage({ sRequest: 'LiveAlert', sLogin: '${ch}', bOn: ${on}, bKnown: true })`);
		await player('ts'); await sleep(3000); live.hang = 'kick.com'; await set('kick:kick-one', true); await set('hevc', true); await sleep(1500);
		check(await kept() === 'hevc,kick:kick-one', 'alerts, a site that hangs: bells are saved at once', await kept());
		const shared = () => js(`return new Promise(r => chrome.storage.sync.get(null, o => r(Object.keys(o).sort().join())))`);
		check(await shared() === 'alert.hevc,alert.kick:kick-one', 'alerts: the list is in the browser\'s sync', await shared());
		await js(`chrome.storage.sync.set({ 'alert.av1': { sName: 'From Laptop', nSetAt: Date.now() }, 'alert.kick:kick-one': { nOffAt: Date.now() + 1 } })`); await sleep(1000);
		check(await kept() === 'av1,hevc' && await js(`return document.getElementById('followed-alertlist').textContent`).then(t => t.includes('From Laptop')), 'alerts: changes on another computer come in', await kept());
		await js(`chrome.storage.sync.set({ 'alert.av1': { nOffAt: Date.now() + 2 }, 'alert.kick:kick-one': { sName: 'kick-one', nSetAt: Date.now() + 2 } })`); await sleep(1000);
		await js(`localStorage.shown = ''; chrome.notifications.onClosed.addListener(id => { localStorage.shown += id; })`); live.hevc = 'q1'; for (let i = 0; i < 70 && await js(`return document.getElementById('livenotice').hidden`); i++) await sleep(1000); await sleep(3000);
		check(await js(`return localStorage.shown`) === '', 'live notice: no desktop notification beside it', await js(`return localStorage.shown`)); check(await js(`const g = i => document.getElementById(i); return g('livenotice').offsetHeight > 0 && g('livenotice-title').textContent === 'HEVC is live' && g('livenotice-time').getBoundingClientRect().width < g('livenotice').offsetWidth`), 'live notice: shown in the player'); await shot('notice'); delete live.hang; delete live.hevc; await set('hevc', false); await set('kick:kick-one', false);
	}
	if (want('keepremoved')) {
		const kept = () => js(`return new Promise(r => chrome.storage.local.get(null, o => r(JSON.stringify([Object.entries(o.oLiveAlerts || {}).map(([k, v]) => k + ':' + v.sName), o.bMute, o.nVolume2, document.getElementById('followed-alertlist').textContent]))))`);
		const expected = '[["hevc:HEVC","kick:kick-one:KickOne"],true,30,"HEVCKickOneKICK"]';
		await player('ts'); await sleep(3000);
		for (const ch of ['hevc', 'https://kick.com/kick-one']) { await js(`document.getElementById('followed-input').value = '${ch}'; document.getElementById('followed-alertgo').click()`); await sleep(1000); }
		await js(`m_Settings.Change('nVolume2', 30); m_Settings.Change('bMute', true)`).catch(() => js(`chrome.storage.local.set({ nVolume2: 30, bMute: true })`)); await sleep(1500);
		check(await kept() === expected, 'settings and alerts: set', await kept());
		await js(`chrome.storage.local.remove('oLiveAlerts')`); await sleep(1000);
		check(await kept() === expected, 'alerts: put back when lost', await kept());
		// Its last tab would close the browser.
		const old = await wd('GET', '/window'), { handle } = await wd('POST', '/window/new', { type: 'tab' }); await wd('POST', '/window', { handle: old }); await wd('DELETE', '/window'); await wd('POST', '/window', { handle });
		await wd('POST', '/moz/addon/uninstall', { id: ID }); await sleep(1000);
		await wd('POST', '/moz/addon/install', { path: path.resolve(import.meta.dirname, '../dist/firefox'), temporary: true }); await sleep(1500);
		// The add-on has a new address now.
		await wd('POST', '/moz/context', { context: 'chrome' }); UUID = await js(`return WebExtensionPolicy.getByID('${ID}').mozExtensionHostname`); await wd('POST', '/moz/context', { context: 'content' });
		await player('ts'); await sleep(3000);
		check(await kept() === expected, 'settings and alerts: back after the add-on was removed and loaded again', await kept());
		await js(`document.querySelectorAll('#followed-alertlist .followed-bell').forEach(e => e.click())`); await sleep(1000); await player('ts'); await sleep(2000);
		check((await kept()).startsWith('[[],'), 'alerts: stay off when turned off', await kept());
	}
	if (want('tiktok')) {
		live.tiktokDropped = 1;
		await play('tiktok:tik.one', 1080);
		check(seen.tiktok.filter(r => r.path === '/api-live/user/room').every(r => r.origin === 'https://www.tiktok.com'), 'tiktok: Origin header');
		await wd('POST', '/frame', { id: await wd('POST', '/element', { using: 'css selector', value: '#chatbox' }) });
		const box = await js(`const r = document.querySelector('[data-e2e]').getBoundingClientRect(); return [r.x, r.y, r.width === innerWidth, r.height === innerHeight, getComputedStyle(document.getElementById('other')).visibility].join()`);
		check(box === '0,0,true,true,hidden', 'tiktok: chat', box); await wd('POST', '/frame', { id: null });
		await go('https://www.tiktok.com/x'); await wd('POST', '/cookie', { cookie: { name: 'sessionid', domain: '.tiktok.com', path: '/', secure: true, sameSite: 'None', value: '1' } });
		await player('tiktok:tik.one'); await sleep(4000); await js(`document.getElementById('togglefollowed').click()`); await sleep(2500);
		const names = await js(`return [...document.querySelectorAll('.followed-name,#followed-list .followed-site')].map(e => e.textContent).join()`);
		check(names === 'Tik One,TikTok', 'tiktok: followed live channels', names);
	}
	if (want('youtube')) {
		await player('youtube:@youone'); await sleep(5000);
		const text = () => js(`return ['titlebroadcast', 'countviewers', 'chan-theName'].map(i => document.getElementById(i).textContent).join() + document.body.dataset.stateval`);
		check(await text() === 'Talk,300,You One6', 'youtube: plays', await text());
		check(seen.youtube.find(r => r.path.startsWith('/embed/')).referer === 'https://omniplayer.invalid/', 'youtube: player is told who asks');
		await wd('POST', '/frame', { id: await wd('POST', '/element', { using: 'css selector', value: '#chatbox' }) });
		check(await js(`return !!document.getElementById('chat')`), 'youtube: chat'); await wd('POST', '/frame', { id: null });
		await go('https://www.youtube.com/embed/x'); await wd('POST', '/cookie', { cookie: { name: 'yt', domain: '.youtube.com', path: '/', secure: true, sameSite: 'None', value: '1' } });
		await player('youtube:@youone'); await sleep(4000); await js(`document.getElementById('togglefollowed').click()`); await sleep(1500); await shot('youtube');
		const names = await js(`return [...document.querySelectorAll('.followed-name,#followed-list .followed-site')].map(e => e.textContent).join()`);
		check(names === 'You One,YouTube,Tube Two,YouTube', 'youtube: subscribed live channels, the watched one first', names);
	}
	if (want('fmp4')) await play('fmp4', 1080);
	if (want('av1')) await play('av1', 1440);
	if (want('hevc')) await play('hevc', 1440);
	if (want('uhd')) await play('uhd', 2160);
	if (want('ads')) {
		await player('adspbp'); const log = [], notices = new Set();
		for (let i = 0; i < 37; i++) { await sleep(1000); log.push((await state()).h); notices.add(await js(`return (() => { const e = document.querySelector('.hideads'), r = e.querySelector('.loader-run'), t = e.querySelector('.hideads-txt'); return !e.offsetHeight ? '' : [ getComputedStyle(r).animationName, getComputedStyle(t).animationName, r.parentNode.getBoundingClientRect().height <= t.offsetHeight * 1.3 ].join(); })()`)); }
		console.log('   heights:', log.join(' '));
		check(log.includes(1080) && log.includes(360) && !log.includes(720) && log.at(-1) === 1080, 'adspbp: next 360p backup during the ad break, then 1080p again');
		check([...notices].join('|') === '|loader,none,true', 'adspbp: the notice shows only during the break, with the small drawing', [...notices].join('|'));
	}
	check(!seen.headers.length || seen.headers.every(h => h.origin === 'https://www.twitch.tv'), 'Origin header', JSON.stringify(seen.headers.at(-1)));
} catch (e) { check(false, 'run', e.stack + '\n' + await where().catch(String) + '\n' + await js(`const f = document.querySelector('iframe[src="report.html"]'); return document.body.innerText.slice(0, 500) + (f ? [...f.contentDocument.querySelectorAll('[name=debug-crashreport]')].map(e => e.value.slice(0, 6000)).join() : '')`).catch(String)); }
await fetch(base, { method: 'DELETE' }).catch(() => {});
gd.kill(); server.close(); fs.rmSync(tmp, { recursive: true, force: true });
console.log(failed ? `${failed} FAILED` : 'ALL PASSED'); process.exit(failed ? 1 : 0);
