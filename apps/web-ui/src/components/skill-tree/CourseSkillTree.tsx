import { useMemo, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Background,
  Controls,
  MarkerType,
  MiniMap,
  ReactFlow,
  type Connection,
  type Edge,
  type NodeTypes,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import {
  MASTERY_STATES,
  type ConceptEdgeDto,
  type ConceptNodeDto,
  type MasteryState,
} from '@aristotle/shared';
import { Plus, RefreshCw } from 'lucide-react';
import {
  apiClient,
  type ConceptDetailResponse,
  type CreateConceptRequest,
  type Lecture,
  type MaterialAsset,
} from '../../lib/api-client.js';
import { ConceptInspectorDrawer } from './ConceptInspectorDrawer.js';
import {
  ConceptNodeCard,
  MASTERY_VISUAL_META,
  type ConceptFlowNode,
} from './ConceptNodeCard.js';
import {
  CONCEPT_NODE_HEIGHT,
  CONCEPT_NODE_WIDTH,
  computeSkillTreeLayout,
  isConceptDueForRefresh,
} from './layout.js';

const NODE_TYPES: NodeTypes = {
  concept: ConceptNodeCard,
};

type SkillTreeFilter = 'All' | 'NeedsRefresh' | MasteryState;

export interface CourseSkillTreeProps {
  courseId: string;
  lectures?: Lecture[];
  assets?: MaterialAsset[];
  /** Controlled/test mode: pass graph nodes directly instead of fetching via TanStack Query. */
  nodes?: ConceptNodeDto[];
  edges?: ConceptEdgeDto[];
  conceptDetailsById?: Record<string, ConceptDetailResponse>;
  /** Optional deterministic timestamp for testing decay halos. */
  nowIso?: string;
  studyPending?: boolean;
  onStudyConcept: (concept: ConceptNodeDto) => void;
  onCreateConcept?: (input: CreateConceptRequest) => Promise<void> | void;
  onAddEdge?: (prerequisiteId: string, dependentId: string) => Promise<void> | void;
  onRemoveEdge?: (prerequisiteId: string, dependentId: string) => Promise<void> | void;
}

interface CourseSkillTreeViewProps {
  nodes: ConceptNodeDto[];
  edges: ConceptEdgeDto[];
  lectures: Lecture[];
  assets: MaterialAsset[];
  loadingGraph?: boolean;
  selectedConceptId: string | null;
  onSelectConcept: (id: string | null) => void;
  selectedDetail: ConceptDetailResponse | null;
  loadingDetail?: boolean;
  nowMs: number;
  studyPending?: boolean;
  onStudyConcept: (concept: ConceptNodeDto) => void;
  onCreateConcept?: (input: CreateConceptRequest) => Promise<void> | void;
  onAddEdge?: (prerequisiteId: string, dependentId: string) => Promise<void> | void;
  onRemoveEdge?: (prerequisiteId: string, dependentId: string) => Promise<void> | void;
}

function CourseSkillTreeView({
  nodes,
  edges,
  lectures,
  assets,
  loadingGraph = false,
  selectedConceptId,
  onSelectConcept,
  selectedDetail,
  loadingDetail = false,
  nowMs,
  studyPending = false,
  onStudyConcept,
  onCreateConcept,
  onAddEdge,
  onRemoveEdge,
}: CourseSkillTreeViewProps) {
  const [activeFilter, setActiveFilter] = useState<SkillTreeFilter>('All');
  const [showAddForm, setShowAddForm] = useState(false);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [createPending, setCreatePending] = useState(false);

  // Add Concept inline form fields
  const [title, setTitle] = useState('');
  const [lectureId, setLectureId] = useState('');
  const [summary, setSummary] = useState('');
  const [sourceAssetId, setSourceAssetId] = useState('');
  const [sourcePageStart, setSourcePageStart] = useState('');
  const [sourcePageEnd, setSourcePageEnd] = useState('');
  const [prerequisiteId, setPrerequisiteId] = useState('');

  const lectureWeekById = useMemo(() => {
    const map: Record<string, number> = {};
    for (const lec of lectures) {
      map[lec.id] = lec.weekNumber;
    }
    return map;
  }, [lectures]);

  const counts = useMemo(() => {
    const byState: Record<MasteryState, number> = {
      Untouched: 0,
      Exposed: 0,
      Shaky: 0,
      Solid: 0,
      ExamReady: 0,
    };
    let needsRefreshCount = 0;
    for (const node of nodes) {
      byState[node.masteryState] = (byState[node.masteryState] ?? 0) + 1;
      if (isConceptDueForRefresh(node, nowMs)) {
        needsRefreshCount += 1;
      }
    }
    return { byState, needsRefreshCount };
  }, [nodes, nowMs]);

  const filteredNodes = useMemo(() => {
    if (activeFilter === 'All') return nodes;
    if (activeFilter === 'NeedsRefresh') {
      return nodes.filter((n) => isConceptDueForRefresh(n, nowMs));
    }
    return nodes.filter((n) => n.masteryState === activeFilter);
  }, [nodes, activeFilter, nowMs]);

  const filteredNodeIdSet = useMemo(
    () => new Set(filteredNodes.map((n) => n.id)),
    [filteredNodes]
  );

  const filteredEdges = useMemo(
    () =>
      edges.filter(
        (e) => filteredNodeIdSet.has(e.prerequisiteId) && filteredNodeIdSet.has(e.dependentId)
      ),
    [edges, filteredNodeIdSet]
  );

  const layout = useMemo(
    () => computeSkillTreeLayout(filteredNodes, filteredEdges, lectureWeekById),
    [filteredNodes, filteredEdges, lectureWeekById]
  );

  const flowNodes: ConceptFlowNode[] = useMemo(
    () =>
      filteredNodes.map((concept) => ({
        id: concept.id,
        type: 'concept',
        position: layout.positions[concept.id] ?? { x: 24, y: 24 },
        width: CONCEPT_NODE_WIDTH,
        height: CONCEPT_NODE_HEIGHT,
        selected: concept.id === selectedConceptId,
        data: {
          concept,
          weekNumber:
            concept.lectureId && lectureWeekById[concept.lectureId] !== undefined
              ? lectureWeekById[concept.lectureId]
              : null,
          needsRefresh: isConceptDueForRefresh(concept, nowMs),
          selected: concept.id === selectedConceptId,
        },
      })),
    [filteredNodes, layout.positions, lectureWeekById, nowMs, selectedConceptId]
  );

  const flowEdges: Edge[] = useMemo(
    () =>
      filteredEdges.map((edge) => ({
        id: `${edge.prerequisiteId}->${edge.dependentId}`,
        source: edge.prerequisiteId,
        target: edge.dependentId,
        type: 'smoothstep',
        markerEnd: {
          type: MarkerType.ArrowClosed,
          width: 16,
          height: 16,
        },
        style: {
          strokeWidth: 1.75,
        },
      })),
    [filteredEdges]
  );

  const handleConnect = async (connection: Connection) => {
    if (!connection.source || !connection.target || !onAddEdge) return;
    setBannerError(null);
    try {
      await onAddEdge(connection.source, connection.target);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Could not add prerequisite edge.');
    }
  };

  const handleAddConcept = async (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !onCreateConcept) return;
    setBannerError(null);
    setCreatePending(true);
    try {
      const parsedStart = sourcePageStart ? Number.parseInt(sourcePageStart, 10) : null;
      const parsedEnd = sourcePageEnd ? Number.parseInt(sourcePageEnd, 10) : null;
      await onCreateConcept({
        title: title.trim(),
        lectureId: lectureId || null,
        summary: summary.trim() || undefined,
        sourceAssetId: sourceAssetId || null,
        sourcePageStart: parsedStart && parsedStart > 0 ? parsedStart : null,
        sourcePageEnd: parsedEnd && parsedEnd > 0 ? parsedEnd : null,
        prerequisiteIds: prerequisiteId ? [prerequisiteId] : undefined,
      });
      setTitle('');
      setLectureId('');
      setSummary('');
      setSourceAssetId('');
      setSourcePageStart('');
      setSourcePageEnd('');
      setPrerequisiteId('');
      setShowAddForm(false);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Could not create concept.');
    } finally {
      setCreatePending(false);
    }
  };

  const selectedConceptNode = useMemo(
    () => nodes.find((n) => n.id === selectedConceptId) ?? null,
    [nodes, selectedConceptId]
  );

  const selectedNeedsRefresh = selectedConceptNode
    ? isConceptDueForRefresh(selectedConceptNode, nowMs)
    : false;

  const filterOptions: Array<{ id: SkillTreeFilter; label: string; count: number }> = [
    { id: 'All', label: 'All', count: nodes.length },
    { id: 'NeedsRefresh', label: 'Needs Refresh', count: counts.needsRefreshCount },
    ...MASTERY_STATES.map((st) => ({
      id: st as SkillTreeFilter,
      label: MASTERY_VISUAL_META[st].label,
      count: counts.byState[st],
    })),
  ];

  return (
    <div className="space-y-4">
      {/* Top Bar: Mastery Summary + Legend + Filters + Add Concept */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-semibold" style={{ color: 'var(--ink-primary)' }}>
              {nodes.length} {nodes.length === 1 ? 'Concept' : 'Concepts'}
            </span>
            <span style={{ color: 'var(--ink-muted)' }}>·</span>
            <span style={{ color: 'var(--mastery-solid)' }}>
              {counts.byState.Solid + counts.byState.ExamReady} Solid / Exam-Ready
            </span>
            {counts.needsRefreshCount > 0 && (
              <>
                <span style={{ color: 'var(--ink-muted)' }}>·</span>
                <span
                  className="inline-flex items-center gap-1 font-medium"
                  style={{ color: 'var(--accent-amber)' }}
                >
                  <RefreshCw className="w-3 h-3" aria-hidden />
                  {counts.needsRefreshCount} due for refresh
                </span>
              </>
            )}
          </div>

          {onCreateConcept && (
            <button
              type="button"
              onClick={() => setShowAddForm((prev) => !prev)}
              className="desk-btn-primary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden />
              {showAddForm ? 'Cancel' : 'Add Concept'}
            </button>
          )}
        </div>

        {/* 5-State Colorblind-Safe Legend */}
        <div
          aria-label="Mastery state legend"
          className="flex flex-wrap items-center gap-3 text-[11px]"
        >
          {MASTERY_STATES.map((state) => {
            const meta = MASTERY_VISUAL_META[state];
            const Icon = meta.icon;
            return (
              <span
                key={state}
                className="inline-flex items-center gap-1"
                style={{ color: meta.colorVar }}
              >
                <Icon className="w-3.5 h-3.5" aria-hidden />
                <span style={{ color: 'var(--ink-secondary)' }}>{meta.label}</span>
              </span>
            );
          })}
          <span
            className="inline-flex items-center gap-1"
            style={{ color: 'var(--accent-amber)' }}
          >
            <span
              className="w-2.5 h-2.5 rounded-full inline-block"
              style={{
                border: '2px solid var(--accent-amber)',
              }}
              aria-hidden
            />
            <span style={{ color: 'var(--ink-secondary)' }}>Decay Halo (Needs Refresh)</span>
          </span>
        </div>

        {/* Filter Buttons */}
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter concepts">
          {filterOptions.map((opt) => {
            const active = activeFilter === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                aria-pressed={active}
                onClick={() => setActiveFilter(opt.id)}
                className="px-2.5 py-1 rounded-lg text-xs font-medium cursor-pointer transition-colors"
                style={{
                  backgroundColor: active ? 'var(--accent-indigo-soft)' : 'var(--bg-pane-elevated)',
                  color: active ? 'var(--accent-indigo)' : 'var(--ink-secondary)',
                  border: active
                    ? '1px solid var(--accent-indigo)'
                    : '1px solid var(--border-subtle)',
                }}
              >
                {opt.label} ({opt.count})
              </button>
            );
          })}
        </div>
      </div>

      {/* Add Concept Form */}
      {showAddForm && onCreateConcept && (
        <form
          onSubmit={handleAddConcept}
          className="desk-pane-subtle p-4 grid grid-cols-1 sm:grid-cols-12 gap-2.5"
        >
          <input
            aria-label="Concept title"
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g. Structural Induction"
            className="desk-input sm:col-span-5"
            required
          />
          <select
            aria-label="Concept lecture"
            value={lectureId}
            onChange={(e) => setLectureId(e.target.value)}
            className="desk-input sm:col-span-4"
          >
            <option value="">No lecture linked</option>
            {lectures.map((lec) => (
              <option key={lec.id} value={lec.id}>
                Week {lec.weekNumber}: {lec.title}
              </option>
            ))}
          </select>
          <select
            aria-label="Initial prerequisite"
            value={prerequisiteId}
            onChange={(e) => setPrerequisiteId(e.target.value)}
            className="desk-input sm:col-span-3"
          >
            <option value="">No prerequisite</option>
            {nodes.map((node) => (
              <option key={node.id} value={node.id}>
                After: {node.title}
              </option>
            ))}
          </select>

          <input
            aria-label="Concept summary"
            type="text"
            value={summary}
            onChange={(e) => setSummary(e.target.value)}
            placeholder="Optional short intuition or definition summary"
            className="desk-input sm:col-span-5"
          />
          <select
            aria-label="Slide asset"
            value={sourceAssetId}
            onChange={(e) => setSourceAssetId(e.target.value)}
            className="desk-input sm:col-span-3"
          >
            <option value="">Slide PDF (optional)</option>
            {assets.map((asset) => (
              <option key={asset.id} value={asset.id}>
                {asset.originalFilename}
              </option>
            ))}
          </select>
          <input
            aria-label="Slide start page"
            type="number"
            min={1}
            value={sourcePageStart}
            onChange={(e) => setSourcePageStart(e.target.value)}
            placeholder="p. start"
            className="desk-input sm:col-span-1"
          />
          <input
            aria-label="Slide end page"
            type="number"
            min={1}
            value={sourcePageEnd}
            onChange={(e) => setSourcePageEnd(e.target.value)}
            placeholder="p. end"
            className="desk-input sm:col-span-1"
          />
          <button
            type="submit"
            disabled={createPending || !title.trim()}
            className="desk-btn-primary sm:col-span-2 px-3 py-2 text-xs cursor-pointer"
          >
            {createPending ? 'Saving...' : 'Save Concept'}
          </button>
        </form>
      )}

      {/* Calm Amber Error Banner */}
      {bannerError && (
        <div
          role="alert"
          className="rounded-xl px-4 py-2.5 text-xs"
          style={{
            backgroundColor: 'var(--accent-amber-soft)',
            color: 'var(--accent-amber)',
            border: '1px solid color-mix(in srgb, var(--accent-amber) 35%, transparent)',
          }}
        >
          {bannerError}
        </div>
      )}

      {/* Main Graph + Side Inspector */}
      {loadingGraph ? (
        <div className="desk-pane-subtle p-8 text-xs" style={{ color: 'var(--ink-muted)' }}>
          Loading course skill tree...
        </div>
      ) : nodes.length === 0 ? (
        <div className="desk-pane-subtle p-8 text-center space-y-2">
          <p className="text-sm font-medium">No concepts mapped for this course yet.</p>
          <p className="text-xs max-w-md mx-auto" style={{ color: 'var(--ink-muted)' }}>
            Add your first concept node above or launch a Lecture Learning session so Aristotle can map your lectures into a visual mastery tree.
          </p>
        </div>
      ) : (
        <div
          className={
            selectedConceptId
              ? 'grid grid-cols-1 lg:grid-cols-[1fr_360px] gap-4 items-start'
              : 'block'
          }
        >
          <div
            className="rounded-xl overflow-hidden min-h-[460px] h-[520px] w-full"
            style={{
              backgroundColor: 'var(--bg-canvas)',
              border: '1px solid var(--border-subtle)',
            }}
          >
            {filteredNodes.length === 0 ? (
              <div
                className="h-full flex items-center justify-center p-6 text-xs"
                style={{ color: 'var(--ink-muted)' }}
              >
                No concepts match the current filter.
              </div>
            ) : (
              <ReactFlow
                className="aristotle-skill-tree-flow"
                nodes={flowNodes}
                edges={flowEdges}
                nodeTypes={NODE_TYPES}
                nodesDraggable={false}
                fitView
                minZoom={0.35}
                maxZoom={1.6}
                onNodeClick={(_, node) => onSelectConcept(node.id)}
                onConnect={(conn) => void handleConnect(conn)}
                proOptions={{ hideAttribution: true }}
              >
                <Background gap={20} size={1} />
                <Controls showInteractive={false} />
                <MiniMap
                  pannable
                  zoomable
                  nodeColor={(node) => {
                    const st = (node.data as { concept?: ConceptNodeDto })?.concept?.masteryState;
                    return st ? MASTERY_VISUAL_META[st].colorVar : 'var(--mastery-untouched)';
                  }}
                />
              </ReactFlow>
            )}
          </div>

          {selectedConceptId && (
            <ConceptInspectorDrawer
              key={selectedConceptId}
              detail={selectedDetail}
              loading={loadingDetail}
              needsRefresh={selectedNeedsRefresh}
              allConcepts={nodes}
              studyPending={studyPending}
              edgeError={bannerError}
              onClose={() => onSelectConcept(null)}
              onSelectConcept={(id) => onSelectConcept(id)}
              onStudyConcept={onStudyConcept}
              onAddEdge={onAddEdge}
              onRemoveEdge={onRemoveEdge}
            />
          )}
        </div>
      )}
    </div>
  );
}

