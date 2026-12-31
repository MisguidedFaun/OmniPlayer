'use strict';

// YouTube live streams in the same window. YouTube's streams can be played only by YouTube's own player,
// so that player is put in place of ours, and the buttons around it send it commands. It has the
// interface of m_TwitchSite in player.js, as far as the player uses it with bEmbedded.
const m_YouTube = (() => {
	const ORIGIN = 'https://www.youtube.com';
	const INTERVAL_UPDATE_METADATA = 6e4;
	const INTERVAL_CHECK_LIVE = 6e4;
	const PLAYER_ENDED = 0, PLAYER_PLAYS = 1, PLAYER_PAUSED = 2;
	let _sCodeChannel = '';
	let _sIdVideo = '';
	let _elPlayer = null;
	let _nTimerMetadata = 0;
	let _nTimerHello = 0;
	let _bSentMetadataChannel = false;
	function GetUrlChannel() {
		const sId = _sCodeChannel.slice(YOUTUBE_PREFIX.length);
		return `${ORIGIN}/${sId.startsWith('@') ? sId : sId.length === 11 ? `watch?v=${sId}` : `channel/${sId}`}`;
	}
	function GetUrlPanelChat() {
		return _sIdVideo ? `${ORIGIN}/live_chat?${new URLSearchParams(Object.assign({
			v: _sIdVideo,
			is_popout: '1'
		}, m_Settings.Get('bDarkChat') ? {
			dark_theme: '1'
		} : {}))}` : 'about:blank';
	}
	async function findVideo() {
		const {bExists, sIdVideo} = await findVideoYouTube(_sCodeChannel);
		if (!bExists) {
			m_Debug.FinishWorkAndShowMessage('J0203');
		}
		// A channel's page can also lead to a planned stream. A video that was asked for by its id plays anyway.
		_sIdVideo = sIdVideo && (_sCodeChannel.endsWith(sIdVideo) || (await getMetadataYouTube(sIdVideo)).bLive) ? sIdVideo : '';
	}
	function send(sEvent, oMore) {
		if (_elPlayer) {
			_elPlayer.contentWindow.postMessage(JSON.stringify(Object.assign({
				event: sEvent,
				id: 1,
				channel: 'widget'
			}, oMore)), ORIGIN);
		}
	}
	function command(func, ...args) {
		send('command', {
			func,
			args
		});
	}
	function ApplyVolume() {
		command(m_Settings.Get('bMute') ? 'mute' : 'unMute');
		command('setVolume', m_Settings.Get('nVolume2'));
	}
	const handleMessage = AddHandlerExceptions(oEvent => {
		if (!_elPlayer || oEvent.source !== _elPlayer.contentWindow || oEvent.origin !== ORIGIN || typeof oEvent.data != 'string') {
			return;
		}
		let oMessage;
		try {
			oMessage = JSON.parse(oEvent.data);
		} catch (_) {
			return;
		}
		clearInterval(_nTimerHello);
		if (oMessage.event === 'onReady') {
			ApplyVolume();
		} else if (oMessage.event === 'onError') {
			m_Log.Warn(`[YouTube] Player error ${oMessage.info}`);
		} else if (oMessage.event === 'onStateChange') {
			m_Log.Info(`[YouTube] Player state ${oMessage.info}`);
			const nState = m_Control.GetState();
			if (oMessage.info === PLAYER_PLAYS && nState !== STATE_PLAYBACK) {
				if (nState === STATE_STOPPED) {
					m_Control.ChangeState(STATE_START_BROADCAST);
				}
				m_Control.ChangeState(STATE_PLAYBACK);
			} else if (oMessage.info === PLAYER_PAUSED) {
				m_Control.ChangeState(STATE_STOPPED);
			} else if (oMessage.info === PLAYER_ENDED) {
				_sIdVideo = '';
				show();
			}
		}
	});
	function insertPlayer() {
		_elPlayer = document.createElement('iframe');
		_elPlayer.id = 'embed';
		_elPlayer.allow = 'autoplay; fullscreen; encrypted-media; picture-in-picture';
		_elPlayer.src = `${ORIGIN}/embed/${_sIdVideo}?${new URLSearchParams({
			autoplay: '1',
			enablejsapi: '1',
			playsinline: '1',
			mute: m_Settings.Get('bMute') ? '1' : '0'
		})}`;
		_elPlayer.addEventListener('load', () => {
			// The player answers only after its script has started.
			clearInterval(_nTimerHello);
			_nTimerHello = setInterval(() => send('listening'), 500);
		});
		NodeById('eye').insertAdjacentElement('afterend', _elPlayer);
	}
	// Plays the live video, or waits for one.
	function show() {
		if (_elPlayer) {
			clearInterval(_nTimerHello);
			_elPlayer.remove();
			_elPlayer = null;
		}
		if (_sIdVideo) {
			insertPlayer();
			m_Control.ChangeState(STATE_START_BROADCAST);
		} else {
			m_Control.ChangeState(STATE_FINISHING_BROADCAST);
			setTimeout(AddHandlerExceptions(checkLive), INTERVAL_CHECK_LIVE);
		}
	}
	function checkLive() {
		findVideo().catch(handleFailure).then(() => {
			if (_sIdVideo) {
				m_Chat.ApplyUrl();
				sendHelloToSplit(_sCodeChannel);
			}
			show();
		}).catch(m_Debug.CaughtException);
	}
	function handleFailure(vReason) {
		if (vReason === void 0) {
			throw vReason;
		}
		m_Log.Warn(`[YouTube] ${vReason}`);
	}
	function updateMetadata() {
		const sIdVideo = _sIdVideo;
		getMetadataYouTube(sIdVideo).then(({bLive, sTitle, cViewers}) => {
			if (_nTimerMetadata !== 0 && sIdVideo === _sIdVideo) {
				m_Event.PostEvent('twitch-receivedmetadatabroadcast', {
					sTypeBroadcast: bLive ? 'livestream' : null,
					sTitleBroadcast: sTitle || Text('J0103'),
					cViewers: bLive ? cViewers : null
				});
			}
		}).catch(handleFailure);
		if (!_bSentMetadataChannel) {
			_bSentMetadataChannel = true;
			requestYouTube('next', {
				videoId: sIdVideo
			}).then(sendMetadataChannel).catch(handleFailure);
		}
	}
	function sendMetadataChannel(oAnswer) {
		const aoContents = chain(oAnswer, 'contents', 'twoColumnWatchNextResults', 'results', 'results', 'contents') || [];
		const oInfo = (aoContents.find(oContent => oContent.videoSecondaryInfoRenderer) || {}).videoSecondaryInfoRenderer;
		const oOwner = chain(oInfo, 'owner', 'videoOwnerRenderer');
		const aoThumbnails = chain(oOwner, 'thumbnail', 'thumbnails') || [];
		const sAvatar = aoThumbnails.length ? aoThumbnails[aoThumbnails.length - 1].url : '';
		m_Event.PostEvent('twitch-receivedmetadatachannel', {
			sName: textFromYouTube(chain(oOwner, 'title')) || nameFromCode(_sCodeChannel),
			sAvatar: IsNonEmptyString(sAvatar) && sAvatar.startsWith('https://') ? sAvatar : 'player.svg#svg-missingavatar',
			sDescription: textFromYouTube(chain(oInfo, 'attributedDescription')),
			sCodeLanguage: null,
			cSubscribers: null,
			nChannelCreated: null,
			aoTeam: []
		});
		m_Event.PostEvent('twitch-receivedmetadataviewer', {
			nSubscription: SUBSCRIPTION_UNAVAILABLE
		});
	}
	function BeginCollectMetadataBroadcast() {
		FinishCollectMetadataBroadcast();
		_nTimerMetadata = setInterval(AddHandlerExceptions(updateMetadata), INTERVAL_UPDATE_METADATA);
		updateMetadata();
	}
	function FinishCollectMetadataBroadcast() {
		clearInterval(_nTimerMetadata);
		_nTimerMetadata = 0;
	}
	return {
		bEmbedded: true,
		getFollowedLive: () => getFollowedLiveYouTube(),
		getCodeChannel: () => _sCodeChannel,
		GetUrlChannel,
		GetUrlPanelChat,
		openChat: GetUrlPanelChat,
		closeChat() {},
		BeginCollectMetadataBroadcast,
		FinishCollectMetadataBroadcast,
		ChangeSubscriptionViewerByChannel() {},
		GetUrlRecordsForCurrentPosition: () => '',
		CreateClip() {},
		ApplyVolume,
		// For the play/pause button and the sleep timer.
		pause() {
			command('pauseVideo');
			m_Control.ChangeState(STATE_STOPPED);
		},
		play() {
			command('playVideo');
		},
		// Live again, not where the viewer paused.
		playLive: checkLive,
		getUrlRecords: () => _sIdVideo && `${ORIGIN}/watch?v=${_sIdVideo}`,
		start() {
			window.addEventListener('message', handleMessage);
			show();
		},
		launch(sCodeChannel) {
			_sCodeChannel = sCodeChannel;
			document.body.classList.add('embedded');
			return Promise.all([ findVideo().catch(handleFailure), m_TwitchSite.readViewer() ]);
		}
	};
})();

