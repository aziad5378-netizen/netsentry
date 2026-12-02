import { Router, Response } from 'express';
import { z } from 'zod';
import { AgentStatus, IncidentStatus, TriggerType } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { AuthRequest, requireAgentKey } from '../middleware/auth';

const router = Router();
router.use(requireAgentKey);

const telemetrySchema = z.object({
  posLatencyMs: z.number().min(0),
  packetLossPct: z.number().min(0).max(100),
  guestTrafficMbps: z.number().min(0),
  mitigationActive: z.boolean().default(false),
  cpuPct: z.number().min(0).max(100).optional(),
  memPct: z.number().min(0).max(100).optional(),
});

router.post('/telemetry', async (req: AuthRequest, res: Response) => {
  const parsed = telemetrySchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid telemetry payload', details: parsed.error.flatten() });
  }

  const { posLatencyMs, packetLossPct, guestTrafficMbps, mitigationActive, cpuPct, memPct } = parsed.data;
  const agent = req.agent!;

  const [sample] = await Promise.all([
    prisma.telemetrySample.create({
      data: {
        siteId: agent.siteId,
        agentId: agent.id,
        posLatencyMs,
        packetLossPct,
        guestTrafficMbps,
        mitigationActive,
      },
    }),
    prisma.agentNode.update({
      where: { id: agent.id },
      data: {
        status: AgentStatus.ONLINE,
        lastHeartbeatAt: new Date(),
        ...(cpuPct !== undefined ? { cpuPct } : {}),
        ...(memPct !== undefined ? { memPct } : {}),
      },
    }),
  ]);

  res.status(201).json(sample);
});

const agentIncidentSchema = z.object({
  triggerType: z.nativeEnum(TriggerType),
  triggerSummary: z.string().min(3),
  actionSummary: z.string().min(3),
  recoveryDurationSec: z.number().int().min(0).optional(),
  status: z.nativeEnum(IncidentStatus),
  detectAt: z.string().datetime(),
  detectNote: z.string(),
  decideAt: z.string().datetime(),
  decideNote: z.string(),
  actAt: z.string().datetime(),
  actNote: z.string(),
  verifyAt: z.string().datetime().optional(),
  verifyNote: z.string().optional(),
});

router.post('/incidents', async (req: AuthRequest, res: Response) => {
  const parsed = agentIncidentSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid incident payload', details: parsed.error.flatten() });
  }

  const d = parsed.data;
  const agent = req.agent!;

  const incident = await prisma.incident.create({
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

export default router;
