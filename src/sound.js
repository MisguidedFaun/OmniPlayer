'use strict';

// Sound controls: evens out loud and quiet parts, and an equalizer, both remembered for each channel.
// The sound goes through Web Audio only after the viewer turns one of them on.
(() => {
	// One key for each channel, so that the streams of split view do not overwrite each other's.
	const KEY = `oSound:${g_sCodeInUrl}`;
	const LIMIT = 12;
	const BANDS = [
		{ type: 'lowshelf', frequency: 80 },
		{ type: 'peaking', frequency: 250, Q: .9 },
		{ type: 'peaking', frequency: 1000, Q: .9 },
		{ type: 'peaking', frequency: 3500, Q: .9 },
		{ type: 'highshelf', frequency: 9000 }
	];
	const PRESETS = {
		off: [ 0, 0, 0, 0, 0 ],
		voices: [ -2, 0, 3, 4, 1 ],
		music: [ 3, 1, 0, 2, 3 ],
		bass: [ 6, 4, 0, 0, 0 ]
	};
	// Lifts speech at -30 dB by about 11 dB, and lowers peaks at -6 dB by about 2 dB.
	const EVEN = { threshold: -36, knee: 24, ratio: 6, attack: .01, release: .3 };
	// Keeps raised bands from distorting. The browser adds 1.71 dB to this one by itself, which is taken off again.
	const LIMITER = { threshold: -3, knee: 0, ratio: 20, attack: .002, release: .1 };
	const LIMITER_GAIN = 10 ** (-1.71 / 20);
	const SAVE_AFTER = 300;
	const _elVideo = NodeById('eye');
	const _aelBands = [ ...document.querySelectorAll('[data-sound-band]') ];
	const _aelPresets = [ ...document.querySelectorAll('[data-sound-preset]') ];
	// What the viewer chose for this channel. While the sleep timer runs, the sound is evened out as well (setting
	// bEvenSoundForSleep), unless the viewer turns it off here.
	let _bEven = false;
	let _bEvenForSleep = true;
	let _bNotThisTime = false;
	let _anBands = PRESETS.off;
	let _oContext = null;
	let _oNodes = null;
	let _nTimerSave = 0;

	const isSame = (anA, anB) => anA.every((n, i) => n === anB[i]);
	const isEven = () => _bEven || _bEvenForSleep && !_bNotThisTime && m_Sleep.isOn();
	const isOn = () => isEven() || !isSame(_anBands, PRESETS.off);

	function show() {
		NodeById('sound-even').checked = isEven();
		NodeById('sleep-evensound').checked = _bEvenForSleep;
		_aelBands.forEach((el, i) => {
			el.value = _anBands[i];
			el.nextElementSibling.textContent = _anBands[i] > 0 ? `+${_anBands[i]}` : _anBands[i];
		});
		for (const el of _aelPresets) {
			el.classList.toggle('sound-chosen', isSame(_anBands, PRESETS[el.getAttribute('data-sound-preset')]));
		}
		document.body.classList.toggle('soundon', isOn());
	}
	// The browser applies the volume before the sound gets here. It is undone for the way through the nodes,
	// so that they work the same at every volume.
	function applyVolume() {
		const nVolume = _elVideo.volume || 1;
		_oNodes.oBefore.gain.value = 1 / nVolume;
		_oNodes.oAfter.gain.value = nVolume * LIMITER_GAIN;
	}
	function connect() {
		const {oSource, oBefore, aoBands, oEven, oLimiter, oAfter} = _oNodes;
		for (const oNode of [ oSource, oBefore, ...aoBands, oEven, oLimiter, oAfter ]) {
			oNode.disconnect();
		}
		const aoChain = isOn() ? [ oSource, oBefore, ...aoBands, ...isEven() ? [ oEven ] : [], oLimiter, oAfter ] : [ oSource ];
		aoChain.push(_oContext.destination);
		aoChain.reduce((oFrom, oTo) => oFrom.connect(oTo));
		_oNodes.sChain = getChain();
	}
	const getChain = () => `${isOn()} ${isEven()}`;
	function apply() {
		if (!_oContext) {
			if (!isOn()) {
				return;
			}
			_oContext = new AudioContext();
			_oContext.addEventListener('statechange', AddHandlerExceptions(apply));
		}
		// The browser may hold the context back until the first click or key. Until then the video plays its own
		// sound: sent into a stopped context it would be silent.
		if (!_oNodes) {
			if (_oContext.state !== 'running') {
				return;
			}
			m_Log.Notice('[Sound] The sound goes through the sound controls');
			_oNodes = {
				oSource: _oContext.createMediaElementSource(_elVideo),
				oBefore: new GainNode(_oContext),
				aoBands: BANDS.map(oBand => new BiquadFilterNode(_oContext, oBand)),
				oEven: new DynamicsCompressorNode(_oContext, EVEN),
				oLimiter: new DynamicsCompressorNode(_oContext, LIMITER),
				oAfter: new GainNode(_oContext),
				sChain: ''
			};
			_elVideo.addEventListener('volumechange', AddHandlerExceptions(applyVolume));
			applyVolume();
		}
		_oNodes.aoBands.forEach((oNode, i) => {
			oNode.gain.value = _anBands[i];
		});
		if (_oNodes.sChain !== getChain()) {
			connect();
		}
	}
	function resume() {
		if (_oContext && _oContext.state !== 'running' && _oContext.state !== 'closed') {
			_oContext.resume().catch(() => {});
		}
	}
	function read(oSaved) {
		_bEven = IsObject(oSaved) && oSaved.bEven === true;
		_anBands = IsObject(oSaved) && Array.isArray(oSaved.anBands) && oSaved.anBands.length === BANDS.length
			? oSaved.anBands.map(n => Number.isFinite(n) ? Math.min(Math.max(Math.round(n), -LIMIT), LIMIT) : 0)
			: PRESETS.off;
		show();
		apply();
	}
	function setEvenForSleep(bEvenForSleep) {
		_bEvenForSleep = bEvenForSleep;
		_bNotThisTime = false;
		show();
		apply();
	}
	function save() {
		_nTimerSave = 0;
		if (_bEven || !isSame(_anBands, PRESETS.off)) {
			chrome.storage.local.set({ [KEY]: { bEven: _bEven, anBands: _anBands } });
		} else {
			chrome.storage.local.remove(KEY);
		}
	}
	function change(bEven, anBands) {
		_bEven = bEven;
		_anBands = anBands;
		show();
		apply();
		resume();
		clearTimeout(_nTimerSave);
		_nTimerSave = setTimeout(AddHandlerExceptions(save), SAVE_AFTER);
	}

	NodeById('sound-even').addEventListener('change', AddHandlerExceptions(({target}) => {
		_bNotThisTime = !target.checked;
		change(target.checked, _anBands);
	}));
	NodeById('sleep-evensound').addEventListener('change', AddHandlerExceptions(({target}) => {
		m_Settings.Change('bEvenSoundForSleep', target.checked);
		setEvenForSleep(target.checked);
		resume();
	}));
	m_Event.AddHandler('sleep-changed', () => {
		_bNotThisTime = false;
		show();
		apply();
		resume();
	});
	for (const el of _aelPresets) {
		el.addEventListener('click', AddHandlerExceptions(() => change(_bEven, PRESETS[el.getAttribute('data-sound-preset')])));
	}
	for (const el of _aelBands) {
		el.addEventListener('input', AddHandlerExceptions(() => change(_bEven, _aelBands.map(elBand => elBand.valueAsNumber))));
		// The arrow keys move the slider while it is chosen with the keyboard, and change the volume otherwise.
		el.addEventListener('pointerup', () => el.blur());
		for (const sEvent of [ 'keydown', 'keyup' ]) {
			el.addEventListener(sEvent, oEvent => {
				if (oEvent.key.startsWith('Arrow')) {
					oEvent.stopPropagation();
				}
			});
		}
	}
	// The window opens above its button.
	m_Event.AddHandler('wnd-opened-sound', () => {
		const elWindow = NodeById('sound');
		const {left, width} = elWindow.offsetParent.getBoundingClientRect();
		const nLeft = NodeById('togglesound').getBoundingClientRect().left - left;
		elWindow.style.left = `${Math.max(Math.min(nLeft, width - elWindow.offsetWidth - 8), 0)}px`;
	});
	for (const sEvent of [ 'pointerdown', 'keydown' ]) {
		window.addEventListener(sEvent, resume, true);
	}
	NodeById('sound-channel').textContent = m_i18n.GetMessage('J0824').replace('%', g_sCodeInUrl.replace(/^\w+:/, ''));
	show();
	if (g_sCodeInUrl) {
		chrome.storage.local.get([ KEY, 'bEvenSoundForSleep' ], AddHandlerExceptions(oSaved => {
			_bEvenForSleep = oSaved.bEvenSoundForSleep !== false;
			read(oSaved[KEY]);
		}));
		// Changed in another tab or stream of split view.
		chrome.storage.onChanged.addListener(AddHandlerExceptions((oChanges, sArea) => {
			if (sArea === 'local' && oChanges[KEY] && !_nTimerSave) {
				read(oChanges[KEY].newValue);
			}
			if (sArea === 'local' && oChanges.bEvenSoundForSleep) {
				const bEvenForSleep = oChanges.bEvenSoundForSleep.newValue !== false;
				if (bEvenForSleep !== _bEvenForSleep) {
					m_Settings.Change('bEvenSoundForSleep', bEvenForSleep);
					setEvenForSleep(bEvenForSleep);
				}
			}
		}));
	}
})();
