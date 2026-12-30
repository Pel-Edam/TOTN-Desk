# Custom Study Template Plugin Slot (Design Only)

Status: design only. No code is implemented yet.

## Goal

Let a user add their own study template that turns a source file into study-guide
sections. A template is a small JavaScript module. TOTN loads it on demand and
runs it inside a sandboxed helper. The template returns sections in the same
shape as `readPptx`, `readTextDeck`, and `readPdf`.

## Template format

A template is a single `.mjs` file with one default export:

```js
export default {
  id: 'my-template',          // unique, lowercase, hyphens
  name: 'My Template',        // shown in the import menu
  accepts: ['.csv', '.json'], // file extensions this template handles
  async parse(file, context) {
    // file: { name, arrayBuffer() }
    // context: { fetchImpl, notify }
    // return: { title, sourceName, sections, warnings }
    return { title: 'My guide', sourceName: file.name, sections: [], warnings: [] };
  },
};
```

Rules:
- `accepts` lists extensions. The import menu shows the template only for those
  extensions.
- `parse` must return sections with the same fields as other importers:
  `id`, `slideNumber`, `title`, `points`, `speakerNotes`, `explanation`,
  `warnings`, `hidden`, `images`, `charts`, `smartArt`.
- `parse` must not touch the network unless `context.fetchImpl` is used.
- A template may throw. TOTN shows the error and falls back to the built-in
  importer when one exists.

## Loading point

1. TOTN scans a folder named `templates/` next to the install folder at startup.
   Each `.mjs` file in that folder is a candidate template.
2. The user can also pick a template file through the import dialog.
   The chosen file is copied into `templates/` and loaded on the next start.
3. Templates are loaded with a dynamic `import()` of a `file://` URL.
   Load failures are reported as warnings and do not block startup.
4. Loaded templates appear in the import menu grouped under "Custom templates".
5. Each template registers its accepted extensions. When the user picks a file,
   TOTN matches the extension to templates and shows a chooser if more than one
   matches.

## How a template turns into sections

1. The user selects a file in the import dialog.
2. TOTN picks the template for that extension. If several match, it asks.
3. TOTN reads the file into an `ArrayBuffer`.
4. TOTN calls `template.parse(file, context)`.
5. TOTN validates the result:
   - `sections` is an array with 1 to 100 items.
   - Each section has `title` and `points`.
   - Missing fields are filled with defaults.
6. TOTN passes the result to the existing guide builder, the same path used by
   `readPptx`, `readTextDeck`, and `readPdf`.
7. The new guide opens in the Study tab.

## Security and limits

- Templates run in the renderer process. They have access to the same APIs as
  the app. A template from an untrusted source can run arbitrary code.
- TOTN shows a warning the first time a new template is loaded.
- Templates cannot write files. They receive a read-only `file` object.
- Templates are not signed. Trust is the user's choice.

## Out of scope for this design

- A template marketplace or download site.
- Sandboxing beyond the existing renderer process.
- Versioning or update checks for templates.

## Next step

Implement the loader and the import-menu integration after the core importer
path is stable. No timeline is set.
EOF