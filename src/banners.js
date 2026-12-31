'use strict';

// Puts a small tab with an arrow under the Bonus Round banner above Twitch's chat, which folds the banner away
// and shows it again (setting bHideBonusBanner). banners-page.js marks the banner.
(() => {
	if (window === window.parent || !/^\/(?:popout|embed)\/[^/]+\/chat/.test(location.pathname)) {
		return;
	}
	const BANNER = '[data-omniplayer-banner]';
	const TAB = '.omniplayer-foldbanner';
	const CSS = `${BANNER}{position:relative!important;padding-bottom:16px!important}${TAB}{position:absolute;z-index:5000;bottom:0;left:50%;width:44px;height:16px;margin:0 0 0 -22px;padding:0;border:0;border-radius:0 0 8px 8px;color:#fff;background:#1f69ff;cursor:pointer}${TAB}:hover{background:#4b87ff}${TAB}::before{content:"";position:absolute;left:18px;top:6px;width:6px;height:6px;box-sizing:content-box;border:solid #fff;border-width:2px 0 0 2px;transform:rotate(45deg)}`;
	const CSS_FOLDED = `${BANNER}{height:16px!important;min-height:0!important;padding:0!important}${BANNER}>:not(${TAB}){display:none!important}${TAB}::before{top:2px;transform:rotate(225deg)}`;
	const _elStyle = document.createElement('style');
	let _bFolded = false;
	function labelTab(elTab) {
		elTab.title = chrome.i18n.getMessage(_bFolded ? 'A0827' : 'A0796');
		elTab.setAttribute('aria-label', elTab.title);
		elTab.setAttribute('aria-expanded', !_bFolded);
	}
	function setFolded(bFolded) {
		_bFolded = bFolded;
		_elStyle.textContent = bFolded ? CSS + CSS_FOLDED : CSS;
		document.querySelectorAll(TAB).forEach(labelTab);
	}
	function createTab() {
		const elTab = document.createElement('button');
		elTab.type = 'button';
		elTab.className = TAB.slice(1);
		labelTab(elTab);
		elTab.addEventListener('click', oEvent => {
			oEvent.preventDefault();
			// Not a click on the banner itself.
			oEvent.stopPropagation();
			setFolded(!_bFolded);
			chrome.storage.local.set({
				bHideBonusBanner: _bFolded
			});
		});
		return elTab;
	}
	function addTab() {
		const elBanner = document.querySelector(BANNER);
		if (elBanner && !elBanner.querySelector(TAB)) {
			elBanner.append(createTab());
		}
	}
	chrome.storage.local.get('bHideBonusBanner', ({bHideBonusBanner}) => {
		document.documentElement.append(_elStyle);
		setFolded(bHideBonusBanner === true);
		addTab();
		new MutationObserver(addTab).observe(document, {
			childList: true,
			subtree: true,
			attributeFilter: [ 'data-omniplayer-banner' ]
		});
	});
	chrome.storage.onChanged.addListener((oChanges, sArea) => {
		if (sArea === 'local' && oChanges.bHideBonusBanner) {
			setFolded(oChanges.bHideBonusBanner.newValue === true);
		}
	});
})();
