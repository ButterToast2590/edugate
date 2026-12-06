# edugate-shared

Shared error handling and input validation for EduGate's CommonJS backend and
Vite frontend. The package has no database or React dependencies.

Both apps install it from the sibling directory with
`"edugate-shared": "file:../edugate-shared"`.

Backend usage:

```js
const { HttpError, sendError, readMobile } = require('edugate-shared')
```

Frontend usage:

```js
import shared from 'edugate-shared'
import { normalizeStatus } from 'edugate-shared'

const { cleanMobile, readMobile } = shared
```

The package provides a CommonJS entry for Node `require` and an ESM entry for
frontend imports. `normalizeStatus` is available as a named ESM export. The
frontend's `vite.config.js` includes the package in `optimizeDeps`.

`HttpError` supports HTTP statuses 400, 401, 403, 404, 409, and 500.
`sendError` returns `{ error, field? }`; unexpected and malformed request
errors are logged server-side and return the friendly generic message.
`readMobile` accepts only an optional/required 11-digit number beginning with
`09`; `cleanMobile` is the typing helper and strips non-digits while enforcing
that prefix and length.
`normalizeStatus` trims and uppercases stored status values, using a supplied
fallback (or `ACTIVE`) when the value is missing or blank.
Course/catalog helpers are also exported for both module systems:
`normalizeCourseKey` and `courseCodesMatch` standardize case and identify
versioned course codes; `findCurriculumByCourseCode` resolves exact, case-
insensitive, or unique family matches; `filterAndGroupSubjects`,
`filterAndGroupOfferings`, and `groupCurriculumPlacements` share the Admin and
backend course/year/semester grouping rules. Schedule helpers validate
structured slots, produce legacy display summaries, and identify overlapping
room, instructor, or section reservations within one academic period.

Run `npm run check` in this directory to verify the shared contract.
