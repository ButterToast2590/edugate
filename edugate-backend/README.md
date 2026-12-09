# Backend Operations

## Admin Audit Log index

The role-filtered Admin Audit Log requires the composite index defined in
`edugate-backend/firestore.indexes.json`. Deploy the index from the repository
root with `firebase deploy --only firestore:indexes --project <firebase-project-id>`.
This deploys the query index only; it does not seed, clear, or modify Firestore documents.

## Cashier account administration

Admins manage Cashier accounts through `GET` and `POST /api/cashier-accounts`
and `PATCH /api/cashier-accounts/:uid/status`. New accounts receive the
`cashier` Firebase role and a generated temporary password shown only once.
Deactivation disables the Firebase account and revokes refresh tokens.
Creation and status changes are recorded in the Admin Audit Log.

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

After all School Personnel class requests for a student's current-period load are
decided, a student can review the tuition assessment and select a 30% Low or
50% High down-payment option. The opaque 12-character Cashier code is stored in
`cashierHandoffs`, keyed by student UID and period, and is only returned after
the plan is saved. A later pending request pauses the handoff and clears the
selected plan; final review reactivates the same code, and the student must
confirm the updated assessment. The code is unavailable while any class request
for that period is awaiting School Personnel review.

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

## BSIT Year 1 offering schedule setup

`scripts/upsertBSITYearOneOfferings.js` can preview or upsert the nine
`BSIT-26-01` Year 1, Semester 1 offerings for `2026-2027-S1`. It defaults to
dry-run and writes only when both `APPLY=true` and `DRY_RUN=false` are set.
Use `--sections BSIT-101,BSIT-102` (or repeat `--section`) to target multiple
sections. Without `--config`, newly created offerings remain closed.

For schedule setup, provide a JSON file with an entry for each of the nine
curriculum subject codes in every selected section:

```json
{
  "sections": {
    "BSIT-101": {
      "CITE1003": {
        "instructorUid": "FACULTY_UID",
        "room": "ROOM_CODE",
        "scheduleSlots": [
          { "day": "Monday", "startTime": "07:00", "endTime": "08:00" }
        ],
        "status": "OPEN"
      }
    }
  }
}
```

The abbreviated example above must be expanded to all nine target subjects.
Rooms must resolve to records in `rooms`, and instructors must be active
School Personnel (`role: "faculty"`) in `users`. Each slot must be at least one
hour, between 7:00 AM and 7:00 PM; a slot-level `room` overrides the subject's
default `room`. The script validates room/instructor references and schedule
conflicts, prints the full proposed slots and assignments during dry-run, and
refuses config-based schedule updates to offerings with enrollment history.

Preview first:

```powershell
node scripts/upsertBSITYearOneOfferings.js --sections BSIT-101,BSIT-102 --config .\offering-assignments.json
```

Only after reviewing the preview, explicitly enable writes in the current
PowerShell session and run the same command:

```powershell
$env:APPLY = "true"
$env:DRY_RUN = "false"
node scripts/upsertBSITYearOneOfferings.js --sections BSIT-101,BSIT-102 --config .\offering-assignments.json
```

The script merges into `offerings` only; it does not alter `subjects`,
`curricula`, `users`, or `edugate-backend/env`.

To list resource identifiers without accessing the offerings collection:

```powershell
node scripts/upsertBSITYearOneOfferings.js --list-resources
```

To create a local JSON template using active faculty UIDs and registered room
codes, with one-hour weekday slots checked against current period offerings:

```powershell
node scripts/upsertBSITYearOneOfferings.js --write-sample-config .\offering-assignments.json
```

Sample generation defaults to `BSIT-101`; pass `--section` or `--sections` to
choose other or multiple sections. It never writes to Firestore and refuses to
overwrite an existing output file. Review and edit the generated schedule
before using it with the regular dry-run/apply workflow above.

## New applicant document and enrollment flow

New applicants use the student portal's document-submission appointment before class enrollment:

- The student confirms the core requirements (PSA Birth Certificate and Chest X-Ray / Medical Certificate), selects a fixed appointment slot, and requests an appointment. Form 137 can be marked **To Follow / Pending Release**.
- The appointment is stored in `freshmanAppointments` for compatibility with existing queue records. A new request has status `PENDING`; the appointment includes `purpose: DOCUMENT_SUBMISSION`.
- School Personnel lookup uses the enrollment number, queue code, or student UID as plain text. QR generation and QR payload parsing are not used.
- School Personnel records physical receipt in the same record. `documentSubmissionStatus` becomes `RECEIVED` only when both core requirements are received. Form 137 has its own `RECEIVED` / `TO_FOLLOW` state and optional deadline in `users/{uid}.followUpDeadlines.FORM_137`.
- For Shiftee and Transferee applicants, recording Form 137 as received enables School Personnel review of prior-term checklist grades. Student-entered grades remain unverified and do not count as credit or satisfy prerequisites. School Personnel-verified passing credits determine `REGULAR` (no verified credits) versus `IRREGULAR` (one or more verified credits).
- Class enrollment is blocked for new applicants until document receipt and classification are complete. Regular students submit a fixed batch; irregular students select individual offerings. School Personnel approves or rejects each request. After School Personnel review, the student selects a payment plan and the Cashier settles payment and releases the RAF. The student sees enrollment confirmation and payment summary; only Cashier staff can view or print the RAF.

The backend enforces these transitions; frontend states are informational only. The relevant route groups are mounted at `/api/students` and `/api/faculty-appointments`.

Appointment windows are fixed at 8:00 AM–12:00 PM and 1:00 PM–5:00 PM PHT.
To close a specific date, create `appointmentClosures/{YYYY-MM-DD}` with
`isClosed: true` and `closureType: HOLIDAY`, `CAMPUS_CLOSURE`, or `OTHER`;
an optional `reason` is shown to students. A single time window can be
deactivated in `appointmentSlots/{YYYY-MM-DD}__{AM_08_12|PM_01_05}` with
`isOpen: false` and an optional `unavailableReason`. A configured capacity of
zero closes a window. Appointment availability counts active `BOOKED` and
`PENDING` records in `freshmanAppointments`, rather than relying on a possibly
stale slot counter. Booking is also disabled unless the current academic period
is open; the API enforces the same rule transactionally. Each booking
transaction reads and updates the deterministic slot document for its date and
window, so simultaneous requests for the last place serialize; the losing
request receives a `409` and must choose another available slot. A student
cannot submit a duplicate appointment for their current active date and window;
they must choose another slot or cancel the current appointment first.

## Registration password policy

New applicant passwords must contain 8–64 characters. Registration validates the limit in both the form and API before creating the Firebase Authentication user. No uppercase, lowercase, number, or symbol requirement is currently applied.

## Student password reset

Students reset passwords using their personal email. The public
`POST /api/students/forgot-password` endpoint validates the personal email
format, applies a 3-attempt-per-15-minute limit per email and per IP, and
returns the same success response whether or not a matching student account
exists. The login UI starts a 60-second submit cooldown after a request and
shows friendly cooldown feedback. Firebase Authentication sends the actual
password-reset email for eligible student accounts through a server-side
Identity Toolkit request; the backend does not expose account existence or
reset links.
