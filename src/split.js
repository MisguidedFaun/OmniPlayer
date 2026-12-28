'use strict';

// Split view: two to four full players in one window and one shared chat column on the right.
// Each pane is player.html?channel=X&split=<number>; the pane tells us its channel and chat address,
// and asks us to show its chat, to add a stream or to close itself.
(() => {
	const MAX_PANES = 4;
	const elPanes = document.getElementById('panes');
	const elChatTabs = document.getElementById('chat-tabs');
	const elChats = document.getElementById('chats');
	const elAdd = document.getElementById('add');
	const params = new URLSearchParams(location.search);
	// Panes in the order they were added: {elFrame, elTab, elChat, channel, chatUrl}
	const panes = [];
	let nLastId = 0;
	let owner = null;

	function cleanChannel(value) {
		return CODE_CHANNEL.test(value || '') ? value : '';
	}
	function getPlayerUrl(channel) {
		return chrome.runtime.getURL('player.html') + (channel ? `?channel=${encodeURIComponent(channel)}` : '');
	}
	function showChat() {
		for (const pane of panes) {
			const active = pane === owner;
			pane.elFrame.classList.toggle('chat-owner', active);
			pane.elTab.setAttribute('aria-selected', active);
			if (active && pane.chatUrl && !pane.elChat) {
				pane.elChat = document.createElement('iframe');
				pane.elChat.title = 'Chat';
				elChats.append(pane.elChat);
			}
			// A chat that was opened stays loaded, so that switching back is instant and keeps its messages.
			if (pane.elChat) {
				pane.elChat.classList.toggle('active', active);
				if (pane.elChat.getAttribute('src') !== pane.chatUrl) {
					pane.elChat.src = pane.chatUrl;
				}
			}
		}
	}
	// Title, address (so that reloading keeps the streams), layout, and what the panes offer to add.
	function update() {
		const channels = panes.map(({channel}) => channel);
		document.title = channels.map(nameFromCode).join(' | ');
		history.replaceState(null, '', `?${channels.map(channel => `c=${encodeURIComponent(channel).replace(/%3A/g, ':').replace(/%40/g, '@')}`).join('&')}`);
		elPanes.dataset.count = panes.length;
		document.body.classList.toggle('many', panes.length > 2);
		elAdd.disabled = panes.length >= MAX_PANES;
		applyLayout();
		for (const {elFrame, elTab, channel} of panes) {
			elTab.textContent = nameFromCode(channel);
			elTab.title = `Show the chat of ${nameFromCode(channel)}`;
			elFrame.contentWindow.postMessage({
				tw5split: 'state',
				channels,
				canAdd: panes.length < MAX_PANES
			}, location.origin);
		}
	}
	function addPane(channel) {
		if (panes.length >= MAX_PANES || panes.some(pane => pane.channel === channel)) {
			return;
		}
		const elFrame = document.createElement('iframe');
		elFrame.className = 'pane';
		elFrame.allow = 'autoplay; fullscreen; clipboard-write';
		// The first pane has sound, the others start muted (see player.js).
		elFrame.src = `player.html?channel=${encodeURIComponent(channel)}&split=${++nLastId}`;
		const elTab = document.createElement('button');
		elTab.type = 'button';
		elTab.setAttribute('role', 'tab');
		const pane = {
			elFrame,
			elTab,
			elChat: null,
			channel,
			chatUrl: ''
		};
		panes.push(pane);
		owner = owner || pane;
		elTab.addEventListener('click', () => {
			owner = pane;
			showChat();
		});
		elPanes.append(elFrame);
		elChatTabs.append(elTab);
	}
	function closePane(pane) {
		panes.splice(panes.indexOf(pane), 1);
		if (panes.length === 1) {
			location.replace(getPlayerUrl(panes[0].channel));
			return;
		}
		pane.elFrame.remove();
		pane.elTab.remove();
		if (pane.elChat) {
			pane.elChat.remove();
		}
		if (owner === pane) {
			owner = panes[0];
			showChat();
		}
		update();
	}
	window.addEventListener('message', event => {
		if (event.origin !== location.origin || !event.data || typeof event.data.tw5split != 'string') {
			return;
		}
		const pane = panes.find(({elFrame}) => elFrame.contentWindow === event.source);
		if (!pane) {
			return;
		}
		const {tw5split: type, chatUrl} = event.data;
		const channel = cleanChannel(event.data.channel);
		if (type === 'hello') {
			if (!channel || typeof chatUrl != 'string' || !/^(?:https:\/\/(?:www\.twitch\.tv|kick\.com|www\.youtube\.com|www\.tiktok\.com)\/|about:blank$)/.test(chatUrl)) {
				return;
			}
			pane.channel = channel;
			pane.chatUrl = chatUrl;
			update();
			if (pane === owner) {
				showChat();
			}
		} else if (type === 'chat') {
			if (pane === owner && !document.body.classList.contains('chat-hidden')) {
				document.body.classList.add('chat-hidden');
			} else {
				document.body.classList.remove('chat-hidden');
				owner = pane;
				showChat();
			}
		} else if (type === 'add') {
			if (channel) {
				addPane(channel);
				update();
			}
		} else if (type === 'close') {
			closePane(pane);
		}
	});

	// Two streams: side by side or stacked. Three and four can also be a grid, which is their default.
	const LAYOUTS = [ 'side', 'stacked', 'grid' ];
	function getLayoutKey() {
		return panes.length > 2 ? 'tw5-split-layout-many' : 'tw5-split-layout';
	}
	function applyLayout() {
		let layout = params.get('layout');
		try {
			layout = layout || localStorage.getItem(getLayoutKey());
		} catch (_) {}
		if (!LAYOUTS.includes(layout) || layout === 'grid' && panes.length < 3) {
			layout = panes.length > 2 ? 'grid' : 'side';
		}
		for (const name of LAYOUTS) {
			document.body.classList.toggle(name, name === layout);
			document.getElementById(`layout-${name}`).classList.toggle('active', name === layout);
		}
	}
	for (const name of LAYOUTS) {
		document.getElementById(`layout-${name}`).addEventListener('click', () => {
			params.delete('layout');
			try {
				localStorage.setItem(getLayoutKey(), name);
			} catch (_) {}
			applyLayout();
		});
	}
	elAdd.addEventListener('click', () => {
		panes[0].elFrame.contentWindow.postMessage({
			tw5split: 'openlist'
		}, location.origin);
	});

	// left and right: addresses made by versions before 1.0.3.
	const channels = [ ...params.getAll('c'), params.get('left'), params.get('right') ].map(cleanChannel).filter(channel => channel);
	if (new Set(channels).size < 2) {
		location.replace(getPlayerUrl(channels[0]));
		return;
	}
	channels.forEach(addPane);
	update();
	showChat();
})();
