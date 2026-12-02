import { recordGoMineAccount } from '../services/gomine-analytics';
import { ageEligibility, parseBirthDate } from '../security/ageEligibility';
import { Request, Response } from 'express';
import { randomBytes } from 'crypto';
import { AuthenticatedRequest, CryptoUtils, SecurityValidator, sessionManager, twoFactorAuth, auditLog, botProtection, GDPRCompliance, config } from '../security';
import { accountStatusError, signAppealToken, isDeactivatedAccountStatus } from '../security/accountStatus';
import { prisma } from '../prisma';
import { authService } from '../services/auth.service';
import { InvalidRefreshSessionError } from '../security/sessionManager';

// ============================================================================
// REGISTRATION
// ============================================================================

export const register = async (req: Request, res: Response): Promise<void> => {
  try {
    const { email, password, username, fullName, dateOfBirth, termsAccepted, policyVersion } = req.body;
    if (termsAccepted !== true || policyVersion !== '2026-12-02') {
      res.status(400).json({ error: 'Accept the current Terms of Service and acknowledge the Privacy Policy before registering.' });
      return;
    }
    const normalizedEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
    const normalizedUsername = typeof username === 'string' ? username.trim().replace(/^@/, '').toLowerCase() : '';

    // Validate input
    if (!normalizedEmail || !password || !normalizedUsername || typeof dateOfBirth !== 'string' || !dateOfBirth.trim()) {
      res.status(400).json({ error: 'Email, username, password, and date of birth are required' });
      return;
    }

    const parsedDateOfBirth = parseBirthDate(dateOfBirth);
    if (dateOfBirth && (!parsedDateOfBirth || !/^\d{4}-\d{2}-\d{2}$/.test(dateOfBirth) || Number.isNaN(parsedDateOfBirth.getTime()) || parsedDateOfBirth.toISOString().slice(0, 10) !== dateOfBirth)) {
      res.status(400).json({ error: 'Enter a valid date of birth' });
      return;
    }
    if (ageEligibility(parsedDateOfBirth) !== 'adult') {
      res.status(400).json({ error: 'You must be at least 18 years old to create a VANTA account' });
      return;
    }

    if (!SecurityValidator.isValidEmail(normalizedEmail)) {
      res.status(400).json({ error: 'Invalid email format' });
      return;
    }

    if (!SecurityValidator.isValidUsername(normalizedUsername)) {
      res.status(400).json({ error: 'Username must be 3-30 characters (letters, numbers, underscores, hyphens)' });
      return;
    }

    const passValidation = SecurityValidator.isStrongPassword(password);
    if (!passValidation.valid) {
      res.status(400).json({ error: passValidation.errors.join('. ') });
      return;
    }

    // Check for existing user
    const existingUser = await prisma.user.findFirst({
      where: {
        OR: [
          // SQLite does not support Prisma's `mode` filter. Registration
          // stores both identifiers normalized, so exact lookup is safe.
          { email: normalizedEmail },
          { username: normalizedUsername },
        ],
      },
    });

    if (existingUser) {
      res.status(409).json({ error: 'Email or username already exists' });
      return;
    }

    // Hash password using the application's current password algorithm.
    const passwordHash = await CryptoUtils.hashPassword(password);

    // Create user
    const user = await prisma.user.create({
      data: {
        email: normalizedEmail,
        username: normalizedUsername,
        passwordHash,
        fullName: SecurityValidator.sanitizeText(fullName) || null,
        ...(parsedDateOfBirth ? { dateOfBirth: parsedDateOfBirth } : {}),
        profile: { create: { username: normalizedUsername, fullName: SecurityValidator.sanitizeText(fullName) || null } },
        wallet: { create: {} },
        userSettings: { create: {} },
        notificationPrefs: { create: {} },
        policyAcceptances: { create: [
          { policyType: 'TERMS_OF_SERVICE', policyVersion },
          { policyType: 'PRIVACY_POLICY', policyVersion },
        ] },
      },
    });

    // Create session
    const userAgent = req.headers['user-agent']?.toString();
    const ipAddress = req.ip || req.socket.remoteAddress;
    const deviceFingerprint = (req as any).deviceFingerprint;
    const tokenPair = sessionManager.generateTokenPair(user.id, user.role, '');
    const session = await sessionManager.createSession(
      user.id, tokenPair.accessToken, tokenPair.refreshToken,
      userAgent, ipAddress, deviceFingerprint
    );
    // Update session with real ID in token
    const finalTokenPair = sessionManager.generateTokenPair(user.id, user.role, session.id);
    await prisma.session.update({ where: { id: session.id }, data: { token: finalTokenPair.accessToken, refreshToken: finalTokenPair.refreshToken } });

    // Log
    await auditLog.log({ userId: user.id, action: 'REGISTER_SUCCESS', ipAddress, userAgent });
    await botProtection.recordLegitimateActivity(ipAddress || '');

    await recordGoMineAccount(user.id, req.body.campaignCode, req.body.campaignConsent);
    res.status(201).json({
      message: 'User registered successfully',
      token: finalTokenPair.accessToken,
      refreshToken: finalTokenPair.refreshToken,
      expiresIn: tokenPair.expiresIn,
      user: { id: user.id, email: user.email, username: user.username, fullName: user.fullName },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Registration failed';
    res.status(400).json({ error: message });
  }
};

async function issueTwoFactorLoginChallenge(userId: string): Promise<string> {
  const token = randomBytes(32).toString('hex');
  const now = new Date();
  // Remove consumed/expired challenges for this account before issuing another.
  await prisma.twoFactorLoginChallenge.deleteMany({
    where: {
      userId,
      OR: [
        { consumedAt: { not: null } },
        { expiresAt: { lte: now } },
      ],
    },
  });
  await prisma.twoFactorLoginChallenge.create({
    data: {
      userId,
      tokenHash: CryptoUtils.sha256(token),
      expiresAt: new Date(now.getTime() + 5 * 60 * 1000),
    },
  });
  return token;
}

// ============================================================================
// LOGIN
// ============================================================================

export const login = async (req: Request, res: Response): Promise<void> => {
  try {
    const { password, rememberMe } = req.body;
    const rawIdentifier = typeof req.body?.identifier === 'string'
      ? req.body.identifier
      : req.body?.email;
    const identifier = typeof rawIdentifier === 'string' ? rawIdentifier.trim() : '';
    const normalizedIdentifier = identifier.toLowerCase();

    if (!identifier || typeof password !== 'string') {
      res.status(400).json({ error: 'Email/Username and password are required' });
      return;
    }

    // Support login by email or username
    const isEmail = identifier.includes('@');
    if (process.env.NODE_ENV === 'development') {
      console.info('[Auth] Login attempt', { identifierType: isEmail ? 'email' : 'username', ipAddress: req.ip });
    }
    const user = await prisma.user.findFirst({
      where: isEmail
        ? { email: normalizedIdentifier }
        : { username: normalizedIdentifier.replace(/^@/, '') },
      include: { profile: true },
    });

    if (!user || !user.passwordHash) {
      if (process.env.NODE_ENV === 'development') console.info('[Auth] Login rejected: user lookup failed');
      res.status(401).json({ error: 'Invalid email or password' });
      return;
    }

    // Verify both current bcrypt hashes and legacy Argon2id hashes FIRST.
    // Account-status and email-verification checks intentionally run AFTER a
    // correct password so an unauthenticated attacker cannot distinguish
    // suspended/banned/2FA users from invalid credentials (account
    // enumeration). A legitimate user with the right password still receives
    // the precise status message.
    const isPasswordValid = await CryptoUtils.verifyPassword(user.passwordHash, password);
    if (!isPasswordValid) {
      await botProtection.recordLoginAttempt(user.id, false, req);
      await auditLog.log({ userId: user.id, action: 'LOGIN_FAILED', ipAddress: req.ip, userAgent: req.headers['user-agent'], severity: 'WARNING' });
      res.status(401).json({ error: 'Invalid email or password' });
      return;
    }
    if (process.env.NODE_ENV === 'development') console.info('[Auth] Password verified', { userId: user.id });

    if (user.status === 'BANNED') {
      // Credentials are valid, but a banned account must NEVER receive an
      // application session. Issue a short-lived, narrowly-scoped appeal
      // token instead so the banned screen can still accept an appeal.
      await auditLog.log({ userId: user.id, action: 'LOGIN_BLOCKED_STATUS', ipAddress: req.ip, userAgent: req.headers['user-agent'], metadata: { status: user.status, code: 'ACCOUNT_BANNED' }, severity: 'WARNING' });
      res.status(403).json({
        error: 'Account banned',
        code: 'ACCOUNT_BANNED',
        accountStatus: 'BANNED',
        username: user.username,
        appealToken: signAppealToken(user.id),
      });
      return;
    }

    if (!['ACTIVE', 'SUSPENDED'].includes(user.status) && !isDeactivatedAccountStatus(user.status)) {
      // BANNED accounts use a separate appeal token above. LOCKED and
      // unknown states never receive a session; deactivated accounts receive
      // a restricted recovery-only session after normal credential checks.
      const accountError = accountStatusError(user.status);
      await auditLog.log({ userId: user.id, action: 'LOGIN_BLOCKED_STATUS', ipAddress: req.ip, userAgent: req.headers['user-agent'], metadata: { status: user.status, code: accountError.code }, severity: 'WARNING' });
      res.status(accountError.status).json({ error: accountError.error, code: accountError.code, accountStatus: user.status });
      return;
    }

    // SUSPENDED accounts authenticate successfully and receive a restricted
    // session: the auth middleware only lets them reach the suspended screen,
    // appeal endpoints and sign-out. The response carries `status` so the
    // client routes them to /account/suspended instead of the app shell.
    if (user.status === 'SUSPENDED') {
      await auditLog.log({ userId: user.id, action: 'LOGIN_SUSPENDED_SESSION', ipAddress: req.ip, userAgent: req.headers['user-agent'], metadata: { status: user.status }, severity: 'WARNING' });
    }

    if (user.status === 'ACTIVE' && config.auth.requireEmailVerification && !user.emailVerified) {
      res.status(403).json({ error: 'Email not verified' });
      return;
    }

    // Check lockout only after password verification so the response does not
    // disclose whether a supplied password is valid.
    if (user.lockedUntil && user.lockedUntil > new Date()) {
      res.status(429).json({ error: 'Account temporarily locked. Please try again later.' });
      return;
    }

    // Check for suspicious login
    // Suspicious-login detection is advisory only. It must not turn a valid
    // password into an authorization failure; step-up verification is handled
    // explicitly by the 2FA flow below.
    const isSuspicious = await botProtection.detectSuspiciousLogin(user.id, req.ip || '');
    
    // Administrator logins always require a fresh 2FA challenge. Trusted-device
    // bypass remains available to ordinary users only; it is not sufficient
    // evidence for privileged administration.
    const isAdministrator = ['ADMIN', 'CEO', 'SUPER_ADMIN', 'ADMINISTRATOR', 'MODERATOR'].includes(String(user.role).toUpperCase());
    if (user.twoFactorEnabled && (isAdministrator || !(req as any).deviceFingerprint || !(await twoFactorAuth.isDeviceTrusted(user.id, (req as any).deviceFingerprint)))) {
      const twoFactorChallenge = await issueTwoFactorLoginChallenge(user.id);
      res.status(200).json({
        requiresTwoFactor: true,
        userId: user.id,
        twoFactorChallenge,
        message: 'Two-factor authentication required',
      });
      return;
    }

    // Create session
    const userAgent = req.headers['user-agent']?.toString();
    const ipAddress = req.ip || req.socket.remoteAddress;
    const deviceFingerprint = (req as any).deviceFingerprint;

    let tokenPair;
    if (rememberMe) {
      tokenPair = await sessionManager.createRememberMeSession(user.id, user.role, userAgent, ipAddress, deviceFingerprint);
    } else {
      tokenPair = sessionManager.generateTokenPair(user.id, user.role, '');
      const session = await sessionManager.createSession(user.id, tokenPair.accessToken, tokenPair.refreshToken, userAgent, ipAddress, deviceFingerprint);
      const finalPair = sessionManager.generateTokenPair(user.id, user.role, session.id);
      await prisma.session.update({ where: { id: session.id }, data: { token: finalPair.accessToken, refreshToken: finalPair.refreshToken } });
      tokenPair = finalPair;
    }
    if (process.env.NODE_ENV === 'development') console.info('[Auth] Session and token pair created', { userId: user.id });

    // Record successful login
    await botProtection.recordLoginAttempt(user.id, true, req);
    await auditLog.log({ userId: user.id, action: 'LOGIN_SUCCESS', ipAddress, userAgent, severity: isSuspicious ? 'WARNING' : 'INFO' });
    await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });

    res.status(200).json({
      message: 'Logged in successfully',
      token: tokenPair.accessToken,
      refreshToken: tokenPair.refreshToken,
      expiresIn: tokenPair.expiresIn,
      suspicious: isSuspicious,
      accountStatus: user.status,
      user: { id: user.id, email: user.email, username: user.username, fullName: user.fullName, role: user.role, status: user.status, ageEligibility: ageEligibility(user.dateOfBirth) },
    });
  } catch (error) {
    console.error('[Auth] Login processing failed', error instanceof Error ? error.message : error);
    res.status(500).json({ error: 'Unable to complete login. Please try again.' });
  }
};

