import { Router, Response } from 'express';
import { z } from 'zod';
import { AutonomousMode, IncidentStatus, SegmentStatus, TriggerType, UserRole } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { AuthRequest, requireAuth } from '../middleware/auth';

const router = Router();
router.use(requireAuth);

async function assertSiteAccess(req: AuthRequest, siteId: string) {
  const site = await prisma.site.findUnique({
    where: { id: siteId },
    include: { organization: true },
  });
  if (!site) return null;
  if (req.user!.role === UserRole.SUPER_ADMIN) return site;
  if (site.organizationId !== req.user!.organizationId) return 'FORBIDDEN';
  return site;
}

router.get('/sites', async (req: AuthRequest, res: Response) => {
  const where =
    req.user!.role === UserRole.SUPER_ADMIN
      ? {}
      : { organizationId: req.user!.organizationId ?? '__none__' };

  const sites = await prisma.site.findMany({
    where,
    include: {
      organization: { select: { name: true, businessType: true, tier: true } },
      agents: { select: { id: true, status: true, lastHeartbeatAt: true, hostname: true } },
    },
    orderBy: { createdAt: 'asc' },
  });

  res.json(sites);
});

router.get('/sites/:siteId/monitor', async (req: AuthRequest, res: Response) => {
  const site = await assertSiteAccess(req, String(req.params.siteId));
  if (!site) return res.status(404).json({ error: 'Site not found' });
  if (site === 'FORBIDDEN') return res.status(403).json({ error: 'Access denied' });

  const [segments, agents, telemetry, recentIncidents, todayActionsCount] = await Promise.all([
    prisma.vlanSegment.findMany({ where: { siteId: site.id }, orderBy: { vlanId: 'asc' } }),
    prisma.agentNode.findMany({ where: { siteId: site.id } }),
    prisma.telemetrySample.findMany({
      where: { siteId: site.id },
      orderBy: { sampledAt: 'desc' },
      take: 120,
    }),
    prisma.incident.findMany({
      where: { siteId: site.id },
      orderBy: { createdAt: 'desc' },
      take: 5,
    }),
    prisma.incident.count({
      where: {
        siteId: site.id,
        createdAt: { gte: new Date(new Date().setHours(0, 0, 0, 0)) },
        status: { in: [IncidentStatus.RECOVERED, IncidentStatus.ACTIVE] },
      },
    }),
  ]);

  const orderedTelemetry = telemetry.reverse();
  const latest = orderedTelemetry[orderedTelemetry.length - 1] ?? {
    posLatencyMs: 21,
    packetLossPct: 0.3,
    guestTrafficMbps: 31,
    mitigationActive: false,
    sampledAt: new Date(),
  };

  res.json({
    site,
    agent: agents[0] ?? null,
    kpis: {
      posLatencyMs: latest.posLatencyMs,
      packetLossPct: latest.packetLossPct,
      guestTrafficMbps: latest.guestTrafficMbps,
      automaticActionsToday: todayActionsCount,
      lastActionAt: recentIncidents[0]?.actAt ?? null,
    },
    telemetry: orderedTelemetry,
    segments,
    recentIncidents,
  });
});

