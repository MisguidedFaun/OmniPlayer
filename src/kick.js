'use strict';

// Kick.com channels in the same player. Kick serves its streams the way Twitch does, so only this file
// differs: it has the interface of m_TwitchSite in player.js, which uses it when the channel's code starts
// with "kick:". That prefix is part of the code everywhere: addresses, split view, live alerts.
const m_Kick = (() => {
	const LOAD_NOT_LONGER = 2e4;
	const INTERVAL_UPDATE_METADATA = 6e4;
	const TOKEN_EXPIRES_VIA = 10 * 60e3;
	const MAX_PAGES_FOLLOWED = 10;
	let _sCodeChannel = '';
	let _sIdBroadcast = '';
	let _sUrlPlayback = '';
	let _nUrlPlaybackExpires = 0;
	let _bSentMetadataChannel = false;
	let _bSentIdChannel = false;
	let _nTimerMetadata = 0;
	function getSlug(sCodeChannel = _sCodeChannel) {
		return encodeURIComponent(sCodeChannel.slice(KICK_PREFIX.length));
	}
	// Rejects with a string, as the rest of the player expects.
	function load(sPath, oHeaders = {}) {
		return fetch(`https://kick.com/api/${sPath}`, {
			headers: Object.assign({
				Accept: 'application/json'
			}, oHeaders),
			cache: 'no-store',
			signal: AbortSignal.timeout(LOAD_NOT_LONGER)
		}).then(oResponse => {
			if (oResponse.ok) {
				return oResponse.json();
			}
			throw oResponse.status;
		}).catch(vReason => {
			throw typeof vReason == 'number' ? `${CODE_RESPONSE}${vReason}` : `Kick did not answer. ${vReason}`;
		});
	}
	function loadChannel() {
		return load(`v2/channels/${getSlug()}`).then(oChannel => {
			if (!_bSentIdChannel && chain(oChannel, 'id')) {
				_bSentIdChannel = true;
				m_Event.PostEvent('twitch-receivedidchannel', String(oChannel.id));
			}
			if (IsNonEmptyString(chain(oChannel, 'playback_url'))) {
				_sUrlPlayback = oChannel.playback_url;
				_nUrlPlaybackExpires = performance.now() + TOKEN_EXPIRES_VIA;
			}
			return oChannel;
		}, vReason => {
			if (vReason === `${CODE_RESPONSE}404`) {
				m_Debug.FinishWorkAndShowMessage('J0203');
			}
			throw vReason;
		});
	}
	function GetUrlChannel() {
		return `https://kick.com/${getSlug()}`;
	}
	function GetUrlPanelChat(sCodeChannel = _sCodeChannel) {
		return `https://kick.com/popout/${getSlug(sCodeChannel)}/chat`;
	}
	function GetAbsoluteUrlListVariants() {
		if (_nUrlPlaybackExpires > performance.now()) {
			return Promise.resolve(_sUrlPlayback);
		}
		return loadChannel().then(oChannel => {
			sendMetadataChannel(oChannel);
			if (_nUrlPlaybackExpires <= performance.now()) {
				throw 'Kick gave no address of the broadcast';
			}
			return _sUrlPlayback;
		});
	}
	// Kick's times are UTC: 2026-12-26 18:20:38
	function parseTime(sTime) {
		return Date.parse(`${String(sTime).slice(0, 19).replace(' ', 'T')}Z`);
	}
	function sendMetadataChannel(oChannel) {
		if (_bSentMetadataChannel) {
			return;
		}
		_bSentMetadataChannel = true;
		const sAvatar = chain(oChannel, 'user', 'profile_pic');
		m_Event.PostEvent('twitch-receivedmetadatachannel', {
			sName: chain(oChannel, 'user', 'username') || getSlug(),
			sAvatar: IsNonEmptyString(sAvatar) && sAvatar.startsWith('https://') ? sAvatar : 'player.svg#svg-missingavatar',
			sDescription: chain(oChannel, 'user', 'bio'),
			sCodeLanguage: chain(oChannel, 'livestream', 'lang_iso') || null,
			cSubscribers: chain(oChannel, 'followers_count'),
			nChannelCreated: null,
			aoTeam: []
		});
		m_Event.PostEvent('twitch-receivedmetadataviewer', {
			nSubscription: SUBSCRIPTION_UNAVAILABLE
		});
	}
	function sendMetadataBroadcast(oChannel) {
		const oLive = chain(oChannel, 'livestream');
		const oMetadata = {
			cViewers: chain(oLive, 'viewer_count')
		};
		if (oLive) {
			if (_sIdBroadcast === '') {
				_sIdBroadcast = String(oLive.id);
				oMetadata.sTypeBroadcast = 'livestream';
			}
			oMetadata.sTitleBroadcast = String(oLive.session_title || '').trim() || Text('J0103');
			const [oCategory = null] = oLive.categories || [];
			oMetadata.sTitleGame = chain(oCategory, 'name');
			if (IsNonEmptyString(chain(oCategory, 'slug'))) {
				oMetadata.sUrlGame = `https://kick.com/category/${encodeURIComponent(oCategory.slug)}`;
			}
			oMetadata.nDurationBroadcast = Date.now() - parseTime(oLive.start_time || oLive.created_at);
		}
		m_Event.PostEvent('twitch-receivedmetadatabroadcast', oMetadata);
	}
	function updateMetadata() {
		const nTimer = _nTimerMetadata;
		loadChannel().then(oChannel => {
			sendMetadataChannel(oChannel);
			if (nTimer === _nTimerMetadata) {
				sendMetadataBroadcast(oChannel);
			}
		}).catch(vReason => {
			if (typeof vReason != 'string') {
				m_Debug.CaughtException(vReason);
			}
			m_Log.Warn(`[Kick] Failed to load metadata. ${vReason}`);
		});
	}
	function BeginCollectMetadataBroadcast() {
		Check(_nTimerMetadata === 0);
		_sIdBroadcast = '';
		_nTimerMetadata = setInterval(AddHandlerExceptions(updateMetadata), INTERVAL_UPDATE_METADATA);
		updateMetadata();
	}
	function FinishCollectMetadataBroadcast(bBroadcastFinished) {
		if (bBroadcastFinished) {
			_sIdBroadcast = '';
		}
		clearInterval(_nTimerMetadata);
		_nTimerMetadata = 0;
	}
	// The live channels the viewer follows, null if they are not signed in on kick.com. The sign-in is read
	// from Kick's own cookie and goes only to kick.com.
	async function getFollowedLive() {
		const oCookie = (await getAllCookies('https://kick.com/')).find(({name}) => name === 'session_token');
		if (!oCookie || !oCookie.value) {
			return null;
		}
		const aoLive = [];
		let nCursor = 0;
		for (let nPage = 0; nPage < MAX_PAGES_FOLLOWED; nPage++) {
			let oPage;
			try {
				oPage = await load(`v2/channels/followed?cursor=${nCursor}`, {
					Authorization: `Bearer ${decodeURIComponent(oCookie.value)}`
				});
			} catch (vReason) {
				if (vReason === `${CODE_RESPONSE}401`) {
					return null;
				}
				throw vReason;
			}
			const aoChannels = chain(oPage, 'channels');
			if (!Array.isArray(aoChannels)) {
				throw 'Kick sent an unknown list of followed channels';
			}
			for (const oChannel of aoChannels) {
				if (oChannel && oChannel.is_live && IsNonEmptyString(oChannel.channel_slug)) {
					aoLive.push({
						sCode: KICK_PREFIX + oChannel.channel_slug.toLowerCase(),
						sName: String(oChannel.user_username || oChannel.channel_slug),
						sAvatar: IsNonEmptyString(oChannel.profile_picture) && oChannel.profile_picture.startsWith('https://') ? oChannel.profile_picture : 'player.svg#svg-missingavatar',
						sTitle: String(oChannel.session_title || ''),
						sCategory: String(oChannel.category_name || ''),
						cViewers: Number.isFinite(oChannel.viewer_count) ? oChannel.viewer_count : 0
					});
				}
			}
			if (!oPage.nextCursor || oPage.nextCursor === nCursor) {
				break;
			}
			nCursor = oPage.nextCursor;
		}
		return aoLive;
	}
	// The address of the recording of the stream that was live at this time, from that place, '' if there is none.
	// A stream that is still live is among them.
	async function getUrlRecordsAt(nTime) {
		const aoVideos = await load(`v2/channels/${getSlug()}/videos`);
		const oVideo = (Array.isArray(aoVideos) ? aoVideos : []).find(oVideo => {
			const nStart = parseTime(oVideo.start_time);
			return nStart <= nTime && (oVideo.is_live || nTime <= nStart + oVideo.duration + 6e4);
		});
		const sId = chain(oVideo, 'video', 'uuid');
		return IsNonEmptyString(sId) ? `${GetUrlChannel()}/videos/${encodeURIComponent(sId)}?t=${Math.floor((nTime - parseTime(oVideo.start_time)) / 1e3)}` : '';
	}
	return {
		getFollowedLive,
		getUrlRecordsAt,
		getCodeChannel: () => _sCodeChannel,
		GetUrlPanelChat,
		GetAbsoluteUrlListVariants,
		GetUrlChannel,
		checkAvailabilityUrl: sUrl => m_TwitchSite.checkAvailabilityUrl(sUrl),
		BeginCollectMetadataBroadcast,
		FinishCollectMetadataBroadcast,
		// Kick puts no ads in its streams, and has no clips that the player could open. For recordings see getUrlRecordsAt.
		isAdSegment: () => false,
		ChangeSubscriptionViewerByChannel() {},
		GetUrlRecordsForCurrentPosition: () => '',
		CreateClip() {},
		sortListVariants: oListVariants => m_TwitchSite.sortListVariants(oListVariants),
		openChat: () => GetUrlPanelChat(),
		closeChat() {},
		launch(sCodeChannel) {
			_sCodeChannel = sCodeChannel;
			document.body.classList.add('kick');
			// For the Following list, which has both sites.
			return m_TwitchSite.readViewer();
		}
	};
})();
