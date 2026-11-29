# gkd-sub — 自托管 GKD 订阅

每日由 GitHub Actions 自动构建：合并多个上游订阅 + 本地自定义规则，输出到 `dist/`，通过 jsDelivr CDN 分发。

## 订阅地址（添加到 GKD App）

```
https://cdn.jsdelivr.net/gh/assassin002/gkd-sub@main/dist/my_sub_gkd.json5
```

> jsDelivr 对 main 分支有最长 12 小时的缓存，规则更新后最迟半天内生效。

## 结构

- `build_sub.js` — 构建脚本：拉取上游 → 按 appId 去重合并 → 规范化 → 注入自定义规则 → 输出 dist/
- `rules/` — 上游缓存（离线兜底）+ `my_extra.json5` 本地自定义规则
- `dist/` — 构建产物（Actions 自动提交，勿手改）
- `.github/workflows/build.yml` — 每日北京时间 09:00 自动构建，push 也会触发

## 更新自定义规则

编辑 `rules/my_extra.json5` 后 push，Actions 会自动重新构建并提交 dist。
