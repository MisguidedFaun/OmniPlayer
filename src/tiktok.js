'use strict';

// TikTok Live. Its streams are endless FLV files, so mpegts.js (lib/) plays them in our video element instead
// of m_Player. It has the interface of m_TwitchSite in player.js, as far as the player uses it with bEmbedded.
const m_TikTok = (() => {
	const INTERVAL_UPDATE_METADATA = 6e4;
	const INTERVAL_CHECK_LIVE = 6e4;
	const RETRY_AFTER = 2e3;
	const WAIT_PLAYBACK = 2e4;
	// Two seconds behind the live edge is normal, jump forward if a hiccup has made it much more.
	const MAX_LATENCY = 12;
	const TARGET_LATENCY = 3;
	const MIN_LATENCY_TO_START = 1.5;
	let _sCodeChannel = '';
	let _oRoom = null;
	let _aoVariants = [];
	let _oVariant = null;
	let _oPlayer = null;
	let _nTimerMetadata = 0;
	let _nTimerRetry = 0;
	let _nTimerWatch = 0;
	let _cFailures = 0;
	let _bSentMetadataChannel = false;
	function getName() {
		return _sCodeChannel.slice(TIKTOK_PREFIX.length);
	}
	function GetUrlChannel() {
		return `https://www.tiktok.com/@${getName()}/live`;
	}
	// TikTok has no separate chat, so its own live page is framed and tiktok-page.js leaves only the chat of it.
	function GetUrlPanelChat() {
		return `${GetUrlChannel()}?omniplayer=chat${m_Settings.Get('bDarkChat') ? '&dark=1' : ''}`;
	}
	async function update() {
		const oRoom = await getRoomTikTok(getName());
		if (!oRoom) {
			m_Debug.FinishWorkAndShowMessage('J0203');
		}
		_oRoom = oRoom;
	}
	function selectVariant() {
		if (g_bAudioOnly) {
			return _aoVariants[_aoVariants.length - 1];
		}
		if (m_Slow.isOn()) {
			return m_Slow.selectVariant(_aoVariants) || _aoVariants[0];
		}
		const sSaved = m_Settings.Get('sTitleVariant');
		return _aoVariants.find(({sIdentifier}) => sIdentifier === sSaved)
			// H.265 plays only on some computers, so it has to be chosen.
			|| _aoVariants.find(({bAudioOnly, bH265}) => !bAudioOnly && !bH265) || _aoVariants[0];
	}
	function showVariants() {
		m_Event.PostEvent('list-selectedvariantbroadcast', [ _aoVariants, _oVariant ]);
	}
	function removePlayer() {
		clearTimeout(_nTimerRetry);
		clearInterval(_nTimerWatch);
		if (_oPlayer) {
			_oPlayer.destroy();
			_oPlayer = null;
		}
	}
	function insertPlayer(bReserve) {
		removePlayer();
		const elVideo = NodeById('eye');
		const oPlayer = _oPlayer = mpegts.createPlayer({
			type: 'flv',
			isLive: true,
			hasVideo: _oVariant.bAudioOnly ? false : void 0,
			url: bReserve && _oVariant.sUrlReserve || _oVariant.sUrl
		}, {
			enableWorker: false,
			enableStashBuffer: true,
			stashInitialSize: 128 * 1024,
			lazyLoad: false,
			autoCleanupSourceBuffer: true,
			autoCleanupMaxBackwardDuration: 60,
			autoCleanupMinBackwardDuration: 30
		});
		let bStopped = false;
		const retry = AddHandlerExceptions(vReason => {
			if (oPlayer === _oPlayer && !bStopped) {
				bStopped = true;
				m_Log.Warn(`[TikTok] Stream stopped: ${vReason}`);
				// First play what has been received.
				const {buffered, currentTime} = elVideo;
				const nLeft = elVideo.paused || !buffered.length ? 0 : Math.max(buffered.end(buffered.length - 1) - currentTime - .3, 0);
				_nTimerRetry = setTimeout(AddHandlerExceptions(() => {
					checkLive(++_cFailures % 2 === 1);
				}), nLeft > 0 ? Math.min(nLeft, MAX_LATENCY) * 1e3 : RETRY_AFTER);
			}
		});
		oPlayer.on(mpegts.Events.ERROR, (sType, sDetail) => retry(`${sType} ${sDetail}`));
		oPlayer.on(mpegts.Events.LOADING_COMPLETE, () => retry('end of file'));
		oPlayer.attachMediaElement(elVideo);
		oPlayer.load();
		let nPosition = -1, nMoved = performance.now();
		_nTimerWatch = setInterval(AddHandlerExceptions(() => {
			const {buffered, currentTime} = elVideo;
			const nEnd = buffered.length ? buffered.end(buffered.length - 1) : 0;
			if (elVideo.paused && buffered.length && nEnd - buffered.start(buffered.length - 1) >= MIN_LATENCY_TO_START) {
				elVideo.play().catch(vReason => {
					m_Log.Warn(`[TikTok] Playback did not start: ${vReason}`);
				});
			}
			// The browser throttles timers of hidden tabs, this check still works there.
			if (buffered.length && (nEnd - currentTime > MAX_LATENCY || currentTime < buffered.start(buffered.length - 1))) {
				m_Log.Info(`[TikTok] Skipping ${nEnd - currentTime}s to the live edge`);
				elVideo.currentTime = Math.max(nEnd - TARGET_LATENCY, buffered.start(buffered.length - 1));
			}
			if (currentTime !== nPosition) {
				nPosition = currentTime;
				nMoved = performance.now();
			} else if (performance.now() - nMoved > WAIT_PLAYBACK) {
				retry('no picture');
			}
		}), 500);
	}
	function play(bReserve) {
		m_Control.ChangeState(STATE_START_BROADCAST);
		_oVariant = selectVariant();
		showVariants();
		m_Log.Info(`[TikTok] Playing ${_oVariant.sTitle}`);
		ApplyVolume();
		insertPlayer(bReserve);
	}
	// Plays the stream, or waits for one.
	function show(bReserve) {
		_aoVariants = _oRoom && _oRoom.bLive ? getVariantsTikTok(_oRoom, sCodec => MediaSource.isTypeSupported(`video/mp4;codecs="${sCodec}"`)) : [];
		if (_aoVariants.length) {
			play(bReserve);
		} else {
			removePlayer();
			m_Control.ChangeState(STATE_FINISHING_BROADCAST);
			_nTimerRetry = setTimeout(AddHandlerExceptions(() => checkLive(false)), INTERVAL_CHECK_LIVE);
		}
	}
	function checkLive(bReserve) {
		update().then(() => {
			// The viewer may have stopped it in the meantime.
			if (m_Control.GetState() !== STATE_STOPPED) {
				show(bReserve);
			}
		}, vReason => {
			handleFailure(vReason);
			_nTimerRetry = setTimeout(AddHandlerExceptions(() => checkLive(bReserve)), RETRY_AFTER * 5);
		}).catch(m_Debug.CaughtException);
	}
	function handleFailure(vReason) {
		if (vReason === void 0) {
			throw vReason;
		}
		m_Log.Warn(`[TikTok] ${vReason}`);
	}
	function sendMetadata() {
		if (!_oRoom || _nTimerMetadata === 0) {
			return;
		}
		m_Event.PostEvent('twitch-receivedmetadatabroadcast', {
			sTypeBroadcast: 'livestream',
			sTitleBroadcast: _oRoom.sTitle || Text('J0103'),
			cViewers: _oRoom.cViewers
		});
		if (!_bSentMetadataChannel) {
			_bSentMetadataChannel = true;
			m_Event.PostEvent('twitch-receivedmetadatachannel', {
				sName: _oRoom.sName,
				sAvatar: _oRoom.sAvatar || 'player.svg#svg-missingavatar',
				sDescription: _oRoom.sDescription,
				sCodeLanguage: null,
				cSubscribers: _oRoom.cFollowers,
				nChannelCreated: null,
				aoTeam: []
			});
			m_Event.PostEvent('twitch-receivedmetadataviewer', {
				nSubscription: SUBSCRIPTION_UNAVAILABLE
			});
		}
	}
	function BeginCollectMetadataBroadcast() {
		FinishCollectMetadataBroadcast();
		_nTimerMetadata = setInterval(AddHandlerExceptions(() => {
			update().then(sendMetadata).catch(handleFailure);
		}), INTERVAL_UPDATE_METADATA);
		sendMetadata();
	}
	function FinishCollectMetadataBroadcast() {
		clearInterval(_nTimerMetadata);
		_nTimerMetadata = 0;
	}
	function ApplyVolume() {
		const elVideo = NodeById('eye');
		elVideo.volume = m_Settings.Get('nVolume2') / MAX_VOLUME;
		elVideo.muted = m_Settings.Get('bMute');
	}
	return {
		bEmbedded: true,
		getFollowedLive: () => getFollowedLiveTikTok(),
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
		// Both return what the list of qualities has to show.
		ChangeVariantBroadcast(nVariant) {
			const oVariant = _aoVariants[nVariant];
			setAudioOnly(oVariant.bAudioOnly);
			if (!oVariant.bAudioOnly) {
				m_Settings.Change(m_Slow.isOn() ? 'sTitleVariantSlow' : 'sTitleVariant', oVariant.sIdentifier);
			}
			if (_oPlayer) {
				play(false);
			}
		},
		ToggleAudioOnly() {
			setAudioOnly(!g_bAudioOnly);
			return this.reselect();
		},
		reselect() {
			if (_oPlayer) {
				play(false);
			}
			return _aoVariants.indexOf(selectVariant());
		},
		// For the play/pause button and the sleep timer.
		pause() {
			removePlayer();
			NodeById('eye').pause();
			m_Control.ChangeState(STATE_STOPPED);
		},
		play() {
			m_Control.ChangeState(STATE_START_BROADCAST);
			checkLive(false);
		},
		start() {
			const elVideo = NodeById('eye');
			m_PictureInPicture.launch(elVideo);
			elVideo.addEventListener('playing', AddHandlerExceptions(() => {
				if (_oPlayer) {
					_cFailures = 0;
					m_Control.ChangeState(STATE_PLAYBACK);
				}
			}));
			show(false);
		},
		launch(sCodeChannel) {
			_sCodeChannel = sCodeChannel;
			document.body.classList.add('tiktok');
			return Promise.all([ update().catch(handleFailure), m_TwitchSite.readViewer() ]);
		}
	};
})();

