# Bank Statement and Notes matching

Open **Transactions -> Bank <-> Notes** (or the "Bank <-> Notes matching" card on Home).

- Five counts, which are also the view buttons: Total Bank Statement, Total Notes, Matched, Unmatched Bank, Unmatched Notes.
- Bank rows and Notes entries are separate cards, each labelled with its source. Month filter or All months.
- Automatic match: amount within the tolerance, date within the window, direction (expense = debit), description / party name
  (one-letter spelling slips allowed). Uncertain pairs stay in the unmatched lists as "Possible match" with a Yes button.
- One bank row can be matched only once, also across month boundaries.
- Match manually from either side; Undo match at any time. An undone pair is not re-matched automatically.
- Cash entries are never matched automatically (they can be matched by hand).

## Fixed
- "Yes, same transaction" did nothing useful on Approved entries (it was refused), and "Not this one" was silently ignored.
- Matching ran month by month, so two entries on either side of a month end could claim the same bank row.
- The same payment repeated on consecutive days was flagged as ambiguous instead of matched day by day.
- The Bank <-> Notes screen had no buttons to get back to the other Transactions views.

## Data
No database migration. A confirmed match is the existing `link` field on the Notes entry, so backup, restore and cloud sync
carry it. Matching never changes amounts, dates, approval status, bank rows or ledger totals.

## Tests
`node --test tests/*.test.js` and `node tests/match-browser-test.js`.
