import { createHash, randomBytes } from "node:crypto";
import { createServer, type Server, type ServerResponse } from "node:http";
import { URL } from "node:url";

const CODEX_OAUTH = {
  CLIENT_ID: "app_EMoamEEZ73f0CkXaXp7hrann",
  AUTHORIZE_URL: "https://auth.openai.com/oauth/authorize",
  TOKEN_URL: "https://auth.openai.com/oauth/token",
  REDIRECT_URI: "http://localhost:1455/auth/callback",
  SCOPE: "openid profile email offline_access",
  CALLBACK_PORT: 1455,
} as const;

type PendingOAuth = {
  state: string;
  codeVerifier: string;
  server: Server;
  resolve: (token: CodexOAuthTokenResult) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
};

export type CodexOAuthTokenResult = {
  access_token: string;
  refresh_token?: string;
  id_token?: string;
  expires_in?: number;
  account_id: string;
};

const pending = new Map<string, PendingOAuth>();

export async function startOAuthFlow(): Promise<{ auth_url: string; state: string }> {
  const codeVerifier = base64UrlEncode(randomBytes(32));
  const codeChallenge = base64UrlEncode(createHash("sha256").update(codeVerifier).digest());
  const state = base64UrlEncode(randomBytes(16));

  return new Promise((resolve, reject) => {
    const server = createServer((req, res) => {
      void handleOAuthCallback(req.url, res, state);
    });

    server.on("error", (err: NodeJS.ErrnoException) => {
      if (err.code === "EADDRINUSE") {
        reject(
          new Error(
            "端口 1455 被占用。OAuth 回调必须用 1455 端口（OpenAI 端注册的）。请关闭占用 1455 的程序（可能是 Codex CLI 正在登录）后重试。"
          )
        );
        return;
      }
      reject(err);
    });

    server.listen(CODEX_OAUTH.CALLBACK_PORT, "127.0.0.1", () => {
      const authUrl = new URL(CODEX_OAUTH.AUTHORIZE_URL);
      authUrl.searchParams.set("client_id", CODEX_OAUTH.CLIENT_ID);
      authUrl.searchParams.set("response_type", "code");
      authUrl.searchParams.set("redirect_uri", CODEX_OAUTH.REDIRECT_URI);
      authUrl.searchParams.set("scope", CODEX_OAUTH.SCOPE);
      authUrl.searchParams.set("state", state);
      authUrl.searchParams.set("code_challenge", codeChallenge);
      authUrl.searchParams.set("code_challenge_method", "S256");
      authUrl.searchParams.set("codex_cli_simplified_flow", "true");
      authUrl.searchParams.set("originator", "codex_cli_rs");

      const timer = setTimeout(() => {
        const info = pending.get(state);
        info?.reject(new Error("OAuth 超时（5 分钟未完成）"));
        cleanup(state);
      }, 5 * 60 * 1000);
      timer.unref?.();

      pending.set(state, {
        state,
        codeVerifier,
        server,
        resolve: () => undefined,
        reject: () => undefined,
        timer,
      });

      resolve({ auth_url: authUrl.toString(), state });
    });
  });
}

export function waitForOAuthCompletion(state: string): Promise<CodexOAuthTokenResult> {
  return new Promise((resolve, reject) => {
    const info = pending.get(state);
    if (!info) {
      reject(new Error("OAuth state 不存在或已超时"));
      return;
    }
    info.resolve = resolve;
    info.reject = reject;
  });
}

export async function refreshAccessToken(refreshToken: string): Promise<CodexOAuthTokenResult> {
  const body = new URLSearchParams({
    grant_type: "refresh_token",
    client_id: CODEX_OAUTH.CLIENT_ID,
    refresh_token: refreshToken,
  });
  const resp = await fetch(CODEX_OAUTH.TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  if (!resp.ok) {
    const text = await resp.text();
    throw new Error(`Refresh 失败 (${resp.status}): ${text.slice(0, 300)}`);
  }
  const data = (await resp.json()) as Partial<CodexOAuthTokenResult>;
  return normalizeTokenResult(data);
}

async function handleOAuthCallback(reqUrl: string | undefined, res: ServerResponse, fallbackState: string) {
  if (!reqUrl) {
    res.statusCode = 400;
    res.end("Missing request URL");
    return;
  }

  const url = new URL(reqUrl, `http://localhost:${CODEX_OAUTH.CALLBACK_PORT}`);
  if (url.pathname !== "/auth/callback") {
    res.statusCode = 404;
    res.end();
    return;
  }

  const callbackCode = url.searchParams.get("code");
  const callbackState = url.searchParams.get("state");
  const callbackError = url.searchParams.get("error");

  if (callbackError) {
    const state = callbackState ?? fallbackState;
    const info = pending.get(state);
    info?.reject(new Error(`OAuth 拒绝：${callbackError}`));
    cleanup(state);
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.end(`<html><body><p style="color:red">登录失败：${escapeHtml(callbackError)}</p></body></html>`);
    return;
  }

  if (!callbackCode || !callbackState) {
    res.statusCode = 400;
    res.end("Missing code or state");
    return;
  }

  const info = pending.get(callbackState);
  if (!info) {
    res.statusCode = 400;
    res.end("Invalid state");
    return;
  }

  try {
    const token = await exchangeToken(callbackCode, info.codeVerifier);
    info.resolve(token);
    cleanup(callbackState);
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.end(`
      <html><body>
        <p>已连接 OpenAI 账号（${escapeHtml(token.account_id)}），可以关闭此页面。</p>
        <script>setTimeout(() => window.close(), 800);</script>
      </body></html>
    `);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    info.reject(new Error(message));
    cleanup(callbackState);
    res.statusCode = 500;
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.end(`Token 交换失败：${escapeHtml(message)}`);
  }
}

async function exchangeToken(code: string, codeVerifier: string): Promise<CodexOAuthTokenResult> {
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    client_id: CODEX_OAUTH.CLIENT_ID,
    code,
    redirect_uri: CODEX_OAUTH.REDIRECT_URI,
    code_verifier: codeVerifier,
  });
  const resp = await fetch(CODEX_OAUTH.TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  if (!resp.ok) {
    const text = await resp.text();
    throw new Error(`Token 交换失败 (${resp.status}): ${text.slice(0, 300)}`);
  }
  const data = (await resp.json()) as Partial<CodexOAuthTokenResult>;
  return normalizeTokenResult(data);
}

function normalizeTokenResult(data: Partial<CodexOAuthTokenResult>): CodexOAuthTokenResult {
  if (!data.access_token) {
    throw new Error("OpenAI OAuth 返回内容缺少 access_token");
  }

  return {
    access_token: data.access_token,
    refresh_token: data.refresh_token,
    id_token: data.id_token,
    expires_in: data.expires_in,
    account_id: extractEmailFromIdToken(data.id_token) ?? data.account_id ?? "未知账号",
  };
}

function cleanup(state: string) {
  const info = pending.get(state);
  if (!info) {
    return;
  }
  clearTimeout(info.timer);
  info.server.close();
  pending.delete(state);
}

function base64UrlEncode(buf: Buffer) {
  return buf.toString("base64").replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

function extractEmailFromIdToken(idToken?: string): string | null {
  if (!idToken) {
    return null;
  }
  try {
    const [, payload] = idToken.split(".");
    if (!payload) {
      return null;
    }
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { email?: unknown };
    return typeof parsed.email === "string" ? parsed.email : null;
  } catch {
    return null;
  }
}

function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
