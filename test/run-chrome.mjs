// node run-chrome.mjs [channel...]   Needs: npm i playwright, openssl, ./make-media.sh, port 443.
import { chromium } from 'playwright';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { start, seen, live, raid, raidTopics, hostKick } from './mock-twitch.mjs';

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
const only = process.argv.slice(2);
const want = n => !only.length || only.includes(n);
for (let i = 0; i < 20 && (await sw.evaluate(() => chrome.declarativeNetRequest.getDynamicRules())).length < 7; i++) await sleep(200);
await sw.evaluate(() => chrome.storage.local.set({ nVersionSettings: 2, nRandomNum: .5, nCheckVersion: 0, sPreviousVersion: '2100.1.1', bAutoRedirectionNoticed: true, bShowStats: true }));

const state = p => p.evaluate(() => {
	const v = document.getElementById('eye'), r = document.querySelector('iframe[src="report.html"]');
	return { report: r ? r.contentDocument.body.innerText.slice(0, 200) + ' ' + [...r.contentDocument.querySelectorAll('[name=debug-crashreport]')].map(e => { try { return JSON.parse(e.value).ReasonFinishingWork; } catch { return ''; } }).join('') : '',
		w: v?.videoWidth, h: v?.videoHeight, t: v?.currentTime, paused: v?.paused, err: v?.error?.message, frames: v?.getVideoPlaybackQuality().totalVideoFrames, dropped: v?.getVideoPlaybackQuality().droppedVideoFrames };
}).catch(e => ({ report: String(e) }));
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
			const p = await open(ch), log = [];
			for (let i = 0; i < 38; i++) { await sleep(1000); log.push((await state(p)).h); }
			const s = await state(p);
			console.log('   heights:', log.join(' '));
			check(log.includes(h) && log.includes(360) && !log.includes(720) && log.at(-1) === h && !s.report, `${ch}: 360p backup during the ad break, then ${h}p again`, s.report);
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
		check(await st() === '3,flex,ts is offline,Notify me when live,none', 'offline: screen when the stream ends', await st());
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
		if (SHOTS) await p.screenshot({ path: `${SHOTS}/raidoffline.png` });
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
		const visible = () => chat().evaluate(() => document.getElementById('giftwrap').getBoundingClientRect().height > 0);
		const ticked = () => p.evaluate(() => document.getElementById('hidebonusbanner').checked);
		const shot = async name => { if (SHOTS) { await p.addStyleTag({ content: '#stats{display:none!important}' }); await p.screenshot({ path: `${SHOTS}/${name}.png` }); } };
		check(await visible() && !await ticked() && await chat().locator('#giftwrap > .omniplayer-hidebanner').count() === 1, 'bonus banner: shown with one X'); await shot('banners');
		await chat().locator('.omniplayer-hidebanner').click(); await sleep(700);
		check(!await visible() && await ticked() && await chat().evaluate(() => bannerClicks === 0), 'bonus banner: the X hides it and ticks the setting'); await shot('banners2');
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
		const names = await p.locator('.followed-name').allTextContents().then(String);
		check(names === 'Tik OneTikTok', 'tiktok: followed live channels', names);
		if (SHOTS) await p.screenshot({ path: `${SHOTS}/tiktoklist.png` });
		await sw.evaluate(() => { self.shownTt = []; const f = chrome.notifications.create.bind(chrome.notifications); chrome.notifications.create = (id, o) => { shownTt.push(id, o.title, o.message); return f(id, o); }; });
		await p.locator('.followed-row .followed-bell').click(); await sleep(700);
		live.tiktok = ''; await sw.evaluate(async () => { await alertsRun(alertsCheck); const a = await alertsGet(); a['tiktok:tik.one'].nSeenAt = 0; await alertsSave(a); });
		live.tiktok = '72'; await sw.evaluate(() => alertsRun(alertsCheck));
		check(await sw.evaluate(() => shownTt.join()) === 'live:tiktok:tik.one,Tik One is live,Tik title', 'tiktok: live alert', await sw.evaluate(() => shownTt.join()));
		await sw.evaluate(() => alertsRun(() => alertsSet('tiktok:tik.one', false)));
		await p.locator('#followed-input').fill('ts'); await p.locator('#followed-splitgo').click(); await sleep(8000);
		const panes = await p.evaluate(() => [...document.querySelectorAll('.pane')].map(f => { const v = f.contentDocument.getElementById('eye'); return `${v.videoHeight}:${v.currentTime > 2}`; }).join() + ' ' + document.querySelector('#chats .active').src);
		check(panes === '360:true,1080:true https://www.tiktok.com/@tik.one/live?omniplayer=chat&dark=1', 'tiktok: next to a Twitch stream', panes);
		check(!p.errors.length, 'tiktok: no errors', p.errors.join()); await p.close(); await ctx.clearCookies();
		live.tiktok = ''; const off = await open('tiktok:tik.one'); await sleep(2500); check(await off.evaluate(() => document.body.dataset.stateval) === '3', 'tiktok: not live is shown as ended'); await off.close();
		const q = await open('tiktok:nobody'); await sleep(2500); check((await state(q)).report.includes('does not exist'), 'tiktok: unknown channel'); await q.close();
	},
	async youtube() {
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
		await ctx.addCookies([{ name: 'yt', value: '1', url: 'https://www.youtube.com/', sameSite: 'None', secure: true }]);
		await p.reload(); await sleep(5000); await p.locator('#togglefollowed').click(); await sleep(1200);
		const names = await p.locator('.followed-name').allTextContents().then(String);
		check(names === 'You OneYouTube,Tube TwoYouTube', 'youtube: subscribed live channels, the watched one first', names);
		if (SHOTS) await p.screenshot({ path: `${SHOTS}/youtubelist.png` });
		await p.locator('.followed-watched .followed-bell').click(); await sleep(900);
		check(await p.locator('.followed-chip').count() === 1, 'youtube: live alert set', await p.locator('#followed-alertlist').textContent());
		await sw.evaluate(() => { self.shownYt = []; const f = chrome.notifications.create.bind(chrome.notifications); chrome.notifications.create = (id, o) => { shownYt.push(id, o.title, o.message); return f(id, o); }; });
		live.youtube = ''; await sw.evaluate(async () => { await alertsRun(alertsCheck); const a = await alertsGet(); a['youtube:@youone'].nSeenAt = 0; await alertsSave(a); });
		live.youtube = 'ddddddddddd'; await sw.evaluate(() => alertsRun(alertsCheck));
		check(await sw.evaluate(() => shownYt.join()) === 'live:youtube:@youone,youone is live,Talk', 'youtube: live alert', await sw.evaluate(() => shownYt.join()));
		await sw.evaluate(() => alertsRun(() => alertsSet('youtube:@youone', false)));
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
		check(await p.locator('.followed-name').allTextContents().then(String) === 'KickOneKICK', 'kick: followed channels, without a Twitch sign-in', await p.locator('.followed-name').allTextContents().then(String));
		check(await p.locator('.followed-item').first().getAttribute('href').then(h => h.endsWith('?channel=kick%3Akick-one')), 'kick: followed channel link');
		if (SHOTS) await p.screenshot({ path: `${SHOTS}/kick.png` });
		await p.locator('.followed-row .followed-bell').click(); await sleep(700);
		check(await p.locator('.followed-chip').textContent() === 'KickOneKICK', 'kick: live alert set');
		await sw.evaluate(() => { self.shownKick = []; const f = chrome.notifications.create.bind(chrome.notifications); chrome.notifications.create = (id, o) => { shownKick.push(id, o.title); return f(id, o); }; });
		live['kick-one'] = ''; await sw.evaluate(async () => { await alertsRun(alertsCheck); const a = await alertsGet(); a['kick:kick-one'].nSeenAt = 0; await alertsSave(a); });
		live['kick-one'] = 77; await sw.evaluate(() => alertsRun(alertsCheck));
		check(await sw.evaluate(() => shownKick.join()) === 'live:kick:kick-one,KickOne is live', 'kick: live alert', await sw.evaluate(() => shownKick.join()));
		await sw.evaluate(() => alertsRun(() => alertsSet('kick:kick-one', false)));
		check(!(await sw.evaluate(() => alertsRun(() => alertsSet('kick:nobody', true)))), 'kick: alert for an unknown channel refused');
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
		const p = await open('ts'); await sleep(4000);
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
		await sw.evaluate(() => alertsRun(alertsCheck));
		check(await shown() === '[]', 'alerts: nothing for a channel that was already live', await shown());
		live.hevc = 's2'; live.fmp4 = 's3';
		await sw.evaluate(() => alertsRun(alertsCheck)); await sw.evaluate(() => alertsRun(alertsCheck));
		check(await shown() === JSON.stringify([['live:hevc', 'HEVC is live', 'Hearthstone\nHi']]), 'alerts: one notification, only for the chosen channel', await shown());
		live.hevc = 's4'; await sw.evaluate(() => alertsRun(alertsCheck));
		check(JSON.parse(await shown()).length === 1, 'alerts: quiet when a stream restarts');
		live.hevc = ''; live.av1 = 's9';
		await sw.evaluate(async () => { const a = await alertsGet(); a.hevc.nSeenAt = 0; await alertsSave(a); await alertsRun(alertsCheck); }); live.hevc = 's5';
		console.log('     waiting for the browser to check by itself');
		for (let i = 0; i < 75 && JSON.parse(await shown()).length < 2; i++) await sleep(1000);
		check(JSON.parse(await shown()).length === 2, 'alerts: scheduled check notifies', await shown());
		await p.locator('.followed-chip .followed-bell').first().click(); await sleep(500); await p.locator('.followed-chip .followed-bell').first().click(); await sleep(500);
		check(!await sw.evaluate(() => chrome.alarms.get('live-alerts')) && !await p.locator('#followed-alerts').isVisible(), 'alerts: can be turned off');
		check(!p.errors.length, 'alerts: no errors', p.errors.join());
		await p.close();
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
	async sleep() {
		const p = await ctx.newPage();
		p.on('pageerror', e => check(false, 'sleep timer', String(e)));
		await p.goto(`chrome-extension://${id}/split.html?c=ts&c=fmp4`); await sleep(6000);
		const pane = n => p.frameLocator(`.pane >> nth=${n}`);
		const each = fn => p.evaluate(s => [...document.querySelectorAll('.pane')].map(f => { const d = f.contentDocument, v = d.getElementById('eye'); return s === 'left' ? d.getElementById('sleep-left').textContent : String(v.paused); }).join(), fn);
		const openMenu = async () => { await p.mouse.move(100, 300); await sleep(250); await p.mouse.move(180, 380); await sleep(100); await pane(0).locator('#togglesleep').click(); await sleep(400); };
		await openMenu();
		const gap = await p.evaluate(() => { const d = document.querySelector('.pane').contentDocument; return d.getElementById('sleep').getBoundingClientRect().left - d.getElementById('togglesleep').getBoundingClientRect().left; });
		check(Math.abs(gap) < 12, 'sleep timer: opens above its button', gap);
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
for (const n of ['followed', 'float', 'menu', 'offline', 'raid', 'host', 'home', 'icon', 'banners', 'kick', 'youtube', 'tiktok', 'audio', 'alerts', 'chats', 'sleep', 'ui', 'login', 'av1', 'uhd']) await run(n); // software decoding needs the processor to itself
check(seen.headers.length && seen.headers.every(h => h.origin === 'https://www.twitch.tv'), 'Origin header', JSON.stringify(seen.headers.at(-1)));
console.log('codecs asked for:', seen.usher.at(-1)?.codecs.join());
await ctx.close(); server.close(); fs.rmSync(tmp, { recursive: true, force: true });
console.log(failed ? `${failed} FAILED` : 'ALL PASSED'); process.exit(failed ? 1 : 0);