// ============================================================================
// LOGIN COMPLETION WITH TWO-FACTOR AUTH
// ============================================================================

/**
 * Completes a login that was held for two-factor verification. The initial
 * login returns `{ requiresTwoFactor: true, userId }`; the client prompts for
 * the authenticator/backup code and calls this endpoint to finish signing in.
 * A valid TOTP or backup code issues the same token pair a normal login would.
 */
export const completeLogin2FA = async (req: Request, res: Response): Promise<void> => {
  try {
    const { userId, challengeToken, token } = req.body;
    if (
      typeof userId !== 'string' || !userId ||
      typeof challengeToken !== 'string' || challengeToken.length < 32 ||
      typeof token !== 'string' || !token.trim()
    ) {
      res.status(400).json({ error: 'A valid password-step challenge and verification token are required' });
      return;
    }

    const tokenHash = CryptoUtils.sha256(challengeToken);
    const challenge = await prisma.twoFactorLoginChallenge.findFirst({
      where: { userId, tokenHash, consumedAt: null, expiresAt: { gt: new Date() } },
      select: { id: true, userId: true },
    });
    if (!challenge) {
      res.status(401).json({ error: 'The sign-in challenge is invalid or expired. Please sign in again.' });
      return;
    }

    const user = await prisma.user.findUnique({
      where: { id: challenge.userId },
      select: { id: true, email: true, username: true, fullName: true, role: true, status: true, twoFactorEnabled: true, twoFactorSecret: true, emailVerified: true, lockedUntil: true, dateOfBirth: true },
    });

    if (!user) {
      res.status(401).json({ error: 'This account cannot sign in' });
      return;
    }
    if (user.status === 'BANNED') {
      // A banned account never completes a login — hand back a narrowly
      // scoped appeal token so the banned screen can still accept an appeal.
      res.status(403).json({
        error: 'Account banned',
        code: 'ACCOUNT_BANNED',
        accountStatus: 'BANNED',
        username: user.username,
        appealToken: signAppealToken(user.id),
      });
      return;
    }
    if (!['ACTIVE', 'SUSPENDED'].includes(user.status) && !isDeactivatedAccountStatus(user.status)) {
      const accountError = accountStatusError(user.status);
      res.status(accountError.status).json({ error: accountError.error, code: accountError.code, accountStatus: user.status });
      return;
    }
    if (config.auth.requireEmailVerification && !user.emailVerified && user.status === 'ACTIVE') {
      res.status(403).json({ error: 'Email not verified' });
      return;
    }
    if (user.lockedUntil && user.lockedUntil > new Date()) {
      res.status(429).json({ error: 'Account temporarily locked. Please try again later.' });
      return;
    }
    if (!user.twoFactorEnabled) {
      res.status(400).json({ error: 'Two-factor authentication is not enabled for this account' });
      return;
    }

    const result = await twoFactorAuth.verifyLogin(user.id, token.trim(), true, user.twoFactorSecret);
    if (!result.valid) {
      res.status(401).json({ error: 'Invalid verification code' });
      return;
    }

    // Consume the password-step challenge exactly once after successful 2FA.
    // This compare-and-swap prevents concurrent completions from creating
    // multiple sessions from the same password verification.
    const consumed = await prisma.twoFactorLoginChallenge.updateMany({
      where: { id: challenge.id, userId: user.id, tokenHash, consumedAt: null, expiresAt: { gt: new Date() } },
      data: { consumedAt: new Date() },
    });
    if (consumed.count !== 1) {
      res.status(401).json({ error: 'The sign-in challenge was already used. Please sign in again.' });
      return;
    }

    const userAgent = req.headers['user-agent']?.toString();
    const ipAddress = req.ip || req.socket.remoteAddress;
    const deviceFingerprint = (req as any).deviceFingerprint;

    const tokenPair = sessionManager.generateTokenPair(user.id, user.role, '');
    const session = await sessionManager.createSession(user.id, tokenPair.accessToken, tokenPair.refreshToken, userAgent, ipAddress, deviceFingerprint);
    const finalPair = sessionManager.generateTokenPair(user.id, user.role, session.id);
    await prisma.session.update({ where: { id: session.id }, data: { token: finalPair.accessToken, refreshToken: finalPair.refreshToken, adminTwoFactorVerifiedAt: ['ADMIN', 'CEO', 'SUPER_ADMIN', 'ADMINISTRATOR', 'MODERATOR'].includes(String(user.role).toUpperCase()) ? new Date() : null } });

    await botProtection.recordLoginAttempt(user.id, true, req);
    await auditLog.log({ userId: user.id, action: 'LOGIN_SUCCESS_2FA', ipAddress, userAgent, severity: 'INFO' });
    await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });

    res.status(200).json({
      message: 'Logged in successfully',
      token: finalPair.accessToken,
      refreshToken: finalPair.refreshToken,
      expiresIn: finalPair.expiresIn,
      twoFactorVerified: true,
      accountStatus: user.status,
      user: { id: user.id, email: user.email, username: user.username, fullName: user.fullName, role: user.role, status: user.status, ageEligibility: ageEligibility(user.dateOfBirth) },
    });
  } catch (error) {
    console.error('[Auth] 2FA login completion failed', error instanceof Error ? error.message : error);
    res.status(500).json({ error: 'Unable to complete 2FA login. Please try again.' });
  }
};

