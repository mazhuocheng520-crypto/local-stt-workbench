import { EmptyTranscriptProvider } from "./transcript-provider.js";
import { VolcengineProvider } from "./volcengine-provider.js";

export const volcengineProvider = new VolcengineProvider();
export const xunfeiProvider = new EmptyTranscriptProvider("xunfei");
export const whisperProvider = new EmptyTranscriptProvider("whisper");

export function getActiveTranscriptProvider(name = "volcengine") {
  if (name === "xunfei") {
    return xunfeiProvider;
  }
  if (name === "whisper") {
    return whisperProvider;
  }
  return volcengineProvider;
}