// The live streams on the viewer's own Subscriptions page, null if they are not signed in on youtube.com.
async function getFollowedLiveYouTube() {
	const oResponse = await fetch('https://www.youtube.com/feed/subscriptions', {
		credentials: 'include',
		signal: AbortSignal.timeout(2e4)
	}).catch(vReason => {
		throw `YouTube did not answer. ${vReason}`;
	});
	const sPage = await oResponse.text();
	if (!sPage.includes('"logged_in","value":"1"')) {
		return null;
	}
	return parseLiveYouTube(sPage);
}
function parseLiveYouTube(sPage) {
	const oMatch = /ytInitialData\s*=\s*(\{.*?\});<\/script/s.exec(sPage);
	if (!oMatch) {
		throw 'YouTube sent an unknown Subscriptions page';
	}
	const mapLive = new Map();
	// YouTube changes the form of its lists now and then, so look for what every form has: something with
	// the id of a video, a live badge and a link to the channel.
	function look(vValue) {
		if (!vValue || typeof vValue != 'object') {
			return;
		}
		const sIdVideo = vValue.videoId || vValue.contentId;
		if (typeof sIdVideo == 'string' && sIdVideo.length === 11 && (vValue.title || vValue.metadata)) {
			add(sIdVideo, vValue);
			return;
		}
		Object.values(vValue).forEach(look);
	}
	function add(sIdVideo, oVideo) {
		const sVideo = JSON.stringify(oVideo);
		if (!/"(?:BADGE_STYLE_TYPE_LIVE_NOW|THUMBNAIL_OVERLAY_BADGE_STYLE_LIVE)"/.test(sVideo)) {
			return;
		}
		const oMetadata = chain(oVideo, 'metadata', 'lockupMetadataViewModel');
		const asParts = (chain(oMetadata, 'metadata', 'contentMetadataViewModel', 'metadataRows') || []).flatMap(oRow => oRow.metadataParts || []).map(oPart => textFromYouTube(oPart.text));
		const [, sPath = ''] = /"canonicalBaseUrl":"\/(@[^"/]+|channel\/UC[\w-]{22})"/.exec(sVideo) || [];
		const sCode = codeFromUrl(sPath ? `https://www.youtube.com/${sPath}` : `https://youtu.be/${sIdVideo}`);
		const [, sAvatar = ''] = /"(https:\/\/yt3\.[^"]+)"/.exec(sVideo) || [];
		const sViewers = textFromYouTube(oVideo.viewCountText) || asParts.find(sPart => /^[\d.,]+\s?[KMB]?\s/.test(sPart)) || '';
		if (sCode && !mapLive.has(sCode)) {
			mapLive.set(sCode, {
				sCode,
				sName: textFromYouTube(oVideo.ownerText || oVideo.shortBylineText) || asParts[0] || nameFromCode(sCode),
				sAvatar: sAvatar || 'player.svg#svg-missingavatar',
				sTitle: textFromYouTube(oVideo.title || oMetadata && oMetadata.title),
				sCategory: '',
				cViewers: parseViewersYouTube(sViewers)
			});
		}
	}
	look(JSON.parse(oMatch[1]));
	return [ ...mapLive.values() ];
}
// "7,887 watching", "1.2K watching", "3,4 tn tittar": good enough to sort by.
function parseViewersYouTube(sText) {
	const [, sNumber = '', sUnit = ''] = /^([\d.,\s\u00a0\u202f]*\d)[\s\u00a0\u202f]?([KMB]|tn|mn)?/i.exec(sText) || [];
	const oUnits = {
		k: 1e3,
		tn: 1e3,
		m: 1e6,
		mn: 1e6,
		b: 1e9
	};
	const nUnit = oUnits[sUnit.toLowerCase()];
	return Math.round(nUnit ? parseFloat(sNumber.replace(',', '.')) * nUnit : parseInt(sNumber.replace(/\D/g, ''), 10) || 0);
}
