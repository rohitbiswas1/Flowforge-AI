import type { CredentialHealthStatus } from '@flowforge/shared';
import type { NodeExecutionContext, NodeExecutorResult } from '../engine/types.js';

export interface CredentialVerificationResult {
  healthy: boolean;
  healthStatus: CredentialHealthStatus;
  accountEmail?: string;
  accountName?: string;
  externalAccountId?: string;
  scopes?: string[];
  error?: string;
}

export interface IntegrationProviderAdapter {
  provider: string;
  verifyCredential(
    secretRaw: string,
    extra?: { authType?: string; scopes?: string[] },
  ): Promise<CredentialVerificationResult>;
  executeNode(
    nodeType: string,
    config: Record<string, unknown>,
    input: unknown,
    context: NodeExecutionContext,
    secretRaw: string,
  ): Promise<NodeExecutorResult>;
}
