import type { NextFunction, Request, Response } from 'express';
import type { UserDTO } from '@virallens/shared';
import { AuthService, verifyAuthToken } from '../services/auth.js';

export const AUTH_COOKIE_NAME = 'virallens_token';

export interface AuthenticatedRequest extends Request {
  user?: UserDTO;
}

export function extractToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const bearer = authHeader.slice(7).trim();
    if (bearer) return bearer;
  }
  const cookieToken = req.cookies?.[AUTH_COOKIE_NAME];
  if (typeof cookieToken === 'string' && cookieToken.trim()) {
    return cookieToken.trim();
  }
  return null;
}

export function createRequireAuth(authService: AuthService, jwtSecret: string) {
  return function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
    const token = extractToken(req);
    if (!token) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }

    const payload = verifyAuthToken(token, jwtSecret);
    if (!payload) {
      res.status(401).json({ error: 'Invalid or expired session' });
      return;
    }

    const user = authService.getUserById(payload.sub);
    if (!user) {
      res.status(401).json({ error: 'Account no longer exists' });
      return;
    }

    req.user = user;
    next();
  };
}