// ============================================================================
// LOGOUT
// ============================================================================

export const logout = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    if (req.user && req.token) {
      await sessionManager.logout(req.user.userId, req.token);
    }
    res.status(200).json({ message: 'Logged out successfully' });
  } catch (error) {
    res.status(200).json({ message: 'Logged out successfully' });
  }
};

// ============================================================================
// TOKEN REFRESH
// ============================================================================

export const refreshToken = async (req: Request, res: Response): Promise<void> => {
  try {
    const { refreshToken: token } = req.body;
    if (typeof token !== 'string' || !token) {
      res.status(400).json({ error: 'Refresh token is required' });
      return;
    }

    const result = await sessionManager.refreshTokens(token);
    res.status(200).json({
      message: 'Token refreshed successfully',
      token: result.accessToken,
      refreshToken: result.refreshToken,
      expiresIn: result.expiresIn,
    });
  } catch (error) {
    if (error instanceof InvalidRefreshSessionError) {
      res.status(401).json({ error: 'Invalid refresh token' });
    } else {
      // An infrastructure outage is not proof that a session is invalid.
      res.status(503).json({ error: 'Session refresh temporarily unavailable' });
    }
  }
};

// ============================================================================
// USER INFO
// ============================================================================

export const getMe = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    if (!req.user) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }

    const user = await prisma.user.findUnique({
      where: { id: req.user.userId },
      include: {
        profile: true,
        wallet: { select: { coinBalance: true, earningsBalance: true } },
        userSettings: true,
        notificationPrefs: true,
      },
    });

    if (!user) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    res.status(200).json({
      user: {
        id: user.id,
        email: user.email,
        username: user.username,
        fullName: user.fullName,
        avatar: user.avatar || user.profile?.avatarUrl,
        role: user.role,
        verified: user.verified,
        emailVerified: user.emailVerified,
        premium: user.premium,
        twoFactorEnabled: user.twoFactorEnabled,
        coins: user.coins || user.wallet?.coinBalance || 0,
        earnings: user.earnings || user.wallet?.earningsBalance || 0,
        createdAt: user.createdAt,
        settings: user.userSettings,
        notifications: user.notificationPrefs,
        // Account moderation state — only ever returned to the authenticated
        // owner so the suspended/banned screens can render reason and dates
        // the account holder is permitted to see.
        status: user.status,
        ageEligibility: ageEligibility(user.dateOfBirth),
        suspendedAt: user.suspendedAt,
        suspendedReason: user.suspendedReason,
        suspendedUntil: user.suspendedUntil,
        bannedAt: user.bannedAt,
        bannedReason: user.bannedReason,
      },
    });
  } catch (error) {
    // Surface DB/schema failures (e.g. Prisma P2022 missing-column) in the
    // server logs. Without this the error is swallowed silently and a schema
    // outage is invisible to operators; the client still receives a generic
    // message and no sensitive error detail is exposed.
    console.error('[Auth] getMe failed', error instanceof Error ? error.message : error);
    res.status(400).json({ error: 'Failed to fetch user' });
  }
};

