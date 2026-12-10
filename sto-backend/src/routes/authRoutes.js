const express = require('express');
const router = express.Router();
const { login, getMe, register, getTeknisiList, magicLogin } = require('../controllers/authController');
const { verifyAuth } = require('../middleware/authMiddleware');

router.post('/login', login);
router.get('/me', verifyAuth, getMe);
router.post('/register', register);
router.get('/teknisi', verifyAuth, getTeknisiList);
router.get('/magic-login', magicLogin);
router.post('/magic-login', magicLogin);

module.exports = router;