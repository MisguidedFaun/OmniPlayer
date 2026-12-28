'use strict';

// Runs in the page's own JavaScript context (world MAIN) in Twitch's chat, for banners.js. Marks the box
// above the chat that goes through offers for gift subs (such as Bonus Round), top gifters and the
// streamer's goals. Its class names say nothing, so it is found by the properties of its React component.
(() => {
	if (window === window.parent || !/^\/(?:popout|embed)\/[^/]+\/chat/.test(location.pathname)) {
		return;
	}
	const ATTRIBUTE = 'data-omniplayer-banner';
	// The messages and the text box: the banner is not in them, and they have many components.
	const NOT_BANNER = '.chat-list--default, .chat-input';
	const UPDATE_AFTER = 100;
	const MAX_FIBERS = 3000;
	let _nTimer = 0;
	const getFiber = el => el[Object.keys(el).find(sKey => sKey.startsWith('__reactFiber$'))];
	const isElement = oFiber => oFiber.stateNode instanceof Element;
	function isBanner({memoizedProps: oProps}) {
		return oProps !== null && typeof oProps == 'object' && typeof oProps.activePage == 'string' && typeof oProps.toggleForward == 'function';
	}
	function markBanner() {
		const elRoom = document.querySelector('.chat-room__content');
		const oRoom = elRoom && !elRoom.querySelector(`[${ATTRIBUTE}]`) && getFiber(elRoom);
		if (!oRoom) {
			return;
		}
		const aoFibers = [ oRoom.child ];
		for (let i = 0; aoFibers.length && i < MAX_FIBERS; i++) {
			const oFiber = aoFibers.pop();
			if (!oFiber) {
				continue;
			}
			if (isBanner(oFiber)) {
				let oParent = oFiber.return;
				while (oParent && !isElement(oParent)) {
					oParent = oParent.return;
				}
				// Never the whole chat.
				if (oParent && oParent.stateNode !== elRoom && !oParent.stateNode.querySelector(NOT_BANNER)) {
					oParent.stateNode.setAttribute(ATTRIBUTE, '');
				}
				return;
			}
			aoFibers.push(oFiber.sibling, isElement(oFiber) && oFiber.stateNode.matches(NOT_BANNER) ? null : oFiber.child);
		}
	}
	new MutationObserver(() => {
		if (_nTimer === 0) {
			_nTimer = setTimeout(() => {
				_nTimer = 0;
				markBanner();
			}, UPDATE_AFTER);
		}
	}).observe(document, {
		childList: true,
		subtree: true
	});
})();
