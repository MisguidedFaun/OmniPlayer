'use strict';

// The colors of the voices in the captions: hears the same sound as the captions and remembers who talked when.
// The work is done in voices-worker.js. Experimental, off until the viewer turns it on.
const m_Voices = (() => { // eslint-disable-line no-unused-vars
	const KEEP = 60e3;
	let _oWorker = null;
	let _oContext = null;
	let _oSource = null;
	let _oNode = null;
	let _cStarts = 0;
	// Who talked: {nFrom, anVoices}, 0.1 s each, -1 is nobody. Oldest first.
	let _aoParts = [];
	let _fnChanged = null;
	let _bFailed = false;

	function handleMessage({data}) {
		if (data.sError) {
			m_Log.Warn(`[Voices] ${data.sError}`);
			fail();
		} else if (data.anVoices) {
			_aoParts.push(data);
			while (_aoParts[0].nFrom < Date.now() - KEEP) {
				_aoParts.shift();
			}
			_fnChanged();
		}
	}
	function fail() {
		_bFailed = true;
		stop();
		_oWorker?.terminate();
		_oWorker = null;
		_fnChanged();
	}
	async function start(oTrack, fnChanged) {
		stop();
		_fnChanged = fnChanged;
		if (_bFailed) {
			return;
		}
		const nStart = ++_cStarts;
		try {
			if (!_oWorker) {
				_oWorker = new Worker('voices-worker.js');
				_oWorker.onmessage = AddHandlerExceptions(handleMessage);
				_oWorker.onerror = AddHandlerExceptions(oEvent => {
					m_Log.Warn(`[Voices] ${oEvent.message}`);
					fail();
				});
			}
			if (!_oContext) {
				_oContext = new AudioContext();
				await _oContext.audioWorklet.addModule('voices-worklet.js');
			}
			await _oContext.resume();
		} catch (oError) {
			m_Log.Warn(`[Voices] ${oError}`);
			fail();
			return;
		}
		if (nStart !== _cStarts) {
			return;
		}
		_oSource = _oContext.createMediaStreamSource(new MediaStream([ oTrack ]));
		_oNode = new AudioWorkletNode(_oContext, 'voices', { numberOfInputs: 1, numberOfOutputs: 1 });
		_oSource.connect(_oNode);
		// It stays silent. Without this the browser may not run it.
		_oNode.connect(_oContext.destination);
		const {port1, port2} = new MessageChannel();
		_oNode.port.postMessage(port1, [ port1 ]);
		_oWorker.postMessage({ oPort: port2, nRate: _oContext.sampleRate }, [ port2 ]);
	}
	function stop() {
		++_cStarts;
		if (_oNode) {
			_oSource.disconnect();
			_oNode.disconnect();
			_oNode.port.postMessage(null);
			_oSource = _oNode = null;
			_oWorker?.postMessage({});
			_oContext.suspend();
		}
	}
	// Turned off: forget everything.
	function close() {
		stop();
		_oWorker?.terminate();
		_oWorker = null;
		_aoParts = [];
		_bFailed = false;
	}
	// Who talked most in this time of the clock. -1: nobody known. null: not known yet.
	function getVoice(nFrom, nTo) {
		const oLast = _aoParts.at(-1);
		if (!oLast || oLast.nFrom + oLast.anVoices.length * 100 < nTo) {
			return null;
		}
		const acVoices = [];
		for (let i = _aoParts.length - 1; i >= 0; --i) {
			const {nFrom: nPart, anVoices} = _aoParts[i];
			if (nPart + anVoices.length * 100 < nFrom) {
				break;
			}
			anVoices.forEach((nVoice, k) => {
				const nTime = nPart + k * 100 + 50;
				if (nVoice >= 0 && nTime >= nFrom && nTime < nTo) {
					acVoices[nVoice] = (acVoices[nVoice] || 0) + 1;
				}
			});
		}
		return acVoices.reduce((nBest, c, n) => nBest < 0 || c > acVoices[nBest] ? n : nBest, -1);
	}
	return { start, stop, close, getVoice, hasFailed: () => _bFailed };
})();
