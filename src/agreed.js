'use strict';

// Chrome's store wants viewers to agree, in the extension itself, to how their data is used, before it is used:
// agree.html asks. Firefox asks by itself when the add-on is installed.
// nAgreed is the number of the text that the viewer agreed to. It goes up only when data is used in a new way.
// 2: the list of live alerts goes through the browser's sync.
// var, because several content scripts of one page each bring this file.
var AGREE_VERSION = 2;

var AGREE_NEEDED = !navigator.userAgent.includes('Firefox/');

// {bAgreed, bAgreedBefore, bDeclined}. Agreed before is an earlier text: what that one named may go on.
// Declined is "Not now": the player no longer opens by itself, but asks again when it is opened.
function getAgreed() {
	return new Promise(fnResolve => {
		if (!AGREE_NEEDED) {
			fnResolve({
				bAgreed: true,
				bAgreedBefore: true,
				bDeclined: false
			});
			return;
		}
		chrome.storage.local.get([ 'nAgreed', 'bAgreeDeclined' ], oItems => {
			const {nAgreed, bAgreeDeclined} = chrome.runtime.lastError ? {} : oItems;
			fnResolve({
				bAgreed: nAgreed >= AGREE_VERSION,
				bAgreedBefore: nAgreed >= 1 && bAgreeDeclined !== true,
				bDeclined: bAgreeDeclined === true
			});
		});
	});
}
