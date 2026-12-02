import { PrismaClient, UserRole, BusinessType, SiteStatus, AutonomousMode, SegmentStatus, AgentStatus, IncidentStatus, TriggerType, LicenseTier, LicenseStatus } from '@prisma/client';
import bcrypt from 'bcryptjs';

const prisma = new PrismaClient();

async function main() {
  console.log('Seeding NetSentry database...');

  // Clean existing data in dependency order
  await prisma.auditLog.deleteMany();
  await prisma.telemetrySample.deleteMany();
  await prisma.incident.deleteMany();
  await prisma.licenseKey.deleteMany();
  await prisma.agentNode.deleteMany();
  await prisma.vlanSegment.deleteMany();
  await prisma.site.deleteMany();
  await prisma.user.deleteMany();
  await prisma.organization.deleteMany();

  const adminHash = await bcrypt.hash('NetSentryAdmin!2026', 10);
  const ownerHash = await bcrypt.hash('CafeDemo!2026', 10);
  const clinicHash = await bcrypt.hash('Clinic!2026', 10);

  // 1. Super Admin
  const superAdmin = await prisma.user.create({
    data: {
      email: 'admin@netsentry.io',
      passwordHash: adminHash,
      name: 'Ziad Ahmed (NetSentry Ops)',
      role: UserRole.SUPER_ADMIN,
    },
  });

  // 2. Organizations
  const cafeOrg = await prisma.organization.create({
    data: {
      name: 'Cafe Demo Group',
      businessType: BusinessType.CAFE,
      contactEmail: 'owner@cafedemo.com',
      contactPhone: '+20 100 555 0101',
      tier: LicenseTier.PRO,
      status: SiteStatus.ACTIVE,
    },
  });

  const clinicOrg = await prisma.organization.create({
    data: {
      name: 'Nile Care Clinic',
      businessType: BusinessType.CLINIC,
      contactEmail: 'director@nileclinic.com',
      contactPhone: '+20 100 555 0202',
      tier: LicenseTier.ENTERPRISE,
      status: SiteStatus.ACTIVE,
    },
  });

  const bistroOrg = await prisma.organization.create({
    data: {
      name: 'Bistro 14',
      businessType: BusinessType.RESTAURANT,
      contactEmail: 'ops@bistro14.com',
      contactPhone: '+20 100 555 0303',
      tier: LicenseTier.STARTER,
      status: SiteStatus.PILOT,
    },
  });

  // 3. Client Users
  const cafeOwner = await prisma.user.create({
    data: {
      email: 'owner@cafedemo.com',
      passwordHash: ownerHash,
      name: 'Adham Aboalmagd',
      role: UserRole.CLIENT_OWNER,
      organizationId: cafeOrg.id,
    },
  });

  await prisma.user.create({
    data: {
      email: 'director@nileclinic.com',
      passwordHash: clinicHash,
      name: 'Dr. Habiba Ahmed',
      role: UserRole.CLIENT_OWNER,
      organizationId: clinicOrg.id,
    },
  });

  // 4. Sites
  const cafeSite = await prisma.site.create({
    data: {
      organizationId: cafeOrg.id,
      name: 'Cafe Demo',
      city: 'Cairo',
      address: '14 Zamalek Corniche, Cairo',
      status: SiteStatus.ACTIVE,
      autonomousMode: AutonomousMode.AUTONOMOUS,
      posLatencyLimitMs: 80,
      packetLossLimitPct: 2.0,
      mustLastSeconds: 10,
      guestDeviceLimitMbps: 3,
      guestPoolCapMbps: 40,
      releaseAfterStableMinutes: 15,
    },
  });

  const clinicSite = await prisma.site.create({
    data: {
      organizationId: clinicOrg.id,
      name: 'Nile Care — Dokki Branch',
      city: 'Giza',
      address: '88 Tahrir St, Dokki, Giza',
      status: SiteStatus.ACTIVE,
      autonomousMode: AutonomousMode.AUTONOMOUS,
      posLatencyLimitMs: 60,
      packetLossLimitPct: 1.5,
      mustLastSeconds: 8,
      guestDeviceLimitMbps: 2,
      guestPoolCapMbps: 30,
      releaseAfterStableMinutes: 15,
    },
  });

  const bistroSite = await prisma.site.create({
    data: {
      organizationId: bistroOrg.id,
      name: 'Bistro 14 — Stanley',
      city: 'Alexandria',
      address: '22 Corniche Rd, Stanley, Alexandria',
      status: SiteStatus.PILOT,
      autonomousMode: AutonomousMode.ALERT_ONLY,
    },
  });

  // 5. VLAN Segments
  const createSegmentsForSite = async (siteId: string, guestStatus: SegmentStatus, guestCount: number) => {
    await prisma.vlanSegment.createMany({
      data: [
        {
          siteId,
          vlanId: 10,
          name: 'POS and kitchen',
          cidr: '10.10.10.0/24',
          deviceCount: 4,
          isProtected: true,
          status: SegmentStatus.HEALTHY,
          currentCapMbps: null,
        },
        {
          siteId,
          vlanId: 20,
          name: 'Staff',
          cidr: '10.10.20.0/24',
          deviceCount: 6,
          isProtected: true,
          status: SegmentStatus.HEALTHY,
          currentCapMbps: null,
        },
        {
          siteId,
          vlanId: 30,
          name: 'Guests',
          cidr: '10.10.30.0/24',
          deviceCount: guestCount,
          isProtected: false,
          status: guestStatus,
          currentCapMbps: guestStatus === SegmentStatus.LIMITED ? 3 : null,
        },
        {
          siteId,
          vlanId: 99,
          name: 'Management',
          cidr: '10.10.99.0/24',
          deviceCount: 4,
          isProtected: true,
          status: SegmentStatus.HEALTHY,
          currentCapMbps: null,
        },
      ],
    });
  };

  await createSegmentsForSite(cafeSite.id, SegmentStatus.LIMITED, 23);
  await createSegmentsForSite(clinicSite.id, SegmentStatus.HEALTHY, 14);
  await createSegmentsForSite(bistroSite.id, SegmentStatus.DEGRADED, 19);

  // 6. Agent Nodes
  const cafeAgent = await prisma.agentNode.create({
    data: {
      siteId: cafeSite.id,
      agentKey: 'ns-agent-cafe-demo-01',
      hostname: 'ns-edge-cafe-01',
      managementIp: '10.10.99.10',
      firmwareVersion: 'v1.4.2',
      cpuPct: 14.2,
      memPct: 36.8,
      status: AgentStatus.ONLINE,
      lastHeartbeatAt: new Date(),
    },
  });

  const clinicAgent = await prisma.agentNode.create({
    data: {
      siteId: clinicSite.id,
      agentKey: 'ns-agent-nile-clinic-01',
      hostname: 'ns-edge-clinic-01',
      managementIp: '10.10.99.10',
      firmwareVersion: 'v1.4.2',
      cpuPct: 11.5,
      memPct: 32.1,
      status: AgentStatus.ONLINE,
      lastHeartbeatAt: new Date(),
    },
  });

  await prisma.agentNode.create({
    data: {
      siteId: bistroSite.id,
      agentKey: 'ns-agent-bistro14-01',
      hostname: 'ns-edge-bistro-01',
      managementIp: '10.10.99.10',
      firmwareVersion: 'v1.3.9',
      cpuPct: 0,
      memPct: 0,
      status: AgentStatus.OFFLINE,
      lastHeartbeatAt: new Date(Date.now() - 1000 * 60 * 42), // 42 mins ago
    },
  });

  // 7. License Keys
  await prisma.licenseKey.createMany({
    data: [
      {
        key: 'NS-CAFE-2026-8841',
        siteId: cafeSite.id,
        tier: LicenseTier.PRO,
        maxDevices: 50,
        status: LicenseStatus.ACTIVE,
        activatedAt: new Date(Date.now() - 1000 * 60 * 60 * 24 * 30),
        expiresAt: new Date(Date.now() + 1000 * 60 * 60 * 24 * 335),
        deliveryChannel: 'WhatsApp',
        lastDeliveredAt: new Date(Date.now() - 1000 * 60 * 60 * 24 * 30),
      },
      {
        key: 'NS-NILE-2026-9920',
        siteId: clinicSite.id,
        tier: LicenseTier.ENTERPRISE,
        maxDevices: 150,
        status: LicenseStatus.ACTIVE,
        activatedAt: new Date(Date.now() - 1000 * 60 * 60 * 24 * 15),
        expiresAt: new Date(Date.now() + 1000 * 60 * 60 * 24 * 350),
        deliveryChannel: 'Email',
        lastDeliveredAt: new Date(Date.now() - 1000 * 60 * 60 * 24 * 15),
      },
      {
        key: 'NS-BIST-2026-1044',
        siteId: bistroSite.id,
        tier: LicenseTier.STARTER,
        maxDevices: 25,
        status: LicenseStatus.ACTIVE,
        activatedAt: new Date(Date.now() - 1000 * 60 * 60 * 24 * 5),
        expiresAt: new Date(Date.now() + 1000 * 60 * 60 * 24 * 25),
        deliveryChannel: 'WhatsApp',
        lastDeliveredAt: new Date(Date.now() - 1000 * 60 * 60 * 24 * 5),
      },
    ],
  });

  // 8. Incidents for Cafe Demo (exact 5 records from spec)
  const now = new Date();
  const todayAt = (h: number, m: number, s = 0) => {
    const d = new Date(now);
    d.setHours(h, m, s, 0);
    return d;
  };
  const yesterdayAt = (h: number, m: number, s = 0) => {
    const d = new Date(now);
    d.setDate(d.getDate() - 1);
    d.setHours(h, m, s, 0);
    return d;
  };

  await prisma.incident.createMany({
    data: [
      {
        siteId: cafeSite.id,
        agentId: cafeAgent.id,
        triggerType: TriggerType.LATENCY_SPIKE,
        triggerSummary: 'Guest VLAN saturated, POS latency 205 ms',
        actionSummary: '3 Mbps limit on 9 guest devices',
        recoveryDurationSec: 32,
        status: IncidentStatus.RECOVERED,
        detectAt: todayAt(20, 58, 4),
        detectNote: 'POS latency passes 80 ms and keeps climbing.',
        decideAt: todayAt(20, 58, 14),
        decideNote: 'Limit above 80 ms for 10 seconds. Guest VLAN is the source.',
        actAt: todayAt(20, 58, 14),
        actNote: 'Rate limit of 3 Mbps applied to each guest device.',
        verifyAt: todayAt(20, 58, 46),
        verifyNote: 'POS latency is 34 ms. Network stable.',
        createdAt: todayAt(20, 58, 14),
      },
      {
        siteId: cafeSite.id,
        agentId: cafeAgent.id,
        triggerType: TriggerType.LATENCY_SPIKE,
        triggerSummary: 'POS latency 118 ms for 12 seconds',
        actionSummary: '3 Mbps limit on 7 guest devices',
        recoveryDurationSec: 28,
        status: IncidentStatus.RECOVERED,
        detectAt: todayAt(13, 5, 0),
        detectNote: 'POS latency crossed 80 ms during lunch rush.',
        decideAt: todayAt(13, 5, 12),
        decideNote: 'Sustained > 80 ms for 12 seconds. VLAN 30 saturated.',
        actAt: todayAt(13, 5, 12),
        actNote: 'Applied 3 Mbps per-device cap on 7 active guest devices.',
        verifyAt: todayAt(13, 5, 40),
        verifyNote: 'POS latency recovered to 29 ms.',
        createdAt: todayAt(13, 5, 12),
      },
      {
        siteId: cafeSite.id,
        agentId: cafeAgent.id,
        triggerType: TriggerType.PACKET_LOSS,
        triggerSummary: 'Packet loss 4.1% on the kitchen screens',
        actionSummary: '2 Mbps limit on 11 guest devices',
        recoveryDurationSec: 41,
        status: IncidentStatus.RECOVERED,
        detectAt: todayAt(9, 41, 0),
        detectNote: 'Kitchen display packet loss reached 4.1% (limit 2%).',
        decideAt: todayAt(9, 41, 10),
        decideNote: 'Packet loss > 2% for 10 seconds. Guest VLAN upload burst.',
        actAt: todayAt(9, 41, 10),
        actNote: 'Applied 2 Mbps cap on 11 guest devices.',
        verifyAt: todayAt(9, 41, 51),
        verifyNote: 'Packet loss dropped to 0.2%. Kitchen screens responsive.',
        createdAt: todayAt(9, 41, 10),
      },
      {
        siteId: cafeSite.id,
        agentId: cafeAgent.id,
        triggerType: TriggerType.UPSTREAM_JITTER,
        triggerSummary: 'Upstream jitter, guest traffic normal',
        actionSummary: 'Alert only, no limit needed',
        recoveryDurationSec: 240,
        status: IncidentStatus.ALERTED,
        detectAt: yesterdayAt(19, 22, 0),
        detectNote: 'ISP uplink jitter detected (94 ms), VLAN 30 traffic at 8 Mbps.',
        decideAt: yesterdayAt(19, 22, 10),
        decideNote: 'Guest VLAN is not the source. Throttling would not help.',
        actAt: yesterdayAt(19, 22, 10),
        actNote: 'Logged upstream ISP event and alerted owner without limiting guests.',
        verifyAt: yesterdayAt(19, 26, 10),
        verifyNote: 'ISP uplink stabilized at 24 ms.',
        createdAt: yesterdayAt(19, 22, 10),
      },
      {
        siteId: cafeSite.id,
        agentId: cafeAgent.id,
        triggerType: TriggerType.FAULT_INJECTION,
        triggerSummary: 'Fault injection test with iperf3',
        actionSummary: '3 Mbps limit on 3 test devices',
        recoveryDurationSec: 30,
        status: IncidentStatus.RECOVERED,
        detectAt: yesterdayAt(12, 10, 0),
        detectNote: 'Synthetic iperf3 flood on VLAN 30 pushed POS latency to 165 ms.',
        decideAt: yesterdayAt(12, 10, 10),
        decideNote: 'Threshold > 80 ms for 10 seconds met.',
        actAt: yesterdayAt(12, 10, 10),
        actNote: 'Applied 3 Mbps cap on 3 test devices.',
        verifyAt: yesterdayAt(12, 10, 40),
        verifyNote: 'POS latency returned to 22 ms. Fault injection test passed.',
        createdAt: yesterdayAt(12, 10, 10),
      },
    ],
  });

  // 9. Telemetry Samples (last 10 minutes at 2s intervals = 300 samples for Cafe Demo)
  const samples = [];
  const totalSamples = 120; // 120 * 5s = 10 mins (clean & fast)
  for (let i = totalSamples - 1; i >= 0; i--) {
    const t = new Date(now.getTime() - i * 5000);
    // Create a realistic spike around 40% through the window
    let latency = 19 + Math.sin(i * 0.2) * 3 + Math.random() * 4;
    let loss = 0.2 + Math.random() * 0.2;
    let guestTraffic = 28 + Math.random() * 6;
    let mitigation = false;

    if (i >= 65 && i <= 75) {
      // Climbing to 205 ms
      const progress = (75 - i) / 10;
      latency = 45 + progress * 160;
      loss = 0.8 + progress * 2.4;
      guestTraffic = 39 + progress * 12;
      mitigation = i <= 68;
    } else if (i >= 55 && i < 65) {
      // Recovering to 34 ms -> 21 ms
      const progress = (65 - i) / 10;
      latency = 205 - progress * 171;
      loss = 1.2 - progress * 0.9;
      guestTraffic = 31;
      mitigation = true;
    }

    samples.push({
      siteId: cafeSite.id,
      agentId: cafeAgent.id,
      posLatencyMs: Number(latency.toFixed(1)),
      packetLossPct: Number(loss.toFixed(2)),
      guestTrafficMbps: Number(guestTraffic.toFixed(1)),
      mitigationActive: mitigation,
      sampledAt: t,
    });
  }
  await prisma.telemetrySample.createMany({ data: samples });

  // Clinic baseline telemetry
  await prisma.telemetrySample.create({
    data: {
      siteId: clinicSite.id,
      agentId: clinicAgent.id,
      posLatencyMs: 18.4,
      packetLossPct: 0.1,
      guestTrafficMbps: 14.2,
      mitigationActive: false,
      sampledAt: now,
    },
  });

  // 10. Audit Logs
  await prisma.auditLog.createMany({
    data: [
      {
        actorId: superAdmin.id,
        actorEmail: superAdmin.email,
        siteId: cafeSite.id,
        action: 'LICENSE_PROVISIONED',
        details: 'Issued PRO license NS-CAFE-2026-8841 (50 devices) via WhatsApp',
      },
      {
        actorId: cafeOwner.id,
        actorEmail: cafeOwner.email,
        siteId: cafeSite.id,
        action: 'POLICY_UPDATED',
        details: 'Set Autonomous Mode: 80 ms / 2% for 10s -> 3 Mbps guest cap',
      },
    ],
  });

  console.log('Seed completed successfully.');
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