function LiveCourseSkillTree({
  courseId,
  lectures = [],
  assets = [],
  nowIso,
  studyPending,
  onStudyConcept,
}: Omit<CourseSkillTreeProps, 'nodes' | 'edges' | 'conceptDetailsById'>) {
  const queryClient = useQueryClient();
  const [selectedConceptId, setSelectedConceptId] = useState<string | null>(null);

  const graphQuery = useQuery({
    queryKey: ['course-concepts', courseId],
    queryFn: () => apiClient.getConceptGraph(courseId),
    enabled: Boolean(courseId),
  });

  const detailQuery = useQuery({
    queryKey: ['concept-detail', selectedConceptId],
    queryFn: () => apiClient.getConceptDetails(selectedConceptId!),
    enabled: Boolean(selectedConceptId),
  });

  const createConceptMutation = useMutation({
    mutationFn: (input: CreateConceptRequest) => apiClient.createConcept(courseId, input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['course-concepts', courseId] });
      void queryClient.invalidateQueries({ queryKey: ['course-pass-risk', courseId] });
    },
  });

  const addEdgeMutation = useMutation({
    mutationFn: ({ prerequisiteId, dependentId }: { prerequisiteId: string; dependentId: string }) =>
      apiClient.addConceptEdge(courseId, { prerequisiteId, dependentId }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['course-concepts', courseId] });
      if (selectedConceptId) {
        void queryClient.invalidateQueries({ queryKey: ['concept-detail', selectedConceptId] });
      }
    },
  });

  const removeEdgeMutation = useMutation({
    mutationFn: ({ prerequisiteId, dependentId }: { prerequisiteId: string; dependentId: string }) =>
      apiClient.removeConceptEdge(courseId, { prerequisiteId, dependentId }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['course-concepts', courseId] });
      if (selectedConceptId) {
        void queryClient.invalidateQueries({ queryKey: ['concept-detail', selectedConceptId] });
      }
    },
  });

  const nowMs = nowIso ? Date.parse(nowIso) : Date.now();

  return (
    <CourseSkillTreeView
      nodes={graphQuery.data?.nodes ?? []}
      edges={graphQuery.data?.edges ?? []}
      lectures={lectures}
      assets={assets}
      loadingGraph={graphQuery.isLoading}
      selectedConceptId={selectedConceptId}
      onSelectConcept={setSelectedConceptId}
      selectedDetail={detailQuery.data ?? null}
      loadingDetail={detailQuery.isLoading}
      nowMs={Number.isNaN(nowMs) ? Date.now() : nowMs}
      studyPending={studyPending}
      onStudyConcept={onStudyConcept}
      onCreateConcept={async (input) => {
        await createConceptMutation.mutateAsync(input);
      }}
      onAddEdge={async (prerequisiteId, dependentId) => {
        await addEdgeMutation.mutateAsync({ prerequisiteId, dependentId });
      }}
      onRemoveEdge={async (prerequisiteId, dependentId) => {
        await removeEdgeMutation.mutateAsync({ prerequisiteId, dependentId });
      }}
    />
  );
}

