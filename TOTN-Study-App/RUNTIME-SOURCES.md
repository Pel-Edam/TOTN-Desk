# TOTN Desk — source and scope record

## Current identity and authorized scope

- For the 2026-12-18 identity pass, the working scope is `identity=totn-desk`, `surface-copy=all`, and `model-scope=local-library`, responding to the request to change visuals, wording, and documentation. The earlier authorization and explicit design-reference record is preserved as a historical record (not part of this app folder); it is historical evidence, not a claim of endorsement.
- The active source is the app folder `TOTN-Study-App`: a warm paper-and-ink workspace with persistent Ink pages, a reading Guide, and a local GGUF Library.
- Inference is restricted to the active local library model. The protected Qwen3 4B file is a default candidate, not an exact-one-GGUF restriction. Downloaded and imported alternatives are allowed after their file checks and explicit loading.
- Launchers delegate to the Node runtime manager. They must not start a competing fixed-4B llama-server.
- A 30-file pre-redesign backup was kept at the local-only path `../TOTN-main-app-source-backup-before-jan-study-redesign`. It is not tracked in the repo and may not be present on disk. Earlier AI-only and 4B backups remain historical evidence and were not edited.
- Original model and runtime download archives are not part of this app folder.

## Protected default model

- File: `models/Qwen_Qwen3-4B-Instruct-2507-Q4_K_M.gguf`
- Size: `2,497,280,736` bytes
- SHA-256: `2fde00ce69dd4899c70d020845e2638353015bba0fdf161b3eb965f2bca4464e`
- Community GGUF source: https://huggingface.co/bartowski/Qwen_Qwen3-4B-Instruct-2507-GGUF
- Original model: https://huggingface.co/Qwen/Qwen3-4B-Instruct-2507
- Original model license: Apache 2.0; see `licenses/QWEN-LICENSE.txt`.
- The community quantization and every alternative model require separate license, architecture, quality, and redistribution review. A recorded import hash proves file integrity, not publisher authenticity or compatibility.

## Bundled OCR model (restored)

The Qwen2-VL 2B OCR model and its image-reader file are bundled again. Main file: `models/Qwen2-VL-2B-Instruct-Q4_K_M.gguf` (986,046,944 bytes, SHA-256 `5745685d2e607a82a0696c1118e56a2a1ae0901da450fd9cd4f161c6b62867d7`). Image-reader file: `models/mmproj-Qwen2-VL-2B-Instruct-Q8_0.gguf` (709,883,360 bytes, SHA-256 `a0ad91f00a7a80dcf84d719a61b00ee2e07b71794f4ee2dfa81a254621a8c418`). The full installer bundles both via the `ocr` component (about 1.6 GB). Qwen2.5-VL 3B remains the recommended Library download for reading pictures.

## Native multimodal model option (recommended, not bundled)

