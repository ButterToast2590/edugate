require('dotenv').config()
const express = require('express')
const cors = require('cors')
const { initializeApp, cert } = require('firebase-admin/app')
const { getFirestore } = require('firebase-admin/firestore')
const { sendError } = require('edugate-shared')
const serviceAccount = require('./serviceAccountKey.json')
const { requireRole } = require('./middleware/auth')

let db
try {
  initializeApp({ credential: cert(serviceAccount) })
  db = getFirestore()
} catch (error) {
  console.error('[Firebase Admin initialization]', {
    code: error?.code ?? null,
    message: error?.message || String(error),
    stack: error?.stack || null,
  })
  throw error
}

const app = express()
app.use(cors({ origin: 'http://localhost:5173' }))
app.use(express.json())

app.get('/api/admin/ping', requireRole('admin'), (req, res) => {
  res.json({ message: 'Hello admin', uid: req.user.uid })
})

// Is the server alive?
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok' })
})

// Can the server talk to Firestore?
app.get('/api/db-check', async (req, res) => {
  try {
    const snap = await db.collection('users').limit(1).get()
    res.json({ connected: true, documentsFound: snap.size })
  } catch (error) {
    return sendError(res, error, {
      context: 'GET /api/db-check',
      extraFields: { connected: false },
    })
  }
})

app.use('/api/academic-periods', require('./routes/academicPeriods'))
app.use('/api/programs', require('./routes/programs'))
app.use('/api/subjects', require('./routes/subjects'))
app.use('/api/faculty', require('./routes/faculty'))
app.use('/api/cashier-accounts', require('./routes/cashierAccounts'))
app.use('/api/faculty-appointments', require('./routes/facultyAppointments'))
app.use('/api/enrollment-personnel', require('./routes/enrollmentPersonnel'))
app.use('/api/curricula', require('./routes/curricula'))
app.use('/api/offerings', require('./routes/offerings'))
app.use('/api/admin/audit-logs', require('./routes/auditLogs'))
app.use('/api/tuition-fees', require('./routes/tuitionFees'))
app.use('/api/cashier', require('./routes/cashier'))
app.use('/api/rooms', require('./routes/rooms'))
app.use('/api/students', require('./routes/students'))

// Catch-all so errors come back as JSON (must stay after all the routes)
app.use((err, req, res, next) => {
  sendError(res, err, { context: 'Express error handler' })
})

const PORT = process.env.PORT || 5000
app.listen(PORT, () => {
  console.log(`EduGate API running on http://localhost:${PORT}`)
})