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
- Plays Twitch's 1440p and 4K streams where your sign-in and graphics hardware allow it.
- Swaps Twitch's ads for a low-resolution copy of the stream until the break ends. Ads on YouTube are not skipped.

It cannot play streams protected with DRM. Those are left to Twitch's own player.

## Install

| For | Download |
| --- | --- |
| Firefox | [OmniPlayer 1.5.0](https://github.com/MisguidedFaun/OmniPlayer/raw/main/downloads/omniplayer-firefox-1.5.0.xpi), signed by Mozilla |
| Chrome, Edge, Brave | [OmniPlayer 1.6.0](https://github.com/MisguidedFaun/OmniPlayer/raw/main/downloads/omniplayer-chrome-1.6.0.zip) |
| Android, Twitch only | [OmniPlayer 0.2.2](https://github.com/MisguidedFaun/OmniPlayer/raw/main/downloads/omniplayer-android-0.2.2.apk) |

To build the extension yourself, download this code, run `python3 build.py`, and look in the new `dist` folder.

**Firefox** (140 or newer)
1. Download the `.xpi` file.
2. Drag it from your downloads folder into a Firefox window, then click **Add**.

New versions come from Mozilla by themselves once OmniPlayer is listed on Mozilla's add-on site. Until then, download the
next one here and add it the same way. Your settings stay.

**Chrome** (116 or newer; also Edge, Brave and other Chromium browsers)
1. Unzip the download into a folder you will keep.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and choose the folder.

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
- Sleep timer: stops the stream, or all streams of split view, after the chosen time.
- Split view: tabs above the chat choose whose chat to show.
- Audio only: sound without video, to save bandwidth. It stays on in that tab until turned off.
- Live alerts: the bell next to a channel in the Following menu, or next to the channel box for a channel that is offline. The browser must be running; channels are checked every minute.
- Kick: open a channel with the toolbar button on its kick.com page, by its link in the Following menu's box, or from the Following list, which shows followed Kick channels too if you are signed in on kick.com. Split view can mix sites.
- YouTube live streams: same ways to open them as for Kick, with YouTube's chat, and the live channels you subscribe to in the Following list if you are signed in on youtube.com. YouTube's own player shows the picture, so its quality menu is used and YouTube's ads are not skipped. Statistics, audio only and clips do not work there.
- TikTok Live: same ways to open it, played by OmniPlayer itself, with qualities, audio only, split view, sleep timer and live alerts. The chat is TikTok's own page with everything but the chat hidden. Followed live channels are listed if you are signed in on tiktok.com. H.265 qualities appear only where the browser can play them.
- Raids on Twitch and hosts on Kick: a box asks whether to watch the other channel. The Playback settings can make the player follow by itself, or always stay. The player listens for them on `hermes.twitch.tv`, or on the Pusher service that Kick uses.
- A stream that is offline gets its own screen, with the channel's name and buttons to be notified when it is live and to see who is live. The stream plays again by itself when it comes back.
- The right-click menu opens at the pointer, and has Settings and a link to support OmniPlayer. So does the menu of the OmniPlayer button on Twitch's pages.
- Firefox: an update of the add-on waits while the player is open, so it does not stop a stream.
- An X on the blue Bonus Round box above Twitch's chat hides it for good. "Hide Bonus Round banner" in the Chat settings shows it again.
- The channel being watched is first in the Following list, marked "Watching".
- The OmniPlayer button on Twitch pages without a channel, such as the main page, opens the player with the Following list. A right click on it opens a small menu.
- The icon's colors can be chosen under Settings, Colors.
- Firefox: a copy of the settings and live alerts is kept in cookies of `omniplayer.invalid`, a host that does not exist, because Firefox erases the storage of a temporary add-on when it closes. They come back when the add-on is loaded again, unless Firefox is set to clear cookies.
- Toolbar button. Statistics tooltips are in English. The Russian translation is removed.

## Build and test

The build needs only Python 3.8 or later. [BUILDING.md](BUILDING.md) has the details, also for Mozilla reviewers.

    python3 build.py                  # dist/chrome, dist/firefox and a zip of each

Tests run the built extension in a real browser against `test/mock-twitch.mjs`. They need ffmpeg,
openssl, `npm i playwright` and permission to listen on port 443.

    test/make-media.sh
    node test/run-chrome.mjs
    FIREFOX=... GECKODRIVER=... node test/run-firefox.mjs

Third-party code: `src/lib/mpegts.js` 1.8.2 (Apache-2.0, `src/lib/mpegts.LICENSE`) plays TikTok's streams.

## Credits and license

OmniPlayer is a fork of [Alt Player for Twitch](https://github.com/TheStringerBell/twitch-alt-player),
which is itself a fork of [Alternate Player for Twitch.tv](https://addons.mozilla.org/firefox/addon/twitch_5/)
by Alexander Choporov (CoolCmd). Changes in this fork: OmniPlayer / MisguidedFaun.

BSD 3-Clause, see [LICENSE](LICENSE). Not affiliated with those authors, or with Twitch, Kick, YouTube or TikTok.
