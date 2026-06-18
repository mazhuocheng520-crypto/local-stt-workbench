import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

type CommandResult = {
  command: string;
  args: string[];
  exitCode: number | null;
  stdout: string;
  stderr: string;
  error?: string;
};

type ReleaseArtifactSummary = {
  ok?: unknown;
  publishReady?: unknown;
  allowUnsigned?: unknown;
  staleInstallerFiles?: unknown;
  signature?: { status?: unknown };
  copied?: Array<{ label?: unknown }>;
};

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = resolve(process.env.RELEASE_DRAFT_ARTIFACTS_OUT_DIR ?? join(rootDir, "artifacts", "release-draft-artifacts"));
const packageDir = join(outDir, "package");
const packageArg = relative(rootDir, packageDir).replace(/\\/g, "/");
const verifierPath = join(packageDir, "VERIFY_RELEASE_PACKAGE.ps1");
const manifestPath = join(packageDir, "release-artifacts.json");

main().catch(async (error: unknown) => {
  const message = error instanceof Error ? error.stack ?? error.message : String(error);
  console.error(message);
  await writeReport({
    ok: false,
    generatedAt: new Date().toISOString(),
    outDir,
    packageDir,
    failures: [message],
    commands: [],
  });
  process.exit(1);
});

async function main() {
  await mkdir(outDir, { recursive: true });

  const commands: CommandResult[] = [];
  const failures: string[] = [];

  const prepareResult = runCommand("pnpm", [
    "exec",
    "tsx",
    "scripts/prepare-release-artifacts.ts",
    "--allow-unsigned",
    "--force",
    `--out-dir=${packageArg}`,
  ]);
  commands.push(prepareResult);
  if (prepareResult.exitCode !== 0) {
    failures.push(`prepare-release-artifacts failed with exit ${prepareResult.exitCode}`);
  }

  if (!existsSync(verifierPath)) {
    failures.push(`Generated verifier is missing: ${verifierPath}`);
  } else if (process.platform !== "win32") {
    failures.push("Generated PowerShell verifier can only be executed on Windows.");
  } else {
    const verifyResult = runCommand("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", verifierPath]);
    commands.push(verifyResult);
    if (verifyResult.exitCode !== 0) {
      failures.push(`VERIFY_RELEASE_PACKAGE.ps1 failed with exit ${verifyResult.exitCode}`);
    }
  }

  const manifest = await readManifest(failures);
  if (manifest) {
    if (manifest.ok !== true) {
      failures.push("release-artifacts.json does not report ok=true.");
    }
    if (manifest.publishReady !== false) {
      failures.push("internal draft package must report publishReady=false.");
    }
    if (manifest.allowUnsigned !== true) {
      failures.push("internal draft package must report allowUnsigned=true.");
    }
    if (!Array.isArray(manifest.staleInstallerFiles) || manifest.staleInstallerFiles.length !== 0) {
      failures.push("internal draft package must report staleInstallerFiles=[].");
    }
    if (manifest.signature?.status !== "NotSigned") {
      failures.push(`expected unsigned draft signature status NotSigned, got ${String(manifest.signature?.status)}`);
    }

    const labels = new Set((manifest.copied ?? []).map((entry) => String(entry.label)));
    for (const requiredLabel of ["package-verifier", "internal-tester-readme", "unsigned-draft-marker", "installer"]) {
      if (!labels.has(requiredLabel)) {
        failures.push(`release-artifacts.json is missing copied entry: ${requiredLabel}`);
      }
    }
  }

  const summary = {
    ok: failures.length === 0,
    generatedAt: new Date().toISOString(),
    outDir,
    packageDir,
    verifierPath,
    manifestPath,
    failures,
    commands,
  };
  await writeReport(summary);

  console.log(`Release draft artifacts report: ${join(outDir, "RELEASE_DRAFT_ARTIFACTS.md")}`);
  if (!summary.ok) {
    process.exit(1);
  }
}

async function readManifest(failures: string[]) {
  if (!existsSync(manifestPath)) {
    failures.push(`Generated manifest is missing: ${manifestPath}`);
    return null;
  }
  try {
    return JSON.parse(await readFile(manifestPath, "utf8")) as ReleaseArtifactSummary;
  } catch (error) {
    failures.push(`Unable to parse generated manifest: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
}

function runCommand(command: string, args: string[]): CommandResult {
  const useCmdWrapper = process.platform === "win32" && command === "pnpm";
  const executable = useCmdWrapper ? "cmd.exe" : command;
  const commandArgs = useCmdWrapper ? ["/d", "/s", "/c", [command, ...args].map(quoteCmdArg).join(" ")] : args;
  const result = spawnSync(executable, commandArgs, {
    cwd: rootDir,
    encoding: "utf8",
    windowsHide: true,
  });
  return {
    command,
    args,
    exitCode: result.status,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
    error: result.error?.message,
  };
}

function quoteCmdArg(arg: string) {
  if (/^[A-Za-z0-9_./:=@+-]+$/.test(arg)) {
    return arg;
  }
  return `"${arg.replace(/"/g, '\\"')}"`;
}

async function writeReport(summary: {
  ok: boolean;
  generatedAt: string;
  outDir: string;
  packageDir: string;
  verifierPath?: string;
  manifestPath?: string;
  failures: string[];
  commands: CommandResult[];
}) {
  await mkdir(outDir, { recursive: true });
  await writeFile(join(outDir, "release-draft-artifacts.json"), `${JSON.stringify(summary, null, 2)}\n`, "utf8");
  await writeFile(join(outDir, "RELEASE_DRAFT_ARTIFACTS.md"), renderMarkdown(summary), "utf8");
}

function renderMarkdown(summary: {
  ok: boolean;
  generatedAt: string;
  outDir: string;
  packageDir: string;
  verifierPath?: string;
  manifestPath?: string;
  failures: string[];
  commands: CommandResult[];
}) {
  const failures = summary.failures.length > 0 ? summary.failures.map((failure) => `- ${failure}`).join("\n") : "- none";
  const commandRows = summary.commands
    .map((command) => `| \`${[command.command, ...command.args].join(" ")}\` | ${command.exitCode ?? "null"} |`)
    .join("\n");
  return `# Release Draft Artifacts Check

Generated: ${summary.generatedAt}
Root: \`${rootDir}\`
Output: \`${summary.outDir}\`
Package: \`${summary.packageDir}\`
Verifier: \`${summary.verifierPath ?? "not generated"}\`
Manifest: \`${summary.manifestPath ?? "not generated"}\`
Result: ${summary.ok ? "PASS" : "FAIL"}

## Failures

${failures}

## Commands

| Command | Exit |
| --- | ---: |
${commandRows}
`;
}