- Recommended model: Qwen2.5-VL-3B-Instruct. One model reads text and pictures. Load it as the active model in Library, and Ink uses it for both text and pictures; the second image engine is then not needed.
- GGUF repository: https://huggingface.co/ggml-org/Qwen2.5-VL-3B-Instruct-GGUF
- Main file: `Qwen2.5-VL-3B-Instruct-Q4_K_M.gguf`, `1,929,901,056` bytes, SHA-256 `d02fe9b69ad8cadbbd228e387667af66612c44bed29ffc8eb1e7caf9ac486c12`
- Image-reader (mmproj) file: `mmproj-Qwen2.5-VL-3B-Instruct-Q8_0.gguf`, `844,757,728` bytes, SHA-256 `980c9b2f78c04e6cff93d277ada09e768394f112d75db3b4e9dea8a69f9fb904`
- Total: `2,774,658,784` bytes (about 2.8 GB). Context: 32,768 tokens.
- Original model: https://huggingface.co/Qwen/Qwen2.5-VL-3B-Instruct
- Licence: Qwen Research License Agreement, non-commercial use only. Text and source record: `licenses/Qwen2.5-VL-3B-LICENSE.txt`; original licence: https://huggingface.co/Qwen/Qwen2.5-VL-3B-Instruct/blob/main/LICENSE
- Why this one: the bundled engine, llama.cpp b13728 (released 2026-12-27), lists `ggml-org/Qwen2.5-VL-3B-Instruct-GGUF` in its multimodal docs. It is small enough for a CPU-only 8 GB PC and scores well on printed pages, tables, charts, and diagrams (DocVQA 93.9, InfoVQA 77.1, MathVista 62.3 in the model card). It is offered as a Library link and download, not bundled in either installer, because of its licence and its size.
- Size and SHA-256 values were read from the Hugging Face repository tree API (LFS metadata) on 2026-12-26. Hugging Face transfer was about 0.1 MB/s, so the download was switched to the ModelScope mirror. On 2026-12-27, TOTN's own mirror download path was tested against the live ModelScope service: a 752,880,160-byte GGUF downloaded to completion, was verified (size and SHA-256), and was registered in the library. Cancel and resume were also tested: the partial file and source metadata survived a cancel and the resumed download continued from the partial file without restarting from zero. The Qwen2.5-VL 3B download (main plus mmproj) completed on 2026-12-27: both files were verified (size and SHA-256) and registered in the library. The model was activated with vision: true and tested with images. Speed, RAM, and OCR accuracy were measured on 2026-12-27 (see INTEGRATION-STATUS.md). The single-model multimodal path was checked with Qwen2.5-VL 3B loaded as the active model: it reported `vision: true` with its image-reader file, `/api/study/ai/general-chat` returned 200 (`Hello.`), and `/api/study/ai/image` (task `ocr`) returned 200 (`Hello, world!`).
- Compatibility: Qwen3-VL support in llama.cpp landed in b6887 (2025-10-30, PR #16780). TOTN upgraded the bundled engine from b6096 to b13728 on 2026-12-27, so Qwen3-VL GGUF models can load with this build.
- Other native multimodal options supported by the bundled engine: Qwen2.5-VL-7B-Instruct (Apache 2.0; `Qwen2.5-VL-7B-Instruct-Q4_K_M.gguf` `4,683,072,032` bytes, SHA-256 `9258bf05b12686d097ff3b6b18d968ab393649780aa2b3cd67fec43d50554392`; `mmproj-Qwen2.5-VL-7B-Instruct-Q8_0.gguf` `853,119,712` bytes, SHA-256 `2ddb555391bae966e412deab9e07b58afa18bcc06930ba0f1c78a3695ab9e506`), Gemma 3 4B IT (Gemma licence, Hugging Face gate; `gemma-3-4b-it-Q4_K_M.gguf` `2,489,757,856` bytes, SHA-256 `882e8d2db44dc554fb0ea5077cb7e4bc49e7342a1f0da57901c0802ea21a0863`; `mmproj-model-f16.gguf` `851,251,104` bytes, SHA-256 `8c0fb064b019a6972856aaae2c7e4792858af3ca4561be2dbf649123ba6c40cb`), and InternVL3-2B-Instruct (Apache 2.0; `InternVL3-2B-Instruct-Q4_K_M.gguf` `1,116,758,816` bytes, SHA-256 `dc36eddc05ff1db5e11e0aa38efe7a5063b045aa5350c3b1a2510f3ff9107179`; `mmproj-InternVL3-2B-Instruct-Q8_0.gguf` `337,012,000` bytes, SHA-256 `a91c525291f65b0469f82544e82f202c4df1c093268f0ce27deec10664078a0c`).

## Image generation (external tool, bundled in the installers)

TOTN's bundled AI engine cannot make images. For CPU image generation, TOTN uses
Stable Diffusion 1.5 with the separate stable-diffusion.cpp program:
https://huggingface.co/second-state/stable-diffusion-v1-5-GGUF and
https://github.com/leejet/stable-diffusion.cpp. The stable-diffusion.cpp CPU x64
files (master-1307-0a45f1e, including `sd-cli.exe` and its DLLs) are bundled in
the `image-tool/` folder of both installers (about 53 MB). The Stable Diffusion
1.5 model file `stable-diffusion-v1-5-pruned-emaonly-Q8_0.gguf` (`1,763,578,176`
bytes, SHA-256
`d0555243938c62faeefb4ac93f6c7a053ad373a4290c5256bce229aeb193bf94`, CreativeML
OpenRAIL-M licence) is bundled in the full installer via the `image` component
and installs to `models/hub/second-state/stable-diffusion-v1-5-GGUF/`; the
app-only installer does not include it. The app-only installer can download the
same model from the Image tool through the local download manager: the expected
size and SHA-256 are fixed to the reviewed values above, with the same GGUF
header, exact-size, and final SHA-256 checks. The downloaded file goes to the
same folder and is not added to the chat model library. The Library help text in `study.html`,
`How to use.txt`, and `README.md` now say the full installer includes the
model.

## Release installers

- App-only installer: `release-apponly/TOTN-Desk-Setup-1.0.0.exe`, `66,804,957` bytes (about 64 MB), SHA-256 `4e17bdf3f8deb34e1c80c54a3c24769bf7e8acbc2c7a9c7ffa7ee149479fa6a9`. `README.md`, `TOTN-Study-App/README.md`, `RELEASE-NOTES.md`, `RUNTIME-SOURCES.md`, and `site/index.html` record this hash; `update-release-hashes.mjs` rewrites those app-only hash lines. Upload this file to replace the GitHub Release `v1.0.0` asset so the published download matches this hash.
- Full installer: `release/TOTN-Desk-Setup-1.0.0.exe` plus its disk-span files (`TOTN-Desk-Setup-1.0.0-1.bin`, `-2.bin`, `-3.bin`), total `6,242,264,928` bytes (about 6.2 GB). `TOTN-Desk-Setup-1.0.0.exe` is `2,059,770` bytes, SHA-256 `af27c261af4797b950829f0b765c5d01397a8f53e230df088061fb1a07911166`; `-1.bin` is `2,145,423,872` bytes, SHA-256 `4e112ec60fc073ad369d663c502ae6f9fdd324d361556e5c935e590eb469ad7c`; `-2.bin` is `2,147,483,648` bytes, SHA-256 `a9a2f3a2c042c156a44d44615adb8cdd67d84a7f4d3d0b33b6a8e48be9e5df51`; `-3.bin` is `1,947,297,638` bytes, SHA-256 `e969c55891244dbb06fe4ef1b9045bd120bd04add9d5ae6cde975435de1a4010`. It contains the Qwen3 4B model, the Qwen2-VL 2B OCR files (see the OCR note above), and the Stable Diffusion 1.5 model (`image` component; see the image generation note above). It is not on GitHub Releases, because GitHub limits each release file to 2 GiB. Both installers include `llama.cpp-vulkan/` (GPU support) and `image-tool/` (stable-diffusion.cpp); the app-only installer has no `.gguf` files.
- Current build staging check (2026-12-31): the full installer was rebuilt from a clean staging copy of the latest tracked working-tree source and docs plus the local `node/`, `llama.cpp/`, `llama.cpp-vulkan/`, `image-tool/`, the bundled `.gguf` files, and the Stable Diffusion 1.5 model under `models/hub/second-state/stable-diffusion-v1-5-GGUF/`. No local model library, catalog cache, or runtime state files were included. It includes the Stable Diffusion model on-demand download in the Image tool, the new UI, the updated app-only installer hash, and the latest docs. Its own sizes and SHA-256 values above were written to the docs after the build. The files on disk are dated 2026-12-31. The rebuilt installer was not installed or launched after this build.
- Earlier build staging check (2026-12-27; historical): the rebuild used a clean staging copy. Its `models/library.json` held only the one bundled Qwen3 4B record. The OCR files, Qwen2.5-VL local records and files, runtime state files, and catalog cache were left out. An earlier install check on 2026-12-26 covered an older full installer with the OCR component.

## llama.cpp runtime

- Archive: `llama-b13728-bin-win-cpu-x64.zip`
- Size: `27,792,210` bytes
- SHA-256: `3e924e1cdf2bbcd260e8e3083f9f16cffe32e405c8a1c4cbbb6e6231cf2df139`
- Official release: https://github.com/ggml-org/llama.cpp/releases/tag/b13728
- Official archive: https://github.com/ggml-org/llama.cpp/releases/download/b13728/llama-b13728-bin-win-cpu-x64.zip
- The archive hash matched before extraction. Extracted server and DLLs are in `llama.cpp/`; license texts are in `licenses/`. The build was upgraded from b6096 on 2026-12-27. The b13728 archive adds `llama-server-impl.dll`, `llama-common.dll`, and extra CPU DLLs; the old b6096 files were removed.
- Real Windows loading after the upgrade: the default Qwen3-4B and Qwen2.5-VL 3B loaded with `llama.cpp b13728` and reported context 16384 (see INTEGRATION-STATUS.md). The runtime manager checks the served alias, full local model path, context, thread count, process exit, and bounded shutdown in fixtures.
- Context-probe compatibility: the [official b6096 server source](https://github.com/ggml-org/llama.cpp/blob/b6096/tools/server/server.cpp) serializes per-slot `n_ctx` inside `default_generation_settings` and reports `total_slots` separately; b13728 reports the same shape. `model-runtime.mjs` reads that nested value, launches with `--parallel 1`, and requires `total_slots: 1`. Missing, non-numeric, conflicting, wrong, and multi-slot context reports fail closed. An older top-level `n_ctx` response remains supported only when the nested shape is absent. Fixture coverage is in `model-runtime.test.mjs`.

## Node runtime

- Archive: `node-v20.20.2-win-x64.zip`
- Size: `30,283,903` bytes
- SHA-256: `dc3700fdd57a63eedb8fd7e3c7baaa32e6a740a1b904167ff4204bc68ed8bf77`
- Official distribution: https://nodejs.org/dist/v20.20.2/
- Official checksums: https://nodejs.org/dist/v20.20.2/SHASUMS256.txt
- The official checksum matched before extraction. `node.exe` is in `node/`; its license is in `licenses/NODE-LICENSE.txt`.

## Library catalog endpoint review

- Current endpoint metadata: https://huggingface.co/.well-known/meta.json
- Official download guidance: https://huggingface.co/docs/hub/models-downloading
- Official Xet migration explanation: https://huggingface.co/blog/migrating-the-hub-to-xet
- Official Xet file-ID/redirect documentation: https://huggingface.co/docs/xet/file-id

The metadata and official guidance were reviewed on 2026-12-18. `model-library.mjs` now uses exact HTTPS host entries for the model catalog, reviewed LFS/Xet/CDN endpoints, and the documented `cas-bridge.xethub.hf.co` bridge instead of trusting every `.hf.co` or `.huggingface.co` subdomain. The metadata also lists exact S3 endpoints. This is a reviewed snapshot, not a permanent exhaustive endpoint list: endpoint changes must fail closed and be reviewed rather than broadened automatically.

- ModelScope mirror (optional download source, reviewed 2026-12-26): `https://modelscope.cn/models/<owner>/<repo>/resolve/master/<file>` redirects to `https://cdn-lfs-cn-1.modelscope.cn/...`. `model-library.mjs` allows only these two exact HTTPS hosts for the mirror source (`MODELSCOPE_DOWNLOAD_HOSTS`). The mirror supplies bytes only: expected size and SHA-256 still come from the Hugging Face catalog tree, and the mirror path uses four parallel ranged connections with the same free-space, GGUF header, complete-write, size, and final SHA-256 checks.

Every download still requires repository size and SHA-256 metadata, a free-space check, a GGUF v2/v3 header, exact byte count, and a final hash match. No credentials are sent to storage redirects. Fixtures cover an official-style Xet bridge, an exact metadata S3 host, arbitrary-subdomain refusal, cancellation, hash/size failures, and metadata-write rollback. Real catalog search and a real download from Hugging Face were run on the build PC on 2026-12-27 (see `INTEGRATION-STATUS.md`), and a real ModelScope mirror download completed on the same day.

## Model-file and runtime lifecycle contracts

- Streamed download/import chunks use a full-write loop; a short `FileHandle.write()` cannot be counted as a complete source chunk. New destinations are installed with a same-directory hard link that atomically fails on `EEXIST`, so a collision is not overwritten and rollback cannot delete the pre-existing file. Real downloads and removal on the build PC used this install path on Windows (see `INTEGRATION-STATUS.md`); collision and hard-link failure cases are covered by fixtures only.
- `absolutePath()` revalidates both size and recorded SHA-256 on explicit model load, including same-size replacement. Frequent status polls only report whether the directory entry is present and do not repeatedly hash multi-gigabyte files. This is a load-time check, not continuous protection against an external writer.
- Unknown model ids and failed preflight checks leave the current active identity/process unchanged. Child `error`, `exit`, and log handlers accept events only from the currently owned child, preventing a retired process from poisoning its replacement. Shutdown during preflight cancels before spawning a replacement.
- Runtime state temporary files are removed after successful or failed persistence. JSON routes accept only the exact `application/json` media type with valid parameters and UTF-8; suffix media types, malformed parameters, and other charsets are refused.
- Browser status/download timers and in-flight requests are aborted on teardown. A later successful status refresh reconciles active server-side download jobs without starting a duplicate download. The latest saved Ink page is selected automatically when `currentId` starts null.
- Activation feedback requires the requested id, a ready/non-transitioning runtime, and actual local AI availability. An HTTP success or spawned process alone is not presented as ready for Ink/Guide.

## Ink, Guide, and receipt contracts

- Ink is the single chat surface: the sidebar has only Ink and Library, and the composer has Image and Slides buttons. Text sends `{model,message,history}` to `/api/study/ai/general-chat/stream`, with at most two recent complete exchanges. Pages and per-answer model attribution are bounded and persisted in browser local storage; the latest page reopens after reload. No notes or slides are attached to text chat, and no web search is used.
- Ink replies render a safe Markdown subset in the browser: headings, bold, italics, inline code, ordered and unordered lists, and fenced code blocks. The renderer builds DOM text nodes only, so raw HTML from a model stays plain text. User entries stay plain text.
- The last user question has an Edit button; the last complete reply has a Retry button. Edit removes that question and its reply, then puts the question text back in the composer. Retry removes the last exchange and sends the same question again.
- After a successful image answer, Ink keeps that image data URL in memory for the page only (never in local storage). A button in the composer lets the next question reuse the last image through `/api/study/ai/image/stream` without attaching it again. The map keeps at most three pages and is cleared on page clear or delete.
- Ink pages can be renamed or deleted from the sidebar (Rename and Delete buttons), and the current page can be copied as text or exported as a `.txt` file. Copy uses the browser clipboard when available; export downloads a local text file.
- The sidebar has a page search box (title and message text) and Export all / Import pages buttons. Export all downloads a `totn-ink-pages.json` file with format `totn-ink-pages` and version 1. Import pages reads that format (or a plain page array) up to 5 MB and merges pages by id, keeping at most 20 pages.
- General-chat and image replies stream from the local model. The server relays full-text progress as server-sent events (`{text}`), then one `{done: true, result}` event, or `{error}`. The client shows the growing reply while it waits, and Stop still aborts the local request and keeps the question.
- Image chat attaches one image file to Ink, from the Image button, a paste, or a drag-and-drop on the chat column. The image and question go to `/api/study/ai/image/stream`. If the active model cannot read images, the client switches to the chosen installed vision model before sending. The choice is saved in this browser as `totn-vision-model-v1` and defaults to the first installed vision model. The image task is inferred from the question text. The selected file is held in memory only and is cleared after send.
- The Slides button opens the reading Guide inside Ink and starts a `.pptx` file picker. A dropped `.pptx` on Ink does the same. The Guide panel receives the file through the `totn:guide-import` event; a check in progress queues the import. The chat hides while the Guide is open; closing the Guide returns to the chat and stops Guide chat requests.
- Each Guide section has an Ask in Ink button. It opens a new Ink page with the section title and source text prefilled (up to 500 characters) through the `totn:ask-ink` event; nothing is sent until the user presses Send.
- The smaller Guide Quick question dialog remains a separate session-only, slide-free surface; it is not represented as the persistent Ink store.
- Guide configuration preserves the full 1–100 section count while sending at most eight sampled sections. Explanation requests share the 6,000-character source boundary and allow readable speaker-notes-only sections.
- Manual guide editing preserves AI attribution and the generation receipt. Substantive source edits still require human review and, when needed, a fresh explanation.
- Managed PDF export requires every section to have a valid receipt for the same active model and runtime version. Receipts are random IDs held in a session-scoped, 5,000-entry bounded store. Restart clears them; eviction removes the oldest; any completed model switch or failed transition that changes runtime state makes older receipts stale. Unknown ids and preflight failures that leave runtime state unchanged do not invalidate receipts. These cases fail closed and require fresh explanations when provenance changed.
- The pre-redesign general-chat adapter SHA-256 was `8d8342bedb0699cc25cf815cda3bddfadde4926b8988ed4593de6ddfc37b5932`. That whole-file hash is historical. The corrective retry and initial `\n/no_think` baseline remain; no real-model suffix decision is inferred from fixtures. To get current hashes, run `node verify-studio-integration.mjs`. It writes the local-only report `integration-verification.json`, which is not tracked in the repo.

## Service worker and page-upgrade lifecycle

- `study.html` registers `./sw.js` and then calls `registration.update()`. `register()` alone can leave an old worker active; `update()` fetches `sw.js` even when the browser holds an old copy.
- `sw.js` has a pass-through `fetch` listener that never responds. Requests still go directly to the local server; nothing is cached or served from Cache Storage.
- `install` calls `self.skipWaiting()` so a waiting old worker is replaced at once.
- `activate` deletes every Cache Storage entry, calls `self.clients.claim()`, then calls `client.navigate(client.url)` for each window client and catches its rejection. It does not await `navigate()`: that promise settles only after activation ends, and awaiting it would stall activation and freeze the page.
- Result: a window controlled by an old cache-first worker loads the cached old page, installs the new worker, clears the old cache, and reloads itself once. Each open window reloads once, with no manual refresh and no reload loop. Later loads are not reloaded because the new worker only runs this work once, on activation.
- Regression coverage: `sw-takeover.test.mjs` in the focused release suite (`build-release.bat`). It runs headless Edge with a legacy cache-first worker and cached old page, switches the same origin to the real `study.html` and `sw.js`, and asserts one reload, empty caches, and the new page.

## Validation and delivery boundary

Checks recorded on 2026-12-30: **117/117 integrity checks** (`verify-studio-integration.mjs`) and **39/39 root `.mjs` syntax checks**. Earlier dated records (all in `INTEGRATION-STATUS.md`): 2026-12-26 **729 portable tests passed across 18 test files**, 29/29 syntax modules, 11/11 focused static UI checks, and a static style/contrast audit PASS; 2026-12-27 focused suites and a real Edge harness PASS (`realEdgeStatus: PASS`). The static style audit performed no rendering. The old 2026-12-26 record said the Edge harness was `NOT_RUN` because `msedge.exe` was unavailable; that changed on 2026-12-27.

Portable fixtures, fake DOM execution, static checks, contrast calculations, and file hashes do not establish clean-PC behavior. The build-PC results (real install, Edge UI, downloads, inference, PDF export) are listed in `INTEGRATION-STATUS.md`, but `releaseAccepted` is `false` until `ACCEPTANCE.md` passes on a clean Windows 10/11 PC. The managed Edge harness uses injected AI, self-relaunches Node 20 with `--experimental-websocket` when necessary, and records `.test-output/studio-ui-last-run.json`; its PDF header/EOF result is only a structural download check, not visual PDF review or release acceptance.

No redesign ZIP, new Drive upload, permission change, or production handout has been produced. Older ZIP/Drive artifacts are historical delivery only and must not be represented as this version.

## GPU acceleration (Vulkan)

- Vulkan build: llama.cpp b13728 Windows x64 Vulkan (`llama-b13728-bin-win-vulkan-x64.zip`), SHA-256 `9b0bebed85db1b713fcd82ebb3fa97247a74fe83b30001db1e209c2c9dc03b9b`.
- Extracted to `llama.cpp-vulkan/`. The CPU build remains in `llama.cpp/`. Both folders are included in both installers (`TOTN-Desk-common.iss` includes `*` and does not exclude them).
- At runtime, TOTN checks for `vulkan-1.dll` in System32 and the presence of `llama.cpp-vulkan/llama-server.exe`. When both are found, it uses the Vulkan build with `--n-gpu-layers 99` (all layers offloaded to GPU). Otherwise it falls back to the CPU build with 0 GPU layers.
- `TOTN_USE_GPU=0` disables GPU and forces the CPU build. `TOTN_GPU_LAYERS=N` overrides the layer count.
