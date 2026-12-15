# 掌盟玩家卡片标签（性别 / IP 属地）

> 本功能是 `Superior-Josh/LeagueAkari` fork 的附加能力，上游 League Akari 未包含。
> 开发分支为 `feat/mlol-player-card-tags`，并通过 fork 的 `dev` 分支自动构建 Windows 包。

## 功能概览

- 在「对局」页面（选人阶段与进行中对局）的玩家卡片上显示掌上英雄联盟（掌盟）资料页的公开信息：性别、IP 属地（省级），以及掌盟昵称、大区。
- 数据来自掌盟 App 接口，使用用户自己的 QQ 账号通过 QQ OAuth 授权登录获取会话。
- 支持国服（腾讯运营服务器）的 Riot ID，形如 `昵称#12345`。

## 登录

- 设置 → 掌盟 → QQ 扫码登录 → 「打开扫码窗口」，在应用内置窗口中用手机 QQ 扫码确认，授权后会自动拦截回调并完成登录，无需复制粘贴回调链接。
- **注意：掌盟同一账号仅允许一台设备在线。** 本应用通过掌盟登录接口（`login_by_qq`）创建会话，登录后会把该账号在手机端掌盟顶下线（被顶线提示中的设备名为 `LeagueAkari`）；反过来，手机端重新登录也会使本应用的登录态失效，需要重新扫码。如果想保持手机端在线，请使用另一个 QQ 账号（小号）授权本应用。
- 会话保存在 `<userData>/mlol-account.json`（仅本机、不写日志、不同步到渲染进程），会定时刷新票据（刷新不会产生新的设备登录）；点击「退出登录」会清除。
- 仅保存 OAuth 会话与掌盟用户 ID，不保存 QQ 密码。

## 使用

- 标签开关：设置 → 掌盟 → 「显示性别 / IP 属地标签」（默认开启）。
- **默认关闭自动查询**：进入选人或对局后不主动查询；每张玩家卡片上会出现可点击的「掌盟查询」小标签，点击后只查询该玩家。
- 查询结果显示：
  - 成功：`性别 · IP 属地`（悬停可查看掌盟昵称、大区、数据来源）
  - 进行中：`掌盟查询中...`（不可点击）
  - 未找到 / 有歧义 / 隐藏 / 限流 / 未登录 / 查询失败：各自有对应标签，悬停可看详细原因；失败类状态可以点击标签重试。
- 自动查询（不建议开启）：开启后进入选人或对局会依次查询当前 10 名玩家，按 10 秒间隔串行执行（约 100 秒完成）。开启会触发掌盟搜索限流，设置页中也有对应提示。
- 设置页「重新查询」按钮：忽略缓存，按同样节奏重新查询当前对局全部玩家。

## 限流规律（2026-12-15 实测）

- 搜索接口 `GET /go/customize_search/search_type_keyword` 超限时 HTTP 仍返回 200，响应体为：

  ```json
  {
    "errMsg": "search limit",
    "err_msg": "search limit",
    "msg": "操作太频繁，请稍后再试",
    "result": 0
  }
  ```

  `result` 仍为 0 且 `data` 为空，不能当作「未找到」处理。实现会将其识别为 `rate_limited` 状态，不会误判或写入负面缓存。

- 限流惩罚的是**突发请求**：约 2 秒内连续发 10 次搜索时，前 2 次成功、第 3 次起被拦截；冷却约 **53 分钟**（17:45 起持续限流，18:38:15 恢复）。冷却期间每 3 分钟一次的少量单次探测没有延长冷却。
- **10 秒间隔**串行搜索连续 11 次全部成功（18:38:15–18:39:55），因此默认搜索节奏为 `MLOL_SEARCH_MIN_INTERVAL_MS = 10s`。
- 被限流后的处理：全局冷却 + 指数退避重试（30 秒起翻倍，上限 10 分钟，最多 12 次尝试，总等待约 75 分钟，覆盖实测冷却时长）；玩家离开当前对局后停止重试。
- 缓存：结果按 Riot ID（小写去空白）缓存并持久化到 `<userData>/mlol-profile-cache.json`：
  - 成功：6 小时
  - 未找到 / 有歧义 / 隐藏：30 分钟（负面缓存）
  - 普通错误：60 秒
  - 限流 / 未登录：不缓存
  - 最多保留 2000 条，写入有 1 秒防抖，应用退出时也会刷盘。

