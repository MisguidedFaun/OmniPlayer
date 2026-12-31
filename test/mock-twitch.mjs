// A local stand-in for the parts of Twitch the player talks to. Every Twitch host name must resolve
// to this server (see run-*.mjs). Channels are named after the stream they serve.
import https from 'node:https';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const MEDIA = path.join(import.meta.dirname, 'media');
const SEG = 2;
const COUNT = 30;
const started = Date.now();
export const trouble = { mode: '' }; // cut: no answer, busy: 503, gone: the address of the list no longer works, once
export const live = {}; // channel -> stream id, for live alerts
export const seen = { gql: [], headers: [], usher: [], kick: [], youtube: [], tiktok: [], pings: 0 };
// channel -> master playlist: [group, title, bandwidth, directory, codecs needed]
const CHANNELS = {
	ts: [['chunked', '1080p (source)', 6e6, 'ts1080'], ['360p30', '360p', 6e5, 'ts360']],
	fmp4: [['chunked', '1080p60 (source)', 6e6, 'fmp4h264'], ['360p30', '360p', 6e5, 'ts360'], ['audio_only', 'audio_only', 16e4, 'audio']],
	av1: [['chunked', '1440p (source)', 9e6, 'av1440', 'av1'], ['1080p60', '1080p60', 6e6, 'fmp4h264']],
	uhd: [['chunked', '2160p (source)', 2e7, 'av2160', 'av1'], ['1080p60', '1080p60', 6e6, 'fmp4h264']],
	hevc: [['chunked', '1440p (source)', 9e6, 'hevc1440', 'h265'], ['1080p60', '1080p60', 6e6, 'fmp4h264']],
	ads: [['chunked', '1080p (source)', 6e6, 'ts1080']],
	adsboth: [['chunked', '1080p (source)', 6e6, 'ts1080']],
	adspbp: [['chunked', '1080p (source)', 6e6, 'ts1080']], // the picture-by-picture backup has ads too
	av1ads: [['chunked', '1440p (source)', 9e6, 'av1440', 'av1']],
	// 1440p only for signed-in viewers, like Twitch does.
	login: [['chunked', '1440p (source)', 9e6, 'av1440', 'av1', true], ['1080p60', '1080p60', 6e6, 'fmp4h264']],
	drmkey: [['chunked', '1080p (source)', 6e6, 'ts1080']]
};
const first = {}; // when a playlist of a channel was first requested; ad breaks are relative to it
const AD_FROM = 8, AD_TO = 20;

