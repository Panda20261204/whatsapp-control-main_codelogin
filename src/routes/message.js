const Router = require('koa-router');
const messageController = require('../controllers/message');
const { validateMessage, validateBulkMessages } = require('../middleware/validation');

const router = new Router();

router.post('/',  messageController.sendMessage);
router.post('/link',  messageController.sendLinkMessage);

router.post('/bulk', validateBulkMessages, messageController.sendBulkMessages);

router.post('/history', messageController.getMessageHistory);

module.exports = router;
