const express = require('express');
const router = express.Router();
const { verifyAuth } = require('../middleware/authMiddleware');
const { getLaporan, getLaporanById } = require('../controllers/laporanController');

router.get('/', verifyAuth, getLaporan);
router.get('/:id', verifyAuth, getLaporanById);

module.exports = router;