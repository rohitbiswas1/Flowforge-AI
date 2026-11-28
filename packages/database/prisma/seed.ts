import { PrismaClient, WorkflowStatus, WorkspaceRole } from '@prisma/client';
import bcrypt from 'bcryptjs';

const prisma = new PrismaClient();

const OFFICIAL_TEMPLATES = [
  {
    slug: 'daily-internship-finder',
    title: 'Daily Internship Finder',
    description:
      'Every morning, fetch internship listings from an authorized API, filter for paid opportunities, and store matching results.',
    category: 'Education',
    requiredIntegrations: ['http_api'],
    unimplementedNodes: ['schedule_trigger', 'http_request', 'filter', 'save_result'],
    graphJson: {
      name: 'Daily Internship Finder',
      description: 'Retrieve and filter paid internship listings daily.',
      privacyMode: false,
      nodes: [
        {
          id: 't1',
          type: 'schedule_trigger',
          category: 'trigger',
          label: 'Daily 08:00 Trigger',
          position: { x: 80, y: 120 },
          config: { cron: '0 8 * * *', timezone: 'UTC' },
        },
        {
          id: 'a1',
          type: 'http_request',
          category: 'action',
          label: 'Fetch Listings API',
          position: { x: 360, y: 120 },
          config: { method: 'GET', url: 'https://api.example.com/internships', timeoutMs: 10000, retries: 2 },
        },
        {
          id: 'l1',
          type: 'filter',
          category: 'logic',
          label: 'Filter Paid Only',
          position: { x: 640, y: 120 },
          config: { field: 'compensation', operator: 'equals', value: 'paid', combinator: 'AND' },
        },
        {
          id: 'o1',
          type: 'save_result',
          category: 'output',
          label: 'Save Matching Listings',
          position: { x: 920, y: 120 },
          config: { resultName: 'paid_internships', selectedFields: '*', format: 'json' },
        },
      ],
      edges: [
        { id: 'e1', source: 't1', target: 'a1', sourceHandle: 'out', targetHandle: 'in' },
        { id: 'e2', source: 'a1', target: 'l1', sourceHandle: 'out', targetHandle: 'in' },
        { id: 'e3', source: 'l1', target: 'o1', sourceHandle: 'out', targetHandle: 'in' },
      ],
    },
  },
  {
    slug: 'website-availability-monitor',
    title: 'Website Availability Monitor',
    description:
      'Periodically ping target HTTP endpoints, branch on non-2xx responses, and alert your team.',
    category: 'Developer tools',
    requiredIntegrations: ['http_api', 'telegram'],
    unimplementedNodes: ['schedule_trigger', 'http_request', 'if_else', 'console_output'],
    graphJson: {
      name: 'Website Availability Monitor',
      description: 'Check uptime and notify on failures.',
      privacyMode: true,
      nodes: [
        {
          id: 't1',
          type: 'schedule_trigger',
          category: 'trigger',
          label: 'Every 5 Minutes',
          position: { x: 80, y: 120 },
          config: { cron: '*/5 * * * *', timezone: 'UTC' },
        },
        {
          id: 'a1',
          type: 'http_request',
          category: 'action',
          label: 'Check Endpoint Health',
          position: { x: 360, y: 120 },
          config: { method: 'GET', url: 'https://status.example.com/health', timeoutMs: 10000, retries: 2 },
        },
        {
          id: 'l1',
          type: 'if_else',
          category: 'logic',
          label: 'Status != 200?',
          position: { x: 640, y: 120 },
          config: { leftOperand: '{{input.statusCode}}', operator: 'not_equals', rightOperand: '200' },
        },
        {
          id: 'o1',
          type: 'console_output',
          category: 'output',
          label: 'Log Alert',
          position: { x: 920, y: 120 },
          config: { messageTemplate: 'Endpoint returned {{input.statusCode}}', level: 'warn' },
        },
      ],
      edges: [
        { id: 'e1', source: 't1', target: 'a1', sourceHandle: 'out', targetHandle: 'in' },
        { id: 'e2', source: 'a1', target: 'l1', sourceHandle: 'out', targetHandle: 'in' },
        { id: 'e3', source: 'l1', target: 'o1', sourceHandle: 'true', targetHandle: 'in' },
      ],
    },
  },
  {
    slug: 'email-classification',
    title: 'Email Classification',
    description:
      'Classify incoming emails into Support, Billing, or Sales categories using AI text processing and route them accordingly.',
    category: 'Email',
    requiredIntegrations: ['gmail', 'gemini'],
    unimplementedNodes: ['webhook_trigger', 'ai_text_processor', 'if_else', 'save_result'],
    graphJson: {
      name: 'Email Classification',
      description: 'Categorize inbound emails with Gemini.',
      privacyMode: false,
      nodes: [
        {
          id: 't1',
          type: 'webhook_trigger',
          category: 'trigger',
          label: 'Inbound Email Webhook',
          position: { x: 80, y: 120 },
          config: {},
        },
        {
          id: 'a1',
          type: 'ai_text_processor',
          category: 'action',
          label: 'Classify Intent',
          position: { x: 340, y: 120 },
          config: { prompt: 'Classify into Support, Billing, or Sales.' },
        },
        {
          id: 'o1',
          type: 'save_result',
          category: 'output',
          label: 'Store Classification',
          position: { x: 600, y: 120 },
          config: {},
        },
      ],
      edges: [
        { id: 'e1', source: 't1', target: 'a1' },
        { id: 'e2', source: 'a1', target: 'o1' },
      ],
    },
  },
  {
    slug: 'github-issue-notification',
    title: 'GitHub Issue Notification',
    description:
      'Listen for new GitHub issues via webhook, extract priority labels, and format a clean notification payload.',
    category: 'Developer tools',
    requiredIntegrations: ['github', 'slack'],
    unimplementedNodes: ['webhook_trigger', 'json_parser', 'filter', 'console_output'],
    graphJson: {
      name: 'GitHub Issue Notification',
      description: 'Route labeled GitHub issues to notifications.',
      privacyMode: true,
      nodes: [
        {
          id: 't1',
          type: 'webhook_trigger',
          category: 'trigger',
          label: 'GitHub Webhook',
          position: { x: 80, y: 120 },
          config: { event: 'issues.opened' },
        },
        {
          id: 'a1',
          type: 'json_parser',
          category: 'action',
          label: 'Extract Issue Fields',
          position: { x: 340, y: 120 },
          config: {},
        },
        {
          id: 'o1',
          type: 'console_output',
          category: 'output',
          label: 'Emit Notification',
          position: { x: 600, y: 120 },
          config: {},
        },
      ],
      edges: [
        { id: 'e1', source: 't1', target: 'a1' },
        { id: 'e2', source: 'a1', target: 'o1' },
      ],
    },
  },
  {
    slug: 'ai-document-summarizer',
    title: 'AI Document Summarizer',
    description:
      'Accept document text manually or via API, generate structured key takeaways with Gemini, and save the summary.',
    category: 'AI automation',
    requiredIntegrations: ['gemini'],
    unimplementedNodes: ['manual_trigger', 'ai_text_processor', 'save_result'],
    graphJson: {
      name: 'AI Document Summarizer',
      description: 'Summarize long text into structured bullet points.',
      privacyMode: false,
      nodes: [
        {
          id: 't1',
          type: 'manual_trigger',
          category: 'trigger',
          label: 'Manual Input',
          position: { x: 80, y: 120 },
          config: {},
        },
        {
          id: 'a1',
          type: 'ai_text_processor',
          category: 'action',
          label: 'Summarize Document',
          position: { x: 340, y: 120 },
          config: { prompt: 'Summarize key points and action items.' },
        },
        {
          id: 'o1',
          type: 'save_result',
          category: 'output',
          label: 'Save Summary',
          position: { x: 600, y: 120 },
          config: {},
        },
      ],
      edges: [
        { id: 'e1', source: 't1', target: 'a1' },
        { id: 'e2', source: 'a1', target: 'o1' },
      ],
    },
  },
  {
    slug: 'scheduled-report-generator',
    title: 'Scheduled Report Generator',
    description:
      'Pull weekly metrics from a REST API, transform records into a clean summary table, and store the report.',
    category: 'Business',
    requiredIntegrations: ['http_api', 'google_sheets'],
    unimplementedNodes: ['schedule_trigger', 'http_request', 'data_transform', 'save_result'],
    graphJson: {
      name: 'Scheduled Report Generator',
      description: 'Compile weekly operational metrics automatically.',
      privacyMode: true,
      nodes: [
        {
          id: 't1',
          type: 'schedule_trigger',
          category: 'trigger',
          label: 'Weekly Monday 09:00',
          position: { x: 80, y: 120 },
          config: { cron: '0 9 * * 1' },
        },
        {
          id: 'a1',
          type: 'http_request',
          category: 'action',
          label: 'Fetch Metrics',
          position: { x: 340, y: 120 },
          config: { method: 'GET', url: 'https://api.example.com/metrics' },
        },
        {
          id: 'a2',
          type: 'data_transform',
          category: 'action',
          label: 'Format Report Rows',
          position: { x: 600, y: 120 },
          config: {},
        },
        {
          id: 'o1',
          type: 'save_result',
          category: 'output',
          label: 'Archive Report',
          position: { x: 860, y: 120 },
          config: {},
        },
      ],
      edges: [
        { id: 'e1', source: 't1', target: 'a1' },
        { id: 'e2', source: 'a1', target: 'a2' },
        { id: 'e3', source: 'a2', target: 'o1' },
      ],
    },
  },
];

