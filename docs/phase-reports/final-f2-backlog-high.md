# Phase F-2 · 早期高优 backlog 清零报告

## 总览

- 起点 commit：`4a6dd3a`
- 终点 commit：`9d928c9`
- 本阶段新增 commit：
  - `3b7b961` `test(收官): API 覆盖率提升到六成`
  - `9d928c9` `docs(收官): 新增 VitePress 文档站`

## F-2.1 API 测试覆盖率

执行命令：

```bash
pnpm --filter @local-stt/api test:coverage
```

结果：

- API 测试文件：17 passed
- API 测试用例：88 passed
- Statements：60.21%
- Lines：60.27%
- Functions：66.21%
- Branches：44.49%

补充覆盖的关键路径：

- 回收站软删除、恢复、永久删除、30 天清理。
- Obsidian 配置、单任务同步、批量同步、Vault 越界保护。
- 批量导出 zip 生成、下载入口、失败详情基础路径。
- 参考资料创建、关联、上传抽取分支。
- 上传 magic bytes 多格式校验。
- FFmpeg 转换成功、失败和取消分支。
- 转写任务轮询缺少 providerTaskId 的失败恢复。

## F-2.2 凭证 AES-256-GCM 加密

状态：已由第 11 轮完成，本阶段补充测试。

代码证据：

- `apps/api/src/services/credential-crypto.ts`
- `apps/api/src/db/client.ts`
- `apps/api/src/services/credential-crypto.test.ts`

验证点：

- 明文凭证会加密成 `enc:v1:*`。
- 已加密值不会重复加密。
- 明文读取仍兼容。
- 损坏密文会给出明确错误。

## F-2.3 上传 magic bytes 校验

状态：已由第 11 轮完成，本阶段补充测试。

代码证据：

- `apps/api/src/services/upload-validation.ts`
- `apps/api/src/services/upload-validation.test.ts`

验证点：

- 接受真实 MP3 / WAV / MP4 / WebM。
- 接受 PDF / Office / PNG / JPG / WebP / TXT / MD。
- 拒绝伪装 PDF、伪装文本和未知媒体。

## F-2.4 文档站

状态：已完成。

新增目录：

```text
docs-site/
  index.md
  guide/
  reference/
  advanced/
  faq.md
  changelog.md
  privacy.md
```

新增命令：

```bash
pnpm docs:dev
pnpm docs:build
```

验证：

```bash
pnpm docs:build
```

结果：通过，VitePress build complete。

## 本阶段未关闭项

- README 顶部文档站入口会在 Phase F-4 英文 README / badges / 开源发布准备中统一重写，避免在当前乱码 README 上做局部补丁导致文档更乱。
