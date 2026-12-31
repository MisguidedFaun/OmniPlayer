'use strict';

// A notice inside the player when a channel with a bell goes live, because the system can hide its own
// notifications in full screen. background-common.js finds out and tells it. It never changes the stream by itself.
(() => {
	const SHOW_FOR = 20e3;
	const _elNotice = NodeById('livenotice');
	// {sLogin, sName, sText, sAvatar}
	const _aoWaiting = [];
	let _oShown = null;
	let _oTime = null;
	let _asSplitChannels = [];

	function showNext() {
		_oShown = _aoWaiting.shift() || null;
		_elNotice.hidden = _oShown === null;
		if (_oShown === null) {
			return;
		}
		m_Log.Info(`[LiveNotice] ${_oShown.sLogin}`);
		NodeById('livenotice-title').textContent = Text('J0776').replace('%', () => _oShown.sName);
		NodeById('livenotice-text').textContent = _oShown.sText;
		const elAvatar = NodeById('livenotice-avatar');
		if (/^https:\/\//.test(_oShown.sAvatar)) {
			elAvatar.src = _oShown.sAvatar;
		} else {
			elAvatar.removeAttribute('src');
		}
		_oTime = NodeById('livenotice-time').animate([ {
			transform: 'scaleX(1)'
		}, {
			transform: 'scaleX(0)'
		} ], {
			duration: SHOW_FOR,
			fill: 'forwards'
		});
		_oTime.onfinish = AddHandlerExceptions(showNext);
	}
	function close() {
		_oTime.cancel();
		showNext();
	}
	NodeById('livenotice-go').addEventListener('click', AddHandlerExceptions(() => {
		location.href = GetUrlOurPlayer(_oShown.sLogin) + (g_sSplitPane ? `&split=${g_sSplitPane}` : '');
	}));
	NodeById('livenotice-close').addEventListener('click', AddHandlerExceptions(close));
	// The time stands still while the pointer is on the notice.
	_elNotice.addEventListener('mouseenter', () => _oTime.pause());
	_elNotice.addEventListener('mouseleave', () => {
		if (_oShown) {
			_oTime.play();
		}
	});
	if (g_sSplitPane) {
		window.addEventListener('message', AddHandlerExceptions(oEvent => {
			if (oEvent.origin === location.origin && oEvent.source === window.parent && oEvent.data && oEvent.data.tw5split === 'state') {
				_asSplitChannels = oEvent.data.channels;
			}
		}));
	}
	chrome.runtime.onMessage.addListener(AddHandlerExceptions(oMessage => {
		if (!oMessage || oMessage.sRequest !== 'LiveNotice' || document.hidden || g_sSplitPane && g_sSplitPane !== '1') {
			return;
		}
		if (oMessage.sLogin === (m_Twitch.getCodeChannel() || g_sCodeInUrl) || _asSplitChannels.includes(oMessage.sLogin)) {
			return;
		}
		_aoWaiting.push(oMessage);
		if (!_oShown) {
			showNext();
		}
	}));
})();
