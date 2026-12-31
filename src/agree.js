'use strict';

// The page that asks the viewer to agree, see agreed.js.
(() => {
	const sWanted = new URLSearchParams(location.search).get('to') || '';
	const sTo = /^(?:player|split)\.html(?:[?#]|$)/.test(sWanted) ? sWanted : 'player.html';
	function open() {
		localStorage.setItem('nAgreed', AGREE_VERSION);
		location.replace(sTo);
	}
	function getAddressOnSite() {
		const sCode = new URL(sTo, location.href).searchParams.get('channel') || '';
		if (!CODE_CHANNEL.test(sCode)) {
			return '';
		}
		const sName = nameFromCode(sCode);
		if (sCode.startsWith(KICK_PREFIX)) {
			return `https://kick.com/${sName}`;
		}
		if (sCode.startsWith(TIKTOK_PREFIX)) {
			return `https://www.tiktok.com/@${sName}/live`;
		}
		if (sCode.startsWith(YOUTUBE_PREFIX)) {
			const sId = sCode.slice(YOUTUBE_PREFIX.length);
			return `https://www.youtube.com/${sId[0] === '@' ? sId : sId.length === 24 ? `channel/${sId}` : `watch?v=${sId}`}`;
		}
		return `https://www.twitch.tv/${sName}`;
	}
	getAgreed().then(({bAgreed}) => {
		if (bAgreed) {
			open();
			return;
		}
		for (const el of document.querySelectorAll('[data-i18n]')) {
			el.textContent = chrome.i18n.getMessage(el.dataset.i18n);
		}
		document.documentElement.lang = chrome.i18n.getUILanguage();
		document.getElementById('agree').addEventListener('click', () => {
			chrome.storage.local.set({
				nAgreed: AGREE_VERSION,
				bAgreeDeclined: false
			}, open);
		});
		document.getElementById('not-now').addEventListener('click', () => {
			chrome.storage.local.set({
				bAgreeDeclined: true
			}, () => {
				// The channel's own page, so that the viewer can watch there.
				location.replace(getAddressOnSite() || 'https://www.twitch.tv/');
			});
		});
		document.body.hidden = false;
	});
	// Agreed in another tab.
	chrome.storage.onChanged.addListener((oChanges, sArea) => {
		if (sArea === 'local' && oChanges.nAgreed && oChanges.nAgreed.newValue >= AGREE_VERSION) {
			open();
		}
	});
})();
