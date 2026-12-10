const express = require('express');
const router = express.Router();
const { verifyAuth, requireRole } = require('../middleware/authMiddleware');
const {
  getAllPermohonan,
  createPermohonan,
  getPermohonanPending,
  approvePermohonan,
  rejectPermohonan,
  releasePermohonan,
} = require('../controllers/permohonanController');

router.get('/', verifyAuth, getAllPermohonan);
router.post('/', verifyAuth, requireRole('teknisi', 'pimpinan'), createPermohonan);
router.get('/pending', verifyAuth, requireRole('pimpinan', 'gudang'), getPermohonanPending);
router.patch('/:id/approve', verifyAuth, requireRole('pimpinan'), approvePermohonan);
router.patch('/:id/reject', verifyAuth, requireRole('pimpinan'), rejectPermohonan);
router.patch('/:id/release', verifyAuth, requireRole('gudang', 'pimpinan'), releasePermohonan);

module.exports = router;