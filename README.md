# dsh-workbuddy-pro

> 基于 [`LIUFelix2004/dsh-workbuddy`](https://github.com/LIUFelix2004/dsh-workbuddy)（MIT）二次整合的 **DeepSeek Harness (DSH)** 一体化 WorkBuddy 插件：将账号池接入、原生固定主号/故障兜底、11128 渠道守卫、`dsh-purge` 破甲融合、每日签到去重、可读备份回滚以及 Windows 官方客户端无吊销槽位切换与静默导入收口为单一插件包。

## 核心能力

| 模块 | 说明 |
| :--- | :--- |
| **单路由账号池 + 原生固定主号** | DSH 模型选择器只保留一家 `WorkBuddy`（本地转发 `127.0.0.1:18765/v2`），支持自由切换「自动轮转 / 固定主号 / 只盯此号」，主号 401/429 冷却时自动跳过切备用号；无双层 `fetch` 包装，健康计数 100% 对应实际承接账号 |
| **11128 渠道校验守卫** | 仅安装一层进程内 `fetch` 守卫，自动中性化触发 11128 的 `system`/`developer`/UA 字段（fail-open） |
| **`dsh-purge` 破甲融合** | 兼容 `dsh-purge` 与 `dsh-purge-community`，支持 `auto` / `always` / `shell` 模式与尾锚点一键切换 |
| **每日签到与本地去重** | 面板读 `~/.dsh/workbuddy/checkin-log.jsonl` 当日缓存，打开页面 0 上游探测；点击「立即签到」跳过今日已签账号、多账号请求错峰 800ms |
| **可读备份与一键清理** | 删除/导入/恢复前自动快照，面板按 `MM-DD HH:mm · 原因 · 账号名单` 展示，支持一键清理旧备份（留最近 5 份） |
| **Windows 官方端无吊销切槽 & 静默导入** | 内置 `scripts/wb-token.ps1`（兼容 PowerShell 5.1 / 7+）与自动探测 `WorkBuddy.exe`，通过 `~/.workbuddy/auth-slots/<uid>/` 本地换槽（不点官方退出、不吊销旧会话），登录后一键静默导入 |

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
- `~/.dsh/workbuddy/settings.json` — 破甲开关配置
- `~/.dsh/workbuddy/checkin-log.jsonl` — 每日签到日志与去重缓存
- `~/.dsh/workbuddy/accounts-audit.log` — 备份与变更审计日志
- `~/.workbuddy/auth-slots/<uid>/` — Windows 官方客户端本地槽位存档

## 开发与测试

```bash
npm test
```

## 致谢与协议

- 底层协议接入、模型目录、11128 渠道守卫与 `dsh-purge` 融合源自 [LIUFelix2004/dsh-workbuddy](https://github.com/LIUFelix2004/dsh-workbuddy)。
- 本项目沿用 [MIT License](./LICENSE)。仅用于个人学习与本地工作流整合，请遵守相关平台服务条款。
