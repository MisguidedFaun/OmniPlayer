'use strict';

// Tells the voices in the stream apart, for the colors of the captions. All on this computer: nothing is stored or sent.
// Each second it looks at the last 10 seconds. The first model (pyannote segmentation 3.0) says when up to three people
// talk, the second one (WeSpeaker CAM++) turns each of them into a list of numbers. Like numbers are the same voice.
importScripts('lib/voices/ort.wasm.min.js');

const RATE = 16000, WINDOW = 10, MAX_VOICES = 8;
// The newest second is still uncertain.
const LAG = 1;
// Found by trying them on recorded discussions.
const SAME_VOICE = .45, NEW_VOICE_FROM = 2.5, LEARN_FROM = 1.5, FORGET_AFTER = 30;
const BINS = 80, FRAME = 400, HOP = 160, FFT = 512, MAX_FRAMES = 400;
// What the 7 answers of the first model mean: who of the three is talking.
const TALKING = [ [], [ 0 ], [ 1 ], [ 2 ], [ 0, 1 ], [ 0, 2 ], [ 1, 2 ] ];

let _oWho = null, _oVoice = null;
let _oPort = null;
let _bBusy = false;

// ---- The sound, at 16 kHz ----

const _afSound = new Float32Array(WINDOW * RATE);
// Seconds of sound that came in so far, and at which time of the clock the last of them came.
let _cTotal = 0, _nClock = 0;
let _oResampler = null;

function createResampler(nRate) {
	const fRatio = nRate / RATE;
	const HALF = Math.ceil(12 * Math.max(fRatio, 1));
	const fCutoff = .92 / Math.max(fRatio, 1);
	const PHASES = 64;
	const aafTaps = Array.from({ length: PHASES + 1 }, (_, nPhase) => {
		const af = new Float32Array(2 * HALF);
		let fSum = 0;
		for (let i = 0; i < 2 * HALF; ++i) {
			const x = i - HALF + 1 - nPhase / PHASES;
			af[i] = (x === 0 ? 1 : Math.sin(Math.PI * x * fCutoff) / (Math.PI * x * fCutoff)) * (.5 + .5 * Math.cos(Math.PI * Math.max(-1, Math.min(1, x / HALF))));
			fSum += af[i];
		}
		return af.map(f => f / fSum);
	});
	let afLeft = new Float32Array(2 * HALF);
	let fNext = HALF;
	return afNew => {
		const af = new Float32Array(afLeft.length + afNew.length);
		af.set(afLeft);
		af.set(afNew, afLeft.length);
		const afOut = [];
		for (; fNext + HALF < af.length; fNext += fRatio) {
			const nBase = Math.floor(fNext);
			const afTaps = aafTaps[Math.round((fNext - nBase) * PHASES)];
			let f = 0;
			for (let i = 0; i < afTaps.length; ++i) {
				f += afTaps[i] * af[nBase - HALF + 1 + i];
			}
			afOut.push(f);
		}
		const nUsed = Math.floor(fNext) - HALF;
		afLeft = af.slice(nUsed);
		fNext -= nUsed;
		return afOut;
	};
}
function addSound(afNew) {
	const af = _oResampler(afNew);
	_afSound.copyWithin(0, af.length);
	_afSound.set(af, _afSound.length - af.length);
	_cTotal += af.length / RATE;
	_nClock = Date.now();
}

// ---- What the second model listens to: 80 bands, 100 times a second ----