// ============================================================================
// SESSION MANAGEMENT
// ============================================================================

export const getSessions = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    if (!req.user) { res.status(401).json({ error: 'Unauthorized' }); return; }
    const sessions = await sessionManager.getUserSessions(req.user.userId);
    res.status(200).json({ sessions });
  } catch (error) {
    res.status(400).json({ error: 'Failed to fetch sessions' });
  }
};

export const revokeSession = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    if (!req.user) { res.status(401).json({ error: 'Unauthorized' }); return; }
    await sessionManager.revokeSession(req.user.userId, req.params.sessionId);
    res.status(200).json({ message: 'Session revoked' });
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : 'Failed to revoke session' });
  }
};

export const revokeAllSessions = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    if (!req.user) { res.status(401).json({ error: 'Unauthorized' }); return; }
    await sessionManager.logoutAll(req.user.userId);
    res.status(200).json({ message: 'All sessions revoked' });
  } catch (error) {
    res.status(400).json({ error: 'Failed to revoke sessions' });
  }
};

// ============================================================================
// CHANGE PASSWORD
// ============================================================================

export const changePassword = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    if (!req.user) { res.status(401).json({ error: 'Unauthorized' }); return; }

    const { currentPassword, newPassword } = req.body;
    if (!currentPassword || !newPassword) {
      res.status(400).json({ error: 'Current password and new password are required' });
      return;
    }

    const passValidation = SecurityValidator.isStrongPassword(newPassword);
    if (!passValidation.valid) {
      res.status(400).json({ error: passValidation.errors.join('. ') });
      return;
    }

    const user = await prisma.user.findUnique({ where: { id: req.user.userId } });
    if (!user || !user.passwordHash) {
      res.status(400).json({ error: 'Invalid password' });
      return;
    }

    const isValid = await CryptoUtils.verifyPassword(user.passwordHash, currentPassword);
    if (!isValid) {
      res.status(400).json({ error: 'Current password is incorrect' });
      return;
    }

    const newHash = await CryptoUtils.hashPassword(newPassword);
    await prisma.user.update({ where: { id: req.user.userId }, data: { passwordHash: newHash } });

    // Security hardening: a password change is a strong signal the account may
    // have been compromised. Revoke every OTHER session so a stolen access or
    // refresh token cannot keep using the account; only the current session
    // (the one that proved the password) survives.
    const currentSessionId = req.user.sessionId;
    await prisma.session.deleteMany({
      where: { userId: req.user.userId, id: { not: currentSessionId } },
    });
    await auditLog.log({ userId: req.user.userId, action: 'PASSWORD_CHANGED', ipAddress: req.ip, severity: 'INFO' });

    res.status(200).json({ message: 'Password changed successfully' });
  } catch (error) {
    res.status(400).json({ error: 'Failed to change password' });
  }
};

