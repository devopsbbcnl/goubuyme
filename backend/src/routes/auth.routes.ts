import { Router } from 'express';
import {
  register, login, refresh, logout, googleAuth, appleAuth,
  getMe, updateProfile, forgotPassword, resetPassword, changePassword,
  verifyOtp, resendOtp, activationStatus, requestPasswordOtp, deleteAccount,
  socketTicket, getRoles, switchRole, addRole, sendPhoneVerificationCode, verifyPhoneCode,
  startMfaEnrollment, confirmMfaEnrollment,
} from '../controllers/auth.controller';
import { exportMyData } from '../controllers/dataRights.controller';
import { validate } from '../middleware/validate.middleware';
import { verifyToken } from '../middleware/auth.middleware';
import { requireMfa } from '../middleware/mfa.middleware';
import { authLimiter } from '../middleware/rateLimiter.middleware';
import {
  registerSchema, addRoleSchema, loginSchema, googleAuthSchema, appleAuthSchema, forgotPasswordSchema,
  resetPasswordSchema, refreshTokenSchema, verifyOtpSchema, resendOtpSchema,
  changePasswordSchema, deleteAccountSchema, sendPhoneOtpSchema, verifyPhoneOtpSchema,
  mfaEnrollStartSchema, mfaEnrollConfirmSchema,
} from '../validators/auth.validator';
import mfaRoutes from './mfa.routes';

const router = Router();

// Admin 2FA enrolment: public, but only usable with the setup token /auth/login hands out.
router.post('/mfa/enroll/start', authLimiter, validate(mfaEnrollStartSchema), startMfaEnrollment);
router.post('/mfa/enroll/confirm', authLimiter, validate(mfaEnrollConfirmSchema), confirmMfaEnrollment);
router.use('/mfa', mfaRoutes);

router.post('/register', authLimiter, validate(registerSchema), register);
router.post('/verify-otp', validate(verifyOtpSchema), verifyOtp);
router.post('/resend-otp', authLimiter, validate(resendOtpSchema), resendOtp);
router.post('/login', authLimiter, validate(loginSchema), login);
router.post('/google', authLimiter, validate(googleAuthSchema), googleAuth);
router.post('/apple', authLimiter, validate(appleAuthSchema), appleAuth);
router.post('/refresh', validate(refreshTokenSchema), refresh);
router.post('/logout', verifyToken, logout);
router.get('/me', verifyToken, getMe);
router.post('/socket-ticket', verifyToken, socketTicket);
router.get('/my-data', verifyToken, authLimiter, exportMyData);
router.get('/roles', verifyToken, getRoles);
router.post('/switch-role', verifyToken, authLimiter, switchRole);
router.post('/add-role', verifyToken, authLimiter, validate(addRoleSchema), addRole);
router.post('/phone/send-otp', verifyToken, authLimiter, validate(sendPhoneOtpSchema), sendPhoneVerificationCode);
router.post('/phone/verify', verifyToken, validate(verifyPhoneOtpSchema), verifyPhoneCode);
router.get('/activation-status', verifyToken, activationStatus);
router.patch('/profile', verifyToken, updateProfile);
router.post('/request-password-otp', verifyToken, requestPasswordOtp);
router.patch('/change-password', verifyToken, requireMfa, validate(changePasswordSchema), changePassword);
router.delete('/me', verifyToken, requireMfa, validate(deleteAccountSchema), deleteAccount);
router.post('/forgot-password', authLimiter, validate(forgotPasswordSchema), forgotPassword);
router.post('/reset-password', validate(resetPasswordSchema), resetPassword);

export default router;