router.post('/sites/:siteId/simulate', async (req: AuthRequest, res: Response) => {
  const site = await assertSiteAccess(req, String(req.params.siteId));
  if (!site) return res.status(404).json({ error: 'Site not found' });
  if (site === 'FORBIDDEN') return res.status(403).json({ error: 'Access denied' });

  const agent = await prisma.agentNode.findFirst({ where: { siteId: site.id } });
  const now = new Date();

  if (agent) {
    // Push 6 samples: spike -> mitigation -> recovery
    const spikeSamples = [
      { posLatencyMs: 92, packetLossPct: 1.4, guestTrafficMbps: 44, mitigationActive: false, sampledAt: new Date(now.getTime() - 10000) },
      { posLatencyMs: 168, packetLossPct: 2.9, guestTrafficMbps: 49, mitigationActive: false, sampledAt: new Date(now.getTime() - 8000) },
      { posLatencyMs: 205, packetLossPct: 3.4, guestTrafficMbps: 52, mitigationActive: true, sampledAt: new Date(now.getTime() - 6000) },
      { posLatencyMs: 112, packetLossPct: 1.8, guestTrafficMbps: 34, mitigationActive: true, sampledAt: new Date(now.getTime() - 4000) },
      { posLatencyMs: 34, packetLossPct: 0.4, guestTrafficMbps: 31, mitigationActive: true, sampledAt: new Date(now.getTime() - 2000) },
      { posLatencyMs: 21, packetLossPct: 0.3, guestTrafficMbps: 29, mitigationActive: true, sampledAt: now },
    ];
    await prisma.telemetrySample.createMany({
      data: spikeSamples.map((s) => ({ ...s, siteId: site.id, agentId: agent.id })),
    });
  }

  await prisma.vlanSegment.updateMany({
    where: { siteId: site.id, vlanId: 30 },
    data: { status: SegmentStatus.LIMITED, currentCapMbps: site.guestDeviceLimitMbps },
  });

  const incident = await prisma.incident.create({
    data: {
      siteId: site.id,
      agentId: agent?.id ?? null,
      triggerType: TriggerType.FAULT_INJECTION,
      triggerSummary: `iperf3 guest flood test, POS latency 205 ms`,
      actionSummary:
        site.autonomousMode === AutonomousMode.AUTONOMOUS
          ? `${site.guestDeviceLimitMbps} Mbps limit on 9 guest devices`
          : 'Alert only, no limit applied',
      recoveryDurationSec: 32,
      status: site.autonomousMode === AutonomousMode.AUTONOMOUS ? IncidentStatus.RECOVERED : IncidentStatus.ALERTED,
      detectAt: new Date(now.getTime() - 32000),
      detectNote: `POS latency passes ${site.posLatencyLimitMs} ms and keeps climbing.`,
      decideAt: new Date(now.getTime() - 22000),
      decideNote: `Limit above ${site.posLatencyLimitMs} ms for ${site.mustLastSeconds} seconds. Guest VLAN is the source.`,
      actAt: new Date(now.getTime() - 22000),
      actNote:
        site.autonomousMode === AutonomousMode.AUTONOMOUS
          ? `Rate limit of ${site.guestDeviceLimitMbps} Mbps applied to each guest device.`
          : 'Alert-only mode active; owner notified.',
      verifyAt: now,
      verifyNote: 'POS latency is 34 ms. Network stable.',
    },
  });

  res.status(201).json({ incident });
});

router.get('/sites/:siteId/incidents', async (req: AuthRequest, res: Response) => {
  const site = await assertSiteAccess(req, String(req.params.siteId));
  if (!site) return res.status(404).json({ error: 'Site not found' });
  if (site === 'FORBIDDEN') return res.status(403).json({ error: 'Access denied' });

  const { status, triggerType, search } = req.query;
  const where: any = { siteId: site.id };
  if (status && status !== 'ALL') where.status = status;
  if (triggerType && triggerType !== 'ALL') where.triggerType = triggerType;
  if (search && typeof search === 'string' && search.trim()) {
    where.OR = [
      { triggerSummary: { contains: search.trim(), mode: 'insensitive' } },
      { actionSummary: { contains: search.trim(), mode: 'insensitive' } },
    ];
  }

  const incidents = await prisma.incident.findMany({
    where,
    orderBy: { createdAt: 'desc' },
  });

  res.json(incidents);
});

router.get('/sites/:siteId/incidents/export', async (req: AuthRequest, res: Response) => {
  const site = await assertSiteAccess(req, String(req.params.siteId));
  if (!site) return res.status(404).json({ error: 'Site not found' });
  if (site === 'FORBIDDEN') return res.status(403).json({ error: 'Access denied' });

  const incidents = await prisma.incident.findMany({
    where: { siteId: site.id },
    orderBy: { createdAt: 'desc' },
  });

  const header = 'Time,Trigger,Action,Recovery (s),Status\n';
  const rows = incidents
    .map(
      (i) =>
        `"${i.createdAt.toISOString()}","${i.triggerSummary.replace(/"/g, '""')}","${i.actionSummary.replace(/"/g, '""')}",${i.recoveryDurationSec ?? ''},${i.status}`
    )
    .join('\n');

  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', `attachment; filename="netsentry-incidents-${site.name.toLowerCase().replace(/\s+/g, '-')}.csv"`);
  res.send(header + rows);
});

