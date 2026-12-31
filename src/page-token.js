'use strict';

// Runs in the page's own JavaScript context (world MAIN) on twitch.tv. When Twitch's site gets an
// integrity token for the logged-in viewer, keep it in a cookie so the player can use it for the
// follow / unfollow buttons. It never leaves twitch.tv.
// Only after the viewer has agreed: agree-token.js marks the page.
(() => {
	if (window.__altplayToken) {
		return;
	}
	window.__altplayToken = true;
	const originalFetch = window.fetch;
	window.fetch = function(address, params) {
		const promise = originalFetch.apply(this, arguments);
		if (address === 'https://gql.twitch.tv/integrity' && params && params.method && params.method.toUpperCase() === 'POST' && params.headers && params.headers.Authorization) {
			promise.then(answer => {
				if (answer.status !== 200 || !document.documentElement.hasAttribute('data-omniplayer-agreed')) {
					return;
				}
				return answer.clone().json().then(({token: sToken, expiration: nExpiresAfter}) => {
					if (typeof sToken == 'string' && sToken && Number.isSafeInteger(nExpiresAfter)) {
						const nowTime = Date.now();
						nExpiresAfter = Math.min(Math.max(nExpiresAfter - 3 * 60 * 1e3, nowTime + 60 * 60 * 1e3), nowTime + 24 * 60 * 60 * 1e3);
						document.cookie = `tw5~gqltoken=${encodeURIComponent(JSON.stringify({
							sToken,
							nExpiresAfter
						}))}; path=/tw5~storage/; samesite=none; secure; max-age=86400`;
					}
				});
			}).catch(() => {});
		}
		return promise;
	};
})();
