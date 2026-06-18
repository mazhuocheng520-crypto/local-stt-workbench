import { spawnSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { mkdir, readdir, writeFile } from "node:fs/promises";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

type Finding = {
  id: string;
  severity: "blocker" | "warning";
  message: string;
  evidence?: unknown;
};

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const bundleDir = join(rootDir, "apps", "desktop", "src-tauri", "target", "release", "bundle");
const defaultTimestampUrl = "http://timestamp.digicert.com";

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.stack ?? error.message : String(error));
  process.exit(1);
});

async function main() {
  if (process.platform !== "win32") {
    throw new Error("Windows signing check only supports Windows hosts.");
  }

  const outDir = readArg("--out-dir") ?? process.env.WINDOWS_SIGNING_OUT_DIR ?? null;
  const shouldSign = readFlag("--sign");
  const installer = readArg("--installer") ?? (await findLatestNsisInstaller());
  const signtool = findSigntool();
  const signingConfig = readSigningConfig();
  const beforeSignature = readAuthenticodeSignature(installer);
  const findings: Finding[] = [];

  if (beforeSignature.status !== "Valid" && shouldSign) {
    if (!signtool) {
      findings.push({
        id: "signtool-missing",
        severity: "blocker",
        message: "signtool.exe was not found. Install Windows SDK or set SIGNTOOL_PATH.",
      });
    }
    if (!signingConfig.canSign) {
      findings.push({
        id: "signing-certificate-missing",
        severity: "blocker",
        message: "No signing certificate is configured. Set WINDOWS_SIGN_CERT_PATH plus WINDOWS_SIGN_CERT_PASSWORD, or WINDOWS_SIGN_CERT_THUMBPRINT.",
        evidence: signingConfig.safeEvidence,
      });
    }
    if (findings.every((finding) => finding.severity !== "blocker")) {
      const signResult = signInstaller(signtool!, signingConfig, installer);
      if (signResult.status !== 0) {
        findings.push({
          id: "signtool-sign-failed",
          severity: "blocker",
          message: "signtool sign failed.",
          evidence: readProcessResult(signResult),
        });
      }
    }
  }

  const afterSignature = readAuthenticodeSignature(installer);
  const verifyResult = signtool ? verifyWithSigntool(signtool, installer) : null;

  if (!signtool && afterSignature.status !== "Valid") {
    findings.push({
      id: "signtool-missing",
      severity: "blocker",
      message: "signtool.exe was not found, so the unsigned installer cannot be signed on this machine. Install Windows SDK or set SIGNTOOL_PATH.",
    });
  } else if (!signtool) {
    findings.push({
      id: "signtool-missing",
      severity: "warning",
      message: "signtool.exe was not found. Authenticode status was checked with PowerShell only.",
    });
  }

  if (afterSignature.status !== "Valid" && !signingConfig.canSign) {
    findings.push({
      id: "signing-certificate-missing",
      severity: "blocker",
      message: "The installer is unsigned and no signing certificate is configured.",
      evidence: signingConfig.safeEvidence,
    });
  }

  if (afterSignature.status !== "Valid") {
    findings.push({
      id: "installer-not-signed",
      severity: "blocker",
      message: "The installer does not have a valid Authenticode signature. Do not release broadly to ordinary Windows users.",
      evidence: afterSignature,
    });
  }

  const summary = {
    ok: findings.every((finding) => finding.severity !== "blocker"),
    generatedAt: new Date().toISOString(),
    rootDir,
    installer,
    installerSizeBytes: statSync(installer).size,
    signtool,
    signingConfig: signingConfig.safeEvidence,
    timestampUrl: signingConfig.timestampUrl,
    beforeSignature,
    afterSignature,
    verifyResult: verifyResult ? readProcessResult(verifyResult) : null,
    findings,
  };

  if (outDir) {
    await mkdir(resolve(outDir), { recursive: true });
    await writeFile(join(resolve(outDir), "windows-signing.json"), `${JSON.stringify(summary, null, 2)}\n`, "utf8");
    await writeFile(join(resolve(outDir), "WINDOWS_SIGNING.md"), renderMarkdown(summary), "utf8");
  }

  console.log(JSON.stringify(summary, null, 2));
  if (!summary.ok) {
    process.exit(1);
  }
}

