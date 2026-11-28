export type IntegrationAuthMethod =
  | 'api_key'
  | 'bearer_token'
  | 'basic_auth'
  | 'personal_access_token'
  | 'oauth2'
  | 'bot_token'
  | 'none';

export type CredentialHealthStatus =
  | 'HEALTHY'
  | 'EXPIRED'
  | 'REVOKED'
  | 'INVALID'
  | 'INSUFFICIENT_SCOPES'
  | 'UNKNOWN';

export interface IntegrationCredentialField {
  key: string;
  label: string;
  type: 'text' | 'password' | 'select';
  placeholder?: string;
  helperText?: string;
  required?: boolean;
  options?: Array<{ label: string; value: string }>;
}

export interface IntegrationOperationSpec {
  nodeType: string;
  name: string;
  description: string;
  isWriteOperation: boolean;
  requiredScopes?: string[];
  inputSummary: string;
  outputSummary: string;
}

export interface IntegrationRateLimitSpec {
  requestsPerMinute: number;
  burst: number;
  supportsRetryAfter: boolean;
}

export interface IntegrationDefinition {
  id: string;
  provider: string;
  name: string;
  description: string;
  category: 'Core' | 'Developer Tools' | 'Data' | 'Communication' | 'AI' | 'Productivity';
  icon: string;
  accentColor: string;
  authMethods: IntegrationAuthMethod[];
  defaultAuthType: IntegrationAuthMethod;
  credentialFields: IntegrationCredentialField[];
  oauthScopes: string[];
  operations: IntegrationOperationSpec[];
  rateLimit: IntegrationRateLimitSpec;
  setupSteps: string[];
  docsPath: string;
  implementedInPhase: string;
  comingSoon?: boolean;
}
