# Windows 安装包签名

普通 Windows 用户分发必须签名。未签名 NSIS 安装包会触发信任和 SmartScreen 风险，本项目的分发门禁会把它视为发布阻塞。

## 当前门禁

```bash
pnpm check:windows-signing
pnpm quality:gate:release
```

未签名时，`pnpm check:windows-signing` 会失败并输出：

- 安装包路径
- Authenticode 状态
- 是否找到 `signtool.exe`
- 是否配置了签名证书环境变量

## 需要准备

1. Windows SDK，确保能找到 `signtool.exe`。
2. 代码签名证书，二选一：
   - PFX 文件：`WINDOWS_SIGN_CERT_PATH` + `WINDOWS_SIGN_CERT_PASSWORD`
   - 证书存储区 thumbprint：`WINDOWS_SIGN_CERT_THUMBPRINT`
3. 时间戳服务：
   - 默认：`http://timestamp.digicert.com`
   - 可用 `WINDOWS_SIGN_TIMESTAMP_URL` 覆盖

## 环境变量示例

PFX：

```powershell
$env:WINDOWS_SIGN_CERT_PATH="C:\certs\company-code-signing.pfx"
$env:WINDOWS_SIGN_CERT_PASSWORD="<password>"
$env:WINDOWS_SIGN_TIMESTAMP_URL="http://timestamp.digicert.com"
```

证书存储区：

```powershell
$env:WINDOWS_SIGN_CERT_THUMBPRINT="<certificate-thumbprint>"
$env:WINDOWS_SIGN_TIMESTAMP_URL="http://timestamp.digicert.com"
```

如果 `signtool.exe` 不在 PATH：

```powershell
$env:SIGNTOOL_PATH="C:\Program Files (x86)\Windows Kits\10\bin\<version>\x64\signtool.exe"
```

## 签名

签名前先生成安装包：

```bash
pnpm --filter @local-stt/desktop build
```

签名并验证：

```bash
pnpm exec tsx scripts/check-windows-signing.ts --sign
```

最后重跑发布门禁：

```bash
pnpm quality:gate:release
```

发布条件：

- `windows-signing` 通过。
- `distribution-check` 通过。
- `installer-smoke` 通过。
- `pnpm test`、`pnpm build`、`pnpm audit --audit-level moderate` 在 release gate 中通过。

## 参考

- Microsoft SignTool 文档：`https://learn.microsoft.com/en-us/windows/win32/seccrypto/signtool`
