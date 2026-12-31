# TOTN Desk

TOTN Desk is an offline study studio for Windows 10/11 (64-bit). It runs on
your own PC and uses local GGUF models. Notes, files, and questions stay on
this computer. Internet is used only for Library search and model download.

![TOTN Desk Ink chat with a local model](TOTN-Study-App/site/images/screenshot-chat.png)

This repository holds source only. Models, runtimes, and installers are large,
so they are not tracked. The installer is shared on the
[Releases](https://github.com/Pel-Edam/TOTN-Desk/releases) page. The landing
page is at [totn-desk-gmnrmd.freebuff.site](https://totn-desk-gmnrmd.freebuff.site/).

## Download

- [TOTN-Desk-Setup-1.0.0.exe](https://github.com/Pel-Edam/TOTN-Desk/releases/download/v1.0.0/TOTN-Desk-Setup-1.0.0.exe)
  (app only, about 64 MB)
- Size: `68,463,742` bytes
- SHA-256: `67edd94cf7f4abc90e35cd65999c1f0693e9814359935e4fcac59a150659dace`

This installer has the app but no model. After install, open Library to
download or import a GGUF model (Qwen3 4B is the default). Check the SHA-256
before you run the file:

```
certutil -hashfile TOTN-Desk-Setup-1.0.0.exe SHA256
```

The installer is not code-signed. Windows SmartScreen may show a warning. If it
does, select **More info > Run anyway** only after the hash matches.

The full installer with the bundled Qwen3 4B, Qwen2-VL 2B OCR, and Stable
Diffusion 1.5 models (about 6.2 GB) is not on
GitHub Releases, because GitHub limits each release file to 2 GiB. See
`TOTN-Study-App/RELEASE-NOTES.md` for details.

## What it does

- **Ink** – chat with a local model. Send text, images, PDFs, DOCX, or text
  files. Pages are saved in the browser. Compare two installed models side by
  side. A vision model can read images for a text-only model.
- **Guide** – open a `.pptx`, `.md`, `.txt`, or `.pdf` and get a reading guide
  from the local model. Edit the sections, export a PDF with Edge, and make
  flashcards.
- **Library** – download, import, and switch local GGUF models. Downloads check
  size and SHA-256. You can download from Hugging Face or the ModelScope
  mirror. The default model is Qwen3 4B. Search results are saved for 30 days
  so you can browse them offline.
- **Settings** – reply length, theme and fonts, and an opt-in anonymous error
  report.

The app needs Windows 10/11 x64, 8 GB RAM or more, and Google Chrome (Microsoft
Edge is used when Chrome is not installed). See `TOTN-Study-App/README.md` for
install details and model options.

## Folders

- `TOTN-Study-App/` – the Windows app source, tests, installer scripts, and the
  landing page in `site/`. The landing page is published at
  <https://totn-desk-gmnrmd.freebuff.site/> with Freebuff Sites. To update it,
  run `node TOTN-Study-App/build-site.mjs`, then deploy the manifest
  `deploy.json`. The local `.exe` in `site/` is not published. See
  `TOTN-Study-App/README.md`.
- `ACCEPTANCE.md` – the clean-PC acceptance checklist.
- `TOTN-Study-App/INTEGRATION-STATUS.md` – local validation results and the
  current source record.
- `TOTN-Study-App/RUNTIME-SOURCES.md` – runtime versions, model sources, and
  licences.

`INTEGRATION-STATUS.md` and `RUNTIME-SOURCES.md` are build records with test
history and evidence. They are not a short guide for new users.

## Development

- Use Node 20 or newer. The app has no `package.json` and no external npm
  packages. It uses the Node standard library only.
- From `TOTN-Study-App/`, run `node verify-studio-integration.mjs` for the
  static integration and file-integrity checks. The latest run passed 117 of
  117 checks. The script writes `integration-verification.json`, which is
  local-only and not tracked.
- Test files are `*.test.mjs` in `TOTN-Study-App/`. Run one with
  `node --test <name>.test.mjs`. Some browser tests need Microsoft Edge.
- `TOTN-Study-App/build-release.bat` runs the release test suite and builds the
  installers with Inno Setup 6. It needs the local `node/`, `llama.cpp*/`, and
  `image-tool/` folders, which are not tracked.

## Not tracked

The `.gitignore` excludes large items and local state: runtimes (`node/`,
`llama.cpp*/`, `image-tool/`), models (`*.gguf`), installers (`release*/`,
`*.exe`, `*.bin`), browser profiles, logs, Netlify cache, the old source
backup, and files the app writes on each PC (`models/runtime.json`,
`models/vision-runtime.json`, `models/library.json`) plus the local
`integration-verification.json` report.

## Release status

`releaseAccepted` stays false until a person completes `ACCEPTANCE.md` on a
clean Windows 10/11 PC. Local checks on the build PC are done and listed in
`TOTN-Study-App/INTEGRATION-STATUS.md`. They do not replace the clean-PC
acceptance pass.

## License

MIT License. See `LICENSE`. Third-party parts keep their own licences; see
`TOTN-Study-App/licenses/`.
