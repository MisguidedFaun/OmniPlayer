'use strict';

// Runs in the page's own JavaScript context (world MAIN) inside the tiktok.com frames of our player:
// - omniplayer=chat: the live page, of which only the chat stays visible;
// - omniplayer=tw5followed: the hidden page "Following", whose list followedgrab.js passes on to the player.
// Pages that the viewer opens in a tab are left alone.
if (window.top !== window && /[?&]omniplayer=/.test(location.search)) {
	(() => {
		const bChat = /[?&]omniplayer=chat(?:&|$)/.test(location.search);
		const bDark = /[?&]dark=1(?:&|$)/.test(location.search);
		const originalFetch = window.fetch;
		// The player plays the stream itself.
		HTMLMediaElement.prototype.play = () => new Promise(() => {});
		const isStream = sUrl => /\.(?:flv|m3u8|mpd|sdp)(?:\?|$)/.test(sUrl);
		const isFollowedList = sUrl => sUrl.includes('/webcast/feed/') && /[?&]req_from=[^&]*follow/i.test(sUrl);
		const originalOpen = XMLHttpRequest.prototype.open;
		XMLHttpRequest.prototype.open = function (sMethod, sUrl, ...rest) {
			if (isStream(String(sUrl))) {
				sUrl = 'data:,';
			} else if (!bChat && isFollowedList(String(sUrl))) {
				this.addEventListener('load', () => {
					try {
						post(typeof this.response == 'string' ? JSON.parse(this.response) : this.response);
					} catch (_) {}
				});
			}
			return originalOpen.call(this, sMethod, sUrl, ...rest);
		};
		const fetchWithoutStreams = original => function (vRequest, ...rest) {
			const sUrl = String(vRequest && vRequest.url || vRequest);
			if (isStream(sUrl)) {
				return new Promise(() => {});
			}
			const oPromise = original.call(this, vRequest, ...rest);
			if (!bChat && isFollowedList(sUrl)) {
				oPromise.then(oResponse => oResponse.clone().json()).then(post).catch(() => {});
			}
			return oPromise;
		};
		window.fetch = fetchWithoutStreams(originalFetch);
		function post(oAnswer) {
			if (!oAnswer || !Array.isArray(oAnswer.data)) {
				return;
			}
			const users = [];
			for (const oItem of oAnswer.data) {
				const oRoom = oItem && (oItem.data || oItem.room || oItem);
				const oOwner = oRoom && oRoom.owner;
				if (oOwner && typeof oOwner.display_id == 'string' && oOwner.display_id) {
					const oAvatar = oOwner.avatar_thumb || oOwner.avatar_medium || {};
					users.push({
						login: oOwner.display_id,
						displayName: oOwner.nickname,
						profileImageURL: oAvatar.url_list && oAvatar.url_list[0] || '',
						title: oRoom.title || '',
						viewers: oRoom.user_count
					});
				}
			}
			window.dispatchEvent(new CustomEvent('altplay-followed', {
				detail: JSON.stringify(users)
			}));
		}
		if (bChat) {
			const oStyle = new CSSStyleSheet();
			const CHAT = '[data-e2e="public-screen-container"]';
			// The chat covers the whole frame, nothing around it takes part in the layout or shows.
			oStyle.replaceSync(`
				html, body { overflow: hidden !important; }
				body { visibility: hidden !important; }
				video, audio { display: none !important; }
				${CHAT} { visibility: visible !important; position: fixed !important; inset: 0 !important; z-index: 2147483000 !important; width: 100vw !important; max-width: none !important; height: 100vh !important; max-height: none !important; margin: 0 !important; border-radius: 0 !important; }
				:has(> ${CHAT}), :has(${CHAT}) { transform: none !important; filter: none !important; contain: none !important; will-change: auto !important; container-type: normal !important; }
				[role="dialog"], [role="dialog"] * { visibility: visible !important; }`);
			document.adoptedStyleSheets = [ ...document.adoptedStyleSheets, oStyle ];
			if (bDark) {
				const setTheme = () => {
					if (document.documentElement && document.documentElement.getAttribute('data-theme') !== 'dark') {
						document.documentElement.setAttribute('data-theme', 'dark');
					}
				};
				setTheme();
				new MutationObserver(setTheme).observe(document, {
					subtree: true,
					childList: true,
					attributes: true,
					attributeFilter: [ 'data-theme' ]
				});
			}
		}
	})();
}
