// node run-chrome.mjs [channel...]   Needs: npm i playwright, openssl, ./make-media.sh, port 443.
import { chromium } from 'playwright';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { start, seen, live, trouble, raid, raidTopics, hostKick } from './mock-twitch.mjs';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'altplay-'));
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=mock', '-addext', 'subjectAltName=DNS:*.twitch.tv,DNS:*.ttvnw.net,DNS:*.twitchcdn.net', '-keyout', tmp + '/k', '-out', tmp + '/c'], { stdio: 'ignore' });
const PORT = +process.env.PORT || 443; // set it to run several at a time
const server = await start({ port: PORT, key: fs.readFileSync(tmp + '/k'), cert: fs.readFileSync(tmp + '/c') });
const EXT = path.resolve(import.meta.dirname, '../dist/chrome');
const SHOTS = process.env.SHOTS;
const ctx = await chromium.launchPersistentContext(tmp + '/profile', {
	executablePath: process.env.CHROME, channel: process.env.CHROME ? undefined : 'chromium', headless: true, ignoreHTTPSErrors: true, viewport: { width: 1280, height: 720 },
	args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, `--host-resolver-rules=MAP * 127.0.0.1:${PORT}`, '--ignore-certificate-errors', '--no-proxy-server']
});
const sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker');
const id = new URL(sw.url()).host;
const sleep = ms => new Promise(r => setTimeout(r, ms));
let failed = 0;
const check = (ok, name, info = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name} ${info}`); failed += !ok; };
// Listens to everything that the page's AudioContexts play: soundLevel() is in dB.
const TAP = `(() => { window.soundTaps = 0; const C = window.AudioContext; let a; const c0 = AudioNode.prototype.connect, d0 = AudioNode.prototype.disconnect;
	window.AudioContext = class extends C { constructor(...x) { super(...x); a = this.createAnalyser(); a.fftSize = 32768; c0.call(a, this.destination); window.soundTaps++; } };
	AudioNode.prototype.connect = function (to, ...x) { return c0.call(this, a && to === this.context.destination && this !== a ? a : to, ...x); };
	window.soundLevel = () => { if (!a) return -999; const b = new Float32Array(a.fftSize); a.getFloatTimeDomainData(b); return +(10 * Math.log10(b.reduce((s, v) => s + v * v, 1e-12) / b.length)).toFixed(1); };
})()`;
const only = process.argv.slice(2);
const want = n => !only.length || only.includes(n);
for (let i = 0; i < 20 && (await sw.evaluate(() => chrome.declarativeNetRequest.getDynamicRules())).length < 7; i++) await sleep(200);
await sw.evaluate(() => chrome.storage.local.set({ nVersionSettings: 2, nRandomNum: .5, nCheckVersion: 0, sPreviousVersion: '2100.1.1', bAutoRedirectionNoticed: true, bShowStats: true, nAgreed: 2 }));
{ const p = await ctx.newPage(); await p.goto(`chrome-extension://${id}/agree.html`); await sleep(500); await p.close(); }

