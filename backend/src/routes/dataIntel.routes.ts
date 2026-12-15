import { Router } from 'express';
import { verifyToken } from '../middleware/auth.middleware';
import { requireRole } from '../middleware/role.middleware';
import {
  getOverview, getCoverage, getCatalog, listEvents, getKpis, getQuality, getDictionary, listRuns,
  startCollection, exportKpis, exportDictionary, getPrices, getAvailability, getSearchMisses, getAttribution,
} from '../controllers/dataIntel.controller';

// Data intelligence: every admin role reads, OPERATIONS starts collections, only SUPER_ADMIN exports.
const router = Router();
const readAuth = [verifyToken, requireRole('SUPER_ADMIN', 'OPERATIONS_ADMIN', 'SUPPORT_ADMIN')];
const opsAuth = [verifyToken, requireRole('SUPER_ADMIN', 'OPERATIONS_ADMIN')];
const superAdminAuth = [verifyToken, requireRole('SUPER_ADMIN')];

router.get('/overview', ...readAuth, getOverview);
router.get('/coverage', ...readAuth, getCoverage);
router.get('/events/catalog', ...readAuth, getCatalog);
router.get('/events', ...readAuth, listEvents);
router.get('/kpis', ...readAuth, getKpis);
router.get('/quality', ...readAuth, getQuality);
router.get('/dictionary', ...readAuth, getDictionary);
router.get('/runs', ...readAuth, listRuns);
router.get('/prices', ...readAuth, getPrices);
router.get('/availability', ...readAuth, getAvailability);
router.get('/searches', ...readAuth, getSearchMisses);
router.get('/attribution', ...readAuth, getAttribution);
router.post('/collect', ...opsAuth, startCollection);
router.get('/export/kpis.csv', ...superAdminAuth, exportKpis);
router.get('/export/dictionary.csv', ...superAdminAuth, exportDictionary);

export default router;
