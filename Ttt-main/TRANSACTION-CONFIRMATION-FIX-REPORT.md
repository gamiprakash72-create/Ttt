# Transaction confirmation button fix report

## Fix applied
- Set the `Yes, same transaction`, `Not this one`, and alternative `Use this` controls to `type="button"` so they cannot accidentally submit a surrounding form and reload the page.
- Changed Notes action delegation to capture-phase click handling and added a composed-path fallback for mobile WebViews, so parent handlers cannot swallow the tap before the Notes action runs.
- Added a visible fallback error message if the action throws.
- Kept the existing confirmation validation and non-destructive link behavior: the Notes entry is linked to the selected bank transaction; amounts and bank rows are not changed.
- Regenerated standalone HTML and hosted `dist/` builds for both project copies in this archive.

## Checks
- `node --check js/notes-ui.js`: passed.
- `node --test tests/notes-core.test.js`: 21 tests passed.
- `node tests/notes-browser-test.js`: not run; Playwright is not installed in this environment. Complete a real-device click test after deployment.

## Deployment note
Upload the updated project files to the existing GitHub repository. After deployment, fully close and reopen the app. If the old PWA remains cached, clear the site's cached data or unregister/reinstall the PWA. After confirming a match, use the app's Manual Save control if it indicates unsaved changes.
