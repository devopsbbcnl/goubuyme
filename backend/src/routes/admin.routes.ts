import { Router } from 'express';
import { getAdminCompanies, updateCompanyStatus } from '../controllers/adminCompany.controller';
import { getAdminVendorMenu } from '../controllers/adminVendorMenu.controller';
import { listAdminPromotions, approvePromotion, rejectPromotion } from '../controllers/adminPromotion.controller';
import {
  getDashboardStats,
  getAdminSettings,
  updateAdminSettings,
  getAdminVendors, updateVendorStatus, updateVendorTier, updateVendorCategory, adminCreateVendor,
  adminCreateRider,
  revealKycNumber,
  getVendorDetail, updateVendorDocumentStatus,
  updateVendorBusinessVerifStatus, updateVendorLicenseStatus,
  deleteVendor, featureVendor, regeocodeVendor,
  getAdminRiders, getAdminRiderDetail, updateRiderStatus, updateRiderDocumentStatus, deleteRider, deleteCompany,
  getAdminCustomers,
  getCustomerAddresses,
  deleteCustomer,
  getAdminOrders,
  getAdminOrderDetail,
  deleteAdminOrder,
  payOrderNow,
  getAuditLogs,
  getLogFiles,
  getServerLogs,
  processManualPayout,
  triggerPayoutBatch,
  listAdminUsers,
  createAdminUser,
  updateAdminRole,
  deactivateAdminUser,
  resetAdminMfa,
} from '../controllers/admin.controller';
import {
  getPayoutSummary, getPayoutBalances, getPayoutTransfers, getPayoutLedger, getRiderPay, getPayoutBanks,
  syncEarnings, sendRiderPay, checkTransfer, retryTransfer, markTransferPaid, savePayeeAccount, markOwedPaid,
} from '../controllers/adminPayouts.controller';
import { listErrorLogs, getErrorLogDetail, resolveErrorLog, bulkResolveErrorLogs, reanalyzeErrorLog } from '../controllers/errorLog.controller';
import { validate } from '../middleware/validate.middleware';
import { bulkResolveErrorLogsSchema } from '../validators/errorLog.validator';
import {
  getOrderCandidateRiders, cancelOrderAsAdmin, assignRiderAsAdmin, unassignRiderAsAdmin, issueOrderCreditAsAdmin, getOrderAlerts,
} from '../controllers/adminOrderActions.controller';
import {
  adminCancelOrderSchema, adminAssignRiderSchema, adminUnassignRiderSchema, adminOrderCreditSchema,
} from '../validators/adminOrder.validator';
import { runOpsBriefingSchema } from '../validators/opsBriefing.validator';
import { sendBroadcastSchema } from '../validators/broadcast.validator';
import { listBroadcasts, previewBroadcast, searchBroadcastRecipients, sendBroadcast } from '../controllers/broadcast.controller';
import { exportEmails } from '../controllers/emailExport.controller';
import { listOpsBriefings, runOpsBriefingNow } from '../controllers/opsBriefing.controller';
import {
  listAgents, updateAgent, listSuggestions, approveAgentSuggestion, rejectAgentSuggestion,
} from '../controllers/agents.controller';
import { updateAgentSchema, rejectSuggestionSchema } from '../validators/agents.validator';
import { getOnboardingFunnel, getStuckUsers, getOnboardingEventFunnel, summarizeAnalyticsPage, getAnalyticsSummaryJob } from '../controllers/analytics.controller';
import { getUsageOverview, getUsageFunnel, getUsageRetention, listAppEvents, getEventCatalog } from '../controllers/appEvent.controller';
import { createOffer, updateOffer, listAdminOffers } from '../controllers/offer.controller';
import {
  getPricingProfiles,
  getPricingProfile,
  createPricingProfile,
  updatePricingProfile,
  deletePricingProfile,
  createPricingBucket,
  updatePricingBucket,
  deletePricingBucket,
  createPricingModifier,
  updatePricingModifier,
  deletePricingModifier,
  getDeliveryZones,
  createDeliveryZone,
  updateDeliveryZone,
  deleteDeliveryZone,
  getSurgeEvents,
  createSurgeEvent,
  updateSurgeEvent,
  deleteSurgeEvent,
  simulatePricing,
} from '../controllers/pricing.controller';
import { adminUpdateRider, adminSaveRiderDocument } from '../controllers/adminRiderEdit.controller';
import { listBlockedIps, blockIpManually, unblockIpManually } from '../controllers/admin.controller';
import { verifyToken } from '../middleware/auth.middleware';
import { requireRole } from '../middleware/role.middleware';

