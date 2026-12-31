'use strict';

// Chrome only, the first script of the player's pages. Until the viewer has agreed, no other script of the page may
// run. localStorage can be read at once, chrome.storage cannot: agree.html looks there and comes straight back.
if (!(Number(localStorage.getItem('nAgreed')) >= AGREE_VERSION)) {
	const elPolicy = document.createElement('meta');
	elPolicy.httpEquiv = 'Content-Security-Policy';
	elPolicy.content = "default-src 'none'";
	document.head.append(elPolicy);
	location.replace(`agree.html?to=${encodeURIComponent(location.pathname.slice(1) + location.search + location.hash)}`);
}
