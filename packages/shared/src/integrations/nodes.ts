import { z } from 'zod';
import type { NodeDefinition } from '../nodes.js';

// --- GitHub Node Schemas ---

export const GithubListRepositoriesConfigSchema = z.object({
  owner: z.string().trim().max(120).default(''),
  visibility: z.enum(['all', 'public', 'private']).default('all'),
  perPage: z.coerce.number().int().min(1).max(100).default(30),
  page: z.coerce.number().int().min(1).max(50).default(1),
});

export const GithubGetRepositoryConfigSchema = z.object({
  owner: z.string().trim().min(1, 'Owner is required').max(120).default('octocat'),
  repo: z.string().trim().min(1, 'Repository is required').max(120).default('Hello-World'),
});

export const GithubListIssuesConfigSchema = z.object({
  owner: z.string().trim().min(1, 'Owner is required').max(120).default('octocat'),
  repo: z.string().trim().min(1, 'Repository is required').max(120).default('Hello-World'),
  state: z.enum(['open', 'closed', 'all']).default('open'),
  labels: z.string().trim().max(300).default(''),
  perPage: z.coerce.number().int().min(1).max(100).default(30),
  page: z.coerce.number().int().min(1).max(50).default(1),
});

export const GithubCreateIssueConfigSchema = z.object({
  owner: z.string().trim().max(120).default(''),
  repo: z.string().trim().max(120).default(''),
  title: z.string().trim().max(256).default(''),
  body: z.string().max(10000).default(''),
  labels: z.string().trim().max(300).default(''),
});

export const GithubListPullRequestsConfigSchema = z.object({
  owner: z.string().trim().min(1, 'Owner is required').max(120).default('octocat'),
  repo: z.string().trim().min(1, 'Repository is required').max(120).default('Hello-World'),
  state: z.enum(['open', 'closed', 'all']).default('open'),
  perPage: z.coerce.number().int().min(1).max(100).default(30),
  page: z.coerce.number().int().min(1).max(50).default(1),
});

export const GithubGetPullRequestConfigSchema = z.object({
  owner: z.string().trim().min(1, 'Owner is required').max(120).default('octocat'),
  repo: z.string().trim().min(1, 'Repository is required').max(120).default('Hello-World'),
  pullNumber: z.coerce.number().int().min(1).default(1),
});

export const GithubListCommitsConfigSchema = z.object({
  owner: z.string().trim().min(1, 'Owner is required').max(120).default('octocat'),
  repo: z.string().trim().min(1, 'Repository is required').max(120).default('Hello-World'),
  sha: z.string().trim().max(120).default(''),
  perPage: z.coerce.number().int().min(1).max(100).default(20),
  page: z.coerce.number().int().min(1).max(50).default(1),
});

// --- Google Sheets Node Schemas ---

export const GoogleSheetsGetRowsConfigSchema = z.object({
  spreadsheetIdOrUrl: z.string().trim().max(500).default(''),
  range: z.string().trim().min(1, 'A1 range is required').max(120).default('Sheet1!A1:Z100'),
  headerRow: z.coerce.boolean().default(true),
  maxRows: z.coerce.number().int().min(1).max(5000).default(500),
});

export const GoogleSheetsAppendRowsConfigSchema = z.object({
  spreadsheetIdOrUrl: z.string().trim().max(500).default(''),
  range: z.string().trim().min(1, 'A1 range is required').max(120).default('Sheet1!A:Z'),
  valuesJson: z.string().min(2).max(50000).default('{{input}}'),
  valueInputOption: z.enum(['USER_ENTERED', 'RAW']).default('USER_ENTERED'),
  insertionMode: z.enum(['append', 'first_empty_row', 'explicit_range']).default('append'),
  verifyWrite: z.coerce.boolean().default(true),
  escapeFormulaInjection: z.coerce.boolean().default(true),
  dedupeKeyField: z.string().trim().max(120).default(''),
  columnOrder: z.string().trim().max(500).default(''),
  includeHeaders: z.coerce.boolean().default(false),
});