export function CourseSkillTree(props: CourseSkillTreeProps) {
  const [selectedConceptId, setSelectedConceptId] = useState<string | null>(null);

  if (props.nodes === undefined) {
    return (
      <LiveCourseSkillTree
        courseId={props.courseId}
        lectures={props.lectures}
        assets={props.assets}
        nowIso={props.nowIso}
        studyPending={props.studyPending}
        onStudyConcept={props.onStudyConcept}
      />
    );
  }

  const nodes = props.nodes;
  const edges = props.edges ?? [];
  const lectures = props.lectures ?? [];
  const assets = props.assets ?? [];
  const parsedNow = props.nowIso ? Date.parse(props.nowIso) : Date.now();
  const nowMs = Number.isNaN(parsedNow) ? Date.now() : parsedNow;

  const selectedDetail: ConceptDetailResponse | null = useMemo(() => {
    if (!selectedConceptId) return null;
    if (props.conceptDetailsById?.[selectedConceptId]) {
      return props.conceptDetailsById[selectedConceptId];
    }
    const concept = nodes.find((n) => n.id === selectedConceptId);
    if (!concept) return null;
    const nodeById = new Map(nodes.map((n) => [n.id, n]));
    return {
      concept,
      lecture: lectures.find((l) => l.id === concept.lectureId) ?? null,
      sourceAsset: assets.find((a) => a.id === concept.sourceAssetId) ?? null,
      masteryChecks: [],
      ahaEntries: [],
      prerequisites: edges
        .filter((e) => e.dependentId === concept.id)
        .map((e) => nodeById.get(e.prerequisiteId))
        .filter((n): n is ConceptNodeDto => Boolean(n)),
      dependents: edges
        .filter((e) => e.prerequisiteId === concept.id)
        .map((e) => nodeById.get(e.dependentId))
        .filter((n): n is ConceptNodeDto => Boolean(n)),
    };
  }, [selectedConceptId, props.conceptDetailsById, nodes, edges, lectures, assets]);

  return (
    <CourseSkillTreeView
      nodes={nodes}
      edges={edges}
      lectures={lectures}
      assets={assets}
      selectedConceptId={selectedConceptId}
      onSelectConcept={setSelectedConceptId}
      selectedDetail={selectedDetail}
      nowMs={nowMs}
      studyPending={props.studyPending}
      onStudyConcept={props.onStudyConcept}
      onCreateConcept={props.onCreateConcept}
      onAddEdge={props.onAddEdge}
      onRemoveEdge={props.onRemoveEdge}
    />
  );
}