const _afHamming = Float32Array.from({ length: FRAME }, (_, i) => .54 - .46 * Math.cos(2 * Math.PI * i / (FRAME - 1)));
const _aoBands = (() => {
	const mel = f => 1127 * Math.log(1 + f / 700);
	const fLow = mel(20), fStep = (mel(RATE / 2) - fLow) / (BINS + 1);
	return Array.from({ length: BINS }, (_, nBin) => {
		const afWeights = [];
		let nFirst = -1;
		for (let i = 0; i < FFT / 2; ++i) {
			const x = (mel(i * RATE / FFT) - fLow) / fStep - nBin;
			if (x > 0 && x < 2) {
				nFirst = nFirst < 0 ? i : nFirst;
				afWeights.push(x < 1 ? x : 2 - x);
			}
		}
		return { nFirst, afWeights };
	});
})();
const _afCos = Float64Array.from({ length: FFT / 2 }, (_, i) => Math.cos(2 * Math.PI * i / FFT));
const _afSin = Float64Array.from({ length: FFT / 2 }, (_, i) => -Math.sin(2 * Math.PI * i / FFT));
const _anReverse = Uint16Array.from({ length: FFT }, (_, i) => {
	let n = 0;
	for (let k = 1; k < FFT; k <<= 1, i >>= 1) {
		n = n << 1 | i & 1;
	}
	return n;
});
function fft(afRe, afIm) {
	for (let i = 0; i < FFT; ++i) {
		const j = _anReverse[i];
		if (j > i) {
			[ afRe[i], afRe[j] ] = [ afRe[j], afRe[i] ];
		}
	}
	afIm.fill(0);
	for (let nSize = 2; nSize <= FFT; nSize <<= 1) {
		const nHalf = nSize >> 1, nStep = FFT / nSize;
		for (let i = 0; i < FFT; i += nSize) {
			for (let j = 0; j < nHalf; ++j) {
				const a = i + j, b = a + nHalf, c = _afCos[j * nStep], s = _afSin[j * nStep];
				const re = afRe[b] * c - afIm[b] * s, im = afRe[b] * s + afIm[b] * c;
				afRe[b] = afRe[a] - re;
				afIm[b] = afIm[a] - im;
				afRe[a] += re;
				afIm[a] += im;
			}
		}
	}
}
const _afRe = new Float64Array(FFT), _afIm = new Float64Array(FFT);
function getBands(af, nStart, afOut, nOut) {
	let fMean = 0;
	for (let i = 0; i < FRAME; ++i) {
		fMean += af[nStart + i];
	}
	fMean /= FRAME;
	_afRe.fill(0);
	for (let i = 0; i < FRAME; ++i) {
		const f = af[nStart + i] - fMean;
		const fBefore = i ? af[nStart + i - 1] - fMean : f;
		_afRe[i] = (f - .97 * fBefore) * _afHamming[i] * 32768;
	}
	fft(_afRe, _afIm);
	for (let nBin = 0; nBin < BINS; ++nBin) {
		const {nFirst, afWeights} = _aoBands[nBin];
		let fSum = 0;
		for (let i = 0; i < afWeights.length; ++i) {
			fSum += afWeights[i] * (_afRe[nFirst + i] ** 2 + _afIm[nFirst + i] ** 2);
		}
		afOut[nOut + nBin] = Math.log(Math.max(fSum, 1.2e-7));
	}
}

// ---- The voices heard so far ----

