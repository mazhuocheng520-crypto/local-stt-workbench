import type { TranscriptJobStatus, TranscriptRevisionStatus } from "@local-stt/shared";

export type WorkbenchProgressStepId = "transcription" | "precheck" | "revision";
export type WorkbenchProgressStepStatus = "done" | "current" | "pending";

export type WorkbenchProgressStep = {
  id: WorkbenchProgressStepId;
  label: string;
  status: WorkbenchProgressStepStatus;
  action: "none" | "run_precheck" | "open_pending" | "start_revision";
};

export function deriveWorkbenchProgress(input: {
  jobStatus: TranscriptJobStatus;
  precheckStatus: TranscriptRevisionStatus | null;
  precheckBusy: boolean;
  pendingDoubtCount: number;
  pendingFrequentCount: number;
  hasSucceededRevision: boolean;
}) {
  const transcriptionDone = input.jobStatus === "succeeded";
  const pendingPrecheckCount = input.pendingDoubtCount + input.pendingFrequentCount;
  const precheckDone = Boolean(input.precheckStatus === "succeeded" && pendingPrecheckCount === 0);
  const revisionDone = input.hasSucceededRevision;

  const precheckAction =
    input.precheckBusy || input.precheckStatus !== "succeeded"
      ? "run_precheck"
      : pendingPrecheckCount > 0
        ? "open_pending"
        : "none";

  return {
    visible: transcriptionDone,
    pendingPrecheckCount,
    steps: [
      {
        id: "transcription",
        label: "转写完成",
        status: transcriptionDone ? "done" : "current",
        action: "none",
      },
      {
        id: "precheck",
        label: "名词核对",
        status: precheckDone ? "done" : transcriptionDone ? "current" : "pending",
        action: precheckDone ? "none" : precheckAction,
      },
      {
        id: "revision",
        label: "整理改写",
        status: revisionDone ? "done" : precheckDone ? "current" : "pending",
        action: revisionDone ? "none" : precheckDone ? "start_revision" : "none",
      },
    ] satisfies WorkbenchProgressStep[],
  };
}

export function cleanChapterTitle(title: string) {
  return title.replace(/^#{1,6}\s*/, "").trim() || "未命名章节";
}

export function formatOverviewParagraphs(overview: string) {
  const paragraphs = sanitizeSummaryOverview(overview)
    .split(/\n{2,}|\r?\n/)
    .map((item) => item.trim())
    .filter(Boolean);
  return paragraphs.length > 0 ? paragraphs : [overview.trim()].filter(Boolean);
}

function sanitizeSummaryOverview(overview: string) {
  return overview
    .replace(/^\?\s*\d+\s*\?{2,}\s*/gm, "")
    .replace(/^第\s*\d+\s*批[：:]\s*/gm, "")
    .trim();
}
