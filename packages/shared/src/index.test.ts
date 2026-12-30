import { describe, expect, it } from 'vitest';
import {
  convertDailyUtcCronToLocalTime,
  describeCronSchedule,
  findWorkflowBlockers,
  normalizeTimezone,
  OFFICIAL_TEMPLATE_SPECS,
  validateWorkflowGraph,
  WorkflowGraphSchema,
} from './index.js';

describe('WorkflowGraphSchema', () => {
  it('validates a minimal valid workflow graph', () => {
    const parsed = WorkflowGraphSchema.parse({
      name: 'Morning Briefing',
      nodes: [
        {
          id: 'n1',
          type: 'manual_trigger',
          category: 'trigger',
          label: 'Manual Trigger',
          position: { x: 0, y: 0 },
          config: {},
        },
        {
          id: 'n2',
          type: 'console_output',
          category: 'output',
          label: 'Log Output',
          position: { x: 240, y: 0 },
          config: {},
        },
      ],
      edges: [{ id: 'e1', source: 'n1', target: 'n2' }],
    });

    expect(parsed.name).toBe('Morning Briefing');
    expect(parsed.privacyMode).toBe(false);
    expect(parsed.nodes).toHaveLength(2);
  });

  it('rejects a node with an invalid category', () => {
    expect(() =>
      WorkflowGraphSchema.parse({
        name: 'Invalid Graph',
        nodes: [
          {
            id: 'n1',
            type: 'unknown',
            category: 'invalid_category',
            label: 'Bad',
            position: { x: 0, y: 0 },
          },
        ],
        edges: [],
      }),
    ).toThrow();
  });

  it('provides 6 valid canonical official templates with unique slugs and clean defaults', () => {
    const slugs = OFFICIAL_TEMPLATE_SPECS.map((t) => t.slug);
    expect(new Set(slugs).size).toBe(6);
    expect(OFFICIAL_TEMPLATE_SPECS.map((t) => ({ slug: t.slug, title: t.title }))).toEqual([
      { slug: 'ai-email-summarizer', title: 'Daily Email Summary' },
      { slug: 'github-issue-tracker', title: 'GitHub Issue Tracker' },
      { slug: 'github-to-google-sheets', title: 'Google Sheets Sync' },
      { slug: 'daily-telegram-report', title: 'Telegram Alert Bot' },
      { slug: 'webhook-event-processor', title: 'Webhook Processor' },
      { slug: 'ai-email-draft-assistant', title: 'AI Email Draft Assistant' },
    ]);

    for (const tpl of OFFICIAL_TEMPLATE_SPECS) {
      const serialized = JSON.stringify(tpl);
      expect(serialized).not.toContain('rohitbiswas1');
      expect(serialized).not.toContain('example.com');
      expect(tpl.requiredIntegrations).not.toContain('slack');
      const graphCheck = validateWorkflowGraph(
        tpl.graphJson.nodes as Parameters<typeof validateWorkflowGraph>[0],
        tpl.graphJson.edges as Parameters<typeof validateWorkflowGraph>[1],
      );
      expect(graphCheck.valid).toBe(true);
    }
  });

  it('normalizes legacy timezones, formats schedules, and converts UTC daily crons', () => {
    expect(normalizeTimezone('Asia/Calcutta')).toBe('Asia/Kolkata');
    expect(normalizeTimezone('Invalid/Timezone', 'UTC')).toBe('UTC');
    expect(describeCronSchedule('0 8 * * *', 'Asia/Calcutta')).toBe('Daily at 08:00 (Asia/Kolkata)');
    expect(convertDailyUtcCronToLocalTime('0 8 * * *', 'Asia/Kolkata')).toEqual({
      utcTime: '08:00',
      localTime: '13:30',
      timezone: 'Asia/Kolkata',
    });
  });

  it('fails validation immediately when Manual Trigger sampleInputJson is malformed JSON', () => {
    const res = validateWorkflowGraph(
      [
        {
          id: 'n1',
          type: 'manual_trigger',
          category: 'trigger',
          label: 'Manual Trigger',
          position: { x: 0, y: 0 },
          config: { sampleInputJson: '{ bad json' },
        },
        {
          id: 'n2',
          type: 'console_output',
          category: 'output',
          label: 'Log Output',
          position: { x: 240, y: 0 },
          config: {},
        },
      ],
      [{ id: 'e1', source: 'n1', target: 'n2' }],
    );

    expect(res.valid).toBe(false);
    expect(res.executionReady).toBe(false);
  });

  it('detects activation/run blockers uniformly across credentials, required config, and graph wiring', () => {
    const blockers = findWorkflowBlockers(
      [
        {
          id: 'n1',
          type: 'schedule_trigger',
          category: 'trigger',
          label: 'Schedule Trigger',
          position: { x: 0, y: 0 },
          config: { cron: '0 8 * * *', timezone: 'Asia/Kolkata' },
        },
        {
          id: 'n2',
          type: 'github_list_issues',
          category: 'action',
          label: 'GitHub Issues',
          position: { x: 240, y: 0 },
          config: { owner: '', repo: '', state: 'open' },
        },
        {
          id: 'n3',
          type: 'google_sheets_append_rows',
          category: 'output',
          label: 'Sheets Append',
          position: { x: 480, y: 0 },
          config: { spreadsheetIdOrUrl: '', range: 'Sheet1!A:B', valuesJson: '{{input}}' },
        },
        {
          id: 'n4',
          type: 'console_output',
          category: 'output',
          label: 'Dangling Node',
          position: { x: 240, y: 200 },
          config: {},
        },
      ],
      [
        { id: 'e1', source: 'n1', target: 'n2' },
        { id: 'e2', source: 'n2', target: 'n3' },
      ],
      [],
      { allowServerGeminiKey: true },
    );

    const codes = blockers.map((b) => b.code);
    expect(codes).toContain('DISCONNECTED_NODE');
    expect(codes).toContain('MISSING_SPREADSHEET_ID');
    expect(codes).toContain('MISSING_REQUIRED_CONFIG');
    expect(codes).toContain('MISSING_CREDENTIAL');
  });
});
