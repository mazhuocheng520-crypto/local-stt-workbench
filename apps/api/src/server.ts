const major = Number.parseInt(process.versions.node.split(".")[0] ?? "", 10);
if (major !== 20) {
  console.error(`\n需要 Node 20.x，当前 ${process.versions.node}\n用 nvm use 20.18.1 切换后重试\n`);
  process.exit(1);
}

import { createApp } from "./app.js";

const port = Number(process.env.PORT_API ?? 5174);
const host = process.env.HOST_API ?? "127.0.0.1";
const app = await createApp();

try {
  await app.listen({ port, host });
} catch (error) {
  app.log.error(error);
  process.exit(1);
}
