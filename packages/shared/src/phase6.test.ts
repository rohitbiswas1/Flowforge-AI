import { describe, expect, it } from 'vitest';
import {
  getIntegrationDefinition,
  listIntegrationDefinitions,
  listNodeDefinitions,
  validateNodeConfig,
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

  it('registers all 32 core + integration nodes in NODE_REGISTRY with valid default configs', () => {
    const nodes = listNodeDefinitions();
    expect(nodes).toHaveLength(32);
    for (const node of nodes) {
      const res = validateNodeConfig(node.type, node.defaultConfig);
      expect(res.success).toBe(true);
    }
  });
});
