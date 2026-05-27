# 开发

## 常用命令

```bash
pnpm dev
pnpm typecheck
pnpm lint
pnpm test
pnpm test:coverage
pnpm build
pnpm docs:dev
pnpm docs:build
```

## 数据库

数据库使用 SQLite + Drizzle。迁移文件在 `apps/api/drizzle/`。

新增字段要保证旧数据兼容。优先使用可空字段和兼容迁移。

## 测试

单元测试和集成测试使用 Vitest。API 覆盖率目标不低于 60% 行覆盖率。

## 前端

前端使用 React、Vite、Tailwind 和 TanStack Query。可访问性修复优先使用现有组件。
