'use strict';

// Tells page-token.js, which has no access to the extension's storage, that the viewer has agreed.
getAgreed().then(({bAgreed}) => {
	if (bAgreed) {
		document.documentElement.setAttribute('data-omniplayer-agreed', '');
	}
});
