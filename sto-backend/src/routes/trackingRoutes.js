const express = require('express');
const router = express.Router();
const { verifyAuth, requireRole } = require('../middleware/authMiddleware');
const { updateTracking, getTrackingByTugas } = require('../controllers/trackingController');

router.post('/', verifyAuth, requireRole('teknisi', 'pimpinan'), updateTracking);
router.post('/update', verifyAuth, requireRole('teknisi', 'pimpinan'), updateTracking);
router.get('/:tugas_id', verifyAuth, getTrackingByTugas);

module.exports = router;