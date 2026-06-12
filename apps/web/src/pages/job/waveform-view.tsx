import { useEffect, useRef } from "react";
import WaveSurfer from "wavesurfer.js";
import { apiUrl } from "@/lib/api";

// 波形需要把整段音频解码进内存，超长音频会占用数百 MB，超过阈值时降级为提示
const waveformMaxDurationSec = 2 * 60 * 60;

export function WaveformView({
  mediaFileId,
  currentTimeMs,
  durationSec,
  onSeek,
}: {
  mediaFileId: string;
  currentTimeMs: number;
  durationSec: number;
  onSeek: (ms: number) => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const waveSurferRef = useRef<WaveSurfer | null>(null);
  const onSeekRef = useRef(onSeek);
  const durationSecRef = useRef(durationSec);
  const waveformDisabled = durationSec > waveformMaxDurationSec;

  useEffect(() => {
    onSeekRef.current = onSeek;
  }, [onSeek]);

  useEffect(() => {
    durationSecRef.current = durationSec;
  }, [durationSec]);

  useEffect(() => {
    if (!containerRef.current || waveformDisabled) {
      return;
    }
    const abortController = new AbortController();
    const waveSurfer = WaveSurfer.create({
      container: containerRef.current,
      url: apiUrl(`/api/media/${mediaFileId}/file`),
      fetchParams: { signal: abortController.signal },
      height: 72,
      waveColor: "#93c5fd",
      progressColor: "#2563eb",
      cursorColor: "#0f172a",
      barWidth: 2,
      barGap: 1,
      barRadius: 2,
      interact: true,
    });
    waveSurferRef.current = waveSurfer;
    const unlisten = waveSurfer.on("click", (relativeX) => {
      const duration = waveSurfer.getDuration() || durationSecRef.current;
      onSeekRef.current(relativeX * duration * 1000);
    });
    const unlistenError = waveSurfer.on("error", (error) => {
      if (isAbortError(error)) {
        return;
      }
      console.warn("WaveSurfer 加载失败", error);
    });
    return () => {
      abortController.abort();
      unlistenError();
      unlisten();
      waveSurfer.unAll();
      waveSurfer.destroy();
      waveSurferRef.current = null;
    };
  }, [mediaFileId, waveformDisabled]);

  useEffect(() => {
    const waveSurfer = waveSurferRef.current;
    if (!waveSurfer) {
      return;
    }
    const currentSec = currentTimeMs / 1000;
    if (Math.abs(waveSurfer.getCurrentTime() - currentSec) > 0.75) {
      waveSurfer.setTime(currentSec);
    }
  }, [currentTimeMs]);

  if (waveformDisabled) {
    return (
      <div className="flex min-h-[72px] items-center justify-center rounded-md border bg-background px-3 py-2 text-sm text-muted-foreground">
        音频超过 2 小时，已停用波形图以节省内存。可以用进度条或分段时间点定位。
      </div>
    );
  }

  return <div ref={containerRef} className="min-h-[72px] rounded-md border bg-background px-2 py-2" />;
}

function isAbortError(error: unknown) {
  return error instanceof DOMException
    ? error.name === "AbortError"
    : error instanceof Error
      ? error.name === "AbortError"
      : false;
}
