import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { UserRole } from '@prisma/client';
import { prisma } from '../lib/prisma';

export interface AuthPayload {
  userId: string;
  email: string;
  role: UserRole;
  organizationId: string | null;
}

export interface AuthRequest extends Request {
  user?: AuthPayload;
  agent?: {
    id: string;
    siteId: string;
    hostname: string;
  };
}

const JWT_SECRET = process.env.JWT_SECRET || 'netsentry-super-secret-jwt-key-change-in-prod';

export function signToken(payload: AuthPayload): string {
  return jwt.sign(payload, JWT_SECRET, { expiresIn: '7d' });
}

export function requireAuth(req: AuthRequest, res: Response, next: NextFunction): void {
  const cookieToken = req.cookies?.netsentry_token;
  const authHeader = req.headers.authorization;
  const bearerToken = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : undefined;
  const token = bearerToken || cookieToken;

  if (!token) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }

  try {
    const decoded = jwt.verify(token, JWT_SECRET) as AuthPayload;
    req.user = decoded;
    next();
  } catch {
    res.status(401).json({ error: 'Invalid or expired token' });
  }
}

export function requireRole(...roles: UserRole[]) {
  return (req: AuthRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    if (!roles.includes(req.user.role)) {
      res.status(403).json({ error: 'Insufficient permissions for this portal' });
      return;
    }
    next();
  };
}

export async function requireAgentKey(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
  const agentKey = req.headers['x-agent-key'];
  if (!agentKey || typeof agentKey !== 'string') {
    res.status(401).json({ error: 'Missing X-Agent-Key header' });
    return;
  }

  const agent = await prisma.agentNode.findUnique({
    where: { agentKey },
    select: { id: true, siteId: true, hostname: true },
  });

  if (!agent) {
    res.status(401).json({ error: 'Invalid X-Agent-Key' });
    return;
  }

  req.agent = agent;
  next();
}
