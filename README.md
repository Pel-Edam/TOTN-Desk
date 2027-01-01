# TOTN Desk

TOTN Desk is an offline study studio. It runs on Windows 10/11 (64-bit).
Linux and macOS are supported by running from source. It uses local GGUF
models. Notes, files, and questions stay on
this computer. Internet is used only for Library search and model download.

![TOTN Desk Ink chat with a local model](TOTN-Study-App/site/images/screenshot-chat.png)

This repository holds source only. Models, runtimes, and installers are large,
so they are not tracked. The installer is shared on the
[Releases](https://github.com/Pel-Edam/TOTN-Desk/releases) page. The landing
page is at [totn-desk.netlify.app](https://totn-desk.netlify.app/).

## Install on Windows

### 1. Check the requirements

- Windows 10 or Windows 11, 64-bit (x64).
- 8 GB RAM or more.
- Google Chrome for the app window. Microsoft Edge is used if Chrome is not
  installed. Edge is also needed to export PDF files.
- Free disk space for the app and each model you download. Qwen3 4B needs
  about 2.4 GB.
- Internet is optional. It is needed only for Library search and model
  download.

### 2. Download the installer

Download [TOTN-Desk-Setup-1.0.0.exe](https://github.com/Pel-Edam/TOTN-Desk/releases/download/v1.0.0/TOTN-Desk-Setup-1.0.0.exe)
(app only, about 64 MB) from the
[Releases](https://github.com/Pel-Edam/TOTN-Desk/releases) page.
This installer has the app but no model.

### 3. Verify the file

Compare the SHA-256 of the file with the value in `SHA256SUMS.txt` on the
release page. Open Command Prompt in the download folder and run:

```
certutil -hashfile TOTN-Desk-Setup-1.0.0.exe SHA256
```

If the hash does not match, do not run the file. Download it again.

### 4. Run the installer

1. Double-click `TOTN-Desk-Setup-1.0.0.exe`.
2. The installer is not code-signed. Windows SmartScreen may show a warning.
   If it does, select **More info > Run anyway** only after the hash matches.
3. Follow the setup steps. The installer installs for the current user in
   `%LOCALAPPDATA%\TOTN Desk`. It does not need administrator rights.
4. Open **TOTN Desk** from the Start menu, or from the desktop shortcut if you
   asked for one.

To start the app again later, use the Start menu shortcut or `Start TOTN.bat`
in the install folder. To stop the app and the model, close the TOTN window.

### 5. Get a model

The app-only installer has no model. On first start, the welcome tour ends
with a model choice:

- **Download the default model** starts the Qwen3 4B download in Library.
- **Import my own file** opens Library and the `.gguf` file picker.
- **Later** skips the download. You can add a model in Library at any time.

Wait until Library shows the model as ready before you use Ink or Guide.

You can also download or import a model later in **Library**:

1. Open **Library**.
2. Find a model, such as the default **Qwen3 4B**.
3. Select **Download**. To use your own file, select **Import** and pick a
   `.gguf` file.
4. Wait for the download and check to finish. Then choose **Load** beside the
   model. Wait until the model shows as ready.

Downloads check the file size and SHA-256. If Hugging Face is slow, switch the
**Download source** to the ModelScope mirror.

The full installer with the bundled Qwen3 4B, Qwen2-VL 2B OCR, and Stable
Diffusion 1.5 models (about 6.2 GB) is not on GitHub Releases, because GitHub
limits each release file to 2 GiB. See `TOTN-Study-App/RELEASE-NOTES.md` for
details.

## How to use TOTN Desk

The first start shows a short welcome tour. It explains Ink, Guide, and
Library. After that, use the tabs at the top of the app:

### Ink – chat with your model

1. Open **Ink**.
2. Type a question in the message box, or attach text, an image, a PDF, a
   DOCX file, or a text file.
3. Select **Send** and wait for the reply.

Pages are saved in the browser so you can return to them. You can search saved
pages, copy a page, or export all pages. Ink settings include study presets,
reply length, and a Custom assistant preset for your own instructions. You can
compare two installed models side by side. For pictures, a vision model can
read the image and your text model writes the answer.

### Guide – make a reading guide

1. Open **Guide**.
2. Select a `.pptx`, `.md`, `.txt`, or `.pdf` file. The limit is 25 MB and 100
   sections.
3. Wait for the local model to write the guide.
4. Edit the sections as needed.
5. Export the guide as a PDF with Edge, save a backup, or make flashcards.

Guide reads text in slides. It does not read images, charts, equations, or
SmartArt. Old `.ppt`, encrypted, and macro-enabled files are not supported.

### Flashcards

Open the flashcard tool from Guide or from an Ink reply. The cards use spaced
repetition and show a **Due** count. In the flashcard dialog, the arrow keys
move between cards, Space or Enter flips a card, 1 rates **Again**, and 2
rates **Good**.

### Library – manage models

Open **Library** to download, import, switch, or remove models. The default
model is Qwen3 4B. You can search Hugging Face, use the ModelScope mirror, or
import your own `.gguf` file up to 64 GiB. Search results are saved for 30
days so you can browse them offline. **GPU settings** on the active AI engine
card turns GPU acceleration on or off. Select **Save and restart TOTN** to
apply it.

### Image tool

The Image tool uses stable-diffusion.cpp to make images on your PC. It needs a
Stable Diffusion 1.5 model file. The app-only installer can download that
model. To make an image:

1. Select **Image tool** at the top of Ink, or **Open image studio** in
   Library.
2. If the model is missing, select **Download model** and wait for the check
   to finish.
3. Write a prompt and select **Generate image**. The picture is saved in the
   `image-output` folder next to TOTN.

### Settings

Open **Settings** to change reply length, temperature, theme, fonts, and the
study preset. You can also turn on an opt-in anonymous error report. Error
reports are off by default.

See `TOTN-Study-App/README.md` and `How to use.txt` in the install folder for
more details.

## Linux and macOS

TOTN Desk runs on Linux and macOS from source. The app, model runtime,
image tool, and PDF export are cross-platform. The Inno Setup installers and
bundled runtimes are Windows-only. Parts that already work on Linux and macOS:

- **Start script** – `TOTN-Study-App/start-totn.sh` starts the app and the
  local model on Linux and macOS.
- **llama-server lookup** – `model-runtime.mjs` picks `llama-server` (not
  `llama-server.exe`) on non-Windows systems, from `llama.cpp/` or the folder
  named by `TOTN_LLAMA_DIR`.
- **sd-cli name** – the image tool uses `sd-cli` instead of `sd-cli.exe` on
  non-Windows systems.
- **Browser open** – the launcher opens the default browser with `xdg-open`
  on Linux and `open` on macOS when no app-window browser is found.
- **PDF export** – `study-pdf.mjs` renders PDFs with Chrome, Chromium, or
  Edge in headless mode on Linux and macOS.

Installers are still Windows-only. On Linux or macOS you run from source:

### How to run on Linux or macOS

1. Install Node.js 20 or newer. Use your system package manager or the
   official installer. Make sure `node` is on your PATH.
2. Install a Linux or macOS build of `llama.cpp` and put its `llama-server`
   binary in `TOTN-Study-App/llama.cpp/`. Or set `TOTN_LLAMA_DIR` to the folder
   that holds it.
3. Open a terminal in `TOTN-Study-App/` and run:

   ```
   chmod +x start-totn.sh
   ./start-totn.sh
   ```

   The script uses system Node when no bundled `node/` folder is present.
   You can also point it at a specific Node binary with `TOTN_NODE`.
4. If the browser does not open, go to http://127.0.0.1:4317/study.
5. Open Library and load a local GGUF model.

This path runs the app from source. It is not an installer build.

### Building packages (Linux / macOS)

To build locally, set these environment variables before running the build
script:

- `TOTN_NODE_DIR` – folder with `bin/node` (or `node`).
- `TOTN_LLAMA_DIR` – folder with `llama-server`.
- `TOTN_SD_DIR` – folder with `sd-cli`.

Then run `build-linux-x64.sh` on Linux or `build-macos.sh` on macOS.

## Folders

- `TOTN-Study-App/` – the app source, tests, installer scripts, and the
  landing page in `site/`. See `TOTN-Study-App/README.md`.

## Development

- Use Node 20 or newer. The app has no `package.json` and no external npm
  packages. It uses the Node standard library only.
- From `TOTN-Study-App/`, run `node verify-studio-integration.mjs` for the
  static integration and file-integrity checks.
- Test files are `*.test.mjs` in `TOTN-Study-App/`. Run one with
  `node --test <name>.test.mjs`. Some browser tests need Microsoft Edge.

## Not tracked

The `.gitignore` excludes large items and local state: runtimes (`node/`,
`llama.cpp*/`, `image-tool/`), models (`*.gguf`), installers (`release*/`,
`*.exe`, `*.bin`), browser profiles, and log files.

## License

MIT License. See `LICENSE`. Third-party parts keep their own licences; see
`TOTN-Study-App/licenses/`.
