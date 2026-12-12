import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import type { UserDTO } from '@virallens/shared';
import type { AppDatabase } from '../db/database.js';

export interface AuthTokenPayload {
  sub: string;
  email: string;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  const keyBuf = Buffer.from(keyHex, 'hex');
  const derived = crypto.scryptSync(password, salt, 64);
  if (keyBuf.length !== derived.length) return false;
  return crypto.timingSafeEqual(keyBuf, derived);
}

export function signAuthToken(user: UserDTO, jwtSecret: string): string {
  return jwt.sign({ sub: user.id, email: user.email } satisfies AuthTokenPayload, jwtSecret, {
    expiresIn: '7d',
  });
}

export function verifyAuthToken(token: string, jwtSecret: string): AuthTokenPayload | null {
  try {
    const decoded = jwt.verify(token, jwtSecret);
    if (typeof decoded === 'object' && decoded !== null && typeof decoded.sub === 'string' && typeof decoded.email === 'string') {
      return { sub: decoded.sub, email: decoded.email };
    }
    return null;
  } catch {
    return null;
  }
}

export class AuthService {
  constructor(private readonly appDb: AppDatabase, private readonly jwtSecret: string) {}

  signup(email: string, name: string, password: string): { user: UserDTO; token: string } {
    const normalizedEmail = email.trim().toLowerCase();
    const existing = this.appDb.db
      .prepare('SELECT id FROM users WHERE email = ?')
      .get(normalizedEmail) as { id: string } | undefined;

    if (existing) {
      throw new AuthError('An account with this email already exists', 409);
    }

    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const passwordHash = hashPassword(password);

    this.appDb.db
      .prepare('INSERT INTO users (id, email, name, password_hash, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(id, normalizedEmail, name.trim(), passwordHash, now);

    const user: UserDTO = { id, email: normalizedEmail, name: name.trim(), createdAt: now };
    const token = signAuthToken(user, this.jwtSecret);
    return { user, token };
  }

  login(email: string, password: string): { user: UserDTO; token: string } {
    const normalizedEmail = email.trim().toLowerCase();
    const row = this.appDb.db
      .prepare('SELECT id, email, name, password_hash, created_at FROM users WHERE email = ?')
      .get(normalizedEmail) as
      | { id: string; email: string; name: string; password_hash: string; created_at: string }
      | undefined;

    if (!row || !verifyPassword(password, row.password_hash)) {
      throw new AuthError('Invalid email or password', 401);
    }

    const user: UserDTO = {
      id: row.id,
      email: row.email,
      name: row.name,
      createdAt: row.created_at,
    };
    const token = signAuthToken(user, this.jwtSecret);
    return { user, token };
  }

  getUserById(userId: string): UserDTO | null {
    const row = this.appDb.db
      .prepare('SELECT id, email, name, created_at FROM users WHERE id = ?')
      .get(userId) as { id: string; email: string; name: string; created_at: string } | undefined;

    if (!row) return null;
    return {
      id: row.id,
      email: row.email,
      name: row.name,
      createdAt: row.created_at,
    };
  }
}

export class AuthError extends Error {
  constructor(message: string, public readonly statusCode: number) {
    super(message);
    this.name = 'AuthError';
  }
}