// ============================================================================
// PASSWORD RESET
// ============================================================================

export const forgotPassword = async (req: Request, res: Response): Promise<void> => {
  try {
    const { email } = req.body;
    if (typeof email !== 'string' || !email.trim()) {
      res.status(400).json({ error: 'Email is required' });
      return;
    }
    const normalized = email.trim().toLowerCase();
    if (!SecurityValidator.isValidEmail(normalized)) {
      res.status(400).json({ error: 'Invalid email format' });
      return;
    }

    await auditLog.log({ action: 'PASSWORD_RESET_REQUESTED', ipAddress: req.ip, metadata: { email: SecurityValidator.sanitizeText(normalized) } });

    // Real, server-side reset-token flow (rate limited at the route). The
    // response stays identical whether or not the account exists, so this
    // endpoint never discloses account existence.
    await authService.forgotPassword(normalized, req.ip);
    res.status(200).json({ message: 'If an account exists with this email, a password reset link will be sent' });
  } catch (error) {
    res.status(200).json({ message: 'If an account exists with this email, a password reset link will be sent' });
  }
};

export const verifyResetToken = async (req: Request, res: Response): Promise<void> => {
  // Previously this endpoint ALWAYS answered { valid: true } for any input.
  // It now verifies the actual signed, expiring password-reset token so a
  // client can never be shown a false positive.
  try {
    const { token } = req.body;
    if (typeof token !== 'string' || !token) {
      res.status(400).json({ valid: false, message: 'Token is required' });
      return;
    }
    const valid = await authService.verifyPasswordResetToken(token);
    res.status(200).json({ valid, message: valid ? 'Token is valid' : 'Token is invalid or expired' });
  } catch (error) {
    res.status(400).json({ valid: false, message: 'Token is invalid or expired' });
  }
};

