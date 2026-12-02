"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.signToken = signToken;
exports.requireAuth = requireAuth;
exports.requireRole = requireRole;
exports.requireAgentKey = requireAgentKey;
const jsonwebtoken_1 = __importDefault(require("jsonwebtoken"));
const prisma_1 = require("../lib/prisma");
const JWT_SECRET = process.env.JWT_SECRET || 'netsentry-super-secret-jwt-key-change-in-prod';
function signToken(payload) {
    return jsonwebtoken_1.default.sign(payload, JWT_SECRET, { expiresIn: '7d' });
}
function requireAuth(req, res, next) {
    const cookieToken = req.cookies?.netsentry_token;
    const authHeader = req.headers.authorization;
    const bearerToken = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : undefined;
    const token = bearerToken || cookieToken;
    if (!token) {
        res.status(401).json({ error: 'Authentication required' });
        return;
    }
    try {
        const decoded = jsonwebtoken_1.default.verify(token, JWT_SECRET);
        req.user = decoded;
        next();
    }
    catch {
        res.status(401).json({ error: 'Invalid or expired token' });
    }
}
function requireRole(...roles) {
    return (req, res, next) => {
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
async function requireAgentKey(req, res, next) {
    const agentKey = req.headers['x-agent-key'];
    if (!agentKey || typeof agentKey !== 'string') {
        res.status(401).json({ error: 'Missing X-Agent-Key header' });
        return;
    }
    const agent = await prisma_1.prisma.agentNode.findUnique({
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
