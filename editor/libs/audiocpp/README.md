# audio.cpp for the Forge

The Forge's audio engine (src/forge/AudioEngine.js) is [audio.cpp](https://github.com/0xShug0/audio.cpp) v0.9.8
(commit 423d43f), built with the families the Forge uses: `omnivoice`, `stable_audio`, `ace_step`.

- `web/`: the browser build (WebAssembly, 64-bit memory, WebGPU), one build for every platform and the web editor.
  Emscripten 6.0.13 (emsdk), from the audio.cpp checkout:

      source emsdk/emsdk_env.sh
      emcmake cmake -S . -B build/browser64 -DCMAKE_BUILD_TYPE=Release \
        -DAUDIOCPP_MODEL_SET=custom -DAUDIOCPP_MODELS=omnivoice,stable_audio,ace_step -DAUDIOCPP_DEPLOYMENT_BUILD=ON \
        -DENGINE_ENABLE_WEBGPU=ON -DGGML_WEBGPU_JSPI=ON -DENGINE_ENABLE_CUDA=OFF -DENGINE_ENABLE_HIP=OFF \
        -DENGINE_ENABLE_VULKAN=OFF -DENGINE_ENABLE_METAL=OFF -DENGINE_ENABLE_OPENMP=OFF -DGGML_OPENMP=OFF \
        -DENGINE_ENABLE_NATIVE_CPU=OFF -DENGINE_ENABLE_LLAMAFILE=OFF -DAUDIOCPP_BUILD_NATIVE_MODEL_MANAGER=OFF \
        -DAUDIOCPP_BUILD_SERVER_FRONTENDS=OFF -DAUDIOCPP_BUILD_C_API=OFF -DENGINE_BUILD_TESTS=OFF \
        '-DCMAKE_EXE_LINKER_FLAGS=-pthread -sPTHREAD_POOL_SIZE=navigator.hardwareConcurrency' \
        '-DCMAKE_CXX_FLAGS=-fwasm-exceptions -msimd128 -pthread -sMEMORY64=1' '-DCMAKE_C_FLAGS=-msimd128 -pthread -sMEMORY64=1'
      cmake --build build/browser64 --target audiocpp_cli -j 12

  then copy `build/browser64/bin/audiocpp_cli.{js,wasm}` here.
- `engine-<platform>.json`: the native server build for each platform (a Forge pack, downloaded on first use from
  rpgreactor.org/downloads/models/audiocpp-engine/<version>-<commit>/<platform>/). Built on GitHub: Actions › Build
  audio engine › Run workflow (`.github/workflows/build-audio-engine.yml`: Linux x64 and Windows x64 with Vulkan, macOS
  arm64 with Metal, macOS x64 on the processor). Then, on the desktop with the web server mounted:

      node editor/build-scripts/publish-audio-engine.cjs --run=<run id> --mirror=/home/doug/WebServer/home/rpgreactor/public_html/downloads/models

  which downloads the run's files, writes `engine-<platform>.json` (sizes, sha256) and copies the files to the mirror.
  The Linux engine first mirrored (built on the desktop) needs glibc 2.43; the workflow's, built on Ubuntu 22.04, 2.35.
- `music-*-files.json`, `voice-*-files.json`: the model packs (GGUF from huggingface.co/audio-cpp/audio.cpp-gguf at a
  pinned revision, mirrored on rpgreactor.org).

Measured on the desktop's RTX 5070: native (Vulkan) OmniVoice 0.9 s a line, Stable Audio 3 Small 30 s of music in
0.7 s; browser (WebGPU) 7.3 s and 6.6 s.