## 数据来源与风险说明

- 性别与 IP 属地是掌盟独有的数据，没有第三方替代来源；其它站点即使展示也是转发同一套接口。
- 本功能只调用掌盟 App 接口（`https://mlol.qt.qq.com`，UA `lolapp/12.8.1 (Android)`），不调用 LCU / Riot 接口，也不会修改游戏客户端或游戏数据。
- 风险集中在掌盟 / QQ 账号的访问风控：正常按需查询表现为搜索限流，极端情况可能需要重新验证登录；登录还会与手机端掌盟互斥（同账号只能单设备在线）。如担心，可使用小号 QQ 授权，或保持自动查询关闭、仅在需要时手动点击查询。
- 登录会话与查询缓存只保存在本机 `userData` 目录。

## 实现位置

| 位置                                                                                                        | 说明                                                                                                                                                                                                                                                       |
| ----------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/shared/http-api-axios-helper/mlol/`                                                                    | 掌盟 HTTP 客户端：搜索、资料查询、QQ 登录 / 票据刷新、错误分类（`isAuthError` / `isHiddenError` / `isRateLimit`）、Cookie 构造                                                                                                                             |
| `src/shared/shards/mlol/index.ts`                                                                           | 共享类型（`MlolPlayerProfileSnapshot`、`MlolPlayerLookupStatus` 等）与默认设置                                                                                                                                                                             |
| `src/main/shards/mlol/`                                                                                     | 主进程 shard `mlol-main`：`account-controller`（账号状态与票据刷新）、`qq-login-window-controller`（内置扫码授权窗口）、`profile-loader`（查询队列 / 限流退避 / 缓存）、`profile-cache-store`（磁盘缓存）、`session-store`（登录态持久化）、`ipc-handlers` |
| `src/renderer-shared/shards/mlol/`                                                                          | 渲染进程 shard `mlol-renderer`（注册于主窗口与对局进行窗口），同步设置与资料快照，提供 `lookupPlayer` 等 IPC 调用                                                                                                                                          |
| `src/renderer-shared/components/ongoing-game-panel/widgets/player-info-card/player-card-tags/tags/mlol.tsx` | 玩家卡片标签组件（`mlol-profile`）                                                                                                                                                                                                                         |
| `src/renderer/src-main-window/components/settings-modal/MlolSettings.vue`                                   | 设置弹窗「掌盟」标签页                                                                                                                                                                                                                                     |
| `src/shared/i18n/{zh-CN,en}/renderer/{settings,ongoing-game}.yaml`                                          | 中英文文案                                                                                                                                                                                                                                                 |

## 构建与发布（fork）

- 推送 `dev` 会触发 `.github/workflows/ci-release.yml` 的 `Build Releases`，发布 prerelease `League Akari Dev Prerelease #N (<sha>)`，资产为 `league-akari-win-x64.7z`（fork 上仅构建 Windows）。
- Windows 解压请使用较短路径（如 `C:\Users\<name>\Downloads\LeagueAkari-dev-<sha>\`），路径过长可能丢失文件；完整解压应包含 99 个文件，且 `resources/app.asar.unpacked/node_modules/league-akari-native-win32` 存在。
- 调试日志：日志默认级别为 `error`，需要把 `%APPDATA%\league-akari\base-config.json` 中的 `logLevel` 改为 `debug`，才能看到 `掌盟资料 <玩家ID> -> ok/...` 等查询日志。

## 测试

```sh
node node_modules/vitest/vitest.mjs run \
  src/shared/http-api-axios-helper/mlol/index.test.ts \
  src/main/shards/mlol/profile-loader.test.ts \
  src/renderer-shared/components/ongoing-game-panel/widgets/player-info-card/player-card-tags
```

覆盖：接口解析与限流识别、查询队列（缓存 / 负面缓存 / 重试 / 限流退避 / 磁盘缓存复用）、卡片标签渲染与手动查询交互。
