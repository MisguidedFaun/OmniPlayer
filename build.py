#!/usr/bin/env python3
"""Builds dist/chrome, dist/firefox and a zip of each from src/."""
import json, pathlib, shutil, subprocess, sys, zipfile

ROOT = pathlib.Path(__file__).resolve().parent
SRC, DIST = ROOT / 'src', ROOT / 'dist'
VERSION = (ROOT / 'VERSION').read_text().strip()

HOSTS = ['*://*.twitch.tv/*', '*://*.twitchcdn.net/*', '*://*.ttvnw.net/*', '*://*.jtvnw.net/*',
         '*://*.live-video.net/*', '*://*.akamaized.net/*', '*://*.cloudfront.net/*', '*://*.kick.com/*', '*://kick.com/*', '*://*.youtube.com/*', '*://*.tiktok.com/*',
         'https://api.betterttv.net/*', 'https://7tv.io/*']
TWITCH = 'https://www.twitch.tv/*'
TIKTOK = 'https://www.tiktok.com/*'
POPOUT = ['https://www.twitch.tv/popout/']


def content(matches, js, run_at='document_start', world=None, exclude=None):
    entry = {'matches': matches, 'js': js, 'all_frames': True, 'run_at': run_at}
    if exclude:
        entry['exclude_matches'] = exclude
    if world:
        entry['world'] = world
    return entry


COMMON = {
    'name': 'OmniPlayer for Twitch',  # in the stores and the browser's list. Everywhere else it is OmniPlayer
    'short_name': 'OmniPlayer',
    'version': VERSION,
    'description': '__MSG_M0001__',
    'default_locale': 'en',
    'content_scripts': [
        content([TWITCH, 'https://m.twitch.tv/*'], ['page-nav.js'], world='MAIN', exclude=POPOUT),
        content([TWITCH], ['page-token.js'], world='MAIN'),
        content([TWITCH], ['agreed.js', 'agree-token.js']),
        content(['https://www.twitch.tv/directory/following*'], ['page-followed.js'], world='MAIN'),
        content(['https://www.twitch.tv/directory/following*', TIKTOK], ['followedgrab.js']),
        content([TIKTOK], ['tiktok-page.js'], world='MAIN'),
        content([TWITCH, 'https://m.twitch.tv/*'], ['agreed.js', 'icon.js', 'common.js', 'content.js'], exclude=POPOUT),
        content([TWITCH], ['agreed.js', 'autoclaim.js'], run_at='document_idle', exclude=POPOUT),
        content([TWITCH], ['banners-page.js'], world='MAIN'),
        content([TWITCH], ['banners.js']),
    ],
}
PNG = {str(n): f'icons/{n}.png' for n in (16, 32, 48, 128)}
ACTION = {'default_title': 'Open this channel in OmniPlayer', 'default_icon': PNG}

MANIFESTS = {
    'chrome': {
        'manifest_version': 3, **COMMON,
        'minimum_chrome_version': '116',
        'icons': PNG,
        'action': ACTION,
        'incognito': 'split',
        'permissions': ['storage', 'cookies', 'clipboardWrite', 'alarms', 'notifications',
                        'declarativeNetRequestWithHostAccess'],
        'host_permissions': HOSTS,
        # worker.js compiles a small WebAssembly memory helper.
        'content_security_policy': {'extension_pages': "script-src 'self' 'wasm-unsafe-eval'; object-src 'self'"},
        'background': {'service_worker': 'background-chrome.js'},
        'web_accessible_resources': [{'resources': ['content.css'], 'matches': [TWITCH]}],
    },
    'firefox': {
        'manifest_version': 2, **COMMON,
        'browser_specific_settings': {'gecko': {
            'id': 'altplay-for-twitch@altplay.invalid', 'strict_min_version': '140.0',
            # Sent only to the site being watched: the viewer's sign-in there, and the channels they open.
            'data_collection_permissions': {'required': ['authenticationInfo', 'browsingActivity']}}},
        'icons': PNG,
        'browser_action': ACTION,
        'permissions': ['storage', 'cookies', 'webRequest', 'webRequestBlocking', 'clipboardWrite', 'alarms',
                        'notifications', 'menus',
                        'search', '*://omniplayer.invalid/*'] + HOSTS,  # its cookies hold the backup of the settings
        'background': {'scripts': ['agreed.js', 'sites.js', 'icon.js', 'background-common.js', 'background-firefox.js']},
        'web_accessible_resources': ['content.css'],
    },
}

shutil.rmtree(DIST, ignore_errors=True)
for browser, manifest in MANIFESTS.items():
    out = DIST / browser
    other = 'firefox' if browser == 'chrome' else 'chrome'
    shutil.copytree(SRC, out, ignore=shutil.ignore_patterns(
        f'background-{other}.js', *([] if browser == 'chrome' else ['agree.*', 'agree-gate.js'])))
    if browser == 'firefox':  # asks by itself when the add-on is installed
        for page in ('player.html', 'split.html'):
            text = (out / page).read_text()
            gate = '<script src=agreed.js></script><script src=agree-gate.js></script>'
            assert gate in text
            (out / page).write_text(text.replace(gate, ''))
    (out / 'manifest.json').write_text(json.dumps(manifest, indent='\t') + '\n')
    with zipfile.ZipFile(DIST / f'omniplayer-{browser}-{VERSION}.zip', 'w', zipfile.ZIP_DEFLATED) as z:
        for f in sorted(out.rglob('*')):
            if f.is_file():
                z.write(f, f.relative_to(out))
    print(f'dist/omniplayer-{browser}-{VERSION}.zip')

# For the maintainer: the source code that Mozilla asks for with each version, from what is committed.
if '--source' in sys.argv:
    name = f'omniplayer-source-{VERSION}-for-mozilla.zip'
    subprocess.run(['git', 'archive', '--format=zip', '-o', str(DIST / name), 'HEAD'], cwd=ROOT, check=True)
    print(f'dist/{name}')
