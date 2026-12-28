# Build instructions for Mozilla reviewers

These steps create an exact copy of the uploaded Firefox add-on, OmniPlayer. Its version is in the file `VERSION`.

## Requirements

- Operating system: Linux, macOS or Windows. The submitted version was built on Linux.
- Python 3.8 or later, from <https://www.python.org/downloads/>. On Debian or Ubuntu: `sudo apt install python3`.
- Nothing else. The build uses only Python's standard library. Node and npm are not needed, and nothing is downloaded.

## Steps

1. Unzip this source code and open a terminal in the folder that contains `build.py`.
2. Run `python3 build.py` (on Windows: `py build.py`).
3. The add-on is in `dist/firefox`, and the same files are zipped as `dist/omniplayer-firefox-<version>.zip`.

`build.py` is the whole build script. It copies `src/`, writes `manifest.json` and makes the zip. It does not minify or combine any code. The files inside the zip match the uploaded add-on; the zip's own timestamps can differ.

## Files that are not plain source

- `src/lib/mpegts.js` is the minified release of mpegts.js 1.8.2 from npm (`package/dist/mpegts.js`), unchanged except that its source map comment is removed. Source: <https://github.com/xqq/mpegts.js>
- `src/wasm.wasm` is compiled from `src/sources/wasm.wat`. The build uses the compiled file as it is. To check it, install WABT 1.0.39 from <https://github.com/WebAssembly/wabt/releases> and run `wat2wasm src/sources/wasm.wat --output check.wasm`. The result is identical to `src/wasm.wasm`.
