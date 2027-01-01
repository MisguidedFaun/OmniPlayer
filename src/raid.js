'use strict';

// Raids (Kick calls them hosts): when the streamer sends the viewers to another channel, asks whether to go
// along, or goes along, or stays (setting nFollowRaid). Both sites announce it on the web socket that their
// own pages use.
(() => {
	const RECONNECT_AFTER_MIN = 5e3;
	const RECONNECT_AFTER_MAX = 5 * 60e3;
	const KEEPALIVE_DEFAULT = 30;
	const LOAD_NOT_LONGER = 2e4;
	// The question goes away by itself, unless the stream is offline.
	const HIDE_AFTER = 2 * 60e3;
	// Kick announces a host once, and its site then waits some seconds, so that the viewer can refuse.
	const FOLLOW_HOST_AFTER = 1e4;
	const DECLINED_FOR = 10 * 60e3;
	let _sIdChannel = '';
	let _oSocket = null;
	let _nReconnectAfter = RECONNECT_AFTER_MIN;
	let _nTimerReconnect = 0;
	let _nTimerSilence = 0;
	let _nTimerHide = 0;
	let _nTimerFollow = 0;
	// {sId, sCode, sName, sAvatar, bStarted}
	let _oRaid = null;
	let _sIdDeclined = '';
	let _nDeclinedUntil = 0;
	let _asSplitChannels = [];

	// Announces a raid while the streamer prepares it (raid_update_v2) and twice when it starts (raid_go_v2).
	const TWITCH = {
		sTitle: 'J0787',
		sStarted: 'J0792',
		getAddress: () => Promise.resolve('wss://hermes.twitch.tv/v1?clientId=kimne78kx3ncx6brgo4mv6wki5h1ko'),
		// Returns the greeting's keepalive in seconds, if this message is the greeting.
		handle(oMessage, oConnection) {
			if (oMessage.type === 'welcome') {
				oConnection.send({
					type: 'subscribe',
					id: crypto.randomUUID(),
					timestamp: new Date().toISOString(),
					subscribe: {
						id: crypto.randomUUID(),
						type: 'pubsub',
						pubsub: {
							topic: `raid.${_sIdChannel}`
						}
					}
				});
				return chain(oMessage, 'welcome', 'keepaliveSec') || KEEPALIVE_DEFAULT;
			}
			if (oMessage.type === 'reconnect') {
				oConnection.reconnect('asked by the server');
			} else if (oMessage.type === 'notification') {
				this.handleEvent(JSON.parse(oMessage.notification.pubsub));
			}
		},
		handleEvent({type, raid}) {
			if (!raid || String(raid.source_id) !== _sIdChannel) {
				return;
			}
			if (type === 'raid_cancel_v2' || type === 'raid_cancel') {
				if (_oRaid && _oRaid.sId === raid.id) {
					hide();
				}
			} else if (type === 'raid_update_v2' || type === 'raid_go_v2') {
				handleRaid({
					sId: raid.id,
					sCode: raid.target_login,
					sName: raid.target_display_name || raid.target_login,
					sAvatar: String(raid.target_profile_image || '').replace('%s', '70x70'),
					bStarted: type === 'raid_go_v2'
				}, 0);
			}
		}
	};
	// Kick uses the service Pusher, and says which key to use with it.
	const KICK = {
		sTitle: 'J0793',
		sStarted: 'J0794',
		getAddress: () => fetch('https://web.kick.com/api/v1/realtime/connection', {
			method: 'POST',
			headers: {
				Accept: 'application/json',
				'Content-Type': 'application/json',
				'x-app-platform': 'web'
			},
			body: JSON.stringify({
				client: {
					id: crypto.randomUUID(),
					type: 'web'
				},
				capabilities: {
					accepted_providers: [ {
						provider: 'pusher'
					} ]
				}
			}),
			signal: AbortSignal.timeout(LOAD_NOT_LONGER)
		}).then(oResponse => oResponse.json()).then(oAnswer => {
			const oPusher = (chain(oAnswer, 'data', 'connections') || []).find(({provider}) => provider === 'pusher');
			const sKey = chain(oPusher, 'credentials', 'app_key');
			const sCluster = chain(oPusher, 'credentials', 'cluster');
			if (!IsNonEmptyString(sKey) || !/^\w+$/.test(sKey) || !IsNonEmptyString(sCluster) || !/^[\w-]+$/.test(sCluster)) {
				throw new Error('Unknown answer');
			}
			return `wss://ws-${sCluster}.pusher.com/app/${sKey}?protocol=7&client=js&version=8.4.0&flash=false`;
		}),
		ping: {
			event: 'pusher:ping',
			data: {}
		},
		handle({event, data}, oConnection) {
			if (event === 'pusher:connection_established') {
				oConnection.send({
					event: 'pusher:subscribe',
					data: {
						auth: '',
						channel: `channel.${_sIdChannel}`
					}
				});
				return JSON.parse(data).activity_timeout || KEEPALIVE_DEFAULT;
			}
			if (event === 'pusher:ping') {
				oConnection.send({
					event: 'pusher:pong',
					data: {}
				});
			} else if (event === 'App\\Events\\ChatMoveToSupportedChannelEvent') {
				const {hosted} = JSON.parse(data);
				const sCode = KICK_PREFIX + String(hosted.slug).toLowerCase();
				if (sCode !== m_Twitch.getCodeChannel()) {
					handleRaid({
						sId: sCode,
						sCode,
						sName: String(hosted.username || hosted.slug),
						sAvatar: String(hosted.profile_pic || ''),
						bStarted: true
					}, FOLLOW_HOST_AFTER);
				}
			}
		}
	};
	const _oSite = g_sCodeInUrl.startsWith(KICK_PREFIX) ? KICK : TWITCH;

	function connectLater(sReason) {
		m_Log.Info(`[Raid] Disconnected: ${sReason}`);
		_nTimerReconnect = setTimeout(AddHandlerExceptions(connect), _nReconnectAfter);
		_nReconnectAfter = Math.min(_nReconnectAfter * 2, RECONNECT_AFTER_MAX);
	}
	function connect() {
		_nTimerReconnect = 0;
		_oSite.getAddress().then(AddHandlerExceptions(open), vReason => connectLater(String(vReason)));
	}
	function open(sAddress) {
		const oSocket = new WebSocket(sAddress);
		let nKeepalive = KEEPALIVE_DEFAULT;
		_oSocket = oSocket;
		const oConnection = {
			send(oMessage) {
				oSocket.send(JSON.stringify(oMessage));
			},
			reconnect(sReason) {
				if (_oSocket === oSocket) {
					_oSocket = null;
					clearTimeout(_nTimerSilence);
					oSocket.close();
					connectLater(sReason);
				}
			}
		};
		// Twitch says regularly that it is there. Pusher has to be asked.
		const waitForMessage = (bAsked = false) => {
			clearTimeout(_nTimerSilence);
			_nTimerSilence = setTimeout(() => {
				if (_oSite.ping && !bAsked && oSocket.readyState === WebSocket.OPEN) {
					oConnection.send(_oSite.ping);
					waitForMessage(true);
				} else {
					oConnection.reconnect('silence');
				}
			}, (_oSite.ping ? bAsked ? KEEPALIVE_DEFAULT : nKeepalive : nKeepalive * 2) * 1e3);
		};
		waitForMessage();
		oSocket.addEventListener('close', ({code}) => oConnection.reconnect(`code ${code}`));
		oSocket.addEventListener('message', ({data}) => {
			if (_oSocket !== oSocket) {
				return;
			}
			try {
				const nGreeting = _oSite.handle(JSON.parse(data), oConnection);
				if (nGreeting) {
					nKeepalive = nGreeting;
					_nReconnectAfter = RECONNECT_AFTER_MIN;
				}
			} catch (oError) {
				// The stream must not stop because the site changed its announcements.
				m_Log.Warn(`[Raid] Unknown message. ${oError}`);
			}
			if (_oSocket === oSocket) {
				waitForMessage();
			}
		});
	}
	function handleRaid(oRaid, nFollowAfter) {
		const nChoice = m_Settings.Get('nFollowRaid');
		if (!CODE_CHANNEL.test(oRaid.sCode) || nChoice === RAID_STAY || oRaid.sId === _sIdDeclined && performance.now() < _nDeclinedUntil) {
			return;
		}
		// Already next to this one in split view.
		if (_asSplitChannels.includes(oRaid.sCode)) {
			return;
		}
		const bKnown = _oRaid !== null && _oRaid.sId === oRaid.sId;
		if (bKnown && _oRaid.bStarted) {
			return;
		}
		if (!bKnown) {
			m_Log.Notice(`[Raid] To ${oRaid.sCode}`);
		}
		clearTimeout(_nTimerFollow);
		_oRaid = oRaid;
		const bFollow = nChoice === RAID_FOLLOW && canFollow();
		if (bFollow && oRaid.bStarted) {
			if (nFollowAfter === 0) {
				go();
				return;
			}
			_nTimerFollow = setTimeout(AddHandlerExceptions(() => {
				if (canFollow()) {
					go();
				}
			}), nFollowAfter);
		}
		show(bFollow);
	}
	// Someone who stopped the stream or is watching a replay is asked instead.
	function canFollow() {
		return m_Control.GetState() !== STATE_STOPPED && m_Control.GetState() !== STATE_REPLAY;
	}
	function show(bFollow) {
		const setName = (sIdNode, sCodeMessage) => {
			NodeById(sIdNode).textContent = Text(sCodeMessage).replace('%', () => _oRaid.sName);
		};
		setName('raid-title', _oSite.sTitle);
		setName('raid-go', 'J0791');
		NodeById('raid-text').textContent = Text(_oRaid.bStarted ? bFollow ? 'J0795' : _oSite.sStarted : bFollow ? 'J0789' : 'J0788');
		const elAvatar = NodeById('raid-avatar');
		if (!/^https:\/\//.test(_oRaid.sAvatar)) {
			elAvatar.removeAttribute('src');
		} else if (elAvatar.src !== _oRaid.sAvatar) {
			elAvatar.src = _oRaid.sAvatar;
		}
		NodeById('raid').hidden = false;
		clearTimeout(_nTimerHide);
		_nTimerHide = setTimeout(AddHandlerExceptions(() => {
			if (m_Control.GetState() !== STATE_FINISHING_BROADCAST) {
				hide();
			}
		}), HIDE_AFTER);
	}
	function hide() {
		clearTimeout(_nTimerHide);
		clearTimeout(_nTimerFollow);
		_oRaid = null;
		NodeById('raid').hidden = true;
	}
	function go() {
		location.href = GetUrlOurPlayer(_oRaid.sCode) + (g_sSplitPane ? `&split=${g_sSplitPane}` : '');
	}
	NodeById('raid-go').addEventListener('click', AddHandlerExceptions(go));
	NodeById('raid-stay').addEventListener('click', AddHandlerExceptions(() => {
		_sIdDeclined = _oRaid.sId;
		_nDeclinedUntil = performance.now() + DECLINED_FOR;
		hide();
	}));
	// Its height depends on the theme and on how many lines it takes.
	new ResizeObserver(() => {
		document.body.style.setProperty('--raid', `${NodeById('raid').offsetHeight}px`);
	}).observe(NodeById('raid'));
	if (g_sSplitPane) {
		window.addEventListener('message', AddHandlerExceptions(oEvent => {
			if (oEvent.origin === location.origin && oEvent.source === window.parent && oEvent.data && oEvent.data.tw5split === 'state') {
				_asSplitChannels = oEvent.data.channels;
			}
		}));
	}
	// Firefox can keep a page that was left, with its connection.
	window.addEventListener('pagehide', () => {
		if (_oSocket) {
			_oSocket.close();
		}
	});
	// A raid often comes when the stream stops, so a lost connection doesn't wait for its turn then.
	m_Event.AddHandler('control-changedstate', nState => {
		if (nState === STATE_FINISHING_BROADCAST && _nTimerReconnect) {
			clearTimeout(_nTimerReconnect);
			_nReconnectAfter = RECONNECT_AFTER_MIN;
			connect();
		}
	});
	m_Event.AddHandler('twitch-receivedidchannel', sIdChannel => {
		_sIdChannel = sIdChannel;
		connect();
	});
})();