// Qualities of the stream, best first, sound only last.
function getVariantsTikTok({aoStreams}, isTypeSupported) {
	const aoVariants = [];
	for (const {sQuality, bH265, cWidth, cHeight, nBitrate, sUrl, sUrlReserve} of aoStreams) {
		const bAudioOnly = sQuality === 'ao';
		if (!bAudioOnly && bH265 && !isTypeSupported('hvc1.1.6.L123.b0')) {
			continue;
		}
		const sIdentifier = bAudioOnly ? 'audio_only' : `tiktok-${sQuality}${bH265 ? '-h265' : ''}`;
		if (aoVariants.some(oVariant => oVariant.sIdentifier === sIdentifier)) {
			continue;
		}
		const nLines = Math.min(cWidth, cHeight);
		aoVariants.push({
			sIdentifier,
			sTitle: bAudioOnly ? 'audio_only' : `${nLines ? `${nLines}p` : sQuality}${sQuality.endsWith('_60') ? '60' : ''}${bH265 ? ' H.265' : ''}${sQuality === 'origin' ? ' (source)' : ''}`,
			bAudioOnly,
			bH265,
			nLines,
			bSource: sQuality === 'origin',
			nBitrate,
			sUrl,
			sUrlReserve
		});
	}
	return aoVariants.sort((o1, o2) => o1.bAudioOnly - o2.bAudioOnly || o2.bSource - o1.bSource || o2.nLines - o1.nLines || o2.nBitrate - o1.nBitrate);
}

