'use strict';

// Relays the followed list found by page-followed.js to the player page that opened this frame.
if (window.top !== window && location.search.includes('tw5followed')) {
	const targetOrigin = chrome.runtime.getURL('').replace(/\/$/, '');
	window.addEventListener('altplay-followed', oEvent => {
		try {
			window.parent.postMessage({
				tw5followed: true,
				users: JSON.parse(oEvent.detail)
			}, targetOrigin);
		} catch (_) {}
	});
}