export const resetPassword = async (req: Request, res: Response): Promise<void> => {
  // Verifies the stored, hashed reset token, updates the hash and revokes
  // every session for the account (see AuthService.resetPassword). The token
  // itself establishes authorization — the client never supplies a userId.
  try {
    const { token, newPassword } = req.body;
    if (typeof token !== 'string' || !token) { res.status(400).json({ error: 'Token and new password are required' }); return; }
    if (typeof newPassword !== 'string' || !newPassword) { res.status(400).json({ error: 'Token and new password are required' }); return; }

    const passValidation = SecurityValidator.isStrongPassword(newPassword);
    if (!passValidation.valid) { res.status(400).json({ error: passValidation.errors.join('. ') }); return; }

    const result = await authService.resetPassword(token, newPassword, req.ip);
    res.status(200).json({ message: result.message });
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : 'Password reset failed' });
  }
};

// ============================================================================
// EMAIL VERIFICATION
// ============================================================================

export const verifyEmail = async (req: Request, res: Response): Promise<void> => {
  // Previously this endpoint always returned "Email verified successfully"
  // without verifying anything. It now requires a real, signed
  // email-verification token and only marks the account verified on success.
  try {
    const { token } = req.body;
    if (typeof token !== 'string' || !token) {
      res.status(400).json({ error: 'Verification token is required' });
      return;
    }
    const verified = await authService.verifyEmailToken(token);
    if (!verified) {
      res.status(400).json({ error: 'Invalid or expired verification token' });
      return;
    }
    res.status(200).json({ message: 'Email verified successfully' });
  } catch (error) {
    res.status(400).json({ error: 'Email verification failed' });
  }
};

// ============================================================================
// OAUTH
// ============================================================================

export const googleAuth = async (req: Request, res: Response): Promise<void> => {
  // Legacy stub: it previously returned a fake "success" with EMPTY tokens.
  // No client calls it (the real flow is the /api/auth/oauth authorization
  // code flow), and a fake success would let a client believe it is signed in.
  // Fail explicitly instead of lying.
  res.status(501).json({
    error: 'Legacy token-endpoint is not supported. Use the /api/auth/oauth authorization-code flow.',
  });
};

export const appleAuth = async (req: Request, res: Response): Promise<void> => {
  // Legacy stub — see googleAuth. No client calls it; fail explicitly.
  res.status(501).json({
    error: 'Legacy token-endpoint is not supported. Use the /api/auth/oauth authorization-code flow.',
  });
};

// ============================================================================
// PHONE OTP
// ============================================================================

export const phoneSendOTP = async (req: Request, res: Response): Promise<void> => {
  // Wired to the real, cryptographically-secure OTP service (the plaintext OTP
  // is delivered out-of-band, only a bcrypt hash is persisted). The delivery
  // medium (SMS/email/push) must be configured by the operator — the endpoint
  // never fakes a send.
  try {
    const { phoneNumber } = req.body;
    if (typeof phoneNumber !== 'string' || !phoneNumber.trim()) {
      res.status(400).json({ error: 'Phone number is required' });
      return;
    }
    const result = await authService.sendPhoneOTP(phoneNumber.trim(), req.ip);
    res.status(200).json(result);
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : 'Failed to send OTP' });
  }
};

