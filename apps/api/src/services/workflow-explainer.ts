import { getNodeDefinition, type WorkflowGraph } from '@flowforge/shared';

export interface WorkflowExplanationReport {
  language: 'en' | 'hi' | 'bn';
  summary: string;
  steps: Array<{
    nodeId: string;
    label: string;
    nodeType: string;
    description: string;
  }>;
  costEstimate: {
    complexity: 'low' | 'medium' | 'high';
    estimatedApiRequests: number;
    estimatedAiTokens: {
      inputTokens: number;
      outputTokens: number;
      totalTokens: number;
    };
    estimatedCostUsd: number;
    isEstimate: true;
    unavailablePricingProviders: string[];
    note: string;
  };
}

export function explainAndEstimateWorkflow(
  graph: WorkflowGraph,
  language: 'en' | 'hi' | 'bn' = 'en',
): WorkflowExplanationReport {
  const nodes = graph.nodes ?? [];
  const triggers = nodes.filter((n) => n.category === 'trigger');
  const aiNodes = nodes.filter((n) => n.type === 'ai_text_processor');
  const externalNodes = nodes.filter(
    (n) =>
      n.type === 'http_request' ||
      n.type.startsWith('github_') ||
      n.type.startsWith('google_sheets_') ||
      n.type.startsWith('gmail_') ||
      n.type.startsWith('telegram_'),
  );
  const generatorNodes = nodes.filter((n) => n.type === 'data_generator');
  const maxGeneratedRecords = generatorNodes.reduce(
    (max, n) => Math.max(max, Number((n.config as Record<string, unknown>)?.recordCount ?? 0) || 0),
    0,
  );

  let inputTokens = 0;
  let outputTokens = 0;
  for (const n of aiNodes) {
    const cfg = (n.config ?? {}) as Record<string, unknown>;
    const promptLen = String(cfg.prompt ?? '').length;
    inputTokens += Math.max(150, Math.round(promptLen / 4) + 200);
    outputTokens += Math.min(2048, Number(cfg.maxOutputTokens ?? 1024) || 1024);
  }
  const totalTokens = inputTokens + outputTokens;

  const estimatedApiRequests = externalNodes.length + aiNodes.length;
  const unavailablePricingProviders: string[] = [];
  if (externalNodes.some((n) => n.type === 'http_request')) {
    unavailablePricingProviders.push('http_api (custom endpoint pricing unavailable)');
  }

  const estimatedCostUsd = Number(
    ((inputTokens * 0.1 + outputTokens * 0.4) / 1_000_000).toFixed(6),
  );

  const complexity: 'low' | 'medium' | 'high' =
    nodes.length >= 8 || maxGeneratedRecords >= 1000 || aiNodes.length >= 2
      ? 'high'
      : nodes.length >= 4 || maxGeneratedRecords >= 100 || aiNodes.length >= 1
        ? 'medium'
        : 'low';

  const triggerDesc = triggers.map((t) => t.label).join(', ') || 'Manual / Trigger';
  const summaryByLang: Record<'en' | 'hi' | 'bn', string> = {
    en: `Workflow "${graph.name}" starts from ${triggerDesc}, executes ${nodes.length} node(s) across ${graph.edges.length} connection(s), and makes approximately ${estimatedApiRequests} external/AI request(s) per run.`,
    hi: `वर्कफ़्लो "${graph.name}" (${triggerDesc}) से शुरू होता है, ${nodes.length} नोड्स और ${graph.edges.length} कनेक्शन चलाता है, और प्रति रन लगभग ${estimatedApiRequests} बाहरी/AI अनुरोध करता है।`,
    bn: `"${graph.name}" ওয়ার্কফ্লোটি ${triggerDesc} থেকে শুরু হয়, ${nodes.length}টি নোড ও ${graph.edges.length}টি সংযোগ চালায় এবং প্রতি রানে আনুমানিক ${estimatedApiRequests}টি বাহ্যিক/AI অনুরোধ করে।`,
  };

  const stepVerbByLang: Record<'en' | 'hi' | 'bn', { uses: string }> = {
    en: { uses: 'Executes' },
    hi: { uses: 'चलाता है' },
    bn: { uses: 'চালায়' },
  };

  const steps = nodes.map((n) => {
    const def = getNodeDefinition(n.type);
    return {
      nodeId: n.id,
      label: n.label,
      nodeType: n.type,
      description: `${stepVerbByLang[language].uses} ${def?.name ?? n.type}: ${def?.description ?? ''}`,
    };
  });

  return {
    language,
    summary: summaryByLang[language],
    steps,
    costEstimate: {
      complexity,
      estimatedApiRequests,
      estimatedAiTokens: {
        inputTokens,
        outputTokens,
        totalTokens,
      },
      estimatedCostUsd,
      isEstimate: true,
      unavailablePricingProviders,
      note:
        aiNodes.length > 0
          ? 'Estimated Gemini API cost only (blended Flash rate). Google Sheets, GitHub, Gmail, and Telegram APIs are free within provider quotas.'
          : 'No AI nodes detected. Provider APIs (GitHub, Google Sheets, Gmail, Telegram) have $0 direct token cost within standard quotas.',
    },
  };
}
