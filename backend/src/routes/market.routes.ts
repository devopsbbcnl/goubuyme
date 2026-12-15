import { Router } from 'express';
import { verifyToken } from '../middleware/auth.middleware';
import { requireRole } from '../middleware/role.middleware';
import * as m from '../controllers/market.controller';

// Market intelligence: every admin role reads, OPERATIONS changes (audited), SUPER_ADMIN exports.
const router = Router();
const readAuth = [verifyToken, requireRole('SUPER_ADMIN', 'OPERATIONS_ADMIN', 'SUPPORT_ADMIN')];
const opsAuth = [verifyToken, requireRole('SUPER_ADMIN', 'OPERATIONS_ADMIN')];
const superAdminAuth = [verifyToken, requireRole('SUPER_ADMIN')];

router.get('/summary', ...readAuth, m.getSummary);
router.get('/states', ...readAuth, m.getStates);
router.get('/prices', ...readAuth, m.getPrices);
router.get('/affordability', ...readAuth, m.getAffordability);
router.get('/signals', ...readAuth, m.getSignals);
router.get('/acquisition', ...readAuth, m.getAcquisition);

router.get('/datasets', ...readAuth, m.listDatasets);
router.post('/datasets', ...opsAuth, m.createDataset);
router.patch('/datasets/:id', ...opsAuth, m.updateDataset);
router.delete('/datasets/:id', ...opsAuth, m.deleteDataset);
router.post('/datasets/:id/points', ...opsAuth, m.createPoint);
router.patch('/points/:id', ...opsAuth, m.updatePoint);
router.delete('/points/:id', ...opsAuth, m.deletePoint);

router.get('/models', ...readAuth, m.listModels);
router.post('/models', ...opsAuth, m.createModel);
router.patch('/models/:id', ...opsAuth, m.updateModel);
router.post('/models/:id/validate', ...opsAuth, m.validateModel);
router.delete('/models/:id', ...opsAuth, m.deleteModel);
router.get('/export/models.csv', ...superAdminAuth, m.exportModels);

router.get('/opportunities', ...readAuth, m.listOpportunities);
router.post('/opportunities', ...opsAuth, m.createOpportunity);
router.patch('/opportunities/:id', ...opsAuth, m.updateOpportunity);
router.delete('/opportunities/:id', ...opsAuth, m.deleteOpportunity);

router.get('/spend', ...readAuth, m.listSpend);
router.post('/spend', ...opsAuth, m.createSpend);
router.patch('/spend/:id', ...opsAuth, m.updateSpend);
router.delete('/spend/:id', ...opsAuth, m.deleteSpend);

export default router;
