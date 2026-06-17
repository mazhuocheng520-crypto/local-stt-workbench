import { useQuery } from "@tanstack/react-query";
import type { TranscriptSegment, TranscriptRevision } from "@local-stt/shared";
import {
  getFrequentTerms,
  getJob,
  getJobSegments,
  getObsidianConfig,
  listDictionaries,
  listJobPendingActions,
  listJobRevisions,
  listLlmProfiles,
  listProjectDictionaries,
  listProjectReferences,
  listProjectTerms,
  listPromptTemplates,
  listReferenceMaterials,
} from "@/lib/api";

const segmentBatchSize = 500;

type UseJobWorkspaceDataInput = {
  jobId: string | undefined;
  frequentThreshold: number;
  frequentAiFilterEnabled: boolean;
  frequentPanelOpen: boolean;
  onSegmentsLoadedCountChange?: (count: number) => void;
  isRevisionStreamActive?: () => boolean;
};

export function useJobWorkspaceData({
  jobId,
  frequentThreshold,
  frequentAiFilterEnabled,
  frequentPanelOpen,
  onSegmentsLoadedCountChange,
  isRevisionStreamActive,
}: UseJobWorkspaceDataInput) {
  const jobQuery = useQuery({
    queryKey: ["job", jobId],
    queryFn: () => getJob(jobId!),
    enabled: Boolean(jobId),
    refetchInterval: (query) => (query.state.data?.status === "running" ? 3000 : false),
  });

  const segmentsQuery = useQuery({
    queryKey: ["job", jobId, "segments"],
    queryFn: () => {
      onSegmentsLoadedCountChange?.(0);
      return jobQuery.data?.status === "succeeded"
        ? getJobSegmentsInBatches(jobId!, onSegmentsLoadedCountChange)
        : getJobSegments(jobId!);
    },
    enabled: Boolean(jobId) && Boolean(jobQuery.data),
  });

  const revisionsQuery = useQuery({
    queryKey: ["job", jobId, "revisions"],
    queryFn: () => listJobRevisions(jobId!),
    enabled: Boolean(jobId),
    refetchInterval: (query) =>
      isRevisionStreamActive?.()
        ? false
        : query.state.data?.some((revision) => revision.status === "pending" || revision.status === "running")
          ? 2000
          : false,
  });

  const pendingActionsQuery = useQuery({
    queryKey: ["job", jobId, "pending-actions"],
    queryFn: () => listJobPendingActions(jobId!),
    enabled: Boolean(jobId),
  });

  const frequentTermsQuery = useQuery({
    queryKey: ["job", jobId, "frequent-terms", frequentThreshold, frequentAiFilterEnabled],
    queryFn: () => getFrequentTerms(jobId!, frequentThreshold, { aiFilter: frequentAiFilterEnabled }),
    enabled: Boolean(jobId) && jobQuery.data?.status === "succeeded" && frequentPanelOpen,
  });

  const projectTermsQuery = useQuery({
    queryKey: ["project", jobQuery.data?.projectId, "terms", "marks"],
    queryFn: () => listProjectTerms(jobQuery.data!.projectId!, { enabled: true, size: 1000 }),
    enabled: Boolean(jobQuery.data?.projectId) && jobQuery.data?.status === "succeeded",
  });

  const professionalDictionariesQuery = useQuery({
    queryKey: ["dictionaries", "professional", "job"],
    queryFn: () => listDictionaries({ scope: "global", kind: "professional" }),
    enabled: jobQuery.data?.status === "succeeded",
  });

  const commonDictionariesQuery = useQuery({
    queryKey: ["dictionaries", "common", "job"],
    queryFn: () => listDictionaries({ scope: "global", kind: "common" }),
    enabled: jobQuery.data?.status === "succeeded",
  });

  const projectDictionariesQuery = useQuery({
    queryKey: ["project", jobQuery.data?.projectId, "dictionaries"],
    queryFn: () => listProjectDictionaries(jobQuery.data!.projectId!),
    enabled: Boolean(jobQuery.data?.projectId) && jobQuery.data?.status === "succeeded",
  });

  const referenceMaterialsQuery = useQuery({
    queryKey: ["reference-materials", "job"],
    queryFn: () => listReferenceMaterials(),
    enabled: jobQuery.data?.status === "succeeded",
  });

  const projectReferencesQuery = useQuery({
    queryKey: ["project", jobQuery.data?.projectId, "references"],
    queryFn: () => listProjectReferences(jobQuery.data!.projectId!),
    enabled: Boolean(jobQuery.data?.projectId) && jobQuery.data?.status === "succeeded",
  });

  const promptTemplatesQuery = useQuery({
    queryKey: ["prompt-templates"],
    queryFn: listPromptTemplates,
    enabled: jobQuery.data?.status === "succeeded",
  });

  const llmProfilesQuery = useQuery({
    queryKey: ["llm-profiles"],
    queryFn: listLlmProfiles,
    enabled: jobQuery.data?.status === "succeeded",
  });

  const obsidianConfigQuery = useQuery({
    queryKey: ["obsidian-config"],
    queryFn: getObsidianConfig,
    enabled: jobQuery.data?.status === "succeeded",
  });

  return {
    jobQuery,
    segmentsQuery,
    revisionsQuery,
    pendingActionsQuery,
    frequentTermsQuery,
    projectTermsQuery,
    professionalDictionariesQuery,
    commonDictionariesQuery,
    projectDictionariesQuery,
    referenceMaterialsQuery,
    projectReferencesQuery,
    promptTemplatesQuery,
    llmProfilesQuery,
    obsidianConfigQuery,
  };
}

async function getJobSegmentsInBatches(jobId: string, onProgress?: (loadedCount: number) => void) {
  const loaded: TranscriptSegment[] = [];
  let cursor: number | undefined;

  for (;;) {
    const batch = await getJobSegments(jobId, { cursor, limit: segmentBatchSize });
    loaded.push(...batch);
    onProgress?.(loaded.length);

    if (batch.length < segmentBatchSize) {
      return loaded;
    }

    const lastSegment = batch[batch.length - 1];
    if (!lastSegment || lastSegment.idx === cursor) {
      return loaded;
    }
    cursor = lastSegment.idx;
  }
}

export function hasRunningRevision(revisions: TranscriptRevision[]) {
  return revisions.some((revision) => revision.status === "pending" || revision.status === "running");
}
