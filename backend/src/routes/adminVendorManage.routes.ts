import { Router } from 'express';
import {
  toggleStoreStatus, getMyAvailability, updateAvailabilityMode, setBusinessHours,
  listTemporaryClosures, createTemporaryClosure, deleteTemporaryClosure,
  getMyMenuItems, createMenuItem, updateMenuItem, deleteMenuItem,
  getMenuItemDrinkOptions, createMenuItemDrinkOption, updateMenuItemDrinkOption, deleteMenuItemDrinkOption,
  getMenuItemOptionGroups, createMenuItemOptionGroup, deleteMenuItemOptionGroup,
  createMenuItemOptionItem, updateMenuItemOptionItem, deleteMenuItemOptionItem,
} from '../controllers/vendor.controller';
import { verifyToken } from '../middleware/auth.middleware';
import { requireRole } from '../middleware/role.middleware';
import { adminActAsVendor } from '../middleware/adminActAsVendor';

/**
 * Mounted at /api/v1/admin/vendors/:vendorId/manage.
 *
 * Staff manage one store on the vendor's behalf, using the vendor's own controllers. Only the store
 * itself is reachable here (menu, hours, open/close, temporary closures): payouts, plan tier,
 * documents, branches, logins and orders are deliberately left out. Every change is audited.
 */
const router = Router({ mergeParams: true });

const readAuth = [verifyToken, requireRole('SUPER_ADMIN', 'OPERATIONS_ADMIN', 'SUPPORT_ADMIN'), adminActAsVendor];
const opsAuth  = [verifyToken, requireRole('SUPER_ADMIN', 'OPERATIONS_ADMIN'), adminActAsVendor];

// Availability
router.get('/availability',              ...readAuth, getMyAvailability);
router.patch('/availability',            ...opsAuth,  updateAvailabilityMode);
router.patch('/status',                  ...opsAuth,  toggleStoreStatus);
router.put('/business-hours',            ...opsAuth,  setBusinessHours);
router.get('/temporary-closures',        ...readAuth, listTemporaryClosures);
router.post('/temporary-closures',       ...opsAuth,  createTemporaryClosure);
router.delete('/temporary-closures/:id', ...opsAuth,  deleteTemporaryClosure);

// Menu
router.get('/menu',                  ...readAuth, getMyMenuItems);
router.post('/menu',                 ...opsAuth,  createMenuItem);
router.patch('/menu/:itemId',        ...opsAuth,  updateMenuItem);
router.delete('/menu/:itemId',       ...opsAuth,  deleteMenuItem);

router.get('/menu/:itemId/drink-options',                ...readAuth, getMenuItemDrinkOptions);
router.post('/menu/:itemId/drink-options',               ...opsAuth,  createMenuItemDrinkOption);
router.patch('/menu/:itemId/drink-options/:optionId',    ...opsAuth,  updateMenuItemDrinkOption);
router.delete('/menu/:itemId/drink-options/:optionId',   ...opsAuth,  deleteMenuItemDrinkOption);

router.get('/menu/:itemId/option-groups',                               ...readAuth, getMenuItemOptionGroups);
router.post('/menu/:itemId/option-groups',                              ...opsAuth,  createMenuItemOptionGroup);
router.delete('/menu/:itemId/option-groups/:groupId',                   ...opsAuth,  deleteMenuItemOptionGroup);
router.post('/menu/:itemId/option-groups/:groupId/items',               ...opsAuth,  createMenuItemOptionItem);
router.patch('/menu/:itemId/option-groups/:groupId/items/:optItemId',   ...opsAuth,  updateMenuItemOptionItem);
router.delete('/menu/:itemId/option-groups/:groupId/items/:optItemId',  ...opsAuth,  deleteMenuItemOptionItem);

export default router;
