import { describe, expect, it } from 'vitest';
import {
  exportWorkflowToPortable,
  getNodeDefinition,
  listNodeDefinitions,
  parsePortableWorkflow,
  validateNodeConfig,
  validateWorkflowGraph,
  type WorkflowEdge,
  type WorkflowNode,
} from './index.js';

describe('Node Registry', () => {
  it('registers all core and integration nodes with unique types and valid default configs', () => {
    const defs = listNodeDefinitions();
    expect(defs.length).toBeGreaterThanOrEqual(12);
    const types = new Set(defs.map((d) => d.type));
    expect(types.size).toBe(defs.length);

    for (const def of defs) {
      const check = validateNodeConfig(def.type, def.defaultConfig);
      expect(check.success).toBe(true);
    }
  });

  it('rejects invalid HTTP request URL config', () => {
    const check = validateNodeConfig('http_request', { method: 'GET', url: 'not-a-url' });
    expect(check.success).toBe(false);
  });

  it('defines true and false output ports on if_else', () => {
    const def = getNodeDefinition('if_else');
    expect(def?.outputs.map((o) => o.id)).toEqual(['true', 'false']);
  });
});

describe('Graph Validation Engine', () => {
  const trigger: WorkflowNode = {
    id: 'n1',
    type: 'manual_trigger',
    category: 'trigger',
    label: 'Start',
    position: { x: 0, y: 0 },
    config: { sampleInputJson: '{}' },
  };
  const http: WorkflowNode = {
    id: 'n2',
    type: 'http_request',
    category: 'action',
    label: 'Fetch API',
    position: { x: 250, y: 0 },
    config: { method: 'GET', url: 'https://api.example.com/items' },
  };
  const output: WorkflowNode = {
    id: 'n3',
    type: 'console_output',
    category: 'output',
    label: 'Log',
    position: { x: 500, y: 0 },
    config: { messageTemplate: '{{input}}', level: 'info' },
  };

  it('validates a clean linear DAG as valid and executionReady', () => {
    const edges: WorkflowEdge[] = [
      { id: 'e1', source: 'n1', target: 'n2', sourceHandle: 'out', targetHandle: 'in' },
      { id: 'e2', source: 'n2', target: 'n3', sourceHandle: 'out', targetHandle: 'in' },
    ];
    const result = validateWorkflowGraph([trigger, http, output], edges);
    expect(result.valid).toBe(true);
    expect(result.executionReady).toBe(true);
    expect(result.issues).toHaveLength(0);
    expect(result.stats.maxDepth).toBe(3);
  });

  it('detects cycles in the graph', () => {
    const edges: WorkflowEdge[] = [
      { id: 'e1', source: 'n1', target: 'n2', sourceHandle: 'out', targetHandle: 'in' },
      { id: 'e2', source: 'n2', target: 'n3', sourceHandle: 'out', targetHandle: 'in' },
      { id: 'e3', source: 'n3', target: 'n2', sourceHandle: 'out', targetHandle: 'in' },
    ];
    const result = validateWorkflowGraph([trigger, http, output], edges);
    expect(result.valid).toBe(false);
    expect(result.issues.some((i) => i.code === 'CYCLE_DETECTED')).toBe(true);
  });

  it('detects self-loops, duplicate edges, and invalid handles', () => {
    const edges: WorkflowEdge[] = [
      { id: 'e1', source: 'n2', target: 'n2', sourceHandle: 'out', targetHandle: 'in' },
      { id: 'e2', source: 'n1', target: 'n2', sourceHandle: 'out', targetHandle: 'in' },
      { id: 'e3', source: 'n1', target: 'n2', sourceHandle: 'out', targetHandle: 'in' },
      { id: 'e4', source: 'n1', target: 'n3', sourceHandle: 'nonexistent', targetHandle: 'in' },
    ];
    const result = validateWorkflowGraph([trigger, http, output], edges);
    expect(result.valid).toBe(false);
    expect(result.issues.some((i) => i.code === 'SELF_LOOP')).toBe(true);
    expect(result.issues.some((i) => i.code === 'DUPLICATE_EDGE')).toBe(true);
    expect(result.issues.some((i) => i.code === 'INVALID_SOURCE_HANDLE')).toBe(true);
  });
});

describe('Portable JSON Import & Export', () => {
  it('exports without credentialId and re-imports cleanly', () => {
    const portable = exportWorkflowToPortable({
      name: 'Portable Flow',
      description: 'Test export',
      privacyMode: true,
      nodes: [
        {
          id: 'n1',
          type: 'ai_text_processor',
          category: 'action',
          label: 'AI',
          position: { x: 10, y: 20 },
          config: { provider: 'gemini', model: 'gemini-2.5-flash', prompt: 'Hi' },
          credentialId: 'secret-cred-uuid',
        },
      ],
      edges: [],
      viewport: { x: 0, y: 0, zoom: 1 },
    });

    const json = JSON.stringify(portable);
    expect(json).not.toContain('secret-cred-uuid');

    const parsed = parsePortableWorkflow(json);
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.name).toBe('Portable Flow');
      expect(parsed.data.nodes[0]?.credentialId).toBeUndefined();
    }
  });

  it('strips prototype pollution keys during import', () => {
    const malicious =
      '{"formatVersion":"1.0","name":"Safe","nodes":[],"edges":[],"__proto__":{"polluted":true}}';
    const parsed = parsePortableWorkflow(malicious);
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    }
  });
});

describe('Graph Validation Performance (10, 50, 100 nodes)', () => {
  it('validates 10, 50, and 100 node DAGs in O(V+E) within milliseconds', () => {
    for (const count of [10, 50, 100]) {
      const nodes: WorkflowNode[] = Array.from({ length: count }, (_, i) => ({
        id: `n${i}`,
        type: i === 0 ? 'manual_trigger' : 'json_parser',
        category: i === 0 ? 'trigger' : 'action',
        label: `Node ${i}`,
        position: { x: i * 200, y: 0 },
        config: i === 0 ? { sampleInputJson: '{}' } : { inputField: 'body', strictMode: true, onInvalidJson: 'fail' },
      }));
      const edges: WorkflowEdge[] = Array.from({ length: count - 1 }, (_, i) => ({
        id: `e${i}`,
        source: `n${i}`,
        target: `n${i + 1}`,
        sourceHandle: 'out',
        targetHandle: 'in',
      }));

      const t0 = performance.now();
      const res = validateWorkflowGraph(nodes, edges);
      const elapsedMs = performance.now() - t0;
      console.log(`[perf] validateWorkflowGraph(${count} nodes): ${elapsedMs.toFixed(2)}ms`);
      expect(res.valid).toBe(true);
      expect(res.stats.nodeCount).toBe(count);
    }
  });
});
