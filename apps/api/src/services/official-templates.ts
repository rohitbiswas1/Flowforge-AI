import { prisma } from '@flowforge/database';

export interface OfficialTemplateSpec {
  slug: string;
  title: string;
  description: string;
  category: string;
  requiredIntegrations: string[];
  unimplementedNodes: string[];
  graphJson: {
    name: string;
    description: string;
    privacyMode: boolean;
    nodes: Array<{
      id: string;
      type: string;
      category: string;
      label: string;
      position: { x: number; y: number };
      config: Record<string, unknown>;
    }>;
    edges: Array<{
      id: string;
      source: string;
      target: string;
      sourceHandle?: string;
      targetHandle?: string;
    }>;
  };
}

export const OFFICIAL_TEMPLATES: OfficialTemplateSpec[] = [
  {
    slug: 'ai-email-summarizer',
    title: 'Daily Email Summary',
    description:
      'Search unread Gmail messages each morning, summarize action items with Gemini AI, and save the digest.',
    category: 'Email',
    requiredIntegrations: ['gmail', 'gemini'],
    unimplementedNodes: [],
    graphJson: {
      name: 'Daily Email Summary',
      description: 'Schedule Trigger -> Search Unread Gmail -> AI Summary -> Save Result',
      privacyMode: true,
      nodes: [
        {
          id: 't1',
          type: 'schedule_trigger',
          category: 'trigger',
          label: 'Every Morning 08:00',
          position: { x: 80, y: 120 },
          config: { cron: '0 8 * * *', timezone: 'UTC' },
        },
        {
          id: 'a1',
          type: 'gmail_search_messages',
          category: 'action',
          label: 'Search Unread Emails',
          position: { x: 340, y: 120 },
          config: { query: 'is:unread', maxResults: 10, pageToken: '' },
        },
        {
          id: 'a2',
          type: 'ai_text_processor',
          category: 'action',
          label: 'Summarize Emails',
          position: { x: 600, y: 120 },
          config: {
            provider: 'gemini',
            model: 'gemini-3.5-flash-lite',
            prompt: 'Summarize key action items from these emails concisely: {{input.messages}}',
            temperature: 0.3,
            maxOutputTokens: 1024,
          },
        },
        {
          id: 'o1',
          type: 'save_result',
          category: 'output',
          label: 'Save Email Digest',
          position: { x: 860, y: 120 },
          config: { resultName: 'daily_email_summary', selectedFields: '*', format: 'json' },
        },
      ],
      edges: [
        { id: 'e1', source: 't1', target: 'a1', sourceHandle: 'out', targetHandle: 'in' },
        { id: 'e2', source: 'a1', target: 'a2', sourceHandle: 'out', targetHandle: 'in' },
        { id: 'e3', source: 'a2', target: 'o1', sourceHandle: 'out', targetHandle: 'in' },
      ],
    },
  },
  {
    slug: 'github-issue-tracker',
    title: 'GitHub Issue Tracker',
    description:
      'Fetch open issues from a GitHub repository, keep matching items, and save a structured report.',
    category: 'Developer tools',
    requiredIntegrations: ['github'],
    unimplementedNodes: [],
    graphJson: {
      name: 'GitHub Issue Tracker',
      description: 'Manual Trigger -> GitHub List Issues -> Filter Open Issues -> Save Result',
      privacyMode: false,
      nodes: [
        {
          id: 't1',
          type: 'manual_trigger',
          category: 'trigger',
          label: 'Manual Trigger',
          position: { x: 80, y: 120 },
          config: { sampleInputJson: '{}' },
        },
        {
          id: 'a1',
          type: 'github_list_issues',
          category: 'action',
          label: 'GitHub List Issues',
          position: { x: 340, y: 120 },
          config: { owner: 'rohitbiswas1', repo: 'Flowforge-AI', state: 'open', labels: '', perPage: 30, page: 1 },
        },
        {
          id: 'l1',
          type: 'filter',
          category: 'logic',
          label: 'Filter Open Issues',
          position: { x: 600, y: 120 },
          config: { field: 'state', operator: 'equals', value: 'open', combinator: 'AND' },
        },
        {
          id: 'o1',
          type: 'save_result',
          category: 'output',
          label: 'Save Open Issues',
          position: { x: 860, y: 120 },
          config: { resultName: 'github_open_issues', selectedFields: '*', format: 'json' },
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
    slug: 'github-to-google-sheets',
    title: 'Google Sheets Sync',
    description:
      'Collect GitHub issues on a schedule and sync formatted, duplicate-free rows with clickable links into Google Sheets.',
    category: 'Data processing',
    requiredIntegrations: ['github', 'google_sheets'],
    unimplementedNodes: [],
    graphJson: {
      name: 'Google Sheets Sync',
      description: 'Schedule Trigger -> GitHub List Issues -> Map Fields -> Google Sheets Append',
      privacyMode: false,
      nodes: [
        {
          id: 't1',
          type: 'schedule_trigger',
          category: 'trigger',
          label: 'Daily 08:00 Sync',
          position: { x: 80, y: 120 },
          config: { cron: '0 8 * * *', timezone: 'UTC' },
        },
        {
          id: 'a1',
          type: 'github_list_issues',
          category: 'action',
          label: 'GitHub List Issues',
          position: { x: 340, y: 120 },
          config: { owner: 'rohitbiswas1', repo: 'Flowforge-AI', state: 'open', labels: '', perPage: 30, page: 1 },
        },
        {
          id: 'a2',
          type: 'data_transform',
          category: 'action',
          label: 'Format Sheet Rows',
          position: { x: 600, y: 120 },
          config: {
            arrayPath: 'issues',
            mappingsJson: '{"title":"$.title","state":"$.state","created_at":"$.created_at","html_url":"$.html_url"}',
          },
        },
        {
          id: 'a3',
          type: 'google_sheets_append_rows',
          category: 'output',
          label: 'Append to Sheet',
          position: { x: 860, y: 120 },
          config: {
            spreadsheetIdOrUrl: '',
            range: "'GitHub Issues'!A:D",
            valuesJson: '{{input}}',
            columnOrder: 'title, state, created_at, html_url',
            valueInputOption: 'USER_ENTERED',
            escapeFormulaInjection: true,
            dedupeKeyField: 'html_url',
          },
        },
      ],
      edges: [
        { id: 'e1', source: 't1', target: 'a1', sourceHandle: 'out', targetHandle: 'in' },
        { id: 'e2', source: 'a1', target: 'a2', sourceHandle: 'out', targetHandle: 'in' },
        { id: 'e3', source: 'a2', target: 'a3', sourceHandle: 'out', targetHandle: 'in' },
      ],
    },
  },
  {
    slug: 'daily-telegram-report',
    title: 'Telegram Alert Bot',
    description:
      'Fetch JSON updates from a public endpoint or API and send instant formatted notifications to a Telegram chat.',
    category: 'Productivity',
    requiredIntegrations: ['http_api', 'telegram'],
    unimplementedNodes: [],
    graphJson: {
      name: 'Telegram Alert Bot',
      description: 'Schedule Trigger -> HTTP Request -> Data Transform -> Telegram Send Message',
      privacyMode: false,
      nodes: [
        {
          id: 't1',
          type: 'schedule_trigger',
          category: 'trigger',
          label: 'Daily 09:00 Trigger',
          position: { x: 80, y: 120 },
          config: { cron: '0 9 * * *', timezone: 'UTC' },
        },
        {
          id: 'a1',
          type: 'http_request',
          category: 'action',
          label: 'Fetch Status API',
          position: { x: 340, y: 120 },
          config: { method: 'GET', url: 'https://jsonplaceholder.typicode.com/todos/1', timeoutMs: 10000, retries: 2 },
        },
        {
          id: 'a2',
          type: 'telegram_send_message',
          category: 'output',
          label: 'Send Telegram Alert',
          position: { x: 620, y: 120 },
          config: { chatId: '', text: 'Update: {{input.body.title}}', parseMode: 'Plain', disableNotification: false },
        },
      ],
      edges: [
        { id: 'e1', source: 't1', target: 'a1', sourceHandle: 'out', targetHandle: 'in' },
        { id: 'e2', source: 'a1', target: 'a2', sourceHandle: 'out', targetHandle: 'in' },
      ],
    },
  },
  {
    slug: 'webhook-event-processor',
    title: 'Webhook Processor',
    description:
      'Receive inbound webhook events, parse and check conditions with If/Else branching, and store verified payloads.',
    category: 'Developer tools',
    requiredIntegrations: [],
    unimplementedNodes: [],
    graphJson: {
      name: 'Webhook Processor',
      description: 'Webhook Trigger -> If/Else Branch -> Save Result / Log',
      privacyMode: true,
      nodes: [
        {
          id: 't1',
          type: 'webhook_trigger',
          category: 'trigger',
          label: 'Inbound Webhook',
          position: { x: 80, y: 120 },
          config: { method: 'POST', path: '/hooks/events', authType: 'bearer_token' },
        },
        {
          id: 'l1',
          type: 'if_else',
          category: 'logic',
          label: 'Check Status Field',
          position: { x: 360, y: 120 },
          config: { leftOperand: '{{input.status}}', operator: 'exists', rightOperand: '' },
        },
        {
          id: 'o1',
          type: 'save_result',
          category: 'output',
          label: 'Store Webhook Event',
          position: { x: 640, y: 120 },
          config: { resultName: 'webhook_events', selectedFields: '*', format: 'json' },
        },
      ],
      edges: [
        { id: 'e1', source: 't1', target: 'l1', sourceHandle: 'out', targetHandle: 'in' },
        { id: 'e2', source: 'l1', target: 'o1', sourceHandle: 'true', targetHandle: 'in' },
      ],
    },
  },
  {
    slug: 'ai-email-draft-assistant',
    title: 'AI Email Draft Assistant',
    description:
      'Generate a polished email reply with Gemini AI and save it as a Gmail draft for review before sending.',
    category: 'AI automation',
    requiredIntegrations: ['gemini', 'gmail'],
    unimplementedNodes: [],
    graphJson: {
      name: 'AI Email Draft Assistant',
      description: 'Manual Trigger -> AI Text Processor -> Gmail Create Draft',
      privacyMode: true,
      nodes: [
        {
          id: 't1',
          type: 'manual_trigger',
          category: 'trigger',
          label: 'Manual Trigger',
          position: { x: 80, y: 120 },
          config: { sampleInputJson: '{"topic":"Weekly project status update"}' },
        },
        {
          id: 'a1',
          type: 'ai_text_processor',
          category: 'action',
          label: 'Draft Reply with AI',
          position: { x: 340, y: 120 },
          config: {
            provider: 'gemini',
            model: 'gemini-3.5-flash-lite',
            prompt: 'Write a concise professional email about: {{input.topic}}',
            temperature: 0.3,
            maxOutputTokens: 1024,
          },
        },
        {
          id: 'a2',
          type: 'gmail_create_draft',
          category: 'output',
          label: 'Create Gmail Draft',
          position: { x: 600, y: 120 },
          config: { to: '', subject: 'Project Status Update', body: '{{input.text}}', isHtml: false },
        },
      ],
      edges: [
        { id: 'e1', source: 't1', target: 'a1', sourceHandle: 'out', targetHandle: 'in' },
        { id: 'e2', source: 'a1', target: 'a2', sourceHandle: 'out', targetHandle: 'in' },
      ],
    },
  },
];

let ensurePromise: Promise<void> | null = null;

export async function ensureOfficialTemplatesSeeded(): Promise<void> {
  if (!ensurePromise) {
    ensurePromise = (async () => {
      const existingCount = await prisma.template.count({ where: { isOfficial: true } });
      if (existingCount >= OFFICIAL_TEMPLATES.length) {
        return;
      }
      for (const tpl of OFFICIAL_TEMPLATES) {
        await prisma.template.upsert({
          where: { slug: tpl.slug },
          update: {
            title: tpl.title,
            description: tpl.description,
            category: tpl.category,
            graphJson: tpl.graphJson as object,
            requiredIntegrations: tpl.requiredIntegrations,
            unimplementedNodes: tpl.unimplementedNodes,
          },
          create: {
            slug: tpl.slug,
            title: tpl.title,
            description: tpl.description,
            category: tpl.category,
            graphJson: tpl.graphJson as object,
            requiredIntegrations: tpl.requiredIntegrations,
            unimplementedNodes: tpl.unimplementedNodes,
            isOfficial: true,
          },
        });
      }
    })().catch((err) => {
      ensurePromise = null;
      throw err;
    });
  }
  await ensurePromise;
}
