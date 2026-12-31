# TOTN Desk

TOTN Desk turns lecture slides into simple reading guides and keeps notes in one
local workspace. It runs on your own Windows PC. Your notes, files, and questions
stay on this computer. Internet access is used only when you choose to search
the model Library or download a model.

## What it does

- **Ink** – a private chat with a local GGUF model. Ask with text, images, PDFs,
  DOCX, or text files. Pages are saved in this browser. Compare models asks
  the same question to two installed models and shows both replies side by side.
  For pictures, a vision model can read the image while the active text model
  writes the answer; the checkbox in Ink settings controls this. Voice input and
  read-aloud are available. You can search saved pages, copy a page, and export
  all pages. Ink settings include five study presets and a Custom assistant
  preset that uses your own saved instructions (up to 1200 characters), plus
  simple tools (calculator, date helpers, and word count).
- **Guide** – open a `.pptx`, `.md`, `.txt`, or `.pdf` (up to 25 MB, 100
  sections) and get a reading guide written by the local model. Review and edit
  each section, then save the guide as a backup or export a PDF. PDF export uses
  Microsoft Edge on this PC. Generate flashcards from a guide or a reply; cards
  use spaced repetition and show a Due count.
- **Library** – load the bundled default model (Qwen3 4B), add a native
  multimodal model so one model reads text and pictures, search Hugging Face
  for other GGUF models, download them with size and SHA-256 checks (from
  Hugging Face, or from the ModelScope mirror when Hugging Face is slow),
  import
  your own `.gguf` file (up to 64 GiB), switch models, and remove models you
  added. Active downloads show speed and time left. Search results and file
  lists you open are saved for 30 days so you can browse them offline.
  **GPU settings** on the active AI engine card turns GPU acceleration on or
  off and sets GPU layers. Select **Save and restart TOTN** to apply it.
- **Settings** – reply length, temperature, study preset or custom assistant
  instructions, use of saved notes, simple tools, two-model pictures, and an
  opt-in anonymous error report toggle.
  Theme and fonts: Light, Dark, or Custom colours, and a text font and heading
  font (Orbitron, System default, Inter, Segoe UI, Trebuchet MS, Georgia,
  Cambria, Verdana, or Consolas). Choices stay in this browser.
- **Keyboard shortcuts** – in the flashcard dialog: arrows move between cards,
  Space or Enter flips, 1 rates Again, 2 rates Good.

## Installer

- File: `TOTN-Desk-Setup-1.0.0.exe`
- Size: `68,463,742` bytes (about 65 MB)
- SHA-256: `67edd94cf7f4abc90e35cd65999c1f0693e9814359935e4fcac59a150659dace`

The installer installs for the current user in `%LOCALAPPDATA%\TOTN Desk`. It
does not need administrator rights. This installer is app only and does not
include a model. After install, open Library to download or import a GGUF
model (for example Qwen3 4B).

The full installer (`release\TOTN-Desk-Setup-1.0.0.exe` plus its disk-span
files, about 6.2 GB) includes
the Qwen3 4B text model (about 2.4 GB) via the `model` component. The full
installer also bundles the Qwen2-VL 2B OCR model (about 1.6 GB) via the `ocr`
component, so picture reading works offline, and the Stable Diffusion 1.5 model
(about 1.6 GB) via the `image` component, so the Image tool works offline. Clear
any component for a smaller install.

## System requirements

- Windows 10 or Windows 11, 64-bit (x64).
- x64 processor (CPU only; no graphics card is needed).
- 8 GB RAM or more recommended. Peak memory has not been measured yet.
- About 6 GB free disk space for the full install (the bundled models).
  More space is needed for extra models.
- Google Chrome for the app window (Microsoft Edge is used when Chrome is not
  installed). Microsoft Edge is also needed for PDF export.
- Both installers bundle the stable-diffusion.cpp image tool (about 53 MB) in
  the `image-tool` folder. The full installer also bundles the Stable Diffusion
  1.5 model (about 1.6 GB) via the `image` component, so image generation works
  offline.
- Internet is optional. It is needed only for Library search and model download.

## Verify the download

Open Command Prompt in the folder that holds the installer and run:

```
certutil -hashfile TOTN-Desk-Setup-1.0.0.exe SHA256
```

Or in PowerShell:

```
Get-FileHash .\TOTN-Desk-Setup-1.0.0.exe -Algorithm SHA256
```

The result must match this hash exactly:

```
67edd94cf7f4abc90e35cd65999c1f0693e9814359935e4fcac59a150659dace
```

If it does not match, do not run the installer. Download it again.

## First run

1. Run the installer, then open **TOTN Desk** from the Start menu (or the
   desktop shortcut if you asked for one).
2. A short welcome tour explains Ink, Guide, and Library.
3. If no usable model is installed yet, a short model choice follows the tour:
   **Download the default model** (starts the Qwen3 4B download in Library),
   **Import my own file** (opens Library and the .gguf picker), or **Later**.
   The choice is saved in this browser and does not show again.
