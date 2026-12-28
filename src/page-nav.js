'use strict';

// Runs in the page's own JavaScript context (content script world MAIN) on twitch.tv.
// Reports in-page navigation to content.js and keeps Twitch's chat column usable in our frame.
(() => {
if (window.__altplayNav) {
	return;
}
window.__altplayNav = true;

function interceptFunctions() {
	let _bNotIntercept = true;
	window.addEventListener('tw5-intercept', () => {
		_bNotIntercept = false;
	});
	window.addEventListener('tw5-notintercept', () => {
		_bNotIntercept = true;
	});
	const oTitleDescriptor = Object.getOwnPropertyDescriptor(Document.prototype, 'title');
	Object.defineProperty(document, 'title', {
		configurable: oTitleDescriptor.configurable,
		enumerable: oTitleDescriptor.enumerable,
		get() {
			return oTitleDescriptor.get.call(this);
		},
		set(title) {
			if (_bNotIntercept) {
				oTitleDescriptor.set.call(this, title);
			} else if (this.documentElement.hasAttribute('data-tw5-redirection')) {} else {
				oTitleDescriptor.set.call(this, title);
				window.dispatchEvent(new CustomEvent('tw5-changedheader'));
			}
		}
	});
	const fPushState = history.pushState;
	history.pushState = function(state, title) {
		if (_bNotIntercept) {
			fPushState.apply(this, arguments);
		} else if (document.documentElement.hasAttribute('data-tw5-redirection')) {} else {
			const sWas = location.pathname;
			fPushState.apply(this, arguments);
			if (sWas !== location.pathname) {
				oTitleDescriptor.set.call(document, 'Twitch');
				window.dispatchEvent(new CustomEvent('tw5-pushstate'));
			}
		}
	};
}

function allowWorkChat() {
	const fGetItem = Storage.prototype.getItem;
	Storage.prototype.getItem = function(sName) {
		let sValue = fGetItem.apply(this, arguments);
		if (sName === 'TwitchCache:Layout' && sValue) {
			sValue = sValue.replace('"isRightColumnClosedByUserAction":true', '"isRightColumnClosedByUserAction":false');
		}
		return sValue;
	};
}

if (/^\/(?:embed|popout)\/[^/]+\/chat/.test(location.pathname)) {
	allowWorkChat();
} else {
	interceptFunctions();
}
})();
