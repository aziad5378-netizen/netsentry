"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const zod_1 = require("zod");
const client_1 = require("@prisma/client");
const prisma_1 = require("../lib/prisma");
const auth_1 = require("../middleware/auth");
const router = (0, express_1.Router)();
router.use(auth_1.requireAgentKey);
const telemetrySchema = zod_1.z.object({
    posLatencyMs: zod_1.z.number().min(0),
    packetLossPct: zod_1.z.number().min(0).max(100),
    guestTrafficMbps: zod_1.z.number().min(0),
    mitigationActive: zod_1.z.boolean().default(false),
    cpuPct: zod_1.z.number().min(0).max(100).optional(),
    memPct: zod_1.z.number().min(0).max(100).optional(),
});
router.post('/telemetry', async (req, res) => {
    const parsed = telemetrySchema.safeParse(req.body);
    if (!parsed.success) {
        return res.status(400).json({ error: 'Invalid telemetry payload', details: parsed.error.flatten() });
    }
    const { posLatencyMs, packetLossPct, guestTrafficMbps, mitigationActive, cpuPct, memPct } = parsed.data;
    const agent = req.agent;
    const [sample] = await Promise.all([
        prisma_1.prisma.telemetrySample.create({
            data: {
                siteId: agent.siteId,
                agentId: agent.id,
                posLatencyMs,
                packetLossPct,
                guestTrafficMbps,
                mitigationActive,
            },
        }),
        prisma_1.prisma.agentNode.update({
            where: { id: agent.id },
            data: {
                status: client_1.AgentStatus.ONLINE,
                lastHeartbeatAt: new Date(),
                ...(cpuPct !== undefined ? { cpuPct } : {}),
                ...(memPct !== undefined ? { memPct } : {}),
            },
        }),
    ]);
    res.status(201).json(sample);
});
const agentIncidentSchema = zod_1.z.object({
    triggerType: zod_1.z.nativeEnum(client_1.TriggerType),
    triggerSummary: zod_1.z.string().min(3),
    actionSummary: zod_1.z.string().min(3),
    recoveryDurationSec: zod_1.z.number().int().min(0).optional(),
    status: zod_1.z.nativeEnum(client_1.IncidentStatus),
    detectAt: zod_1.z.string().datetime(),
    detectNote: zod_1.z.string(),
    decideAt: zod_1.z.string().datetime(),
    decideNote: zod_1.z.string(),
    actAt: zod_1.z.string().datetime(),
    actNote: zod_1.z.string(),
    verifyAt: zod_1.z.string().datetime().optional(),
    verifyNote: zod_1.z.string().optional(),
});
router.post('/incidents', async (req, res) => {
    const parsed = agentIncidentSchema.safeParse(req.body);
    if (!parsed.success) {
        return res.status(400).json({ error: 'Invalid incident payload', details: parsed.error.flatten() });
    }
    const d = parsed.data;
    const agent = req.agent;
    const incident = await prisma_1.prisma.incident.create({
        data: {
            siteId: agent.siteId,
            agentId: agent.id,
            triggerType: d.triggerType,
            triggerSummary: d.triggerSummary,
            actionSummary: d.actionSummary,
            recoveryDurationSec: d.recoveryDurationSec,
            status: d.status,
            detectAt: new Date(d.detectAt),
            detectNote: d.detectNote,
            decideAt: new Date(d.decideAt),
            decideNote: d.decideNote,
            actAt: new Date(d.actAt),
            actNote: d.actNote,
            verifyAt: d.verifyAt ? new Date(d.verifyAt) : null,
            verifyNote: d.verifyNote ?? null,
        },
    });
    res.status(201).json(incident);
});
exports.default = router;
