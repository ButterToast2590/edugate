# Backend Operations

## Admin Audit Log index

The role-filtered Admin Audit Log requires the composite index defined in
`edugate-backend/firestore.indexes.json`. Deploy the index from the repository
root with `firebase deploy --only firestore:indexes --project <firebase-project-id>`.
This deploys the query index only; it does not seed, clear, or modify Firestore documents.

## Tuition & Fees and Cashier handoff

The Admin Tuition & Fees tab stores one schedule per academic period and course
in `tuitionFeeSchedules`. Tuition is configured as a per-unit PHP rate, with up
to 30 named fixed fee items. Amounts are validated to two decimal places and
stored as integer cents. Editing or deleting a schedule does not create
assessments or modify student enrollment records; payment processing and
receipts are not part of this workflow.

Course codes are displayed in uppercase. Backend lookups match existing
program and curriculum document IDs or stored course codes without regard to
capitalization; existing Firestore document IDs and data are not renamed.

After all Faculty class requests for a student's current-period load are
decided, a student can review the tuition assessment and select a 30% Low or
50% High down-payment option. The opaque 12-character Cashier code is stored in
`cashierHandoffs`, keyed by student UID and period, and is only returned after
the plan is saved. A later pending request pauses the handoff and clears the
selected plan; final review reactivates the same code, and the student must
confirm the updated assessment. The code is unavailable while any class request
for that period is awaiting Faculty review.

Cashiers use `GET /api/cashier/lookup?code=...` to review the student and
itemized assessment, then `POST /api/cashier/payments` with the code, selected
Low (30%), High (50%), or Full (100%) plan, exact amount in integer cents,
payment method, and receipt/reference number. The API recalculates and validates
the exact amount and records the payment idempotently in `studentPayments`,
including the server timestamp and Cashier identity. A successful settlement
creates the period RAF in `rafRecords` and marks the handoff paid. Only the
Cashier lookup returns RAF contents for viewing and printing; the Student
Dashboard receives enrollment status and a limited payment summary, not an RAF
copy. These routes do not connect to a payment gateway or reseed Firestore.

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
- For Shiftee and Transferee applicants, recording Form 137 as received enables Faculty review of prior-term checklist grades. Student-entered grades remain unverified and do not count as credit or satisfy prerequisites. Faculty-verified passing credits determine `REGULAR` (no verified credits) versus `IRREGULAR` (one or more verified credits).
- Class enrollment is blocked for new applicants until document receipt and classification are complete. Regular students submit a fixed batch; irregular students select individual offerings. Faculty approves or rejects each request. After Faculty review, the student selects a payment plan and the Cashier settles payment and releases the RAF. The student sees enrollment confirmation and payment summary; only Cashier staff can view or print the RAF.

The backend enforces these transitions; frontend states are informational only. The relevant route groups are mounted at `/api/students` and `/api/faculty-appointments`.

## Registration password policy

New applicant passwords must contain 8–64 characters. Registration validates the limit in both the form and API before creating the Firebase Authentication user. No uppercase, lowercase, number, or symbol requirement is currently applied.
