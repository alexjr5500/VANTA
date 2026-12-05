# V-Ai Android on-device migration

Decision: prioritize device-local inference, not a Railway-hosted model. The earlier self-hosted adapter is preserved on archive/vai-private-server-prototype and is not required for this implementation. No backend environment or paid services are needed for native inference.

## Stage A — model setup (this change)
- Debug-only native launcher entry, isolated from the production WebView. It does not receive account credentials, prompts or history from the website.
- Official Qwen3-0.6B Q8_0 GGUF, Apache-2.0, 639 MB, pinned revision 23749fefcc72300e3a2ad315e1317431b06b590a, SHA-256 9465e63a22add5354d9bb4b99e90117043c7124007664907259bd16d043bb031. Source: https://huggingface.co/Qwen/Qwen3-0.6B-GGUF/blob/23749fefcc72300e3a2ad315e1317431b06b590a/Qwen3-0.6B-Q8_0.gguf .
- User explicitly downloads in browser and imports with Android's document picker. No automatic cellular download; no model bundled into APK. Only the pinned hash can be installed. Uses private no-backup directory, bounded size, storage check, temporary file and cleanup, off-main-thread I/O, removal. Initial ARM64 and RAM gate is a conservative development filter, not proof of compatibility.
- Debug-only scope; no public chat or production APK change. No inference library is currently linked, and no model has been executed by this PR.

## Stage B — native engine
Review and pin a specific upstream llama.cpp revision and its license; integrate its Android NDK/JNI engine with no HTTP server and no cloud API. Validate ABI, 16 KB page-size alignment, model parsing, CPU instruction compatibility, context size and memory pressure. Use synthetic prompt smoke tests before exposing user text. Integrate on-device moderation with a separately validated compatible model and fail closed. Retain existing account/consent gates, and design an explicit native offline consent policy before connecting the UI. Restrict any future WebView bridge to exact trusted origin/main frame, with lifecycle cancellation; never forward native prompts to backend fallback. Avoid persistent chat storage until isolation, erasure and encryption are implemented.

## Acceptance
CI: compile debug Kotlin/resources, retain existing release build and signing checks. On a physical test device, verify model download/import, invalid checksum, cancellation, insufficient storage, unsupported ABI/RAM, delete and re-import; confirm no model in release package. Stage B must compile and run real local generation with network disabled, validate moderation and quantify latency, RAM and thermal behavior. No public release until those checks pass. 


## Stage B implementation: internal native smoke engine
The opt-in build now uses llama.cpp b6500, pinned commit a7a98e0fffed794396b3fbad4dcdbbc184963645 (https://github.com/ggml-org/llama.cpp/commit/a7a98e0fffed794396b3fbad4dcdbbc184963645), NDK 28.2.13676358 and CMake 3.22.1. This is a development baseline, not a security-reviewed release pin. Static CPU-only native library, no server, RPC, curl, dynamic backend loading or OpenMP; ARM64 only; 512-token context, two threads, fixed synthetic question, maximum 32 generated tokens, 90-second cooperative inference deadline, quiet logging and resource cleanup. The model is reverified while holding the store lock before use. The engine has no user prompt API.

Build: from android/, run `gradle -PvaiNativePrototype=true assembleDebug`. This property disables release variants. Default production builds do not include the native engine or setup activity. CI separately assembles the internal APK, verifies ARM64/16 KB ELF alignment and absence of bundled GGUF files. The CI artifact is internal only and is not a production APK.

Physical smoke: install the internal prototype, import the approved model, disable Wi-Fi and mobile data, tap Run offline inference test. Expect a real model-generated answer of 4 and elapsed time, not a canned result. Network status is checked before and after; airplane mode is recommended for the entire run. Record device ABI, RAM, model import status, latency, and battery/thermal observations. No physical execution or safety classifier validation is established by compilation alone. Public chat, user prompts, offline consent and moderation remain gated.
