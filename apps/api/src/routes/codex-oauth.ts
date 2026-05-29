import type { FastifyInstance } from "fastify";
import { deleteOAuthCredentials, readOAuthCredentials, saveOAuthCredentials } from "../db/oauth-credentials.js";
import { startOAuthFlow, waitForOAuthCompletion } from "../services/codex-oauth.js";

const provider = "openai";

export async function registerCodexOAuthRoutes(app: FastifyInstance) {
  app.get("/api/settings/openai-oauth/status", async () => {
    const creds = readOAuthCredentials(provider);
    return {
      success: true,
      data: {
        connected: Boolean(creds),
        account_id: creds?.account_id ?? null,
      },
    };
  });

  app.post("/api/settings/openai-oauth/authorize", async () => {
    const { auth_url, state } = await startOAuthFlow();

    waitForOAuthCompletion(state)
      .then((token) => saveOAuthCredentials(provider, token))
      .catch((err) => app.log.warn({ err }, "OAuth 流程未完成"));

    return { success: true, data: { auth_url, state } };
  });

  app.post("/api/settings/openai-oauth/disconnect", async () => {
    deleteOAuthCredentials(provider);
    return { success: true };
  });
}
