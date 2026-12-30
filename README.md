# TOTN Desk

TOTN Desk is an offline study studio for Windows. It turns slides, PDFs,
Markdown, and text into reading guides. It uses local GGUF models and keeps
notes on your PC.

This repository holds source only. Models, runtimes, and installers are not
tracked because they are large.

## Folders

- `TOTN-Study-App/` - the Windows app source, tests, installer scripts, and the
  landing page in `site/`. See `TOTN-Study-App/README.md`.
- `TOTN-Marketing/` - marketing scripts and title-card sources. The rendered
  screenshots, title cards, and videos stay on the build PC only.
- `ACCEPTANCE.md` - the clean-PC acceptance checklist.

## Not tracked

The `.gitignore` excludes local runtimes (`node/`, `llama.cpp*/`, `image-tool/`),
models (`*.gguf`), installers (`release*/`, `*.exe`, `*.bin`), browser
profiles, logs, Netlify cache, the old source backup, the generated
marketing media (`TOTN-Marketing/assets/` images and `TOTN-Marketing/video/*.webm`),
and the older static landing page (`TOTN-Website/` with its deploy files
`TOTN-Website-deploy/`, `deploy-netlify.cmd`, and `TOTN-Website.site-id`).

## Release status

`releaseAccepted` stays false until a human completes `ACCEPTANCE.md` on a
clean Windows 10/11 PC.
