'use client';

import dynamic from 'next/dynamic';
import { useParams } from 'next/navigation';

const WorkflowEditor = dynamic(
  () => import('@/components/editor/workflow-editor').then((m) => m.WorkflowEditor),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-[calc(100vh-3.5rem)] items-center justify-center text-xs text-[var(--text-muted)]">
        Initializing visual workflow editor...
      </div>
    ),
  },
);

export default function WorkflowEditorPage() {
  const params = useParams<{ id: string }>();
  return <WorkflowEditor workflowId={params.id} />;
}
