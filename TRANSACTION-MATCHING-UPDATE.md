# Transaction matching update

Added a **Bank ↔ Notes** view inside the existing Transactions section.

- Uses the existing Notes reconciliation engine and current selected month.
- Shows matched items together and keeps unmatched Notes and unmatched bank statement rows in separate sections.
- Keeps existing reconciliation actions (confirm, unlink, manual link, add to Notes, ignore, approve/reopen) working through the existing Notes handlers.
- Does not alter or delete original bank statement transactions or Notes entries merely by opening the comparison view.

Validation: all 96 unit tests passed. Browser tests could not run because Playwright is not installed in this environment.