async function main() {
  console.log('Seeding FlowForge AI database...');

  for (const tpl of OFFICIAL_TEMPLATES) {
    await prisma.template.upsert({
      where: { slug: tpl.slug },
      update: {
        title: tpl.title,
        description: tpl.description,
        category: tpl.category,
        graphJson: tpl.graphJson,
        requiredIntegrations: tpl.requiredIntegrations,
        unimplementedNodes: tpl.unimplementedNodes,
      },
      create: {
        slug: tpl.slug,
        title: tpl.title,
        description: tpl.description,
        category: tpl.category,
        graphJson: tpl.graphJson,
        requiredIntegrations: tpl.requiredIntegrations,
        unimplementedNodes: tpl.unimplementedNodes,
        isOfficial: true,
      },
    });
  }

  const demoEmail = 'demo@flowforge.local';
  const existingUser = await prisma.user.findUnique({ where: { email: demoEmail } });

  if (!existingUser) {
    const passwordHash = await bcrypt.hash('FlowForgeDemo123!', 12);
    const user = await prisma.user.create({
      data: {
        email: demoEmail,
        name: 'Demo Engineer',
        passwordHash,
        timezone: 'UTC',
        uiPreferences: { theme: 'dark', sidebarCollapsed: false },
      },
    });

    const workspace = await prisma.workspace.create({
      data: {
        name: "Demo Engineer's Workspace",
        slug: `personal-${user.id.slice(0, 8)}`,
        isPersonal: true,
        members: {
          create: {
            userId: user.id,
            role: WorkspaceRole.OWNER,
          },
        },
      },
    });

    const workflow = await prisma.workflow.create({
      data: {
        workspaceId: workspace.id,
        createdById: user.id,
        name: 'Sample Health Check Draft',
        description: 'A starter draft workflow created during database seeding.',
        status: WorkflowStatus.DRAFT,
        privacyMode: true,
      },
    });

    const version = await prisma.workflowVersion.create({
      data: {
        workflowId: workflow.id,
        version: 1,
        changelog: 'Initial seeded draft',
        createdById: user.id,
        graphJson: OFFICIAL_TEMPLATES[1]!.graphJson,
      },
    });

    await prisma.workflow.update({
      where: { id: workflow.id },
      data: { currentVersionId: version.id },
    });
  }

  console.log('Seed completed successfully.');
}

main()
  .catch((err) => {
    console.error('Seed failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
