const express = require('express');
const router = express.Router();
const { verifyAuth, requireRole } = require('../middleware/authMiddleware');
const {
  getAllOdp,
  createOdp,
  updateOdp,
  deleteOdp,
  patchPortOdp
} = require('../controllers/odpController');

router.get('/', verifyAuth, getAllOdp);
router.post('/', verifyAuth, requireRole('pimpinan'), createOdp);
router.put('/:id', verifyAuth, requireRole('pimpinan'), updateOdp);
router.delete('/:id', verifyAuth, requireRole('pimpinan'), deleteOdp);
router.patch('/:id/port', verifyAuth, requireRole('pimpinan', 'teknisi'), patchPortOdp);

module.exports = router;
