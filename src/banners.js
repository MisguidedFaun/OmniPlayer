'use strict';

// Puts an X on the Bonus Round banner above Twitch's chat, which hides it from now on (setting
// bHideBonusBanner). banners-page.js marks the banner.
(() => {
	if (window === window.parent || !/^\/(?:popout|embed)\/[^/]+\/chat/.test(location.pathname)) {
		return;
	}
	const BANNER = '[data-omniplayer-banner]';
	const CSS = `${BANNER}{position:relative}.omniplayer-hidebanner{position:absolute;z-index:5000;top:2px;right:2px;width:18px;height:18px;padding:0;border:0;border-radius:50%;font:bold 11px/18px sans-serif;text-align:center;color:#fff;background:#0009;cursor:pointer}.omniplayer-hidebanner:hover{background:#000}`;
	const _elStyle = document.createElement('style');
	function setHidden(bHidden) {
		_elStyle.textContent = bHidden ? `${BANNER}{display:none!important}` : CSS;
	}
	function createButton() {
		const elButton = document.createElement('button');
		elButton.type = 'button';
		elButton.className = 'omniplayer-hidebanner';
		elButton.textContent = '\u2715';
		elButton.title = chrome.i18n.getMessage('A0796');
		elButton.setAttribute('aria-label', elButton.title);
		elButton.addEventListener('click', oEvent => {
			oEvent.preventDefault();
			// Not a click on the banner itself.
			oEvent.stopPropagation();
			setHidden(true);
			chrome.storage.local.set({
				bHideBonusBanner: true
			});
		});
		return elButton;
	}
	function addButton() {
		const elBanner = document.querySelector(BANNER);
		if (elBanner && !elBanner.querySelector('.omniplayer-hidebanner')) {
			elBanner.append(createButton());
		}
	}
	chrome.storage.local.get('bHideBonusBanner', ({bHideBonusBanner}) => {
		document.documentElement.append(_elStyle);
		setHidden(bHideBonusBanner === true);
		addButton();
		new MutationObserver(addButton).observe(document, {
			childList: true,
			subtree: true,
			attributeFilter: [ 'data-omniplayer-banner' ]
		});
	});
	chrome.storage.onChanged.addListener((oChanges, sArea) => {
		if (sArea === 'local' && oChanges.bHideBonusBanner) {
			setHidden(oChanges.bHideBonusBanner.newValue === true);
		}
	});
})();
