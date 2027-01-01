# OmniPlayer

<img src="src/icons/128.png" width="96" alt="OmniPlayer icon">

Watch live streams from Twitch, Kick, YouTube and TikTok in one player, with one list of the channels
you follow. For Firefox and Chrome on a computer. There is also an Android app, which plays only Twitch for now.

Mozilla reviewers: the build instructions are in [BUILDING.md](BUILDING.md).

## What it does

- Plays Twitch, Kick and TikTok Live itself, and YouTube live streams through YouTube's own player.
- Lists the live channels you follow on all four sites in one Following menu.
- Shows up to four streams side by side, also from different sites.
- Has a chat that can float over the video, a sleep timer, audio only, and alerts when a channel goes live.
- Writes live captions on the picture, made on your own computer. They are off at first.
- Plays Twitch's 1440p and 4K streams where your sign-in and graphics hardware allow it.
- Swaps Twitch's ads for a low-resolution copy of the stream until the break ends. Ads on YouTube are not skipped.

It cannot play streams protected with DRM. Those are left to Twitch's own player.

## Install

| For | Download |
| --- | --- |
| Firefox | [OmniPlayer on Mozilla's add-on site](https://addons.mozilla.org/firefox/addon/omniplayer/) |
| Chrome, Edge, Brave | [OmniPlayer in the Chrome Web Store](https://chromewebstore.google.com/detail/ddgkddnmpeihlkkcmnhnilldojiannlm) |
| Android, Twitch only | [OmniPlayer 0.2.2](https://github.com/MisguidedFaun/OmniPlayer/raw/main/downloads/omniplayer-android-0.2.2.apk) |

The code here is version 1.9.0. The stores can have 1.8.0 until they have checked it.

To build the extension yourself, download this code, run `python3 build.py`, and look in the new `dist` folder.

**Firefox** (140 or newer)
1. Open [OmniPlayer on Mozilla's add-on site](https://addons.mozilla.org/firefox/addon/omniplayer/).
2. Click **Add to Firefox**.

New versions then come by themselves. If you added an earlier OmniPlayer from here, this one replaces it and your settings stay.

**Chrome** (116 or newer; also Edge, Brave and other Chromium browsers)
1. Open [OmniPlayer in the Chrome Web Store](https://chromewebstore.google.com/detail/ddgkddnmpeihlkkcmnhnilldojiannlm).
2. Click **Add to Chrome**.

New versions then come by themselves. If you loaded an earlier OmniPlayer from a folder, remove it on `chrome://extensions`.
The store version starts with its own settings.

Turn off the original Alternate Player first, because both take over Twitch channel pages.

**Android** (8.0 or newer, Twitch only)
1. Open the download on the phone.
2. If Android asks, allow your browser to install apps, then tap **Install**.

## Use

Open a live channel on twitch.tv and the player takes over. For Kick, YouTube and TikTok, open the
channel and click OmniPlayer's toolbar button, or paste its link in the Following menu. The OmniPlayer
button in Twitch's header also starts the player; right-click it for settings and the automatic start.
Sign in on each site as usual; the player uses that sign-in. Press F1 in the player for help.

## Ideas, problems and support

- Suggest a feature or report a problem on the [Issues page](https://github.com/MisguidedFaun/OmniPlayer/issues). Say which site, channel and browser it was.
- If you like OmniPlayer, you can support it at [ko-fi.com/misguidedfaun](https://ko-fi.com/misguidedfaun).

## 1440p and 4K

The original reports many of these streams as "encrypted". Most are not. Twitch packages them as
fragmented MP4, often with HEVC or AV1 video, and the original only reads MPEG-TS with H.264. This
player reads all of them. What you get depends on:

- **Sign-in.** Twitch gives the 1440p version of at least some channels only to signed-in viewers.
- **Decoding.** HEVC needs a browser and graphics hardware that can decode it. Without that, the
  player asks Twitch for H.264, usually up to 1080p60.

Broadcasts that really are encrypted are left to Twitch's own player.

## Ads

During an ad break the player drops the ad segments and plays the low-resolution stream (about 360p)
that Twitch serves for its picture-by-picture player, then returns to the chosen quality. If that
stream has an ad too, it tries the ones for Twitch's popout and embedded players. If they all have
ads, playback pauses until the break ends. Twitch changes how it delivers ads, so
this can stop working and need an update.

## Changes in this fork

- Runs in Chrome (Manifest V3) as well as Firefox.
- Truly encrypted broadcasts open in Twitch's own player instead of an error page.
- No longer sends Twitch "ad watched" events for ads that were never shown.
- Error reports are saved to a file, without playback tokens. Nothing is sent to a developer.
- The chat is always dark, unless "Dark chat" is turned off in the player's Chat settings.
- The list of followed channels that are live opens from a labelled **Following** button, with a count.
- Split view shows up to four streams, with a grid layout for three and four.
- The chat can float over the video, see-through, also in fullscreen. It can be moved and resized.
- Channel points bonuses are claimed automatically, and deleted chat messages can be read by clicking the notice. Both can be turned off in the Chat settings.
- Sleep timer: stops the stream, or all streams of split view, after the chosen time. A message then offers to watch live, to open the channel's recording on Twitch or Kick at the place where it stopped, or to play on and start the timer again.
- Split view: tabs above the chat choose whose chat to show.
- Audio only: sound without video, to save bandwidth. It stays on in that tab until turned off.
- Live alerts: the bell next to a channel in the Following menu, or next to the channel box for a channel that is offline. The browser must be running; channels are checked every minute. The list follows you to your other computers through the browser's own sync (Firefox: Settings, Sync, Add-ons; Chrome: Extensions). Firefox and Chrome do not share it with each other.
- Kick: open a channel with the toolbar button on its kick.com page, by its link in the Following menu's box, or from the Following list, which shows followed Kick channels too if you are signed in on kick.com. Split view can mix sites.
- YouTube live streams: same ways to open them as for Kick, with YouTube's chat, and the live channels you subscribe to in the Following list if you are signed in on youtube.com. YouTube's own player shows the picture, so its quality menu is used and YouTube's ads are not skipped. Statistics, audio only and clips do not work there.
- TikTok Live: same ways to open it, played by OmniPlayer itself, with qualities, audio only, split view, sleep timer and live alerts. The chat is TikTok's own page with everything but the chat hidden. Followed live channels are listed if you are signed in on tiktok.com. H.265 qualities appear only where the browser can play them.
- Raids on Twitch and hosts on Kick: a box asks whether to watch the other channel. The Playback settings can make the player follow by itself, or always stay. The player listens for them on `hermes.twitch.tv`, or on the Pusher service that Kick uses.
- When a chosen channel goes live, a visible player shows the news itself. The desktop notification comes only when no visible player can show it. “Live notifications” under Interface changes that: both, only the desktop or only the player.
- Connection trouble is told apart from a stream that is offline. A failed request no longer ends the stream: the buffer plays on and the player tries again. If the buffer runs out, it says that Twitch or Kick can't be reached. A stream that stops is called interrupted for the first 30 seconds, then offline.
- A stream that is offline gets its own screen, with the channel's name and buttons to be notified when it is live and to see who is live. The stream plays again by itself when it comes back. The moon, the Z's and the stars on it can be clicked, and an alien visits the moon and acts out small scenes by itself, such as building a house or meeting a TV crew; its ship can be clicked and dragged.
- The right-click menu opens at the pointer, and has Settings and a link to support OmniPlayer. So does the menu of the OmniPlayer button on Twitch's pages.
- Firefox: an update of the add-on waits while the player is open, so it does not stop a stream.
- A small arrow under the blue Bonus Round box above Twitch's chat folds it away and shows it again.
- Sound controls next to the volume slider: one tick evens out loud and quiet parts, and an equalizer has presets and five bands. Both are remembered for each channel. Loud moments are also softened while the sleep timer runs; a tick in its menu turns that off. Not for YouTube and DRM streams, which play in the sites' own players.
- Live captions, off at first: the browser's own speech-to-text (Web Speech API with `processLocally`, Firefox 160 and Chrome 139 or newer) writes what is said on the picture. No sound leaves the computer. The button next to "audio only" turns them on and off. Under Captions in the settings: off, always or only while the stream is muted; the spoken language; place, size, font, colors, background strength and number of lines. They can be on the picture or in a strip of their own below or above it, for which the picture gets a little smaller. They can also be dragged, to the bottom or top edge for a strip. The browser downloads a language once, after a click on "Download": in Firefox 141 MB for English and 785 MB for all others together. One stream at a time has captions; in split view, a click on a stream moves them there. Not for YouTube and DRM streams, which play in the sites' own players.
- Experimental, off at first: a color for each voice in the captions. Two small models in the extension, run by ONNX Runtime Web, guess on the computer who is talking. In tests about one word in ten had the wrong color; it is more with music or game sound, or when people interrupt each other. The color follows a second or two after the word.
- The version is at the top of the right-click menu and in the bottom left corner of the settings.
- The settings window and the help can be dragged by the bar at its top, or by any empty spot. A double click on the bar puts it back in the corner. The categories are in a column on the left. Under Colors / Themes, it has eighteen themes: Subtle, Neon, Glass, Terminal, Night, Pixel, Paper, Sunset, Sakura, Wood, Nordic Frost, Synthwave, Retro CRT, Paper and Ink, Deep Ocean, Black Fire, Christmas and Summer Flowers, each for the whole player: bars, buttons, windows and the right-click menu.
- "Slow computer" under Playback: new streams start in at most 720p, nothing moves in the player, blurred backgrounds are off and a closed chat is unloaded. The viewer's own settings come back when it is turned off. YouTube chooses the quality by itself.
- The Buffering settings are explained in short texts below them. The original's color test ("Check") is gone.
- Under Interface, the viewer chooses what a left, double, middle and right click on the video does: nothing, pause or play, mute, full screen, the menu, or the chat. Standard is as before: left does nothing, double click is full screen, middle mutes, right opens the menu.
- Chrome: before the player opens for the first time, a page says what OmniPlayer uses (your sign-in on each site, the channels you open) and who receives it, and asks you to agree. Before that nothing is read or sent. "Not now" goes to the channel's own page.
- The channel being watched is first in the Following list, marked "Watching".
- The OmniPlayer button on Twitch pages without a channel, such as the main page, opens the player with the Following list. A right click on it opens a small menu.
- The icon's colors can be chosen under Settings, Colors / Themes.
- Firefox: a copy of the settings and live alerts is kept in cookies of `omniplayer.invalid`, a host that does not exist, because Firefox erases the storage of a temporary add-on when it closes. They come back when the add-on is loaded again, unless Firefox is set to clear cookies.
- Toolbar button. Statistics tooltips are in English. The Russian translation is removed.

## Build and test

The build needs only Python 3.8 or later. [BUILDING.md](BUILDING.md) has the details, also for Mozilla reviewers.

    python3 build.py                  # dist/chrome, dist/firefox and a zip of each

Tests run the built extension in a real browser against `test/mock-twitch.mjs`. They need ffmpeg,
openssl, `npm i playwright` and permission to listen on port 443.

    test/make-media.sh
    node test/alerts-sync.mjs         # the shared list of live alerts, without a browser
    node test/run-chrome.mjs
    FIREFOX=... GECKODRIVER=... node test/run-firefox.mjs

Third-party code: `src/lib/mpegts.js` 1.8.2 (Apache-2.0, `src/lib/mpegts.LICENSE`) plays TikTok's streams.
`src/lib/voices` has ONNX Runtime Web 1.31.1 (MIT), pyannote segmentation 3.0 (MIT) and WeSpeaker CAM++ (Apache-2.0, trained on VoxCeleb, CC BY 4.0)
for the colors of the voices in the captions. License texts are in that folder, details in [BUILDING.md](BUILDING.md).

## Credits and license

OmniPlayer is a fork of [Alt Player for Twitch](https://github.com/TheStringerBell/twitch-alt-player),
which is itself a fork of [Alternate Player for Twitch.tv](https://addons.mozilla.org/firefox/addon/twitch_5/)
by Alexander Choporov (CoolCmd). Changes in this fork: OmniPlayer / MisguidedFaun.

BSD 3-Clause, see [LICENSE](LICENSE). Not affiliated with those authors, or with Twitch, Kick, YouTube or TikTok.
