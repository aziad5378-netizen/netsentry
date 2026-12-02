"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
require("dotenv/config");
const express_1 = __importDefault(require("express"));
const cors_1 = __importDefault(require("cors"));
const cookie_parser_1 = __importDefault(require("cookie-parser"));
const auth_1 = __importDefault(require("./routes/auth"));
const client_1 = __importDefault(require("./routes/client"));
const admin_1 = __importDefault(require("./routes/admin"));
const agent_1 = __importDefault(require("./routes/agent"));
const security_1 = require("./middleware/security");
const app = (0, express_1.default)();
const PORT = Number(process.env.PORT) || 4000;
const FRONTEND_URL = process.env.FRONTEND_URL || 'http://localhost:5173';
const ADMIN_URL = process.env.ADMIN_URL || 'http://localhost:5174';
app.use(security_1.securityHeaders);
app.use((0, security_1.rateLimit)(200, 60_000));
app.use((0, cors_1.default)({
    origin: [FRONTEND_URL, ADMIN_URL],
    credentials: true,
}));
app.use(express_1.default.json());
app.use((0, cookie_parser_1.default)());
app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', service: 'netsentry-api', timestamp: new Date().toISOString() });
});
app.use('/api/auth', auth_1.default);
app.use('/api/client', client_1.default);
app.use('/api/admin', admin_1.default);
app.use('/api/agent', agent_1.default);
app.use((err, _req, res, _next) => {
    console.error(err);
    res.status(500).json({ error: 'Internal server error' });
});
app.listen(PORT, () => {
    console.log(`NetSentry API running on http://localhost:${PORT}`);
});
