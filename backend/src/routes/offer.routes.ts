import { Router } from 'express';
import { getOffers, getFeaturedOffer } from '../controllers/offer.controller';
import { verifyToken } from '../middleware/auth.middleware';

const router = Router();

// Public: the website shows this offer to visitors who haven't signed in.
router.get('/featured', getFeaturedOffer);
router.get('/', verifyToken, getOffers);

export default router;
