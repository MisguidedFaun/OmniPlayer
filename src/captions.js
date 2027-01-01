'use strict';

// Live captions: the browser's own speech-to-text (SpeechRecognition with processLocally) turns the sound of the
// stream into text on this computer. Nothing is recorded, stored or sent. Off until the viewer turns it on.
(() => {
	const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
	// Firefox 160, Chrome 139. Without processLocally, Chrome would send the sound to Google.
	const SUPPORTED = !!Recognition && 'processLocally' in Recognition.prototype && typeof Recognition.install == 'function';
	const ENGLISH = 'en-US';
	// Firefox: the languages for which its model for many languages claims quality. English has a model of its own.
	// Chrome: those that it offers on computers.
	const LANGUAGES = isFirefox()
		? [ ENGLISH, 'ar-AR', 'bg-BG', 'cs-CZ', 'da-DK', 'de-DE', 'es-ES', 'et-EE', 'fi-FI', 'fr-FR', 'hi-IN', 'hr-HR', 'hu-HU', 'it-IT', 'ja-JP', 'ko-KR', 'nb-NO', 'nl-NL', 'pl-PL', 'pt-BR', 'pt-PT', 'ro-RO', 'ru-RU', 'sk-SK', 'sv-SE', 'tr-TR', 'uk-UA', 'vi-VN', 'zh-CN' ]
		: [ ENGLISH, 'de-DE', 'es-ES', 'fr-FR', 'hi-IN', 'id-ID', 'it-IT', 'ja-JP', 'ko-KR', 'pl-PL', 'pt-BR', 'ru-RU', 'th-TH', 'tr-TR', 'vi-VN', 'zh-CN', 'zh-TW' ];
	const FONTS = {
		standard: 'Arial,Helvetica,sans-serif',
		serif: 'Georgia,"Times New Roman",serif',
		typewriter: 'Consolas,"DejaVu Sans Mono","Courier New",monospace',
		handwritten: '"Comic Sans MS","Comic Neue","Segoe Print",cursive',
		narrow: '"Arial Narrow","Roboto Condensed","Liberation Sans Narrow",sans-serif'
	};
	const LOOKS_CAPTIONS = [ 'nCaptionsPlace', 'nCaptionsLeft', 'nCaptionsTop', 'nCaptionsSize', 'sCaptionsFont', 'sCaptionsColor', 'sCaptionsBackground', 'nCaptionsOpacity', 'nCaptionsLines' ];
	const LISTS = [ 'nCaptions', 'sCaptionsLanguage', 'nCaptionsVoices', 'nCaptionsPlace', 'sCaptionsFont' ];
	const NAMES = [ 'nCaptions', 'sCaptionsLanguage', 'nCaptionsVoices', ...LOOKS_CAPTIONS ];
	const CLEAR_AFTER = 6e3;
	const SILENT_AFTER = 3e4;
	// The first voice has the viewer's own color. The others: for a dark and for a light background.
	const COLORS_VOICES = [
		[ '', '#ffe14d', '#66e0ff', '#ff9ed8', '#94f07f', '#ffb163', '#cbb3ff', '#ff8d85' ],
		[ '', '#7a5200', '#00567a', '#99005c', '#1d6100', '#994000', '#5626b3', '#a3150c' ]
	];
	// How long a word takes, in ms.
	const WORD = 350;
	const LOCK = 'omniplayer-captions';
	// A box at the side is narrower, so that it stays inside the picture.
	const WIDTH = .84, SIDE = .2;
	const _elVideo = NodeById('eye');
	const _elBox = NodeById('captions');
	const _oMeasure = document.createElement('canvas').getContext('2d');
	const _aoNumbers = [];
	let _bStarted = false;

	// YouTube's own player keeps its sound to itself.
	const isEmbedded = () => document.body.classList.contains('embedded');
	const isStrip = nPlace => nPlace === CAPTIONS_BELOW || nPlace === CAPTIONS_ABOVE;
	const getMode = () => m_Settings.Get('nCaptions');
	const getLanguage = () => LANGUAGES.includes(m_Settings.Get('sCaptionsLanguage')) ? m_Settings.Get('sCaptionsLanguage') : ENGLISH;

	// ---- The text on the picture ----

	// Pieces that a line can break between: {sText, bSpace: a space goes before it, nTime: when it was said, nVoice: whose it is}. _aoFinal will not change anymore,
	// _aoInterim is what the browser still thinks about.
	let _aoFinal = [];
	let _aoInterim = [];
	let _nTimerClear = 0;

	// Chinese, Japanese and Thai have no spaces between words.
	const split = sText => sText.replace(/<[a-z]{2,3}(?:-[A-Za-z]+)*>/g, ' ').split(/\s+/).filter(s => s).flatMap(sWord =>
		(/[\u0e00-\u0e7f\u3040-\u30ff\u3400-\u9fff]/.test(sWord) ? sWord.match(/[\u0e00-\u0e7f]+|./gu) : [ sWord ]).map((s, i) => ({
			sText: s,
			bSpace: i === 0
		})));
	const isColored = () => m_Settings.Get('nCaptionsVoices') === 1;
	// When the words were said: only guessed from when they came. The browser doesn't tell. In Firefox the words come
	// about as late as the sound gets to m_Voices.
	let _nLastWords = 0;
	function setTimes(aoOld) {
		const nNow = Date.now();
		const aoAll = [ ..._aoFinal, ..._aoInterim ];
		const cNew = aoAll.length - aoOld.length;
		const nSince = Math.max(_nLastWords, nNow - cNew * WORD);
		aoAll.forEach((oPiece, i) => {
			if (i < aoOld.length) {
				oPiece.nTime = aoOld[i].nTime;
				oPiece.nVoice = aoOld[i].nVoice;
			} else {
				oPiece.nTime = nSince + (nNow - nSince) * (i - aoOld.length + .5) / cNew;
			}
		});
		if (cNew > 0) {
			_nLastWords = nNow;
		}
	}
	function setVoices() {
		const aoAll = [ ..._aoFinal, ..._aoInterim ];
		aoAll.forEach((oPiece, i) => {
			if (oPiece.nVoice === void 0 && oPiece.nTime) {
				const nVoice = m_Voices.getVoice(oPiece.nTime - 400, oPiece.nTime + 300);
				if (nVoice !== null) {
					oPiece.nVoice = nVoice >= 0 ? nVoice : aoAll[i - 1]?.nVoice ?? _nLastVoice;
				}
			}
			// Until it is known, it looks like the one before.
			oPiece.nShown = oPiece.nVoice ?? aoAll[i - 1]?.nShown ?? _nLastVoice;
		});
		// One word between two of another voice is most likely a mistake.
		for (let i = 1; i + 1 < aoAll.length; ++i) {
			if (aoAll[i - 1].nShown === aoAll[i + 1].nShown) {
				aoAll[i].nShown = aoAll[i - 1].nShown;
			}
		}
	}
	// The voice of the last word that went out of the box.
	let _nLastVoice = 0;
	function getColorOfVoice(nVoice) {
		const [ nRed, nGreen, nBlue ] = [ 1, 3, 5 ].map(i => Number.parseInt(m_Settings.Get('sCaptionsBackground').slice(i, i + 2), 16));
		return COLORS_VOICES[m_Settings.Get('nCaptionsOpacity') >= 40 && nRed * .3 + nGreen * .59 + nBlue * .11 > 140 ? 1 : 0][nVoice];
	}
	// Fills each line before the next one begins, so that a line above does not change when words are added.
	function breakIntoLines(aoPieces, nWidth) {
		const asLines = [];
		const anPieces = [];
		for (const {sText, bSpace} of aoPieces) {
			const sLonger = asLines.length ? asLines.at(-1) + (bSpace ? ' ' : '') + sText : '';
			if (sLonger && _oMeasure.measureText(sLonger).width <= nWidth) {
				asLines[asLines.length - 1] = sLonger;
				++anPieces[anPieces.length - 1];
			} else {
				asLines.push(sText);
				anPieces.push(1);
			}
		}
		return { asLines, anPieces };
	}
	function isExampleShown() {
		return _bStarted && NodeById('prefs').classList.contains('windowopen') && NodeById('groupcaptions').checked && !isEmbedded();
	}
	function draw() {
		showStrip();
		const nLines = m_Settings.Get('nCaptionsLines');
		const bExample = !_aoFinal.length && !_aoInterim.length;
		const aoPieces = !bExample ? [ ..._aoFinal, ..._aoInterim ] : isExampleShown() ? split(Text('J0906')) : [];
		let asLines = [], anPieces = [];
		if (isColored()) {
			if (bExample) { // shows a few of the colors
				aoPieces.forEach((oPiece, i) => {
					oPiece.nShown = Math.floor(i / 5) % 3;
				});
			} else {
				setVoices();
			}
		}
		if (aoPieces.length) {
			const oStyle = getComputedStyle(_elBox);
			_oMeasure.font = `${oStyle.fontWeight} ${oStyle.fontSize} ${oStyle.fontFamily}`;
			const oBroken = breakIntoLines(aoPieces, _elBox.clientWidth - Number.parseFloat(oStyle.fontSize) * 1.2);
			asLines = oBroken.asLines;
			// Lines that went out of the box are forgotten.
			while (!bExample && asLines.length > nLines && oBroken.anPieces[0] <= _aoFinal.length) {
				asLines.shift();
				const aoGone = _aoFinal.splice(0, oBroken.anPieces.shift());
				aoPieces.splice(0, aoGone.length);
				_nLastVoice = aoGone.at(-1).nShown ?? _nLastVoice;
			}
			anPieces = oBroken.anPieces;
		}
		const aaoLines = asLines.map((_, i) => aoPieces.splice(0, anPieces[i]));
		_elBox.replaceChildren(...aaoLines.slice(bExample ? 0 : -nLines, bExample ? nLines : void 0).map(aoLine => {
			const elLine = document.createElement('div');
			elLine.append(document.createElement('span'));
			let elVoice = null, nVoice = -1;
			aoLine.forEach(({sText, bSpace, nShown}, i) => {
				const sPiece = (i && bSpace ? ' ' : '') + sText;
				if (!isColored()) {
					elLine.firstChild.append(sPiece);
					return;
				}
				if (nShown !== nVoice) {
					nVoice = nShown;
					elVoice = document.createElement('b');
					elVoice.style.color = getColorOfVoice(nVoice);
					elLine.firstChild.append(elVoice);
				}
				elVoice.append(sPiece);
			});
			elLine.firstChild.normalize();
			return elLine;
		}));
	}
	function clear() {
		clearTimeout(_nTimerClear);
		_aoFinal = [];
		_aoInterim = [];
		draw();
	}
	// The strip is there as long as there are captions, also while nobody talks: the picture must not jump.
	function showStrip() {
		const bShow = areShown() || isExampleShown();
		document.body.classList.toggle('captions-below', bShow && m_Settings.Get('nCaptionsPlace') === CAPTIONS_BELOW);
		document.body.classList.toggle('captions-above', bShow && m_Settings.Get('nCaptionsPlace') === CAPTIONS_ABOVE);
	}
	function applyLook() {
		const nPlace = m_Settings.Get('nCaptionsPlace');
		const nLeft = nPlace === CAPTIONS_DRAGGED ? Limit(m_Settings.Get('nCaptionsLeft'), SIDE, 1 - SIDE) : .5;
		const nTop = m_Settings.Get('nCaptionsTop');
		const nLines = m_Settings.Get('nCaptionsLines');
		_elBox.setAttribute('data-place', nPlace);
		_elBox.classList.toggle('captions-fromtop', nPlace === CAPTIONS_TOP || isStrip(nPlace) || nPlace === CAPTIONS_DRAGGED && nTop < .5);
		_elBox.style.setProperty('--left', `${nLeft * 100}%`);
		_elBox.style.setProperty('--top', `${nTop * 100}%`);
		_elBox.style.setProperty('--width', `${Math.min(WIDTH, 2 * Math.min(nLeft, 1 - nLeft)) * 100}%`);
		// The size goes with the size of the player.
		const {clientWidth, clientHeight} = NodeById('playerbox');
		// In a narrow player the bar has no room for one more button: the last ones would go out of it.
		NodeById('togglecaptions').hidden = clientWidth < 625;
		const nSize = Math.max(Math.min(clientHeight * .042, clientWidth * .026), 12) * m_Settings.Get('nCaptionsSize') / 100;
		_elBox.style.fontSize = `${nSize}px`;
		document.body.style.setProperty('--strip', `${Math.min(nSize * 1.5 * nLines, clientHeight * .4)}px`);
		_elBox.style.setProperty('--lines', nLines);
		_elBox.style.setProperty('--opacity', m_Settings.Get('nCaptionsOpacity') / 100);
		_elBox.style.fontFamily = FONTS[m_Settings.Get('sCaptionsFont')];
		draw();
	}

	// ---- Speech to text ----

	// 'available', 'missing', 'downloading', 'failed' (the download) or '' (not known yet).
	let _sModel = '';
	let _nTimerModel = 0;
	let _oSession = null;
	let _nTimerRestart = 0;
	let _nFailures = 0;
	let _bSilent = false;
	let _bWaitsForOther = false;
	// Resolves the promise that holds the lock.
	let _fnRelease = null;
	let _oWaiting = null;
	// All streams of split view but the first start muted. That is not the viewer muting them.
	let _bMutedBySplit = g_sSplitPane !== '' && g_sSplitPane !== '1';

	function isWanted() {
		const nMode = getMode();
		return SUPPORTED && _sModel === 'available' && !isEmbedded() && !document.hidden && !_elVideo.paused && _elVideo.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA
			&& (nMode === CAPTIONS_ALWAYS || nMode === CAPTIONS_MUTED && _elVideo.muted && !_bMutedBySplit);
	}
	function startSession() {
		clearTimeout(_nTimerRestart);
		if (_oSession || !_fnRelease) {
			return;
		}
		if (!isWanted()) {
			update();
			return;
		}
		// The captured sound does not depend on the volume and on mute.
		const oStream = _elVideo.captureStream ? _elVideo.captureStream() : _elVideo.mozCaptureStream();
		const oTrack = oStream.getAudioTracks()[0];
		// Only the sound is needed.
		for (const oTrackVideo of oStream.getVideoTracks()) {
			oTrackVideo.stop();
		}
		if (!oTrack) {
			++_nFailures;
			restartLater();
			return;
		}
		const oRecognition = new Recognition();
		const oSession = _oSession = { oRecognition, oStream, nStart: performance.now(), cFinal: 0, bResults: false, nTimerSilent: 0 };
		oRecognition.lang = getLanguage();
		oRecognition.processLocally = true;
		oRecognition.continuous = true;
		oRecognition.interimResults = true;
		oRecognition.addEventListener('result', AddHandlerExceptions(({results}) => {
			if (_oSession !== oSession || oSession.bStopping) {
				return;
			}
			oSession.bResults = true;
			_nFailures = 0;
			watchSilence(oSession);
			const aoOld = [ ..._aoFinal, ..._aoInterim ];
			for (; oSession.cFinal < results.length && results[oSession.cFinal].isFinal; ++oSession.cFinal) {
				_aoFinal.push(...split(results[oSession.cFinal][0].transcript));
			}
			_aoInterim = split(Array.from(results).slice(oSession.cFinal).map(oResult => oResult[0].transcript).join(' '));
			setTimes(aoOld);
			draw();
			clearTimeout(_nTimerClear);
			_nTimerClear = setTimeout(AddHandlerExceptions(clear), CLEAR_AFTER);
		}));
		oRecognition.addEventListener('error', ({error, message}) => {
			m_Log.Warn(`[Captions] Error ${error} ${message}`);
			oSession.sError = error;
		});
		oRecognition.addEventListener('end', AddHandlerExceptions(() => endSession(oSession)));
		// For example when the player loads another quality.
		oTrack.addEventListener('ended', AddHandlerExceptions(() => stopSession(oSession)));
		watchSilence(oSession);
		showStatus();
		m_Log.Notice(`[Captions] Start ${getLanguage()}`);
		try {
			oRecognition.start(oTrack);
			startVoices();
		} catch (oError) {
			m_Log.Warn(`[Captions] ${oError}`);
			oSession.sError = 'start';
			endSession(oSession);
		}
	}
	function startVoices() {
		if (!isColored() || getMode() === CAPTIONS_OFF) {
			m_Voices.close();
			_nLastVoice = 0;
		} else if (_oSession) {
			m_Voices.start(_oSession.oStream.getAudioTracks()[0], () => {
				draw();
				showStatus();
			});
		}
	}
	function watchSilence(oSession) {
		clearTimeout(oSession.nTimerSilent);
		setSilent(false);
		oSession.nTimerSilent = setTimeout(AddHandlerExceptions(() => setSilent(true)), SILENT_AFTER);
	}
	function setSilent(bSilent) {
		if (_bSilent !== bSilent) {
			_bSilent = bSilent;
			showStatus();
		}
	}
	function stopSession(oSession) {
		if (!oSession || oSession.bStopping) {
			return;
		}
		oSession.bStopping = true;
		oSession.oRecognition.abort();
		// If the browser never says that it has ended.
		setTimeout(AddHandlerExceptions(() => endSession(oSession)), 3e3);
	}
	function endSession(oSession) {
		if (_oSession !== oSession) {
			return;
		}
		m_Log.Notice('[Captions] End');
		_oSession = null;
		m_Voices.stop();
		clearTimeout(oSession.nTimerSilent);
		setSilent(false);
		showStatus();
		for (const oTrack of oSession.oStream.getTracks()) {
			oTrack.stop();
		}
		// What was not final when it ended will not come back.
		_aoFinal.push(..._aoInterim);
		_aoInterim = [];
		if (oSession.sError && oSession.sError !== 'no-speech' && !oSession.bResults && !oSession.bStopping) {
			++_nFailures;
			// The viewer may have deleted the download.
			checkModel();
		}
		if (_fnRelease && isWanted()) {
			restartLater();
		} else {
			release();
		}
	}
	function restartLater() {
		clearTimeout(_nTimerRestart);
		_nTimerRestart = setTimeout(AddHandlerExceptions(startSession), Math.min(500 * 2 ** _nFailures, 3e4));
	}
	function release() {
		clearTimeout(_nTimerRestart);
		if (_fnRelease) {
			_fnRelease();
			_fnRelease = null;
		}
	}
	// Browsers do one speech-to-text at a time, or get slow. So the players in all tabs and in split view take turns.
	function takeTurn(bSteal) {
		if (_oWaiting) {
			_oWaiting.abort();
		}
		const oWaiting = _oWaiting = new AbortController();
		setWaitsForOther(!bSteal);
		navigator.locks.request(LOCK, bSteal ? { steal: true } : { signal: oWaiting.signal }, () => new Promise(fnResolve => {
			if (_oWaiting !== oWaiting) {
				fnResolve();
				return;
			}
			_oWaiting = null;
			_fnRelease = fnResolve;
			setWaitsForOther(false);
			if (isWanted()) {
				startSession();
			} else {
				release();
			}
		})).catch(AddHandlerExceptions(oError => {
			// Another player took it, or this one gave up waiting.
			if (oError.name !== 'AbortError') {
				throw oError;
			}
			if (_oWaiting === null && _fnRelease) {
				_fnRelease = null;
				clearTimeout(_nTimerRestart);
				stopSession(_oSession);
				clear();
				update();
			}
		}));
	}
	function setWaitsForOther(bWaitsForOther) {
		if (_bWaitsForOther !== bWaitsForOther) {
			_bWaitsForOther = bWaitsForOther;
			showStatus();
		}
	}
	function update() {
		if (!_bStarted) {
			return;
		}
		if (isWanted()) {
			if (!_fnRelease && !_oWaiting) {
				takeTurn(false);
			}
			return;
		}
		if (_oWaiting) {
			const oWaiting = _oWaiting;
			_oWaiting = null;
			oWaiting.abort();
			setWaitsForOther(false);
		}
		if (_oSession) {
			stopSession(_oSession);
		} else {
			release();
		}
	}

	// ---- The download ----

	async function checkModel() {
		clearTimeout(_nTimerModel);
		if (!SUPPORTED || getMode() === CAPTIONS_OFF) {
			return;
		}
		const sLanguage = getLanguage();
		const sAvailable = await Recognition.available({
			langs: [ sLanguage ],
			processLocally: true
		}).catch(() => 'unavailable');
		if (sLanguage !== getLanguage() || _sModel === 'downloading' && _bInstalling && sAvailable !== 'available') {
			return;
		}
		m_Log.Info(`[Captions] ${sLanguage}: ${sAvailable}`);
		// Before the download Firefox may say that a language is unavailable that it can download.
		_sModel = sAvailable === 'available' || sAvailable === 'downloading' ? sAvailable : _sModel === 'failed' ? 'failed' : 'missing';
		if (_sModel === 'downloading') {
			_nTimerModel = setTimeout(AddHandlerExceptions(checkModel), 3e3);
		}
		showStatus();
		update();
	}
	let _bInstalling = false;
	let _nDownloadStarted = 0;
	let _nTimerDownload = 0;
	async function download() {
		const sLanguage = getLanguage();
		// Needs the click that led here. Firefox asks the viewer before it downloads.
		const oInstalling = Recognition.install({
			langs: [ sLanguage ],
			processLocally: true
		});
		_bInstalling = true;
		_sModel = 'downloading';
		showStatus();
		const bInstalled = await oInstalling.catch(oError => {
			m_Log.Warn(`[Captions] ${oError}`);
			return false;
		});
		_bInstalling = false;
		m_Log.Notice(`[Captions] Download of ${sLanguage}: ${bInstalled}`);
		if (sLanguage === getLanguage()) {
			_sModel = bInstalled ? 'available' : 'failed';
			_nFailures = 0;
			showStatus();
			update();
		} else {
			_sModel = '';
			checkModel();
		}
	}

	// ---- Settings ----

	// Firefox shows how far it is. Chrome neither shows nor tells it, so only that it is still going, and for how long.
	function showDownload() {
		clearTimeout(_nTimerDownload);
		const bDownloading = _sModel === 'downloading' && !isFirefox() && getMode() !== CAPTIONS_OFF;
		NodeById('captions-progress').hidden = !bDownloading;
		if (!bDownloading) {
			_nDownloadStarted = 0;
			return;
		}
		_nDownloadStarted = _nDownloadStarted || performance.now();
		const nSeconds = Math.floor((performance.now() - _nDownloadStarted) / 1e3);
		NodeById('captions-time').textContent = `${Math.floor(nSeconds / 60)}:${String(nSeconds % 60).padStart(2, '0')}`;
		_nTimerDownload = setTimeout(AddHandlerExceptions(showDownload), 1e3);
	}
	// The button in the bar tells whether this stream has captions now, and turns them on and off.
	function areShown() {
		return _sModel === 'available' && !_bWaitsForOther && !isEmbedded()
			&& (getMode() === CAPTIONS_ALWAYS || getMode() === CAPTIONS_MUTED && _elVideo.muted && !_bMutedBySplit);
	}
	function showButton() {
		document.body.classList.toggle('captionson', areShown());
		showStrip();
		NodeById('togglecaptions').title = Text(areShown() ? 'J0920' : 'J0919');
	}
	async function handleButton() {
		if (_oWaiting && isWanted()) { // split view: moves them to this stream
			takeTurn(true);
			return;
		}
		const nMode = areShown() ? CAPTIONS_OFF : CAPTIONS_ALWAYS;
		m_Settings.Change('nCaptions', nMode);
		handleChange('nCaptions');
		if (nMode === CAPTIONS_OFF) {
			return;
		}
		await checkModel();
		if (_sModel !== 'available' && getMode() !== CAPTIONS_OFF) {
			// The settings have the download, or say why there are no captions. After the click, which closes windows.
			setTimeout(AddHandlerExceptions(() => {
				NodeById('groupcaptions').click();
				m_Window.doOpen('prefs');
			}));
		}
	}
	function showStatus() {
		const bOff = getMode() === CAPTIONS_OFF;
		const sStatus = !SUPPORTED ? isFirefox() ? 'J0907' : 'J0908'
			: isEmbedded() ? 'J0909'
			: bOff ? ''
			: _sModel === 'missing' ? 'J0910'
			: _sModel === 'downloading' ? isFirefox() ? 'J0911' : 'J0912'
			: _sModel === 'failed' ? 'J0913'
			: _sModel !== 'available' ? ''
			: _bWaitsForOther ? 'J0914'
			: _bSilent ? 'J0915'
			: getMode() === CAPTIONS_MUTED && !_oSession ? 'J0916'
			: 'J0917';
		NodeById('captions-status').textContent = sStatus && Text(sStatus);
		NodeById('captions-status').hidden = !sStatus;
		NodeById('captions-download').hidden = !SUPPORTED || bOff || _sModel !== 'missing' && _sModel !== 'failed';
		NodeById('voices-status').textContent = Text('J0918');
		NodeById('voices-status').hidden = !isColored() || !m_Voices.hasFailed();
		showDownload();
		showButton();
	}
	function showSettings() {
		for (const sId of LISTS) {
			NodeById(sId).value = sId === 'sCaptionsLanguage' ? getLanguage() : m_Settings.Get(sId);
		}
		// Chosen by dragging.
		NodeById('captions-dragged').hidden = m_Settings.Get('nCaptionsPlace') !== CAPTIONS_DRAGGED;
		for (const oNumber of _aoNumbers) {
			oNumber.Update();
		}
		const bEnglish = getLanguage() === ENGLISH;
		NodeById('captions-english').classList.toggle('captions-chosen', bEnglish);
		NodeById('captions-others').classList.toggle('captions-chosen', !bEnglish);
		showStatus();
	}
	function handleChange(sName) {
		if (sName === 'nCaptions' || sName === 'sCaptionsLanguage') {
			_nFailures = 0;
			clear();
			if (sName === 'sCaptionsLanguage') {
				_sModel = _bInstalling ? 'downloading' : '';
				stopSession(_oSession);
			}
			checkModel();
			update();
		}
		if (sName === 'nCaptionsVoices' || sName === 'nCaptions') {
			startVoices();
		}
		showSettings();
		applyLook();
	}
	function showColors() {
		for (const sId of [ 'sCaptionsColor', 'sCaptionsBackground' ]) {
			NodeById(sId).value = m_Settings.Get(sId);
			// m_Look gives the color to the page.
			NodeById(sId).dispatchEvent(new Event('input', {
				bubbles: true
			}));
		}
	}
	function fillLanguages() {
		const oNames = new Intl.DisplayNames('en', {
			type: 'language',
			languageDisplay: 'standard'
		});
		const getBase = sLanguage => sLanguage.split('-')[0];
		const aoOptions = LANGUAGES.map(sLanguage => new Option(oNames.of(LANGUAGES.filter(s => getBase(s) === getBase(sLanguage)).length > 1 ? sLanguage : getBase(sLanguage)), sLanguage));
		const [ oEnglish, ...aoOthers ] = aoOptions;
		NodeById('sCaptionsLanguage').append(oEnglish, ...aoOthers.sort((oA, oB) => oA.text.localeCompare(oB.text)));
	}

	// ---- Dragging ----

	// The captions let all clicks through to the video. Only a press that moves is taken.
	let _oDrag = null;
	let _bSuppressClick = false;
	function isOverText({clientX, clientY}) {
		// The whole block, also between the lines.
		const aoRects = Array.from(_elBox.children, elLine => elLine.firstChild.getBoundingClientRect());
		return aoRects.length !== 0 && clientX >= Math.min(...aoRects.map(o => o.left)) && clientX <= Math.max(...aoRects.map(o => o.right))
			&& clientY >= aoRects[0].top && clientY <= aoRects.at(-1).bottom;
	}
	_elVideo.addEventListener('pointerdown', AddHandlerExceptions(oEvent => {
		_bSuppressClick = false;
		if (oEvent.button === LEFT_BUTTON && isOverText(oEvent)) {
			const {left, top, width, height} = _elBox.getBoundingClientRect();
			_oDrag = { nId: oEvent.pointerId, nX: oEvent.clientX, nY: oEvent.clientY, nCenterX: left + width / 2, nCenterY: top + height / 2, bMoved: false };
		}
	}));
	_elVideo.addEventListener('pointermove', AddHandlerExceptions(oEvent => {
		if (!_oDrag) {
			_elVideo.classList.toggle('captions-hover', isOverText(oEvent));
			return;
		}
		if (oEvent.pointerId !== _oDrag.nId) {
			return;
		}
		const nMoveX = oEvent.clientX - _oDrag.nX, nMoveY = oEvent.clientY - _oDrag.nY;
		if (!_oDrag.bMoved) {
			if (Math.hypot(nMoveX, nMoveY) < 5) {
				return;
			}
			_oDrag.bMoved = true;
			_elVideo.setPointerCapture(oEvent.pointerId);
		}
		const {left, top, width, height} = NodeById('playerbox').getBoundingClientRect();
		const nHalf = Math.min(_elBox.offsetHeight / height / 2, .5);
		// At the edge they go into the strip. Out of it, they have to be dragged a bit further.
		const nBar = 2.125 * Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
		const nEdge = isStrip(m_Settings.Get('nCaptionsPlace')) ? nBar + Number.parseFloat(_elBox.style.fontSize) : nBar / 2;
		const nMiddle = _oDrag.nCenterY + nMoveY - top;
		m_Settings.Change('nCaptionsPlace', nMiddle + _elBox.offsetHeight / 2 > height - nEdge ? CAPTIONS_BELOW : nMiddle - _elBox.offsetHeight / 2 < nEdge ? CAPTIONS_ABOVE : CAPTIONS_DRAGGED);
		m_Settings.Change('nCaptionsLeft', Round(Limit((_oDrag.nCenterX + nMoveX - left) / width, SIDE, 1 - SIDE), 3));
		m_Settings.Change('nCaptionsTop', Round(Limit(nMiddle / height, nHalf, 1 - nHalf), 3));
		showSettings();
		applyLook();
	}));
	for (const sEvent of [ 'pointerup', 'pointercancel' ]) {
		_elVideo.addEventListener(sEvent, () => {
			_bSuppressClick = _oDrag !== null && _oDrag.bMoved;
			_oDrag = null;
		});
	}
	window.addEventListener('click', oEvent => {
		if (_bSuppressClick) {
			_bSuppressClick = false;
			oEvent.stopPropagation();
		}
	}, true);

	// ---- Start ----

	function start() {
		_bStarted = true;
		fillLanguages();
		for (const [ sName, nStep, sId ] of [ [ 'nCaptionsSize', 10, 'captionssize' ], [ 'nCaptionsOpacity', 5, 'captionsopacity' ], [ 'nCaptionsLines', 1, 'captionslines' ] ]) {
			const oNumber = new EntryNum(sName, nStep, 0, sId);
			oNumber.AfterChange = applyLook;
			_aoNumbers.push(oNumber);
		}
		for (const sId of LISTS) {
			NodeById(sId).addEventListener('change', AddHandlerExceptions(({target}) => {
				m_Settings.Change(sId, sId.startsWith('n') ? Number(target.value) : target.value);
				handleChange(sId);
			}));
		}
		NodeById('togglecaptions').addEventListener('click', AddHandlerExceptions(handleButton));
		NodeById('captions-download').addEventListener('click', AddHandlerExceptions(download));
		NodeById('captions-standard').addEventListener('click', AddHandlerExceptions(() => {
			for (const sName of LOOKS_CAPTIONS) {
				m_Settings.Change(sName, m_Settings.GetParamsSettings(sName).vInitial);
			}
			showColors();
			showSettings();
			applyLook();
		}));
		for (const elGroup of document.querySelectorAll('input[name=groupsettings]')) {
			elGroup.addEventListener('change', AddHandlerExceptions(draw));
		}
		m_Event.AddHandler('wnd-opened-prefs', draw);
		m_Event.AddHandler('wnd-closed-prefs', draw);
		// Changed in another tab or stream of split view. That one saves it.
		chrome.storage.onChanged.addListener(AddHandlerExceptions((oChanges, sArea) => {
			for (const sName of sArea === 'local' ? NAMES : []) {
				const vValue = oChanges[sName] ? oChanges[sName].newValue ?? m_Settings.GetParamsSettings(sName).vInitial : void 0;
				if (vValue !== void 0 && vValue !== m_Settings.Get(sName) && !_oDrag) {
					m_Settings.Change(sName, vValue, true);
					if (sName === 'sCaptionsColor' || sName === 'sCaptionsBackground') {
						showColors();
					}
					handleChange(sName);
				}
			}
		}));
		for (const sEvent of [ 'playing', 'pause', 'emptied' ]) {
			_elVideo.addEventListener(sEvent, AddHandlerExceptions(update));
		}
		_elVideo.addEventListener('volumechange', AddHandlerExceptions(() => {
			_bMutedBySplit = _bMutedBySplit && _elVideo.muted;
			update();
			showButton();
			if (getMode() === CAPTIONS_MUTED && !_elVideo.muted) {
				clear();
			}
		}));
		document.addEventListener('visibilitychange', AddHandlerExceptions(update));
		// In split view: the stream that is clicked gets the captions.
		window.addEventListener('pointerdown', AddHandlerExceptions(({target}) => {
			if (_oWaiting && isWanted() && target !== NodeById('togglecaptions')) {
				takeTurn(true);
			}
		}), true);
		new ResizeObserver(AddHandlerExceptions(applyLook)).observe(NodeById('playerbox'));
		showSettings();
		applyLook();
		checkModel();
	}
	document.body.classList.toggle('captions-chromium', !isFirefox());
	m_Event.AddHandler('control-changedstate', () => {
		if (!_bStarted) {
			start();
		}
	});
})();
