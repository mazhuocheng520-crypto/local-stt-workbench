# 备份恢复

## 需要备份什么

最重要的是项目根目录下的 `data/`：

- `data/app.db`：数据库。
- `data/projects/`：原始媒体、转换后的音频、项目资料。
- `data/reference-materials/`：记忆中心参考资料。
- `data/credential-key.bin`：本机凭证加密密钥。

如果丢了 `credential-key.bin`，旧凭证无法解密，需要重新填写设置。

## 手动备份

```bash
pnpm backup
```

## 手动恢复

```bash
pnpm restore
```

恢复前先停止 `pnpm dev`，避免数据库正在写入。

## 建议

- 开发前备份一次。
- 升级版本前备份一次。
- 重要录音转写完成后备份一次。
