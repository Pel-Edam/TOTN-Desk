# TOTN Desk 1.0.0 — Release notes

Release date: 2026-12-20

TOTN Desk 1.0.0 is the first public build: a local, paper-and-ink workspace
with Ink chat, reading Guides, and a local GGUF model Library.

Landing page: [totn-desk-gmnrmd.freebuff.site](https://totn-desk-gmnrmd.freebuff.site/)

![TOTN Desk Ink chat with a local model](https://totn-desk-gmnrmd.freebuff.site/images/screenshot-chat.png)

## Installer

- File: `TOTN-Desk-Setup-1.0.0.exe`
- Size: `68,463,742` bytes (about 65 MB)
- SHA-256: `67edd94cf7f4abc90e35cd65999c1f0693e9814359935e4fcac59a150659dace`

This installer is app only and does not include a model. After install, open
Library to download or import a GGUF model (for example Qwen3 4B).

The full installer is `release\TOTN-Desk-Setup-1.0.0.exe` plus its disk-span files
(`release\TOTN-Desk-Setup-1.0.0-1.bin`, `-2.bin`, `-3.bin`):

- Total size: `6,242,264,928` bytes (about 6.2 GB)
- `TOTN-Desk-Setup-1.0.0.exe` (2,059,770 bytes) SHA-256: `af27c261af4797b950829f0b765c5d01397a8f53e230df088061fb1a07911166`
- `TOTN-Desk-Setup-1.0.0-1.bin` (2,145,423,872 bytes) SHA-256: `4e112ec60fc073ad369d663c502ae6f9fdd324d361556e5c935e590eb469ad7c`
- `TOTN-Desk-Setup-1.0.0-2.bin` (2,147,483,648 bytes) SHA-256: `a9a2f3a2c042c156a44d44615adb8cdd67d84a7f4d3d0b33b6a8e48be9e5df51`
- `TOTN-Desk-Setup-1.0.0-3.bin` (1,947,297,638 bytes) SHA-256: `e969c55891244dbb06fe4ef1b9045bd120bd04add9d5ae6cde975435de1a4010`

It includes three bundled models: the Qwen3 4B text model (about 2.4 GB) via
the `model` component, the Qwen2-VL 2B OCR model (about 1.6 GB) via the `ocr`
component, so picture reading works offline, and the Stable Diffusion 1.5
model (about 1.6 GB) via the `image` component, so the Image tool works
offline. Each is an optional component, so you can clear it for a smaller
install.

Verify the file before you run it:

```
certutil -hashfile TOTN-Desk-Setup-1.0.0.exe SHA256
```

or in PowerShell:

```
Get-FileHash .\TOTN-Desk-Setup-1.0.0.exe -Algorithm SHA256
```

The result must match the SHA-256 above. If it does not match, download the
installer again.

## What is new

- **GPU settings:** the Library active AI engine card has a **GPU settings**
  screen. Choose automatic GPU use or CPU only, and set GPU layers (automatic
  or 0 to 999). The settings are saved on this PC. Select **Save and restart
  TOTN** to apply them.
- **New visual identity:** warm paper-and-ink theme with forest and terracotta
  accents, serif reading headings, a new logo, and a new favicon.
- **Theme and fonts:** the Theme dialog offers Light, Dark, or Custom colours and
  now lets you pick a text font and a heading font (Orbitron, System default,
  Inter, Segoe UI, Trebuchet MS, Georgia, Cambria, Verdana, or Consolas). Choices stay
  in this browser.
- **Ink:**
  - One chat surface for text, images, PDF, DOCX, text files, and slides.
  - Replies stream as they arrive. Stop cancels the request and keeps the
    question.
  - Edit the last question or retry the last reply.
  - Pages are saved in this browser (up to 20 pages), with rename, delete,
    search, copy, and JSON/TXT export and import.
  - Each reply keeps the name of the model that wrote it, even after a model
    switch.
  - Image questions use an installed local vision model. Without one, Ink
    shows a clear message and does not send. A second local engine on port
    4319 can hold a vision model while the text model stays loaded.
  - Image tasks now work with non-Qwen3 vision models: the Qwen3-only
    `/no_think` text is no longer sent to other vision models, where it made
    the reply junk.
  - Reply length, temperature, and a study preset can be set in Ink settings.
    A Custom assistant preset uses your own saved instructions (up to 1200
    characters). Simple tools also include word count and days between two
    dates.
- **Guide:**
  - Open a normal `.pptx` (up to 25 MB, 100 slides). PPTX parsing stays in the
    browser.
  - The local model writes the guide section by section. You can stop, review,
    and edit.
  - PDF export uses Microsoft Edge on this PC and requires a valid AI
    attribution receipt for every section.
  - Save and open guide backups as `.totn-study.json`.
- **Library:**
  - Bundled default model: Qwen3-4B-Instruct-2507 Q4_K_M (optional installer
    component).
  - Restored bundled OCR model: the full installer includes the Qwen2-VL 2B OCR
    files (about 1.6 GB) as the `ocr` component. Qwen2.5-VL 3B remains the
    recommended Library download for reading pictures.
  - Image generation is not built in to TOTN. Both installers bundle the
    stable-diffusion.cpp program (about 53 MB) in the `image-tool` folder. The
    full installer also includes the Stable Diffusion 1.5 model (about 1.6 GB)
    via the `image` component, so the Image tool works offline. The app-only
    installer can download the model from the Image tool (size and SHA-256
    checked), or you can add a Stable Diffusion 1.5 GGUF model file to use it.
  - Native multimodal models: **Other model options** now has a Native
    multimodal models group with the recommended Qwen2.5-VL 3B Instruct
    (about 2.8 GB with its image-reader file, works with the bundled llama.cpp
    b6096), plus Qwen2.5-VL 7B Instruct, Gemma 3 4B IT, and InternVL3 2B
    Instruct. A native multimodal model loaded as the active model reads text
    and pictures in one model, so the second image engine is optional. Help
    and `How to use.txt` include a short tutorial, file names, sizes, SHA-256
    values, and links. The model is not bundled in either installer.
  - Search Hugging Face only when you choose to.
  - Downloads check the GGUF header, exact size, and SHA-256 before install.
    Cancel removes the partial file.
  - Import a local `.gguf` up to 64 GiB.
  - Load, switch, retry, and remove non-default models. The bundled model is
    protected.
- **Installer:**
  - Service worker takeover: an older cached app page moves to the new
    pass-through worker and reloads once, without a manual refresh.
  - Per-user install in `%LOCALAPPDATA%\TOTN Desk`; no administrator rights
    needed.
  - Full install with the bundled Qwen3 4B, OCR, and Stable Diffusion models,
    app-only install without models, or custom install without the models.
  - Uninstall from Windows Settings. The uninstaller asks before it removes the
    App Mode browser profile and the models folder. Silent uninstall and the
    No button keep your data.
  - First-run welcome tour shows once. If no usable model is installed, a
    short model choice follows it: download the default model, import your own
    file, or choose later. The choice shows once and stays in the browser.
- **App window on every launch:** `Start TOTN.bat` and the Start menu shortcut
  now always open TOTN in its own app window without tabs or an address bar.
  TOTN tries Google Chrome first, then Microsoft Edge. If one browser cannot
  start, TOTN tries the next one. The default browser tab is used only when no
  app window can start. Each browser keeps a separate TOTN profile.
- **TOTN icon on the taskbar:** the page now serves 192 px and 512 px TOTN
  icons and a web app manifest identity, and shows an **Install app** banner
  until TOTN is installed as an app in its browser profile. After install,
  the launcher opens the installed app window instead of a plain browser app
  window, so pinning it to the taskbar keeps the TOTN icon instead of the
  Chrome icon.
- **Error log:** if a model fails to load, the server has a problem, or the app
  stops with an error, TOTN Desk writes a short readable log to
  `TOTN-Desk-errors.log` in the install folder. One older copy is kept as
  `TOTN-Desk-errors.old.log`. The log stays on this PC.
- **Optional update check:** set `TOTN_UPDATE_URL` to a JSON manifest address to
  log a message when a newer version exists. TOTN never downloads or installs
  updates by itself.
- **Optional error reporting:** when the user opts in via Ink settings, TOTN Desk
  sends a minimal report (error title and error name only, no slide content, no
  personal data) to the address in `TOTN_ERROR_REPORT_URL`. Reporting is off by
  default and sends nothing unless that variable is set.

## System requirements

- Windows 10 or Windows 11, 64-bit (x64).
- x64 processor (CPU only; no graphics card needed).
- 8 GB RAM or more recommended. Peak memory has not been measured yet.
- About 8 GB free disk space for the full install, plus space for extra models.
- Google Chrome for the app window (Microsoft Edge is used when Chrome is not
  installed). Microsoft Edge is also needed for PDF export.
- Internet is optional; it is used only for Library search and downloads.

## Privacy

The app and model runtime use local loopback addresses only. Chat, guide, and
attached file content is not sent to a cloud service. Internet access is
limited to explicit Library searches and model downloads.

## Known limits and open validation

- Local checks on the build PC passed: real inference, model switching, PDF
  export, real Hugging Face search and download, over-install, and uninstall.
- Full target-PC validation is still open: answer quality, speed, peak RAM, and
  compatibility with all models. See `INTEGRATION-STATUS.md`.
- Images, charts, equations, and SmartArt inside slides are not read by Guide.
- The uninstaller removes the app and bundled model, but runtime data such as
  the Edge App Mode profile or empty model folders may stay in
  `%LOCALAPPDATA%\TOTN Desk`.
- Old `.ppt`, encrypted, and macro-enabled files are not supported by Guide.
