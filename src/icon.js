'use strict';

// The icon in the colors of the viewer (settings sColorIcon and sColorIconLetters): in the browser's toolbar,
// on the button in Twitch's pages and in the tab. The icon in the browser's list of extensions cannot change.
const COLORS_ICON = {
	sColorIcon: '#00e5d0',
	sColorIconLetters: '#0a0a0a'
};
const LETTERS_ICON = 'M60 64a21 21 0 1 0-8 16C64 70 62 34 84 34a18 18 0 0 1 0 36H66v34';

function getColorsIcon(oItems) {
	const get = sKey => /^#[0-9a-f]{6}$/i.test(oItems[sKey]) ? oItems[sKey] : COLORS_ICON[sKey];
	return [ get('sColorIcon'), get('sColorIconLetters') ];
}

function createSvgIcon(sColor, sColorLetters) {
	return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128"><rect width="128" height="128" rx="28" fill="${sColorLetters}"/><rect x="7" y="7" width="114" height="114" rx="22" fill="${sColor}"/><path d="${LETTERS_ICON}" fill="none" stroke="${sColorLetters}" stroke-width="13" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}

function createUrlIcon(sColor, sColorLetters) {
	return `data:image/svg+xml,${encodeURIComponent(createSvgIcon(sColor, sColorLetters))}`;
}

// For the toolbar, which takes only pixels. A service worker cannot draw SVG images.
function createPixelsIcon(nSize, sColor, sColorLetters) {
	const oContext = new OffscreenCanvas(nSize, nSize).getContext('2d');
	oContext.scale(nSize / 128, nSize / 128);
	oContext.fillStyle = sColorLetters;
	oContext.beginPath();
	oContext.roundRect(0, 0, 128, 128, 28);
	oContext.fill();
	oContext.fillStyle = sColor;
	oContext.beginPath();
	oContext.roundRect(7, 7, 114, 114, 22);
	oContext.fill();
	oContext.strokeStyle = sColorLetters;
	oContext.lineWidth = 13;
	oContext.lineCap = oContext.lineJoin = 'round';
	oContext.stroke(new Path2D(LETTERS_ICON));
	return oContext.getImageData(0, 0, nSize, nSize);
}