const router = Router();

// All three admin roles can read; only ops+ can write; only super admin handles payouts/offers/admin-users.
const superAdminAuth = [verifyToken, requireRole('SUPER_ADMIN')];
const opsAuth        = [verifyToken, requireRole('SUPER_ADMIN', 'OPERATIONS_ADMIN')];
const readAuth       = [verifyToken, requireRole('SUPER_ADMIN', 'OPERATIONS_ADMIN', 'SUPPORT_ADMIN')];

// Dashboard
router.get('/dashboard', ...readAuth, getDashboardStats);

// Onboarding analytics (derived from existing data)
router.get('/analytics/funnel', ...readAuth, getOnboardingFunnel);
router.get('/analytics/event-funnel', ...readAuth, getOnboardingEventFunnel);
router.get('/analytics/stuck-users', ...readAuth, getStuckUsers);
// Plain-language AI read-out of the figures an analytics page is showing (rate-limited per admin per day)
router.post('/analytics/ai-summary', ...readAuth, summarizeAnalyticsPage);
router.get('/analytics/ai-summary/:jobId', ...readAuth, getAnalyticsSummaryJob);

// App usage analytics (AppEvent stream)
router.get('/analytics/usage/overview', ...readAuth, getUsageOverview);
router.get('/analytics/usage/funnel', ...readAuth, getUsageFunnel);
router.get('/analytics/usage/retention', ...readAuth, getUsageRetention);
router.get('/analytics/usage/events', ...readAuth, listAppEvents);
router.get('/analytics/usage/catalog', ...readAuth, getEventCatalog);
router.get('/settings', ...readAuth, getAdminSettings);
router.patch('/settings', ...superAdminAuth, updateAdminSettings);

// Vendors
router.get('/vendors',                                          ...readAuth,       getAdminVendors);
router.post('/vendors/create',                                  ...opsAuth,        adminCreateVendor);
router.get('/vendors/:id',                                      ...readAuth,       getVendorDetail);
router.get('/vendors/:id/menu',                                 ...readAuth,       getAdminVendorMenu);
router.patch('/vendors/:id/status',                             ...opsAuth,        updateVendorStatus);
router.patch('/vendors/:id/tier',                               ...superAdminAuth, updateVendorTier);
router.patch('/vendors/:id/category',                           ...opsAuth,        updateVendorCategory);
router.patch('/vendors/:id/document/status',                    ...opsAuth,        updateVendorDocumentStatus);
router.patch('/vendors/:id/business-verification/status',       ...opsAuth,        updateVendorBusinessVerifStatus);
router.patch('/vendors/:id/licenses/:licenseId/status',         ...opsAuth,        updateVendorLicenseStatus);
router.patch('/vendors/:id/feature',                            ...opsAuth,        featureVendor);
router.post('/vendors/:id/regeocode',                           ...opsAuth,        regeocodeVendor);
router.delete('/vendors/:id',                                   ...superAdminAuth, deleteVendor);

// Vendor promotion cards (review before they reach the customer carousel)
router.get('/promotions',               ...readAuth, listAdminPromotions);
router.patch('/promotions/:id/approve', ...opsAuth,  approvePromotion);
router.patch('/promotions/:id/reject',  ...opsAuth,  rejectPromotion);