export const GoogleSheetsUpdateRowsConfigSchema = z.object({
  spreadsheetIdOrUrl: z.string().trim().max(500).default(''),
  range: z.string().trim().min(1, 'A1 range is required').max(120).default('Sheet1!A2:Z10'),
  valuesJson: z.string().min(2).max(50000).default('{{input}}'),
  valueInputOption: z.enum(['USER_ENTERED', 'RAW']).default('USER_ENTERED'),
  escapeFormulaInjection: z.coerce.boolean().default(true),
  columnOrder: z.string().trim().max(500).default(''),
});

export const GoogleSheetsFindRowsConfigSchema = z.object({
  spreadsheetIdOrUrl: z.string().trim().max(500).default(''),
  range: z.string().trim().min(1, 'A1 range is required').max(120).default('Sheet1!A1:Z500'),
  matchColumn: z.string().trim().min(1, 'Match column is required').max(120).default('id'),
  matchValue: z.string().trim().max(500).default(''),
});

export const GoogleSheetsCreateSpreadsheetConfigSchema = z.object({
  title: z.string().trim().min(1, 'Spreadsheet title is required').max(200).default('FlowForge Export'),
  sheetTitle: z.string().trim().min(1).max(100).default('Sheet1'),
});

// --- Gmail Node Schemas ---

export const GmailSearchMessagesConfigSchema = z.object({
  query: z.string().trim().max(500).default('is:unread'),
  maxResults: z.coerce.number().int().min(1).max(100).default(10),
  pageToken: z.string().trim().max(200).default(''),
});

export const GmailGetMessageConfigSchema = z.object({
  messageId: z.string().trim().min(1, 'Message ID is required').max(200).default('{{input.id}}'),
});

export const GmailCreateDraftConfigSchema = z.object({
  to: z.string().trim().max(320).default(''),
  subject: z.string().trim().max(300).default(''),
  body: z.string().min(1, 'Body is required').max(50000).default('{{input.text}}'),
  isHtml: z.coerce.boolean().default(false),
});

export const GmailSendMessageConfigSchema = z.object({
  to: z.string().trim().max(320).default(''),
  subject: z.string().trim().max(300).default(''),
  body: z.string().min(1, 'Body is required').max(50000).default('{{input.text}}'),
  isHtml: z.coerce.boolean().default(false),
  approved: z.coerce.boolean().default(false),
});

export const GmailAddLabelConfigSchema = z.object({
  messageId: z.string().trim().min(1, 'Message ID is required').max(200).default('{{input.id}}'),
  labelIds: z.string().trim().min(1, 'At least one label ID is required').max(300).default('STARRED'),
});

// --- Telegram Node Schemas ---

export const TelegramSendMessageConfigSchema = z.object({
  chatId: z.string().trim().max(120).default(''),
  text: z.string().min(1, 'Message text is required').max(4096).default('{{input}}'),
  parseMode: z.enum(['Plain', 'MarkdownV2', 'HTML']).default('Plain'),
  disableNotification: z.coerce.boolean().default(false),
});

export const TelegramSendPhotoConfigSchema = z.object({
  chatId: z.string().trim().max(120).default(''),
  photoUrl: z.string().trim().url('A valid public HTTPS photo URL is required').default('https://example.com/image.png'),
  caption: z.string().max(1024).default(''),
  parseMode: z.enum(['Plain', 'MarkdownV2', 'HTML']).default('Plain'),
});

export const TelegramGetChatConfigSchema = z.object({
  chatId: z.string().trim().max(120).default(''),
});

const DEFAULT_IN_OUT = {
  inputs: [{ id: 'in', label: 'Input', dataType: 'any' as const }],
  outputs: [{ id: 'out', label: 'Output', dataType: 'json' as const }],
};

