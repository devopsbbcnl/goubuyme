import { Router } from 'express';
import { verifyToken } from '../middleware/auth.middleware';
import { requireRole } from '../middleware/role.middleware';
import * as f from '../controllers/forecast.controller';

const router = Router();
const readAuth = [verifyToken, requireRole('SUPER_ADMIN', 'OPERATIONS_ADMIN', 'SUPPORT_ADMIN')];
const opsAuth = [verifyToken, requireRole('SUPER_ADMIN', 'OPERATIONS_ADMIN')];
const superAdminAuth = [verifyToken, requireRole('SUPER_ADMIN')];

router.get('/overview', ...readAuth, f.getOverview);
router.get('/latest', ...readAuth, f.listLatest);
router.get('/resolved', ...readAuth, f.listResolved);
router.get('/anomalies', ...readAuth, f.getAnomalies);
router.post('/run', ...opsAuth, f.runNow);
router.get('/export/predictions.csv', ...superAdminAuth, f.exportPredictions);

export default router;
