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

- `src/lib/mpegts.js` is the unmodified minified release of mpegts.js 1.8.2 from npm (`package/dist/mpegts.js`). Source: <https://github.com/xqq/mpegts.js>
- `src/wasm.wasm` is compiled from `src/sources/wasm.wat`. The build uses the compiled file as it is. To check it, install WABT 1.0.39 from <https://github.com/WebAssembly/wabt/releases> and run `wat2wasm src/sources/wasm.wat --output check.wasm`. The result is identical to `src/wasm.wasm`.

### `src/lib/voices`: colors for the voices in the captions

`src/voices-worker.js` runs two small models on the viewer's computer. Everything they need is in the add-on; nothing is downloaded. The license texts are in the same folder.

Unmodified files of ONNX Runtime Web 1.31.1 (MIT) from npm, <https://registry.npmjs.org/onnxruntime-web/-/onnxruntime-web-1.31.1.tgz>, folder `package/dist`. Source: <https://github.com/microsoft/onnxruntime/tree/v1.31.1>

- `ort.wasm.min.js`, SHA-256 `b8a78c408c40da65fdc8ba0846f7b2948e92a4c6d6b23cc8e4165e428ad95443`
- `ort-wasm-simd-threaded.mjs`, SHA-256 `30ed0b5cd1182ede931fea448afb567d4dc705ec957af09f108a2be5f770dac3`
- `ort-wasm-simd-threaded.wasm`, SHA-256 `4b884c203b0fa48d057be3332c65513ff85aa3c5bddd6946acc0fab7ecda001d`

Models. They are data, not code. Their large weights are stored as 8-bit numbers, which makes the add-on 25 MB smaller; `tools/voices/shrink.py` does that and changes nothing else.

- `who.onnx` says when up to three people talk: pyannote segmentation 3.0 (MIT). Official file: <https://huggingface.co/onnx-community/pyannote-segmentation-3.0/resolve/733a93b6473d019a773298e08cefa686894b1854/onnx/model.onnx>, SHA-256 `057ee564753071c0b09b5b611648b50ac188d50846bff5f01e9f7bbf1591ea25`. After the script: `1120a174e9b51652cf33c4ce9b2719865f09f0ba4bedf54ec1fb4a3a2ef8846d`
- `voice.onnx` turns a voice into numbers that can be compared: WeSpeaker CAM++ LM (Apache-2.0; trained on VoxCeleb, CC BY 4.0). Official file: <https://huggingface.co/Wespeaker/wespeaker-voxceleb-campplus-LM/resolve/c5e01c6fcffcce160861e7e79782828320192b5c/voxceleb_CAM++_LM.onnx>, SHA-256 `1068e4ac3a76bb9c769e6816ef30bf89363f6e966f1d938210cb8ed4038f8e93`. After the script: `897dba009806c32e6b939dfff218bedf91fa18da142e3fa254bd134a56fcc359`

As with `src/wasm.wasm`, the build itself uses the finished files and never runs this script. To check them, download the two official files and run:

    pip install onnx==1.24.0 numpy==2.6.0
    python3 tools/voices/shrink.py model.onnx who.onnx
    python3 tools/voices/shrink.py voxceleb_CAM++_LM.onnx voice.onnx

The results are identical to the files in `src/lib/voices`.
