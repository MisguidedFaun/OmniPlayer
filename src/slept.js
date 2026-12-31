'use strict';

// The message in the middle after the sleep timer has stopped the stream: watch live, go on in the channel's
// recording from the place where it stopped, or play on and start the timer again.
(() => {
	const CHECK_LIVE_AGAIN = 6e4;
	const INTERVAL_UPDATE = 3e4;
	const _elMessage = NodeById('slept');
	const _sCode = g_sCodeInUrl;
	const _bYouTube = _sCode.startsWith(YOUTUBE_PREFIX);
	const _bKick = _sCode.startsWith(KICK_PREFIX);
	const _bTikTok = _sCode.startsWith(TIKTOK_PREFIX);
	let _nStoppedAt = 0;
	let _nBroadcastStarted = NaN;
	let _sUrlRecords = '';
	let _bLive = true;
	let _bSearching = false;
	let _nCheckedLive = 0;
	let _nTimer = 0;
	function put(sCode, vText) {
		return Text(sCode).replace('%', () => vText);
	}
	function formatAgo(nTime) {
		const nMinutes = Math.floor((Date.now() - nTime) / 6e4);
		const oFormat = new Intl.RelativeTimeFormat('en');
		return nMinutes < 1 ? '' : nMinutes < 60 ? oFormat.format(-nMinutes, 'minute') : oFormat.format(-Math.floor(nMinutes / 60), 'hour');
	}
	function getNote(sTime) {
		if (_bSearching) {
			return '';
		}
		if (_bTikTok) {
			return put('J0845', sTime);
		}
		if (_sUrlRecords === '') {
			return put('J0841', sTime);
		}
		if (_bYouTube) {
			return Text(_bLive ? 'J0842' : 'J0843');
		}
		return put('J0840', _bKick ? 'Kick' : 'Twitch');
	}
	function update() {
		const sTime = new Date(_nStoppedAt).toLocaleTimeString('en-GB', {
			hour: '2-digit',
			minute: '2-digit'
		});
		const sWhen = [ put('J0838', sTime), formatAgo(_nStoppedAt) ].filter(sPart => sPart).join(', ');
		NodeById('slept-when').textContent = _bLive ? sWhen : `${sWhen}. ${Text('J0839')}`;
		NodeById('slept-live').hidden = NodeById('slept-again').hidden = !_bLive;
		const elContinue = NodeById('slept-continue');
		elContinue.hidden = _sUrlRecords === '';
		elContinue.textContent = _bYouTube && !_bLive ? Text('J0844') : put('J0837', sTime);
		NodeById('slept-note').textContent = getNote(sTime);
	}
	// Only while the viewer is there, not all night.
	function checkLive() {
		if (_elMessage.hidden || document.hidden || Date.now() - _nCheckedLive < CHECK_LIVE_AGAIN) {
			return;
		}
		_nCheckedLive = Date.now();
		update();
		chrome.runtime.sendMessage({
			sRequest: 'IsLive',
			sLogin: _sCode
		}, AddHandlerExceptions(oAnswer => {
			if (!chrome.runtime.lastError && oAnswer) {
				_bLive = oAnswer.bLive;
				update();
			}
		}));
	}
	// Twitch's address has the place only if the stream tells it. Otherwise it is counted from the start.
	function addPlace(sUrl) {
		const nSeconds = Math.floor((_nStoppedAt - _nBroadcastStarted) / 1e3);
		return sUrl === '' || sUrl.includes('?t=') || !(nSeconds >= 0) ? sUrl : `${sUrl}?t=${nSeconds}s`;
	}
	function findRecordsKick() {
		const nStoppedAt = _nStoppedAt;
		m_Kick.getUrlRecordsAt(nStoppedAt).catch(vReason => {
			m_Log.Warn(`[Sleep] ${vReason}`);
			return '';
		}).then(sUrl => {
			if (nStoppedAt === _nStoppedAt) {
				_bSearching = false;
				_sUrlRecords = sUrl;
				update();
			}
		}).catch(m_Debug.CaughtException);
	}
	function show(sUrlRecords) {
		_nStoppedAt = _nCheckedLive = Date.now();
		_bLive = true;
		_sUrlRecords = _bYouTube ? m_Twitch.getUrlRecords() : addPlace(sUrlRecords);
		_bSearching = _bKick;
		if (_bKick) {
			findRecordsKick();
		}
		clearInterval(_nTimer);
		_nTimer = setInterval(AddHandlerExceptions(update), INTERVAL_UPDATE);
		_elMessage.hidden = false;
		update();
	}
	function hide() {
		clearInterval(_nTimer);
		_elMessage.hidden = true;
	}
	function playLive() {
		hide();
		if (m_Twitch.bEmbedded) {
			m_Twitch.playLive();
		} else {
			m_Control.ToggleViewBroadcast();
		}
	}
	m_Event.AddHandler('sleep-stopped', show);
	m_Event.AddHandler('twitch-receivedmetadatabroadcast', ({nDurationBroadcast}) => {
		if (Number.isFinite(nDurationBroadcast)) {
			_nBroadcastStarted = Date.now() - nDurationBroadcast;
		}
	});
	// The timer was started again, here or in another stream of split view.
	m_Event.AddHandler('sleep-changed', () => {
		if (!_elMessage.hidden && m_Sleep.isOn()) {
			playLive();
		}
	});
	// Played again with the player's own buttons.
	m_Event.AddHandler('control-changedstate', nState => {
		if (nState !== STATE_STOPPED && nState !== STATE_REPLAY) {
			hide();
		}
	});
	NodeById('eye').addEventListener('play', hide);
	NodeById('slept-live').addEventListener('click', AddHandlerExceptions(playLive));
	NodeById('slept-continue').addEventListener('click', AddHandlerExceptions(() => {
		if (_bYouTube && _bLive) {
			hide();
			m_Twitch.play();
		} else {
			OpenUrlInNewTab(_sUrlRecords);
		}
	}));
	for (const elButton of document.querySelectorAll('[data-slept]')) {
		const nMinutes = Number(elButton.dataset.slept);
		elButton.textContent = put('J0769', nMinutes);
		elButton.addEventListener('click', AddHandlerExceptions(() => m_Sleep.set(nMinutes)));
	}
	NodeById('slept-form').addEventListener('submit', AddHandlerExceptions(oEvent => {
		oEvent.preventDefault();
		m_Sleep.set(NodeById('slept-minutes').valueAsNumber);
	}));
	// Keep the player's keyboard and mouse shortcuts out of the message.
	for (const sEvent of [ 'keydown', 'keyup', 'click', 'dblclick', 'mousedown', 'wheel' ]) {
		_elMessage.addEventListener(sEvent, oEvent => oEvent.stopPropagation());
	}
	document.addEventListener('visibilitychange', AddHandlerExceptions(checkLive));
	document.addEventListener('mousemove', AddHandlerExceptions(checkLive));
})();
