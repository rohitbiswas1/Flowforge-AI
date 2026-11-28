import { describe, expect, it } from 'vitest';
import { WorkflowGraphSchema } from './index.js';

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
});
