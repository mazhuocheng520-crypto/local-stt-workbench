# 后端 API 参考

默认 API 地址：`http://127.0.0.1:5174`。

## 健康检查

```http
GET /api/health
```

返回服务状态、数据库状态和版本信息。

## 项目

```http
GET /api/projects
POST /api/projects
GET /api/projects/:id
DELETE /api/projects/:id
```

删除是软删除，会进入回收站。

## 媒体和转写

```http
POST /api/projects/:id/media
POST /api/media/import-url
POST /api/media/:id/transcribe
GET /api/jobs/:id
GET /api/jobs/:id/segments
POST /api/jobs/:id/export
```

## 批处理

```http
GET /api/batch-jobs
POST /api/batch-jobs
POST /api/batch-jobs/:id/cancel
POST /api/batch-jobs/:id/retry
GET /api/batch-jobs/:id/download
```

## Obsidian 同步

```http
GET /api/obsidian/config
PUT /api/obsidian/config
POST /api/obsidian/sync
POST /api/obsidian/sync-all
POST /api/jobs/:id/obsidian-sync
```

## 回收站

```http
GET /api/trash
POST /api/trash/projects/:id/restore
DELETE /api/trash/projects/:id
POST /api/trash/media/:id/restore
DELETE /api/trash/media/:id
```
