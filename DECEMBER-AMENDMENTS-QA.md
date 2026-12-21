# Amendments: December 2026

## Scope
- Known hypertension is now Yes / No / Don't know. New column `known_hypertension_status`; the old `known_hypertension` boolean is kept (Yes = true, No = false, Don't know = null) and is now nullable. Earlier records show their old Yes/No.
- New anonymous tally of people offered a check who declined: table `declined_offers` (volunteer, location, date, optional reason up to 300 characters, test flag). No name, DOB or contact details are collected or accepted.
- Volunteer home: new "Offered a check, said no" button and page.
- Admin: Uptake (offered / had a check / declined / %), Known hypertension counts, declines list with test toggle, declines CSV export. Screenings CSV gains `knownHypertensionStatus`.
- Migration runs on start-up (`ALTER TABLE ... ADD COLUMN IF NOT EXISTS`, `DROP NOT NULL`, `CREATE TABLE IF NOT EXISTS`). No changes to existing records.

## Verification completed
- TypeScript check, production build and all 47 unit tests passed (5 new).
- Local production server with a fictional database: Don't know screening saved with status "Don't know" and boolean null; decline saved; wrong volunteer code 401; blank location 422; admin endpoints require password; test toggle works; both CSVs correct.
- Browser check at 390px (volunteer home, decline page) and 1280px (admin); no console errors.
- All testing used the sandbox's local database, not the Render database.

## Release status
Branch only. Merge to main to deploy via the existing Render service, then do one test decline and mark it as a test in admin.