export const phoneVerifyOTP = async (req: Request, res: Response): Promise<void> => {
  try {
    const { phoneNumber, otp } = req.body;
    if (typeof phoneNumber !== 'string' || !phoneNumber.trim() || typeof otp !== 'string' || !otp.trim()) {
      res.status(400).json({ error: 'Phone number and OTP are required' });
      return;
    }
    const result = await authService.verifyPhoneOTP(
      phoneNumber.trim(),
      otp.trim(),
      req.headers['user-agent']?.toString(),
      req.ip
    );
    res.status(200).json({
      message: 'Phone verification successful',
      token: result.token,
      refreshToken: result.refreshToken,
      expiresIn: 900,
      user: {
        id: result.user.id,
        email: result.user.email,
        username: result.user.username,
        fullName: result.user.fullName,
      },
      isNewUser: result.isNewUser,
    });
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : 'Phone verification failed' });
  }
};

// ============================================================================
// 2FA
// ============================================================================

export const setup2FA = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    if (!req.user) { res.status(401).json({ error: 'Unauthorized' }); return; }
    const user = await prisma.user.findUnique({ where: { id: req.user.userId }, select: { email: true } });
    if (!user) { res.status(404).json({ error: 'User not found' }); return; }
    const result = await twoFactorAuth.setup(req.user.userId, user.email!);
    res.set('Cache-Control', 'private, no-store');
    res.status(200).json({ secret: result.secret, qrCodeUrl: result.qrCodeUrl, qrCodeImage: result.qrCodeImage, backupCodes: result.backupCodes });
  } catch (error) {
    res.status(400).json({ error: 'Failed to setup 2FA' });
  }
};

export const enable2FA = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    if (!req.user) { res.status(401).json({ error: 'Unauthorized' }); return; }
    const { token } = req.body;
    if (!token) { res.status(400).json({ error: 'Verification token is required' }); return; }
    const result = await twoFactorAuth.enable(req.user.userId, token);
    if (result.success) {
      res.status(200).json({ message: '2FA enabled successfully' });
    } else {
      res.status(400).json({ error: result.error });
    }
  } catch (error) {
    res.status(400).json({ error: 'Failed to enable 2FA' });
  }
};

export const verify2FA = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    if (!req.user) { res.status(401).json({ error: 'Unauthorized' }); return; }
    const { token } = req.body;
    const result = await twoFactorAuth.verifyLogin(req.user.userId, token, true);
    if (result.valid) {
      res.status(200).json({ verified: true, isBackupCode: result.isBackupCode, remainingBackupCodes: result.remainingBackupCodes });
    } else {
      res.status(401).json({ error: 'Invalid verification code' });
    }
  } catch (error) {
    res.status(400).json({ error: 'Verification failed' });
  }
};

export const disable2FA = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    if (!req.user) { res.status(401).json({ error: 'Unauthorized' }); return; }
    const { password } = req.body;
    if (!password) { res.status(400).json({ error: 'Password is required to disable 2FA' }); return; }
    const user = await prisma.user.findUnique({ where: { id: req.user.userId }, select: { passwordHash: true } });
    if (!user || !user.passwordHash) { res.status(400).json({ error: 'Invalid password' }); return; }
    const result = await twoFactorAuth.disable(req.user.userId, password, user.passwordHash);
    if (result.success) {
      res.status(200).json({ message: '2FA disabled successfully' });
    } else {
      res.status(400).json({ error: result.error });
    }
  } catch (error) {
    res.status(400).json({ error: 'Failed to disable 2FA' });
  }
};

export const get2FAStatus = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    if (!req.user) { res.status(401).json({ error: 'Unauthorized' }); return; }
    const user = await prisma.user.findUnique({ where: { id: req.user.userId }, select: { twoFactorEnabled: true } });
    res.set('Cache-Control','private, no-store');
    res.status(200).json({ enabled: user?.twoFactorEnabled || false });
  } catch (error) {
    res.status(400).json({ error: 'Failed to get 2FA status' });
  }
};

export const getBackupCodes = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    if (!req.user) { res.status(401).json({ error: 'Unauthorized' }); return; }
    const count = await twoFactorAuth.getRemainingBackupCodes(req.user.userId);
    res.set('Cache-Control','private, no-store');
    res.status(200).json({ remainingCodes: count });
  } catch (error) {
    res.status(400).json({ error: 'Failed to get backup codes' });
  }
};