async function findLatestNsisInstaller() {
  const files = await listFiles(bundleDir);
  const installers = files.filter((file) => extname(file).toLowerCase() === ".exe" && /setup/i.test(file));
  if (installers.length === 0) {
    throw new Error(`No NSIS setup installer found in ${bundleDir}`);
  }
  installers.sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
  return installers[0];
}

async function listFiles(path: string): Promise<string[]> {
  const entries = await readdir(path, { withFileTypes: true }).catch(() => []);
  const files: string[] = [];
  for (const entry of entries) {
    const fullPath = join(path, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await listFiles(fullPath)));
    } else if (entry.isFile()) {
      files.push(fullPath);
    }
  }
  return files;
}

function findSigntool() {
  const configured = process.env.SIGNTOOL_PATH?.trim();
  if (configured && existsSync(configured)) {
    return configured;
  }

  const whereResult = spawnSync("where.exe", ["signtool.exe"], { encoding: "utf8" });
  const wherePath = whereResult.stdout
    ?.split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line && existsSync(line));
  if (wherePath) {
    return wherePath;
  }

  const kitRoots = [
    "C:\\Program Files (x86)\\Windows Kits\\10\\bin",
    "C:\\Program Files\\Windows Kits\\10\\bin",
  ];
  const candidates: string[] = [];
  for (const root of kitRoots) {
    if (!existsSync(root)) {
      continue;
    }
    const versions = spawnSync("powershell.exe", [
      "-NoProfile",
      "-ExecutionPolicy",
      "Bypass",
      "-Command",
      `Get-ChildItem -LiteralPath ${quotePowerShellString(root)} -Directory | Sort-Object Name -Descending | ForEach-Object { Join-Path $_.FullName 'x64\\signtool.exe' }`,
    ], { encoding: "utf8" });
    candidates.push(...versions.stdout.split(/\r?\n/).map((line) => line.trim()).filter(Boolean));
  }

  return candidates.find((candidate) => existsSync(candidate)) ?? null;
}

function readSigningConfig() {
  const certPath = process.env.WINDOWS_SIGN_CERT_PATH?.trim() ?? "";
  const certPassword = process.env.WINDOWS_SIGN_CERT_PASSWORD ?? "";
  const thumbprint = process.env.WINDOWS_SIGN_CERT_THUMBPRINT?.trim() ?? "";
  const timestampUrl = process.env.WINDOWS_SIGN_TIMESTAMP_URL?.trim() || defaultTimestampUrl;
  const canSignWithPfx = Boolean(certPath && existsSync(certPath) && certPassword);
  const canSignWithThumbprint = Boolean(thumbprint);
  return {
    certPath,
    certPassword,
    thumbprint,
    timestampUrl,
    canSign: canSignWithPfx || canSignWithThumbprint,
    safeEvidence: {
      hasCertPath: Boolean(certPath),
      certPathExists: certPath ? existsSync(certPath) : false,
      hasCertPassword: Boolean(certPassword),
      hasThumbprint: Boolean(thumbprint),
      hasTimestampUrl: Boolean(timestampUrl),
      timestampUrl,
    },
  };
}

function signInstaller(signtool: string, config: ReturnType<typeof readSigningConfig>, installer: string) {
  const args = ["sign", "/fd", "SHA256", "/tr", config.timestampUrl, "/td", "SHA256"];
  if (config.certPath && config.certPassword) {
    args.push("/f", config.certPath, "/p", config.certPassword);
  } else {
    args.push("/sha1", config.thumbprint);
  }
  args.push(installer);
  return spawnSync(signtool, args, { encoding: "utf8" });
}

