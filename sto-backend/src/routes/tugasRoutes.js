const express = require('express');
const router = express.Router();
const upload = require('../config/multerConfig');
const { verifyAuth, requireRole } = require('../middleware/authMiddleware');
const {
  getAllTugas,
  createTugas,
  updateTugas,
  deleteTugas,
  claimTugas,
  getOpenTugas,
  getTugasByTeknisi,
  selesaikanTugas,
  getTugasAktif,
  checkInTugas,
  closeTugas,
  approveBastp
} = require('../controllers/tugasController');

// Endpoint Manajemen Tiket Tugas STO
router.get('/', verifyAuth, getAllTugas);
router.post('/', verifyAuth, requireRole('pimpinan'), createTugas);
router.get('/open', verifyAuth, getOpenTugas);
router.get('/aktif', verifyAuth, getTugasAktif);
router.get('/teknisi/:id', verifyAuth, getTugasByTeknisi);
router.put('/:id', verifyAuth, requireRole('pimpinan'), updateTugas);
router.delete('/:id', verifyAuth, requireRole('pimpinan'), deleteTugas);
router.patch('/:id/claim', verifyAuth, requireRole('teknisi', 'pimpinan'), claimTugas);
router.post('/:id/claim', verifyAuth, requireRole('teknisi', 'pimpinan'), claimTugas);
router.patch('/:id/checkin', verifyAuth, requireRole('teknisi', 'pimpinan'), checkInTugas);
router.post('/:id/checkin', verifyAuth, requireRole('teknisi', 'pimpinan'), checkInTugas);
router.put('/:id/close', verifyAuth, requireRole('teknisi', 'pimpinan'), closeTugas);
router.post('/:id/close', verifyAuth, requireRole('teknisi', 'pimpinan'), closeTugas);
router.patch('/:id/approve-bastp', verifyAuth, requireRole('pimpinan'), approveBastp);
router.patch('/:id/selesai', verifyAuth, requireRole('teknisi', 'pimpinan'), upload.single('foto'), selesaikanTugas);

module.exports = router;