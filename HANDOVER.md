# EduGate Developer Handover

This document gives a new developer a practical map of the repository, its important workflows, local setup, and security boundaries. It complements—not replaces—the package-specific documentation.

## What the system is

EduGate is a university registration and enrollment application for APSO University. It has three local packages:

- `edugate-frontend/`: React 19 and Vite application. It contains the public landing page and registration flow, plus Student, Admin, School Personnel, and Cashier portals.
- `edugate-backend/`: Express API using Firebase Admin Authentication and Firestore.
- `edugate-shared/`: CommonJS/ESM package for validation, error handling, and shared catalog/schedule helpers used by both applications.

The frontend is a browser-routed single-page application. Main routes are `/`, `/register`, `/login/student`, `/login/staff`, `/student`, `/admin`, `/school-personnel`, and `/cashier`. `/faculty` redirects to `/school-personnel`; the Firebase role claim for School Personnel remains `faculty`.

## Architecture and security boundaries

- `edugate-frontend/src/App.jsx` defines routes. `RequireRole` waits for Firebase auth initialization and checks the signed-in user's role before rendering protected portals.
- `edugate-frontend/src/api.js` obtains a Firebase ID token and sends it as a Bearer token with authenticated API requests.
- `edugate-backend/middleware/auth.js` verifies tokens with Firebase Admin and checks the token's role claim for each protected route. Keep authorization checks on the server; browser state and storage are never authorization.
- `edugate-backend/index.js` initializes Firebase Admin and mounts the API route groups. Route handlers and Firestore writes are under `edugate-backend/routes/`.
- `edugate-shared/` contains the cross-app validation/error contract. Prefer these validators over duplicating rules; run its self-check after changing shared exports.
- Registration draft recovery stores only non-sensitive progress in tab-scoped `sessionStorage`. Never persist passwords, auth tokens, or credentials in browser storage or URLs.
- Do not commit Firebase service-account credentials, `.env` files, or other secrets. The backend expects a local `edugate-backend/serviceAccountKey.json`, which is ignored by Git; obtain credentials through the project's approved secure process.
- User-facing frontend surfaces must not expose raw Firestore/document IDs, internal collection or field names, stack traces, raw API error codes, or developer-only configuration values. Use human-readable labels and structured selectors; show only intentional domain references (such as enrollment numbers or queue codes) when users need them.
- Map role and status codes to clear labels. Do not expose privileged fields or endpoints in unauthenticated or lower-privilege views; frontend visibility is not an authorization control, so backend role checks remain mandatory.

### Local API configuration caveat

The backend currently allows the Vite development origin `http://localhost:5173` and listens on port `5000` by default. Registration and password-reset requests use `VITE_API_URL`; normal sign-in uses Firebase client authentication. The shared authenticated `apiFetch` currently targets `http://localhost:5000` directly. Before using a different local origin or deploying, reconcile the API base URL and backend CORS configuration. `firebase.json` currently specifies the Firestore indexes file; do not assume Firebase Hosting or other deployment targets are configured here.

## Product flows to preserve

### Registration and access

Registration is a four-stage flow: student type, program details, personal information, and review. It has field-level validation, a non-sensitive session draft, and an unsaved-changes warning. Step 4 requires an explicit accuracy confirmation. For an authenticated student, Step 2 uses the server-loaded profile program code, or a unique active enrollment program code when the profile code is absent, if that program is in the active program list. It does not silently substitute the first program when an assignment cannot be verified. An unverified new applicant can request an email change before the enrollment deadline; the backend restricts this to the owning applicant, checks uniqueness, and rate-limits verification sends. Firebase `verifyBeforeUpdateEmail` applies the change only after confirmation, and the verified Auth email is synchronized to the student profile. Registration passwords must be 8–64 characters. Keep passwords out of persisted drafts.

Login entry screens are URL-driven. Protected routes must wait for Firebase auth restoration before redirecting, and role permissions must continue to be enforced by verified Firebase claims and backend middleware.

### New applicant and enrollment

New applicants first request an appointment to submit required documents. School Personnel records receipt and classification; enrollment remains gated until the applicable review steps are complete. Appointments use fixed morning and afternoon windows, configured closures/unavailable slots, and live capacity checks. Booking also depends on the current academic period being open and cannot extend past its end date in the Manila calendar. Morning and afternoon slots close at 12:00 PM and 5:00 PM PHT respectively; booking is revalidated server-side. The two core requirements are confirmed together, while Form 137 can remain pending when it is a follow-up document.

Regular students request a fixed batch; irregular students choose individual offerings. School Personnel reviews class requests. Once requests are decided, the student can review tuition and choose a payment plan; the Cashier records payment and provides the RAF. The student portal receives a limited payment/enrollment summary, while RAF viewing and printing are reserved for Cashier workflows.

### Administration

Admin tools manage academic periods, programs, subjects, curricula, offerings, School Personnel, Cashier accounts, audit logs, rooms, and tuition schedules. Be careful with Firestore changes: scripts and management screens may affect live academic data. Preview data-writing scripts first and follow their explicit dry-run/apply instructions.

## Local development and checks

Run commands from the indicated package directory in PowerShell:

```powershell
# Frontend
Set-Location .\edugate-frontend
npm install
npm run dev
npm run build
npm run lint
node --test

# Backend (requires approved local Firebase service-account credentials)
Set-Location ..\edugate-backend
npm install
node index.js
node --test

# Shared contracts
Set-Location ..\edugate-shared
npm install
npm run check
```

The backend package does not currently define a working `npm test` script; use Node's built-in test runner with `node --test`. The backend exposes `/api/health` for a process health check and `/api/db-check` for a Firestore connectivity check. Treat the latter as an operational diagnostic, not as a substitute for testing authenticated workflows.

Before handing off code, also run `git diff --check`. For UI or auth changes, test the relevant browser route and refresh behavior. For permission-sensitive work, verify both allowed and denied roles against the API, not only the rendered UI.

## Where to look next

- [Backend operations and Firestore workflows](./edugate-backend/README.md): audit index deployment, registration name-index backfill, offering setup, appointment closures, password reset, and Cashier/RAF operations.
- [Shared package contract](./edugate-shared/README.md): module entry points, error handling, validation helpers, catalog grouping, and schedule helpers.
- `edugate-frontend/src/pages/`: main dashboards, landing page, and registration page.
- `edugate-frontend/src/components/`: portal workflows and management forms.
- `edugate-frontend/src/utils/` and `edugate-frontend/src/lib/`: shared frontend routing, validation, safe session-state, and workflow helpers.
- `edugate-backend/routes/`: API authorization and business rules.
- `edugate-backend/lib/`: backend domain logic with focused unit tests.
- `edugate-backend/scripts/`: operational scripts; inspect each script's dry-run and write behavior before use.

## Current checkout handoff

At the time this handover was written, the worktree was not clean and contained uncommitted changes across route/auth handling, form validation, appointment scheduling, enrollment/Cashier flows, and related helpers/tests. Start with `git status --short` and inspect the relevant diffs before editing, reverting, or committing anything. Do not assume these changes are already merged or safe to discard.

The current engineering priorities are to preserve the established enrollment gates and backend authorization while improving input validation, safe refresh/draft behavior, appointment availability correctness, and clear role-specific workflows. Confirm current issues and test results with the project owner before treating any task as complete.
