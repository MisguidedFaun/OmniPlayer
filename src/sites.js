'use strict';

// The sites whose streams open in the player, for the player, split view and the background script.
// A channel's code is its name on Twitch, "kick:<name>" on Kick, and on YouTube "youtube:@<handle>",
// "youtube:<channel id>" or "youtube:<video id>", on TikTok "tiktok:<name>".
const KICK_PREFIX = 'kick:';
const YOUTUBE_PREFIX = 'youtube:';
const TIKTOK_PREFIX = 'tiktok:';
const CODE_CHANNEL = /^(?:[a-z0-9_]{1,25}|kick:[a-z0-9_-]{1,60}|youtube:(?:@[a-z0-9_.%-]{1,200}|UC[\w-]{22}|[\w-]{11})|tiktok:[a-z0-9_.]{1,30})$/;
const NOT_KICK_CHANNELS = new Set([ 'browse', 'categories', 'category', 'clips', 'dashboard', 'following', 'search', 'settings', 'subscriptions', 'transactions', 'video', 'videos' ]);

// The names and YouTube's handles ignore case, YouTube's ids do not.
function normalizeCode(sCode) {
	return sCode.startsWith(YOUTUBE_PREFIX) && sCode[YOUTUBE_PREFIX.length] !== '@' ? sCode : sCode.toLowerCase();
}
// The code of the channel or video at this address of Kick, YouTube or TikTok, '' if there is none.
function codeFromUrl(sUrl) {
	const oKick = /^(?:https?:\/\/)?(?:www\.)?kick\.com\/(?:popout\/)?([\w-]{1,60})(?:[/?#]|$)/i.exec(sUrl);
	if (oKick) {
		return NOT_KICK_CHANNELS.has(oKick[1].toLowerCase()) ? '' : KICK_PREFIX + oKick[1].toLowerCase();
	}
	const oYouTube = /^(?:https?:\/\/)?(?:(?:www\.|m\.)?youtube\.com\/(?:(@[^/?#\s]+)|channel\/(UC[\w-]{22})|watch\?(?:[^#\s]*&)?v=([\w-]{11})|(?:live|embed)\/([\w-]{11}))|youtu\.be\/([\w-]{11}))/i.exec(sUrl);
	if (oYouTube) {
		const sCode = normalizeCode(YOUTUBE_PREFIX + (oYouTube[1] ? encodeURI(decodeURI(oYouTube[1])) : oYouTube.slice(2).find(sId => sId)));
		return CODE_CHANNEL.test(sCode) ? sCode : '';
	}
	const oTikTok = /^(?:https?:\/\/)?(?:(?:www|m)\.)?tiktok\.com\/@([\w.]{1,30})(?:\/live)?\/?(?:[?#]|$)/i.exec(sUrl);
	if (oTikTok) {
		return TIKTOK_PREFIX + oTikTok[1].toLowerCase();
	}
	return '';
}
// Short name for tabs and lists, until the site tells a better one.
function nameFromCode(sCode) {
	const sName = sCode.replace(/^(?:kick|youtube|tiktok):@?/, '');
	try {
		return decodeURI(sName);
	} catch (_) {
		return sName;
	}
}

// YouTube's own interface for its web pages, without the viewer's sign-in.
async function requestYouTube(sMethod, oParams) {
	const oResponse = await fetch(`https://www.youtube.com/youtubei/v1/${sMethod}?prettyPrint=false`, {
		method: 'POST',
		credentials: 'omit',
		headers: {
			'Content-Type': 'application/json'
		},
		body: JSON.stringify(Object.assign({
			context: {
				client: {
					clientName: 'WEB',
					clientVersion: '2.20261201.00.00',
					// The texts below are compared in English.
					hl: 'en'
				}
			}
		}, oParams)),
		signal: AbortSignal.timeout(2e4)
	});
	if (oResponse.status === 404) {
		return null;
	}
	if (!oResponse.ok) {
		throw new Error(`HTTP ${oResponse.status} youtube`);
	}
	return oResponse.json();
}
function textFromYouTube(oText) {
	return !oText ? '' : oText.simpleText || oText.content || (oText.runs || []).map(({text}) => text).join('');
}
// {bExists, sIdVideo}: the live (or the next planned) video of a channel, sIdVideo is '' if there is none.
async function findVideoYouTube(sCode) {
	const sId = sCode.slice(YOUTUBE_PREFIX.length);
	if (/^[\w-]{11}$/.test(sId)) {
		return {
			bExists: true,
			sIdVideo: sId
		};
	}
	const oAnswer = await requestYouTube('navigation/resolve_url', {
		url: `https://www.youtube.com/${sId.startsWith('@') ? sId : `channel/${sId}`}/live`
	});
	const {watchEndpoint} = oAnswer && oAnswer.endpoint || {};
	return {
		bExists: oAnswer !== null,
		sIdVideo: watchEndpoint && watchEndpoint.videoId || ''
	};
}
async function getMetadataYouTube(sIdVideo) {
	const oAnswer = await requestYouTube('updated_metadata', {
		videoId: sIdVideo
	});
	const oMetadata = {
		bLive: false,
		sTitle: '',
		cViewers: null
	};
	for (const oAction of oAnswer && oAnswer.actions || []) {
		if (oAction.updateViewershipAction) {
			const {videoViewCountRenderer: oCount = {}} = oAction.updateViewershipAction.viewCount || {};
			oMetadata.bLive = oCount.isLive === true;
			oMetadata.cViewers = parseInt(oCount.originalViewCount, 10);
		} else if (oAction.updateTitleAction) {
			oMetadata.sTitle = textFromYouTube(oAction.updateTitleAction.title);
		} else if (oAction.updateDateTextAction) {
			oMetadata.sDate = textFromYouTube(oAction.updateDateTextAction.dateText);
		}
	}
	if (/^(?:Scheduled|Premieres)/.test(oMetadata.sDate || '')) {
		oMetadata.bLive = false;
	}
	return oMetadata;
}

// The channel and its stream, null if there is no such channel.
async function getRoomTikTok(sName) {
	const oResponse = await fetch(`https://www.tiktok.com/api-live/user/room?${new URLSearchParams({
		aid: '1988',
		sourceType: '54',
		staleTime: '600000',
		uniqueId: sName
	})}`, {
		credentials: 'omit',
		cache: 'no-store',
		signal: AbortSignal.timeout(2e4)
	});
	if (!oResponse.ok) {
		throw new Error(`HTTP ${oResponse.status} tiktok`);
	}
	const {data, message, statusCode} = await oResponse.json();
	if (!data || !data.user) {
		if (message === 'user_not_found') {
			return null;
		}
		throw new Error(`tiktok ${statusCode} ${message}`);
	}
	const oRoom = data.liveRoom || {};
	const STATUS_LIVE = 2;
	const aoStreams = [];
	for (const [ oData, bAssumeH265 ] of [ [ oRoom.streamData, false ], [ oRoom.hevcStreamData, true ] ]) {
		const sStreams = oData && oData.pull_data && oData.pull_data.stream_data;
		for (const [ sQuality, {main, backup} ] of Object.entries(sStreams ? JSON.parse(sStreams).data : {})) {
			if (!main || !main.flv) {
				continue;
			}
			const {VCodec, vbitrate, resolution} = JSON.parse(main.sdk_params || '{}');
			const [ cWidth = 0, cHeight = 0 ] = (resolution || '').split('x').map(Number);
			aoStreams.push({
				sQuality,
				bH265: VCodec ? /265|hevc/i.test(VCodec) : bAssumeH265,
				cWidth,
				cHeight,
				nBitrate: vbitrate || 0,
				sUrl: main.flv,
				sUrlReserve: backup && backup.flv || ''
			});
		}
	}
	return {
		bLive: oRoom.status === STATUS_LIVE,
		sIdRoom: String(data.user.roomId || ''),
		sName: data.user.nickname || sName,
		sAvatar: data.user.avatarThumb || '',
		sDescription: data.user.signature || '',
		cFollowers: data.stats && Number.isFinite(data.stats.followerCount) ? data.stats.followerCount : null,
		sTitle: oRoom.title || '',
		cViewers: oRoom.liveRoomStats && Number.isFinite(oRoom.liveRoomStats.userCount) ? oRoom.liveRoomStats.userCount : null,
		aoStreams
	};
}