function verifyWithSigntool(signtool: string, installer: string) {
  return spawnSync(signtool, ["verify", "/pa", installer], { encoding: "utf8" });
}

function readAuthenticodeSignature(path: string) {
  const command = [
    "[Console]::OutputEncoding=[System.Text.Encoding]::UTF8;",
    "$ErrorActionPreference='Stop';",
    `$s=Get-AuthenticodeSignature -LiteralPath ${quotePowerShellString(path)};`,
    "$subject=$null;",
    "$thumbprint=$null;",
    "if ($s.SignerCertificate) { $subject=$s.SignerCertificate.Subject; $thumbprint=$s.SignerCertificate.Thumbprint };",
    "[pscustomobject]@{",
    "Status=[string]$s.Status;",
    "StatusMessage=$s.StatusMessage;",
    "Subject=$subject;",
    "Thumbprint=$thumbprint",
    "} | ConvertTo-Json -Compress",
  ].join(" ");
  const result = spawnSync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", command], { encoding: "utf8" });
  if (result.status !== 0 || !result.stdout.trim()) {
    return { status: "Unknown", statusMessage: result.stderr.trim() || "Unable to read Authenticode signature", subject: null, thumbprint: null };
  }

  try {
    const raw = JSON.parse(result.stdout) as Record<string, unknown>;
    return {
      status: raw.Status ?? raw.status ?? "Unknown",
      statusMessage: raw.StatusMessage ?? raw.statusMessage ?? "",
      subject: raw.Subject ?? raw.subject ?? null,
      thumbprint: raw.Thumbprint ?? raw.thumbprint ?? null,
    };
  } catch {
    return { status: "Unknown", statusMessage: result.stdout.trim(), subject: null, thumbprint: null };
  }
}

function readProcessResult(result: ReturnType<typeof spawnSync>) {
  return {
    status: result.status,
    signal: result.signal,
    error: result.error ? result.error.message : null,
    stdout: String(result.stdout ?? ""),
    stderr: String(result.stderr ?? ""),
  };
}

function renderMarkdown(summary: {
  ok: boolean;
  generatedAt: string;
  rootDir: string;
  installer: string;
  installerSizeBytes: number;
  signtool: string | null;
  signingConfig: unknown;
  timestampUrl: string;
  beforeSignature: unknown;
  afterSignature: unknown;
  verifyResult: unknown;
  findings: Finding[];
}) {
  const rows = summary.findings.map((finding) => `| ${finding.severity} | ${finding.id} | ${finding.message} |`).join("\n");
  return `# Windows Signing Check

Generated: ${summary.generatedAt}
Result: ${summary.ok ? "PASS" : "FAIL"}
Root: \`${summary.rootDir}\`

## Installer

- path: \`${summary.installer}\`
- size bytes: ${summary.installerSizeBytes}

## Signing Inputs

- signtool: ${summary.signtool ? `\`${summary.signtool}\`` : "not found"}
- timestamp URL: \`${summary.timestampUrl}\`
- signing config: \`${JSON.stringify(summary.signingConfig)}\`

## Signature

- before: \`${JSON.stringify(summary.beforeSignature)}\`
- after: \`${JSON.stringify(summary.afterSignature)}\`
- signtool verify: \`${JSON.stringify(summary.verifyResult)}\`

## Findings

| Severity | ID | Message |
| --- | --- | --- |
${rows || "| none | none | No findings |"}
`;
}

function quotePowerShellString(value: string) {
  return `'${value.replace(/'/g, "''")}'`;
}

function readArg(name: string) {
  const prefix = `${name}=`;
  return process.argv.slice(2).find((arg) => arg.startsWith(prefix))?.slice(prefix.length) ?? null;
}

function readFlag(name: string) {
  return process.argv.slice(2).includes(name);
}
