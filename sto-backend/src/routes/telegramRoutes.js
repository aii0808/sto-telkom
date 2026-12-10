const express = require('express');
const router = express.Router();
const { verifyAuth, requireRole } = require('../middleware/authMiddleware');
const { getStatus, syncUpdates, setChatId, sendTestMessage, sendMessage } = require('../controllers/telegramController');

// Proteksi seluruh endpoint admin/relay Telegram agar tidak bisa disalahgunakan publik
router.get('/status', verifyAuth, requireRole('pimpinan'), getStatus);
router.get('/updates', verifyAuth, requireRole('pimpinan'), syncUpdates);
router.post('/sync', verifyAuth, requireRole('pimpinan'), syncUpdates);
router.post('/set-chat', verifyAuth, requireRole('pimpinan'), setChatId);
router.post('/add-chat', verifyAuth, requireRole('pimpinan'), setChatId);
router.post('/test', verifyAuth, requireRole('pimpinan'), sendTestMessage);
router.post('/send', verifyAuth, sendMessage);

module.exports = router;
