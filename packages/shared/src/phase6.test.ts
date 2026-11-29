import { describe, expect, it } from 'vitest';
import {
  getIntegrationDefinition,
  listIntegrationDefinitions,
  listNodeDefinitions,
  validateNodeConfig,
  validateWorkflowGraph,
} from './index.js';

describe('Phase 6 Integration Registry', () => {
  it('registers all 5 Phase 6 integrations with operations, auth methods, and rate limits', () => {
    const defs = listIntegrationDefinitions();
    for (const provider of ['http_api', 'github', 'google_sheets', 'gmail', 'telegram']) {
      const def = getIntegrationDefinition(provider);
      expect(def).toBeDefined();
      expect(def!.operations.length).toBeGreaterThanOrEqual(1);
      expect(def!.rateLimit.requestsPerMinute).toBeGreaterThan(0);
    }
    expect(defs.length).toBeGreaterThanOrEqual(8);
  });

  it('registers all 34 core + integration nodes in NODE_REGISTRY with valid default configs', () => {
    const nodes = listNodeDefinitions();
    expect(nodes).toHaveLength(34);
    for (const node of nodes) {
      const res = validateNodeConfig(node.type, node.defaultConfig);
      expect(res.success).toBe(true);
    }
  });

  it('validates Data Generator and Assert Data schemas including recordCount bounds', () => {
    expect(validateNodeConfig('data_generator', { recordCount: 199, batchSize: 100 }).success).toBe(true);
    expect(validateNodeConfig('data_generator', { recordCount: 10000, batchSize: 500 }).success).toBe(true);
    expect(validateNodeConfig('data_generator', { recordCount: 0 }).success).toBe(false);
    expect(validateNodeConfig('data_generator', { recordCount: 10001 }).success).toBe(false);
    expect(
      validateNodeConfig('assert_data', {
        expectedCount: 199,
        requiredFields: 'Name, Project',
        uniqueField: 'Name',
        failOnViolation: true,
      }).success,
    ).toBe(true);
  });

  it('detects incompatible data mappings between upstream nodes, Data Transform, and Google Sheets', () => {
    const res = validateWorkflowGraph(
      [
        { id: 'n1', type: 'manual_trigger', category: 'trigger', label: 'Start', position: { x: 0, y: 0 }, config: {} },
        { id: 'n2', type: 'github_list_commits', category: 'action', label: 'Commits', position: { x: 200, y: 0 }, config: { owner: 'octocat', repo: 'Hello-World' } },
        { id: 'n3', type: 'data_transform', category: 'action', label: 'Transform', position: { x: 400, y: 0 }, config: { mappingsJson: '{"values":"$.records"}' } },
        { id: 'n4', type: 'google_sheets_append_rows', category: 'action', label: 'Sheets', position: { x: 600, y: 0 }, config: { spreadsheetIdOrUrl: 'sheet1', range: 'Bulk_Test!A:F', valuesJson: '' } },
      ],
      [
        { id: 'e1', source: 'n1', target: 'n2', sourceHandle: 'out', targetHandle: 'in' },
        { id: 'e2', source: 'n2', target: 'n3', sourceHandle: 'out', targetHandle: 'in' },
        { id: 'e3', source: 'n3', target: 'n4', sourceHandle: 'out', targetHandle: 'in' },
      ],
    );
    expect(res.issues.some((i) => i.code === 'INCOMPATIBLE_FIELD_PATH')).toBe(true);
    expect(res.issues.some((i) => i.code === 'INVALID_SHEETS_VALUES')).toBe(true);
  });
});
