'use strict';

// The player without a channel, opened by the button on Twitch's pages that are not a channel's. It shows
// the Following list to choose from, or the settings if they were asked for. It has the interface of m_TwitchSite in player.js, as far as the
// player uses it with bEmbedded.
const m_NoChannel = {
	bEmbedded: true,
	getCodeChannel: () => '',
	GetUrlChannel: () => 'https://www.twitch.tv/',
	GetUrlPanelChat: () => 'about:blank',
	openChat: () => 'about:blank',
	closeChat() {},
	BeginCollectMetadataBroadcast() {},
	FinishCollectMetadataBroadcast() {},
	ChangeSubscriptionViewerByChannel() {},
	GetUrlRecordsForCurrentPosition: () => '',
	CreateClip() {},
	ApplyVolume() {},
	pause() {},
	play() {},
	start() {
		m_Control.ChangeState(STATE_STOPPED);
		m_Window.doOpen(location.hash === '#settings' ? 'prefs' : 'followed');
	},
	launch() {
		document.body.classList.add('nochannel');
		// For the list of followed channels.
		return m_TwitchSite.readViewer();
	}
};
