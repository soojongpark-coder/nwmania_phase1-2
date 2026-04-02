import { RequestHandler } from 'express';
import helmet from 'helmet';
import cors from 'cors';
import rateLimit from 'express-rate-limit';
import { RequestContext } from '../../context/RequestContext';
import { IAuditEventStore } from '../../audit/IAuditEventStore';
import { randomUUID } from 'crypto';

// ─── Configuration (env-driven with safe defaults) ──────────────────────────

/** Comma-separated allowed origins. Default: localhost only. */
const CORS_ORIGINS = (process.env.CORS_ALLOWED_ORIGINS ?? 'http://localhost:3000,http://localhost:3001')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);

/** Requests per window per IP. Default: 100 per 15 minutes. */
const RATE_LIMIT_MAX    = parseInt(process.env.RATE_LIMIT_MAX ?? '100', 10);
const RATE_LIMIT_WINDOW = parseInt(process.env.RATE_LIMIT_WINDOW_MS ?? String(15 * 60 * 1_000), 10);

/** Body size limit for JSON payloads. Default: 1mb. */
const BODY_SIZE_LIMIT = process.env.BODY_SIZE_LIMIT ?? '1mb';

// ─── Helmet (HTTP security headers) ─────────────────────────────────────────

/**
 * helmetMiddleware — sets security-related HTTP headers.
 *
 * Includes:
 *   - X-Content-Type-Options: nosniff
 *   - X-Frame-Options: SAMEORIGIN
 *   - Strict-Transport-Security (HSTS)
 *   - X-XSS-Protection
 *   - Content-Security-Policy (default-src 'self')
 *   - Referrer-Policy: no-referrer
 *
 * CSP is relaxed for API-only backends (no inline scripts to protect).
 */
export const helmetMiddleware: RequestHandler = helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc:  ["'self'"],
      styleSrc:   ["'self'"],
      imgSrc:     ["'self'"],
    },
  },
  crossOriginEmbedderPolicy: false, // API doesn't serve HTML
});

// ─── CORS (cross-origin allowlist) ──────────────────────────────────────────

/**
 * corsMiddleware — restricts cross-origin requests to an explicit allowlist.
 *
 * Configured via CORS_ALLOWED_ORIGINS env variable (comma-separated).
 * Credentials (cookies) are allowed so Better Auth sessions work cross-origin.
 */
export const corsMiddleware: RequestHandler = cors({
  origin: (origin, callback) => {
    // Allow requests with no origin (server-to-server, curl, etc.)
    if (!origin) {
      callback(null, true);
      return;
    }
    if (CORS_ORIGINS.includes(origin)) {
      callback(null, true);
    } else {
      callback(new Error(`CORS: origin "${origin}" not allowed`));
    }
  },
  credentials: true, // Required for Better Auth cookie-based sessions
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Correlation-ID', 'Idempotency-Key'],
  exposedHeaders: ['X-Correlation-ID', 'X-Request-ID'],
  maxAge: 600, // Pre-flight cache: 10 minutes
}) as RequestHandler;

// ─── Rate limiter ───────────────────────────────────────────────────────────

/**
 * apiRateLimiter — per-IP rate limiting for the API.
 *
 * Default: 100 requests per 15 minutes per IP.
 * Configurable via RATE_LIMIT_MAX and RATE_LIMIT_WINDOW_MS env variables.
 *
 * Returns 429 with the standard ApiResponse error envelope.
 */
export const apiRateLimiter: RequestHandler = rateLimit({
  windowMs: RATE_LIMIT_WINDOW,
  max: RATE_LIMIT_MAX,
  standardHeaders: true,  // Return rate limit info in RateLimit-* headers
  legacyHeaders: false,   // Disable X-RateLimit-* headers
  message: {
    success: false,
    data: null,
    error: {
      code: 'RATE_LIMIT_EXCEEDED',
      message: `Too many requests. Limit: ${RATE_LIMIT_MAX} per ${Math.round(RATE_LIMIT_WINDOW / 60_000)} minutes.`,
    },
  },
  skip: () => process.env.NODE_ENV === 'test', // Skip in tests
});

// ─── Configurable body size limit ───────────────────────────────────────────

/**
 * Returns the configured body size limit string.
 * Used by express.json({ limit: ... }) in app.ts.
 */
export function getBodySizeLimit(): string {
  return BODY_SIZE_LIMIT;
}

// ─── Audit logging middleware ───────────────────────────────────────────────

/**
 * Shared audit event store reference.
 *
 * Set via `setAuditEventStore()` during app bootstrap so the middleware
 * can capture security-relevant events (401, 403, 429) without passing
 * the store through Express middleware signatures.
 */
let _auditEventStore: IAuditEventStore | undefined;

/**
 * Configure the audit event store for the audit log middleware.
 * Call once during app bootstrap, before any request is processed.
 */
export function setAuditEventStore(store: IAuditEventStore): void {
  _auditEventStore = store;
}

/** Status codes considered security-relevant for the audit event store. */
const SECURITY_STATUS_CODES = new Set([401, 403, 429]);

/**
 * auditLogMiddleware — logs every request completion with security-relevant
 * fields for compliance and incident investigation.
 *
 * Runs on response finish (not on request entry) so it captures the
 * status code and duration.
 *
 * Fields logged:
 *   - correlationId, requestId (from RequestContext)
 *   - userId (from session middleware, if authenticated)
 *   - method, path, statusCode
 *   - IP address, user agent
 *   - duration
 *
 * Security-relevant responses (401, 403, 429) are also written to the
 * audit event store so the pilot dashboard can display them.
 */
export function auditLogMiddleware(
  req: import('express').Request,
  res: import('express').Response,
  next: import('express').NextFunction,
): void {
  const startTime = Date.now();

  res.on('finish', () => {
    const duration  = Date.now() - startTime;
    const userId    = RequestContext.getUserId() ?? 'anonymous';
    const corrId    = RequestContext.getCorrelationId();
    const requestId = RequestContext.getRequestId();

    // Use req.log if available (Pino child logger from requestLogger middleware),
    // otherwise fall back to console.
    const logFn = req.log?.info?.bind(req.log) ?? console.log;
    logFn('Audit log', {
      audit:         true,
      correlationId: corrId,
      requestId,
      userId,
      method:        req.method,
      path:          req.originalUrl,
      statusCode:    res.statusCode,
      ip:            req.ip,
      userAgent:     req.get('user-agent') ?? 'unknown',
      durationMs:    duration,
    });

    // Capture security-relevant events in the queryable store.
    if (_auditEventStore && SECURITY_STATUS_CODES.has(res.statusCode)) {
      _auditEventStore.append({
        eventId:       randomUUID(),
        timestamp:     new Date().toISOString(),
        method:        req.method,
        path:          req.originalUrl,
        statusCode:    res.statusCode,
        userId,
        ip:            req.ip ?? 'unknown',
        userAgent:     req.get('user-agent') ?? 'unknown',
        durationMs:    duration,
        correlationId: corrId ?? 'unknown',
      });
    }
  });

  next();
}
