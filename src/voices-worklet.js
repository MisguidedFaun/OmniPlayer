'use strict';

// Hands the sound of the stream to voices-worker.js.
registerProcessor('voices', class extends AudioWorkletProcessor {
	constructor() {
		super();
		this._afChunk = new Float32Array(4096);
		this._cSamples = 0;
		this._oPort = null;
		this.port.onmessage = ({data}) => {
			this._oPort = data;
		};
	}
	process([ aafChannels ]) {
		const cChannels = aafChannels.length;
		// Without input there is still time that passes.
		const nLength = cChannels ? aafChannels[0].length : 128;
		for (let i = 0; i < nLength; ++i) {
			let f = 0;
			for (const afChannel of aafChannels) {
				f += afChannel[i];
			}
			this._afChunk[this._cSamples++] = cChannels ? f / cChannels : 0;
			if (this._cSamples === this._afChunk.length) {
				if (this._oPort) {
					this._oPort.postMessage(this._afChunk, [ this._afChunk.buffer ]);
				}
				this._afChunk = new Float32Array(4096);
				this._cSamples = 0;
			}
		}
		return true;
	}
});
