"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const zod_1 = require("zod");
const crypto_1 = __importDefault(require("crypto"));
const client_1 = require("@prisma/client");
const prisma_1 = require("../lib/prisma");
const auth_1 = require("../middleware/auth");
const router = (0, express_1.Router)();
router.use(auth_1.requireAuth, (0, auth_1.requireRole)(client_1.UserRole.SUPER_ADMIN));
router.get('/overview', async (_req, res) => {
    const [totalSites, activeSites, onlineAgents, offlineAgents, activeMitigations, resolved24h, resolved30d, sites] = await Promise.all([
        prisma_1.prisma.site.count(),
        prisma_1.prisma.site.count({ where: { status: client_1.SiteStatus.ACTIVE } }),
        prisma_1.prisma.agentNode.count({ where: { status: client_1.AgentStatus.ONLINE } }),
        prisma_1.prisma.agentNode.count({ where: { status: client_1.AgentStatus.OFFLINE } }),
        prisma_1.prisma.vlanSegment.count({ where: { vlanId: 30, status: client_1.SegmentStatus.LIMITED } }),
        prisma_1.prisma.incident.count({
            where: {
                status: client_1.IncidentStatus.RECOVERED,
                createdAt: { gte: new Date(Date.now() - 24 * 60 * 60 * 1000) },
            },
        }),
        prisma_1.prisma.incident.count({
            where: {
                status: client_1.IncidentStatus.RECOVERED,
                createdAt: { gte: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000) },
            },
        }),
        prisma_1.prisma.site.findMany({
            include: {
                organization: true,
                agents: true,
                telemetry: { orderBy: { sampledAt: 'desc' }, take: 1 },
            },
            orderBy: { createdAt: 'asc' },
        }),
    ]);
    res.json({
        kpis: {
            totalSites,
            activeSites,
            onlineAgents,
            offlineAgents,
            activeMitigations,
            resolved24h,
            resolved30d,
        },
        fleetHealth: sites.map((s) => ({
            id: s.id,
            name: s.name,
            city: s.city,
            status: s.status,
            organizationName: s.organization.name,
            businessType: s.organization.businessType,
            agentStatus: s.agents[0]?.status ?? client_1.AgentStatus.OFFLINE,
            lastHeartbeatAt: s.agents[0]?.lastHeartbeatAt ?? null,
            posLatencyMs: s.telemetry[0]?.posLatencyMs ?? null,
            packetLossPct: s.telemetry[0]?.packetLossPct ?? null,
        })),
    });
});
router.get('/clients', async (_req, res) => {
    const orgs = await prisma_1.prisma.organization.findMany({
        include: {
            sites: {
                include: {
                    agents: true,
                    licenses: { orderBy: { createdAt: 'desc' }, take: 1 },
                },
            },
        },
        orderBy: { createdAt: 'desc' },
    });
    res.json(orgs);
});
const createClientSchema = zod_1.z.object({
    organizationName: zod_1.z.string().min(2),
    businessType: zod_1.z.nativeEnum(client_1.BusinessType),
    contactEmail: zod_1.z.string().email(),
    contactPhone: zod_1.z.string().min(5),
    tier: zod_1.z.nativeEnum(client_1.LicenseTier),
    siteName: zod_1.z.string().min(2),
    city: zod_1.z.string().min(2),
    address: zod_1.z.string().min(3),
    status: zod_1.z.nativeEnum(client_1.SiteStatus).default(client_1.SiteStatus.PILOT),
});
router.post('/clients', async (req, res) => {
    const parsed = createClientSchema.safeParse(req.body);
    if (!parsed.success) {
        return res.status(400).json({ error: 'Invalid client payload', details: parsed.error.flatten() });
    }
    const d = parsed.data;
    const org = await prisma_1.prisma.organization.create({
        data: {
            name: d.organizationName,
            businessType: d.businessType,
            contactEmail: d.contactEmail,
            contactPhone: d.contactPhone,
            tier: d.tier,
            status: d.status,
            sites: {
                create: {
                    name: d.siteName,
                    city: d.city,
                    address: d.address,
                    status: d.status,
                    segments: {
                        create: [
                            { vlanId: 10, name: 'POS and kitchen', cidr: '10.10.10.0/24', deviceCount: 2, isProtected: true },
                            { vlanId: 20, name: 'Staff', cidr: '10.10.20.0/24', deviceCount: 4, isProtected: true },
                            { vlanId: 30, name: 'Guests', cidr: '10.10.30.0/24', deviceCount: 0, isProtected: false },
                            { vlanId: 99, name: 'Management', cidr: '10.10.99.0/24', deviceCount: 2, isProtected: true },
                        ],
                    },
                },
            },
        },
        include: { sites: true },
    });
    await prisma_1.prisma.auditLog.create({
        data: {
            actorId: req.user.userId,
            actorEmail: req.user.email,
            siteId: org.sites[0].id,
            action: 'CLIENT_CREATED',
            details: `Created organization ${org.name} and site ${org.sites[0].name}`,
        },
    });
    res.status(201).json(org);
});
router.patch('/sites/:siteId/status', async (req, res) => {
    const status = zod_1.z.nativeEnum(client_1.SiteStatus).safeParse(req.body.status);
    if (!status.success)
        return res.status(400).json({ error: 'Invalid status' });
    const site = await prisma_1.prisma.site.update({
        where: { id: String(req.params.siteId) },
        data: { status: status.data },
    });
    await prisma_1.prisma.auditLog.create({
        data: {
            actorId: req.user.userId,
            actorEmail: req.user.email,
            siteId: site.id,
            action: 'SITE_STATUS_CHANGED',
            details: `Site ${site.name} status set to ${status.data}`,
        },
    });
    res.json(site);
});
router.get('/agents', async (_req, res) => {
    const agents = await prisma_1.prisma.agentNode.findMany({
        include: { site: { include: { organization: true } } },
        orderBy: { lastHeartbeatAt: 'desc' },
    });
    res.json(agents);
});
router.get('/licenses', async (_req, res) => {
    const licenses = await prisma_1.prisma.licenseKey.findMany({
        include: { site: { include: { organization: true } } },
        orderBy: { createdAt: 'desc' },
    });
    res.json(licenses);
});
const createLicenseSchema = zod_1.z.object({
    siteId: zod_1.z.string().min(1),
    tier: zod_1.z.nativeEnum(client_1.LicenseTier),
    maxDevices: zod_1.z.number().int().min(5).max(1000),
    daysValid: zod_1.z.number().int().min(7).max(1095).default(365),
    deliveryChannel: zod_1.z.enum(['WhatsApp', 'Email']).default('WhatsApp'),
});
router.post('/licenses', async (req, res) => {
    const parsed = createLicenseSchema.safeParse(req.body);
    if (!parsed.success)
        return res.status(400).json({ error: 'Invalid license payload' });
    const { siteId, tier, maxDevices, daysValid, deliveryChannel } = parsed.data;
    const part1 = crypto_1.default.randomBytes(2).toString('hex').toUpperCase();
    const part2 = crypto_1.default.randomBytes(2).toString('hex').toUpperCase();
    const key = `NS-${part1}-${new Date().getFullYear()}-${part2}`;
    const license = await prisma_1.prisma.licenseKey.create({
        data: {
            key,
            siteId,
            tier,
            maxDevices,
            status: client_1.LicenseStatus.ACTIVE,
            expiresAt: new Date(Date.now() + daysValid * 24 * 60 * 60 * 1000),
            deliveryChannel,
            lastDeliveredAt: new Date(),
        },
        include: { site: true },
    });
    await prisma_1.prisma.auditLog.create({
        data: {
            actorId: req.user.userId,
            actorEmail: req.user.email,
            siteId,
            action: 'LICENSE_ISSUED',
            details: `Issued ${tier} key ${key} (${maxDevices} devices) via ${deliveryChannel}`,
        },
    });
    res.status(201).json(license);
});
router.patch('/licenses/:id/revoke', async (req, res) => {
    const license = await prisma_1.prisma.licenseKey.update({
        where: { id: String(req.params.id) },
        data: { status: client_1.LicenseStatus.REVOKED },
    });
    await prisma_1.prisma.auditLog.create({
        data: {
            actorId: req.user.userId,
            actorEmail: req.user.email,
            siteId: license.siteId,
            action: 'LICENSE_REVOKED',
            details: `Revoked license key ${license.key}`,
        },
    });
    res.json(license);
});
router.get('/incidents', async (_req, res) => {
    const [incidents, auditLogs] = await Promise.all([
        prisma_1.prisma.incident.findMany({
            include: { site: { select: { id: true, name: true, city: true } } },
            orderBy: { createdAt: 'desc' },
            take: 100,
        }),
        prisma_1.prisma.auditLog.findMany({
            include: { site: { select: { id: true, name: true } } },
            orderBy: { createdAt: 'desc' },
            take: 100,
        }),
    ]);
    res.json({ incidents, auditLogs });
});
router.put('/sites/:siteId/policies', async (req, res) => {
    const siteId = String(req.params.siteId);
    const { autonomousMode, posLatencyLimitMs, packetLossLimitPct, mustLastSeconds, guestDeviceLimitMbps, guestPoolCapMbps, releaseAfterStableMinutes, } = req.body;
    const updated = await prisma_1.prisma.site.update({
        where: { id: siteId },
        data: {
            ...(autonomousMode ? { autonomousMode } : {}),
            ...(posLatencyLimitMs !== undefined ? { posLatencyLimitMs: Number(posLatencyLimitMs) } : {}),
            ...(packetLossLimitPct !== undefined ? { packetLossLimitPct: Number(packetLossLimitPct) } : {}),
            ...(mustLastSeconds !== undefined ? { mustLastSeconds: Number(mustLastSeconds) } : {}),
            ...(guestDeviceLimitMbps !== undefined ? { guestDeviceLimitMbps: Number(guestDeviceLimitMbps) } : {}),
            ...(guestPoolCapMbps !== undefined ? { guestPoolCapMbps: Number(guestPoolCapMbps) } : {}),
            ...(releaseAfterStableMinutes !== undefined ? { releaseAfterStableMinutes: Number(releaseAfterStableMinutes) } : {}),
        },
    });
    await prisma_1.prisma.auditLog.create({
        data: {
            actorId: req.user.userId,
            actorEmail: req.user.email,
            siteId,
            action: 'ADMIN_POLICY_OVERRIDE',
            details: `Admin updated policy: ${updated.posLatencyLimitMs}ms / ${updated.packetLossLimitPct}% / ${updated.guestDeviceLimitMbps}Mbps`,
        },
    });
    res.json(updated);
});
router.post('/ai-optimize/:siteId', async (req, res) => {
    const siteId = String(req.params.siteId);
    const samples = await prisma_1.prisma.telemetrySample.findMany({
        where: { siteId },
        orderBy: { sampledAt: 'desc' },
        take: 60,
    });
    const avgLatency = samples.length > 0 ? samples.reduce((s, x) => s + x.posLatencyMs, 0) / samples.length : 25;
    const maxLatency = samples.length > 0 ? Math.max(...samples.map((x) => x.posLatencyMs)) : 40;
    const recommendedLimit = maxLatency > 120 ? 65 : 80;
    const recommendedGuestCap = maxLatency > 120 ? 2 : 3;
    const updated = await prisma_1.prisma.site.update({
        where: { id: siteId },
        data: {
            autonomousMode: 'AUTONOMOUS',
            posLatencyLimitMs: recommendedLimit,
            guestDeviceLimitMbps: recommendedGuestCap,
        },
    });
    await prisma_1.prisma.auditLog.create({
        data: {
            actorId: req.user.userId,
            actorEmail: req.user.email,
            siteId,
            action: 'AI_COPILOT_OPTIMIZED',
            details: `AI Copilot analyzed ${samples.length} samples (avg ${avgLatency.toFixed(1)}ms, peak ${maxLatency.toFixed(1)}ms) and set limit=${recommendedLimit}ms, guestCap=${recommendedGuestCap}Mbps`,
        },
    });
    res.json({
        site: updated,
        analysis: {
            samplesAnalyzed: samples.length,
            avgLatencyMs: Number(avgLatency.toFixed(1)),
            peakLatencyMs: Number(maxLatency.toFixed(1)),
            recommendedLimitMs: recommendedLimit,
            recommendedGuestCapMbps: recommendedGuestCap,
        },
    });
});
exports.default = router;