export const regenerateBackupCodes = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    if (!req.user) { res.status(401).json({ error: 'Unauthorized' }); return; }
    const codes = await twoFactorAuth.regenerateBackupCodes(req.user.userId, req.body?.token);
    res.set('Cache-Control', 'private, no-store');
    res.status(200).json({ backupCodes: codes });
  } catch (error) {
    res.status(400).json({ error: 'Failed to regenerate backup codes' });
  }
};

// ============================================================================
// SECURITY LOGS
// ============================================================================

export const getSecurityLogs = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    if (!req.user) { res.status(401).json({ error: 'Unauthorized' }); return; }
    const logs = await auditLog.query({ userId: req.user.userId, limit: 50 });
    res.status(200).json({ logs });
  } catch (error) {
    res.status(400).json({ error: 'Failed to fetch security logs' });
  }
};

// ============================================================================
// PRIVACY SETTINGS
// ============================================================================

export const updatePrivacySettings = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    if (!req.user) { res.status(401).json({ error: 'Unauthorized' }); return; }
    const { privacyProfile, privacyMessages, privacyCalls, privacyStories, privacyLiveStream, privacyTagging, privacyInvites } = req.body;
    
    await prisma.userSettings.update({
      where: { userId: req.user.userId },
      data: {
        ...(privacyProfile && { privacyProfile }),
        ...(privacyMessages && { privacyMessages }),
        ...(privacyCalls && { privacyCalls }),
        ...(privacyStories && { privacyStories }),
        ...(privacyLiveStream && { privacyLiveStream }),
        ...(privacyTagging && { privacyTagging }),
        ...(privacyInvites && { privacyInvites }),
      },
    });

    res.status(200).json({ message: 'Privacy settings updated' });
  } catch (error) {
    res.status(400).json({ error: 'Failed to update privacy settings' });
  }
};

export const getPrivacySettings = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    if (!req.user) { res.status(401).json({ error: 'Unauthorized' }); return; }
    const settings = await prisma.userSettings.findUnique({ where: { userId: req.user.userId } });
    res.status(200).json({ settings });
  } catch (error) {
    res.status(400).json({ error: 'Failed to fetch privacy settings' });
  }
};

// ============================================================================
// GDPR
// ============================================================================

export const requestDataExport = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    if (!req.user) { res.status(401).json({ error: 'Unauthorized' }); return; }
    const gdpr = new GDPRCompliance();
    await gdpr.requestDataExport(req.user.userId);
    res.status(200).json({ message: 'Data export requested. You will be notified when ready.' });
  } catch (error) {
    res.status(400).json({ error: 'Failed to request data export' });
  }
};

export const requestAccountDeletion = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    if (!req.user) { res.status(401).json({ error: 'Unauthorized' }); return; }
    const { reason } = req.body;
    const gdpr = new GDPRCompliance();
    await gdpr.requestAccountDeletion(req.user.userId, reason);
    res.status(200).json({ message: 'Account deletion requested. Your account will be deleted after the grace period.' });
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : 'Failed to request deletion' });
  }
};

export const cancelAccountDeletion = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    if (!req.user) { res.status(401).json({ error: 'Unauthorized' }); return; }
    const gdpr = new GDPRCompliance();
    await gdpr.cancelDeletion(req.user.userId);
    res.status(200).json({ message: 'Account deletion cancelled' });
  } catch (error) {
    res.status(400).json({ error: 'Failed to cancel deletion' });
  }
};

export const recordConsent = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    if (!req.user) { res.status(401).json({ error: 'Unauthorized' }); return; }
    const { type, granted } = req.body;
    if (!type || granted === undefined) { res.status(400).json({ error: 'Type and granted are required' }); return; }
    const gdpr = new GDPRCompliance();
    await gdpr.recordConsent(req.user.userId, type, granted, req.ip);
    res.status(200).json({ message: 'Consent recorded' });
  } catch (error) {
    res.status(400).json({ error: 'Failed to record consent' });
  }
};
/** One-time declaration by an authenticated legacy account with no birth date.
 * Record even an underage declaration, so repeated attempts cannot bypass it.
 * Existing recorded dates are never overwritten by this route.
 */
export const declareAccountAge = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  if (!req.user) { res.status(401).json({ error: 'Unauthorized' }); return; }
  const birthDate = parseBirthDate(req.body?.dateOfBirth);
  if (!birthDate) { res.status(400).json({ error: 'Enter a valid date of birth.' }); return; }
  try {
    const changed = await prisma.user.updateMany({
      where: { id: req.user.userId, status: 'ACTIVE', dateOfBirth: null },
      data: { dateOfBirth: birthDate },
    });
    if (changed.count !== 1) {
      res.status(409).json({ error: 'A date of birth is already recorded or the account is restricted. Contact support for corrections.' }); return;
    }
    await auditLog.log({ userId: req.user.userId, action: 'ACCOUNT_AGE_DECLARED', severity: 'INFO' });
    res.json({ ageEligibility: ageEligibility(birthDate) });
  } catch {
    res.status(503).json({ error: 'Could not record age eligibility. Try again.' });
  }
};
