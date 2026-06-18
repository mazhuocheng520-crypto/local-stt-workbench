import { spawn } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

type GateStep = {
  id: string;
  command: string;
  args: string[];
  nonBlocking?: boolean;
};

type StepResult = GateStep & {
  status: "passed" | "failed";
  exitCode: number | null;
  durationMs: number;
  stdoutLog: string;
  stderrLog: string;
};

type GateRunOptions = {
  releaseMode: boolean;
};

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const pnpm = "pnpm";

const stepCatalog: GateStep[] = [
  { id: "typecheck", command: pnpm, args: ["typecheck"] },
  { id: "lint", command: pnpm, args: ["lint"] },
  { id: "test", command: pnpm, args: ["test"] },
  { id: "coverage", command: pnpm, args: ["test:coverage"] },
  { id: "build", command: pnpm, args: ["build"] },
  { id: "docs-build", command: pnpm, args: ["docs:build"] },
  { id: "e2e", command: pnpm, args: ["e2e"] },
  { id: "smoke-api", command: pnpm, args: ["smoke:api"] },
  { id: "check-integrity", command: pnpm, args: ["check-integrity"] },
  { id: "desktop-build", command: pnpm, args: ["desktop:build"] },
  { id: "audit", command: pnpm, args: ["audit", "--audit-level", "moderate"] },
  { id: "runtime-compliance", command: pnpm, args: ["check:runtime-compliance"] },
  { id: "windows-signing", command: pnpm, args: ["check:windows-signing"] },
  { id: "distribution-check", command: pnpm, args: ["exec", "tsx", "scripts/check-distribution.ts"] },
  { id: "installer-smoke", command: pnpm, args: ["exec", "tsx", "scripts/check-installer-smoke.ts"] },
  { id: "upgrade-smoke", command: pnpm, args: ["exec", "tsx", "scripts/check-upgrade-smoke.ts"] },
  { id: "release-draft-artifacts", command: pnpm, args: ["check:release-draft-artifacts"] },
  { id: "release-artifacts", command: pnpm, args: ["release:artifacts"] },
  { id: "outdated", command: pnpm, args: ["outdated", "--format", "json"], nonBlocking: true },
];

const defaultStepIds = ["typecheck", "lint", "test", "build", "check-integrity", "audit", "outdated"];
const fullStepIds = [
  "typecheck",
  "lint",
  "test",
  "coverage",
  "build",
  "docs-build",
  "e2e",
  "smoke-api",
  "check-integrity",
  "desktop-build",
  "audit",
  "outdated",
];
const releaseStepIds = [
  ...fullStepIds.slice(0, -1),
  "runtime-compliance",
  "windows-signing",
  "distribution-check",
  "installer-smoke",
  "upgrade-smoke",
  "release-artifacts",
  "outdated",
];

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.stack ?? error.message : String(error));
  process.exit(1);
});

async function main() {
  const args = process.argv.slice(2);
  const startedAt = new Date();
  const stamp = startedAt.toISOString().replace(/[:.]/g, "-");
  const outputDir = resolve(readStringArg(args, "--out-dir") ?? join(rootDir, "artifacts", "quality-gate", stamp));
  const failFast = args.includes("--fail-fast");
  const releaseMode = args.includes("--release");
  const selectedIds = readStepIds(args);
  const selectedSteps = selectedIds.map((id) => {
    const step = stepCatalog.find((candidate) => candidate.id === id);
    if (!step) {
      throw new Error(`Unknown quality gate step: ${id}`);
    }
    return step;
  });

  await mkdir(outputDir, { recursive: true });

  const results: StepResult[] = [];
  for (const step of selectedSteps) {
    const result = await runStep(step, outputDir, { releaseMode });
    results.push(result);
    if (failFast && result.status === "failed" && !result.nonBlocking) {
      break;
    }
  }

  const failedBlocking = results.filter((result) => result.status === "failed" && !result.nonBlocking);
  const failedNonBlocking = results.filter((result) => result.status === "failed" && result.nonBlocking);
  const summary = {
    ok: failedBlocking.length === 0,
    generatedAt: startedAt.toISOString(),
    finishedAt: new Date().toISOString(),
    rootDir,
    outputDir,
    node: process.version,
    platform: process.platform,
    failFast,
    selectedSteps: selectedSteps.map((step) => step.id),
    failedBlocking: failedBlocking.map((result) => result.id),
    failedNonBlocking: failedNonBlocking.map((result) => result.id),
    results,
  };

  await writeFile(join(outputDir, "quality-gate.json"), `${JSON.stringify(summary, null, 2)}\n`, "utf8");
  await writeFile(join(outputDir, "QUALITY_GATE.md"), renderMarkdown(summary), "utf8");

  console.log(`Quality gate report: ${join(outputDir, "QUALITY_GATE.md")}`);
  if (failedBlocking.length > 0) {
    console.error(`Quality gate failed: ${failedBlocking.map((result) => result.id).join(", ")}`);
    process.exit(1);
  }

  if (failedNonBlocking.length > 0) {
    console.warn(`Non-blocking issues detected: ${failedNonBlocking.map((result) => result.id).join(", ")}`);
  }
}

function readStepIds(args: string[]) {
  const explicit = readStringArg(args, "--steps");
  if (explicit) {
    return explicit
      .split(/[,\s]+/)
      .map((value) => value.trim())
      .filter(Boolean);
  }
  if (args.includes("--release")) {
    return releaseStepIds;
  }
  return args.includes("--full") ? fullStepIds : defaultStepIds;
}

