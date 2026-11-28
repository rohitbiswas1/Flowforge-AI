import type { WorkflowEdge, WorkflowNode } from '@flowforge/shared';

export interface GraphSnapshot {
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
}

export interface EditorHistoryState {
  past: GraphSnapshot[];
  present: GraphSnapshot;
  future: GraphSnapshot[];
  maxSize: number;
}

export function createHistoryState(
  initial: GraphSnapshot,
  maxSize = 50,
): EditorHistoryState {
  return {
    past: [],
    present: structuredClone(initial),
    future: [],
    maxSize,
  };
}

export function pushHistoryState(
  state: EditorHistoryState,
  next: GraphSnapshot,
): EditorHistoryState {
  const nextPast = [...state.past, state.present];
  if (nextPast.length > state.maxSize) {
    nextPast.shift();
  }
  return {
    ...state,
    past: nextPast,
    present: structuredClone(next),
    future: [],
  };
}

export function undoHistoryState(state: EditorHistoryState): EditorHistoryState {
  if (state.past.length === 0) return state;
  const previous = state.past[state.past.length - 1]!;
  return {
    ...state,
    past: state.past.slice(0, -1),
    present: previous,
    future: [state.present, ...state.future].slice(0, state.maxSize),
  };
}

export function redoHistoryState(state: EditorHistoryState): EditorHistoryState {
  if (state.future.length === 0) return state;
  const next = state.future[0]!;
  return {
    ...state,
    past: [...state.past, state.present].slice(-state.maxSize),
    present: next,
    future: state.future.slice(1),
  };
}

export function cloneSelectionForPaste(
  selectedNodes: WorkflowNode[],
  allEdges: WorkflowEdge[],
  offset = { x: 40, y: 40 },
  idGenerator: () => string = () =>
    typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10),
): { nodes: WorkflowNode[]; edges: WorkflowEdge[] } {
  const idMap = new Map<string, string>();
  const newNodes: WorkflowNode[] = selectedNodes.map((node) => {
    const newId = `node_${idGenerator()}`;
    idMap.set(node.id, newId);
    return {
      ...structuredClone(node),
      id: newId,
      label: `${node.label} (Copy)`,
      position: {
        x: node.position.x + offset.x,
        y: node.position.y + offset.y,
      },
    };
  });

  const newEdges: WorkflowEdge[] = allEdges
    .filter((e) => idMap.has(e.source) && idMap.has(e.target))
    .map((e) => ({
      ...structuredClone(e),
      id: `edge_${idGenerator()}`,
      source: idMap.get(e.source)!,
      target: idMap.get(e.target)!,
    }));

  return { nodes: newNodes, edges: newEdges };
}
