import {
  GithubCreateIssueConfigSchema,
  GithubGetPullRequestConfigSchema,
  GithubGetRepositoryConfigSchema,
  GithubListCommitsConfigSchema,
  GithubListIssuesConfigSchema,
  GithubListPullRequestsConfigSchema,
  GithubListRepositoriesConfigSchema,
} from '@flowforge/shared';
import { safeExternalRequest, ProviderApiError } from '../http-client.js';
import type { CredentialVerificationResult } from '../types.js';
import type { NodeExecutionContext, NodeExecutorResult } from '../../engine/types.js';
import { resolveTemplateString, type ExpressionScope } from '../../engine/expressions.js';
import { PermanentNodeError, RetryableNodeError } from '../../engine/executors.js';
import { redactSecrets } from '../../engine/redact.js';

function extractGithubToken(secretRaw: string): string {
  const trimmed = secretRaw.trim();
  try {
    const parsed = JSON.parse(trimmed) as { accessToken?: string; token?: string };
    if (parsed.accessToken) return parsed.accessToken;
    if (parsed.token) return parsed.token;
  } catch {
    // Plain PAT
  }
  return trimmed;
}

function githubHeaders(token: string): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'FlowForge-AI/1.0',
  };
}

function mapGithubError(status: number, body: unknown, secrets: string[]): Error {
  const msg =
    typeof body === 'object' && body !== null && 'message' in body
      ? String((body as { message: unknown }).message)
      : `GitHub API returned HTTP ${status}`;
  const cleanMsg = String(redactSecrets(msg, secrets));
  if (status === 401) {
    return new PermanentNodeError(`GitHub authentication failed (401): ${cleanMsg}`);
  }
  if (status === 403 || status === 429) {
    return new RetryableNodeError(`GitHub rate limit or permission error (${status}): ${cleanMsg}`);
  }
  if (status === 404) {
    return new PermanentNodeError(`GitHub resource not found (404): ${cleanMsg}`);
  }
  if (status >= 500) {
    return new RetryableNodeError(`GitHub server error (${status}): ${cleanMsg}`);
  }
  return new PermanentNodeError(`GitHub error (${status}): ${cleanMsg}`);
}

export async function verifyGithubCredential(
  secretRaw: string,
  fetchFn: typeof fetch = fetch,
): Promise<CredentialVerificationResult> {
  const token = extractGithubToken(secretRaw);
  if (!token) {
    return { healthy: false, healthStatus: 'INVALID', error: 'GitHub token is empty.' };
  }

  try {
    const res = await safeExternalRequest({
      method: 'GET',
      url: 'https://api.github.com/user',
      headers: githubHeaders(token),
      maxRetries: 1,
      secretsToRedact: [token],
      fetchFn,
    });

    if (res.status === 401) {
      return { healthy: false, healthStatus: 'INVALID', error: 'GitHub token is invalid or expired.' };
    }
    if (res.status === 403) {
      return { healthy: false, healthStatus: 'INSUFFICIENT_SCOPES', error: 'GitHub token lacks required permissions.' };
    }
    if (res.status >= 400) {
      return { healthy: false, healthStatus: 'INVALID', error: `GitHub returned HTTP ${res.status}.` };
    }

    const user = (res.json ?? {}) as { id?: number; login?: string; name?: string; email?: string };
    const scopesHeader = res.headers['x-oauth-scopes'] ?? '';
    const scopes = scopesHeader
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    return {
      healthy: true,
      healthStatus: 'HEALTHY',
      accountName: user.login || user.name || 'GitHub User',
      accountEmail: user.email || undefined,
      externalAccountId: user.id ? String(user.id) : undefined,
      scopes,
    };
  } catch (err) {
    const msg = err instanceof ProviderApiError ? err.message : (err as Error).message;
    return { healthy: false, healthStatus: 'INVALID', error: String(redactSecrets(msg, [token])) };
  }
}

