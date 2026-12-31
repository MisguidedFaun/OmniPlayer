'use strict';

// Clicks the channel points bonus when it appears in the chat (setting bAutoClaimPoints, on by default).
setInterval(async () => {
	const elIcon = document.querySelector('.claimable-bonus__icon');
	if (elIcon && (await getAgreed()).bAgreed) {
		chrome.storage.local.get('bAutoClaimPoints', oItems => {
			if (!chrome.runtime.lastError && oItems.bAutoClaimPoints !== false) {
				(elIcon.closest('button') || elIcon).click();
			}
		});
	}
}, 5e3);
