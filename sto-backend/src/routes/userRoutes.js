const express = require('express');
const router = express.Router();
const { verifyAuth, requireRole } = require('../middleware/authMiddleware');
const { updateUser, deleteUser } = require('../controllers/userController');

router.patch('/:id', verifyAuth, requireRole('pimpinan'), updateUser);
router.delete('/:id', verifyAuth, requireRole('pimpinan'), deleteUser);

module.exports = router;