export async function executeGithubNode(
  nodeType: string,
  rawConfig: Record<string, unknown>,
  scope: ExpressionScope,
  context: NodeExecutionContext,
  secretRaw: string,
  fetchFn: typeof fetch = fetch,
): Promise<NodeExecutorResult> {
  const token = extractGithubToken(secretRaw);
  if (!token) {
    throw new PermanentNodeError('GitHub credential is missing or empty.');
  }

  const secrets = [token];
  const headers = githubHeaders(token);

  async function callGithub(
    url: string,
    method = 'GET',
    body?: unknown,
    isWriteOperation = false,
  ): Promise<unknown> {
    try {
      const res = await safeExternalRequest({
        method,
        url,
        headers: {
          ...headers,
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
        timeoutMs: 15000,
        isWriteOperation,
        signal: context.signal,
        secretsToRedact: secrets,
        fetchFn,
      });

      if (res.status >= 400) {
        throw mapGithubError(res.status, res.json ?? res.text, secrets);
      }
      return res.json ?? res.text;
    } catch (err) {
      if (err instanceof PermanentNodeError || err instanceof RetryableNodeError) throw err;
      if (err instanceof ProviderApiError) {
        if (err.retryable) throw new RetryableNodeError(err.message);
        throw new PermanentNodeError(err.message);
      }
      throw new PermanentNodeError(String(redactSecrets((err as Error).message, secrets)));
    }
  }

  switch (nodeType) {
    case 'github_list_repositories': {
      const cfg = GithubListRepositoriesConfigSchema.parse(rawConfig);
      const owner = resolveTemplateString(cfg.owner, scope).trim();
      const url = owner
        ? `https://api.github.com/users/${encodeURIComponent(owner)}/repos?per_page=${cfg.perPage}&page=${cfg.page}`
        : `https://api.github.com/user/repos?visibility=${cfg.visibility}&per_page=${cfg.perPage}&page=${cfg.page}`;
      const repos = (await callGithub(url)) as Array<Record<string, unknown>>;
      return {
        output: {
          repositories: repos.map((r) => ({
            id: r.id,
            name: r.name,
            fullName: r.full_name,
            private: r.private,
            htmlUrl: r.html_url,
            defaultBranch: r.default_branch,
            openIssuesCount: r.open_issues_count,
          })),
          count: Array.isArray(repos) ? repos.length : 0,
        },
        logs: [{ level: 'info', message: `Listed ${Array.isArray(repos) ? repos.length : 0} GitHub repositories`, timestamp: new Date().toISOString() }],
      };
    }

    case 'github_get_repository': {
      const cfg = GithubGetRepositoryConfigSchema.parse(rawConfig);
      const owner = resolveTemplateString(cfg.owner, scope).trim();
      const repo = resolveTemplateString(cfg.repo, scope).trim();
      const data = (await callGithub(`https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`)) as Record<string, unknown>;
      return {
        output: {
          id: data.id,
          name: data.name,
          fullName: data.full_name,
          description: data.description,
          private: data.private,
          htmlUrl: data.html_url,
          defaultBranch: data.default_branch,
          stargazersCount: data.stargazers_count,
          openIssuesCount: data.open_issues_count,
        },
        logs: [{ level: 'info', message: `Fetched repository ${owner}/${repo}`, timestamp: new Date().toISOString() }],
      };
    }

    case 'github_list_issues': {
      const cfg = GithubListIssuesConfigSchema.parse(rawConfig);
      const owner = resolveTemplateString(cfg.owner, scope).trim();
      const repo = resolveTemplateString(cfg.repo, scope).trim();
      const params = new URLSearchParams({
        state: cfg.state,
        per_page: String(cfg.perPage),
        page: String(cfg.page),
      });
      if (cfg.labels.trim()) params.set('labels', resolveTemplateString(cfg.labels, scope).trim());
      const items = (await callGithub(
        `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/issues?${params.toString()}`,
      )) as Array<Record<string, unknown>>;
      const issues = Array.isArray(items) ? items.filter((i) => !('pull_request' in i)) : [];
      return {
        output: {
          issues: issues.map((i) => ({
            id: i.id,
            number: i.number,
            title: i.title,
            state: i.state,
            author: (i.user as { login?: string } | null | undefined)?.login ?? null,
            created_at: i.created_at,
            html_url: i.html_url,
            htmlUrl: i.html_url,
            createdAt: i.created_at,
            labels: Array.isArray(i.labels) ? i.labels.map((l: { name?: string }) => l.name) : [],
          })),
          count: issues.length,
        },
        logs: [{ level: 'info', message: `Listed ${issues.length} issues from ${owner}/${repo}`, timestamp: new Date().toISOString() }],
      };
    }

    case 'github_create_issue': {
      const cfg = GithubCreateIssueConfigSchema.parse(rawConfig);
      const owner = resolveTemplateString(cfg.owner, scope).trim();
      const repo = resolveTemplateString(cfg.repo, scope).trim();
      const title = resolveTemplateString(cfg.title, scope).trim();
      if (!owner || !repo || !title) {
        throw new PermanentNodeError('github_create_issue requires owner, repo, and title.');
      }
      const bodyText = resolveTemplateString(cfg.body, scope);
      const labels = cfg.labels
        ? resolveTemplateString(cfg.labels, scope)
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
        : undefined;
      const created = (await callGithub(
        `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/issues`,
        'POST',
        { title, body: bodyText, ...(labels?.length ? { labels } : {}) },
        true,
      )) as Record<string, unknown>;
      return {
        output: {
          id: created.id,
          number: created.number,
          title: created.title,
          state: created.state,
          htmlUrl: created.html_url,
        },
        logs: [{ level: 'info', message: `Created GitHub issue #${String(created.number)} in ${owner}/${repo}`, timestamp: new Date().toISOString() }],
      };
    }

    case 'github_list_pull_requests': {
      const cfg = GithubListPullRequestsConfigSchema.parse(rawConfig);
      const owner = resolveTemplateString(cfg.owner, scope).trim();
      const repo = resolveTemplateString(cfg.repo, scope).trim();
      const prs = (await callGithub(
        `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls?state=${cfg.state}&per_page=${cfg.perPage}&page=${cfg.page}`,
      )) as Array<Record<string, unknown>>;
      return {
        output: {
          pullRequests: (Array.isArray(prs) ? prs : []).map((p) => ({
            id: p.id,
            number: p.number,
            title: p.title,
            state: p.state,
            htmlUrl: p.html_url,
            createdAt: p.created_at,
          })),
          count: Array.isArray(prs) ? prs.length : 0,
        },
        logs: [{ level: 'info', message: `Listed ${Array.isArray(prs) ? prs.length : 0} pull requests`, timestamp: new Date().toISOString() }],
      };
    }

    case 'github_get_pull_request': {
      const cfg = GithubGetPullRequestConfigSchema.parse(rawConfig);
      const owner = resolveTemplateString(cfg.owner, scope).trim();
      const repo = resolveTemplateString(cfg.repo, scope).trim();
      const pr = (await callGithub(
        `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls/${cfg.pullNumber}`,
      )) as Record<string, unknown>;
      return {
        output: {
          id: pr.id,
          number: pr.number,
          title: pr.title,
          state: pr.state,
          merged: pr.merged,
          htmlUrl: pr.html_url,
          body: pr.body,
        },
        logs: [{ level: 'info', message: `Fetched PR #${cfg.pullNumber} from ${owner}/${repo}`, timestamp: new Date().toISOString() }],
      };
    }

    case 'github_list_commits': {
      const cfg = GithubListCommitsConfigSchema.parse(rawConfig);
      const owner = resolveTemplateString(cfg.owner, scope).trim();
      const repo = resolveTemplateString(cfg.repo, scope).trim();
      const params = new URLSearchParams({
        per_page: String(cfg.perPage),
        page: String(cfg.page),
      });
      if (cfg.sha.trim()) params.set('sha', resolveTemplateString(cfg.sha, scope).trim());
      const commits = (await callGithub(
        `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/commits?${params.toString()}`,
      )) as Array<Record<string, unknown>>;
      return {
        output: {
          commits: (Array.isArray(commits) ? commits : []).map((c) => {
            const commitObj = (c.commit ?? {}) as { message?: string; author?: { name?: string; date?: string } };
            return {
              sha: c.sha,
              message: commitObj.message,
              author: commitObj.author?.name,
              date: commitObj.author?.date,
              htmlUrl: c.html_url,
            };
          }),
          count: Array.isArray(commits) ? commits.length : 0,
        },
        logs: [{ level: 'info', message: `Listed ${Array.isArray(commits) ? commits.length : 0} commits`, timestamp: new Date().toISOString() }],
      };
    }

    default:
      throw new PermanentNodeError(`Unsupported GitHub node type "${nodeType}".`);
  }
}
