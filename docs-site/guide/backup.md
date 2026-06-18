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

手动备份会写入 `data/backups/manual/<时间>/`，包含：

- `app.db`：通过 SQLite backup API 生成的一致数据库快照。
- `projects/`：项目媒体、转换音频和项目资料。
- `reference-materials/`：记忆中心参考资料文件。
- `credential-key.bin`：本机凭证加密密钥。

设置页的「数据 / 备份中心」也可以创建同样的手动备份。

## 手动恢复

```bash
pnpm restore <备份目录>
```

恢复前先停止 `pnpm dev`，避免数据库正在写入。恢复会先创建 `data/pre-restore-<时间>/` 安全备份，再替换当前数据。

## 建议

- 开发前备份一次。
- 升级版本前备份一次。
- 重要录音转写完成后备份一次。