// Riders
router.get('/companies',                     ...readAuth, getAdminCompanies);
router.patch('/companies/:id/status',        ...opsAuth,  updateCompanyStatus);
router.delete('/companies/:id',              ...superAdminAuth, deleteCompany);
router.get('/riders',                        ...readAuth, getAdminRiders);
router.post('/riders/create',                ...opsAuth,  adminCreateRider);
router.post('/kyc/reveal',                   ...opsAuth,  revealKycNumber);
router.get('/riders/:id',                    ...readAuth, getAdminRiderDetail);
router.patch('/riders/:id',                  ...opsAuth,  adminUpdateRider);
router.patch('/riders/:id/document',         ...opsAuth,  adminSaveRiderDocument);
router.patch('/riders/:id/status',           ...opsAuth,  updateRiderStatus);
router.patch('/riders/:id/document/status',  ...opsAuth,  updateRiderDocumentStatus);
router.delete('/riders/:id',                 ...superAdminAuth, deleteRider);

// Customers & Orders
router.get('/customers', ...readAuth, getAdminCustomers);
router.get('/customers/:id/addresses', ...readAuth, getCustomerAddresses);
router.delete('/customers/:id', ...superAdminAuth, deleteCustomer);
router.get('/orders',    ...readAuth, getAdminOrders);
router.get('/order-alerts', ...readAuth, getOrderAlerts);
router.get('/orders/:id', ...readAuth, getAdminOrderDetail);
router.delete('/orders/:id', ...superAdminAuth, deleteAdminOrder);
router.post('/orders/:id/payout', ...superAdminAuth, payOrderNow);
router.get('/orders/:id/candidate-riders', ...opsAuth, getOrderCandidateRiders);
router.post('/orders/:id/cancel',          ...opsAuth, validate(adminCancelOrderSchema), cancelOrderAsAdmin);
router.post('/orders/:id/assign-rider',    ...opsAuth, validate(adminAssignRiderSchema), assignRiderAsAdmin);
router.post('/orders/:id/unassign-rider',  ...opsAuth, validate(adminUnassignRiderSchema), unassignRiderAsAdmin);
router.post('/orders/:id/credit',          ...opsAuth, validate(adminOrderCreditSchema), issueOrderCreditAsAdmin);

// Daily ops briefing agent
router.get('/ops-briefings',      ...readAuth,       listOpsBriefings);
router.post('/ops-briefings/run', ...superAdminAuth, validate(runOpsBriefingSchema), runOpsBriefingNow);

// Agent framework: config (super admin) + suggestion inbox (ops can approve/reject)
router.get('/agents',                               ...readAuth,       listAgents);
router.get('/agents/suggestions',                   ...readAuth,       listSuggestions);
router.post('/agents/suggestions/:id/approve',      ...opsAuth,        approveAgentSuggestion);
router.post('/agents/suggestions/:id/reject',       ...opsAuth,        validate(rejectSuggestionSchema), rejectAgentSuggestion);
router.patch('/agents/:key',                        ...superAdminAuth, validate(updateAgentSchema), updateAgent);

// Audit logs
router.get('/audit', ...readAuth, getAuditLogs);

// Platform broadcasts: read-only for support, sending needs operations or above.
router.get('/broadcasts',         ...readAuth, listBroadcasts);
router.get('/broadcasts/preview', ...readAuth, previewBroadcast);
router.get('/broadcasts/recipients', ...opsAuth, searchBroadcastRecipients);
router.post('/broadcasts',        ...opsAuth, validate(sendBroadcastSchema), sendBroadcast);
// Personal data: operations and super admins only, each export is audit-logged.
router.get('/exports/emails',     ...opsAuth, exportEmails);

// Server logs (Winston files on disk) — super admin only
router.get('/logs/files', ...superAdminAuth, getLogFiles);
router.get('/logs',       ...superAdminAuth, getServerLogs);

// Client/backend error logs — all admin roles can view and resolve
router.get('/error-logs',            ...readAuth, listErrorLogs);
router.patch('/error-logs/bulk-resolve', ...readAuth, validate(bulkResolveErrorLogsSchema), bulkResolveErrorLogs);
router.get('/error-logs/:id',        ...readAuth, getErrorLogDetail);
router.post('/error-logs/:id/analyze', ...readAuth, reanalyzeErrorLog);
router.patch('/error-logs/:id/resolve', ...readAuth, resolveErrorLog);

