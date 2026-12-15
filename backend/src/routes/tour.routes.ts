import { Router, Response } from 'express';
import { verifyToken, AuthRequest } from '../middleware/auth.middleware';
import { apiResponse } from '../utils/apiResponse';
import { catchAsync } from '../utils/catchAsync';
import { checkProgressUpdate, TourStatus } from '../services/tours/rules';
import { getChecklist, getTourStates, saveTourProgress } from '../services/tours/tour.service';

// Guided tours and the getting-started checklist. Everything is scoped to the active role in the
// token, so an account that is also a vendor or rider gets that role's tour after switching.
const router = Router();
router.use(verifyToken);

router.get('/', catchAsync(async (req: AuthRequest, res: Response) => {
  const tours = await getTourStates(req.user!.userId, req.user!.role);
  return apiResponse.success(res, 'Tours fetched.', { tours });
}));

router.get('/checklist', catchAsync(async (req: AuthRequest, res: Response) => {
  const checklist = await getChecklist(req.user!.userId, req.user!.role);
  return apiResponse.success(res, 'Checklist fetched.', { checklist });
}));

router.patch('/:tourId', catchAsync(async (req: AuthRequest, res: Response) => {
  const { tourId } = req.params;
  const problem = checkProgressUpdate(req.user!.role, tourId, req.body ?? {});
  if (problem) return apiResponse.error(res, problem, 400);
  await saveTourProgress(req.user!.userId, tourId, req.body.status as TourStatus, req.body.step);
  return apiResponse.success(res, 'Tour progress saved.');
}));

export default router;
