const major = Number.parseInt(process.versions.node.split(".")[0] ?? "", 10);
if (major !== 20) {
  console.error(`\n需要 Node 20.x，当前 ${process.versions.node}\n用 nvm use 20.18.1 切换后重试\n`);
  process.exit(1);
}

import { createApp } from "./app.js";

const port = Number(process.env.PORT_API ?? 5174);
const host = process.env.HOST_API ?? "127.0.0.1";
const allowRemoteApi = process.env.ALLOW_REMOTE_API === "true";

if (!allowRemoteApi && !isLoopbackHost(host)) {
  console.error(`Refusing to bind API to non-loopback host "${host}". Set ALLOW_REMOTE_API=true only for a trusted network.`);
  process.exit(1);
}

const app = await createApp();

try {
  await app.listen({ port, host });
} catch (error) {
  app.log.error(error);
  process.exit(1);
}

function isLoopbackHost(value: string) {
  const normalized = value.trim().toLowerCase().replace(/^\[(.*)\]$/, "$1");
  return normalized === "localhost" || normalized === "::1" || /^127(?:\.\d{1,3}){3}$/.test(normalized);
}
