import { Router } from 'express';
import { z } from 'zod';
import { AUTH_COOKIE_NAME, type AuthenticatedRequest } from '../middleware/auth.js';
import { AuthError, AuthService } from '../services/auth.js';

const signupSchema = z.object({
  email: z.string().email('Please enter a valid email address'),
  name: z.string().trim().min(2, 'Name must be at least 2 characters').max(80),
  password: z.string().min(8, 'Password must be at least 8 characters').max(128),
});

const loginSchema = z.object({
  email: z.string().email('Please enter a valid email address'),
  password: z.string().min(1, 'Password is required'),
});

export function createAuthRouter(authService: AuthService, requireAuth: ReturnType<typeof import('../middleware/auth.js').createRequireAuth>) {
  const router = Router();

  const cookieOpts = {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: process.env.NODE_ENV === 'production',
    maxAge: 7 * 24 * 60 * 60 * 1000,
    path: '/',
  };

  router.post('/signup', (req, res) => {
    const parsed = signupSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid signup data' });
      return;
    }

    try {
      const { user, token } = authService.signup(parsed.data.email, parsed.data.name, parsed.data.password);
      res.cookie(AUTH_COOKIE_NAME, token, cookieOpts);
      res.status(201).json({ user, token });
    } catch (err) {
      if (err instanceof AuthError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: 'Failed to create account' });
    }
  });

  router.post('/login', (req, res) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid login credentials' });
      return;
    }

    try {
      const { user, token } = authService.login(parsed.data.email, parsed.data.password);
      res.cookie(AUTH_COOKIE_NAME, token, cookieOpts);
      res.json({ user, token });
    } catch (err) {
      if (err instanceof AuthError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: 'Failed to sign in' });
    }
  });

  router.post('/logout', (_req, res) => {
    res.clearCookie(AUTH_COOKIE_NAME, { path: '/' });
    res.json({ ok: true });
  });

  router.get('/me', requireAuth, (req: AuthenticatedRequest, res) => {
    res.json({ user: req.user });
  });

  return router;
}
