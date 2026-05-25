import { estimateTokenCount } from "../apps/api/src/services/revisions.js";

function assertRange(name: string, actual: number, min: number, max: number) {
  if (actual < min || actual > max) {
    throw new Error(`${name} token estimate ${actual} not in range ${min}-${max}`);
  }
}

assertRange("纯中文", estimateTokenCount("这是一段中文课程转写内容"), 15, 30);
assertRange("中英混合", estimateTokenCount("状元398 and A4L 需要重点识别"), 12, 28);
assertRange("含标点", estimateTokenCount("大家好，今天讲：玉米、肥料、农药。"), 18, 35);

console.log("token estimate tests passed");
