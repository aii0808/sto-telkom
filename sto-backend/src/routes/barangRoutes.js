const express = require('express');
const router = express.Router();
const { verifyAuth, requireRole } = require('../middleware/authMiddleware');
const {
  getAllBarang,
  createBarang,
  updateBarang,
  tambahStok,
  deleteBarang,
  getAllSerialNumbers,
  registerSerialNumbers,
  updateSerialNumberStatus
} = require('../controllers/barangController');

// Daftar endpoint inventaris gudang & Pelacakan Serial Number ONT (SOP Telkom)
router.get('/seri', verifyAuth, getAllSerialNumbers);
router.post('/seri', verifyAuth, requireRole('gudang', 'pimpinan'), registerSerialNumbers);
router.patch('/seri/:sn/status', verifyAuth, requireRole('gudang', 'teknisi', 'pimpinan'), updateSerialNumberStatus);

router.get('/', verifyAuth, getAllBarang);
router.post('/', verifyAuth, requireRole('gudang', 'pimpinan'), createBarang);
router.put('/:id', verifyAuth, requireRole('gudang', 'pimpinan'), updateBarang);
router.patch('/:id/stok', verifyAuth, requireRole('gudang', 'pimpinan', 'teknisi'), tambahStok);
router.delete('/:id', verifyAuth, requireRole('gudang', 'pimpinan'), deleteBarang);

module.exports = router;