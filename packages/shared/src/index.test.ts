import { describe, expect, it } from 'vitest';
import { OFFICIAL_TEMPLATE_SPECS, validateWorkflowGraph, WorkflowGraphSchema } from './index.js';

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
});
