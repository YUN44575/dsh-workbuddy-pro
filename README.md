# dsh-workbuddy-pro

> 基于 [`LIUFelix2004/dsh-workbuddy`](https://github.com/LIUFelix2004/dsh-workbuddy)（MIT）二次整合的 **DeepSeek Harness (DSH)** 一体化 WorkBuddy 插件：将账号池接入、原生固定主号/故障兜底、11128 渠道守卫、`dsh-purge` 破甲融合、每日签到去重、可读备份回滚以及 Windows 官方客户端无吊销槽位切换与静默导入收口为单一插件包。

## 核心能力

| 模块 | 说明 |
| :--- | :--- |
| **单路由账号池 + 原生固定主号** | DSH 模型选择器只保留一家 `WorkBuddy`（本地转发 `127.0.0.1:18765/v2`），支持自由切换「自动轮转 / 固定主号 / 只盯此号」，主号 401 时优先用 `refreshToken` 无感续期、失效再切备用号；429/5xx 按模型冷却不连坐其他模型；付费模型自动避让低余额号（免费模型不跳过）；全员 401/403 直传 `401` 避免触发 5× 重试风暴 |
| **11128 渠道守卫 + 请求修复** | 仅安装一层进程内 `fetch` 守卫，自动中性化触发 11128 的 `system`/`developer`/UA 字段（fail-open）；自动修复中断/乱序的 `tool_calls`/`tool` 配对（防 11148）、归一化 `tool_choice`、推理模型 `max_tokens` 下限抬至 512 |
| **`dsh-purge` 破甲融合** | 兼容 `dsh-purge` 与 `dsh-purge-community`，支持 `auto` / `always` / `shell` 模式与尾锚点一键切换 |
| **实时模型目录** | 优先从 `/v2/enterprises/personal/models` 在线拉取（30 分钟缓存），失败自动回落本机产品配置或内置目录 |
| **每日签到与本地去重** | 面板读 `~/.dsh/workbuddy/checkin-log.jsonl` 当日缓存，打开页面 0 上游探测；点击「立即签到」跳过今日已签账号、多账号请求错峰 800ms |
| **可读备份与可用性检测** | 删除/导入/恢复前自动快照，面板按 `MM-DD HH:mm · 原因 · 账号名单` 展示并标注 `可用 / 部分可用 / 全部废弃 / 与当前相同`；支持展开自动去重检测、单条删除、一键清理废弃及可选「全废弃自动删除」（网络波动/429/5xx 不会误删） |
| **用量与积分分页 + 自动对齐余额** | 零额外请求旁路统计「本次开启 DSH」使用过的模型次数/Token/缓存命中率，结合基线与签到增量计算实扣与按倍率分摊积分；支持按天/按启动次查看近 30 天过往记录；点开页面按 60 秒冷却 + 有新对话触发串行自动对齐余额 |
| **官方端离线解密 & 无吊销切槽** | 优先直接离线解密 `auth/` 与 `auth-slots/` 的 `$wbEncrypted`（AES-256-GCM，无需开着官方端、自动保留 `refreshToken` 供 401 续期）；Windows 保留 `scripts/wb-token.ps1` 内存提取兜底与 `WorkBuddy.exe` 一键无吊销切槽/关端 |

## 安装

要求：DeepSeek Harness（`desktop` 或 `web` profile）、Node.js `>= 18`。

### 从 GitHub 安装

```bash
dsh plugin --profile desktop add https://github.com/YUN44575/dsh-workbuddy-pro
```

### 从本地目录链接安装

```bash
dsh plugin --profile desktop add link:/path/to/dsh-workbuddy-pro
```

> 装完后**重启 DSH**。如果此前装过原版 `dsh-workbuddy` 或独立账号管理插件，请先移除旧插件，避免 `18765` 端口与 `/workbuddy/*` 路由冲突。

## 使用注意事项

1. **「注入（破甲）」与 `dsh-purge` 的按预设排除**：本插件的「注入（破甲）」工作在发往 WorkBuddy 网关的底层 HTTP 请求层，无法感知 DSH 预设 ID。**开启后会对所有 WorkBuddy 对话生效，直接无视 `dsh-purge` / `dsh-purge-community` 的「按预设排除」**。如果你希望正常模式（如 `standard` / `chat`）保持干净、只在特定预设下生效，请把本插件的「注入（破甲）」保持**关**，交给 `dsh-purge` 控制（关闭破甲不影响 11128 渠道守卫）。
2. **多账号添加与切号（Windows 推荐）**：优先在高级区使用 **「官方端空白登新号」→ 登录 →「从官方端导入」→「关闭官方端」**，不要在官方客户端内手动点「退出登录」（会主动向服务端注销会话）。平时聊天换号直接在 DSH 卡片点「使用此账号」或用自动轮转即可，不会触发登录风控。
3. **避免双端并发**：静默导入完成后建议点 **「关闭官方端」**，避免官方端后台与 DSH 同时刷新同一账号令牌。

## 可选配置

在对应 profile 的 `cordis.patch.yml` 中覆盖配置（全部可选）：

```yaml
- id: dsh-workbuddy-pro
  name: dsh-workbuddy-pro
  config:
    settingsNamespace: llm-pi-ai
    poolPort: 18765
    workbuddyExePath: "" # 留空自动探测常见 Windows 安装路径，也可设环境变量 WORKBUDDY_EXE_PATH
```

## 数据兼容性

数据文件与原版 `dsh-workbuddy` 完全同源，无缝继承历史数据：

- `~/.dsh/workbuddy/accounts.json` — 账号池主文件（`0600`）
- `~/.dsh/workbuddy/account-manager.json` — 固定主号与 `pinOnly` 设置
- `~/.dsh/workbuddy/settings.json` — 破甲开关与备份自动清理设置
- `~/.dsh/workbuddy/backup-check-cache.json` — 备份令牌指纹检测缓存（不含明文令牌）
- `~/.dsh/workbuddy/checkin-log.jsonl` — 每日签到日志与去重缓存
- `~/.dsh/workbuddy/usage-history.jsonl` — 近 30 天启动周期的模型与积分用量记录
- `~/.dsh/workbuddy/accounts-audit.log` — 备份与变更审计日志
- `~/.workbuddy/auth-slots/<uid>/` — Windows 官方客户端本地槽位存档

## 开发与测试

```bash
npm test
```

## 致谢与协议

- 底层协议接入、模型目录、11128 渠道守卫与 `dsh-purge` 融合源自 [LIUFelix2004/dsh-workbuddy](https://github.com/LIUFelix2004/dsh-workbuddy)（MIT）。
- `$wbEncrypted` 离线解密字段帧格式与密钥派生源自 [dingminhua/dsh-connect-workbuddy](https://github.com/dingminhua/dsh-connect-workbuddy)（MIT, Copyright (c) 2026 LaoDing）。
- `refreshToken` 续期、工具调用配对修复（防 11148）、`tool_choice` 归一化、`max_tokens` 下限、按模型冷却、低余额避让与实时模型目录设计参考自 [2861292267/DSH-Official-WorkBuddy-Credit-Proxy](https://github.com/2861292267/DSH-Official-WorkBuddy-Credit-Proxy)（MIT，基于 [XDTrees/dsh-workbuddy-xdpool](https://github.com/XDTrees/dsh-workbuddy-xdpool)）。
- 本项目沿用 [MIT License](./LICENSE)。仅用于个人学习与本地工作流整合，请遵守相关平台服务条款。