// The live channels that the viewer follows, null if they are not signed in on tiktok.com. Only TikTok's own
// page can ask for them, so a hidden one is opened and tiktok-page.js passes on what it receives.
async function getFollowedLiveTikTok() {
	const oCookie = await new Promise(fnResolve => {
		chrome.cookies.get({
			url: 'https://www.tiktok.com/',
			name: 'sessionid'
		}, oFound => fnResolve(chrome.runtime.lastError ? null : oFound));
	});
	if (!oCookie || !oCookie.value) {
		return null;
	}
	const WAIT_LIST = 25e3;
	return new Promise((fnResolve, fnReject) => {
		const elIframe = document.createElement('iframe');
		const finish = () => {
			clearTimeout(nTimer);
			window.removeEventListener('message', handleMessage);
			elIframe.remove();
		};
		const handleMessage = AddHandlerExceptions(oEvent => {
			if (oEvent.origin === 'https://www.tiktok.com' && oEvent.source === elIframe.contentWindow && oEvent.data && oEvent.data.tw5followed === true && Array.isArray(oEvent.data.users)) {
				finish();
				fnResolve(oEvent.data.users.map(oUser => ({
					sCode: codeFromUrl(`https://www.tiktok.com/@${oUser.login}`),
					sName: String(oUser.displayName || oUser.login),
					sAvatar: IsNonEmptyString(oUser.profileImageURL) && oUser.profileImageURL.startsWith('https://') ? oUser.profileImageURL : 'player.svg#svg-missingavatar',
					sTitle: String(oUser.title || ''),
					sCategory: '',
					cViewers: Number.isFinite(oUser.viewers) ? oUser.viewers : 0
				})).filter(({sCode}) => sCode));
			}
		});
		const nTimer = setTimeout(AddHandlerExceptions(() => {
			finish();
			fnReject('TikTok did not deliver the followed list in time');
		}), WAIT_LIST);
		window.addEventListener('message', handleMessage);
		elIframe.src = 'https://www.tiktok.com/live/following?omniplayer=tw5followed';
		elIframe.className = 'followed-grabber';
		elIframe.setAttribute('aria-hidden', 'true');
		elIframe.tabIndex = -1;
		document.body.appendChild(elIframe);
	});
}