const _aoVoices = Array(MAX_VOICES).fill(null);
const dot = (afA, afB) => {
	let f = 0;
	for (let i = 0; i < afA.length; ++i) {
		f += afA[i] * afB[i];
	}
	return f;
};
const normalize = af => {
	const f = Math.sqrt(dot(af, af)) || 1;
	return af.map(x => x / f);
};
// Which known voice each of the people is, so that all together fit best. Two people can't be the same voice.
function match(aoPeople) {
	let oBest = { fSum: -Infinity, anVoices: [] };
	const aafLike = aoPeople.map(({afVoice}) => _aoVoices.map(oVoice => oVoice ? dot(afVoice, normalize(oVoice.af)) : 0));
	(function next(nPerson, fSum, anVoices) {
		if (nPerson === aoPeople.length) {
			if (fSum > oBest.fSum) {
				oBest = { fSum, anVoices: anVoices.slice() };
			}
			return;
		}
		next(nPerson + 1, fSum, [ ...anVoices, -1 ]);
		for (let n = 0; n < MAX_VOICES; ++n) {
			if (aafLike[nPerson][n] > SAME_VOICE && !anVoices.includes(n)) {
				next(nPerson + 1, fSum + aafLike[nPerson][n], [ ...anVoices, n ]);
			}
		}
	})(0, 0, []);
	const anVoices = oBest.anVoices;
	aoPeople.forEach(({afVoice, nSeconds}, nPerson) => {
		if (anVoices[nPerson] >= 0) {
			if (nSeconds > LEARN_FROM) {
				const oVoice = _aoVoices[anVoices[nPerson]];
				oVoice.af = oVoice.af.map((x, i) => x + afVoice[i] * Math.min(1, nSeconds / 5));
				const fLength = Math.sqrt(dot(oVoice.af, oVoice.af));
				if (fLength > 30) {
					oVoice.af = oVoice.af.map(x => x * 30 / fLength);
				}
			}
			return;
		}
		if (nSeconds > NEW_VOICE_FROM) {
			let nFree = _aoVoices.indexOf(null);
			if (nFree < 0) { // the one that has been silent the longest
				const nOldest = Math.min(..._aoVoices.filter((_, n) => !anVoices.includes(n)).map(oVoice => oVoice.nHeard));
				nFree = _cTotal - nOldest > FORGET_AFTER ? _aoVoices.findIndex(oVoice => oVoice.nHeard === nOldest) : -1;
			}
			if (nFree >= 0) {
				_aoVoices[nFree] = { af: afVoice, nHeard: _cTotal };
				anVoices[nPerson] = nFree;
				return;
			}
		}
		// Too short to be sure: the most similar.
		let fMost = -Infinity;
		for (let n = 0; n < MAX_VOICES; ++n) {
			if (_aoVoices[n] && !anVoices.includes(n) && aafLike[nPerson][n] > fMost) {
				fMost = aafLike[nPerson][n];
				anVoices[nPerson] = n;
			}
		}
	});
	for (const n of anVoices) {
		if (n >= 0) {
			_aoVoices[n].nHeard = _cTotal;
		}
	}
	return anVoices;
}

// ---- Each second ----