// Payouts — super admin only
router.get('/payouts/summary',    ...superAdminAuth, getPayoutSummary);
router.get('/payouts/balances',   ...superAdminAuth, getPayoutBalances);
router.get('/payouts/transfers',  ...superAdminAuth, getPayoutTransfers);
router.get('/payouts/earnings',   ...superAdminAuth, getPayoutLedger);
router.get('/payouts/rider-pay',  ...superAdminAuth, getRiderPay);
router.get('/payouts/banks',      ...superAdminAuth, getPayoutBanks);
router.post('/payouts/mark-paid',                ...superAdminAuth, markOwedPaid);
router.post('/payouts/sync-earnings',            ...superAdminAuth, syncEarnings);
router.post('/payouts/rider-pay/:id/send',       ...superAdminAuth, sendRiderPay);
router.post('/payouts/transfers/:id/check',      ...superAdminAuth, checkTransfer);
router.post('/payouts/transfers/:id/retry',      ...superAdminAuth, retryTransfer);
router.post('/payouts/transfers/:id/mark-paid',  ...superAdminAuth, markTransferPaid);
router.put('/payouts/accounts/:payee',           ...superAdminAuth, savePayeeAccount);
router.patch('/payouts/:id/pay',  ...superAdminAuth, processManualPayout);
router.post('/payouts/run-batch', ...superAdminAuth, triggerPayoutBatch);

// Offers — super admin only
router.get('/offers',     ...readAuth, listAdminOffers);
router.post('/offers',    ...superAdminAuth, createOffer);
router.patch('/offers/:id', ...superAdminAuth, updateOffer);

// Admin user management — super admin only
router.get('/admins',            ...superAdminAuth, listAdminUsers);
router.post('/admins',           ...superAdminAuth, createAdminUser);
router.patch('/admins/:id/role', ...superAdminAuth, updateAdminRole);
router.delete('/admins/:id',     ...superAdminAuth, deactivateAdminUser);
router.post('/admins/:id/reset-mfa', ...superAdminAuth, resetAdminMfa);

// Pricing Management — ops+ admin
router.get('/pricing/profiles',                    ...readAuth,  getPricingProfiles);
router.get('/pricing/profiles/:id',                ...readAuth,  getPricingProfile);
router.post('/pricing/profiles',                   ...opsAuth,   createPricingProfile);
router.patch('/pricing/profiles/:id',               ...opsAuth,   updatePricingProfile);
router.delete('/pricing/profiles/:id',              ...superAdminAuth, deletePricingProfile);

router.post('/pricing/buckets',                    ...opsAuth,   createPricingBucket);
router.patch('/pricing/buckets/:id',               ...opsAuth,   updatePricingBucket);
router.delete('/pricing/buckets/:id',              ...superAdminAuth, deletePricingBucket);

router.post('/pricing/modifiers',                   ...opsAuth,   createPricingModifier);
router.patch('/pricing/modifiers/:id',              ...opsAuth,   updatePricingModifier);
router.delete('/pricing/modifiers/:id',             ...superAdminAuth, deletePricingModifier);

router.get('/pricing/zones',                       ...readAuth,  getDeliveryZones);
router.post('/pricing/zones',                      ...opsAuth,   createDeliveryZone);
router.patch('/pricing/zones/:id',                 ...opsAuth,   updateDeliveryZone);
router.delete('/pricing/zones/:id',                ...superAdminAuth, deleteDeliveryZone);

router.get('/pricing/surge-events',                ...readAuth,  getSurgeEvents);
router.post('/pricing/surge-events',               ...opsAuth,   createSurgeEvent);
router.patch('/pricing/surge-events/:id',          ...opsAuth,   updateSurgeEvent);
router.delete('/pricing/surge-events/:id',         ...superAdminAuth, deleteSurgeEvent);

router.post('/pricing/simulate',                   ...readAuth,  simulatePricing);

// Security/IP Management — ops+ admin
router.get('/security/blocked-ips',        ...readAuth,   listBlockedIps);
router.post('/security/block-ip',          ...opsAuth,    blockIpManually);
router.delete('/security/unblock-ip/:ip',  ...opsAuth,    unblockIpManually);

export default router;
