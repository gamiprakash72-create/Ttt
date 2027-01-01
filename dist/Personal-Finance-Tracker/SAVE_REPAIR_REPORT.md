# Add Income / Expense saving - investigation report

**Result: I could NOT reproduce a saving failure, so I changed no application code.** I did not invent a fix. The exact wording of your "Verify and Save" error was not in your message, and I cannot see your phone.

## What I checked (all LOCAL tests in Chromium; nothing touched your Supabase project or your real data)
- Income and Expense are added under **Notes > Daily** (and manual bank entries under Transactions). I read both code paths, the storage layer (`js/store.js`, `persist`, read-back verification) and the failure banner.
- New test `tests/save-stress-test.js` (11 checks, all pass):
  - 12 consecutive income/expense adds, all kept, stored in IndexedDB, nothing pending; same amounts after a reload; no JS errors
  - double-tap on Add never silently creates two entries
  - IndexedDB unavailable: the entry stays and the app falls back to local storage, still there after reload
  - a failed IndexedDB write (quota error): the app reports it, keeps the entry on screen, Retry saves it, it survives a reload
  - adding while offline works and is stored on the device
- Whole suite re-run, all green: unit 96, browser 41, notes 52, ledger 8, audit 28 (income, expense, balance, monthly and category totals), edge 16, v132 104, v133 109, v135 83, pdf 17, email-auth 124, connection 22, save 11, pwa 117. `check:fresh` OK.

## Why you may still see it
The app saves every change and reads it back to confirm it ("Saved and verified"). If the browser blocks storage, the message is shown on purpose instead of a fake success. You have been running the file in an Android in-app viewer (`appassets.androidplatform.net`); such viewers can block or wipe storage and network. That is a likely, **unconfirmed**, explanation. Open the file in Chrome instead.

## What I need from you
The exact text of the message (screenshot), and where it appears (Notes > Daily "Add income", Transactions "Add transaction", the passphrase "Create and continue", Approve, or a backup/sync). Also whether it happens in Chrome. With that I can fix the real cause.

Data safety: nothing was deleted, reset or migrated; no SQL was run.