const idOf = login => Object.keys(CHANNELS).indexOf(login) + 1;
function body(req) {
	return new Promise(r => { let s = ''; req.on('data', d => s += d); req.on('end', () => r(s)); });
}
function gql(q, auth) {
	const s = q.query || '', v = q.variables || {};
	if (s.includes('streamPlaybackAccessToken')) {
		return { data: { streamPlaybackAccessToken: { value: JSON.stringify({ channel: v.login, channel_id: idOf(v.login), playerType: v.playerType, user: auth || '' }), signature: 'sig' } } };
	}
	if (s.includes('users(logins')) {
		return { data: { users: v.logins.map(login => CHANNELS[login] ? { login, displayName: login.toUpperCase(), broadcastSettings: { title: 'Hi' }, stream: live[login] ? { id: live[login], game: { displayName: 'Hearthstone' } } : null } : null) } };
	}
	if (s.includes('FollowingLive')) {
		return { data: { currentUser: { followedLiveUsers: { edges: ['av1', 'ts', 'fmp4'].map((login, i) => ({ node: { login, displayName: login.toUpperCase(), profileImageURL: '', broadcastSettings: { title: `Playing ${login}` }, stream: { viewersCount: (i + 1) * 100, game: { displayName: 'Hearthstone' } } } })) } } } };
	}
	if (s.includes('isEncrypted')) {
		return { data: { user: v.login === 'drm' || CHANNELS[v.login] ? { stream: { isEncrypted: v.login === 'drm' }, watchParty: null } : null } };
	}
	if (s.includes('viewersCount')) {
		return { data: { user: { login: Object.keys(CHANNELS)[v.id - 1], broadcastSettings: { title: 'Test broadcast', game: { id: 1, name: 'Hearthstone', displayName: 'Hearthstone', slug: 'hearthstone' } }, stream: { id: '777', type: 'live', viewersCount: 1234, archiveVideo: { id: '123' }, createdAt: new Date(started - 36e5).toISOString() } } } };
	}
	if (s.includes('followers')) {
		return { data: { user: { id: String(idOf(v.login)), displayName: v.login, description: 'd', createdAt: '2015-01-01T00:00:00Z', followers: { totalCount: 5 }, broadcastSettings: { language: 'EN' }, self: null, profileImageURL: '' } } };
	}
	return { data: {} };
}
function media(ch, dir, backup) {
	const now = (Date.now() - started) / 1e3;
	const last = Math.floor(now / SEG) + 6;
	const from = last - 6;
	const fmp4 = fs.existsSync(path.join(MEDIA, dir, 'init.mp4'));
	const t0 = (first[ch] ??= now);
	let out = `#EXTM3U\n#EXT-X-VERSION:${fmp4 ? 6 : 3}\n#EXT-X-TARGETDURATION:4\n#EXT-X-MEDIA-SEQUENCE:${from}\n#EXT-X-${ch === 'kick' ? 'NET-LIVE-VIDEO' : 'TWITCH'}-LIVE-SEQUENCE:${from}\n`;
	if (ch === 'drmkey') {
		out += '#EXT-X-KEY:METHOD=SAMPLE-AES-CTR,KEYFORMAT="urn:uuid:edef8ba9-79d6-4ace-a3c8-27dcd51d21ed",URI="data:text/plain;base64,AAAA"\n';
	}
	let wasAd = false, map = '';
	for (let i = from; i < last; i++) {
		const t = (i - 5) * SEG - t0;
		const ad = ch.includes('ads') && (!backup || ch === 'adsboth' || ch === 'adspbp' && backup === 'picture-by-picture') && t >= AD_FROM && t < AD_TO;
		const d = ad ? 'ad' : dir;
		const n = i % COUNT;
		if (ad && !wasAd) {
			out += `#EXT-X-DATERANGE:ID="stitched-ad-1",CLASS="twitch-stitched-ad",START-DATE="${new Date().toISOString()}",DURATION=14.0,X-TV-TWITCH-AD-RADS-TOKEN="radtoken",X-TV-TWITCH-AD-POD-LENGTH="1",X-TV-TWITCH-AD-POD-POSITION="0",X-TV-TWITCH-AD-ROLL-TYPE="MIDROLL"\n`;
		}
		if (ad !== wasAd || n === 0) out += '#EXT-X-DISCONTINUITY\n';
		if (fmp4 && !ad && map !== d) out += `#EXT-X-MAP:URI="https://v1.ttvnw.net/seg/${d}/init.mp4"\n`;
		map = ad ? '' : d;
		wasAd = ad;
		out += `#EXT-X-PROGRAM-DATE-TIME:${new Date(started + i * SEG * 1e3).toISOString()}\n#EXTINF:2.000,${ad ? 'Amazon|1' : 'live'}\nhttps://v1.ttvnw.net/seg/${d}/${n}.${fmp4 && !ad ? 'mp4' : 'ts'}?${i}\n`;
	}
	return out;
}
const CSP = "default-src 'self' https:; script-src 'self' 'nonce-abc'; frame-ancestors 'self'";
const PAGE = `<!doctype html><title>Twitch</title><body><div class="top-nav__menu"><div></div><div><div>search</div></div></div><a id=go href="/av1">av1</a>
<script nonce=abc>go.onclick=e=>{e.preventDefault();history.pushState({},'','/av1');document.title='av1'}</script><p>TWITCH SITE</p>`;
const CHAT = `<!doctype html><title>chat</title><style>body{background:#18181b;color:#eee}</style><body><p id=chat>CHAT FRAME</p><button id=bonus><span class=claimable-bonus__icon>bonus</span></button><div class=chat-line__message id=line><span>viewer: </span></div><script nonce=abc>let n=0;bonus.onclick=()=>{bonus.dataset.n=++n};const b=document.createElement('span');b.dataset.aTarget='chat-line-message-body';b.textContent='secret text';const l=line;l.append(b);l.remove();setTimeout(()=>document.body.append(l),300);setTimeout(()=>{const d=document.createElement('span');d.className='chat-line__message--deleted-notice';d.textContent='message deleted';b.replaceWith(d)},900)</script>`;

