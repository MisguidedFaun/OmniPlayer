'use strict';

importScripts('agreed.js', 'sites.js', 'icon.js', 'background-common.js');

// Chrome (Manifest V3) has no blocking webRequest, so the header changes that
// background-firefox.js does in code are declarative rules here. They apply only to requests
// that come from this extension's own pages.
const TWITCH_DOMAINS = [ 'twitch.tv', 'twitchcdn.net', 'ttvnw.net', 'jtvnw.net', 'live-video.net', 'akamaized.net', 'cloudfront.net' ];

const RULES = [ {
	id: 1,
	action: {
		type: 'modifyHeaders',
		requestHeaders: [ {
			header: 'origin',
			operation: 'set',
			value: 'https://www.twitch.tv'
		}, {
			header: 'referer',
			operation: 'set',
			value: 'https://www.twitch.tv/'
		} ]
	},
	condition: {
		initiatorDomains: [ chrome.runtime.id ],
		requestDomains: TWITCH_DOMAINS,
		resourceTypes: [ 'xmlhttprequest' ]
	}
}, {
	// The same for Kick. Its streams come from live-video.net, which Twitch uses too; Kick's have this name.
	id: 3,
	priority: 2,
	action: {
		type: 'modifyHeaders',
		requestHeaders: [ {
			header: 'origin',
			operation: 'set',
			value: 'https://kick.com'
		}, {
			header: 'referer',
			operation: 'set',
			value: 'https://kick.com/'
		} ]
	},
	condition: {
		initiatorDomains: [ chrome.runtime.id ],
		regexFilter: '^https://((web\\.)?kick\\.com/|fa723fc1b171\\.)',
		resourceTypes: [ 'xmlhttprequest' ]
	}
}, {
	// YouTube's embedded player refuses to work on a page that does not say who it is.
	id: 4,
	action: {
		type: 'modifyHeaders',
		requestHeaders: [ {
			header: 'referer',
			operation: 'set',
			value: 'https://omniplayer.invalid/'
		} ]
	},
	condition: {
		initiatorDomains: [ chrome.runtime.id ],
		regexFilter: '^https://www\\.youtube\\.com/embed/',
		resourceTypes: [ 'sub_frame' ]
	}
}, {
	id: 5,
	action: {
		type: 'modifyHeaders',
		requestHeaders: [ {
			header: 'origin',
			operation: 'set',
			value: 'https://www.youtube.com'
		} ]
	},
	condition: {
		initiatorDomains: [ chrome.runtime.id ],
		regexFilter: '^https://www\\.youtube\\.com/youtubei/',
		resourceTypes: [ 'xmlhttprequest' ]
	}
}, {
	id: 6,
	action: {
		type: 'modifyHeaders',
		responseHeaders: [ {
			header: 'x-frame-options',
			operation: 'remove'
		} ]
	},
	condition: {
		initiatorDomains: [ chrome.runtime.id ],
		regexFilter: '^https://www\\.youtube\\.com/live_chat\\?',
		resourceTypes: [ 'sub_frame' ]
	}
}, {
	id: 7,
	action: {
		type: 'modifyHeaders',
		responseHeaders: [ {
			header: 'x-frame-options',
			operation: 'remove'
		} ]
	},
	condition: {
		initiatorDomains: [ chrome.runtime.id ],
		regexFilter: '^https://www\\.tiktok\\.com/.*[?&]omniplayer=',
		resourceTypes: [ 'sub_frame' ]
	}
}, {
	// Lets the Twitch chat and "Following" pages load in frames inside the player.
	id: 2,
	action: {
		type: 'modifyHeaders',
		responseHeaders: [ {
			header: 'x-frame-options',
			operation: 'remove'
		}, {
			header: 'content-security-policy',
			operation: 'remove'
		} ]
	},
	condition: {
		initiatorDomains: [ chrome.runtime.id ],
		regexFilter: '^https://www\\.twitch\\.tv/(directory/following/live\\?tw5followed|popout/$|(popout|embed)/[^/]+/chat)',
		resourceTypes: [ 'sub_frame' ]
	}
} ];

function installRules() {
	return chrome.declarativeNetRequest.updateDynamicRules({
		removeRuleIds: RULES.map(({id}) => id),
		addRules: RULES
	}).catch(error => console.error('[OmniPlayer] rules:', error));
}

// Dynamic rules survive restarts, so installing them on install and update is enough;
// onStartup repairs them if they were ever lost.
chrome.runtime.onInstalled.addListener(installRules);
chrome.runtime.onStartup.addListener(installRules);
