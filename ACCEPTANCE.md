# TOTN Desk — Clean-PC Acceptance Test

Run on a separate clean Windows 10 or Windows 11 PC. Set `releaseAccepted` to true only after all steps pass.

## Steps

1. Install the app-only (or full) installer. Confirm Start menu and desktop shortcuts appear.
2. Start TOTN Desk. Confirm it opens in Chrome or Edge app mode.
3. Open Library. Confirm the model list loads and a missing-model message is clear.
4. Download a GGUF model (Qwen3 4B recommended). Confirm progress, speed, ETA, and final SHA-256 check pass.
5. Load the model. Confirm the status changes from "No AI model selected" to the model name.
6. Open Ink. Send a message. Confirm a streamed reply appears and stays in history.
7. Generate flashcards from a reply. Confirm cards render and the Due button shows a count.
8. Import a .pptx and a .md or .pdf. Confirm sections appear and an AI explanation streams.
9. Export a study guide PDF. Confirm the file opens and has content.
10. Read an image with a vision model. Confirm OCR text appears.
11. Cancel and resume a download. Confirm the partial file survives and resumes.
12. Uninstall. Confirm the uninstaller asks before removing data.

## Result

- releaseAccepted: false (until a human completes all steps above)
- Date completed:
- Tester:
- Windows version:
- Notes:
EOF