// The parts of Twitch's chat that banners-page.js looks at: the banner above the messages, with React's data.
const CHAT_BANNERS = `<!doctype html><title>chat</title><style>*{box-sizing:border-box}body{margin:0;background:#18181b;color:#efeff1;font:13px Inter,Arial,sans-serif}.head{height:36px;line-height:36px;text-align:center;font-weight:600;border-bottom:1px solid #35353b}
#gift{height:72px;background:#1f69ff;display:flex;align-items:center;gap:10px;padding:0 10px;color:#fff}#gift b{display:block;font-size:14px}#gift .bar{height:5px;border-radius:3px;background:linear-gradient(90deg,#fff 63%,#0a3da8 0);margin-top:6px}#gift .grow{flex:1}#gift .g{width:32px;height:32px;border-radius:50%;background:#0a3da8;text-align:center;line-height:32px;font-size:16px}
.m{padding:5px 12px}</style><body><div class=head>Stream Chat</div><div class=chat-room__content><div id=slot><div id=giftwrap><div id=gift><span>&#8249;</span><span style="font-size:34px">&#127872;</span><div class=grow><b>Bonus Round - Level 7</b>Next reward at Level 9<div class=bar></div></div><span class=g>&#127873;</span><span>&#8250;</span></div></div></div><div class="chat-list--default"><div class=m><b style="color:#ff69b4">viewer_one</b>: SCAMATHON ALERT</div><div class=m><b style="color:#5cb3ff">viewer_two</b>: that was a good turn</div><div class=m><b style="color:#9acd32">viewer_three</b>: hello from Sweden</div></div></div>
<script nonce=abc>const el=i=>document.getElementById(i),room=document.querySelector('.chat-room__content'),K='__reactFiber$mock';window.bannerClicks=0;
const host=(e,p={})=>e[K]={stateNode:e,memoizedProps:p,child:null,sibling:null,return:null};const link=(p,...c)=>{p.child=c[0];c.forEach((x,i)=>{x.return=p;x.sibling=c[i+1]||null});return p};const comp=p=>({stateNode:null,memoizedProps:p,child:null,sibling:null,return:null});
link(host(room),link(host(el('slot')),link(host(el('giftwrap')),link(comp({activePage:'promo_train',toggleForward(){},leaderboardMode:'ALLTIME'}),host(el('gift'))))),link(host(document.querySelector('.chat-list--default')),comp('text')));
el('gift').onclick=()=>bannerClicks++</script>`;

const FOLLOWING = `<!doctype html><title>Following</title><script nonce=abc>fetch('https://gql.twitch.tv/gql',{method:'POST',body:JSON.stringify([{query:'FollowingLive'}])})</script>`;

