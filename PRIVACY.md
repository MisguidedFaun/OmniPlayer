# OmniPlayer privacy policy

This policy covers the OmniPlayer browser extension for Chrome and Firefox. Last changed: 1 January 2027.

OmniPlayer has no server of its own. Its developer receives no data from you.

## What OmniPlayer uses, and who receives it

- **Channels you open.** To play a stream, show its chat and list the channels you follow, OmniPlayer sends requests to the site the channel is on: Twitch, Kick, YouTube or TikTok, and the servers that deliver their video. The requests name the channel.
- **Your sign-in on those sites.** If you are signed in on one of them, OmniPlayer reads that site's sign-in cookies, or lets the browser send them, so that the site knows it is you, as on its own pages. A site's sign-in is sent only to that same site.
- **Watching on Twitch.** While you are signed in, OmniPlayer tells Twitch once a minute what you are watching, so that channel points and drops work as usual.
- **Live alerts.** If you turn on alerts, OmniPlayer asks each site about once a minute whether the channels you chose are live. In versions after 1.8.0, the list of these channels is also kept in your browser's own sync, if you are signed in to the browser and have turned on the sync of add-ons (Firefox) or extensions (Chrome). Mozilla or Google then carries the list to your other computers, under its own privacy policy. To stop that, turn off this part of the browser's sync. In Chrome, this starts only after you agree to the privacy notice that mentions it.
- **Raids and hosts.** To notice them, OmniPlayer connects to Twitch, or to Pusher, the service Kick uses for this. The connection names the channel.
- **BetterTTV and 7TV emotes.** These are off at first. If you turn them on, the channel's Twitch number is sent to betterttv.net and 7tv.io to get its emotes.
- **Live captions** (in versions after 1.7.0). These are off at first. If you turn them on, your browser turns the stream's sound into text on your computer. The sound and the text are not sent to anyone and not stored. If you click "Download", the browser gets the files for the language from its maker, Mozilla or Google. You can also turn on a color for each voice. OmniPlayer then compares the voices in the stream on your computer to guess when another person talks. It doesn't know who they are. What it remembers of the voices stays in memory and is gone when you close the player or turn the captions off; nothing is stored or sent.

These connections are encrypted (HTTPS or WSS). Each service handles the data under its own privacy policy.

## What is stored on your computer

- Your settings, the channels you chose for live alerts and those you turned off (for up to a year, so that they stay off on your other computers too), and emote lists, in the browser's storage for the extension. In versions after 1.6.0, also your sound settings for each channel, with the channel's name, and, in Chrome, whether you chose "Agree and watch" or "Not now" in the privacy notice.
- A temporary token that Twitch gives your browser, in a cookie on twitch.tv, so that the Follow button works. It lasts at most a day.
- In Firefox, a copy of your settings and live alerts in cookies for `omniplayer.invalid`, an address that does not exist, so no one receives them.
- An error report, as a file, only if you choose to save one. It is not sent to anyone.

To delete what is stored, remove the extension. In Firefox, also clear the cookies for `omniplayer.invalid`.

## What OmniPlayer does not do

It does not sell data, show ads, use analytics, or use or transfer data for anything other than playing live streams and the features described here. It does not use or transfer data to determine creditworthiness or for lending purposes.

The use of information received from Google APIs will adhere to the [Chrome Web Store User Data Policy](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq), including the Limited Use requirements.

## Questions

Ask on the [Issues page](https://github.com/MisguidedFaun/OmniPlayer/issues). It is public, so do not post private details there.