function readStringArg(args: string[], name: string) {
  const prefix = `${name}=`;
  const value = args.find((arg) => arg.startsWith(prefix));
  return value ? value.slice(prefix.length) : null;
}

async function runStep(step: GateStep, outputDir: string, options: GateRunOptions): Promise<StepResult> {
  const stepArgs = step.args;
  const childEnv = readChildEnv(step, outputDir, options);
  const startedAt = performance.now();
  const stdoutChunks: Buffer[] = [];
  const stderrChunks: Buffer[] = [];
  const exitCode = await new Promise<number | null>((resolveExit) => {
    const processCommand = process.platform === "win32" ? "cmd.exe" : step.command;
    const processArgs =
      process.platform === "win32" ? ["/d", "/s", "/c", [step.command, ...stepArgs].map(quoteCmdArg).join(" ")] : stepArgs;
    const child = spawn(processCommand, processArgs, {
      cwd: rootDir,
      env: childEnv,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });

    child.stdout.on("data", (chunk: Buffer) => stdoutChunks.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => stderrChunks.push(chunk));
    child.on("error", () => resolveExit(1));
    child.on("close", (code) => resolveExit(code));
  });

  const stdout = Buffer.concat(stdoutChunks).toString("utf8");
  const stderr = Buffer.concat(stderrChunks).toString("utf8");
  const stdoutLog = join(outputDir, `${step.id}.stdout.log`);
  const stderrLog = join(outputDir, `${step.id}.stderr.log`);
  await writeFile(stdoutLog, stdout, "utf8");
  await writeFile(stderrLog, stderr, "utf8");

  return {
    ...step,
    args: stepArgs,
    status: exitCode === 0 ? "passed" : "failed",
    exitCode,
    durationMs: Number((performance.now() - startedAt).toFixed(2)),
    stdoutLog,
    stderrLog,
  };
}

function readChildEnv(step: GateStep, outputDir: string, options: GateRunOptions) {
  if (step.id === "distribution-check") {
    return {
      ...process.env,
      DISTRIBUTION_CHECK_OUT_DIR: join(outputDir, "distribution-check"),
      ...(options.releaseMode ? { DISTRIBUTION_CHECK_STRICT_STALE_ARTIFACTS: "true" } : {}),
    };
  }
  if (step.id === "installer-smoke") {
    return { ...process.env, INSTALLER_SMOKE_OUT_DIR: join(outputDir, "installer-smoke") };
  }
  if (step.id === "upgrade-smoke") {
    return { ...process.env, UPGRADE_SMOKE_OUT_DIR: join(outputDir, "upgrade-smoke") };
  }
  if (step.id === "windows-signing") {
    return { ...process.env, WINDOWS_SIGNING_OUT_DIR: join(outputDir, "windows-signing") };
  }
  if (step.id === "runtime-compliance") {
    return { ...process.env, RUNTIME_COMPLIANCE_OUT_DIR: join(outputDir, "runtime-compliance") };
  }
  if (step.id === "release-artifacts") {
    return { ...process.env, RELEASE_ARTIFACTS_OUT_DIR: join(outputDir, "release-artifacts") };
  }
  if (step.id === "release-draft-artifacts") {
    return { ...process.env, RELEASE_DRAFT_ARTIFACTS_OUT_DIR: join(outputDir, "release-draft-artifacts") };
  }
  return process.env;
}

function quoteCmdArg(arg: string) {
  if (/^[A-Za-z0-9_./:=@+-]+$/.test(arg)) {
    return arg;
  }
  return `"${arg.replace(/"/g, '\\"')}"`;
}

function renderMarkdown(summary: {
  ok: boolean;
  generatedAt: string;
  finishedAt: string;
  rootDir: string;
  outputDir: string;
  node: string;
  platform: string;
  failFast: boolean;
  selectedSteps: string[];
  failedBlocking: string[];
  failedNonBlocking: string[];
  results: StepResult[];
}) {
  const rows = summary.results
    .map((result) => {
      const blocking = result.nonBlocking ? "no" : "yes";
      const status = result.status === "passed" ? "passed" : "failed";
      return `| ${result.id} | ${status} | ${result.exitCode ?? "null"} | ${blocking} | ${result.durationMs} | \`${result.stdoutLog}\` | \`${result.stderrLog}\` |`;
    })
    .join("\n");
  const blocking = summary.failedBlocking.length > 0 ? summary.failedBlocking.join(", ") : "none";
  const nonBlocking = summary.failedNonBlocking.length > 0 ? summary.failedNonBlocking.join(", ") : "none";

  return `# Quality Gate Report

Generated: ${summary.generatedAt}
Finished: ${summary.finishedAt}
Root: \`${summary.rootDir}\`
Output: \`${summary.outputDir}\`
Node: ${summary.node}
Platform: ${summary.platform}
Result: ${summary.ok ? "PASS" : "FAIL"}

## Summary

- Blocking failures: ${blocking}
- Non-blocking findings: ${nonBlocking}
- Fail fast: ${summary.failFast ? "yes" : "no"}
- Steps: ${summary.selectedSteps.join(", ")}

## Step Results

| Step | Status | Exit | Blocking | Duration ms | Stdout | Stderr |
| --- | --- | ---: | --- | ---: | --- | --- |
${rows}

## Notes

- The \`outdated\` step is non-blocking. It records dependency drift but does not auto-upgrade major versions.
- Dependency upgrades should be applied only after reading the collected failure logs and rerunning this gate.
`;
}