// TikTok's endless streams: three seconds at once, then at the speed of playback.
function flv(res, name, stopAfter) {
	const data = fs.readFileSync(path.join(MEDIA, 'flv', name)), rate = data.length / (SEG * COUNT);
	let sent = Math.round(rate * 3), ticks = 0;
	res.writeHead(200, { 'content-type': 'video/x-flv', 'access-control-allow-origin': '*' });
	res.write(data.subarray(0, sent));
	const timer = setInterval(() => {
		const next = Math.min(data.length, sent + Math.round(rate / 5));
		res.write(data.subarray(sent, next)); sent = next;
		if (++ticks >= stopAfter * 5 || sent === data.length) { clearInterval(timer); res.end(); }
	}, 200);
	res.on('close', () => clearInterval(timer));
}
const TIKTOK_LIVE = `<!doctype html><title>TikTok</title><body style="background:#fff"><div style="transform:scale(.9)"><video id=v></video><p id=other>OTHER</p><div data-e2e="public-screen-container" style="width:300px;height:200px;background:#1e1e1e;color:#eee">CHAT <input></div></div><script>v.play();fetch('https://pull-f5-tt01.tiktokcdn-us.com/1080.flv?own=1').catch(()=>{})</script>`;
const TIKTOK_FOLLOWING = `<!doctype html><title>Following</title><script>fetch('https://webcast.tiktok.com/webcast/feed/?req_from=live_mt_pc_web_follow_tab_refresh')</script>`;
const tiktokRoom = () => { const isLive = live.tiktok !== '', one = (name, codec, resolution) => ({ main: { flv: `https://pull-f5-tt01.tiktokcdn-us.com/${name}.flv`, sdk_params: JSON.stringify({ VCodec: codec, resolution, vbitrate: 1e6 }) } });
	return JSON.stringify({ statusCode: 0, message: '', data: { user: { uniqueId: 'tik.one', nickname: 'Tik One', roomId: live.tiktok || '71', avatarThumb: '', signature: 'about' }, stats: { followerCount: 9 }, liveRoom: { status: isLive ? 2 : 4, title: 'Tik title', liveRoomStats: { userCount: 77 },
		...(isLive && { streamData: { pull_data: { stream_data: JSON.stringify({ data: { sd: one('360', 'h264', '640x360'), ao: one('audio', 'h264', '') } }) } }, hevcStreamData: { pull_data: { stream_data: JSON.stringify({ data: { origin: one('1080', 'h264', '1920x1080'), hd: one('none', 'h265', '1280x720') } }) } } }) } } }); };

// Answers commands like YouTube's embedded player.
const EMBED = `<!doctype html><body style="background:#123;color:#fff"><p id=t>EMBED</p><script>const tell=(event,info)=>parent.postMessage(JSON.stringify({event,info}),'*');window.got=[];
addEventListener('message',e=>{const m=JSON.parse(e.data);if(m.event==='listening'&&!window.ready){ready=1;tell('onReady',null);tell('onStateChange',1)}
if(m.event==='command'){got.push(m.func+(m.args.length?':'+m.args:''));if(m.func==='pauseVideo')tell('onStateChange',2);if(m.func==='playVideo')tell('onStateChange',1)}})</script>`;
const youtubeSubscriptions = () => `<!doctype html><script>x={"key":"logged_in","value":"1"}</script><script nonce="a">var ytInitialData = ${JSON.stringify({ contents: [
	{ videoRenderer: { videoId: 'aaaaaaaaaaa', title: { runs: [{ text: 'Talk' }] }, ownerText: { runs: [{ text: 'You One', navigationEndpoint: { browseEndpoint: { canonicalBaseUrl: '/@YouOne' } } }] }, viewCountText: { runs: [{ text: '300' }, { text: ' watching' }] }, badges: [{ metadataBadgeRenderer: { style: 'BADGE_STYLE_TYPE_LIVE_NOW' } }] } },
	{ videoRenderer: { videoId: 'bbbbbbbbbbb', title: { runs: [{ text: 'Old video' }] }, ownerText: { runs: [{ text: 'Not live' }] } } },
	{ richItemRenderer: { content: { lockupViewModel: { contentId: 'ccccccccccc', contentImage: { x: { badgeStyle: 'THUMBNAIL_OVERLAY_BADGE_STYLE_LIVE' } }, metadata: { lockupMetadataViewModel: { title: { content: 'Game' }, metadata: { contentMetadataViewModel: { metadataRows: [{ metadataParts: [{ text: { content: 'Tube Two' } }] }, { metadataParts: [{ text: { content: '1.2K watching' } }] }] } }, link: { canonicalBaseUrl: '/channel/UCabcdefghijklmnopqrstuv' } } } } } } }] })};</script>`;

const raidSockets = new Map();
export const raidTopics = () => [...raidSockets.values()];
export const raid = (type, target, id = 'raid-1', source = '') => raidSockets.forEach((topic, tell) => tell({ type: 'notification', notification: { type: 'pubsub', pubsub: JSON.stringify({ type, raid: { id, source_id: source || topic.slice(5), target_login: target, target_display_name: target.toUpperCase(), target_profile_image: '', force_raid_now_seconds: 90, transition_jitter_seconds: 0, viewer_count: 5 } }) } }));