4. Choose or load a model in Library if the default is not installed. Wait
   until the active model is shown as ready.
4. To stop the app and model, close the TOTN window. This also works from the
   installed folder with `Start TOTN.bat`.

`How to use.txt` in the installed folder has the full instructions.

## Native multimodal models

A native multimodal model reads text and pictures with one model. Load it as
the active model in Library, and Ink uses it for text, questions, and images.
The second image engine is then not needed.

The recommended choice for this build is **Qwen2.5-VL 3B Instruct**. It works
with the bundled AI engine, fits a CPU-only 8 GB PC, and uses about 2.8 GB with
its image-reader file.

1. In Library, open **Other model options > Native multimodal models** and
   open **Qwen2.5-VL 3B Instruct (recommended)**, or search
   `ggml-org/Qwen2.5-VL-3B-Instruct-GGUF` in **Find a model file**.
2. Download `Qwen2.5-VL-3B-Instruct-Q4_K_M.gguf` and
   `mmproj-Qwen2.5-VL-3B-Instruct-Q8_0.gguf` from that page, or import both
   files into the same folder. If Hugging Face is slow, set **Download source**
   to the **ModelScope mirror** first; the size and SHA-256 checks stay the same.
3. In **Model files**, choose **Load** beside Qwen2.5-VL 3B Instruct. The model
   then shows **Can read images**. Attach a picture in Ink as usual.

Qwen2.5-VL 3B Instruct uses the Qwen Research License (non-commercial). It is
not bundled in either installer. Qwen2.5-VL 7B Instruct (Apache 2.0, about
5.5 GB) and Gemma 3 4B IT (Gemma licence, about 3.3 GB) are stronger or
different options in the same link list. The bundled llama.cpp b13728 also
supports Qwen3-VL GGUF models. The file details,
links, and licence text are in `RUNTIME-SOURCES.md` and
`licenses/Qwen2.5-VL-3B-LICENSE.txt`.

## Image generation

TOTN's bundled AI engine cannot make images. For CPU image generation, use
Stable Diffusion 1.5 with the stable-diffusion.cpp program. Both installers
bundle this tool in the `image-tool` folder (about 53 MB). The full installer
also bundles the Stable Diffusion 1.5 GGUF model (about 1.6 GB) via the
`image` component, so image generation works offline after install. The
app-only installer can download the same model from the Image tool; TOTN
checks its size (1,763,578,176 bytes) and SHA-256 before use. You can also put
a model file in the `image-tool` folder or in
`models\hub\second-state\stable-diffusion-v1-5-GGUF`. Open Library in TOTN and
use the "Open image tool" button, or see `RUNTIME-SOURCES.md` and the
`image-tool` folder.

## Pin TOTN Desk to the taskbar

TOTN opens in a Chrome app window, but Windows pins that window with the
Chrome icon until TOTN is installed as an app:

1. In the TOTN window, select **Install app** on the banner at the bottom.
   If the banner is closed, open the Chrome menu (three dots) and choose
   **Install TOTN Desk** (in some versions under **Cast, save and share**).
2. Close TOTN, then open **TOTN Desk** again from the Start menu. TOTN now
   starts as the installed app.
3. Right-click the TOTN taskbar button and choose **Pin to taskbar**. The
   pinned button keeps the TOTN icon.

If Chrome is not installed, TOTN uses Microsoft Edge. The same steps apply in
Edge.

## Updates

When you install a newer version of TOTN Desk, an open app window refreshes
itself once to load the new page. The old offline cache is removed. You do not
need to press refresh, and the window does not reload in a loop.

## Uninstall

Open **Settings > Apps > Installed apps**, choose **TOTN Desk**, and select
**Uninstall**. This removes the app and the bundled model. During uninstall,
TOTN Desk asks if you also want to remove its data: the app-window browser
profile (with Ink pages saved in it) and downloaded models. Choose **No** to
keep them. A silent uninstall always keeps them. You can also delete the
`%LOCALAPPDATA%\TOTN Desk` folder yourself after uninstall.

## Error log

If a model fails to load, the server has a problem, or the app stops with an
error, TOTN Desk writes a short log to `TOTN-Desk-errors.log` in the install
folder (`%LOCALAPPDATA%\TOTN Desk`). Open the file with Notepad. Each entry
shows the time, what went wrong, and the error details. TOTN Desk also keeps
one older file as `TOTN-Desk-errors.old.log`, so the log stays small. The log
stays on this PC and does not contain your notes or chat messages. You can
delete the log files at any time.

## Privacy and limits

- The app and model run on local addresses only (`127.0.0.1`). There is no cloud
  inference fallback. Error details stay in the local log file on this PC.
- AI answers can be wrong or out of date. Check important facts, numbers, and
  units against reliable course materials.
- Model fit labels are estimates, not guarantees of quality, speed, or memory.
- Version 1.0.0 is the first public build. Local checks on the build PC passed.
  Full target-PC checks are listed in `INTEGRATION-STATUS.md`.
