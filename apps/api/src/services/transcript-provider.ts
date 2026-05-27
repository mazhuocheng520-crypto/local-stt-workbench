export type TranscriptTransport = "flash" | "standard";

export interface TranscriptCredentials {
  [key: string]: string;
}

export type TranscriptSegment = {
  idx: number;
  startMs: number;
  endMs: number;
  text: string;
  speakerId?: string | null;
};

export type TranscriptLogger = {
  warn: (value: unknown, message?: string) => void;
};

export interface TranscriptProvider {
  readonly name: string;
  testConnection(creds: TranscriptCredentials): Promise<{ ok: boolean; message?: string }>;
  submit(
    creds: TranscriptCredentials,
    input: {
      audioFilePath: string;
      durationSec: number;
      sizeBytes: number;
      transport: TranscriptTransport;
      hotwords?: string[];
      logger?: TranscriptLogger;
    }
  ): Promise<{
    providerTaskId: string;
    transport: TranscriptTransport;
    syncSegments?: TranscriptSegment[];
    syncRawResult?: unknown;
  }>;
  query(
    creds: TranscriptCredentials,
    providerTaskId: string,
    transport: TranscriptTransport,
    logger?: TranscriptLogger
  ): Promise<{
    status: "running" | "succeeded" | "failed";
    errorMessage?: string;
    segments?: TranscriptSegment[];
    rawResult?: unknown;
  }>;
}

export class EmptyTranscriptProvider implements TranscriptProvider {
  constructor(readonly name: string) {}

  async testConnection() {
    return { ok: false, message: `${this.name} 暂未实现` };
  }

  async submit(): Promise<never> {
    throw new Error(`${this.name} 暂未实现`);
  }

  async query(): Promise<never> {
    throw new Error(`${this.name} 暂未实现`);
  }
}