const state = p => p.evaluate(() => {
	const v = document.getElementById('eye'), r = document.querySelector('iframe[src="report.html"]');
	return { report: r ? r.contentDocument.body.innerText.slice(0, 200) + ' ' + [...r.contentDocument.querySelectorAll('[name=debug-crashreport]')].map(e => { try { return JSON.parse(e.value).ReasonFinishingWork; } catch { return ''; } }).join('') : '',
		w: v?.videoWidth, h: v?.videoHeight, t: v?.currentTime, paused: v?.paused, err: v?.error?.message, frames: v?.getVideoPlaybackQuality().totalVideoFrames, dropped: v?.getVideoPlaybackQuality().droppedVideoFrames };
}).catch(e => ({ report: String(e) }));
const HIDING = `(() => { const e = document.querySelector('.hideads'), r = e.querySelector('.loader-run'), t = e.querySelector('.hideads-txt'); return !e.offsetHeight ? '' : [ getComputedStyle(r).animationName, getComputedStyle(t).animationName, r.parentNode.getBoundingClientRect().height <= t.offsetHeight * 1.3 ].join(); })()`;
async function open(ch) {
	const p = await ctx.newPage();
	p.errors = [];
	p.on('console', m => m.type() === 'error' && p.errors.push(m.text()));
	p.on('pageerror', e => p.errors.push(String(e)));
	await p.goto(`chrome-extension://${id}/player.html?channel=${ch}`);
	return p;
}
async function play(ch, h) {
	const p = await open(ch);
	await sleep(9000);
	const a = await state(p);
	await sleep(5000);
	const b = await state(p);
	check(b.h === h && b.t - a.t > 4 && b.frames > a.frames && !b.report, `${ch}: plays at ${h}p`, JSON.stringify(b));
	if (p.errors.length) console.log('   console:', [...new Set(p.errors)].slice(0, 5));
	if (SHOTS) await p.screenshot({ path: `${SHOTS}/chrome-${ch}.png` });
	return p;
}
const jobs = {
	async ts() {
		const p = await play('ts', 1080);
		const chat = p.frames().find(f => f.url().includes('/chat'));
		check(chat && await chat.locator('#chat').count() === 1, 'chat loads in its frame');
		const src = () => p.evaluate(() => document.querySelector('iframe[src*="/chat"]').src);
		check((await src()).includes('darkpopout'), 'chat is dark by default', await src());
		await p.evaluate(() => document.getElementById('darkchat').click()); await sleep(1500);
		check(!(await src()).includes('darkpopout'), 'dark chat can be turned off', await src());
		await p.reload(); await sleep(3000);
		check(!(await src()).includes('darkpopout') && !await p.evaluate(() => document.getElementById('darkchat').checked), 'dark chat setting is remembered');
		await p.evaluate(() => document.getElementById('darkchat').click()); await sleep(1500);
		await p.close();
	},
	fmp4: async () => (await play('fmp4', 1080)).close(),
	av1: async () => (await play('av1', 1440)).close(),
	uhd: async () => (await play('uhd', 2160)).close(),
	hevc: async () => (await play('hevc', 1080)).close(), // no HEVC decoder here: must fall back to H.264
	async ads() {
		await Promise.all([['ads', 1080], ['av1ads', 1440], ['adspbp', 1080]].map(async ([ch, h]) => {
			const p = await open(ch), log = [], notices = new Set();
			for (let i = 0; i < 38; i++) { await sleep(1000); log.push((await state(p)).h); notices.add(await p.evaluate(HIDING)); }
			const s = await state(p);
			console.log('   heights:', log.join(' '));
			check(log.includes(h) && log.includes(360) && !log.includes(720) && log.at(-1) === h && !s.report, `${ch}: 360p backup during the ad break, then ${h}p again`, s.report);
			check([...notices].join('|') === '|loader,none,true', `${ch}: the notice shows only during the break, with the small drawing`, [...notices].join('|'));
			await p.close();
		}));
		check(seen.usher.filter(u => u.ch === 'adspbp' && u.backup).map(u => u.backup).join() === 'picture-by-picture,popout', 'adspbp: moves on to the next backup stream');
		check(!seen.gql.some(q => (q.query || '').includes('recordAdEvent')), 'no fake ad-watched events');
	},
	async adsboth() {
		const p = await open('adsboth'), log = [];
		for (let i = 0; i < 38; i++) { await sleep(1000); const s = await state(p); log.push(`${s.h}@${s.t?.toFixed(0)}`); }
		const s = await state(p);
		console.log('   ', log.join(' '));
		check(!log.some(x => x.startsWith('720')) && s.h === 1080 && !s.report, 'adsboth: no ad shown, resumes after the break', s.report);
		await p.close();
	},
	async login() {
		const p = await open('login'); await sleep(7000);
		check((await state(p)).h === 1080, 'signed out: the 1440p source is withheld, 1080p plays');
		await p.close();
		await ctx.addCookies([{ name: 'twilight-user', domain: '.twitch.tv', path: '/', secure: true, sameSite: 'None', value: encodeURIComponent(JSON.stringify({ id: '9', login: 'me', authToken: 'test-token', displayName: 'Me' })) }]);
		await (await play('login', 1440)).close();
		check(seen.gql.some(q => (q.query || '').includes('sendSpadeEvents')), 'signed in: watch time is reported (points, drops)');
	},
	async followed() {
		const p = await open('ts'); await sleep(5000);
		const list = async () => { await p.mouse.move(300 + Math.random() * 9, 300); await p.locator('#togglefollowed').click(); await sleep(3000); };
		await list();
		check((await p.locator('#followed-list').innerText()).includes('Log in'), 'followed list: signed out asks to log in');
		await ctx.addCookies([{ name: 'twilight-user', domain: '.twitch.tv', path: '/', secure: true, sameSite: 'None', value: encodeURIComponent(JSON.stringify({ id: '9', login: 'me', authToken: 'test-token', displayName: 'Me' })) }]);
		await p.reload(); await sleep(5000); await list();
		const names = await p.locator('.followed-name').allInnerTexts();
		check(names.join() === 'TS,FMP4,AV1' && await p.locator('.followed-watched').innerText().then(t => /^TS\n[^]*Watching$/.test(t.trim())), 'followed list: the watched channel first, then most viewers', names.join());
		check(await p.locator('#followed-badge').innerText() === '3', 'followed list: count on the button');
		if (SHOTS) await p.screenshot({ path: `${SHOTS}/followed.png` });
		await p.locator('.followed-item', { hasText: 'FMP4' }).click(); await sleep(6000);
		const s = await state(p);
		check(p.url().endsWith('channel=fmp4') && s.h === 1080 && !s.paused, 'followed list: a click switches channel', p.url());
		await p.mouse.move(310, 310); await p.locator('#togglefollowed').click(); await sleep(8000);
		await p.locator('.followed-row', { hasText: 'TS' }).locator('.followed-split').click(); await sleep(10000);
		const panes = await p.evaluate(() => [...document.querySelectorAll('.pane')].map(f => { const v = f.contentDocument.getElementById('eye'); return `${v.videoHeight}:${v.paused}:${v.currentTime > 2}`; }).join());
		check(panes === '1080:false:true,1080:false:true', 'split view: two streams play', panes);
		if (SHOTS) await p.screenshot({ path: `${SHOTS}/split2.png` });
		const count = () => p.evaluate(() => [...document.querySelectorAll('.pane')].map(f => { const v = f.contentDocument.getElementById('eye'); return `${new URL(f.contentWindow.location).searchParams.get('channel')}:${v.videoHeight > 0 && !v.paused && v.currentTime > 2}:${v.muted}`; }).join());
		const pane = n => p.frameLocator(`.pane >> nth=${n}`);
		await p.click('#add'); await sleep(4000);
		await pane(0).locator('.followed-row', { hasText: 'AV1' }).locator('.followed-split').click(); await sleep(9000);
		check(await count() === 'fmp4:true:false,ts:true:true,av1:true:true', 'split view: third stream from the list, only the first has sound', await count());
		if (SHOTS) await p.screenshot({ path: `${SHOTS}/split3.png` });
		await p.click('#add'); await sleep(500);
		await pane(0).locator('#followed-input').fill('hevc'); await pane(0).locator('#followed-splitgo').click(); await sleep(10000);
		check(await count() === 'fmp4:true:false,ts:true:true,av1:true:true,hevc:true:true', 'split view: fourth stream by name', await count());
		check(await p.locator('#add').isDisabled(), 'split view: stops at four');
		if (SHOTS) await p.screenshot({ path: `${SHOTS}/split4.png` });
		const t0 = await p.evaluate(() => document.querySelectorAll('.pane')[3].contentDocument.getElementById('eye').currentTime);
		const box = await p.locator('.pane >> nth=1').boundingBox(); await p.mouse.move(box.x + 50, box.y + 80); await p.mouse.move(box.x + 60, box.y + 90);
		await pane(1).locator('#togglefollowed').click(); await sleep(600);
		if (SHOTS) await p.screenshot({ path: `${SHOTS}/split-menu.png` });
		await p.mouse.move(box.x + 40, box.y + 200); await pane(1).locator('#closepane').click(); await sleep(1500);
		check((await count()).startsWith('fmp4:true:false,av1:true:true,hevc:true') && await p.evaluate(() => document.querySelectorAll('.pane')[2].contentDocument.getElementById('eye').currentTime) > t0, 'split view: closing one leaves the others playing', await count());
		check(p.url().endsWith('?c=fmp4&c=av1&c=hevc'), 'split view: the address keeps the streams', p.url());
		for (let i = 0; i < 2; i++) { const b = await p.locator('.pane >> nth=1').boundingBox(); await p.mouse.move(b.x + 50, b.y + 200); await p.mouse.move(b.x + 60, b.y + 210); await pane(1).locator('#closepane').click(); await sleep(1500); }
		check(p.url().endsWith('player.html?channel=fmp4'), 'split view: closing down to one returns to the normal player', p.url());
		await p.close(); await ctx.clearCookies();
	},
	async float() {
		const p = await open('ts'); await sleep(8000);
		const chat = () => p.frames().find(f => f.url().includes('/chat'));
		const box = s => p.locator(s).boundingBox();
		const back = () => chat().evaluate(() => getComputedStyle(document.body).backgroundColor);
		const show = async id => { await p.mouse.move(100, 300); await sleep(250); await p.mouse.move(180, 380); await sleep(100); await p.locator(id).click(); await sleep(600); };
		const drag = async (s, dx, dy) => { const b = await box(s); await p.mouse.move(b.x + 9, b.y + 9); await p.mouse.down(); await p.mouse.move(b.x + 9 + dx, b.y + 9 + dy, { steps: 4 }); await p.mouse.up(); await sleep(200); };
		await chat().evaluate(() => { window.same = true; });
		check(await chat().evaluate(() => +document.getElementById('bonus').dataset.n) >= 1, 'chat: channel points are claimed');
		await chat().locator('.tw5-deleted').click();
		check((await chat().locator('#line').innerText()).includes('secret text'), 'chat: a deleted message can be read');
		await show('#togglefloatingchat');
		const a = await box('#chatbox'), v = await box('#playerbox');
		check(v.width === 1280 && a.width === 340 && /0\.45\)$/.test(await back()), 'floating chat: over the video, see-through', await back());
		await drag('#floatbar', -300, 60);
		const b = await box('#chatbox');
		check(Math.abs(b.x - a.x + 300) < 2 && Math.abs(b.y - a.y - 60) < 2, 'floating chat: moves', JSON.stringify(b));
		await drag('#floatsize', 100, -90);
		const c = await box('#chatbox');
		check(Math.abs(c.width - 440) < 2 && Math.abs(c.height - 330) < 2 && Math.abs(c.x - b.x) < 2 && Math.abs(c.y - b.y) < 2, 'floating chat: resizes', JSON.stringify(c));
		await p.locator('#floatbackground').fill('10'); await sleep(300);
		check(/0\.1\)$/.test(await back()), 'floating chat: background slider', await back());
		if (SHOTS) await p.screenshot({ path: `${SHOTS}/float.png` });
		await show('#togglefullscreen'); await sleep(800);
		check(await p.evaluate(() => !!document.fullscreenElement) && (await box('#chatbox')).width === c.width, 'floating chat: stays in fullscreen');
		check(await chat().evaluate(() => window.same === true), 'floating chat: the chat is not reloaded');
		await show('#togglefullscreen'); await sleep(800);
		await p.reload(); await sleep(3000);
		check(Math.abs((await box('#chatbox')).x - c.x) < 2 && /0\.1\)$/.test(await back()), 'floating chat: place and look are remembered');
		await p.mouse.move(c.x + 50, c.y + 50); await p.locator('#floatdock').click(); await sleep(500);
		check((await box('#chatbox')).x === 940 && !/0\.1\)$/.test(await back()), 'floating chat: docks again', await back());
		check(!(await state(p)).report, 'floating chat: no errors');
		await p.evaluate(() => { document.getElementById('readdeletedchat').click(); document.getElementById('autoclaimpoints').click(); }); await sleep(1200);
		await p.reload(); await sleep(8000);
		check(await chat().evaluate(() => !document.getElementById('bonus').dataset.n && !document.querySelector('.tw5-deleted')), 'chat: both can be turned off');
		await p.evaluate(() => { document.getElementById('readdeletedchat').click(); document.getElementById('autoclaimpoints').click(); }); await sleep(800);
		await p.close();
	},
	async menu() {
		const p = await open('ts'); await sleep(4000);
		const box = () => p.evaluate(() => { const e = document.getElementById('mainmenu'), a = e.offsetParent.getBoundingClientRect(), r = e.getBoundingClientRect(); return { open: e.classList.contains('windowopen'), l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom), W: a.right, H: a.bottom }; });
		const right = async (x, y) => { await p.mouse.click(x, y, { button: 'right' }); await sleep(600); return box(); };
		let b = await right(400, 100); check(b.open && b.l === 400 && b.t === 100, 'menu: opens at the pointer', JSON.stringify(b));
		if (SHOTS) await p.screenshot({ path: `${SHOTS}/menu.png` });
		b = await right(330, 180); check(b.open && b.l === 330 && b.t === 180, 'menu: moves to the pointer', JSON.stringify(b));
		await p.mouse.click(200, 600); await sleep(400);
		b = await right(900, 640); check(b.open && b.r <= b.W && b.b <= b.H && b.t >= 0 && b.r === 900 && b.b === 640, 'menu: stays inside near the corner', JSON.stringify(b));
		await p.mouse.click(200, 600); await sleep(400); check(!(await box()).open, 'menu: a click outside closes it');
		await p.mouse.move(420, 380); await p.locator('[data-wnd-flip=mainmenu]').click(); await sleep(600);
		b = await box(); check(b.open && b.b > 660 && b.r > 880, 'menu: the button opens it in its place', JSON.stringify(b));
		await p.mouse.click(200, 600); await sleep(400); await right(400, 100); await p.locator('#opensettings').click(); await sleep(500); check(await p.locator('#prefs').isVisible() && !(await box()).open, 'menu: opens the settings');
		await right(400, 100); if (SHOTS) await p.screenshot({ path: `${SHOTS}/menusupport.png` });
		const [k, q] = await Promise.all([ctx.waitForEvent('page'), ctx.waitForEvent('request', r => r.url().includes('ko-fi')), p.locator('#opensupport').click()]); await sleep(500); check(q.url() === 'https://ko-fi.com/misguidedfaun' && !q.headers().referer, 'menu: opens the support page', q.url()); check(!(await box()).open, 'menu: closes after it'); await k.close();
		check(!p.errors.length, 'menu: no errors', p.errors.join()); await p.close();
	},
	async offline() {
		const p = await open('ts'); await sleep(6000);
		const st = () => p.evaluate(() => [document.body.dataset.stateval, getComputedStyle(document.getElementById('offline')).display, document.getElementById('offline-title').textContent, document.getElementById('offline-alert').textContent, getComputedStyle(document.querySelector('.spinner')).display].join());
		check((await st()).startsWith('6,none'), 'offline: no screen while playing', await st());
		live.ts = ''; for (let i = 0; i < 30 && !(await st()).startsWith('3'); i++) await sleep(1000);
		check(await st() === '3,flex,ts\'s stream was interrupted,Notify me when live,none', 'offline: screen when the stream ends', await st());
		await sleep(400); if (SHOTS) { const t = await p.addStyleTag({ content: '#stats{display:none!important}' }); await sleep(1500); await p.screenshot({ path: `${SHOTS}/offline.png` }); await t.evaluate(e => e.remove()); }
		await p.locator('#offline-alert').click(); await sleep(900); check((await st()).includes('You will be notified'), 'offline: notify button', await st());
		await p.locator('#offline-alert').click(); await sleep(900); check((await st()).includes('Notify me when live'), 'offline: notify button off', await st());
		await p.locator('#offline-followed').click(); await sleep(500); check(await p.locator('#followed-input').isVisible(), 'offline: opens the Following menu');
		delete live.ts; for (let i = 0; i < 50 && !(await st()).startsWith('6'); i++) await sleep(1000);
		check((await st()).startsWith('6,none'), 'offline: plays again by itself', await st());
		check(!(await state(p)).report && !p.errors.filter(e => !e.includes('404')).length, 'offline: no errors', p.errors.join()); await p.close();
		live.ts = ''; const s = await ctx.newPage(); await s.goto(`chrome-extension://${id}/split.html?c=ts&c=tiktok:nolive&c=fmp4&c=youtube:@youone`); live.youtube = ''; await sleep(7000);
		if (SHOTS) await s.screenshot({ path: `${SHOTS}/offlinesplit.png` }); await s.close(); delete live.ts; delete live.youtube;
	},
	async trouble() {
		const p = await open('ts'); await sleep(7000);
		await p.evaluate(() => { window.was = []; new MutationObserver(() => was.push(document.body.dataset.stateval)).observe(document.body, { attributeFilter: ['data-stateval'] }); });
		const st = () => p.evaluate(() => ({ s: document.body.dataset.stateval, on: getComputedStyle(document.getElementById('trouble')).display !== 'none', title: document.getElementById('trouble-title').textContent, off: document.getElementById('offline-title').textContent, t: document.getElementById('eye').currentTime, list: document.getElementById('variantbroadcast').options.length }));
		const till = async (f, n = 30) => { let s; for (let i = 0; i < n * 2 && !f(s = await st()); i++) await sleep(500); return s; };
		const never3 = () => p.evaluate(() => { const r = !was.includes('3'); was.length = 0; return r; });
		trouble.mode = 'cut'; await sleep(2500); let s = await st(); check(s.s === '6' && !s.on, 'trouble: a short cut is not shown, the buffer plays', JSON.stringify(s)); trouble.mode = ''; await sleep(4000); s = await st(); check(!s.on && await never3(), 'trouble: a short cut does not end the stream', JSON.stringify(s));
		trouble.mode = 'cut'; s = await till(s => s.on); check(s.on && s.title === 'Connection trouble' && await never3(), 'trouble: shown when the buffer is empty', JSON.stringify(s)); if (SHOTS) { await p.addStyleTag({ content: '#stats{display:none!important}' }); await sleep(900); await p.screenshot({ path: `${SHOTS}/trouble.png` }); }
		await sleep(3000); trouble.mode = ''; s = await till(s => s.s === '6'); check(s.s === '6' && !s.on && s.list > 1 && await never3(), 'trouble: plays on by itself', JSON.stringify(s));
		trouble.mode = 'gone'; await sleep(9000); s = await st(); check(!trouble.mode && s.s === '6' && s.list > 1 && await never3(), 'trouble: a new address for the list', JSON.stringify(s));
		trouble.mode = 'busy'; s = await till(s => s.on); check(s.on && s.title === "Twitch isn't answering" && await never3(), 'trouble: the server has it', JSON.stringify(s)); trouble.mode = ''; s = await till(s => s.s === '6'); check(s.s === '6', 'trouble: plays on after that', JSON.stringify(s));
		await sleep(1500); live.ts = ''; s = await till(s => s.s === '3'); check(s.s === '3' && s.off === "ts's stream was interrupted", 'trouble: a stream that stops is interrupted at first', JSON.stringify(s)); if (SHOTS) { await sleep(800); await p.screenshot({ path: `${SHOTS}/interrupted.png` }); } s = await till(s => s.off === 'ts is offline', 35); check(s.off === 'ts is offline', 'trouble: and then offline', s.off); delete live.ts;
		const e = p.errors.filter(e => !/404|503|ERR_|Failed to load/.test(e)); check(!(await state(p)).report && !e.length, 'trouble: no errors', e.join()); await p.close();
	},
	async raid() {
		const p = await open('ts'); await sleep(6000);
		const st = () => p.evaluate(() => [getComputedStyle(document.getElementById('raid')).display, document.getElementById('raid-title').textContent, document.getElementById('raid-text').textContent, document.getElementById('raid-go').textContent].join());
		const at = () => new URL(p.url()).searchParams.get('channel');
		const choose = async n => { await p.evaluate(n => { document.querySelector(`input[name=followraid][value="${n}"]`).click(); }, n); await sleep(300); };
		check(raidTopics().length === 1 && /^raid\.\d+$/.test(raidTopics()[0]), 'raid: listens for the channel', raidTopics().join());
		check((await st()).startsWith('none'), 'raid: nothing shown before', await st());
		raid('raid_update_v2', 'fmp4', 'r0', '999'); await sleep(300); check((await st()).startsWith('none'), 'raid: one from another channel is ignored');
		raid('raid_update_v2', 'fmp4', 'r1'); await sleep(300);
		check(await st() === 'flex,Raid to FMP4,The raid is about to start,Watch FMP4', 'raid: asks', await st());
		if (SHOTS) await p.screenshot({ path: `${SHOTS}/raid.png` });
		raid('raid_cancel_v2', 'fmp4', 'r1'); await sleep(300); check((await st()).startsWith('none'), 'raid: called off');
		raid('raid_update_v2', 'fmp4', 'r2'); await sleep(300); await p.locator('#raid-stay').click(); raid('raid_go_v2', 'fmp4', 'r2'); await sleep(500);
		check((await st()).startsWith('none') && at() === 'ts', 'raid: stay', await st());
		live.ts = ''; for (let i = 0; i < 30 && await p.evaluate(() => document.body.dataset.stateval) !== '3'; i++) await sleep(1000);
		raid('raid_go_v2', 'fmp4', 'r3'); raid('raid_go_v2', 'fmp4', 'r3'); await sleep(500); check((await st()).includes('The raid has started') && at() === 'ts', 'raid: asks on the offline screen', await st());
		const covered = () => p.evaluate(() => { const box = e => e.getBoundingClientRect(), r = box(document.getElementById('raid'));
				return [...document.querySelectorAll('#offline-pic,.offline-title,.offline-text,#offline-alert,#offline-followed,.panel.bottom,.panel.upper')].filter(e => { const b = box(e); return b.width && b.height && b.left < r.right && b.right > r.left && b.top < r.bottom - .5 && b.bottom > r.top + .5; }).map(e => e.id || e.className).concat(r.top < 0 || r.left < 0 || r.right > innerWidth ? ['outside'] : [], [...document.querySelectorAll('.offline-title,.offline-buttons>button')].some(e => box(e).top < 0) ? ['above the window'] : []).join(); });
		// The offline screen's text and buttons stay clear of the question, in windows of every size.
		for (const [width, height] of [[1920, 1080], [1366, 768], [1366, 625], [1280, 720], [1024, 560], [640, 360], [480, 640], [400, 300]]) {
			await p.setViewportSize({ width, height }); await sleep(300);
			const over = await covered();
			check(!over, `raid: clear of the offline screen at ${width}x${height}`, over); if (SHOTS) await p.screenshot({ path: `${SHOTS}/raidoffline-${width}x${height}.png` });
		}
		for (const look of await p.evaluate(() => Object.keys(LOOKS))) {
			await p.evaluate(l => { document.body.className = document.body.className.replace(/look-\w+/, `look-${l}`); }, look); const over = [];
			for (const [width, height] of [[1366, 625], [1024, 480], [640, 360]]) { await p.setViewportSize({ width, height }); await sleep(150); const o = await covered(); if (o) over.push(`${width}x${height} ${o}`); }
			check(!over.length, `raid: clear of the offline screen, ${look}`, over.join('; '));
		}
		await p.evaluate(() => { document.body.className = document.body.className.replace(/look-\w+/, 'look-subtle'); });
		await p.setViewportSize({ width: 1280, height: 720 });
		delete live.ts; await p.locator('#raid-go').click(); await sleep(7000);
		const a = await state(p); check(at() === 'fmp4' && a.t > 2 && !a.report, 'raid: watch the other channel', JSON.stringify(a));
		await choose(2); raid('raid_go_v2', 'ts', 'r4'); await sleep(500); check((await st()).startsWith('none') && at() === 'fmp4', 'raid: setting to stay', await st());
		await choose(1); raid('raid_update_v2', 'ts', 'r5'); await sleep(300); check((await st()).includes('Going there when the raid starts') && at() === 'fmp4', 'raid: setting to follow, before the start', await st());
		raid('raid_go_v2', 'ts', 'r5'); raid('raid_go_v2', 'ts', 'r5'); await sleep(7000); const b = await state(p);
		check(at() === 'ts' && b.t > 2 && !b.paused && !b.report, 'raid: setting to follow', JSON.stringify(b)); check(!p.errors.filter(e => !e.includes('404')).length, 'raid: no errors', p.errors.join());
		await p.mouse.move(300, 300); await p.locator('.panel [data-wnd-flip=prefs]').first().click(); await sleep(400); if (SHOTS) await p.screenshot({ path: `${SHOTS}/raidsetting.png` });
		await choose(0); await sleep(1500); await p.close(); await sleep(500); check(raidTopics().length === 0, 'raid: connection closed');
		const s = await ctx.newPage(); await s.goto(`chrome-extension://${id}/split.html?c=ts&c=fmp4`); await sleep(7000);
		const cards = () => s.evaluate(() => [...document.querySelectorAll('.pane')].map(f => f.contentDocument.getElementById('raid').hidden).join());
		raid('raid_go_v2', 'fmp4', 'r6'); await sleep(500); check(await cards() === 'true,true', 'raid: split view, a channel that is there already', await cards());
		raid('raid_update_v2', 'av1440', 'r7'); await sleep(500); check(await cards() === 'false,false' && (await s.frameLocator('.pane >> nth=0').locator('#raid-text').textContent()).includes('about to'), 'raid: split view asks', await cards()); if (SHOTS) await s.screenshot({ path: `${SHOTS}/raidsplit.png` });
		await s.frameLocator('.pane >> nth=0').locator('#raid-go').click(); await sleep(5000);
		const tabs = await s.evaluate(() => [...document.querySelectorAll('.pane')].map(f => new URLSearchParams(f.contentWindow.location.search).get('channel')).join()); check(tabs === 'av1440,fmp4', 'raid: split view changes only that stream', tabs); await s.close();
	},
	async host() {
		const p = await open('kick:kick-one'); await sleep(7000);
		const st = () => p.evaluate(() => [getComputedStyle(document.getElementById('raid')).display, document.getElementById('raid-title').textContent, document.getElementById('raid-text').textContent, document.getElementById('raid-go').textContent].join());
		const at = () => new URL(p.url()).searchParams.get('channel');
		const choose = async n => { await p.evaluate(n => document.querySelector(`input[name=followraid][value="${n}"]`).click(), n); await sleep(300); };
		check(raidTopics().join() === 'channel.1', 'host: listens for the channel', raidTopics().join());
		check(seen.kick.some(k => k.path === '/api/v1/realtime/connection' && k.origin === 'https://kick.com'), 'host: Origin header');
		hostKick('kick-one'); await sleep(300); check((await st()).startsWith('none'), 'host: being hosted is ignored');
		hostKick('kick-two'); await sleep(300); check(await st() === 'flex,Hosting KICK-TWO,The viewers are being sent there,Watch KICK-TWO', 'host: asks', await st());
		if (SHOTS) await p.screenshot({ path: `${SHOTS}/host.png` });
		await sleep(11000); check(at() === 'kick:kick-one' && (await st()).startsWith('flex'), 'host: only asks'); check(seen.pings > 0 && raidTopics().length === 1, 'host: connection kept', seen.pings);
		await p.locator('#raid-stay').click(); hostKick('kick-two'); await sleep(300); check((await st()).startsWith('none'), 'host: stay', await st()); await p.reload(); await sleep(6000);
		await choose(1); hostKick('kick-two'); await sleep(300); check((await st()).includes('Going there in a few seconds'), 'host: setting to follow, before', await st());
		await p.locator('#raid-stay').click(); await sleep(11000); check(at() === 'kick:kick-one', 'host: stay in time'); await p.reload(); await sleep(6000);
		hostKick('kick-two'); await sleep(19000); const a = await state(p); check(at() === 'kick:kick-two' && a.t > 2 && !a.paused && !a.report, 'host: setting to follow', JSON.stringify(a));
		check(raidTopics().join() === 'channel.2', 'host: listens for the new channel', raidTopics().join()); check(!p.errors.length, 'host: no errors', p.errors.join()); await choose(0); await sleep(1500); await p.close();
	},
	async home() {
		const p = await ctx.newPage(); p.errors = []; p.on('pageerror', e => p.errors.push(String(e)));
		await ctx.addCookies([{ name: 'twilight-user', domain: '.twitch.tv', path: '/', secure: true, sameSite: 'None', value: encodeURIComponent(JSON.stringify({ id: '9', login: 'me', authToken: 'test-token', displayName: 'Me' })) }]);
		await p.goto('https://www.twitch.tv/'); await sleep(1500); await p.click('#tw5-autoredirection');
		await p.waitForURL(/player\.html$/, { timeout: 5000 }).catch(() => {}); await sleep(4000);
		check(/player\.html$/.test(p.url()), 'home: the button opens the player', p.url());
		check(await p.locator('.followed-name').allInnerTexts().then(a => a.join()) === 'FMP4,TS,AV1' && await p.locator('#followed').isVisible(), 'home: with the followed channels');
		check(await p.locator('#chatbox').count() === 0 && await p.locator('.panel.bottom').isHidden() && await p.locator('body').getAttribute('data-stateval') === '7', 'home: no chat, no buttons, no error');
		if (SHOTS) await p.screenshot({ path: `${SHOTS}/home.png` });
		await p.mouse.click(200, 600); await sleep(600); check(await p.locator('#offline-title').innerText() === 'What do you want to watch?' && await p.locator('#followed').isHidden(), 'home: the list can be closed'); if (SHOTS) await p.screenshot({ path: `${SHOTS}/home2.png` });
		await p.locator('#offline-followed').click(); await sleep(500); await p.locator('.followed-item', { hasText: 'TS' }).click(); await sleep(5000);
		const s = await state(p); check(p.url().endsWith('channel=ts') && !s.paused && s.h === 1080, 'home: a channel in the list plays', p.url());
		await p.goto('https://www.twitch.tv/'); await sleep(1500);
		const auto = () => p.locator('#tw5-menu [data-tw5=auto]').getAttribute('aria-checked');
		await p.click('#tw5-autoredirection', { button: 'right' }); check(await p.locator('#tw5-menu').isVisible() && await auto() === 'true', 'home: right click opens a menu'); if (SHOTS) await p.screenshot({ path: `${SHOTS}/homemenu.png` });
		await p.click('#tw5-menu [data-tw5=auto]'); check(await auto() === 'false' && await p.locator('#tw5-autoredirection.tw5-forbidden').count() === 1, 'home: menu switches auto start'); await p.click('#tw5-menu [data-tw5=auto]'); await sleep(300);
		await p.keyboard.press('Escape'); check(await p.locator('#tw5-menu').isHidden(), 'home: Esc closes the menu');
		await p.click('#tw5-autoredirection', { button: 'right' }); const [k, q] = await Promise.all([ctx.waitForEvent('page'), ctx.waitForEvent('request', r => r.url().includes('ko-fi')), p.click('#tw5-menu [data-tw5=support]')]); await sleep(500); check(q.url() === 'https://ko-fi.com/misguidedfaun' && !q.headers().referer && await p.locator('#tw5-menu').isHidden(), 'home: menu opens the support page', q.url()); await k.close();
		await p.click('#tw5-autoredirection', { button: 'right' }); await p.click('#tw5-menu [data-tw5=settings]'); await sleep(3500);
		check(p.url().endsWith('player.html#settings') && await p.locator('#prefs').isVisible(), 'home: menu opens the settings', p.url()); if (SHOTS) await p.screenshot({ path: `${SHOTS}/homeprefs.png` });
		check(!p.errors.length, 'home: no errors', p.errors.join()); await p.close();
	},
	async icon() {
		const t = await ctx.newPage(); await t.goto('https://www.twitch.tv/'); await sleep(1500);
		const src = () => t.locator('#tw5-autoredirection img').getAttribute('src').then(decodeURIComponent);
		check((await src()).includes('fill="#00e5d0"') && await t.locator('#tw5-autoredirection img').evaluate(e => e.naturalWidth > 0), 'icon: teal on the button in Twitch');
		await sw.evaluate(() => { self.icons = []; const set = chrome.action.setIcon.bind(chrome.action); chrome.action.setIcon = o => { icons.push(o.path ? 'path' : [...o.imageData[16].data.slice(4 * (16 * 3 + 8), 4 * (16 * 3 + 8) + 4)].join()); return set(o); }; });
		const p = await open('ts'); await sleep(4000); await p.mouse.move(300, 300); await p.locator('.panel [data-wnd-flip=prefs]').first().click(); await sleep(400); await p.locator('label[for=groupcolor]').click(); await sleep(500);
		await p.locator('#pairsicon > button').nth(5).scrollIntoViewIfNeeded(); if (SHOTS) await p.screenshot({ path: `${SHOTS}/icon.png` });
		await p.locator('#pairsicon > button').nth(5).click(); await sleep(1500);
		check((await src()).includes('fill="#2f6bff"') && (await src()).includes('stroke="#ffffff"'), 'icon: a pair changes the button in Twitch');
		check(await p.evaluate(() => decodeURIComponent(document.querySelector('link[rel=icon]').href).includes('#2f6bff')), 'icon: and the tab');
		check((await sw.evaluate(() => icons.at(-1))) === '47,107,255,255', 'icon: and the toolbar', await sw.evaluate(() => icons.join('|')));
		await p.locator('#sColorIcon').fill('#ff0000'); await sleep(1500); check((await src()).includes('fill="#ff0000"') && (await sw.evaluate(() => icons.at(-1))) === '255,0,0,255', 'icon: own color', await sw.evaluate(() => icons.join('|')));
		await p.locator('#pairsicon > button').nth(0).click(); await sleep(1500); check((await sw.evaluate(() => icons.at(-1))) === 'path', 'icon: back to teal');
		await p.keyboard.press('Escape'); await p.keyboard.press('F1'); await sleep(700); const help = await p.locator('#textnews').innerText(); check(help.startsWith('Start watching') && help.includes('CoolCmd') && await p.locator('#textnews h4').count() === 8, 'help: rewritten'); if (SHOTS) { await p.addStyleTag({ content: '#stats{display:none!important}' }); await p.screenshot({ path: `${SHOTS}/help.png` }); }
		const support = await p.evaluate(() => [...document.querySelectorAll('#support a, #textnews a.support')].map(e => e.href)); check(!support.length || support.length === 2 && support.every(u => /^https:\/\/ko-fi\.com\/\w+$/.test(u)), 'support: link in the help and in All settings, or none yet', support.join());
		if (SHOTS) { await p.evaluate(() => { const e = document.getElementById('textnews'); e.scrollTop = 1e5; }); await sleep(300); await p.screenshot({ path: `${SHOTS}/support.png` }); await p.keyboard.press('v'); await p.locator('label[for=groupallsettings]').click(); await sleep(600); await p.screenshot({ path: `${SHOTS}/support2.png` }); }
		check(!p.errors.length, 'icon: no errors', p.errors.join()); await p.close(); await t.close();
	},
	async banners() {
		const p = await open('fmp4'); await sleep(6000);
		const chat = () => p.frames().find(f => f.url().includes('/chat'));
		const visible = () => chat().evaluate(() => document.querySelector('#giftwrap > :first-child').getBoundingClientRect().height > 0);
		const ticked = () => p.evaluate(() => document.getElementById('hidebonusbanner').checked);
		const shot = async name => { if (SHOTS) { await p.addStyleTag({ content: '#stats{display:none!important}' }); await p.screenshot({ path: `${SHOTS}/${name}.png` }); } };
		check(await visible() && !await ticked() && await chat().locator('#giftwrap > .omniplayer-foldbanner').count() === 1, 'bonus banner: shown with one arrow'); await shot('banners');
		const press = async () => { await chat().locator('.omniplayer-foldbanner').click(); await sleep(700); };
		await press();
		check(!await visible() && await ticked() && await chat().evaluate(() => bannerClicks === 0), 'bonus banner: the arrow folds it and ticks the setting'); await shot('banners2');
		await press(); check(await visible() && !await ticked() && await chat().evaluate(() => bannerClicks === 0), 'bonus banner: the arrow shows it again'); await press();
		await sleep(1000); await p.reload(); await sleep(5000); check(!await visible() && await ticked(), 'bonus banner: stays hidden');
		await p.mouse.move(300, 300); await p.locator('.panel [data-wnd-flip=prefs]').first().click(); await sleep(400); await p.locator('label[for=groupchat]').click(); await sleep(300);
		const box = p.locator('label:has(#hidebonusbanner)'); await box.scrollIntoViewIfNeeded(); await shot('bannersetting');
		await box.click(); await sleep(1200); check(await visible() && !await ticked(), 'bonus banner: the setting shows it again');
		check(!p.errors.length, 'bonus banner: no errors', p.errors.join()); await p.close();
	},
	async tiktok() {
		live.tiktokDropped = 0;
		const p = await open('tiktok:Tik.One'); await sleep(6000);
		const of = () => p.evaluate(() => { const v = document.getElementById('eye'); return { h: v.videoHeight, t: v.currentTime, state: document.body.dataset.stateval, paused: v.paused, q: [...document.getElementById('variantbroadcast').options].map(o => (o.selected ? '*' : '') + o.text).join() }; });
		const plays = async (name, h) => { const a = await of(); await sleep(2500); const b = await of(); check(b.h === h && b.t - a.t > 1.5 && b.state === '6', name, JSON.stringify(b)); return b; };
		const a = await plays('tiktok: plays', 1080);
		check(/^\*1080p \(source\),(?:720p H\.265,)?360p,Audio only$/.test(a.q), 'tiktok: qualities', a.q);
		const text = await p.evaluate(() => ['titlebroadcast', 'countviewers', 'chan-theName'].map(i => document.getElementById(i).textContent).join());
		check(text === 'Tik title,77,Tik One', 'tiktok: title and viewers', text);
		const chat = p.frames().find(f => f.url().includes('omniplayer=chat'));
		const box = await chat.evaluate(() => { const r = document.querySelector('[data-e2e]').getBoundingClientRect(); return [r.x, r.y, r.width === innerWidth, r.height === innerHeight, getComputedStyle(document.getElementById('other')).visibility, document.documentElement.dataset.theme].join(); });
		check(box === '0,0,true,true,hidden,dark' && !seen.tiktok.some(r => r.path.includes('own=1')), 'tiktok: only the chat of its page, without a second stream', box);
		if (SHOTS) await p.screenshot({ path: `${SHOTS}/tiktok.png` });
		await sleep(8000); await plays('tiktok: comes back after the stream broke off', 1080);
		check(seen.tiktok.filter(r => r.path === '1080.flv').length === 2, 'tiktok: connected again once');
		await p.evaluate(() => { const e = document.getElementById('variantbroadcast'); e.selectedIndex = e.length - 2; e.dispatchEvent(new Event('change')); }); await sleep(4000);
		await plays('tiktok: other quality', 360);
		await p.evaluate(() => document.getElementById('toggleaudioonly').click()); await sleep(4000);
		check((await of()).q.endsWith('*Audio only') && (await plays('tiktok: audio only', 0)).t > 0, 'tiktok: audio only in the list');
		await p.evaluate(() => document.getElementById('showvideo').click()); await sleep(4000); await plays('tiktok: back to video', 360);
		await p.evaluate(() => m_Control.StopViewBroadcast()); await sleep(500); check((await of()).paused && (await of()).state === '7', 'tiktok: stops', JSON.stringify(await of()));
		await p.evaluate(() => document.getElementById('togglebroadcast').click()); await sleep(4000); await plays('tiktok: plays on', 360);
		await ctx.addCookies([{ name: 'sessionid', value: 'x', url: 'https://www.tiktok.com/' }]);
		await p.reload(); await sleep(5000); await p.mouse.move(300, 300); await sleep(250); await p.mouse.move(420, 380); await p.locator('#togglefollowed').click(); await sleep(2500);
		const names = await p.locator('.followed-name,#followed-list .followed-site').allTextContents().then(String);
		check(names === 'Tik One,TikTok', 'tiktok: followed live channels', names);
		if (SHOTS) await p.screenshot({ path: `${SHOTS}/tiktoklist.png` });
		await sw.evaluate(() => { self.shownTt = []; const f = chrome.notifications.create.bind(chrome.notifications); chrome.notifications.create = (id, o) => { shownTt.push(id, o.title, o.message); return f(id, o); }; });
		await p.locator('.followed-row .followed-bell').click(); await sleep(700);
		live.tiktok = ''; await sw.evaluate(async () => { await alertsCheck(); const a = await alertsGet(); a['tiktok:tik.one'].nSeenAt = 0; await alertsSave(a); });
		live.tiktok = '72'; await sw.evaluate(() => alertsCheck());
		await sleep(2500); check(await sw.evaluate(() => shownTt.join()) === 'live:tiktok:tik.one,Tik One is live,Tik title', 'tiktok: live alert', await sw.evaluate(() => shownTt.join()));
		await sw.evaluate(() => alertsRun(() => alertsSet('tiktok:tik.one', null)));
		await p.locator('#followed-input').fill('ts'); await p.locator('#followed-splitgo').click(); await sleep(8000);
		const panes = await p.evaluate(() => [...document.querySelectorAll('.pane')].map(f => { const v = f.contentDocument.getElementById('eye'); return `${v.videoHeight}:${v.currentTime > 2}`; }).join() + ' ' + document.querySelector('#chats .active').src);
		check(panes === '360:true,1080:true https://www.tiktok.com/@tik.one/live?omniplayer=chat&dark=1', 'tiktok: next to a Twitch stream', panes);
		check(!p.errors.length, 'tiktok: no errors', p.errors.join()); await p.close(); await ctx.clearCookies();
		live.tiktok = ''; const off = await open('tiktok:tik.one'); await sleep(2500); check(await off.evaluate(() => document.body.dataset.stateval) === '3', 'tiktok: not live is shown as ended'); await off.close();
		const q = await open('tiktok:nobody'); await sleep(2500); check((await state(q)).report.includes('does not exist'), 'tiktok: unknown channel'); await q.close();
	},
	async youtube() {
		await ctx.clearCookies(); // the earlier jobs may have signed in to Twitch
		const p = await open('youtube:%40YouOne'); await sleep(5000);
		const embed = () => p.frames().find(f => f.url().includes('/embed/'));
		const got = () => embed().evaluate(() => got.join());
		const text = () => p.evaluate(() => ['titlebroadcast', 'countviewers', 'chan-theName'].map(i => document.getElementById(i).textContent).join() + document.body.dataset.stateval);
		check(await text() === 'Talk,300,You One6', 'youtube: title, viewers and state', await text());
		check(seen.youtube.find(r => r.path.startsWith('/embed/')).referer === 'https://omniplayer.invalid/', 'youtube: player is told who asks');
		check(await p.frames().find(f => f.url().includes('/live_chat')).evaluate(() => !!document.getElementById('chat')), 'youtube: chat');
		if (SHOTS) await p.screenshot({ path: `${SHOTS}/youtube.png` });
		await p.evaluate(() => { document.body.focus(); }); await p.locator('#togglemute').click(); await p.locator('#togglebroadcast').click(); await sleep(500);
		check(/mute,setVolume:\d+,pauseVideo$/.test(await got()) && (await text()).endsWith('7'), 'youtube: mute and pause buttons', await got() + ' ' + await text());
		await p.locator('#togglebroadcast').click(); await p.locator('#togglemute').click(); await sleep(500);
		check((await text()).endsWith('6') && (await got()).includes('playVideo'), 'youtube: plays on', await text());
		await p.evaluate(() => m_Control.StopViewBroadcast()); await sleep(400); check((await text()).endsWith('7'), 'youtube: the sleep timer can stop it');
		await p.evaluate(() => m_Twitch.play()); await sleep(500);
		const end = async () => { await p.evaluate(() => { m_Sleep.set(1); const n = Date.now; Date.now = () => n() + 61e3; setTimeout(() => { Date.now = n; }, 1500); }); await sleep(2500); };
		const slept = () => p.evaluate(() => ['slept', 'slept-live', 'slept-continue'].map(i => document.getElementById(i).offsetHeight > 0).join());
		await end(); check(await slept() === 'true,true,true' && (await text()).endsWith('7'), 'youtube: message of the sleep timer', await slept()); if (SHOTS) await p.screenshot({ path: `${SHOTS}/slept-youtube.png` });
		await p.locator('#slept-continue').click(); await sleep(600); check(await slept() === 'false,false,false' && (await text()).endsWith('6'), 'youtube: goes on where it was paused', await text());
		await end(); await embed().evaluate(() => { window.old = true; }); await p.locator('#slept-live').click(); await sleep(4000); check((await text()).endsWith('6') && !await embed().evaluate(() => window.old), 'youtube: watch live loads the player again', await text());
		await ctx.addCookies([{ name: 'yt', value: '1', url: 'https://www.youtube.com/', sameSite: 'None', secure: true }]);
		await p.reload(); await sleep(5000); await p.locator('#togglefollowed').click(); await sleep(1200);
		const names = await p.locator('.followed-name,#followed-list .followed-site').allTextContents().then(String);
		check(names === 'You One,YouTube,Tube Two,YouTube', 'youtube: subscribed live channels, the watched one first', names);
		if (SHOTS) await p.screenshot({ path: `${SHOTS}/youtubelist.png` });
		await p.locator('.followed-watched .followed-bell').click(); await sleep(900);
		check(await p.locator('.followed-chip').count() === 1, 'youtube: live alert set', await p.locator('#followed-alertlist').textContent());
		await sw.evaluate(() => { self.shownYt = []; const f = chrome.notifications.create.bind(chrome.notifications); chrome.notifications.create = (id, o) => { shownYt.push(id, o.title, o.message); return f(id, o); }; });
		live.youtube = ''; await sw.evaluate(async () => { await alertsCheck(); const a = await alertsGet(); a['youtube:@youone'].nSeenAt = 0; await alertsSave(a); });
		live.youtube = 'ddddddddddd'; await sw.evaluate(() => alertsCheck());
		await sleep(2500); check(await sw.evaluate(() => shownYt.join()) === 'live:youtube:@youone,youone is live,Talk', 'youtube: live alert', await sw.evaluate(() => shownYt.join()));
		await sw.evaluate(() => alertsRun(() => alertsSet('youtube:@youone', null)));
		await p.locator('#followed-input').fill('ts'); await p.locator('#followed-splitgo').click(); await sleep(7000);
		const chats = await p.evaluate(() => [...document.querySelectorAll('#chats iframe')].map(f => new URL(f.src).host).join() + ' ' + document.getElementById('chat-tabs').innerText.split(/\s+/).join() + ' ' + location.search);
		check(chats === 'www.youtube.com @youone,ts ?c=youtube:@youone&c=ts' || chats === 'www.youtube.com youone,ts ?c=youtube:@youone&c=ts', 'youtube: next to a Twitch stream', chats);
		if (SHOTS) await p.screenshot({ path: `${SHOTS}/youtubesplit.png` });
		check(!p.errors.length, 'youtube: no errors', p.errors.join()); await p.close(); await ctx.clearCookies();
		live.youtube = '';
		const off = await open('youtube:@youone'); await sleep(2500); check(await off.evaluate(() => document.body.dataset.stateval) === '3', 'youtube: not live is shown as ended'); await off.close();
		const q = await open('youtube:@nobody'); await sleep(2500);
		check((await state(q)).report.includes('does not exist'), 'youtube: unknown channel', (await state(q)).report); await q.close();
	},
	async kick() {
		const p = await open('kick:kick-one'); await sleep(8000);
		const s = await state(p);
		check(s.h === 1080 && s.t > 3 && !s.report, 'kick: plays', JSON.stringify(s));
		const top = () => p.evaluate(() => ['titlebroadcast', 'categorybroadcast', 'countviewers', 'chan-theName'].map(i => document.getElementById(i).textContent).join());
		check(await top() === 'Kick title,IRL,4,321,KickOne', 'kick: title, category and viewers', await top());
		check(await p.evaluate(() => document.getElementById('chatbox').src) === 'https://kick.com/popout/kick-one/chat', 'kick: its chat');
		check(seen.kick.length && seen.kick.every(k => k.origin === 'https://kick.com' || k.path.endsWith('/chat')), 'kick: Origin header', JSON.stringify(seen.kick[0]));
		await ctx.addCookies([{ name: 'session_token', value: '1%7Ckick-token', url: 'https://kick.com/' }]);
		const list = async () => { await p.mouse.move(300, 300); await sleep(250); await p.mouse.move(420, 380); if (!await p.locator('#followed-input').isVisible()) await p.locator('#togglefollowed').click(); await sleep(1000); };
		await p.reload(); await sleep(7000); await list();
		check(await p.locator('.followed-name,#followed-list .followed-site').allTextContents().then(String) === 'KickOne,KICK', 'kick: followed channels, without a Twitch sign-in', await p.locator('.followed-name,#followed-list .followed-site').allTextContents().then(String));
		check(await p.locator('.followed-item').first().getAttribute('href').then(h => h.endsWith('?channel=kick%3Akick-one')), 'kick: followed channel link');
		if (SHOTS) await p.screenshot({ path: `${SHOTS}/kick.png` });
		await p.locator('.followed-row .followed-bell').click(); await sleep(700);
		check(await p.locator('.followed-chip').textContent() === 'KickOneKICK', 'kick: live alert set');
		const aNoBell = await p.evaluate(() => { const sOld = document.body.className; const a = Object.keys(LOOKS).filter(sLook => { document.body.className = sOld.replace(/look-\w+/, `look-${sLook}`); return !getComputedStyle(document.querySelector('.followed-chip .followed-bell')).backgroundImage.includes('svg'); }); document.body.className = sOld; return a; });
		check(!aNoBell.length, 'kick: the bell of a live alert shows in every theme', aNoBell.join());
		await sw.evaluate(() => { self.shownKick = []; const f = chrome.notifications.create.bind(chrome.notifications); chrome.notifications.create = (id, o) => { shownKick.push(id, o.title); return f(id, o); }; });
		live['kick-one'] = ''; await sw.evaluate(async () => { await alertsCheck(); const a = await alertsGet(); a['kick:kick-one'].nSeenAt = 0; await alertsSave(a); });
		live['kick-one'] = 77; await sw.evaluate(() => alertsCheck());
		await sleep(2500); check(await sw.evaluate(() => shownKick.join()) === 'live:kick:kick-one,KickOne is live', 'kick: live alert', await sw.evaluate(() => shownKick.join()));
		await sw.evaluate(() => alertsRun(() => alertsSet('kick:kick-one', null)));
		check(!(await sw.evaluate(() => alertsTurnOn('kick:nobody', false))), 'kick: alert for an unknown channel refused');
		await p.locator('#followed-input').fill('ts'); await p.locator('#followed-splitgo').click(); await sleep(8000);
		const panes = () => p.evaluate(() => [...document.querySelectorAll('.pane')].map(f => { const v = f.contentDocument.getElementById('eye'); return `${v.videoHeight}:${v.currentTime > 2}`; }).join() + ' ' + document.getElementById('chat-tabs').innerText.split(/\s+/).join());
		check(await panes() === '1080:true,1080:true kick-one,ts', 'kick: next to a Twitch stream', await panes());
		check(p.url().endsWith('?c=kick:kick-one&c=ts'), 'kick: split view address', p.url());
		check(await p.evaluate(() => document.querySelector('#chats .active').src).then(s => s.startsWith('https://kick.com/')), 'kick: chat in split view');
		if (SHOTS) await p.screenshot({ path: `${SHOTS}/kicksplit.png` });
		check(!p.errors.length, 'kick: no errors', p.errors.join()); await p.close(); await ctx.clearCookies();
		const q = await open('kick:nobody'); await sleep(3000);
		check((await state(q)).report.includes('does not exist'), 'kick: unknown channel', (await state(q)).report); await q.close();
	},
	async audio() {
		const p = await open('fmp4'); await sleep(8000);
		const st = () => p.evaluate(() => ({ t: document.getElementById('eye').currentTime, w: document.getElementById('eye').videoWidth, card: getComputedStyle(document.querySelector('.audioonly-card')).display, q: document.getElementById('variantbroadcast').selectedOptions[0]?.text }));
		const order = await p.evaluate(() => ['volume', 'posn', 'togglesleep', 'toggleaudioonly', 'togglechat'].map(i => document.getElementById(i)).filter(e => e).map(e => Math.round(e.getBoundingClientRect().left)));
		check(order.every((x, i) => !i || x > order[i - 1]) && order[3] < 400, 'bottom bar: sleep timer and audio only after the time', order.join());
		const button = async sel => { await p.mouse.move(300, 300); await sleep(250); await p.mouse.move(420, 380); await sleep(100); await p.locator(sel).click(); };
		await button('#toggleaudioonly'); await sleep(9000);
		let a = await st(); await sleep(3000); let b = await st();
		check(b.t - a.t > 2 && b.card === 'flex' && b.q === 'Audio only', 'audio only: plays on without video', JSON.stringify(b));
		if (SHOTS) await p.screenshot({ path: `${SHOTS}/audio.png` });
		await p.reload(); await sleep(8000); b = await st();
		check(b.card === 'flex' && b.q === 'Audio only' && b.t > 1 && !b.w, 'audio only: stays on after a reload', JSON.stringify(b));
		await button('#showvideo'); await sleep(9000); a = await st(); await sleep(3000); b = await st();
		check(b.card === 'none' && b.w === 1920 && b.t - a.t > 2, 'audio only: back to the same quality', JSON.stringify(b));
		check(!(await state(p)).report && !p.errors.length, 'audio only: no errors', p.errors.join());
		await p.close();
	},
	async alerts() {
		const p = await open('ts'); await sleep(4000); await p.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => window.hiddenNow !== false }); }); // the player shows it itself when it can be seen
		await sw.evaluate(() => { self.shown = []; const f = chrome.notifications.create.bind(chrome.notifications); chrome.notifications.create = (id, o) => { shown.push([id, o.title, o.message]); return f(id, o); }; });
		const shown = () => sw.evaluate(() => JSON.stringify(self.shown));
		await p.mouse.move(300, 300); await sleep(250); await p.mouse.move(420, 380); await p.locator('#togglefollowed').click(); await sleep(400);
		const add = async ch => { await p.locator('#followed-input').fill(ch); await p.locator('#followed-alertgo').click(); await sleep(700); };
		live.av1 = 's1';
		await add('nosuchchannel');
		check(await p.locator('#followed-input.followed-input-invalid').count() === 1 && await p.locator('.followed-chip').count() === 0, 'alerts: unknown channel refused');
		await add('hevc'); await add('av1');
		check(await p.locator('.followed-chip').count() === 2, 'alerts: chosen channels listed');
		if (SHOTS) await p.screenshot({ path: `${SHOTS}/alerts.png` });
		check(!!await sw.evaluate(() => chrome.alarms.get('live-alerts')), 'alerts: check is scheduled');
		await sw.evaluate(() => alertsCheck());
		check(await shown() === '[]', 'alerts: nothing for a channel that was already live', await shown());
		live.hevc = 's2'; live.fmp4 = 's3';
		await sw.evaluate(() => alertsCheck()); await sw.evaluate(() => alertsCheck());
		check(await shown() === JSON.stringify([['live:hevc', 'HEVC is live', 'Hearthstone\nHi']]), 'alerts: one notification, only for the chosen channel', await shown());
		live.hevc = 's4'; await sw.evaluate(() => alertsCheck());
		check(JSON.parse(await shown()).length === 1, 'alerts: quiet when a stream restarts');
		live.hevc = ''; live.av1 = 's9';
		await sw.evaluate(async () => { const a = await alertsGet(); a.hevc.nSeenAt = 0; await alertsSave(a); await alertsCheck(); }); live.hevc = 's5';
		console.log('     waiting for the browser to check by itself');
		for (let i = 0; i < 75 && JSON.parse(await shown()).length < 2; i++) await sleep(1000);
		check(JSON.parse(await shown()).length === 2, 'alerts: scheduled check notifies', await shown());
		await p.locator('.followed-chip .followed-bell').first().click(); await sleep(500); await p.locator('.followed-chip .followed-bell').first().click(); await sleep(500);
		check(!await sw.evaluate(() => chrome.alarms.get('live-alerts')) && !await p.locator('#followed-alerts').isVisible(), 'alerts: can be turned off');
		check(!p.errors.length, 'alerts: no errors', p.errors.join());
		await p.close();
	},
	async agree() {
		const page = async fn => { const p = await ctx.newPage(); await p.goto(`chrome-extension://${id}/manifest.json`); const a = await p.evaluate(fn); await p.close(); return a; };
		await page(() => localStorage.clear()); await sw.evaluate(async () => { await chrome.storage.local.remove(['nAgreed', 'bAgreeDeclined', 'oLiveAlertsOff']); await alertsRun(() => {}); await chrome.storage.sync.clear(); });
		await ctx.addCookies([{ name: 'twilight-user', domain: '.twitch.tv', path: '/', secure: true, sameSite: 'None', value: encodeURIComponent(JSON.stringify({ id: '9', login: 'me', authToken: 'test-token', displayName: 'Me' })) }]);
		const asked = [], listen = r => { if (/^https?:/.test(r.url())) asked.push(r.url()); }; ctx.on('request', listen); live.ts = 'n1';
		await sw.evaluate(async () => { await alertsSave({ ts: { sName: 'TS', sStream: 'n1', nSeenAt: 0 } }); globalThis.queries = 0; const f = fetch; globalThis.fetch = (...a) => { queries++; return f(...a); }; await alertsCheck(); });
		check(await sw.evaluate(() => queries) === 0, 'agree: no live alerts before');
		let p = await ctx.newPage(); p.errors = []; p.on('pageerror', e => p.errors.push(String(e)));
		await p.goto(`chrome-extension://${id}/player.html?channel=ts`).catch(() => {}); await sleep(2000);
		check(p.url().includes('agree.html?to=player.html') && await p.locator('#agree').isVisible() && !asked.length, 'agree: asks first, nothing requested', p.url() + asked.join());
		if (SHOTS) await p.screenshot({ path: `${SHOTS}/agree.png` }); await p.setViewportSize({ width: 420, height: 500 }); check(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'agree: fits a small window'); if (SHOTS) await p.screenshot({ path: `${SHOTS}/agree-small.png` }); await p.setViewportSize({ width: 1280, height: 720 });
		await p.goto(`chrome-extension://${id}/split.html?channels=ts,av1`).catch(() => {}); await sleep(1500); check(p.url().includes('agree.html?to=split.html') && !asked.length, 'agree: split view asks too', p.url());
		await p.goto('https://www.twitch.tv/ts').catch(() => {}); await sleep(2500); check(p.url().includes('agree.html') && !asked.some(u => u.includes('gql')), 'agree: a channel on Twitch opens it, without looking it up', p.url());
		await p.locator('#not-now').click(); await sleep(2500); check(p.url().startsWith('https://www.twitch.tv/ts'), 'agree: Not now goes to the channel on Twitch and stays there', p.url()); check(!await page(() => localStorage.getItem('nAgreed')), 'agree: Not now is no yes');
		await p.goto(`chrome-extension://${id}/player.html?channel=ts#x`).catch(() => {}); await sleep(1500); check(await p.locator('#agree').isVisible(), 'agree: asks again when opened');
		await p.locator('#agree').click(); await sleep(6000); const s = await state(p); check(p.url().endsWith('player.html?channel=ts#x') && s.frames > 0, 'agree: then it plays', JSON.stringify([p.url(), s])); check(!p.errors.length, 'agree: no errors', p.errors.join());
		await sw.evaluate(() => alertsCheck()); check(await sw.evaluate(() => queries) > 0, 'agree: live alerts after', await sw.evaluate(async () => JSON.stringify([typeof queries, queries, await alertsGet(), await getAgreed(), alertsChecking]))); await p.close();
		p = await open('ts'); await sleep(1500); check(p.url().includes('player.html'), 'agree: not asked again'); await p.evaluate(() => localStorage.clear()); await p.reload().catch(() => {}); await sleep(1500); check(p.url().endsWith('player.html?channel=ts'), 'agree: not asked again when only localStorage is lost', p.url()); await p.close();
		p = await ctx.newPage(); await p.goto('https://www.twitch.tv/ts').catch(() => {}); await sleep(3000); check(p.url().includes('player.html?channel=ts'), 'agree: Twitch opens the player by itself again', p.url()); await p.close();
		// Who agreed to the text before the sync is asked again. Until then the alerts go on, but not the sync.
		await page(() => localStorage.clear()); await sw.evaluate(async () => { await chrome.storage.local.set({ nAgreed: 1, bAgreeDeclined: false }); await alertsRun(() => {}); await chrome.storage.sync.clear(); queries = 0; await alertsRun(() => alertsSet('fmp4', { sName: 'FMP4', sStream: '', nSeenAt: 0 })); await alertsCheck(); });
		check(await sw.evaluate(async () => queries > 0 && !Object.keys(await chrome.storage.sync.get(null)).length), 'agree: after an older text, alerts but no sync', await sw.evaluate(async () => JSON.stringify([queries, await chrome.storage.sync.get(null)])));
		p = await ctx.newPage(); await p.goto(`chrome-extension://${id}/player.html?channel=ts`).catch(() => {}); await sleep(1500); await p.locator('#agree').click(); await sleep(1500);
		check(await sw.evaluate(async () => Object.keys(await chrome.storage.sync.get(null)).includes('alert.fmp4')), 'agree: then the sync'); await p.close(); await sw.evaluate(() => alertsRun(() => alertsSet('fmp4', null)));
		ctx.off('request', listen); delete live.ts; await sw.evaluate(() => alertsSave({})); await ctx.clearCookies();
	},
	async clicks() {
		const p = await open('ts'); await sleep(4500); await p.addStyleTag({ content: '#stats{display:none!important}' });
		const st = () => p.evaluate(() => ({ state: m_Control.GetState(), mute: m_Settings.Get('bMute'), full: !!document.fullscreenElement, wnd: document.body.getAttribute('data-wnd-opened') || '', chat: m_Settings.Get('nStateChat') }));
		const set = (id, v) => p.evaluate(([id, v]) => { const e = document.getElementById(id); e.value = v; e.dispatchEvent(new Event('change', { bubbles: true })); }, [id, String(v)]);
		const vals = () => p.evaluate(() => ['nClickLeft', 'nClickMiddle', 'nClickRight', 'nClickDouble'].map(i => document.getElementById(i).value).join());
		const click = async (button, n = 1) => { await p.mouse.click(...(button === 'left' ? [150, 300] : [600, 200]), { button, clickCount: n }); await sleep(700); return st(); };
		const a = await st(); check(await vals() === '0,2,4,3', 'clicks: standard', await vals());
		let s = await click('left'); check(JSON.stringify(s) === JSON.stringify(a), 'clicks: left does nothing', JSON.stringify(s));
		s = await click('middle'); check(s.mute !== a.mute, 'clicks: middle mutes'); await click('middle');
		s = await click('right'); check(s.wnd === 'mainmenu', 'clicks: right opens the menu'); s = await click('left'); check(!s.wnd, 'clicks: left closes the menu');
		await set('nClickLeft', 1); s = await click('left'); check(s.state !== a.state, 'clicks: left pauses', JSON.stringify([a, s])); await sleep(500); s = await click('left'); await sleep(2500); s = await st(); check(s.state === a.state, 'clicks: left plays again', JSON.stringify(s));
		await click('right'); s = await click('left'); check(!s.wnd && s.state === a.state, 'clicks: closing the menu does not pause', JSON.stringify(s));
		await p.mouse.dblclick(150, 300); await sleep(900); s = await st(); check(s.full && s.state === a.state, 'clicks: a double click is only full screen', JSON.stringify(s)); await p.mouse.dblclick(150, 300); await sleep(900); check(!(await st()).full, 'clicks: a double click leaves full screen');
		await set('nClickLeft', 3); s = await click('left'); check(s.full, 'clicks: left is full screen'); s = await click('left'); check(!s.full, 'clicks: left leaves full screen'); await p.mouse.dblclick(150, 300); await sleep(900); check((await st()).full, 'clicks: a double click then is full screen once'); await sleep(300); await click('left');
		await set('nClickDouble', 2); await p.mouse.dblclick(150, 300); await sleep(900); s = await st(); check(s.mute !== a.mute && !s.full, 'clicks: double click mutes, without full screen', JSON.stringify(s)); await p.mouse.dblclick(150, 300); await sleep(900); check((await st()).mute === a.mute, 'clicks: double click unmutes');
		await set('nClickLeft', 0); await set('nClickDouble', 0); await p.mouse.dblclick(150, 300); await sleep(900); check(!(await st()).full && (await st()).mute === a.mute, 'clicks: double click does nothing'); await set('nClickLeft', 3); await set('nClickDouble', 3);
		await set('nClickRight', 1); s = await click('right'); check(!s.wnd && s.state !== a.state, 'clicks: right pauses'); await click('right'); await sleep(2500);
		await set('nClickRight', 5); const c = (await st()).chat; s = await click('right'); check(s.chat !== c && !s.wnd, 'clicks: right hides the chat'); await click('right');
		await set('nClickMiddle', 4); s = await click('middle'); check(s.wnd === 'mainmenu', 'clicks: middle opens the menu'); s = await click('left'); check(!s.wnd && !s.full, 'clicks: beside the menu, left only closes it');
		await set('nClickMiddle', 0); s = await click('middle'); check(s.mute === a.mute && !s.wnd, 'clicks: middle does nothing');
		await sleep(700); await p.reload(); await sleep(4000); await p.addStyleTag({ content: '#stats{display:none!important}' }); check(await vals() === '3,0,5,3', 'clicks: remembered', await vals());
		await p.evaluate(() => { m_Settings.Change('nClickMiddle', -1); m_Settings.Change('bChangeVolumeWheel', false); m_Clicks.update(); }); check(await vals() === '3,0,5,3', 'clicks: the wheel was off in an older version'); await set('changevolumewheel', 5); check(await vals() === '3,0,5,3', 'clicks: turning the wheel on leaves the middle button');
		await set('nClickLeft', 0); await set('nClickMiddle', 2); await set('nClickRight', 4);
		await p.setViewportSize({ width: 1280, height: 800 }); await p.evaluate(() => { m_Window.doOpen('prefs'); document.getElementById('groupinterface').click(); }); await sleep(600);
		check(await p.evaluate(() => { const g = [...document.querySelectorAll('.groupsettings')].find(e => e.offsetHeight > 0); return g.scrollWidth <= g.clientWidth + 1; }), 'clicks: settings fit'); if (SHOTS) await p.locator('#prefs').screenshot({ path: `${SHOTS}/clicks.png` });
		check(!p.errors.length, 'clicks: no errors', p.errors.join()); await p.close();
	},
	async notice() {
		const p = await open('ts'); await sleep(5000); await p.addStyleTag({ content: '#stats{display:none!important}' });
		const st = () => p.evaluate(() => { const g = i => document.getElementById(i), b = g('livenotice').getBoundingClientRect(), t = g('livenotice-time').getBoundingClientRect(), r = g('playerbox').getBoundingClientRect(); return { on: b.height > 0, title: g('livenotice-title').textContent, text: g('livenotice-text').textContent, bar: Math.round(t.width / b.width * 100), in: b.left >= r.left && b.right <= r.right && b.top >= r.top && t.bottom <= b.bottom && b.bottom - t.bottom < 13, vis: document.visibilityState }; });
		const set = (sLogin, bOn) => p.evaluate(m => { chrome.runtime.sendMessage({ sRequest: 'LiveAlert', bKnown: true, ...m }); }, { sLogin, bOn });
		delete live.hevc; delete live.fmp4; for (const c of ['hevc', 'fmp4', 'ts']) await set(c, true); await sleep(1200); live.ts = 'n1'; await sw.evaluate(async () => { const a = await alertsGet(); a.ts.sStream = 'old'; a.ts.nSeenAt = 0; await alertsSave(a); await alertsCheck(); }); await sleep(500);
		let s = await st(); check(!s.on, 'live notice: not for the channel that is being watched', JSON.stringify(s));
		live.hevc = 'n2'; live.fmp4 = 'n3'; await sw.evaluate(() => alertsCheck()); await sleep(600); s = await st();
		check(s.on && /^(HEVC|FMP4) is live$/.test(s.title) && s.text === 'Hearthstone' && s.bar > 85 && s.in, 'live notice: shown with a full bar', JSON.stringify(s));
		const first = s.title; await p.mouse.move(300, 400); await sleep(5000); const later = await st(); check(later.bar < 80 && later.bar > 55, 'live notice: the bar shrinks', JSON.stringify(later));
		for (const look of await p.evaluate(() => Object.keys(LOOKS))) { await p.evaluate(l => { const e = document.getElementById('look-prefs'); e.value = l; e.dispatchEvent(new Event('change', { bubbles: true })); }, look); await p.locator('#livenotice').hover(); await sleep(150); check((await st()).in, `live notice: ${look}`); if (SHOTS) await p.locator('#playerbox').screenshot({ path: `${SHOTS}/notice-${look}.png` }); }
		const a = await st(); await sleep(1500); check(Math.abs((await st()).bar - a.bar) <= 1, 'live notice: waits while the pointer is on it'); await p.locator('#livenotice-close').click(); await sleep(300);
		s = await st(); check(s.on && s.title !== first, 'live notice: the next one after Close', JSON.stringify(s)); await p.mouse.move(300, 400);
		await p.setViewportSize({ width: 420, height: 300 }); await sleep(400); check((await st()).in, 'live notice: fits a small player', JSON.stringify(await st())); if (SHOTS) await p.screenshot({ path: `${SHOTS}/notice-small.png` }); await p.setViewportSize({ width: 1280, height: 720 });
		await sleep(20500); s = await st(); check(!s.on && p.url().includes('=ts'), 'live notice: goes away by itself, the stream stays', JSON.stringify(s));
		await sw.evaluate(async () => { const a = await alertsGet(); a.hevc.sStream = 'old'; a.hevc.nSeenAt = 0; await alertsSave(a); await alertsCheck(); }); await sleep(500); await p.locator('#livenotice-go').click(); await sleep(2500); check(p.url().includes('channel=hevc'), 'live notice: Watch opens the channel', p.url());
		for (const c of ['hevc', 'fmp4', 'ts']) await set(c, false); await sleep(500); check(!p.errors.length, 'live notice: no errors', p.errors.join()); live.ts = 'n1'; delete live.hevc; delete live.fmp4; delete live.ts; await p.close();
	},
	async desktop() {
		await sw.evaluate(() => { self.shown = []; self.create = chrome.notifications.create; chrome.notifications.create = id => { shown.push(id); return Promise.resolve(id); }; });
		const shown = async () => { await sleep(2600); return sw.evaluate(() => shown.splice(0).sort().join()); };
		const news = (...as) => sw.evaluate(async as => { const a = await alertsGet(); for (const s of as) { a[s].sStream = 'old'; a[s].nSeenAt = 0; } await alertsSave(a); await alertsCheck(); }, as);
		const hide = (p, b) => p.evaluate(b => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => b }); document.dispatchEvent(new Event('visibilitychange')); }, b);
		const on = p => p.evaluate(() => !document.getElementById('livenotice').hidden);
		let p = await open('ts'); await sleep(3000); live.hevc = 'd1'; live.fmp4 = 'd2'; live.ts = 'd3';
		for (const c of ['hevc', 'fmp4', 'ts']) await p.evaluate(sLogin => { chrome.runtime.sendMessage({ sRequest: 'LiveAlert', bKnown: true, sLogin, bOn: true }); }, c); await sleep(1500);
		await news('hevc'); let r = await shown(); check(r === '' && await on(p), 'desktop notification: not when the player shows it', r);
		await p.locator('#livenotice-close').click(); await hide(p, true); await news('hevc'); r = await shown(); check(r === 'live:hevc' && !await on(p), 'desktop notification: when the player is hidden', r);
		const q = await open('fmp4'); await sleep(3000); await news('hevc'); r = await shown(); check(r === '' && await on(q) && !await on(p), 'desktop notification: not when another player shows it', r); await q.close();
		for (const [v, hidden, desk, own] of [[1, false, 'live:hevc', true], [2, false, 'live:hevc', false], [3, false, '', true], [3, true, '', false], [1, true, 'live:hevc', false]]) {
			await hide(p, hidden); await p.evaluate(v => { const e = document.getElementById('nLiveNotice'); e.value = v; e.dispatchEvent(new Event('change', { bubbles: true })); }, v); await sleep(600);
			await news('hevc'); r = await shown(); check(r === desk && await on(p) === own, `live notifications: choice ${v}, player ${hidden ? 'hidden' : 'visible'}`, r); if (own) await p.locator('#livenotice-close').click();
		}
		await p.reload(); await sleep(3000); check(await p.evaluate(() => document.getElementById('nLiveNotice').value) === '1', 'live notifications: the choice is kept'); await p.evaluate(() => { const e = document.getElementById('nLiveNotice'); e.value = 0; e.dispatchEvent(new Event('change', { bubbles: true })); }); await sleep(600);
		await hide(p, false); await news('hevc', 'fmp4'); r = await shown(); check(r === '' && await on(p), 'desktop notification: two at once, the second waits', r);
		await hide(p, true); r = await shown(); check(/^live:(hevc|fmp4)$/.test(r), 'desktop notification: the waiting one when the player gets hidden', r);
		await hide(p, false); await p.locator('#livenotice-close').click(); await news('hevc', 'fmp4'); await sleep(500); await p.locator('#livenotice-go').click(); r = await shown(); check(/^live:(hevc|fmp4)$/.test(r) && !p.url().includes(`=${r.slice(5)}`), 'desktop notification: the waiting one after Watch', `${r} ${p.url()}`);
		check(!p.errors.length, 'desktop notification: no errors', p.errors.join());
		const kept = await ctx.newPage(); await kept.goto(`chrome-extension://${id}/manifest.svg`); await p.close(); await news('hevc'); r = await shown(); check(r === 'live:hevc', 'desktop notification: when no player is open', r); await kept.close();
		p = await open('ts'); for (const c of ['hevc', 'fmp4', 'ts']) await p.evaluate(sLogin => { chrome.runtime.sendMessage({ sRequest: 'LiveAlert', bKnown: true, sLogin, bOn: false }); }, c); await sleep(700);
		await sw.evaluate(() => { chrome.notifications.create = self.create; }); delete live.hevc; delete live.fmp4; delete live.ts; await p.close();
	},
	async stuck() {
		const p = await open('ts'); await sleep(3000); await p.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => window.hiddenNow !== false }); });
		const kept = () => p.evaluate(() => chrome.storage.local.get('oLiveAlerts').then(o => Object.keys(o.oLiveAlerts || {}).sort().join()));
		const set = (sLogin, bOn, bKnown = true) => p.evaluate(m => { chrome.runtime.sendMessage({ sRequest: 'LiveAlert', ...m }); }, { sLogin, bOn, bKnown });
		await sw.evaluate(() => { self.shown = []; const f = chrome.notifications.create.bind(chrome.notifications); chrome.notifications.create = (id, o) => { shown.push(id); return shown.length === 1 ? Promise.reject(new Error('refused')) : f(id, o); }; });
		await set('hevc', true); await set('fmp4', true); await set('kick:kick-one', true); await sleep(1500); check(await kept() === 'fmp4,hevc,kick:kick-one', 'alerts, a site that hangs: set', await kept());
		live.hang = 'kick.com'; live.hevc = 'h1'; live.fmp4 = 'h2';
		await sw.evaluate(() => { alertsCheck(); }); await sleep(1000);
		await set('av1', true); await set('kick:kick-two', true); await sleep(1500);
		check(await kept() === 'av1,fmp4,hevc,kick:kick-one,kick:kick-two', 'alerts, a site that hangs: a bell is saved at once', await kept());
		await set('av1', false); await sleep(500); check(!(await kept()).includes('av1'), 'alerts, a site that hangs: a bell is turned off at once', await kept());
		const shared = () => sw.evaluate(async () => Object.entries(await chrome.storage.sync.get(null)).filter(([k]) => k.startsWith('alert.')).map(([k, v]) => k.slice(6) + (v.nOffAt ? '-' : '+')).sort().join());
		check((await shared()).includes('av1-,') && (await shared()).includes('kick:kick-two+'), 'alerts: the list is in the browser\'s sync', await shared());
		await sw.evaluate(() => chrome.storage.sync.set({ 'alert.ts': { sName: 'From Laptop', nSetAt: Date.now() }, 'alert.hevc': { nOffAt: Date.now() + 1 } })); await sleep(700);
		check((await kept()).includes('ts') && !(await kept()).includes('hevc') && await p.evaluate(() => document.getElementById('followed-alertlist').textContent.includes('From Laptop')), 'alerts: changes on another computer come in', await kept());
		await sw.evaluate(() => alertsRun(() => alertsSet('ts', null))); await sw.evaluate(() => alertsRun(() => alertsSet('hevc', { sName: 'hevc', sStream: '', nSeenAt: 0 })));
		await sleep(20000); const shown = await sw.evaluate(() => shown.sort().join());
		check(shown === 'live:fmp4,live:hevc', 'alerts, a site that hangs: the other channels are announced, also after a refused one', shown);
		delete live.hang; for (const c of (await kept()).split(',')) await set(c, false); delete live.hevc; delete live.fmp4; await sleep(500); check(await kept() === '', 'alerts, a site that hangs: all off'); await p.close();
	},
	async chats() {
		const p = await ctx.newPage(); await p.goto(`chrome-extension://${id}/split.html?c=ts&c=fmp4&c=ts2`.replace('&c=ts2', '&c=uhd')); await sleep(6000);
		const now = () => p.evaluate(() => [document.querySelector('#chats .active').src, document.querySelector('[aria-selected=true]').textContent, document.querySelector('.chat-owner').src, document.querySelectorAll('#chats iframe').length]);
		check((await now())[1] === 'ts' && (await now())[3] === 1, 'chat tabs: first chat is shown', JSON.stringify(await now()));
		await p.locator('#chat-tabs button', { hasText: 'uhd' }).click(); await sleep(1500);
		let n = await now(); check(n[0].includes('/uhd/') && n[2].includes('=uhd') && n[3] === 2, 'chat tabs: choose another', JSON.stringify(n));
		if (SHOTS) await p.screenshot({ path: `${SHOTS}/chats.png` });
		const marked = p.frames().find(f => f.url().includes('/ts/')); await marked.evaluate(() => { window.kept = 1; });
		await p.locator('#chat-tabs button', { hasText: 'ts' }).click();
		check((await now())[1] === 'ts' && await marked.evaluate(() => window.kept) === 1, 'chat tabs: going back does not reload the chat');
		await p.locator('#chat-tabs button', { hasText: 'uhd' }).click();
		await p.mouse.move(900, 500); await sleep(250);
		const f = p.frames().find(f => f.url().includes('channel=uhd')); await f.evaluate(() => document.getElementById('closepane').click()); await sleep(800);
		n = await now(); check(n[1] === 'ts' && await p.locator('#chat-tabs button').count() === 2 && n[3] === 1, 'chat tabs: closing a stream removes its tab', JSON.stringify(n));
		await p.close();
	},
	// The text of everything that can be pointed at must be readable in every look, also under the pointer. CONTRAST=neon,wood: only these looks.
	async contrast() {
		await ctx.addCookies([{ name: 'twilight-user', domain: '.twitch.tv', path: '/', secure: true, sameSite: 'None', value: encodeURIComponent(JSON.stringify({ id: '9', login: 'me', authToken: 'test-token', displayName: 'Me' })) }]); // for a Following list with channels
		const p = await open('ts'); await sleep(5000); await p.addStyleTag({ content: '*,*::before,*::after{transition:none!important;animation:none!important}#stats{display:none!important}.t-hide,.t-hide *{-webkit-text-fill-color:#0000!important;text-shadow:none!important}.t-hide svg{visibility:hidden!important}' });
		const b = await ctx.newPage(); await b.goto(`chrome-extension://${id}/report.html`); await p.bringToFront();
		const looks = (await p.evaluate(() => Object.keys(LOOKS))).filter(l => !process.env.CONTRAST || process.env.CONTRAST.split(',').includes(l));
		// Marks the elements of a window, and reads the texts and icons of one of them.
		const mark = sel => p.evaluate(sel => { document.querySelectorAll('[data-t]').forEach(e => e.removeAttribute('data-t')); let n = 0; for (const e of document.querySelectorAll(sel)) if (e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && e.offsetHeight) e.dataset.t = n++; return n; }, sel);
		const read = n => p.evaluate(n => {
			const e = document.querySelector(`[data-t="${n}"]`), r = e.getBoundingClientRect(), out = [], hex = c => c.startsWith('rgb') && c.match(/[\d.]+/g).map(Number);
			const add = (x, q, c, what) => { let o = 1; for (let a = x; a && !a.classList.contains('wnd'); a = a.parentElement) o *= getComputedStyle(a).opacity; if (hex(c) && q.width > 1 && q.height > 1) out.push({ x: q.x, y: q.y, w: q.width, h: q.height, c: hex(c), o, what }); };
			const w = document.createTreeWalker(e, NodeFilter.SHOW_TEXT); while (w.nextNode()) { const t = w.currentNode, x = t.parentElement; if (!t.data.trim() || x.closest('svg,option') || !x.checkVisibility({ visibilityProperty: true })) continue; const g = document.createRange(); g.selectNodeContents(t); add(x, g.getBoundingClientRect(), getComputedStyle(x).webkitTextFillColor, t.data.trim()); }
			if (e.matches('select')) add(e, r, getComputedStyle(e).color, e.selectedOptions[0]?.text || '');
			for (const v of e.querySelectorAll('svg')) add(v, v.getBoundingClientRect(), getComputedStyle(v).fill, 'icon');
			e.classList.add('t-hide'); return { out, x: r.x, y: r.y, w: r.width, h: r.height, id: e.id || e.className || e.tagName };
		}, n);
		const windows = { menu: ['mainmenu', '.mainmenu .menubox-menuitem'], followed: ['followed', '.followed :is(a,button)'], sleep: ['sleep', '.sleep :is(label,button)'], sound: ['sound', '.sound :is(label,button,select)'], panel: ['', '.panel :is(a,button)'],
			...Object.fromEntries(['basic', 'chat', 'captions', 'interface', 'color', 'buffering', 'allsettings'].map(g => ['settings ' + g, ['prefs', '.prefs :is(.headersettings,label.radiobtn-marker,button,select,.setting-theName)', g]])) };
		const only = process.env.WINDOWS?.split(',') || ['menu', 'followed', 'panel'];
		for (const look of looks) {
			await p.evaluate(l => { const e = document.getElementById('look-prefs'); e.value = l; e.dispatchEvent(new Event('change', { bubbles: true })); }, look);
			await p.evaluate(() => document.body.classList.add('captionson', 'soundon')); // the buttons that show that something is on
			for (const [name, [wnd, sel, group]] of Object.entries(windows)) {
				if (!only.includes(name.split(' ')[0])) continue;
				await p.mouse.move(100, 300); if (wnd && !await p.locator('#' + wnd).isVisible()) await p.evaluate(w => document.querySelector(`.panel [data-wnd-flip=${w}]`).click(), wnd); if (group) await p.evaluate(g => document.getElementById('group' + g)?.click(), group); await sleep(300);
				const bad = [], n = await mark(sel);
				for (let i = 0; i < n; i++) {
					const e = p.locator(`[data-t="${i}"]`); if (!await e.count()) continue; await e.scrollIntoViewIfNeeded(); const q = await e.boundingBox(); if (!q) continue; await p.mouse.move(q.x + q.width / 2, q.y + q.height / 2); await p.waitForTimeout(30);
					const r = await read(i); if (!r.out.length || r.w < 2) { await p.evaluate(() => document.querySelector('.t-hide')?.classList.remove('t-hide')); continue; }
					const png = (await p.screenshot({ clip: { x: r.x, y: r.y, width: r.w, height: r.h } })).toString('base64'); await p.evaluate(() => document.querySelector('.t-hide')?.classList.remove('t-hide'));
					bad.push(...await b.evaluate(async ({ png, r }) => {
						const im = await createImageBitmap(await (await fetch('data:image/png;base64,' + png)).blob()), c = new OffscreenCanvas(im.width, im.height).getContext('2d'); c.drawImage(im, 0, 0);
						const lum = v => { const f = v.slice(0, 3).map(x => (x /= 255) <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4); return .2126 * f[0] + .7152 * f[1] + .0722 * f[2]; };
						return r.out.map(t => { const x = Math.max(0, t.x - r.x), y = Math.max(0, t.y - r.y), w = Math.min(t.w, im.width - x), h = Math.min(t.h, im.height - y); if (w < 1 || h < 1) return; const d = c.getImageData(x, y, Math.ceil(w), Math.ceil(h)).data, all = [], a = (t.c[3] ?? 1) * t.o;
							for (let i = 0; i < d.length; i += 4) { const g = [d[i], d[i + 1], d[i + 2]], m = lum(t.c.slice(0, 3).map((v, k) => v * a + g[k] * (1 - a))), l = lum(g); all.push((Math.max(m, l) + .05) / (Math.min(m, l) + .05)); }
							all.sort((x, y) => x - y); return { id: r.id, what: t.what, c: +all[all.length >> 2].toFixed(1) }; }).filter(t => t && t.c < (t.what === 'icon' ? 2 : 3)); }, { png, r }));
				}
				check(n && !bad.length, `readable, ${look}: ${name} (${n})`, bad.map(t => `${t.what} [${t.id}] ${t.c}`).join('; '));
			}
		}
		await b.close(); await p.close();
	},
	async slow() {
		const p = await open('ts'); await sleep(8000);
		const st = () => p.evaluate(() => { const g = i => document.getElementById(i), v = g('variantbroadcast'); return { h: g('eye').videoHeight, q: v.selectedOptions[0]?.text, cls: document.body.className, chat: document.querySelectorAll('iframe[src*="/chat"]').length, anim: g('animationinterface').checked, dis: g('animationinterface').disabled, unload: document.querySelector('[name=stateclosedchat][value="0"]').checked, slow: g('slowcomputer').checked, moving: document.getAnimations().filter(a => a instanceof CSSAnimation).length }; });
		await p.evaluate(() => { document.querySelector('[name=stateclosedchat][value="1"]').click(); const e = document.getElementById('look-prefs'); e.value = 'ocean'; e.dispatchEvent(new Event('change', { bubbles: true })); }); await sleep(500);
		const a = await st(); check(a.h === 1080 && a.moving > 0 && !a.unload && a.anim && !a.slow, 'slow computer: off at first', JSON.stringify(a));
		await p.evaluate(() => m_Chat.ToggleStatePanel()); await sleep(500); check((await st()).chat === 1, 'slow computer: the closed chat is still loaded');
		const flip = async () => { await p.mouse.move(300, 300); if (!await p.locator('#prefs').isVisible()) await p.locator('.panel [data-wnd-flip=prefs]').first().click(); await p.evaluate(() => document.getElementById('groupbasic').click()); await sleep(300); await p.locator('label:has(#slowcomputer)').click(); await sleep(9000); };
		await flip(); const b = await st(); if (SHOTS) await p.screenshot({ path: `${SHOTS}/slow.png` });
		check(b.h > 0 && b.h <= 720 && b.chat === 0 && b.moving === 0 && b.dis && !b.anim && b.unload && /slowcomputer/.test(b.cls) && !/animationinterface/.test(b.cls), 'slow computer: on', JSON.stringify(b));
		check(await p.locator('#prefs').isVisible(), 'slow computer: the settings stay open');
		await p.reload(); await sleep(8000); const c = await st(); check(c.h === b.h && c.q === b.q && c.slow && c.dis, 'slow computer: remembered', JSON.stringify(c));
		await p.locator('#variantbroadcast').selectOption({ index: 0 }, { force: true }); await sleep(8000); check((await st()).h === 1080, 'slow computer: another quality can be chosen', JSON.stringify(await st()));
		await flip(); const d = await st(); check(d.h === 1080 && !d.slow && d.anim && !d.dis && !d.unload && d.moving > 0, 'slow computer: off brings everything back', JSON.stringify(d));
		await flip(); check((await st()).h <= 720, 'slow computer: starts low again'); check(!p.errors.length, 'slow computer: no errors', p.errors.join()); await p.close();
	},
	async slept() {
		const st = p => p.evaluate(() => { const g = i => document.getElementById(i), v = i => g(i).offsetHeight > 0, c = document.querySelector('.slept-card').getBoundingClientRect(), b = g('playerbox').getBoundingClientRect(); return { shown: v('slept'), live: v('slept-live'), cont: v('slept-continue') && g('slept-continue').textContent, note: g('slept-note').textContent, when: g('slept-when').textContent, again: v('slept-again'), fits: c.left >= b.left && c.right <= b.right && c.top >= b.top && c.bottom <= b.bottom, playing: !g('eye').paused && +document.body.dataset.stateval === 6, left: g('sleep-left').textContent, t: g('eye').currentTime }; });
		// The timer's end is brought nearer instead of waiting for it.
		const end = async p => { await p.evaluate(() => { const n = Date.now; const at = n() + 61e3; m_Sleep.set(1); Date.now = () => n() + 61e3; setTimeout(() => { Date.now = n; }, 1500); }); await sleep(2500); };
		const opened = async (p, sel) => { const [q] = await Promise.all([ctx.waitForEvent('page'), p.locator(sel).click()]); await sleep(500); const u = q.url(); await q.close(); return u; };
		let p = await open('fmp4'); await sleep(6000); check(!(await st(p)).shown, 'sleep message: not before the timer ends');
		await end(p); let s = await st(p); check(s.shown && s.live && s.again && !s.playing && s.fits, 'sleep message: shown when the timer stops the stream', JSON.stringify(s)); if (SHOTS) await p.screenshot({ path: `${SHOTS}/slept-twitch.png` });
		{ const u = await opened(p, '#slept-continue'); check(/twitch\.tv\/videos\/\w+\?t=\w+s$/.test(u), 'sleep message: the recording on Twitch', u); }
		await p.locator('#slept-live').click(); await sleep(5000); s = await st(p); check(!s.shown && s.playing && s.left === '', 'sleep message: watch live', JSON.stringify(s));
		await end(p); await p.locator('[data-slept="45"]').click(); await sleep(5000); s = await st(p); check(!s.shown && s.playing && s.left === '45 min', 'sleep message: 45 more minutes', JSON.stringify(s));
		await end(p); await p.locator('#slept-minutes').fill('20'); await p.keyboard.press('Enter'); await sleep(5000); s = await st(p); check(!s.shown && s.playing && s.left === '20 min', 'sleep message: own time', JSON.stringify(s));
		await end(p); await p.mouse.move(100, 300); await p.evaluate(() => document.getElementById('togglebroadcast').click()); await sleep(5000); s = await st(p); check(!s.shown && s.playing, 'sleep message: gone when played with the usual button', JSON.stringify(s));
		live.fmp4 = ''; await end(p); await p.evaluate(() => { const n = Date.now; Date.now = () => n() + 7 * 36e5 + 2e5; document.dispatchEvent(new MouseEvent('mousemove')); }); await sleep(1500); s = await st(p); check(s.shown && !s.live && !s.again && s.when.includes('7 hours ago. The stream has ended'), 'sleep message: the stream has ended', JSON.stringify(s)); if (SHOTS) await p.screenshot({ path: `${SHOTS}/slept-ended.png` }); delete live.fmp4;
		check(!p.errors.length, 'sleep message: no errors', p.errors.join()); await p.close();
		p = await open('kick:kick-one'); await sleep(6000); await end(p); s = await st(p); const u = await opened(p, '#slept-continue'); check(s.cont && /kick\.com\/kick-one\/videos\/rec-1\?t=72\d\d$/.test(u), 'sleep message: the recording on Kick', `${u} ${JSON.stringify(s)}`); await p.close();
		p = await ctx.newPage(); await p.goto(`chrome-extension://${id}/split.html?c=ts&c=fmp4&c=av1&c=kick:kick-one`); await sleep(8000);
		const panes = p.frames().filter(f => f.url().includes('player.html')); await panes[0].evaluate(() => m_Sleep.set(1)); await sleep(500); await Promise.all(panes.map(f => f.evaluate(() => { const n = Date.now; Date.now = () => n() + 61e3; setTimeout(() => { Date.now = n; }, 3000); }))); await sleep(4000); const all = async () => { const r = []; for (const f of panes) r.push(await st(f)); return r; };
		let a = await all(); check(a.every(s => s.shown && s.fits), 'sleep message: in every stream of split view', JSON.stringify(a.map(s => [s.shown, s.fits]))); if (SHOTS) await p.screenshot({ path: `${SHOTS}/slept-split.png` });
		await panes[1].locator('[data-slept="30"]').click(); await sleep(6000); a = await all(); check(a.every(s => !s.shown && s.playing && s.left === '30 min'), 'sleep message: all streams play on', JSON.stringify(a.map(s => [s.shown, s.playing, s.left]))); await p.close();
	},
	async moon() {
		live.fmp4 = '';
		const p = await open('fmp4'); await sleep(3000);
		const st = () => p.evaluate(() => { const o = i => +document.getElementById('offline-' + i).getAttribute('opacity'), b = document.getElementById('offline-pic').getBoundingClientRect(), c = document.getElementById('offline').getBoundingClientRect(), a = document.querySelector('.offline-buttons').getBoundingClientRect(); return { state: document.body.dataset.stateval, ship: o('ship'), alien: o('alien'), awake: o('awake'), w: Math.round(b.width), fits: b.top >= c.top && a.bottom <= c.bottom, full: !!document.fullscreenElement }; });
		const mid = async s => { const r = await p.locator(s).boundingBox(); return [r.x + r.width / 2, r.y + r.height / 2]; };
		let s = await st(); check(s.state === '3' && !s.ship && s.fits && s.w > 380, 'moon: larger picture, sleeping', JSON.stringify(s));
		const [mx, my] = await mid('#offline-asleep'); await p.mouse.dblclick(mx, my); await sleep(200); s = await st(); check(s.awake && !s.full, 'moon: wakes up, and the double click is not for the player', JSON.stringify(s));
		await p.mouse.click(mx, my); await sleep(8500); s = await st(); check(s.ship && s.alien, 'moon: the third click brings the visitor', JSON.stringify(s)); if (SHOTS) await p.screenshot({ path: `${SHOTS}/moon.png` });
		const [x, y] = await mid('#offline-lamps'); await p.mouse.move(x, y); await p.mouse.down(); await p.mouse.move(x + 250, y + 90, { steps: 8 }); const [x2] = await mid('#offline-lamps'); check(x2 - x > 200, 'moon: the ship can be dragged', String(x2 - x)); await p.mouse.up(); await sleep(8000);
		const [x3, y3] = await mid('#offline-lamps'); check(Math.abs(x3 - x) < 12, 'moon: the ship flies home', String(x3 - x)); await p.mouse.click(x3, y3); await sleep(1300); check(await p.evaluate(() => +document.getElementById('offline-light').getAttribute('opacity')) === 1, 'moon: the ship shows its cargo'); if (SHOTS) await p.screenshot({ path: `${SHOTS}/mooncargo.png` });
		await p.evaluate(() => m_Control.ChangeState(STATE_START_BROADCAST)); await sleep(300); s = await st(); check(!s.ship && !s.alien, 'moon: the visitor goes when the stream is back', JSON.stringify(s));
		const errors = p.errors.filter(e => !e.includes('404')); check(!errors.length, 'moon: no errors', errors.join()); await p.close();
		const q = await open('fmp4'); await q.setViewportSize({ width: 640, height: 360 }); await sleep(20000); const r = await q.evaluate(() => [+document.getElementById('offline-ship').getAttribute('opacity'), document.querySelector('.offline-buttons').getBoundingClientRect().bottom <= innerHeight].join()); check(r === '1,true', 'moon: the visitor comes by itself, also in a small player', r); if (SHOTS) await q.screenshot({ path: `${SHOTS}/moonsmall.png` }); await q.close();
		delete live.fmp4;
	},
	async loader() {
		const p = await ctx.newPage(); await p.goto(`chrome-extension://${id}/player.html?channel=fmp4`);
		const st = () => p.evaluate(() => { const l = document.getElementById('loader'), b = l.getBoundingClientRect(), r = document.getElementById('playerbox').getBoundingClientRect(), x = l.lastElementChild.getBoundingClientRect(); return { on: b.height > 0, text: l.textContent.trim(), old: getComputedStyle(document.querySelector('.spinner')).display !== 'none', in: x.bottom <= r.bottom && x.left >= r.left && x.right <= r.right, state: +document.body.dataset.stateval, run: getComputedStyle(document.querySelector('.loader-run')).animationName }; });
		let s = await st(); check(s.on && s.text === 'Loading…' && !s.old && s.in && s.run === 'loader', 'loader: shown while the stream loads', JSON.stringify(s));
		await sleep(6000); s = await st(); check(!s.on && !s.old && s.state === 6, 'loader: gone when it plays', JSON.stringify(s));
		await p.addStyleTag({ content: '#stats{display:none!important}' });
		for (const look of await p.evaluate(() => Object.keys(LOOKS))) {
			await p.evaluate(l => { const e = document.getElementById('look-prefs'); e.value = l; e.dispatchEvent(new Event('change', { bubbles: true })); document.body.dataset.stateval = 4; }, look); await sleep(1700);
			s = await st(); check(s.on && !s.old && s.in, `loader: ${look}`, JSON.stringify(s)); if (SHOTS) await p.screenshot({ path: `${SHOTS}/loader-${look}.png` });
		}
		await p.setViewportSize({ width: 320, height: 180 }); await sleep(500); s = await st(); check(s.on && s.in, 'loader: fits a small player', JSON.stringify(s)); if (SHOTS) await p.screenshot({ path: `${SHOTS}/loader-small.png` });
		await p.emulateMedia({ reducedMotion: 'reduce' }); check((await st()).run === 'none', 'loader: still picture with reduced motion'); await p.close();
	},
	async looks() {
		const p = await open('fmp4'); await sleep(5000); await p.addStyleTag({ content: '#stats{display:none!important}' });
		const show = async () => { await p.mouse.move(300, 200); await p.mouse.move(320, 220); await sleep(200); await p.locator('.panel [data-wnd-flip=prefs]').first().click(); await sleep(500); };
		const names = ['basic', 'chat', 'captions', 'interface', 'color', 'buffering', 'allsettings'];
		const pick = async n => { await p.locator(`label[for=group${n}]`).click(); await sleep(400); };
		const st = () => p.evaluate(() => { const b = document.getElementById('prefs').getBoundingClientRect(), r = document.getElementById('playerbox').getBoundingClientRect(), shown = [...document.querySelectorAll('.groupsettings')].filter(e => e.offsetHeight > 0), g = shown[0].getBoundingClientRect(), h = document.querySelector('input:checked+.headersettings').getBoundingClientRect(); return { n: shown.length, right: g.left >= h.right, wide: shown[0].scrollWidth > shown[0].clientWidth + 1, in: b.left >= r.left && b.right <= r.right && b.top >= r.top && b.bottom <= r.bottom, w: Math.round(b.width), h: Math.round(b.height), preset: document.getElementById('preset-look').value, look: [...document.body.classList].filter(c => c.startsWith('look-')).join() }; });
		await show();
		const looks = await p.evaluate(() => Object.entries(LOOKS)); check(looks.length === 18, 'settings: eighteen looks');
		for (const [look, preset] of looks) {
			await pick('color'); await p.locator('#look-prefs').selectOption(look); await sleep(400);
			for (const n of names) { await pick(n); const s = await st(); check(s.n === 1 && s.right && s.in && !s.wide && s.look === 'look-' + look && s.preset === preset, `settings, ${look}: ${n}`, JSON.stringify(s)); if (SHOTS) await p.locator('#prefs').screenshot({ path: `${SHOTS}/look-${look}-${n}.png` }); }
			const ui = await p.evaluate(() => { const g = i => document.getElementById(i), b = document.querySelector('.panel.bottom'), l = b.lastElementChild.getBoundingClientRect(), r = g('playerbox').getBoundingClientRect(); return { fits: l.right <= r.right && b.scrollWidth <= b.clientWidth + 1, pixel: g('svg-chat').getAttribute('viewBox') === '0 0 15 15', bar: getComputedStyle(b).backgroundColor + getComputedStyle(b).backgroundImage.slice(0, 40) }; });
			check(ui.fits && ui.pixel === (look === 'pixel'), `player, ${look}: buttons fit, right icons`, JSON.stringify(ui)); if (SHOTS) await p.screenshot({ path: `${SHOTS}/player-${look}.png` });
			await p.setViewportSize({ width: 640, height: 480 }); await sleep(500); const s = await st(); check(s.in && !s.right && s.n === 1, `settings, ${look}: one column in a narrow player`, JSON.stringify(s)); if (SHOTS) await p.screenshot({ path: `${SHOTS}/look-${look}-narrow.png` }); await p.setViewportSize({ width: 1280, height: 720 }); await sleep(500);
		}
		await pick('color'); await p.locator('#look-prefs').selectOption('neon');
		await sleep(700); await p.reload(); await sleep(5000); await show(); check((await st()).look === 'look-neon', 'settings: Neon is remembered');
		await p.setViewportSize({ width: 640, height: 480 }); await sleep(700); const s = await st(); check(s.in && !s.right && s.n === 1, 'settings: one column in a narrow player', JSON.stringify(s)); if (SHOTS) await p.screenshot({ path: `${SHOTS}/look-narrow.png` });
		await p.setViewportSize({ width: 1280, height: 420 }); await sleep(700); await pick('chat'); const s2 = await st(); check(s2.in && s2.right, 'settings: fit a low player', JSON.stringify(s2)); if (SHOTS) await p.screenshot({ path: `${SHOTS}/look-low.png` });
		await p.setViewportSize({ width: 1280, height: 720 }); await sleep(500); await pick('color'); await p.locator('#sColorSelection').evaluate(e => { e.value = '#ff0000'; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); });
		await p.locator('#look-prefs').selectOption('subtle'); await sleep(300); const s3 = await st(); check(s3.look === 'look-subtle' && s3.preset === 'J0123' && await p.evaluate(() => document.getElementById('sColorSelection').value === '#ff0000'), 'settings: own colors stay when the look changes', JSON.stringify(s3));
		check(await p.locator('#themecolors').isVisible() && !await p.locator('#preset-look').isVisible(), 'settings: one list of themes, and a button for the colors'); if (SHOTS) await p.locator('#prefs').screenshot({ path: `${SHOTS}/own-colors.png` });
		await p.locator('#themecolors').click(); await sleep(300); const s4 = await st(); check(s4.preset === 'J0122' && !await p.locator('#themecolors').isVisible() && await p.evaluate(() => document.getElementById('sColorSelection').value !== '#ff0000'), 'settings: back to the colors of the theme', JSON.stringify(s4));
		await sw.evaluate(() => chrome.storage.local.set({ sLookSettings: 'synthwave', sPresetSelected_Look: 'J0847' })); await p.reload(); await sleep(5000); await show(); await pick('color'); const s5 = await st(); check(s5.look === 'look-synthwave' && s5.preset === 'J0857' && !await p.locator('#themecolors').isVisible(), 'settings: colors of another theme are put right', JSON.stringify(s5));
		await p.locator('#look-prefs').click(); await sleep(300); await p.keyboard.press('ArrowDown'); await p.keyboard.press('Enter'); await sleep(500); const s6 = await st(); check(s6.look === 'look-crt' && s6.preset === 'J0858', 'settings: another theme with the keyboard', JSON.stringify(s6)); await p.locator('#look-prefs').selectOption('subtle'); await sleep(700);
		check(!p.errors.length, 'settings: no errors', p.errors.join()); await p.close();
	},
	async move() {
		const p = await open('fmp4'); await sleep(5000);
		const show = async () => { await p.mouse.move(300, 200); await p.mouse.move(320, 220); await sleep(200); await p.locator('.panel [data-wnd-flip=prefs]').first().click(); await sleep(500); };
		const box = () => p.evaluate(() => { const r = document.getElementById('prefs').getBoundingClientRect(), b = document.getElementById('playerbox').getBoundingClientRect(); return { x: r.left, y: r.top, in: r.left >= b.left && r.top >= b.top && r.right <= b.right && r.bottom <= b.bottom }; });
		const drag = async (dx, dy) => { const b = await p.locator('#prefs .prefs-move').boundingBox(); const x = b.x + b.width / 2, y = b.y + b.height / 2; await p.mouse.move(x, y); await p.mouse.down(); await p.mouse.move(x + dx / 2, y + dy / 2); await sleep(60); await p.mouse.move(x + dx, y + dy); await sleep(60); await p.mouse.up(); await sleep(300); };
		await show(); const a = await box(); await drag(-250, -120); const b = await box();
		check(Math.abs(b.x - a.x + 250) < 3 && Math.abs(b.y - a.y + 120) < 3, 'settings: can be dragged', JSON.stringify([a, b])); if (SHOTS) await p.screenshot({ path: `${SHOTS}/move.png` });
		await drag(-3000, -3000); const c = await box(); check(c.in, 'settings: stay inside the player', JSON.stringify(c));
		for (const n of await p.locator('#prefs .headersettings').all()) { await n.click(); await sleep(400); const d = await box(); if (!d.in) check(false, 'settings: a longer page stays inside', JSON.stringify(d)); }
		await sleep(700); await p.reload(); await sleep(5000); await show(); const e = await box(); check(Math.abs(e.x - c.x) < 3 && e.in, 'settings: the place is remembered', JSON.stringify(e));
		await p.setViewportSize({ width: 900, height: 600 }); await sleep(500); check((await box()).in, 'settings: stay inside a smaller window', JSON.stringify(await box())); await p.setViewportSize({ width: 1280, height: 720 }); await sleep(400);
		const h = await p.locator('#prefs .prefs-move').boundingBox(); await p.mouse.dblclick(h.x + 40, h.y + 6); await sleep(400); const f = await box(); check(Math.abs(f.x - a.x) < 3 && Math.abs(f.y - a.y) < 3, 'settings: a double click puts them back', JSON.stringify(f));
		const from = async (x, y, dx = -120, dy = -80) => { const g = await box(); await p.mouse.move(x, y); await p.mouse.down(); await p.mouse.move(x + dx / 2, y + dy / 2); await sleep(60); await p.mouse.move(x + dx, y + dy); await sleep(60); await p.mouse.up(); await sleep(300); const k = await box(); return `${Math.round(k.x - g.x)},${Math.round(k.y - g.y)}`; };
		for (const n of await p.locator('#prefs .headersettings').all()) { await n.click(); await sleep(300); const g = await p.locator('#prefs').boundingBox(); let r = await from(g.x + g.width / 2, g.y + g.height - 8); check(r === '-120,-80', 'settings: dragged by an empty spot', r); await p.locator('#prefs .prefs-move').dblclick(); await sleep(300); }
		await p.locator('label[for=groupbasic]').click(); await sleep(300); const t = await p.locator('#prefs .setting-theName:visible').first().boundingBox(); let r = await from(t.x + 20, t.y + t.height / 2, 50, 60); check(r === '0,0', 'settings: not by text', r);
		r = await from(t.x + t.width + 3, t.y + t.height / 2); check(r === '-120,-80', 'settings: dragged between text and control', r); await sleep(200); const q = await p.locator('label:has(#scaleimage)').boundingBox(); r = await from(q.x + q.width / 2, q.y + q.height / 2, -50, 30); check(r === '0,0', 'settings: not by a check box', r);
		const w = await box(); await p.mouse.dblclick(w.x + 40, w.y + 330); await sleep(300); const w2 = await box(); check(Math.abs(w2.x - w.x) < 2 && Math.abs(w2.y - w.y) < 2, 'settings: a double click on an empty spot leaves them', JSON.stringify([w, w2]));
		await p.keyboard.press('F1'); await sleep(600); const news = () => p.evaluate(() => { const r = document.getElementById('news').getBoundingClientRect(), b = document.getElementById('playerbox').getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height, shown: r.height > 0, in: r.left >= b.left && r.top >= b.top && r.right <= b.right && r.bottom <= b.bottom }; });
		const pull = async (x, y) => { const g = await news(); await p.mouse.move(x, y); await p.mouse.down(); await p.mouse.move(x - 50, y - 10); await sleep(60); await p.mouse.move(x - 100, y - 20); await sleep(60); await p.mouse.up(); await sleep(300); const k = await news(); return `${Math.round(k.x - g.x)}`; };
		let g = await news(); check(g.shown && g.in, 'help: opens inside', JSON.stringify(g)); if (SHOTS) await p.screenshot({ path: `${SHOTS}/help.png` });
		r = await pull(g.x + g.w / 2, g.y + 9); check(r === '-100', 'help: dragged by the bar', r); g = await news(); r = await pull(g.x + g.w - 5, g.y + g.h - 5); check(r === '-100', 'help: dragged by an empty spot', r); g = await news(); check(g.in, 'help: stays inside', JSON.stringify(g));
		{ const t = await p.evaluate(() => { const n = document.createTreeWalker(document.querySelector('#textnews p,#textnews li'), NodeFilter.SHOW_TEXT).nextNode(), a = document.createRange(); a.selectNodeContents(n); const q = a.getClientRects()[0]; return { x: q.left + q.width / 2, y: q.top + q.height / 2 }; }); r = await pull(t.x, t.y); check(r === '0', 'help: not by text', r); }
		check(!p.errors.length, 'settings: no errors', p.errors.join()); await p.close();
	},
	async sound() {
		const p = await ctx.newPage(); p.on('pageerror', e => check(false, 'sound', String(e)));
		// Measures what reaches the speakers.
		await p.addInitScript(TAP);
		const load = async () => { await p.goto(`chrome-extension://${id}/player.html?channel=fmp4`); await sleep(7000); };
		const level = async () => { await sleep(1200); return p.evaluate(() => window.soundLevel()); };
		const st = () => p.evaluate(() => ({ t: document.getElementById('eye').currentTime, on: document.body.classList.contains('soundon'), even: document.getElementById('sound-even').checked, b: [...document.querySelectorAll('[data-sound-band]')].map(e => e.value).join(), label: document.getElementById('sound-channel').textContent }));
		const openWnd = async n => { await p.mouse.move(300, 200); await sleep(250); await p.mouse.move(320, 220); await sleep(100); await p.locator(`#toggle${n}`).click(); await sleep(400); };
		await load(); let s = await st();
		check(!s.on && !s.even && s.b === '0,0,0,0,0' && await p.evaluate(() => window.soundTaps) === 0, 'sound: untouched at first', JSON.stringify(s));
		await openWnd('sound');
		const gap = await p.evaluate(() => document.getElementById('sound').getBoundingClientRect().left - document.getElementById('togglesound').getBoundingClientRect().left);
		check(Math.abs(gap) < 12, 'sound: opens above its button', gap);
		await p.locator('[data-sound-preset=bass]').click(); const flat = await level();
		await p.evaluate(() => { const e = document.querySelectorAll('[data-sound-band]')[1]; e.value = -12; e.dispatchEvent(new Event('input')); }); const low = await level();
		check(flat > -60 && low < flat - 4, 'sound: a slider changes the sound', `${flat} ${low}`);
		await p.locator('[data-sound-preset=off]').click(); await sleep(300); await p.locator('[data-sound-preset=voices]').click();
		await p.evaluate(() => { const e = document.getElementById('eye'); e.volume = .1; }); const before = await level();
		await p.locator('.sound-even >> nth=0').click(); const after = await level();
		check(after > before + 3, 'sound: quiet sound gets louder, also at a low volume', `${before} ${after}`);
		if (SHOTS) await p.screenshot({ path: `${SHOTS}/sound.png` });
		const t1 = await st(); await sleep(2000); const t2 = await st(); check(t2.t - t1.t > 1.5, 'sound: the video keeps playing');
		await load(); s = await st(); check(s.on && s.even && s.b === '-2,0,3,4,1' && s.t > 1 && s.label.includes('fmp4'), 'sound: remembered for the channel', JSON.stringify(s));
		await p.mouse.click(400, 300); await sleep(300); check(await level() > -60, 'sound: plays after a reload', await level());
		await p.goto(`chrome-extension://${id}/player.html?channel=ts`); await sleep(6000); s = await st(); check(!s.on && s.b === '0,0,0,0,0', 'sound: other channels are untouched', JSON.stringify(s));
		// The sleep timer evens out the sound while it runs, unless that is turned off.
		await openWnd('sleep'); if (SHOTS) await p.screenshot({ path: `${SHOTS}/sound-sleep.png` });
		await p.locator('[data-sleep="60"]').click(); await sleep(400); s = await st(); check(s.even && s.on, 'sound: evened out for the sleep timer', JSON.stringify(s));
		await openWnd('sleep'); await p.locator('.sleep-even').click(); await sleep(900); s = await st(); check(!s.even && !s.on, 'sound: not evened out when that is turned off', JSON.stringify(s));
		await p.reload(); await sleep(6000); s = await st(); check(!s.even && !await p.evaluate(() => document.getElementById('sleep-evensound').checked), 'sound: that choice is remembered', JSON.stringify(s));
		await openWnd('sleep'); await p.locator('.sleep-even').click(); await sleep(900); check((await st()).even, 'sound: and can be turned on again');
		await openWnd('sound'); await p.locator('.sound-even >> nth=0').click(); await sleep(500); check(!(await st()).even, 'sound: can be turned off for this time');
		const kept = await p.evaluate(() => new Promise(r => chrome.storage.local.get(null, r))); check(!kept['oSound:ts'] && kept['oSound:fmp4'].bEven, 'sound: the sleep timer does not change what is saved', Object.keys(kept).filter(k => k.startsWith('oSound')).join());
		await p.close();
	},
	async captions() {
		// The browser's speech-to-text is not in this Chromium, so a stand-in says two words a second while it gets sound.
		const p = await ctx.newPage(); p.on('pageerror', e => check(false, 'captions', String(e))); await p.addInitScript(() => {
			let have = sessionStorage.have === '1'; window.said = []; let n = 0; window.live = 0; window.sessions = 0;
			window.SpeechRecognition = window.webkitSpeechRecognition = class extends EventTarget {
				get processLocally() { return this.l; } set processLocally(v) { this.l = v; }
				static async available(o) { window.asked = o.langs[0]; return have ? 'available' : 'downloadable'; }
				static async install(o) { if (!navigator.userActivation.isActive) throw new Error('no click'); await new Promise(r => setTimeout(r, 1700)); have = true; sessionStorage.have = '1'; return !window.failInstall; }
				start(t) {
					if (!(t instanceof MediaStreamTrack) || t.kind !== 'audio' || !this.l) throw new Error('bad start'); window.live++; window.sessions++; const done = [], c = new AudioContext(), a = c.createAnalyser(); c.createMediaStreamSource(new MediaStream([t])).connect(a); let words = [];
					this.i = setInterval(() => { const b = new Float32Array(a.fftSize); a.getFloatTimeDomainData(b); window.heard = Math.max(...b); words.push('word' + n++); const fin = words.length > 7; const r = [...done, words.join(' ')].map((x, i) => Object.assign([{ transcript: x }], { isFinal: i < done.length || fin })); if (fin) { done.push(words.join(' ')); words = []; } this.dispatchEvent(Object.assign(new Event('result'), { results: r, resultIndex: r.length - 1 })); }, 120); this.c = c;
				}
				abort() { if (this.c) { clearInterval(this.i); this.c.close(); this.c = null; window.live--; setTimeout(() => this.dispatchEvent(new Event('end')), 50); } }
			};
		});
		// The test stream starts over now and then, and the captions with it.
		const until = async fn => { for (let i = 0; i < 16 && !await fn(); i++) await sleep(250); };
		const load = async (q = 'channel=ts') => { await p.goto(`chrome-extension://${id}/player.html?${q}`); await sleep(6000); };
		const st = (f = p) => f.evaluate(() => ({ live: window.live, heard: window.heard > .01, text: [...document.querySelectorAll('#captions span')].map(e => e.textContent), status: document.getElementById('captions-status').textContent, button: !document.getElementById('captions-download').hidden }));
		const set = async (k, v) => { await p.evaluate(([k, v]) => { const e = document.getElementById(k); e.value = v; e.dispatchEvent(new Event('change', { bubbles: true })); }, [k, v]); await sleep(900); };
		const box = () => p.evaluate(() => { const r = document.getElementById('captions').getBoundingClientRect(), b = document.getElementById('playerbox').getBoundingClientRect(), c = getComputedStyle(document.getElementById('captions')); return { x: (r.x + r.width / 2 - b.x) / b.width, y: (r.y + r.height / 2 - b.y) / b.height, size: parseFloat(c.fontSize), color: c.color, font: c.fontFamily, bg: getComputedStyle(document.querySelector('#captions span') || document.body).backgroundColor }; });
		await load(); let s = await st(); check(!s.live && !s.text.length && !s.status && !s.button, 'captions: off at first', JSON.stringify(s));
		await p.mouse.move(300, 250); await p.keyboard.press('v'); await sleep(400); await p.locator('label[for=groupcaptions]').click(); await sleep(400); s = await st(); check(s.text.join(' ').startsWith('This is how your captions') && s.text.length === 2, 'captions: the settings show an example', JSON.stringify(s.text)); if (SHOTS) await p.screenshot({ path: `${SHOTS}/captions-settings.png` });
		await p.keyboard.press('v'); await sleep(300); await p.evaluate(() => document.getElementById('groupbasic').click()); await p.mouse.move(420, 380); await sleep(200); await p.locator('#togglecaptions').click(); await sleep(900);
		check(await p.evaluate(() => document.getElementById('prefs').classList.contains('windowopen') && document.getElementById('groupcaptions').checked && document.getElementById('captions-download').checkVisibility() && !document.body.classList.contains('captionson')), 'captions: the button opens the settings if the language is missing'); await set('nCaptions', 0);
		await set('nCaptions', 1); s = await st(); check(!s.live && s.button && s.status.includes('downloaded once'), 'captions: asks before the download', JSON.stringify(s));
		await p.locator('#captions-download').click(); await sleep(200); check((await st()).status.startsWith('Downloading'), 'captions: says that it downloads'); const bar = () => p.evaluate(() => document.getElementById('captions-progress').checkVisibility() && document.getElementById('captions-time').textContent); await sleep(1000); check(await bar() === '0:01', 'captions: a bar and the time while it downloads', String(await bar())); if (SHOTS) await p.screenshot({ path: `${SHOTS}/captions-downloading.png` }); await sleep(2600); check(await bar() === false, 'captions: no bar after the download'); s = await st(); check(s.live === 1 && s.heard && s.text.length === 2 && /^word\d+( word\d+)+$/.test(s.text.join(' ')) && s.status === 'Captions are on.', 'captions: start after the download', JSON.stringify(s));
		const all = s.text.join(' ').match(/\d+/g).map(Number); check(all.every((x, i) => !i || x === all[i - 1] + 1), 'captions: no word is lost or doubled', all.join());
		if (SHOTS) await p.screenshot({ path: `${SHOTS}/captions-on.png` });
		await p.keyboard.press('v'); await p.keyboard.press('m'); await sleep(1500); s = await st(); check(s.live === 1 && s.heard, 'captions: hear the sound of a muted stream', JSON.stringify(s));
		await set('nCaptions', 2); await sleep(800); check((await st()).live === 1, 'captions: only while muted, muted'); await p.keyboard.press('m'); await sleep(1200); s = await st(); check(!s.live && !s.text.length && s.status.startsWith('Ready'), 'captions: only while muted, with sound', JSON.stringify(s)); await p.keyboard.press('m'); await sleep(1500); check((await st()).live === 1, 'captions: only while muted, muted again');
		await p.keyboard.press(' '); await sleep(1500); check(!(await st()).live, 'captions: stop with the stream'); await p.keyboard.press(' '); await sleep(4000); check((await st()).live === 1, 'captions: go on with the stream', JSON.stringify(await st()));
		// The sound controls take the sound of the video as well.
		await p.evaluate(() => document.getElementById('sound-even').click()); await p.keyboard.press('m'); await set('nCaptions', 1); await sleep(1500); s = await st(); check(s.live === 1 && s.heard, 'captions: together with the sound controls', JSON.stringify(s)); await p.evaluate(() => document.getElementById('sound-even').click());
		await set('nCaptionsPlace', 0); const low = await box(); await set('nCaptionsPlace', 2); const top = await box(); check(low.y > .8 && top.y < .2, 'captions: place', `${low.y} ${top.y}`);
		await p.mouse.move(450, top.y * 720); await p.mouse.down(); await p.mouse.move(400, 300, { steps: 5 }); await p.mouse.move(350, 360, { steps: 5 }); await p.mouse.up(); await sleep(300); const b1 = await box(); check(Math.abs(b1.y - top.y - (360 - top.y * 720) / 720) < .02 && b1.x < .5 && await p.evaluate(() => document.getElementById('nCaptionsPlace').value === '3' && !document.body.hasAttribute('data-wnd-opened')), 'captions: can be dragged', JSON.stringify(b1));
		const vol = () => p.evaluate(() => document.getElementById('togglebroadcast').title); const v0 = await vol(); await set('nClickLeft', 1); await p.mouse.move(b1.x * 1280 * .7, b1.y * 720); await sleep(200); await p.evaluate(() => { window.clicks = 0; document.getElementById('eye').addEventListener('click', () => window.clicks++); }); const r = await p.evaluate(() => { const r = document.querySelector('#captions span').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }); await p.mouse.click(...r); check(await p.evaluate(() => window.clicks) === 1, 'captions: a click goes to the video'); await sleep(600); check(await vol() !== v0, 'captions: a click on them pauses'); await p.mouse.click(...r); await sleep(4000); await set('nClickLeft', 0);
		await set('sCaptionsFont', 'serif'); await set('sCaptionsColor', '#ffee00'); await p.evaluate(() => document.getElementById('sCaptionsBackground').dispatchEvent(new Event('input', { bubbles: true }))); await p.evaluate(() => { const e = document.getElementById('sCaptionsBackground'); e.value = '#102030'; for (const t of ['input', 'change']) e.dispatchEvent(new Event(t, { bubbles: true })); }); 
		await p.keyboard.press('v'); await sleep(400); const press = async (sel, n) => { for (let i = 0; i < n; i++) await p.locator(sel).click(); }; await press('#captionssize .entrynum-plus', 5); await press('#captionsopacity .entrynum-minus', 5); await press('#captionslines .entrynum-plus', 1); await sleep(1500); const b2 = await box(); await until(async () => (await st()).text.length === 3); check(b2.size > b1.size * 1.4 && b2.color === 'rgb(255, 238, 0)' && b2.font.startsWith('Georgia') && b2.bg === 'rgba(16, 32, 48, 0.35)' && (await st()).text.length === 3, 'captions: size, font, colors and lines', JSON.stringify(b2));
		await sleep(700); await load(); const b3 = await box(); check(Math.abs(b3.size - b2.size) < .1 && b3.color === b2.color && b3.font === b2.font && Math.abs(b3.y - b2.y) < .01 && (await st()).live === 1, 'captions: remembered', JSON.stringify(b3)); if (SHOTS) await p.screenshot({ path: `${SHOTS}/captions-own.png` });
		await set('sCaptionsLanguage', 'de-DE'); await sleep(800); check(await p.evaluate(() => window.asked) === 'de-DE' && (await st()).live === 1, 'captions: another language');
		await p.evaluate(() => document.getElementById('captions-standard').click()); await sleep(800); const b4 = await box(); check(Math.abs(b4.size - low.size) < .1 && b4.y === low.y && b4.color === 'rgb(255, 255, 255)' && b4.bg === 'rgba(0, 0, 0, 0.6)', 'captions: back to standard', JSON.stringify(b4));
		// A color for each voice. The models run for real; who talks is made up, because the test sound has no voices.
		const colors = () => p.evaluate(() => [...document.querySelectorAll('#captions b')].map(e => [e.style.color, e.textContent.trim().split(/\s+/).length]));
		check(!await p.evaluate(() => performance.getEntriesByType('resource').some(e => e.name.includes('voices-w'))) && !(await colors()).some(c => c[0]), 'captions: one color at first');
		await set('nCaptionsVoices', 1); for (let i = 0; i < 20 && await p.evaluate(() => m_Voices.getVoice(Date.now() - 4000, Date.now() - 3500)) === null; i++) await sleep(500);
		check(await p.evaluate(() => m_Voices.getVoice(Date.now() - 4000, Date.now() - 3500) === -1 && !m_Voices.hasFailed() && document.getElementById('voices-status').hidden), 'captions: the voice models run and hear no voice in the test sound');
		await p.evaluate(() => { m_Voices.getVoice = from => Math.floor(from / 450) % 3; }); await sleep(3000); let co = await colors(); s = await st(); check(new Set(co.map(c => c[0])).size === 3 && s.live === 1, 'captions: a color for each voice', JSON.stringify(co)); if (SHOTS) await p.screenshot({ path: `${SHOTS}/captions-voices.png` });
		{ const ns = s.text.join(' ').match(/\d+/g).map(Number); check(ns.every((x, i) => !i || x === ns[i - 1] + 1), 'captions: no word is lost with colors', ns.join()); }
		await set('nCaptionsVoices', 0); await sleep(1500); await until(async () => (await st()).live === 1); co = await colors(); check(!co.some(c => c[0]) && (await st()).live === 1, 'captions: one color again', JSON.stringify([co, await st()]));
		// The button in the bar.
		const bar1 = async () => { await p.mouse.move(300, 300); await sleep(250); await p.mouse.move(420, 380); await sleep(200); }, lit = () => p.evaluate(() => document.body.classList.contains('captionson') + ' ' + document.getElementById('togglecaptions').title + ' ' + document.getElementById('nCaptions').value);
		await bar1(); const l0 = await lit(); if (SHOTS) await p.screenshot({ path: `${SHOTS}/captions-button-on.png` }); await p.locator('#togglecaptions').click(); await sleep(1200); const l1 = await lit(), s1 = await st(); await bar1(); await p.locator('#togglecaptions').click(); await sleep(1500);
		check(l0 === 'true Turn captions off 1' && l1 === 'false Turn captions on 0' && !s1.live && !s1.text.length && await lit() === l0 && (await st()).live === 1, 'captions: button turns them off and on', [l0, l1, await lit()].join());
		await set('nCaptions', 2); const l2 = await lit(); await p.keyboard.press('m'); await sleep(800); const l3 = await lit(); await p.keyboard.press('m'); await sleep(500); await bar1(); await p.locator('#togglecaptions').click(); await sleep(1200); check(l2.startsWith('false') && l3.startsWith('true') && await lit() === l0, 'captions: button with "only while muted"', [l2, l3, await lit()].join());
		// The strips: the picture makes room, and the captions are not on it.
		const strip = () => p.evaluate(() => { const v = document.getElementById('eye'), c = getComputedStyle(v), b = v.getBoundingClientRect(), t = b.top + parseFloat(c.paddingTop), h = b.height - parseFloat(c.paddingTop) - parseFloat(c.paddingBottom), H = Math.min(h, b.width * 9 / 16), q = document.getElementById('captions').getBoundingClientRect(); return { place: document.getElementById('nCaptionsPlace').value, top: Math.round(t + (h - H) / 2), bottom: Math.round(t + (h + H) / 2), cTop: Math.round(q.top), cBottom: Math.round(q.bottom), full: b.height, tall: Math.round(h) }; });
		await set('nCaptionsPlace', 4); const g4 = await strip(); if (SHOTS) await p.screenshot({ path: `${SHOTS}/captions-strip.png` }); await set('nCaptionsPlace', 5); const g5 = await strip();
		check(g4.cTop >= g4.bottom - 1 && g4.cBottom <= 720 - 34 && g4.full === 720 && g5.cBottom <= g5.top + 1 && g5.cTop >= 34, 'captions: in a strip below and above the picture', JSON.stringify([g4, g5]));
		await set('nCaptions', 0); const g0 = await strip(); await set('nCaptions', 1); check(g0.tall === 720 && (await strip()).tall === g5.tall, 'captions: no strip without captions', JSON.stringify(g0));
		const pull = async (x, y, x2, y2) => { await p.mouse.move(x, y); await p.mouse.down(); await p.mouse.move((x + x2) / 2, (y + y2) / 2, { steps: 5 }); await p.mouse.move(x2, y2, { steps: 5 }); await p.mouse.up(); await sleep(400); return strip(); };
		await sleep(1500); const d1 = await pull(470, g5.cTop + 15, 470, g5.cTop + 25), d2 = await pull(470, d1.cTop + 15, 470, 350), d3 = await pull(470, d2.cTop + 15, 470, 700 - (d2.cBottom - d2.cTop) + 20), d4 = await pull(470, d3.cTop + 15, 470, 200), d5 = await pull(470, d4.cTop + 15, 470, 8);
		check(d1.place === '5' && d2.place === '3' && d2.tall === 720 && d3.place === '4' && d3.tall < 720 && d4.place === '3' && d5.place === '5', 'captions: dragged into a strip and out of it', JSON.stringify([d1, d2, d3, d4, d5])); await set('nCaptionsPlace', 0);
		// One stream at a time: a click moves the captions there.
		await p.goto(`chrome-extension://${id}/split.html?c=ts&c=fmp4`); await sleep(9000); const f = n => p.frames().find(f => f.url().includes(`split=${n}`)); const lives = async () => [(await st(f(1))).live, (await st(f(2))).live].join(); check(await lives() === '1,0', 'captions: one stream of split view', await lives()); await f(2).locator('#eye').click({ position: { x: 350, y: 500 } }); for (let i = 0; i < 12 && await lives() !== '0,1'; i++) await sleep(500); check(await lives() === '0,1', 'captions: a click moves them to that stream', await lives()); check((await st(f(1))).status.startsWith('Another stream'), 'captions: the other stream says so', (await st(f(1))).status);
		await f(1).evaluate(() => { const e = document.getElementById('nCaptions'); e.value = 2; e.dispatchEvent(new Event('change', { bubbles: true })); }); await sleep(2000); check(await lives() === '0,0', 'captions: a stream that split view muted has none', await lives());
		await load('channel=youtube:%40YouOne'); s = await st(); check(!s.live && s.status.includes('YouTube'), 'captions: not for YouTube', s.status);
		await sw.evaluate(() => chrome.storage.local.set({ nCaptions: 0, sCaptionsLanguage: 'en-US' })); await p.close();
	},
	async sleep() {
		const p = await ctx.newPage();
		p.on('pageerror', e => check(false, 'sleep timer', String(e)));
		await p.goto(`chrome-extension://${id}/split.html?c=ts&c=fmp4`); await sleep(6000);
		const pane = n => p.frameLocator(`.pane >> nth=${n}`);
		const each = fn => p.evaluate(s => [...document.querySelectorAll('.pane')].map(f => { const d = f.contentDocument, v = d.getElementById('eye'); return s === 'left' ? d.getElementById('sleep-left').textContent : String(v.paused); }).join(), fn);
		const openMenu = async () => { await p.mouse.move(100, 300); await sleep(250); await p.mouse.move(180, 380); await sleep(100); await pane(0).locator('#togglesleep').click(); await sleep(400); };
		await openMenu();
		const gap = await p.evaluate(() => { const d = document.querySelector('.pane').contentDocument; return d.getElementById('sleep').getBoundingClientRect().left - d.getElementById('togglesleep').getBoundingClientRect().left; });
		const edge = await p.evaluate(() => { const d = document.querySelector('.pane').contentDocument; return d.getElementById('playerbox').getBoundingClientRect().right - d.getElementById('sleep').getBoundingClientRect().right; });
		check(Math.abs(gap) < 12 || edge >= 0 && edge < 12, 'sleep timer: opens above its button, or at the edge', `${gap} ${edge}`);
		if (SHOTS) await p.screenshot({ path: `${SHOTS}/sleep.png` });
		await pane(0).locator('[data-sleep="60"]').click(); await sleep(300);
		check(await each('left') === '60 min,60 min', 'sleep timer: set for all streams', await each('left'));
		await openMenu(); await pane(0).locator('#sleep-off').click(); await sleep(300);
		check(await each('left') === ',', 'sleep timer: can be turned off', await each('left'));
		await openMenu(); await pane(0).locator('#sleep-minutes').fill('1'); await pane(0).locator('#sleep-form button').click(); await sleep(300);
		const panes = p.frames().filter(f => f.url().includes('player.html'));
		await panes[1].evaluate(() => location.reload()); await sleep(4000);
		check(await each('left') === '1 min,1 min' && await each() === 'false,false', 'sleep timer: survives a reload', await each('left'));
		for (let i = 0; i < 62 && await each() !== 'true,true'; i++) await sleep(1000);
		await sleep(3000);
		const a = await p.evaluate(() => document.querySelector('.pane').contentDocument.getElementById('eye').currentTime); await sleep(1500);
		check(await each() === 'true,true' && a === await p.evaluate(() => document.querySelector('.pane').contentDocument.getElementById('eye').currentTime), 'sleep timer: all streams stop', await each());
		if (SHOTS) await p.screenshot({ path: `${SHOTS}/slept.png` });
		await p.close();
	},
	async ui() {
		const p = await open('ts'); await sleep(5000);
		await p.mouse.move(300, 300); await sleep(500);
		if (SHOTS) await p.screenshot({ path: `${SHOTS}/ui.png` });
		await p.keyboard.press('m'); await sleep(300);
		check(await p.evaluate(() => document.getElementById('eye').muted), 'M mutes');
		const v0 = await p.evaluate(() => document.getElementById('eye').volume);
		await p.mouse.wheel(0, -100); await sleep(300);
		check(await p.evaluate(() => document.getElementById('eye').volume) !== v0, 'mouse wheel changes the volume');
		await p.mouse.move(320, 320); await p.locator('#variant, #openvariants, [data-wnd=variant]').first().count();
		for (const id of ['openmainmenu', 'opensettings', 'togglesettings', 'togglefollowed', 'togglemainmenu']) if (await p.locator('#' + id).count()) { await p.mouse.move(330 + Math.random() * 9, 330); await p.locator('#' + id).click({ timeout: 2000 }).catch(e => console.log(id, String(e).slice(0, 80))); await sleep(500); if (SHOTS) await p.screenshot({ path: `${SHOTS}/ui-${id}.png` }); }
		check(!(await state(p)).report, 'menus open without errors');
		await p.close();
	},
	async redirect() {
		const p = await ctx.newPage();
		await p.goto('https://www.twitch.tv/ts');
		await p.waitForURL(/player\.html\?channel=ts/, { timeout: 8000 }).then(() => check(true, 'live channel opens the player'), () => check(false, 'live channel opens the player', p.url()));
		await p.goto('https://www.twitch.tv/drm'); await sleep(2500);
		check(p.url().startsWith('https://www.twitch.tv/drm'), 'encrypted channel stays on Twitch', p.url());
		check(await p.locator('#tw5-autoredirection').count() === 1, 'button in the Twitch header'); if (SHOTS) await p.screenshot({ path: `${SHOTS}/button.png` });
		await p.goto('https://www.twitch.tv/directory'); await sleep(1000); await p.click('#go');
		await p.waitForURL(/player\.html\?channel=av1/, { timeout: 8000 }).then(() => check(true, 'in-page navigation opens the player'), () => check(false, 'in-page navigation opens the player', p.url()));
		await p.goto(`chrome-extension://${id}/player.html?channel=drmkey`); await sleep(4000);
		check(p.url() === 'https://www.twitch.tv/drmkey?twitch5=0', 'encrypted playlist hands over to Twitch', p.url());
		await p.close();
	},
};
const run = n => want(n) && jobs[n]().catch(e => check(false, n, e.stack));
await Promise.all(['ts', 'fmp4', 'hevc', 'redirect'].map(run));
await Promise.all(['ads', 'adsboth'].map(run));
for (const n of ['followed', 'float', 'menu', 'offline', 'trouble', 'raid', 'host', 'home', 'icon', 'banners', 'kick', 'youtube', 'tiktok', 'audio', 'alerts', 'stuck', 'notice', 'desktop', 'clicks', 'agree', 'contrast', 'slow', 'chats', 'sleep', 'sound', 'captions', 'move', 'moon', 'looks', 'loader', 'slept', 'ui', 'login', 'av1', 'uhd']) await run(n); // software decoding needs the processor to itself
check(seen.headers.length && seen.headers.every(h => h.origin === 'https://www.twitch.tv'), 'Origin header', JSON.stringify(seen.headers.at(-1)));
console.log('codecs asked for:', seen.usher.at(-1)?.codecs.join());
await ctx.close(); server.close(); fs.rmSync(tmp, { recursive: true, force: true });
console.log(failed ? `${failed} FAILED` : 'ALL PASSED'); process.exit(failed ? 1 : 0);
