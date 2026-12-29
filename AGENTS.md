# 项目约定

## 提交

- 提交信息、粒度与分支流程一律遵循 `doc/提交规范.md`。
- 开发在功能分支进行，本地小步提交（可用 `wip` 前缀）；推送前 rebase 并按意图整合，`main` 上不留过程性提交。
- 不对 `main` 强推，不使用 merge commit 合入。
- 推送前依次通过：`pnpm lint && pnpm typecheck && pnpm test && pnpm build`；数据相关改动追加 `pnpm data:build && pnpm data:verify`。
- 提交信息使用简体中文，不使用 emoji。

## 常用命令

- 开发：`pnpm dev`
- 测试：`pnpm test`（关卡冒烟：`pnpm test:levels`）
- 数据构建与校验：`pnpm data:build` / `pnpm data:verify`
- 格式化：`pnpm format`
