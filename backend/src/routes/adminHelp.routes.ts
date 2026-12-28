import { Router } from 'express';
import { verifyToken } from '../middleware/auth.middleware';
import { requireRole } from '../middleware/role.middleware';
import * as h from '../controllers/adminHelp.controller';

// Every admin role reads, OPERATIONS writes articles (audited), SUPER_ADMIN switches the paid assistant.
const router = Router();
const readAuth = [verifyToken, requireRole('SUPER_ADMIN', 'OPERATIONS_ADMIN', 'SUPPORT_ADMIN')];
const opsAuth = [verifyToken, requireRole('SUPER_ADMIN', 'OPERATIONS_ADMIN')];
const superAdminAuth = [verifyToken, requireRole('SUPER_ADMIN')];

router.get('/', ...readAuth, h.listHelp);
router.get('/insights', ...readAuth, h.helpInsights);
router.put('/ask', ...superAdminAuth, h.setAsk);
router.post('/', ...opsAuth, h.createHelp);
router.patch('/:id', ...opsAuth, h.updateHelp);
router.delete('/:id', ...opsAuth, h.deleteHelp);

export default router;