export const hostKick = slug => raidSockets.forEach((channel, tell) => tell({ event: 'App\\Events\\ChatMoveToSupportedChannelEvent', channel, data: JSON.stringify({ channel: { id: 1 }, slug, hosted: { id: 2, username: slug.toUpperCase(), slug, viewers_count: 5, is_live: true, profile_pic: null } }) }));

export function start({ key, cert, port = 443 }) {
	const server = https.createServer({ key, cert }, async (req, res) => {
		const url = new URL(req.url, `https://${req.headers.host}`);
		const host = url.hostname;
		const cors = { 'access-control-allow-origin': req.headers.origin || '*', 'access-control-allow-headers': '*, authorization, client-id, client-integrity, content-type, x-device-id, accept-language', 'cache-control': 'no-store' };
		const send = (code, type, data, extra = {}) => { res.writeHead(code, { 'content-type': type, ...cors, ...extra }); res.end(data); };
		if (req.method === 'OPTIONS') return send(204, 'text/plain', '');
		if (host === live.hang) return; // a site that never answers
		if (trouble.mode === 'cut' && /gql\.twitch|ttvnw/.test(host)) return void req.socket.destroy();
		if (trouble.mode === 'busy' && /ttvnw/.test(host)) return send(503, 'text/plain', '');
		if (trouble.mode === 'gone' && url.pathname.startsWith('/list/')) { trouble.mode = ''; return send(404, 'text/plain', ''); }
		if (host === 'gql.twitch.tv') {
			const q = JSON.parse(await body(req));
			for (const one of [q].flat()) seen.gql.push(one);
			// The player's own requests; content.js asks from a real twitch.tv page instead.
			if ((q.query || '').includes('streamPlaybackAccessToken')) seen.headers.push({ origin: req.headers.origin, referer: req.headers.referer });
			return send(200, 'application/json', JSON.stringify(Array.isArray(q) ? q.map(one => gql(one, req.headers.authorization)) : gql(q, req.headers.authorization)));
		}
		if (host.endsWith('.tiktok.com')) {
			seen.tiktok.push({ path: url.pathname, origin: req.headers.origin });
			if (url.pathname === '/api-live/user/room') return send(200, 'application/json', url.searchParams.get('uniqueId') === 'tik.one' ? tiktokRoom() : '{"data":null,"message":"user_not_found","statusCode":19881007}');
			if (url.pathname === '/webcast/feed/') return send(200, 'application/json', JSON.stringify({ status_code: 0, data: [{ data: { title: 'Tik title', user_count: 77, owner: { display_id: 'tik.one', nickname: 'Tik One', avatar_thumb: { url_list: [] } } } }] }));
			return send(200, 'text/html', url.pathname === '/live/following' ? TIKTOK_FOLLOWING : TIKTOK_LIVE, { 'x-frame-options': 'SAMEORIGIN' });
		}
		if (host.endsWith('.tiktokcdn-us.com')) {
			const name = url.pathname.slice(1);
			seen.tiktok.push({ path: name + url.search });
			// The first connection breaks off after a while.
			return flv(res, name, name === '1080.flv' && !live.tiktokDropped ? (live.tiktokDropped = 12) : 1e3);
		}
		if (host === 'www.youtube.com') {
			seen.youtube.push({ path: url.pathname, origin: req.headers.origin, referer: req.headers.referer });
			if (url.pathname === '/feed/subscriptions') return send(200, 'text/html', /yt=1/.test(req.headers.cookie) ? youtubeSubscriptions() : '<script>x={"key":"logged_in","value":"0"}</script>');
			if (url.pathname.startsWith('/embed/')) return send(200, 'text/html', EMBED);
			if (url.pathname === '/live_chat') return send(200, 'text/html', CHAT, { 'x-frame-options': 'SAMEORIGIN' });
			if (req.headers.origin !== 'https://www.youtube.com') return send(403, 'text/plain', 'Sorry');
			const q = JSON.parse(await body(req) || '{}');
			const isLive = live.youtube !== '';
			if (url.pathname.endsWith('/resolve_url')) return /@youone\/live$/.test(q.url) ? send(200, 'application/json', JSON.stringify({ endpoint: isLive ? { watchEndpoint: { videoId: live.youtube || 'aaaaaaaaaaa' } } : { browseEndpoint: {} } })) : send(404, 'application/json', '{}');
			if (url.pathname.endsWith('/updated_metadata')) return send(200, 'application/json', JSON.stringify({ actions: [{ updateViewershipAction: { viewCount: { videoViewCountRenderer: { isLive, originalViewCount: '300' } } } }, { updateTitleAction: { title: { runs: [{ text: 'Talk' }] } } }] }));
			return send(200, 'application/json', JSON.stringify({ contents: { twoColumnWatchNextResults: { results: { results: { contents: [{ videoSecondaryInfoRenderer: { owner: { videoOwnerRenderer: { title: { runs: [{ text: 'You One' }] } } } } }] } } } } }));
		}
		if (host === 'web.kick.com') {
			seen.kick.push({ path: url.pathname, origin: req.headers.origin });
			return url.pathname === '/api/v1/realtime/connection' ? send(200, 'application/json', JSON.stringify({ data: { connections: [{ credentials: { app_key: 'abc123', cluster: 'us2' }, provider: 'pusher' }], mode: 'websocket' }, message: 'success' })) : send(404, 'application/json', '{}');
		}
		if (host === 'kick.com') {
			seen.kick.push({ path: url.pathname, origin: req.headers.origin, auth: req.headers.authorization });
			const slug = url.pathname.split('/').pop();
			if (slug === 'followed') return req.headers.authorization === 'Bearer 1|kick-token' ? send(200, 'application/json', JSON.stringify(url.searchParams.get('cursor') === '0' ?
				{ nextCursor: 5, channels: [{ is_live: true, channel_slug: 'kick-one', user_username: 'KickOne', viewer_count: 250, category_name: 'IRL', session_title: 'Hi', profile_picture: null }] } :
				{ nextCursor: null, channels: [{ is_live: false, channel_slug: 'off', user_username: 'Off', viewer_count: 0 }] })) : send(401, 'application/json', '{}');
			if (url.pathname.endsWith('/chat')) return send(200, 'text/html', CHAT);
			if (slug === 'videos') return send(200, 'application/json', JSON.stringify([{ is_live: true, start_time: new Date(Date.now() - 72e5).toISOString().slice(0, 19).replace('T', ' '), duration: 0, video: { uuid: 'rec-1' } }]));
			if (slug !== 'kick-one' && slug !== 'kick-two') return send(404, 'application/json', '{}');
			return send(200, 'application/json', JSON.stringify({ id: slug === 'kick-one' ? 1 : 2, slug, playback_url: 'https://fa723fc1b171.us-west-2.playback.live-video.net/ts.m3u8?token=x', followers_count: 7, user: { username: 'KickOne', bio: 'b', profile_pic: null },
				livestream: live[slug] === '' ? null : { id: live[slug] || 55, session_title: 'Kick title', viewer_count: 4321, start_time: '2026-12-26 18:20:38', categories: [{ name: 'IRL', slug: 'irl' }], lang_iso: 'en' } }));
		}
		if (host === 'fa723fc1b171.us-west-2.playback.live-video.net') {
			seen.kick.push({ path: 'master', origin: req.headers.origin });
			return send(200, 'application/vnd.apple.mpegurl', `#EXTM3U\n#EXT-X-SESSION-DATA:DATA-ID="SERVER-TIME",VALUE="${(Date.now() / 1e3).toFixed(2)}"\n#EXT-X-SESSION-DATA:DATA-ID="BROADCAST-ID",VALUE="99"\n#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subtitles",NAME="English",URI="x.m3u8"\n` + CHANNELS.ts.map(([g, t, bw, d]) =>
				`#EXT-X-MEDIA:TYPE=VIDEO,GROUP-ID="${g}",NAME="${t}",AUTOSELECT=YES,DEFAULT=YES\n#EXT-X-STREAM-INF:BANDWIDTH=${bw},VIDEO="${g}",SUBTITLES="subtitles"\nhttps://v1.ttvnw.net/list/kick/main/${d}.m3u8\n`).join(''));
		}
		if (host === 'usher.ttvnw.net') {
			const ch = /hls\/(.+)\.m3u8/.exec(url.pathname)[1];
			if (live[ch] === '') return send(404, 'application/json', '[{"error_code":"transcode_does_not_exist"}]');
			const token = JSON.parse(url.searchParams.get('token'));
			const backup = token.playerType !== 'site' && token.playerType;
			const codecs = url.searchParams.get('supported_codecs').split(',');
			seen.usher.push({ ch, backup, codecs });
			const list = backup ? [['360p30', '360p', 6e5, 'ts360']] : CHANNELS[ch].filter(v => !v[4] || codecs.includes(v[4])).filter(v => !v[5] || token.user === 'OAuth test-token');
			return send(200, 'application/vnd.apple.mpegurl', `#EXTM3U\n#EXT-X-TWITCH-INFO:SERVER-TIME="${(Date.now() / 1e3).toFixed(2)}",BROADCAST-ID="777"\n` + list.map(([g, t, bw, d]) =>
				`#EXT-X-MEDIA:TYPE=VIDEO,GROUP-ID="${g}",NAME="${t}",AUTOSELECT=YES,DEFAULT=YES\n#EXT-X-STREAM-INF:BANDWIDTH=${bw},VIDEO="${g}"\nhttps://v1.ttvnw.net/list/${ch}/${backup || 'main'}/${d}.m3u8\n`).join(''));
		}
		if (host === 'v1.ttvnw.net') {
			const [, kind, a, b, c] = url.pathname.split('/');
			if (kind === 'list') return send(200, 'application/vnd.apple.mpegurl', media(a, c.replace('.m3u8', ''), b !== 'main' && b) + (live[a] === '' ? '#EXT-X-ENDLIST\n' : ''));
			return send(200, 'video/mp4', fs.readFileSync(path.join(MEDIA, a, path.basename(b))));
		}
		if (host === 'www.twitch.tv') {
			return send(200, 'text/html', url.pathname.endsWith('/chat') ? url.pathname.includes('/fmp4/') ? CHAT_BANNERS : CHAT : url.pathname === '/directory/following/live' ? FOLLOWING : PAGE, { 'content-security-policy': CSP, 'x-frame-options': 'SAMEORIGIN' });
		}
		send(404, 'text/plain', '');
	});
	// Twitch's announcements: a web socket that sends unmasked text frames shorter than 64 KB.
	server.on('upgrade', (req, socket) => {
		const accept = crypto.createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
		socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
		const tell = data => { const b = Buffer.from(JSON.stringify(data)); const head = b.length < 126 ? Buffer.from([0x81, b.length]) : Buffer.from([0x81, 126, b.length >> 8, b.length & 255]); if (!socket.destroyed) socket.write(Buffer.concat([head, b])); };
		const kick = req.headers.host === 'ws-us2.pusher.com';
		tell(kick ? { event: 'pusher:connection_established', data: '{"socket_id":"1.2","activity_timeout":4}' } : { type: 'welcome', welcome: { keepaliveSec: 15 } });
		const alive = setInterval(() => kick || tell({ type: 'keepalive' }), 1e4);
		socket.on('error', () => {}); socket.on('close', () => { clearInterval(alive); raidSockets.delete(tell); }); socket.on('data', data => {
			if ((data[0] & 15) === 8) return void socket.end(Buffer.from([0x88, 0]));
			if ((data[0] & 15) !== 1) return;
			const long = (data[1] & 127) === 126, at = long ? 4 : 2, n = long ? data.readUInt16BE(2) : data[1] & 127;
			const m = JSON.parse(Buffer.from(data.subarray(at + 4, at + 4 + n)).map((x, i) => x ^ data[at + i % 4]).toString());
			if (m.event === 'pusher:ping') { seen.pings++; tell({ event: 'pusher:pong', data: {} }); }
			if (m.event === 'pusher:subscribe') { raidSockets.set(tell, m.data.channel); tell({ event: 'pusher_internal:subscription_succeeded', data: '{}', channel: m.data.channel }); }
			if (m.type === 'subscribe') { raidSockets.set(tell, m.subscribe.pubsub.topic); tell({ type: 'subscribeResponse', subscribeResponse: { result: 'ok', subscription: { id: m.subscribe.id } } }); }
		});
	});
	return new Promise(r => server.listen(port, '127.0.0.1', () => r(server)));
}