let _nDone = 0;
async function look() {
	const nNow = _cTotal, nClock = _nClock, nStarted = performance.now();
	const af = _afSound.slice();
	// 0.1 s each, from the end of the last look to one second ago.
	const nFrom = Math.max(_nDone, nNow - WINDOW + .5), nTo = nNow - LAG;
	_nDone = nTo;
	const anVoices = [];
	const cParts = Math.round((nTo - nFrom) * 10);
	let fLoudest = 0;
	for (let i = af.length - Math.round((nNow - nFrom) * RATE); i < af.length; i += 7) {
		fLoudest = Math.max(fLoudest, Math.abs(af[i]));
	}
	if (fLoudest > .001) {
		const {logits} = await _oWho.run({ input_values: new ort.Tensor('float32', af, [ 1, 1, af.length ]) });
		const cFrames = logits.dims[1], cClasses = logits.dims[2];
		const aanTalking = Array.from({ length: cFrames }, (_, nFrame) => {
			const afClasses = logits.data.subarray(nFrame * cClasses, (nFrame + 1) * cClasses);
			return TALKING[afClasses.indexOf(Math.max(...afClasses))];
		});
		const getFrame = nTime => Math.max(0, Math.min(cFrames - 1, Math.floor((nTime - nNow + WINDOW) / WINDOW * cFrames)));
		const nFirst = getFrame(nFrom), aoPeople = [];
		for (const nPerson of [ 0, 1, 2 ]) {
			if (!aanTalking.some((an, i) => i >= nFirst && an.includes(nPerson))) {
				continue;
			}
			// Only where nobody else talks.
			const nSeconds = aanTalking.filter(an => an.length === 1 && an[0] === nPerson).length * WINDOW / cFrames;
			if (nSeconds < .6) {
				continue;
			}
			const anStarts = [];
			for (let i = 0; i + FRAME <= af.length; i += HOP) {
				const an = aanTalking[Math.min(cFrames - 1, Math.floor(i / af.length * cFrames))];
				if (an.length === 1 && an[0] === nPerson) {
					anStarts.push(i);
				}
			}
			anStarts.splice(0, anStarts.length - MAX_FRAMES); // The newest are enough, and more take longer.
			const afBands = new Float32Array(anStarts.length * BINS);
			anStarts.forEach((nStart, i) => getBands(af, nStart, afBands, i * BINS));
			for (let nBin = 0; nBin < BINS; ++nBin) {
				let fMean = 0;
				for (let i = nBin; i < afBands.length; i += BINS) {
					fMean += afBands[i];
				}
				fMean /= anStarts.length;
				for (let i = nBin; i < afBands.length; i += BINS) {
					afBands[i] -= fMean;
				}
			}
			const {embs} = await _oVoice.run({ feats: new ort.Tensor('float32', afBands, [ 1, anStarts.length, BINS ]) });
			aoPeople.push({ nPerson, nSeconds, afVoice: normalize(Float32Array.from(embs.data)) });
		}
		const anMatched = match(aoPeople);
		for (let i = 0; i < cParts; ++i) {
			const anCount = [ 0, 0, 0 ];
			for (let nFrame = getFrame(nFrom + i / 10); nFrame <= getFrame(nFrom + i / 10 + .09); ++nFrame) {
				for (const nPerson of aanTalking[nFrame]) {
					++anCount[nPerson];
				}
			}
			let nMost = 0, nVoice = -1;
			aoPeople.forEach(({nPerson}, n) => {
				if (anCount[nPerson] > nMost && anMatched[n] >= 0) {
					nMost = anCount[nPerson];
					nVoice = anMatched[n];
				}
			});
			anVoices.push(nVoice);
		}
	} else {
		anVoices.push(...Array(cParts).fill(-1));
	}
	const nTook = performance.now() - nStarted;
	postMessage({ nFrom: nClock - (nNow - nFrom) * 1e3, anVoices, nTook });
	return nTook / 1e3;
}
// A slow computer looks less often.
let _nEvery = 1;
async function work() {
	if (_bBusy || !_oVoice || _cTotal < 2 || _cTotal - LAG - _nDone < _nEvery) {
		return;
	}
	_bBusy = true;
	try {
		_nEvery = Math.max(1, Math.min(4, await look() * 2));
	} catch (oError) {
		postMessage({ sError: String(oError) });
	}
	_bBusy = false;
}

async function load() {
	ort.env.wasm.numThreads = 1;
	ort.env.wasm.wasmPaths = new URL('lib/voices/', location.href).href;
	const load = async sFile => ort.InferenceSession.create(new Uint8Array(await (await fetch(`lib/voices/${sFile}`)).arrayBuffer()), {
		executionProviders: [ 'wasm' ],
		// The numbers in the files are rounded to 8 bits, to make them small. Calculating with them like that is slow.
		extra: { session: { disable_quant_qdq: '1' } }
	});
	_oWho = await load('who.onnx');
	_oVoice = await load('voice.onnx');
	postMessage({ bReady: true });
}
const _oLoading = load().catch(oError => postMessage({ sError: String(oError) }));

let _cChanges = 0;
self.onmessage = async ({data}) => {
	if (_oPort) {
		_oPort.close();
		_oPort = null;
	}
	const nChange = ++_cChanges;
	if (!data.oPort) {
		return;
	}
	await _oLoading;
	if (nChange !== _cChanges) {
		return;
	}
	// The voices stay known, also after a pause or in another quality.
	_oResampler = createResampler(data.nRate);
	_afSound.fill(0);
	_nDone = _cTotal;
	_oPort = data.oPort;
	_oPort.onmessage = ({data}) => {
		addSound(data);
		work();
	};
};
