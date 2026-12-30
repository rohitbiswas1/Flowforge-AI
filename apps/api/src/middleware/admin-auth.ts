import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

function sha256Digest(value: string): Buffer {
  return crypto.createHash('sha256').update(value, 'utf8').digest();
}

export function constantTimeEqual(a: string, b: string): boolean {
  if (!a || !b) return false;
  return crypto.timingSafeEqual(sha256Digest(a), sha256Digest(b));
}

export function extractAdminSecret(req: Request): string | null {
  const headerSecret = req.headers['x-admin-secret'];
  if (typeof headerSecret === 'string' && headerSecret.trim().length > 0) {
    return headerSecret.trim();
  }
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token.length > 0) return token;
  }
  return null;
}

export function createAdminAuthMiddleware(configuredSecret?: string) {
  const expected = configuredSecret?.trim() ?? '';

  return function requireAdminSecret(req: Request, res: Response, next: NextFunction): void {
    if (!expected || expected.length < 16) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Not found.' } });
      return;
    }

    const provided = extractAdminSecret(req);
    if (!provided || !constantTimeEqual(provided, expected)) {
      res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Unauthorized.' } });
      return;
    }

    next();
  };
}
