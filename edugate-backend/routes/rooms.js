const express = require('express')
const { getFirestore } = require('firebase-admin/firestore')
const { requireRole } = require('../middleware/auth')
const { sendError } = require('edugate-shared')

const router = express.Router()

router.get('/', requireRole('admin'), async (req, res) => {
  try {
    const snapshot = await getFirestore().collection('rooms').get()
    const rooms = snapshot.docs
      .map((document) => {
        const roomData = document.data()
        return {
          id: document.id,
          roomCode: String(roomData.room_code ?? '').trim() || document.id,
          floor: String(roomData.floor ?? '').trim(),
          roomType: String(roomData.room_type ?? '').trim(),
        }
      })
      .sort((first, second) => first.roomCode.localeCompare(second.roomCode))

    res.json(rooms)
  } catch (error) {
    sendError(res, error)
  }
})

module.exports = router