export const INTEGRATION_NODE_DEFINITIONS: NodeDefinition[] = [
  // --- GitHub (7) ---
  {
    type: 'github_list_repositories',
    name: 'GitHub: List Repositories',
    description: 'List repositories for the authenticated GitHub user or a specific owner.',
    category: 'action',
    icon: 'Github',
    ...DEFAULT_IN_OUT,
    configSchema: GithubListRepositoriesConfigSchema,
    defaultConfig: { owner: '', visibility: 'all', perPage: 30, page: 1 },
    fields: [
      { name: 'owner', label: 'Owner / Org (optional)', type: 'text', placeholder: 'Leave blank for authenticated user' },
      {
        name: 'visibility',
        label: 'Visibility',
        type: 'select',
        options: [
          { label: 'All', value: 'all' },
          { label: 'Public', value: 'public' },
          { label: 'Private', value: 'private' },
        ],
      },
      { name: 'perPage', label: 'Per Page', type: 'number', min: 1, max: 100 },
      { name: 'page', label: 'Page', type: 'number', min: 1, max: 50 },
    ],
    executionAvailable: true,
    schemaVersion: 1,
    requiresCredential: true,
    credentialProvider: 'github',
  },
  {
    type: 'github_get_repository',
    name: 'GitHub: Get Repository',
    description: 'Fetch metadata for a GitHub repository.',
    category: 'action',
    icon: 'Github',
    ...DEFAULT_IN_OUT,
    configSchema: GithubGetRepositoryConfigSchema,
    defaultConfig: { owner: 'octocat', repo: 'Hello-World' },
    fields: [
      { name: 'owner', label: 'Owner', type: 'text', required: true },
      { name: 'repo', label: 'Repository', type: 'text', required: true },
    ],
    executionAvailable: true,
    schemaVersion: 1,
    requiresCredential: true,
    credentialProvider: 'github',
  },
  {
    type: 'github_list_issues',
    name: 'GitHub: List Issues',
    description: 'List issues in a GitHub repository with state and label filters.',
    category: 'action',
    icon: 'Github',
    ...DEFAULT_IN_OUT,
    configSchema: GithubListIssuesConfigSchema,
    defaultConfig: { owner: 'octocat', repo: 'Hello-World', state: 'open', labels: '', perPage: 30, page: 1 },
    fields: [
      { name: 'owner', label: 'Owner', type: 'text', required: true },
      { name: 'repo', label: 'Repository', type: 'text', required: true },
      {
        name: 'state',
        label: 'State',
        type: 'select',
        options: [
          { label: 'Open', value: 'open' },
          { label: 'Closed', value: 'closed' },
          { label: 'All', value: 'all' },
        ],
      },
      { name: 'labels', label: 'Labels (comma-separated)', type: 'text', placeholder: 'bug,enhancement' },
      { name: 'perPage', label: 'Per Page', type: 'number', min: 1, max: 100 },
      { name: 'page', label: 'Page', type: 'number', min: 1, max: 50 },
    ],
    executionAvailable: true,
    schemaVersion: 1,
    requiresCredential: true,
    credentialProvider: 'github',
  },
  {
    type: 'github_create_issue',
    name: 'GitHub: Create Issue',
    description: 'Create a new issue in a GitHub repository.',
    category: 'action',
    icon: 'Github',
    ...DEFAULT_IN_OUT,
    configSchema: GithubCreateIssueConfigSchema,
    defaultConfig: { owner: '', repo: '', title: '', body: '', labels: '' },
    fields: [
      { name: 'owner', label: 'Owner', type: 'text', required: true },
      { name: 'repo', label: 'Repository', type: 'text', required: true },
      { name: 'title', label: 'Issue Title', type: 'text', required: true },
      { name: 'body', label: 'Issue Body', type: 'textarea' },
      { name: 'labels', label: 'Labels (comma-separated)', type: 'text' },
    ],
    executionAvailable: true,
    schemaVersion: 1,
    requiresCredential: true,
    credentialProvider: 'github',
  },
  {
    type: 'github_list_pull_requests',
    name: 'GitHub: List Pull Requests',
    description: 'List pull requests in a GitHub repository.',
    category: 'action',
    icon: 'Github',
    ...DEFAULT_IN_OUT,
    configSchema: GithubListPullRequestsConfigSchema,
    defaultConfig: { owner: 'octocat', repo: 'Hello-World', state: 'open', perPage: 30, page: 1 },
    fields: [
      { name: 'owner', label: 'Owner', type: 'text', required: true },
      { name: 'repo', label: 'Repository', type: 'text', required: true },
      {
        name: 'state',
        label: 'State',
        type: 'select',
        options: [
          { label: 'Open', value: 'open' },
          { label: 'Closed', value: 'closed' },
          { label: 'All', value: 'all' },
        ],
      },
      { name: 'perPage', label: 'Per Page', type: 'number', min: 1, max: 100 },
      { name: 'page', label: 'Page', type: 'number', min: 1, max: 50 },
    ],
    executionAvailable: true,
    schemaVersion: 1,
    requiresCredential: true,
    credentialProvider: 'github',
  },
  {
    type: 'github_get_pull_request',
    name: 'GitHub: Get Pull Request',
    description: 'Get details for a specific GitHub pull request.',
    category: 'action',
    icon: 'Github',
    ...DEFAULT_IN_OUT,
    configSchema: GithubGetPullRequestConfigSchema,
    defaultConfig: { owner: 'octocat', repo: 'Hello-World', pullNumber: 1 },
    fields: [
      { name: 'owner', label: 'Owner', type: 'text', required: true },
      { name: 'repo', label: 'Repository', type: 'text', required: true },
      { name: 'pullNumber', label: 'Pull Request #', type: 'number', min: 1, required: true },
    ],
    executionAvailable: true,
    schemaVersion: 1,
    requiresCredential: true,
    credentialProvider: 'github',
  },
  {
    type: 'github_list_commits',
    name: 'GitHub: List Commits',
    description: 'List recent commits on a GitHub repository.',
    category: 'action',
    icon: 'Github',
    ...DEFAULT_IN_OUT,
    configSchema: GithubListCommitsConfigSchema,
    defaultConfig: { owner: 'octocat', repo: 'Hello-World', sha: '', perPage: 20, page: 1 },
    fields: [
      { name: 'owner', label: 'Owner', type: 'text', required: true },
      { name: 'repo', label: 'Repository', type: 'text', required: true },
      { name: 'sha', label: 'Branch / SHA (optional)', type: 'text', placeholder: 'main' },
      { name: 'perPage', label: 'Per Page', type: 'number', min: 1, max: 100 },
      { name: 'page', label: 'Page', type: 'number', min: 1, max: 50 },
    ],
    executionAvailable: true,
    schemaVersion: 1,
    requiresCredential: true,
    credentialProvider: 'github',
  },

  // --- Google Sheets (5) ---
  {
    type: 'google_sheets_get_rows',
    name: 'Google Sheets: Get Rows',
    description: 'Read rows from a Google Spreadsheet using A1 range notation.',
    category: 'action',
    icon: 'Sheet',
    ...DEFAULT_IN_OUT,
    configSchema: GoogleSheetsGetRowsConfigSchema,
    defaultConfig: { spreadsheetIdOrUrl: '', range: 'Sheet1!A1:Z100', headerRow: true, maxRows: 500 },
    fields: [
      { name: 'spreadsheetIdOrUrl', label: 'Spreadsheet ID or URL', type: 'text', required: true },
      { name: 'range', label: 'Range (A1 notation)', type: 'text', required: true },
      { name: 'headerRow', label: 'First Row is Header', type: 'boolean' },
      { name: 'maxRows', label: 'Max Rows', type: 'number', min: 1, max: 5000 },
    ],
    executionAvailable: true,
    schemaVersion: 1,
    requiresCredential: true,
    credentialProvider: 'google_sheets',
  },
  {
    type: 'google_sheets_append_rows',
    name: 'Google Sheets: Append Rows',
    description: 'Append rows to a Google Spreadsheet with formula-injection protection.',
    category: 'action',
    icon: 'Sheet',
    ...DEFAULT_IN_OUT,
    configSchema: GoogleSheetsAppendRowsConfigSchema,
    defaultConfig: {
      spreadsheetIdOrUrl: '',
      range: 'Sheet1!A:Z',
      valuesJson: '{{input}}',
      valueInputOption: 'USER_ENTERED',
      insertionMode: 'append',
      verifyWrite: true,
      escapeFormulaInjection: true,
      dedupeKeyField: '',
      columnOrder: '',
      includeHeaders: false,
    },
    fields: [
      { name: 'spreadsheetIdOrUrl', label: 'Spreadsheet ID or URL', type: 'text', required: true },
      { name: 'range', label: 'Range (A1 notation)', type: 'text', required: true },
      { name: 'valuesJson', label: 'Rows JSON / Expression', type: 'textarea', required: true },
      {
        name: 'insertionMode',
        label: 'Insertion Mode',
        type: 'select',
        options: [
          { label: 'Append (after table)', value: 'append' },
          { label: 'First Empty Data Row (ignores empty formatted rows)', value: 'first_empty_row' },
          { label: 'Explicit Target Range (PUT)', value: 'explicit_range' },
        ],
      },
      {
        name: 'valueInputOption',
        label: 'Value Input Mode',
        type: 'select',
        options: [
          { label: 'USER_ENTERED', value: 'USER_ENTERED' },
          { label: 'RAW', value: 'RAW' },
        ],
      },
      { name: 'verifyWrite', label: 'Verify Written Range & Row Count', type: 'boolean' },
      { name: 'escapeFormulaInjection', label: 'Escape Formula Injection', type: 'boolean' },
      { name: 'dedupeKeyField', label: 'Dedupe Key Field (optional)', type: 'text', placeholder: 'sha' },
      { name: 'columnOrder', label: 'Column Order (comma-separated)', type: 'text', placeholder: 'Name, Project, Role / Task, Status, Priority, Start Date' },
      { name: 'includeHeaders', label: 'Include Header Row if Empty', type: 'boolean' },
    ],
    executionAvailable: true,
    schemaVersion: 1,
    requiresCredential: true,
    credentialProvider: 'google_sheets',
  },
  {
    type: 'google_sheets_update_rows',
    name: 'Google Sheets: Update Rows',
    description: 'Update cells in an A1 range in Google Sheets.',
    category: 'action',
    icon: 'Sheet',
    ...DEFAULT_IN_OUT,
    configSchema: GoogleSheetsUpdateRowsConfigSchema,
    defaultConfig: {
      spreadsheetIdOrUrl: '',
      range: 'Sheet1!A2:Z10',
      valuesJson: '{{input}}',
      valueInputOption: 'USER_ENTERED',
      escapeFormulaInjection: true,
    },
    fields: [
      { name: 'spreadsheetIdOrUrl', label: 'Spreadsheet ID or URL', type: 'text', required: true },
      { name: 'range', label: 'Range (A1 notation)', type: 'text', required: true },
      { name: 'valuesJson', label: 'Values JSON / Expression', type: 'textarea', required: true },
      {
        name: 'valueInputOption',
        label: 'Value Input Mode',
        type: 'select',
        options: [
          { label: 'USER_ENTERED', value: 'USER_ENTERED' },
          { label: 'RAW', value: 'RAW' },
        ],
      },
      { name: 'escapeFormulaInjection', label: 'Escape Formula Injection', type: 'boolean' },
    ],
    executionAvailable: true,
    schemaVersion: 1,
    requiresCredential: true,
    credentialProvider: 'google_sheets',
  },
  {
    type: 'google_sheets_find_rows',
    name: 'Google Sheets: Find Rows',
    description: 'Find rows in Google Sheets matching a column value.',
    category: 'action',
    icon: 'Sheet',
    ...DEFAULT_IN_OUT,
    configSchema: GoogleSheetsFindRowsConfigSchema,
    defaultConfig: { spreadsheetIdOrUrl: '', range: 'Sheet1!A1:Z500', matchColumn: 'id', matchValue: '' },
    fields: [
      { name: 'spreadsheetIdOrUrl', label: 'Spreadsheet ID or URL', type: 'text', required: true },
      { name: 'range', label: 'Range (A1 notation)', type: 'text', required: true },
      { name: 'matchColumn', label: 'Match Column', type: 'text', required: true },
      { name: 'matchValue', label: 'Match Value', type: 'text' },
    ],
    executionAvailable: true,
    schemaVersion: 1,
    requiresCredential: true,
    credentialProvider: 'google_sheets',
  },
  {
    type: 'google_sheets_create_spreadsheet',
    name: 'Google Sheets: Create Spreadsheet',
    description: 'Create a new Google Spreadsheet.',
    category: 'action',
    icon: 'Sheet',
    ...DEFAULT_IN_OUT,
    configSchema: GoogleSheetsCreateSpreadsheetConfigSchema,
    defaultConfig: { title: 'FlowForge Export', sheetTitle: 'Sheet1' },
    fields: [
      { name: 'title', label: 'Spreadsheet Title', type: 'text', required: true },
      { name: 'sheetTitle', label: 'Initial Sheet Title', type: 'text', required: true },
    ],
    executionAvailable: true,
    schemaVersion: 1,
    requiresCredential: true,
    credentialProvider: 'google_sheets',
  },

  // --- Gmail (5) ---
  {
    type: 'gmail_search_messages',
    name: 'Gmail: Search Messages',
    description: 'Search Gmail messages using standard Gmail query syntax.',
    category: 'action',
    icon: 'Mail',
    ...DEFAULT_IN_OUT,
    configSchema: GmailSearchMessagesConfigSchema,
    defaultConfig: { query: 'is:unread', maxResults: 10, pageToken: '' },
    fields: [
      { name: 'query', label: 'Search Query', type: 'text', placeholder: 'from:alerts@example.com is:unread' },
      { name: 'maxResults', label: 'Max Results', type: 'number', min: 1, max: 100 },
      { name: 'pageToken', label: 'Page Token (optional)', type: 'text' },
    ],
    executionAvailable: true,
    schemaVersion: 1,
    requiresCredential: true,
    credentialProvider: 'gmail',
  },
  {
    type: 'gmail_get_message',
    name: 'Gmail: Get Message',
    description: 'Retrieve full headers and sanitized body of a Gmail message.',
    category: 'action',
    icon: 'Mail',
    ...DEFAULT_IN_OUT,
    configSchema: GmailGetMessageConfigSchema,
    defaultConfig: { messageId: '{{input.id}}' },
    fields: [{ name: 'messageId', label: 'Message ID', type: 'text', required: true }],
    executionAvailable: true,
    schemaVersion: 1,
    requiresCredential: true,
    credentialProvider: 'gmail',
  },
  {
    type: 'gmail_create_draft',
    name: 'Gmail: Create Draft',
    description: 'Create an unsent Gmail draft for human review.',
    category: 'action',
    icon: 'Mail',
    ...DEFAULT_IN_OUT,
    configSchema: GmailCreateDraftConfigSchema,
    defaultConfig: { to: '', subject: '', body: '{{input.text}}', isHtml: false },
    fields: [
      { name: 'to', label: 'To', type: 'text', required: true },
      { name: 'subject', label: 'Subject', type: 'text', required: true },
      { name: 'body', label: 'Body', type: 'textarea', required: true },
      { name: 'isHtml', label: 'Send as Sanitized HTML', type: 'boolean' },
    ],
    executionAvailable: true,
    schemaVersion: 1,
    requiresCredential: true,
    credentialProvider: 'gmail',
  },
  {
    type: 'gmail_send_message',
    name: 'Gmail: Send Message',
    description: 'Send an email via Gmail (requires explicit approval enabled).',
    category: 'action',
    icon: 'Mail',
    ...DEFAULT_IN_OUT,
    configSchema: GmailSendMessageConfigSchema,
    defaultConfig: { to: '', subject: '', body: '{{input.text}}', isHtml: false, approved: false },
    fields: [
      { name: 'to', label: 'To', type: 'text', required: true },
      { name: 'subject', label: 'Subject', type: 'text', required: true },
      { name: 'body', label: 'Body', type: 'textarea', required: true },
      { name: 'isHtml', label: 'Send as Sanitized HTML', type: 'boolean' },
      {
        name: 'approved',
        label: 'Explicitly Approve Outbound Send',
        type: 'boolean',
        helperText: 'Safety guard: must be enabled before sending real emails.',
      },
    ],
    executionAvailable: true,
    schemaVersion: 1,
    requiresCredential: true,
    credentialProvider: 'gmail',
  },
  {
    type: 'gmail_add_label',
    name: 'Gmail: Add Label',
    description: 'Add Gmail label IDs to a message.',
    category: 'action',
    icon: 'Mail',
    ...DEFAULT_IN_OUT,
    configSchema: GmailAddLabelConfigSchema,
    defaultConfig: { messageId: '{{input.id}}', labelIds: 'STARRED' },
    fields: [
      { name: 'messageId', label: 'Message ID', type: 'text', required: true },
      { name: 'labelIds', label: 'Label IDs (comma-separated)', type: 'text', required: true },
    ],
    executionAvailable: true,
    schemaVersion: 1,
    requiresCredential: true,
    credentialProvider: 'gmail',
  },

  // --- Telegram (3) ---
  {
    type: 'telegram_send_message',
    name: 'Telegram: Send Message',
    description: 'Send a text message to a Telegram chat or channel via Bot API.',
    category: 'action',
    icon: 'Send',
    ...DEFAULT_IN_OUT,
    configSchema: TelegramSendMessageConfigSchema,
    defaultConfig: { chatId: '', text: '{{input}}', parseMode: 'Plain', disableNotification: false },
    fields: [
      { name: 'chatId', label: 'Chat ID', type: 'text', required: true, placeholder: '-1001234567890' },
      { name: 'text', label: 'Message Text', type: 'textarea', required: true },
      {
        name: 'parseMode',
        label: 'Formatting Mode',
        type: 'select',
        options: [
          { label: 'Plain Text', value: 'Plain' },
          { label: 'MarkdownV2', value: 'MarkdownV2' },
          { label: 'HTML', value: 'HTML' },
        ],
      },
      { name: 'disableNotification', label: 'Silent Notification', type: 'boolean' },
    ],
    executionAvailable: true,
    schemaVersion: 1,
    requiresCredential: true,
    credentialProvider: 'telegram',
  },
  {
    type: 'telegram_send_photo',
    name: 'Telegram: Send Photo',
    description: 'Send a photo URL with an optional caption to a Telegram chat.',
    category: 'action',
    icon: 'Send',
    ...DEFAULT_IN_OUT,
    configSchema: TelegramSendPhotoConfigSchema,
    defaultConfig: { chatId: '', photoUrl: 'https://example.com/image.png', caption: '', parseMode: 'Plain' },
    fields: [
      { name: 'chatId', label: 'Chat ID', type: 'text', required: true },
      { name: 'photoUrl', label: 'Photo URL (HTTPS)', type: 'text', required: true },
      { name: 'caption', label: 'Caption', type: 'textarea' },
      {
        name: 'parseMode',
        label: 'Formatting Mode',
        type: 'select',
        options: [
          { label: 'Plain Text', value: 'Plain' },
          { label: 'MarkdownV2', value: 'MarkdownV2' },
          { label: 'HTML', value: 'HTML' },
        ],
      },
    ],
    executionAvailable: true,
    schemaVersion: 1,
    requiresCredential: true,
    credentialProvider: 'telegram',
  },
  {
    type: 'telegram_get_chat',
    name: 'Telegram: Get Chat',
    description: 'Fetch metadata for a Telegram chat or channel.',
    category: 'action',
    icon: 'Send',
    ...DEFAULT_IN_OUT,
    configSchema: TelegramGetChatConfigSchema,
    defaultConfig: { chatId: '' },
    fields: [{ name: 'chatId', label: 'Chat ID', type: 'text', required: true }],
    executionAvailable: true,
    schemaVersion: 1,
    requiresCredential: true,
    credentialProvider: 'telegram',
  },
];
