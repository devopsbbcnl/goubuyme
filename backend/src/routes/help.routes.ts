import { Router } from 'express';
import { helpAskLimiter, helpFeedbackLimiter } from '../middleware/rateLimiter.middleware';
import * as h from '../controllers/help.controller';

// Help centre: public, read-only apart from questions and "was this helpful".
const router = Router();

router.get('/', h.listArticles);
router.post('/ask', helpAskLimiter, h.askQuestion);
router.get('/:slug', h.getArticle);
router.post('/:slug/feedback', helpFeedbackLimiter, h.sendFeedback);

export default router;
