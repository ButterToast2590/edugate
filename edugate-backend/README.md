# Backend Operations

## Student name uniqueness index

Before deploying the registration check, stop the API and run this one-time, repeatable backfill from `edugate-backend`:

```powershell
node scripts/backfillStudentNameIndex.js
```

The script uses the local `serviceAccountKey.json` and indexes existing student profiles by normalized first, middle, and last name. Public registration returns a temporary-unavailable response until `systemSettings/studentNameIndex` is marked ready. The script leaves the index not ready if any existing student profile lacks a first or last name; fill in those profiles, then rerun the script.

If multiple existing profiles have the same normalized full name, the backfill records every UID under one reserved name key and reports the number of duplicate name groups. Review those profiles; the index prevents new matching registrations but does not merge or modify existing accounts. Rerun the script after resolving records or when indexing newly imported student profiles.

## New applicant document and enrollment flow

New applicants use the student portal's document-submission appointment before class enrollment:

- The student confirms the core requirements (PSA Birth Certificate and Chest X-Ray / Medical Certificate), selects a fixed appointment slot, and requests an appointment. Form 137 can be marked **To Follow / Pending Release**.
- The appointment is stored in `freshmanAppointments` for compatibility with existing queue records. A new request has status `PENDING`; the appointment includes `purpose: DOCUMENT_SUBMISSION`.
- Faculty records physical receipt in the same record. `documentSubmissionStatus` becomes `RECEIVED` only when both core requirements are received. Form 137 has its own `RECEIVED` / `TO_FOLLOW` state and optional deadline in `users/{uid}.followUpDeadlines.FORM_137`.
- For Shiftee and Transferee applicants, recording Form 137 as received enables the faculty credited-unit classification endpoint. Freshmen are assigned `REGULAR` after faculty marks the core requirements verified.
- Class enrollment is blocked for new applicants until document receipt and classification are complete. Faculty then approves or rejects each pending class request. Approved sections appear in the student's **Schedule / RAF** tab; use **Print / Save as PDF** to create a local copy.

The backend enforces these transitions; frontend states are informational only. The relevant route groups are mounted at `/api/students` and `/api/faculty-appointments`.

## Registration password policy

New applicant passwords must contain 8–64 characters. Registration validates the limit in both the form and API before creating the Firebase Authentication user. No uppercase, lowercase, number, or symbol requirement is currently applied.