const policySchema = z.object({
  autonomousMode: z.nativeEnum(AutonomousMode),
  posLatencyLimitMs: z.number().int().min(20).max(500),
  packetLossLimitPct: z.number().min(0.1).max(20),
  mustLastSeconds: z.number().int().min(2).max(120),
  guestDeviceLimitMbps: z.number().int().min(1).max(100),
  guestPoolCapMbps: z.number().int().min(5).max(1000),
  releaseAfterStableMinutes: z.number().int().min(1).max(120),
});

router.put('/sites/:siteId/policies', async (req: AuthRequest, res: Response) => {
  const site = await assertSiteAccess(req, String(req.params.siteId));
  if (!site) return res.status(404).json({ error: 'Site not found' });
  if (site === 'FORBIDDEN') return res.status(403).json({ error: 'Access denied' });

  const parsed = policySchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid policy values', details: parsed.error.flatten() });
  }

  const updated = await prisma.site.update({
    where: { id: site.id },
    data: parsed.data,
  });

  await prisma.auditLog.create({
    data: {
      actorId: req.user!.userId,
      actorEmail: req.user!.email,
      siteId: site.id,
      action: 'POLICY_UPDATED',
      details: `Mode=${updated.autonomousMode}, Latency=${updated.posLatencyLimitMs}ms, Loss=${updated.packetLossLimitPct}%, Cap=${updated.guestDeviceLimitMbps}Mbps`,
    },
  });

  res.json(updated);
});

router.post('/sites/:siteId/policies/reset', async (req: AuthRequest, res: Response) => {
  const site = await assertSiteAccess(req, String(req.params.siteId));
  if (!site) return res.status(404).json({ error: 'Site not found' });
  if (site === 'FORBIDDEN') return res.status(403).json({ error: 'Access denied' });

  const updated = await prisma.site.update({
    where: { id: site.id },
    data: {
      autonomousMode: AutonomousMode.AUTONOMOUS,
      posLatencyLimitMs: 80,
      packetLossLimitPct: 2.0,
      mustLastSeconds: 10,
      guestDeviceLimitMbps: 3,
      guestPoolCapMbps: 40,
      releaseAfterStableMinutes: 15,
    },
  });

  res.json(updated);
});

router.get('/sites/:siteId/topology', async (req: AuthRequest, res: Response) => {
  const site = await assertSiteAccess(req, String(req.params.siteId));
  if (!site) return res.status(404).json({ error: 'Site not found' });
  if (site === 'FORBIDDEN') return res.status(403).json({ error: 'Access denied' });

  const [segments, agent] = await Promise.all([
    prisma.vlanSegment.findMany({ where: { siteId: site.id }, orderBy: { vlanId: 'asc' } }),
    prisma.agentNode.findFirst({ where: { siteId: site.id } }),
  ]);

  res.json({ site, segments, agent });
});

router.get('/sites/:siteId/license', async (req: AuthRequest, res: Response) => {
  const site = await assertSiteAccess(req, String(req.params.siteId));
  if (!site) return res.status(404).json({ error: 'Site not found' });
  if (site === 'FORBIDDEN') return res.status(403).json({ error: 'Access denied' });

  const [license, agent, segments] = await Promise.all([
    prisma.licenseKey.findFirst({ where: { siteId: site.id }, orderBy: { createdAt: 'desc' } }),
    prisma.agentNode.findFirst({ where: { siteId: site.id } }),
    prisma.vlanSegment.findMany({ where: { siteId: site.id } }),
  ]);

  const connectedDevices = segments.reduce((sum, s) => sum + s.deviceCount, 0);

  res.json({
    site,
    license,
    agent,
    connectedDevices,
  });
});

router.post('/activate-license', async (req: AuthRequest, res: Response) => {
  const key = String(req.body?.key || '').trim().toUpperCase();
  if (!key) return res.status(400).json({ error: 'License key is required' });

  const license = await prisma.licenseKey.findUnique({
    where: { key },
    include: { site: true },
  });

  if (!license || license.status !== 'ACTIVE') {
    return res.status(404).json({ error: 'Invalid or revoked license key' });
  }

  if (req.user!.role !== UserRole.SUPER_ADMIN && license.site.organizationId !== req.user!.organizationId) {
    return res.status(403).json({ error: 'This license key belongs to another organization' });
  }

  await prisma.licenseKey.update({
    where: { id: license.id },
    data: { activatedAt: new Date() },
  });

  res.json({ ok: true, siteId: license.siteId, tier: license.tier, key: license.key });
});

export default router;
