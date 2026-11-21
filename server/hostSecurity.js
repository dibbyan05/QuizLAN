import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import bcrypt from 'bcryptjs';

export const HOST_SESSION_COOKIE = 'quizlan_host_session';
export const HOST_SESSION_TTL_MS = 8 * 60 * 60 * 1000;
export const HOST_SESSION_IDLE_MS = 30 * 60 * 1000;
export const HOST_CSRF_HEADER = 'x-csrf-token';

const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_LIMIT = 5;

function digest(value) {
  return createHash('sha256').update(value).digest('hex');
}

export function parseCookie(header, name) {
  for (const part of String(header || '').split(';')) {
    const separator = part.indexOf('=');
    if (separator < 0 || part.slice(0, separator).trim() !== name) continue;
    try {
      return decodeURIComponent(part.slice(separator + 1).trim());
    } catch {
      return null;
    }
  }
  return null;
}

export function isBcryptHash(value) {
  return typeof value === 'string' && /^\$2[aby]\$\d\d\$[./A-Za-z0-9]{53}$/.test(value);
}

export class HostSecurity {
  constructor({ now = () => Date.now() } = {}) {
    this.passwordHash = null;
    this.initializationState = 'uninitialized';
    this.sessions = new Map();
    this.loginAttempts = new Map();
    this.activeSessionKey = null;
    this.now = now;
  }

  get configured() {
    return this.initializationState === 'initialized' && isBcryptHash(this.passwordHash);
  }

  async initializePassword(password, confirmation) {
    if (this.initializationState !== 'uninitialized') {
      return { success: false, statusCode: 409, error: 'The host password has already been initialized for this server session.' };
    }
    if (typeof password !== 'string' || [...password].length < 12 || Buffer.byteLength(password, 'utf8') > 72) {
      return { success: false, statusCode: 400, error: 'Password must be at least 12 characters and no more than 72 UTF-8 bytes.' };
    }
    if (typeof confirmation !== 'string' || password !== confirmation) {
      return { success: false, statusCode: 400, error: 'Password confirmation does not match.' };
    }

    // Claim initialization synchronously before awaiting bcrypt so concurrent requests cannot both win.
    this.initializationState = 'initializing';
    try {
      const passwordHash = await bcrypt.hash(password, 12);
      if (this.initializationState !== 'initializing') {
        return { success: false, statusCode: 409, error: 'Host password initialization was interrupted.' };
      }
      this.passwordHash = passwordHash;
      this.initializationState = 'initialized';
      return { success: true };
    } catch {
      this.initializationState = 'uninitialized';
      return { success: false, statusCode: 500, error: 'Host password could not be initialized.' };
    }
  }

  async verifyPassword(password) {
    if (!this.configured || typeof password !== 'string' || Buffer.byteLength(password, 'utf8') > 72) return false;
    try {
      return await bcrypt.compare(password, this.passwordHash);
    } catch {
      return false;
    }
  }

  checkLoginRateLimit(ip) {
    const now = this.now();
    const record = this.loginAttempts.get(ip);
    if (!record) return { allowed: true, retryAfterSeconds: 0 };
    if (record.blockedUntil > now) {
      return { allowed: false, retryAfterSeconds: Math.ceil((record.blockedUntil - now) / 1000) };
    }
    if (now - record.windowStartedAt >= LOGIN_WINDOW_MS) {
      this.loginAttempts.delete(ip);
      return { allowed: true, retryAfterSeconds: 0 };
    }
    return { allowed: true, retryAfterSeconds: 0 };
  }

  recordLoginFailure(ip) {
    const now = this.now();
    let record = this.loginAttempts.get(ip);
    if (!record || now - record.windowStartedAt >= LOGIN_WINDOW_MS) {
      record = { windowStartedAt: now, failures: 0, blockedUntil: 0 };
    }
    record.failures += 1;
    if (record.failures >= LOGIN_LIMIT) record.blockedUntil = now + LOGIN_WINDOW_MS;
    this.loginAttempts.set(ip, record);
    return record.blockedUntil > now
      ? { blocked: true, retryAfterSeconds: Math.ceil((record.blockedUntil - now) / 1000) }
      : { blocked: false, retryAfterSeconds: 0 };
  }

  clearLoginFailures(ip) {
    this.loginAttempts.delete(ip);
  }

  createSession() {
    const revokedSessionKeys = [...this.sessions.keys()];
    this.sessions.clear();

    const token = randomBytes(32).toString('base64url');
    const key = digest(token);
    const now = this.now();
    const session = {
      key,
      role: 'host',
      csrfToken: randomBytes(32).toString('base64url'),
      createdAt: now,
      lastActivityAt: now,
      expiresAt: now + HOST_SESSION_TTL_MS
    };
    this.sessions.set(key, session);
    this.activeSessionKey = key;
    return { token, session, revokedSessionKeys };
  }

  getSessionByKey(key, { touch = false } = {}) {
    if (!key || key !== this.activeSessionKey) return null;
    const session = this.sessions.get(key);
    if (!session) return null;
    const now = this.now();
    if (now >= session.expiresAt || now - session.lastActivityAt >= HOST_SESSION_IDLE_MS) {
      this.invalidateSession(key);
      return null;
    }
    if (touch) session.lastActivityAt = now;
    return session;
  }

  getSessionFromCookieHeader(header, { touch = false } = {}) {
    const token = parseCookie(header, HOST_SESSION_COOKIE);
    if (!token || token.length > 128) return null;
    return this.getSessionByKey(digest(token), { touch });
  }

  invalidateSession(key) {
    if (!key) return false;
    const removed = this.sessions.delete(key);
    if (this.activeSessionKey === key) this.activeSessionKey = null;
    return removed;
  }

  invalidateAllSessions() {
    const keys = [...this.sessions.keys()];
    this.sessions.clear();
    this.activeSessionKey = null;
    return keys;
  }

  destroy() {
    this.passwordHash = null;
    this.initializationState = 'uninitialized';
    this.invalidateAllSessions();
    this.loginAttempts.clear();
  }

  createExpressMiddleware() {
    return (req, _res, next) => {
      req.hostSession = this.getSessionFromCookieHeader(req.headers.cookie, { touch: true });
      next();
    };
  }
}

export function setHostSessionCookie(res, token, { secure = false } = {}) {
  const securePart = secure ? '; Secure' : '';
  res.setHeader('Set-Cookie', `${HOST_SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; Max-Age=${HOST_SESSION_TTL_MS / 1000}; HttpOnly; SameSite=Strict${securePart}`);
}

export function clearHostSessionCookie(res, { secure = false } = {}) {
  const securePart = secure ? '; Secure' : '';
  res.setHeader('Set-Cookie', `${HOST_SESSION_COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict${securePart}`);
}

export function requireHostRequest(req, res, next) {
  if (!req.hostSession) return res.status(401).json({ error: 'Host authentication required.' });
  if (req.hostSession.role !== 'host') return res.status(403).json({ error: 'Host access required.' });
  next();
}

export function requireHostCsrf(req, res, next) {
  const supplied = req.get(HOST_CSRF_HEADER) || '';
  const expected = req.hostSession?.csrfToken || '';
  const suppliedBuffer = Buffer.from(supplied);
  const expectedBuffer = Buffer.from(expected);
  if (!expected || suppliedBuffer.length !== expectedBuffer.length || !timingSafeEqual(suppliedBuffer, expectedBuffer)) {
    return res.status(403).json({ error: 'Request verification failed.' });
  }
  next();
}
