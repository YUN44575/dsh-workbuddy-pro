/**
 * dsh-workbuddy-pro —— Web 客户端半。
 *
 * 左侧栏常驻入口 + 主区域一体化管理页，全部请求统一走 /workbuddy/* 同源接口。
 */
window.__ModuleLoader__.load({
  id: 'dsh-workbuddy-pro',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const PANEL_ID = 'workbuddy-accounts'
    const NS = 'dsh-workbuddy-pro'
    const API = '/workbuddy'

    const zh = {
      'panel.label': 'WorkBuddy 账号',
      'page.title': 'WorkBuddy 账号池 Pro',
      'page.subtitle': '一体化管理 WorkBuddy 账号池：固定主号或轮转、每日签到、刷新余额、官方端切槽导入与破甲设置。',
      loading: '正在读取账号池…',
      loadFailed: '读取账号池失败：{message}',
      retry: '重试',
      'mode.label': '当前模式',
      'mode.auto': '自动轮转',
      'mode.fixed': '固定使用：{name}',
      'mode.fixedOnly': '固定使用（只盯此号）：{name}',
      empty: '账号池为空，可点「添加账号」或「从官方端导入」添加 WorkBuddy 账号。',
      pinStale: '之前固定的账号已不在账号池中，当前按自动轮转处理。',
      'actions.checkin': '立即签到',
      'actions.checkinBusy': '签到中…',
      'actions.use': '使用此账号',
      'actions.unpin': '取消固定',
      'actions.add': '添加账号',
      'actions.officialImport': '从官方端导入',
      'actions.officialImportBusy': '静默导入中…',
      'actions.officialSwitch': '官方端切此号',
      'actions.officialSwitchBusy': '启动中…',
      'actions.officialNewSlot': '官方端空白登新号',
      'actions.officialClose': '关闭官方端',
      'actions.officialCloseBusy': '关闭中…',
      'actions.refreshToken': '刷新令牌',
      'actions.refreshTokenBusy': '续期中…',
      'actions.refreshBalance': '刷新余额',
      'actions.refreshBalanceBusy': '查询中…',
      'actions.test': '测试',
      'actions.testBusy': '测试中…',
      'actions.remove': '删除',
      'actions.import': '导入并应用',
      'actions.importBusy': '导入中…',
      'actions.applyAll': '全部重新应用',
      'actions.applyAllBusy': '应用中…',
      'official.label': '官方客户端联动',
      'official.hint': '支持离线解密本地登录文件与 auth-slots（无需开着官方端，自动保留 refreshToken 支持 401 无感续期）；切槽不会注销旧号。',
      'official.notFound': '未自动检测到 WorkBuddy.exe（可通过环境变量 WORKBUDDY_EXE_PATH 指定路径）。',
      'official.activeBadge': '官方端当前槽位',
      'official.slotSaved': '已存本地槽位',
      'notice.officialImportDone': '已从官方端静默导入：{names}（无需重启 DSH；{method}）。',
      'notice.officialImportMethodOffline': '离线解密 · 含 refreshToken',
      'notice.officialImportMethodMem': '内存提取',
      'notice.officialImportFailed': '从官方端静默导入失败：{message}',
      'notice.refreshTokenDone': '已为「{name}」续期令牌。',
      'notice.refreshTokenFailed': '续期失败：{message}',
      'notice.officialLaunchRestored': '已恢复「{name}」的本地槽位并启动官方端；打开后点「从官方端导入」即可刷新令牌。',
      'notice.officialLaunchClean': '已保存旧槽位并打开干净的官方端登录页；登录完成后回本页点「从官方端导入」。',
      'notice.officialLaunchAlready': '官方端已是「{name}」槽位并已启动；登录后点「从官方端导入」。',
      'notice.officialLaunchFailed': '切换/启动官方端失败：{message}',
      'notice.officialCloseDone': '已关闭官方 WorkBuddy 客户端。',
      'notice.officialCloseNone': '当前没有运行中的官方 WorkBuddy 客户端。',
      'notice.officialCloseFailed': '关闭官方端失败：{message}',
      'login.title': '添加 WorkBuddy 账号',
      'login.starting': '正在向 WorkBuddy 申请登录链接…',
      'login.waiting':
        '登录页已在浏览器打开。请用要添加的账号登录 WorkBuddy；如果浏览器里已经登录了其他账号，先在登录页切换到目标账号。登录成功后会自动添加并固定使用该账号。',
      'login.waitingDetail': '等待登录完成…',
      'login.linkHint': '登录页打不开时，可复制此链接到浏览器打开：',
      'login.open': '打开登录页',
      'login.cancel': '取消',
      'login.retry': '重新开始',
      'login.close': '关闭',
      'login.expired': '登录等待已超时，请重新开始。',
      'login.failed': '添加账号失败：{message}',
      'login.success': '已添加账号「{name}」，并切换为固定使用。',
      'login.pinnedFailed': '已添加账号「{name}」，但切换失败：{message}',
      'login.statusFailed': '无法读取登录状态，请重试。',
      'badge.current': '当前固定',
      'badge.available': '可用',
      'badge.cooling': '冷却中',
      'badge.authExpired': '需重新登录',
      'badge.authExpiredTitle': '上游返回 401：该账号的登录会话已失效，请重新导入或登录该账号。',
      'badge.unknown': '状态未知',
      'badge.unusable': '不可用',
      'badge.unusableTitle': '该账号缺少访问令牌',
      'badge.autoRefresh': '可自动续期',
      'badge.hits': '已用 {count} 次',
      'models.label': '可用模型',
      'models.count': '{count} 个 · 破甲友好 {friendly}',
      'models.friendly': '破甲友好',
      'models.thinking': '必思考',
      'models.friendlyTitle': '可关闭思考：破甲层更容易生效，硬拒时优先用这些',
      'models.thinkingTitle': '必思考：思考阶段更容易自我审视，硬拒时优先换破甲友好的',
      'models.credits': '积分倍率 {credits}',
      'models.legend': '✅ 破甲友好（可关思考） · 🤔 必思考（思考阶段更容易自我审视，硬拒时优先换 ✅）',
      'models.chips': '模型列表',
      'models.none': '暂无模型',
      'models.all': '全部模型',
      'credits.label': '积分余额',
      'credits.none': '暂无数据',
      'credits.error': '查询失败',
      'credits.remainTotal': '剩余 {remain} / 总计 {total}',
      'credits.remainOnly': '剩余 {remain}',
      'checkin.label': '签到状态',
      'checkin.checked': '今日已签到',
      'checkin.unchecked': '今日未签到',
      'checkin.inactive': '签到活动未开启',
      'checkin.failed': '状态查询失败',
      'checkin.needsLogin': '需要重新登录该账号',
      'checkin.unknown': '今日未查（点「立即签到」检查）',
      'checkin.streak': '连续 {days} 天',
      'notice.pinned': '已固定使用「{name}」，设置已写入本机，重启后仍生效。',
      'notice.auto': '已恢复自动轮转，设置已写入本机，重启后仍生效。',
      'notice.pinFailed': '设置失败：{message}',
      'notice.checkinDone': '签到完成。',
      'notice.checkinSomeFailed': '部分账号签到未成功，详见下方结果。',
      'notice.checkinFailed': '签到请求失败：{message}',
      'results.title': '签到结果',
      'results.claimed': '签到成功，今日 +{credit} 积分（连续 {streak} 天）',
      'results.already': '今日已签到（连续 {streak} 天）',
      'results.inactive': '签到活动当前未开启',
      'results.needsLogin': '需要重新登录该账号',
      'results.unconfirmed': '领取接口返回成功，但复查仍未显示今日已签到，请人工确认',
      'results.error': '签到失败：{message}',
      'results.errorUnknown': '签到失败',
      'advanced.title': '高级：手动导入、注入、官方端与备份',
      'import.hint': '可一次粘贴多个账号：JSON 数组、多个对象拼接，或明文 token JSON。导入后会自动测试并应用账号池。',
      'import.resultsTitle': '导入结果',
      'import.resultOk': '{name} → {models} 个模型',
      'import.resultFail': '{name} — {error}',
      'import.done': '已导入并应用。',
      'import.failed': '导入失败：{message}',
      'notice.balanceDone': '余额已刷新。',
      'notice.balanceSomeFailed': '部分账号余额查询失败，见账号卡片。',
      'notice.balanceFailed': '刷新余额失败：{message}',
      'notice.testDone': '账号测试通过。',
      'notice.testFailedWith': '账号测试未通过：{message}',
      'notice.removed': '已从账号池删除「{name}」。',
      'notice.removeFailed': '删除失败：{message}',
      'notice.removeConfirm': '确认从账号池删除「{name}」？删除前会自动备份当前账号池。',
      'notice.applyDone': '账号池设置已重新应用。',
      'notice.applyFailed': '重新应用失败：{message}',
      'notice.jailbreakDone': '注入设置已更新。',
      'notice.jailbreakFailed': '切换注入失败：{message}',
      'test.label': '最近测试',
      'test.none': '未测试',
      'test.passedShort': '通过',
      'test.failedShort': '失败',
      'jailbreak.label': '注入（破甲）',
      'jailbreak.on': '开 · {mode}{tail}',
      'jailbreak.off': '关',
      'jailbreak.enable': '开启',
      'jailbreak.disable': '关闭',
      'jailbreak.modeToAuto': '改回 auto',
      'jailbreak.modeToAlways': '强制全文注入',
      'jailbreak.tail': ' + 尾锚点',
      'jailbreak.hint':
        '开启后会对发往 WorkBuddy 的所有对话生效，不受 dsh-purge「按预设排除」限制；若只想按预设生效，请保持关闭并交给 dsh-purge 控制（不影响渠道守卫）。',
      'guard.label': '渠道守卫：{text}',
      'guard.ready': '已就绪，尚未触发',
      'guard.rewrites': '已改写 {count} 次（{hits}）',
      'fallback.label': '固定账号兜底',
      'pinOnly.autoLabel': '固定号失效时自动换号',
      'pinOnly.autoHint': '勾选：固定号 401/403/429 时自动改用池内其他账号\n取消勾选：只盯此号，失败就直接报错',
      'pinOnly.onlyState': '只盯此号：失效时不换号',
      'pinOnly.doneOn': '已改为“只盯此号”：固定号失效时不换号。',
      'pinOnly.doneOff': '已改为“自动换号”：固定号失效时会用池内其他账号。',
      'pinOnly.failed': '切换失败：{message}',
      'fallback.info': '固定号不可用时已自动改走备用号 {count} 次',
      'fallback.none': '尚未触发兜底切号（池内仅 1 个号时不会切号）',
      'backup.title': '账号池备份',
      'backup.summary': '共 {total} 份 · 可用 {alive} · 废弃 {dead}',
      'backup.check': '检测可用性',
      'backup.checkBusy': '检测中…',
      'backup.autoDelete': '全废弃自动删除',
      'backup.autoDeleteHint': '检测到备份里所有账号均 401/过期/空池时自动删除；网络波动不会误删',
      'backup.cleanDead': '清理废弃 ({count})',
      'backup.delete': '删除',
      'backup.restore': '恢复',
      'backup.prune': '留最近 5 份',
      'backup.pruneBusy': '清理中…',
      'backup.none': '暂无备份',
      'backup.status.alive': '可用',
      'backup.status.same': '与当前相同',
      'backup.status.partial': '部分可用 {alive}/{total}',
      'backup.status.dead': '全部废弃',
      'backup.status.unknown': '未检测',
      'notice.restored': '已从备份恢复账号池（{name}）。',
      'notice.restoreFailed': '恢复失败：{message}',
      'notice.restoreConfirm': '从备份「{name}」恢复账号池？当前账号列表会被该备份覆盖，旧列表会另存一份快照。',
      'notice.restoreDeadConfirm': '该备份中的账号已全部失效（401/过期），仍要恢复「{name}」吗？',
      'notice.backupChecked': '备份检测完成（探测 {probed} 个令牌）{deleted}',
      'notice.backupCheckedDeleted': '，已自动删除 {count} 份全废弃备份',
      'notice.backupCheckFailed': '检测备份失败：{message}',
      'notice.backupDeleted': '已删除备份「{name}」。',
      'notice.backupDeleteConfirm': '确认删除备份「{name}」？此操作不可恢复。',
      'notice.backupDeadCleaned': '已清理 {removed} 份全废弃备份（剩余 {remaining} 份）。',
      'notice.backupDeadNone': '没有可清理的全废弃备份。',
      'notice.backupDeleteFailed': '删除备份失败：{message}',
      'notice.backupAutoDeleteOn': '已开启「全废弃自动删除」：检测到所有账号均失效的备份会自动清理。',
      'notice.backupAutoDeleteOff': '已关闭「全废弃自动删除」。',
      'notice.pruned': '已清理 {removed} 份旧备份（保留最近 {kept} 份）。',
      'notice.pruneNone': '备份不超过 5 份，无需清理。',
      'notice.pruneFailed': '清理备份失败：{message}',
      'tab.accounts': '账号池',
      'tab.usage': '用量与积分',
      'sync.aligning': '自动对齐余额中…',
      'sync.alignedAt': '余额已对齐 {time}',
      'usage.currentTitle': '本次开启 DSH',
      'usage.startedAt': '启动于 {time}',
      'usage.alignNow': '立即对齐余额',
      'usage.empty': '本次开启 DSH 尚未调用 WorkBuddy 模型。',
      'usage.statCalls': '调用次数',
      'usage.statTokens': '总 Token（缓存命中）',
      'usage.statCredits': '本次实扣积分',
      'usage.colModel': '模型',
      'usage.colCalls': '次数',
      'usage.colTokens': '输入 / 缓存 / 输出',
      'usage.colCredits': '积分消耗',
      'usage.exactTag': '实扣',
      'usage.splitTag': '分摊',
      'usage.pending': '待对齐',
      'usage.checkinAdj': '含签到 +{credit}',
      'usage.balanceIncreased': '期间余额增加',
      'usage.historyTitle': '过往记录（近 30 天）',
      'usage.viewDays': '按天汇总',
      'usage.viewRuns': '按启动记录',
      'usage.runsCount': '{count} 次启动',
      'usage.backfillTag': '历史补录',
      'usage.historyEmpty': '暂无过往记录（产生 WorkBuddy 调用后自动归档，保留最近 30 天）。',
      'usage.unstated': '未统计',
      'usage.partial': '部分未统计',
      'usage.free': '免费',
      'usage.callsChip': '{count} 次',
      'usage.summary': '近 30 天合计：{calls} 次 · {tokens} · 积分 {credits}',
      'usage.summaryUnstated': '（{days} 天积分未统计，仅统计了有余额基线的记录）',
    }

    const en = {
      'panel.label': 'WorkBuddy accounts',
      'page.title': 'WorkBuddy Pool Pro',
      'page.subtitle':
        'All-in-one WorkBuddy pool: pin or rotate accounts, check in, refresh balances, official app slot bridge, and injection.',
      loading: 'Reading the account pool…',
      loadFailed: 'Could not read the account pool: {message}',
      retry: 'Retry',
      'mode.label': 'Current mode',
      'mode.auto': 'Automatic rotation',
      'mode.fixed': 'Pinned: {name}',
      'mode.fixedOnly': 'Pinned (pin only): {name}',
      empty: 'The account pool is empty. Use "Add account" or "Import from official app" to get started.',
      pinStale: 'The previously pinned account is no longer in the pool; automatic rotation is active.',
      'actions.checkin': 'Check in now',
      'actions.checkinBusy': 'Checking in…',
      'actions.use': 'Use this account',
      'actions.unpin': 'Unpin',
      'actions.add': 'Add account',
      'actions.officialImport': 'Import from official app',
      'actions.officialImportBusy': 'Importing…',
      'actions.officialSwitch': 'Open in official app',
      'actions.officialSwitchBusy': 'Launching…',
      'actions.officialNewSlot': 'New login in official app',
      'actions.officialClose': 'Close official app',
      'actions.officialCloseBusy': 'Closing…',
      'actions.refreshToken': 'Refresh token',
      'actions.refreshTokenBusy': 'Refreshing…',
      'actions.refreshBalance': 'Refresh balances',
      'actions.refreshBalanceBusy': 'Querying…',
      'actions.test': 'Test',
      'actions.testBusy': 'Testing…',
      'actions.remove': 'Remove',
      'actions.import': 'Import and apply',
      'actions.importBusy': 'Importing…',
      'actions.applyAll': 'Re-apply all',
      'actions.applyAllBusy': 'Applying…',
      'official.label': 'Official client bridge',
      'official.hint':
        'Supports offline decryption of local auth & auth-slots (no running app required; preserves refreshToken for 401 auto-renewal). Switching slots never logs out the previous session.',
      'official.notFound': 'WorkBuddy.exe was not detected automatically (set WORKBUDDY_EXE_PATH if installed elsewhere).',
      'official.activeBadge': 'Active official slot',
      'official.slotSaved': 'Slot saved',
      'notice.officialImportDone': 'Silently imported from official app: {names} ({method}; no DSH restart needed).',
      'notice.officialImportMethodOffline': 'offline decrypt · refreshToken saved',
      'notice.officialImportMethodMem': 'memory scan',
      'notice.officialImportFailed': 'Silent import failed: {message}',
      'notice.refreshTokenDone': 'Refreshed token for "{name}".',
      'notice.refreshTokenFailed': 'Token refresh failed: {message}',
      'notice.officialLaunchRestored': 'Restored slot for "{name}" and launched official app. Click "Import from official app" once ready.',
      'notice.officialLaunchClean': 'Saved previous slot and launched official app for a clean sign-in. Return here and click "Import from official app".',
      'notice.officialLaunchAlready': 'Official app launched on "{name}" slot. Click "Import from official app" once ready.',
      'notice.officialLaunchFailed': 'Could not launch official app: {message}',
      'notice.officialCloseDone': 'Closed the official WorkBuddy client.',
      'notice.officialCloseNone': 'Official WorkBuddy client is not running.',
      'notice.officialCloseFailed': 'Could not close official app: {message}',
      'login.title': 'Add a WorkBuddy account',
      'login.starting': 'Requesting a WorkBuddy login link…',
      'login.waiting':
        'The login page is open in your browser. Sign in with the account to add. The account is added and pinned automatically once login succeeds.',
      'login.waitingDetail': 'Waiting for the login to finish…',
      'login.linkHint': 'If the login page does not open, copy this link into your browser:',
      'login.open': 'Open login page',
      'login.cancel': 'Cancel',
      'login.retry': 'Start again',
      'login.close': 'Close',
      'login.expired': 'The login wait timed out. Start again.',
      'login.failed': 'Could not add the account: {message}',
      'login.success': 'Added "{name}" and pinned it for use.',
      'login.pinnedFailed': 'Added "{name}", but pinning it failed: {message}',
      'login.statusFailed': 'Could not read the login status. Try again.',
      'badge.current': 'Pinned',
      'badge.available': 'Available',
      'badge.cooling': 'Cooling down',
      'badge.authExpired': 'Sign in again',
      'badge.authExpiredTitle': 'Upstream returned 401: this account session is no longer valid. Re-import or sign in again.',
      'badge.unknown': 'Status unknown',
      'badge.unusable': 'Unavailable',
      'badge.unusableTitle': 'This account has no access token',
      'badge.autoRefresh': 'Auto-refresh',
      'badge.hits': '{count} reqs',
      'models.label': 'Available models',
      'models.count': '{count} models · {friendly} jailbreak-friendly',
      'models.friendly': 'Jailbreak-friendly',
      'models.thinking': 'Thinking only',
      'models.friendlyTitle': 'Thinking can be disabled: jailbreak text works more reliably; try these first if refused',
      'models.thinkingTitle': 'Thinking only: model reviews itself while thinking; switch to a jailbreak-friendly model if refused',
      'models.credits': 'Credit multiplier {credits}',
      'models.legend': '✅ jailbreak-friendly (thinking can be disabled) · 🤔 thinking only (prefer ✅ if refused)',
      'models.chips': 'Model list',
      'models.none': 'No models',
      'models.all': 'All models',
      'credits.label': 'Credit balance',
      'credits.none': 'No data',
      'credits.error': 'Query failed',
      'credits.remainTotal': '{remain} remaining / {total} total',
      'credits.remainOnly': '{remain} remaining',
      'checkin.label': 'Daily check-in',
      'checkin.checked': 'Checked in today',
      'checkin.unchecked': 'Not checked in today',
      'checkin.inactive': 'Check-in is inactive',
      'checkin.failed': 'Status query failed',
      'checkin.needsLogin': 'Sign in to this account again',
      'checkin.unknown': 'Not checked today (click Check in)',
      'checkin.streak': '{days}-day streak',
      'notice.pinned': 'Pinned to "{name}". Saved locally across restarts.',
      'notice.auto': 'Automatic rotation restored. Saved locally across restarts.',
      'notice.pinFailed': 'Could not save the setting: {message}',
      'notice.checkinDone': 'Check-in finished.',
      'notice.checkinSomeFailed': 'Some accounts did not check in; see results below.',
      'notice.checkinFailed': 'Check-in request failed: {message}',
      'results.title': 'Check-in results',
      'results.claimed': 'Checked in, +{credit} credits today ({streak}-day streak)',
      'results.already': 'Already checked in today ({streak}-day streak)',
      'results.inactive': 'Check-in is currently inactive',
      'results.needsLogin': 'Sign in to this account again',
      'results.unconfirmed': 'Claim succeeded but status still does not show today checked in; verify manually',
      'results.error': 'Check-in failed: {message}',
      'results.errorUnknown': 'Check-in failed',
      'advanced.title': 'Advanced: manual import, injection, official app & backups',
      'import.hint': 'Paste one or more accounts as JSON array or objects. Imported accounts are tested and applied automatically.',
      'import.resultsTitle': 'Import results',
      'import.resultOk': '{name} → {models} models',
      'import.resultFail': '{name} — {error}',
      'import.done': 'Imported and applied.',
      'import.failed': 'Import failed: {message}',
      'notice.balanceDone': 'Balances refreshed.',
      'notice.balanceSomeFailed': 'Some accounts failed the balance query; see cards.',
      'notice.balanceFailed': 'Could not refresh balances: {message}',
      'notice.testDone': 'Account test passed.',
      'notice.testFailedWith': 'Account test failed: {message}',
      'notice.removed': 'Removed "{name}" from the pool.',
      'notice.removeFailed': 'Could not remove the account: {message}',
      'notice.removeConfirm': 'Remove "{name}" from the pool? A backup snapshot is saved automatically first.',
      'notice.applyDone': 'The account pool settings were applied again.',
      'notice.applyFailed': 'Could not apply settings: {message}',
      'notice.jailbreakDone': 'Injection settings updated.',
      'notice.jailbreakFailed': 'Could not change injection settings: {message}',
      'test.label': 'Last test',
      'test.none': 'Not tested',
      'test.passedShort': 'Passed',
      'test.failedShort': 'Failed',
      'jailbreak.label': 'Injection (jailbreak)',
      'jailbreak.on': 'On · {mode}{tail}',
      'jailbreak.off': 'Off',
      'jailbreak.enable': 'Enable',
      'jailbreak.disable': 'Disable',
      'jailbreak.modeToAuto': 'Back to auto',
      'jailbreak.modeToAlways': 'Force full text',
      'jailbreak.tail': ' + tail anchor',
      'jailbreak.hint':
        'When enabled, applies to all WorkBuddy chats and ignores dsh-purge preset exclusions. Keep it off to let dsh-purge control per-preset injection (channel guard stays active).',
      'guard.label': 'Channel guard: {text}',
      'guard.ready': 'ready, not triggered yet',
      'guard.rewrites': '{count} rewrites ({hits})',
      'fallback.label': 'Pinned failover',
      'pinOnly.autoLabel': 'Fail over when pinned account fails',
      'pinOnly.autoHint': 'Checked: on 401/403/429 fall back to another pooled account\nUnchecked: pin only, fail without switching',
      'pinOnly.onlyState': 'Pin only: do not switch when unavailable',
      'pinOnly.doneOn': 'Pin-only enabled: a failed pinned account will not switch.',
      'pinOnly.doneOff': 'Failover enabled: a failed pinned account will use another pooled account.',
      'pinOnly.failed': 'Could not switch: {message}',
      'fallback.info': 'Fell back to backup account {count} time(s) because the pinned account was unavailable',
      'fallback.none': 'No failover triggered yet',
      'backup.title': 'Account pool backups',
      'backup.summary': 'Total {total} · usable {alive} · dead {dead}',
      'backup.check': 'Check availability',
      'backup.checkBusy': 'Checking…',
      'backup.autoDelete': 'Auto-delete dead',
      'backup.autoDeleteHint': 'Automatically delete backups where every account is 401/expired/empty; network errors never mark dead',
      'backup.cleanDead': 'Clean dead ({count})',
      'backup.delete': 'Delete',
      'backup.restore': 'Restore',
      'backup.prune': 'Keep latest 5',
      'backup.pruneBusy': 'Pruning…',
      'backup.none': 'No backups',
      'backup.status.alive': 'Usable',
      'backup.status.same': 'Matches current',
      'backup.status.partial': 'Partial {alive}/{total}',
      'backup.status.dead': 'All dead',
      'backup.status.unknown': 'Unchecked',
      'notice.restored': 'Restored the account pool from "{name}".',
      'notice.restoreFailed': 'Could not restore: {message}',
      'notice.restoreConfirm': 'Restore the account pool from "{name}"? The current list is snapshotted first.',
      'notice.restoreDeadConfirm': 'Every account in "{name}" is invalid (401/expired). Still restore it?',
      'notice.backupChecked': 'Backup check finished (probed {probed} token(s)){deleted}',
      'notice.backupCheckedDeleted': ', auto-deleted {count} dead backup(s)',
      'notice.backupCheckFailed': 'Could not check backups: {message}',
      'notice.backupDeleted': 'Deleted backup "{name}".',
      'notice.backupDeleteConfirm': 'Delete backup "{name}"? This cannot be undone.',
      'notice.backupDeadCleaned': 'Cleaned {removed} dead backup(s) ({remaining} remaining).',
      'notice.backupDeadNone': 'No dead backups to clean.',
      'notice.backupDeleteFailed': 'Could not delete backup: {message}',
      'notice.backupAutoDeleteOn': 'Auto-delete dead backups enabled.',
      'notice.backupAutoDeleteOff': 'Auto-delete dead backups disabled.',
      'notice.pruned': 'Removed {removed} old backup(s), kept latest {kept}.',
      'notice.pruneNone': '5 or fewer backups exist; nothing to prune.',
      'notice.pruneFailed': 'Could not prune backups: {message}',
      'tab.accounts': 'Accounts',
      'tab.usage': 'Usage & Credits',
      'sync.aligning': 'Syncing balances…',
      'sync.alignedAt': 'Synced {time}',
      'usage.currentTitle': 'Current DSH session',
      'usage.startedAt': 'Started {time}',
      'usage.alignNow': 'Sync balances',
      'usage.empty': 'No WorkBuddy model calls in this DSH session yet.',
      'usage.statCalls': 'Calls',
      'usage.statTokens': 'Tokens (cache hit)',
      'usage.statCredits': 'Credits spent',
      'usage.colModel': 'Model',
      'usage.colCalls': 'Calls',
      'usage.colTokens': 'Input / Cache / Output',
      'usage.colCredits': 'Credits',
      'usage.exactTag': 'exact',
      'usage.splitTag': 'est.',
      'usage.pending': 'pending',
      'usage.checkinAdj': 'incl. +{credit} check-in',
      'usage.balanceIncreased': 'balance increased',
      'usage.historyTitle': 'History (last 30 days)',
      'usage.viewDays': 'By day',
      'usage.viewRuns': 'By launch',
      'usage.runsCount': '{count} launches',
      'usage.backfillTag': 'backfilled',
      'usage.historyEmpty': 'No past records yet (saved automatically after WorkBuddy calls, kept for 30 days).',
      'usage.unstated': 'n/a',
      'usage.partial': 'partly n/a',
      'usage.free': 'free',
      'usage.callsChip': '{count} calls',
      'usage.summary': 'Last 30 days: {calls} calls · {tokens} · credits {credits}',
      'usage.summaryUnstated': ' ({days} day(s) without credit data; only baselined runs counted)',
    }

    const CSS = `
.wba-page {
  box-sizing: border-box;
  width: 100%;
  height: 100%;
  min-height: 0;
  overflow: auto;
  padding: 20px clamp(12px, 3%, 32px) 32px;
  color: var(--dsw-alias-label-primary);
  font: inherit;
  font-size: var(--dsh-content-font-size, 14px);
  line-height: 1.55;
  container: wba-page / inline-size;
}
.wba-page * { box-sizing: border-box; }
.wba-head { display: flex; flex-direction: column; gap: 4px; margin-top: 8px; }
.wba-head h1 { margin: 0; font-size: 1.3em; font-weight: 600; letter-spacing: 0.01em; overflow-wrap: anywhere; }
.wba-head p { margin: 0; font-size: 0.86em; color: var(--dsw-alias-label-secondary); }
.wba-notices { display: flex; flex-direction: column; gap: 8px; margin-top: 14px; }
.wba-notice {
  padding: 8px 12px;
  border-radius: 8px;
  border: 1px solid var(--dsw-alias-border-l2);
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-secondary);
  font-size: 0.86em;
  overflow-wrap: anywhere;
}
.wba-notice[data-tone="ok"] {
  border-color: color-mix(in srgb, var(--dsw-alias-state-success-primary) 40%, var(--dsw-alias-border-l2));
  color: var(--dsw-alias-state-success-primary);
}
.wba-notice[data-tone="warn"] {
  border-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 40%, var(--dsw-alias-border-l2));
  color: var(--dsw-alias-state-warn-primary);
}
.wba-notice[data-tone="error"] {
  border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 45%, var(--dsw-alias-border-l2));
  color: var(--dsw-alias-state-error-primary);
}
.wba-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px 16px;
  margin-top: 18px;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--dsw-alias-border-l1);
}
.wba-mode { display: flex; flex-wrap: wrap; align-items: baseline; gap: 6px; min-width: 0; font-size: 0.9em; color: var(--dsw-alias-label-secondary); }
.wba-mode strong { color: var(--dsw-alias-label-primary); font-weight: 600; overflow-wrap: anywhere; }
.wba-check { display: inline-flex; align-items: center; gap: 4px; font-size: 0.82em; color: var(--dsw-alias-label-secondary); cursor: pointer; white-space: nowrap; }
.wba-check input { margin: 0; accent-color: var(--dsw-alias-brand-primary); }
.wba-actions { display: flex; flex-wrap: wrap; gap: 8px; }
.wba-btn {
  display: inline-block;
  font: inherit;
  font-size: 0.9em;
  line-height: 1.2;
  padding: 7px 12px;
  border-radius: 8px;
  border: 1px solid var(--dsw-alias-border-l2);
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-primary);
  cursor: pointer;
  white-space: nowrap;
  text-decoration: none;
}
.wba-btn:hover:not(:disabled) { border-color: var(--dsw-alias-label-secondary); }
.wba-btn:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; }
.wba-btn:disabled { opacity: 0.45; cursor: default; }
.wba-btn-primary {
  background: var(--dsw-alias-label-primary);
  border-color: var(--dsw-alias-label-primary);
  color: var(--dsw-alias-bg-base);
  font-weight: 600;
}
.wba-btn-primary:hover:not(:disabled) { opacity: 0.88; border-color: var(--dsw-alias-label-primary); }
.wba-btn-small { padding: 5px 10px; font-size: 0.82em; }
.wba-loading, .wba-empty {
  margin: 20px 0 0;
  color: var(--dsw-alias-label-secondary);
  font-size: 0.9em;
}
.wba-list { display: flex; flex-direction: column; gap: 10px; margin-top: 16px; }
.wba-card {
  min-width: 0;
  padding: 14px 16px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 10px;
  background: var(--dsw-alias-bg-layer-1);
}
.wba-card[data-current="true"] {
  border-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 45%, var(--dsw-alias-border-l1));
  box-shadow: inset 3px 0 0 var(--dsw-alias-brand-primary);
}
.wba-card-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px 12px; }
.wba-name-row { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 8px; min-width: 0; }
.wba-name { font-size: 1em; font-weight: 600; overflow-wrap: anywhere; }
.wba-badge {
  display: inline-flex;
  align-items: center;
  padding: 1px 8px;
  border-radius: 999px;
  border: 1px solid var(--dsw-alias-border-l2);
  color: var(--dsw-alias-label-secondary);
  font-size: 0.78em;
  line-height: 1.6;
  white-space: nowrap;
}
.wba-badge[data-tone="brand"] {
  color: var(--dsw-alias-brand-primary);
  border-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 40%, var(--dsw-alias-border-l2));
}
.wba-badge[data-tone="ok"] {
  color: var(--dsw-alias-state-success-primary);
  border-color: color-mix(in srgb, var(--dsw-alias-state-success-primary) 36%, var(--dsw-alias-border-l2));
}
.wba-badge[data-tone="warn"] {
  color: var(--dsw-alias-state-warn-primary);
  border-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 36%, var(--dsw-alias-border-l2));
}
.wba-badge[data-tone="bad"] {
  color: var(--dsw-alias-state-error-primary);
  border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 40%, var(--dsw-alias-border-l2));
}
.wba-facts {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
  gap: 10px 18px;
  margin: 12px 0 0;
  padding: 0;
}
.wba-fact { min-width: 0; }
.wba-fact dt { margin: 0; font-size: 0.8em; color: var(--dsw-alias-label-secondary); }
.wba-fact dd { margin: 2px 0 0; font-size: 0.92em; overflow-wrap: anywhere; }
.wba-fact dd[data-bad="true"] { color: var(--dsw-alias-state-error-primary); }
.wba-span-all { grid-column: 1 / -1; }
.wba-detail { display: block; margin-top: 2px; font-size: 0.86em; color: var(--dsw-alias-label-secondary); overflow-wrap: anywhere; }
.wba-models { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 6px; margin-top: 4px; min-width: 0; }
.wba-models-count { font-size: 0.82em; color: var(--dsw-alias-label-secondary); white-space: nowrap; }
.wba-chip { display: inline-flex; align-items: center; gap: 3px; padding: 1px 7px; border-radius: 999px; border: 1px solid var(--dsw-alias-border-l2); font-size: 0.76em; line-height: 1.6; white-space: nowrap; cursor: default; }
.wba-chip[data-tone="ok"] { color: var(--dsw-alias-state-success-primary); border-color: color-mix(in srgb, var(--dsw-alias-state-success-primary) 36%, var(--dsw-alias-border-l2)); background: color-mix(in srgb, var(--dsw-alias-state-success-primary) 8%, transparent); }
.wba-chip[data-tone="idle"] { color: var(--dsw-alias-label-secondary); background: var(--dsw-alias-bg-layer-2); }
.wba-model-sheet { margin-top: 12px; padding: 10px 12px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 10px; background: var(--dsw-alias-bg-layer-2); }
.wba-model-sheet-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 6px 10px; margin-bottom: 6px; }
.wba-model-sheet-title { font-size: 0.86em; color: var(--dsw-alias-label-secondary); }
.wba-models-grid { display: flex; flex-wrap: wrap; gap: 6px; max-height: 200px; overflow: auto; }
.wba-results {
  margin-top: 14px;
  padding: 12px 14px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 10px;
  background: var(--dsw-alias-bg-layer-1);
}
.wba-results h2 { margin: 0 0 8px; font-size: 0.95em; font-weight: 600; }
.wba-results ul { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 6px; }
.wba-results li { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 10px; font-size: 0.88em; min-width: 0; }
.wba-results li[data-ok="false"] { color: var(--dsw-alias-state-error-primary); }
.wba-result-name { font-weight: 600; overflow-wrap: anywhere; }
.wba-result-text { overflow-wrap: anywhere; }
.wba-modal-backdrop {
  position: fixed;
  inset: 0;
  z-index: 1000;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  background: rgba(0, 0, 0, 0.45);
}
.wba-modal {
  width: min(500px, 100%);
  max-height: calc(100vh - 40px);
  overflow: auto;
  padding: 18px 20px;
  border-radius: 12px;
  border: 1px solid var(--dsw-alias-border-l2);
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-primary);
  box-shadow: 0 16px 48px rgba(0, 0, 0, 0.28);
}
.wba-modal h2 { margin: 0 0 10px; font-size: 1.05em; font-weight: 600; }
.wba-modal p { margin: 0 0 8px; font-size: 0.9em; color: var(--dsw-alias-label-secondary); overflow-wrap: anywhere; }
.wba-modal-detail { font-size: 0.82em; color: var(--dsw-alias-label-secondary); overflow-wrap: anywhere; }
.wba-modal-link {
  display: block;
  margin: 0 0 8px;
  font-size: 0.82em;
  color: var(--dsw-alias-brand-primary);
  word-break: break-all;
  user-select: text;
}
.wba-modal-actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; margin-top: 16px; }
.wba-card-actions { display: flex; flex-wrap: wrap; gap: 6px; justify-content: flex-end; }
.wba-btn-danger { color: var(--dsw-alias-state-error-primary); }
.wba-btn-danger:hover:not(:disabled) { border-color: var(--dsw-alias-state-error-primary); }
.wba-advanced {
  margin-top: 18px;
  padding: 12px 14px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 10px;
  background: var(--dsw-alias-bg-layer-1);
}
.wba-advanced summary { cursor: pointer; font-size: 0.9em; color: var(--dsw-alias-label-secondary); }
.wba-advanced[open] summary { color: var(--dsw-alias-label-primary); }
.wba-sub { margin: 10px 0 0; font-size: 0.86em; color: var(--dsw-alias-label-secondary); overflow-wrap: anywhere; }
.wba-field {
  display: block;
  width: 100%;
  min-height: 108px;
  margin-top: 8px;
  padding: 8px 10px;
  resize: vertical;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 8px;
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-primary);
  font: 0.82em/1.5 ui-monospace, SFMono-Regular, Consolas, monospace;
}
.wba-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 10px; }
.wba-log {
  margin-top: 10px;
  padding: 8px 10px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 8px;
  background: var(--dsw-alias-bg-layer-2);
  font: 0.82em/1.6 ui-monospace, SFMono-Regular, Consolas, monospace;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  max-height: 180px;
  overflow: auto;
}
.wba-log [data-ok="false"] { color: var(--dsw-alias-state-error-primary); }
.wba-tabs-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 12px;
  margin-top: 14px;
  border-bottom: 1px solid var(--dsw-alias-border-l1);
}
.wba-tabs { display: inline-flex; align-items: center; gap: 4px; }
.wba-tab {
  position: relative;
  font: inherit;
  font-size: 0.9em;
  padding: 7px 12px 9px;
  border: 0;
  border-bottom: 2px solid transparent;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  cursor: pointer;
  white-space: nowrap;
}
.wba-tab:hover { color: var(--dsw-alias-label-primary); }
.wba-tab[data-active="true"] {
  color: var(--dsw-alias-label-primary);
  font-weight: 600;
  border-bottom-color: var(--dsw-alias-brand-primary);
}
.wba-tab-count {
  margin-left: 5px;
  padding: 0 6px;
  border-radius: 999px;
  background: var(--dsw-alias-bg-layer-2);
  border: 1px solid var(--dsw-alias-border-l2);
  font-size: 0.78em;
  font-weight: 500;
  color: var(--dsw-alias-label-secondary);
}
.wba-sync-meta { font-size: 0.8em; color: var(--dsw-alias-label-secondary); padding-bottom: 6px; }
.wba-usage-wrap { display: flex; flex-direction: column; gap: 12px; margin-top: 16px; }
.wba-usage-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px 12px; }
.wba-usage-title { display: flex; flex-wrap: wrap; align-items: baseline; gap: 8px; }
.wba-usage-title h2 { margin: 0; font-size: 0.98em; font-weight: 600; }
.wba-usage-sub { font-size: 0.8em; color: var(--dsw-alias-label-secondary); }
.wba-usage-stats {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
  gap: 8px 14px;
  margin-top: 12px;
}
.wba-stat dt { margin: 0; font-size: 0.78em; color: var(--dsw-alias-label-secondary); }
.wba-stat dd { margin: 2px 0 0; font-size: 1.05em; font-weight: 600; }
.wba-acc-deltas { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; }
.wba-table-wrap { margin-top: 12px; overflow-x: auto; }
.wba-table { width: 100%; border-collapse: collapse; font-size: 0.86em; }
.wba-table th {
  text-align: left;
  padding: 6px 8px;
  font-weight: 500;
  font-size: 0.86em;
  color: var(--dsw-alias-label-secondary);
  border-bottom: 1px solid var(--dsw-alias-border-l1);
  white-space: nowrap;
}
.wba-table td {
  padding: 7px 8px;
  border-bottom: 1px solid var(--dsw-alias-border-l1);
  vertical-align: middle;
}
.wba-table tr:last-child td { border-bottom: 0; }
.wba-table th.wba-num,
.wba-table td.wba-num,
.wba-num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
.wba-seg { display: inline-flex; border: 1px solid var(--dsw-alias-border-l2); border-radius: 8px; overflow: hidden; }
.wba-seg button {
  font: inherit;
  font-size: 0.8em;
  padding: 4px 10px;
  border: 0;
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-secondary);
  cursor: pointer;
}
.wba-seg button[data-active="true"] {
  background: var(--dsw-alias-label-primary);
  color: var(--dsw-alias-bg-base);
  font-weight: 600;
}
.wba-history-list { display: flex; flex-direction: column; gap: 0; margin-top: 8px; }
.wba-history-row {
  padding: 10px 0;
  border-top: 1px solid var(--dsw-alias-border-l1);
}
.wba-history-row:first-child { border-top: 0; }
.wba-history-top { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 6px 12px; }
.wba-history-key { font-weight: 600; font-size: 0.9em; }
.wba-history-metrics { display: flex; flex-wrap: wrap; gap: 10px; font-size: 0.84em; color: var(--dsw-alias-label-secondary); font-variant-numeric: tabular-nums; }
.wba-history-metrics strong { color: var(--dsw-alias-label-primary); }
.wba-history-models { display: flex; flex-wrap: wrap; gap: 5px; margin-top: 7px; }
.wba-backup-list { display: flex; flex-direction: column; gap: 6px; margin-top: 8px; max-height: 240px; overflow: auto; }
.wba-backup-item { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 6px 10px; }
.wba-backup-meta { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; min-width: 0; }
@container wba-page (max-width: 520px) {
  .wba-facts { grid-template-columns: minmax(0, 1fr); }
}
`

    function AccountsGlyphIcon({ size = 16 }) {
      return h(
        'svg',
        {
          width: size,
          height: size,
          viewBox: '0 0 24 24',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.7,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': true,
          style: { display: 'block' },
        },
        h('rect', { x: 3, y: 4, width: 18, height: 16, rx: 3 }),
        h('circle', { cx: 9, cy: 11, r: 2.2 }),
        h('path', { d: 'M5.8 16.4c.7-1.4 1.9-2.1 3.2-2.1s2.5.7 3.2 2.1' }),
        h('path', { d: 'M15 10h3M15 13h3' }),
      )
    }

    const PENDING = {
      pin: 'pin',
      checkin: 'checkin',
      login: 'login',
      balance: 'balance',
      test: 'test',
      remove: 'remove',
      import: 'import',
      apply: 'apply',
      jailbreak: 'jailbreak',
      officialImport: 'officialImport',
      officialLaunch: 'officialLaunch',
      officialClose: 'officialClose',
      refreshToken: 'refreshToken',
    }

    const IMPORT_EXAMPLE = [
      '{',
      '  "accessToken": "eyJhbGciOiJSUzI1NiIs...",',
      '  "uid": "00000000-0000-0000-0000-000000000000",',
      '  "product": "personal",',
      '  "name": "MyAccount"',
      '}',
    ].join('\n')

    async function callJson(url, init) {
      const response = await fetch(url, {
        ...init,
        headers: { 'content-type': 'application/json', ...(init && init.headers) },
      })
      const text = await response.text()
      let payload
      try {
        payload = text === '' ? {} : JSON.parse(text)
      } catch {
        payload = { ok: false, error: text.slice(0, 300) }
      }
      if (!response.ok && payload.ok !== false) payload.ok = false
      return payload
    }

    function formatNumber(value) {
      return typeof value === 'number' && Number.isFinite(value) ? value.toLocaleString() : '—'
    }

    function formatCredits(value) {
      if (typeof value !== 'number' || !Number.isFinite(value)) return '—'
      return value.toFixed(2)
    }

    function formatSignedCredits(value, plus = false) {
      if (typeof value !== 'number' || !Number.isFinite(value)) return '—'
      const text = formatCredits(value)
      return value > 0 ? `-${text}${plus ? '+' : ''}` : plus ? `${text}+` : text
    }

    function formatTokensCompact(value) {
      const n = Number(value) || 0
      if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`
      if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`
      return String(Math.round(n))
    }

    function formatClock(ms) {
      if (!ms) return ''
      const d = new Date(ms)
      if (Number.isNaN(d.getTime())) return ''
      const pad = (v) => String(v).padStart(2, '0')
      return `${pad(d.getHours())}:${pad(d.getMinutes())}`
    }

    function formatMonthDayClock(ms) {
      if (!ms) return ''
      const d = new Date(ms)
      if (Number.isNaN(d.getTime())) return ''
      const pad = (v) => String(v).padStart(2, '0')
      return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
    }

    function cacheHitPercent(inputTokens, cacheReadTokens) {
      const total = (Number(inputTokens) || 0) + (Number(cacheReadTokens) || 0)
      if (total <= 0) return null
      return Math.round(((Number(cacheReadTokens) || 0) / total) * 100)
    }

    function describeBalance(balance, t) {
      if (balance === null || balance === undefined || typeof balance !== 'object') {
        return { text: t('credits.none'), detail: null, bad: false }
      }
      if (balance.ok === false) {
        return {
          text: t('credits.error'),
          detail: typeof balance.message === 'string' && balance.message !== '' ? balance.message : null,
          bad: true,
        }
      }
      if (typeof balance.remain === 'number' || typeof balance.total === 'number') {
        const remain = formatNumber(balance.remain)
        const total = formatNumber(balance.total)
        const text =
          typeof balance.total === 'number'
            ? t('credits.remainTotal', { remain, total })
            : t('credits.remainOnly', { remain })
        const detail = typeof balance.plan === 'string' && balance.plan !== '' ? balance.plan : null
        return { text, detail, bad: false }
      }
      return { text: t('credits.none'), detail: null, bad: false }
    }

    function describeCheckin(checkin, t) {
      if (checkin === null || checkin === undefined) {
        return { text: t('checkin.unknown'), detail: null, bad: false }
      }
      if (checkin.ok === true) {
        if (checkin.active === false) return { text: t('checkin.inactive'), detail: null, bad: false }
        if (checkin.todayCheckedIn === true) {
          const detail =
            typeof checkin.streakDays === 'number' ? t('checkin.streak', { days: checkin.streakDays }) : null
          return { text: t('checkin.checked'), detail, bad: false }
        }
        return { text: t('checkin.unchecked'), detail: null, bad: false }
      }
      if (checkin.needsLogin === true) {
        return {
          text: t('checkin.needsLogin'),
          detail: typeof checkin.message === 'string' && checkin.message !== '' ? checkin.message : null,
          bad: true,
        }
      }
      return {
        text: t('checkin.failed'),
        detail: typeof checkin.message === 'string' && checkin.message !== '' ? checkin.message : null,
        bad: true,
      }
    }

    function describeModel(model, t) {
      const friendly = model.friendly === true
      const titleParts = [model.id]
      if (typeof model.credits === 'string' && model.credits !== '') titleParts.push(t('models.credits', { credits: model.credits }))
      titleParts.push(friendly ? t('models.friendlyTitle') : t('models.thinkingTitle'))
      return {
        label: friendly ? t('models.friendly') : t('models.thinking'),
        tone: friendly ? 'ok' : 'idle',
        title: titleParts.join(' · '),
      }
    }

    function describeAvailability(account, t) {
      if (account.usable === false) {
        return { text: t('badge.unusable'), tone: 'bad', title: t('badge.unusableTitle') }
      }
      const rejected = (value) => value && value.ok === false && (value.status === 401 || value.status === 403)
      if (rejected(account.lastTest) || rejected(account.balance)) {
        return { text: t('badge.authExpired'), tone: 'bad', title: t('badge.authExpiredTitle') }
      }
      if (account.cooling === true) return { text: t('badge.cooling'), tone: 'warn', title: null }
      if (account.cooling === false) return { text: t('badge.available'), tone: 'ok', title: null }
      return { text: t('badge.unknown'), tone: 'idle', title: null }
    }

    function describeResult(result, t) {
      if (result.needsLogin === true) return t('results.needsLogin')
      if (result.action === 'claimed') {
        return t('results.claimed', { credit: formatNumber(result.credit), streak: result.streakDays ?? '—' })
      }
      if (result.action === 'already') {
        return t('results.already', { streak: result.streakDays ?? '—' })
      }
      if (result.action === 'inactive') return t('results.inactive')
      if (result.action === 'claim-unconfirmed') return t('results.unconfirmed')
      if (typeof result.message === 'string' && result.message !== '') {
        return t('results.error', { message: result.message })
      }
      return t('results.errorUnknown')
    }

    function describeBackupStatus(item, t) {
      const status = item && item.status ? item.status : 'unknown'
      if (status === 'alive') return { text: t('backup.status.alive'), tone: 'ok' }
      if (status === 'partial') {
        return {
          text: t('backup.status.partial', {
            alive: item.aliveCount ?? 0,
            total: item.count ?? 0,
          }),
          tone: 'warn',
        }
      }
      if (status === 'dead') return { text: t('backup.status.dead'), tone: 'bad' }
      return { text: t('backup.status.unknown'), tone: 'idle' }
    }

    function AccountsPage({ t }) {
      const [state, setState] = React.useState(null)
      const [phase, setPhase] = React.useState('loading')
      const [errorMessage, setErrorMessage] = React.useState('')
      const [busy, setBusy] = React.useState('')
      const [notice, setNotice] = React.useState(null)
      const [checkinResults, setCheckinResults] = React.useState(null)
      const [reloadTick, setReloadTick] = React.useState(0)
      const [loginFlow, setLoginFlow] = React.useState(null)
      const [advancedOpen, setAdvancedOpen] = React.useState(false)
      const [importText, setImportText] = React.useState('')
      const [importLog, setImportLog] = React.useState(null)
      const [modelSheet, setModelSheet] = React.useState(null)
      const [backupBusy, setBackupBusy] = React.useState('')
      const [activeTab, setActiveTab] = React.useState('accounts')
      const [historyView, setHistoryView] = React.useState('days')
      const [autoSyncing, setAutoSyncing] = React.useState(false)
      const backupAutoCheckedRef = React.useRef(false)

      const triggerAutoBalanceSync = React.useCallback(async () => {
        setAutoSyncing(true)
        try {
          const payload = await callJson(`${API}/balance`, {
            method: 'POST',
            body: JSON.stringify({ auto: true }),
          })
          if (payload && payload.state && payload.skipped !== true) {
            setState(payload.state)
          }
        } catch {
          // silent background sync
        } finally {
          setAutoSyncing(false)
        }
      }, [])

      async function refreshRoutesBalance(routes) {
        let latest = null
        for (const route of routes || []) {
          if (typeof route !== 'string' || route === '') continue
          try {
            const payload = await callJson(`${API}/balance`, {
              method: 'POST',
              body: JSON.stringify({ route }),
            })
            if (payload && payload.state) latest = payload.state
          } catch {
            // ignore single balance refresh error
          }
        }
        return latest
      }

      React.useEffect(() => {
        let cancelled = false
        const run = async () => {
          setPhase('loading')
          setErrorMessage('')
          const result = await callJson(`${API}/state`).catch((error) => ({
            ok: false,
            error: String(error && error.message ? error.message : error),
          }))
          if (cancelled) return
          if (!result || result.ok === false) {
            setErrorMessage(result && result.error ? String(result.error) : 'unknown error')
            setPhase('error')
            return
          }
          setState(result)
          setPhase('ready')
          if (Array.isArray(result.accounts) && result.accounts.length > 0) {
            triggerAutoBalanceSync()
          }
        }
        run()
        return () => {
          cancelled = true
        }
      }, [reloadTick, triggerAutoBalanceSync])

      React.useEffect(() => {
        if (activeTab !== 'usage' || phase !== 'ready') return
        if (state && Array.isArray(state.accounts) && state.accounts.length > 0) {
          triggerAutoBalanceSync()
        }
      }, [activeTab, phase, triggerAutoBalanceSync])

      React.useEffect(() => {
        let cancelled = false
        const restore = async () => {
          let payload = null
          try {
            payload = await callJson(`${API}/login/status`)
          } catch {
            payload = null
          }
          if (cancelled || payload === null) return
          if (payload.status === 'waiting' && typeof payload.authUrl === 'string' && payload.authUrl !== '') {
            setLoginFlow({
              status: 'waiting',
              authUrl: payload.authUrl,
              message: typeof payload.message === 'string' ? payload.message : '',
            })
          } else if (payload.status === 'success') {
            const name = (payload.account && (payload.account.name || payload.account.route)) || ''
            setNotice(
              payload.pinned === false
                ? { tone: 'warn', text: t('login.pinnedFailed', { name, message: payload.pinError ? String(payload.pinError) : '' }) }
                : { tone: 'ok', text: t('login.success', { name }) },
            )
            const addedRoute = payload.account && typeof payload.account.route === 'string' ? payload.account.route : null
            const updated = addedRoute ? await refreshRoutesBalance([addedRoute]) : null
            if (!cancelled && updated) setState(updated)
            setReloadTick((tick) => tick + 1)
          } else if (payload.status === 'failed') {
            setLoginFlow({ status: 'failed', message: typeof payload.message === 'string' ? payload.message : '' })
          } else if (payload.status === 'expired') {
            setLoginFlow({ status: 'expired' })
          }
        }
        restore()
        return () => {
          cancelled = true
        }
      }, [t])

      const loginWaiting = loginFlow !== null && loginFlow.status === 'waiting'

      React.useEffect(() => {
        if (!loginWaiting) return undefined
        let cancelled = false
        let timer = null
        let failures = 0
        const tick = async () => {
          let payload = null
          try {
            payload = await callJson(`${API}/login/status`)
          } catch (error) {
            payload = { ok: false, error: String(error && error.message ? error.message : error) }
          }
          if (cancelled) return
          if (payload !== null && payload.status === 'waiting') {
            if (typeof payload.message === 'string' && payload.message !== '') {
              setLoginFlow((prev) =>
                prev === null || prev.status !== 'waiting' ? prev : { ...prev, message: payload.message },
              )
            }
            timer = setTimeout(tick, 2000)
            return
          }
          if (payload !== null && payload.status === 'success') {
            const name = (payload.account && (payload.account.name || payload.account.route)) || ''
            setLoginFlow(null)
            setNotice(
              payload.pinned === false
                ? { tone: 'warn', text: t('login.pinnedFailed', { name, message: payload.pinError ? String(payload.pinError) : '' }) }
                : { tone: 'ok', text: t('login.success', { name }) },
            )
            const addedRoute = payload.account && typeof payload.account.route === 'string' ? payload.account.route : null
            const updated = addedRoute ? await refreshRoutesBalance([addedRoute]) : null
            if (!cancelled && updated) setState(updated)
            setReloadTick((tickCount) => tickCount + 1)
            return
          }
          if (payload !== null && payload.status === 'expired') {
            setLoginFlow({ status: 'expired' })
            return
          }
          if (payload !== null && payload.status === 'failed') {
            setLoginFlow({ status: 'failed', message: typeof payload.message === 'string' ? payload.message : '' })
            return
          }
          if (payload !== null && (payload.status === 'idle' || payload.status === 'cancelled')) {
            setLoginFlow(null)
            return
          }
          failures += 1
          if (failures >= 5) {
            setLoginFlow({
              status: 'failed',
              message: payload && payload.error ? String(payload.error) : t('login.statusFailed'),
            })
            return
          }
          timer = setTimeout(tick, 2000)
        }
        timer = setTimeout(tick, 1500)
        return () => {
          cancelled = true
          if (timer !== null) clearTimeout(timer)
        }
      }, [loginWaiting, t])

      const pinnedRoute = state && state.pin ? state.pin.route : null
      const accounts = state && Array.isArray(state.accounts) ? state.accounts : []
      const pinnedName =
        pinnedRoute === null
          ? ''
          : (accounts.find((account) => account.route === pinnedRoute) || {}).name || pinnedRoute

      async function setPinOnly(next) {
        if (busy !== '') return
        setBusy(PENDING.pin)
        setNotice(null)
        try {
          const payload = await callJson(`${API}/pin`, {
            method: 'POST',
            body: JSON.stringify({ route: pinnedRoute, pinOnly: next === true }),
          })
          if (payload && payload.ok === true && payload.state) {
            setState(payload.state)
            setNotice({ tone: 'ok', text: t(next === true ? 'pinOnly.doneOn' : 'pinOnly.doneOff') })
          } else {
            setNotice({
              tone: 'error',
              text: t('pinOnly.failed', { message: payload && payload.error ? String(payload.error) : 'unknown error' }),
            })
          }
        } catch (error) {
          setNotice({
            tone: 'error',
            text: t('pinOnly.failed', { message: String(error && error.message ? error.message : error) }),
          })
        } finally {
          setBusy('')
        }
      }

      async function setPinned(route) {
        if (busy !== '') return
        setBusy(PENDING.pin)
        setNotice(null)
        try {
          const payload = await callJson(`${API}/pin`, {
            method: 'POST',
            body: JSON.stringify({ route }),
          })
          if (payload && payload.ok === true && payload.state) {
            setState(payload.state)
            if (route === null) {
              setNotice({ tone: 'ok', text: t('notice.auto') })
            } else {
              const target = accounts.find((account) => account.route === route)
              setNotice({ tone: 'ok', text: t('notice.pinned', { name: target ? target.name : route }) })
            }
          } else {
            setNotice({
              tone: 'error',
              text: t('notice.pinFailed', { message: payload && payload.error ? String(payload.error) : 'unknown error' }),
            })
          }
        } catch (error) {
          setNotice({
            tone: 'error',
            text: t('notice.pinFailed', { message: String(error && error.message ? error.message : error) }),
          })
        } finally {
          setBusy('')
        }
      }

      async function runCheckin() {
        if (busy !== '') return
        setBusy(PENDING.checkin)
        setNotice(null)
        setCheckinResults(null)
        try {
          const payload = await callJson(`${API}/checkin`, { method: 'POST', body: '{}' })
          if (payload && payload.state) setState(payload.state)
          const results = payload && Array.isArray(payload.results) ? payload.results : []
          if (results.length > 0) setCheckinResults(results)
          if (payload && payload.ok === true) {
            setNotice({ tone: 'ok', text: t('notice.checkinDone') })
          } else if (payload && payload.error) {
            setNotice({ tone: 'error', text: t('notice.checkinFailed', { message: String(payload.error) }) })
          } else {
            setNotice({ tone: 'error', text: t('notice.checkinSomeFailed') })
          }
          const claimedRoutes = results
            .filter((result) => result && result.action === 'claimed' && typeof result.route === 'string')
            .map((result) => result.route)
          if (claimedRoutes.length > 0) {
            const updated = await refreshRoutesBalance(claimedRoutes)
            if (updated) setState(updated)
          }
        } catch (error) {
          setNotice({
            tone: 'error',
            text: t('notice.checkinFailed', { message: String(error && error.message ? error.message : error) }),
          })
        } finally {
          setBusy('')
        }
      }

      async function beginLogin() {
        if (busy !== '') return
        setNotice(null)
        setLoginFlow({ status: 'starting' })
        setBusy(PENDING.login)
        try {
          const payload = await callJson(`${API}/login/start`, { method: 'POST', body: '{}' })
          if (payload && payload.ok === true && typeof payload.authUrl === 'string' && payload.authUrl !== '') {
            try {
              window.open(payload.authUrl, '_blank')
            } catch {
              // modal link remains clickable
            }
            setLoginFlow({ status: 'waiting', authUrl: payload.authUrl, message: '' })
          } else {
            setLoginFlow({
              status: 'failed',
              message: payload && payload.error ? String(payload.error) : 'unknown error',
            })
          }
        } catch (error) {
          setLoginFlow({ status: 'failed', message: String(error && error.message ? error.message : error) })
        } finally {
          setBusy('')
        }
      }

      async function cancelLogin() {
        try {
          await callJson(`${API}/login/cancel`, { method: 'POST', body: '{}' })
        } catch {
          // ignore
        }
        setLoginFlow(null)
      }

      async function refreshBalances() {
        if (busy !== '') return
        setBusy(PENDING.balance)
        setNotice(null)
        try {
          const payload = await callJson(`${API}/balance`, { method: 'POST', body: '{}' })
          if (payload && payload.state) setState(payload.state)
          if (payload && payload.ok === true) {
            setNotice({ tone: 'ok', text: t('notice.balanceDone') })
          } else if (payload && payload.error) {
            setNotice({ tone: 'error', text: t('notice.balanceFailed', { message: String(payload.error) }) })
          } else {
            setNotice({ tone: 'warn', text: t('notice.balanceSomeFailed') })
          }
        } catch (error) {
          setNotice({
            tone: 'error',
            text: t('notice.balanceFailed', { message: String(error && error.message ? error.message : error) }),
          })
        } finally {
          setBusy('')
        }
      }

      async function testPoolAccount(route) {
        if (busy !== '') return
        setBusy(PENDING.test)
        setNotice(null)
        try {
          const payload = await callJson(`${API}/test`, { method: 'POST', body: JSON.stringify({ route }) })
          if (payload && payload.state) setState(payload.state)
          if (payload && payload.ok === true) {
            setNotice({ tone: 'ok', text: t('notice.testDone') })
          } else {
            const message =
              (payload && payload.result && payload.result.message) ||
              (payload && payload.error) ||
              t('test.failedShort')
            setNotice({ tone: 'error', text: t('notice.testFailedWith', { message: String(message) }) })
          }
        } catch (error) {
          setNotice({
            tone: 'error',
            text: t('notice.testFailedWith', { message: String(error && error.message ? error.message : error) }),
          })
        } finally {
          setBusy('')
        }
      }

      async function removePoolAccount(route, name) {
        if (busy !== '') return
        let confirmed = false
        try {
          confirmed = window.confirm(t('notice.removeConfirm', { name: name || route }))
        } catch {
          confirmed = false
        }
        if (!confirmed) return
        setBusy(PENDING.remove)
        setNotice(null)
        try {
          const payload = await callJson(`${API}/remove`, { method: 'POST', body: JSON.stringify({ route }) })
          if (payload && payload.state) setState(payload.state)
          if (payload && payload.ok === true) {
            setNotice({ tone: 'ok', text: t('notice.removed', { name: name || route }) })
          } else {
            setNotice({
              tone: 'error',
              text: t('notice.removeFailed', { message: payload && payload.error ? String(payload.error) : 'unknown error' }),
            })
          }
        } catch (error) {
          setNotice({
            tone: 'error',
            text: t('notice.removeFailed', { message: String(error && error.message ? error.message : error) }),
          })
        } finally {
          setBusy('')
        }
      }

      async function importAccounts() {
        if (busy !== '' || importText.trim() === '') return
        setBusy(PENDING.import)
        setNotice(null)
        setImportLog(null)
        try {
          const payload = await callJson(`${API}/import`, {
            method: 'POST',
            body: JSON.stringify({ text: importText, test: true }),
          })
          if (payload && payload.state) setState(payload.state)
          const results = payload && Array.isArray(payload.results) ? payload.results : []
          if (results.length > 0) {
            setImportLog(
              results.map((item, index) => {
                if (item && item.ok === true) {
                  return {
                    key: `${item.route || index}`,
                    ok: true,
                    text: t('import.resultOk', { name: (item && item.name) || `#${index + 1}`, models: item.models ?? 0 }),
                  }
                }
                return {
                  key: `${item && item.route ? item.route : index}`,
                  ok: false,
                  text: t('import.resultFail', {
                    name: (item && item.name) || `#${index + 1}`,
                    error: (item && item.error) || 'unknown error',
                  }),
                }
              }),
            )
          }
          if (payload && payload.ok === true) {
            setImportText('')
            setNotice({ tone: 'ok', text: t('import.done') })
          } else {
            setNotice({
              tone: 'error',
              text: t('import.failed', { message: payload && payload.error ? String(payload.error) : t('import.resultsTitle') }),
            })
          }
        } catch (error) {
          setNotice({
            tone: 'error',
            text: t('import.failed', { message: String(error && error.message ? error.message : error) }),
          })
        } finally {
          setBusy('')
        }
      }

      async function applyPoolSettings() {
        if (busy !== '') return
        setBusy(PENDING.apply)
        setNotice(null)
        try {
          const payload = await callJson(`${API}/apply`, { method: 'POST', body: '{}' })
          if (payload && payload.state) setState(payload.state)
          if (payload && payload.ok === true) {
            setNotice({ tone: 'ok', text: t('notice.applyDone') })
          } else {
            setNotice({
              tone: 'error',
              text: t('notice.applyFailed', { message: payload && payload.error ? String(payload.error) : 'unknown error' }),
            })
          }
        } catch (error) {
          setNotice({
            tone: 'error',
            text: t('notice.applyFailed', { message: String(error && error.message ? error.message : error) }),
          })
        } finally {
          setBusy('')
        }
      }

      async function restoreBackup(item) {
        const name = typeof item === 'string' ? item : item && item.name ? item.name : ''
        const display = (typeof item === 'object' && item && item.label) || name
        if (name === '' || backupBusy !== '' || busy !== '') return
        let confirmed = false
        try {
          const confirmKey =
            typeof item === 'object' && item && item.status === 'dead'
              ? 'notice.restoreDeadConfirm'
              : 'notice.restoreConfirm'
          confirmed = window.confirm(t(confirmKey, { name: display }))
        } catch {
          confirmed = false
        }
        if (!confirmed) return
        setBackupBusy(name)
        setNotice(null)
        try {
          const payload = await callJson(`${API}/accounts/restore`, { method: 'POST', body: JSON.stringify({ name }) })
          if (payload && payload.state) setState(payload.state)
          if (payload && payload.ok === true) {
            setNotice({ tone: 'ok', text: t('notice.restored', { name: display }) })
          } else {
            setNotice({
              tone: 'error',
              text: t('notice.restoreFailed', { message: payload && payload.error ? String(payload.error) : 'unknown error' }),
            })
          }
        } catch (error) {
          setNotice({
            tone: 'error',
            text: t('notice.restoreFailed', { message: String(error && error.message ? error.message : error) }),
          })
        } finally {
          setBackupBusy('')
        }
      }

      const checkBackups = React.useCallback(
        async ({ auto = false, force = false } = {}) => {
          if (backupBusy !== '' && auto) return
          if (!auto) {
            if (backupBusy !== '' || busy !== '') return
            setNotice(null)
          }
          setBackupBusy('__check__')
          try {
            const payload = await callJson(`${API}/accounts/backups/check`, {
              method: 'POST',
              body: JSON.stringify({ auto, force }),
            })
            if (payload && payload.state) setState(payload.state)
            if (payload && payload.ok === true) {
              const autoDeleted = Number(payload.autoDeleted) || 0
              if (!auto || autoDeleted > 0) {
                const deletedText =
                  autoDeleted > 0 ? t('notice.backupCheckedDeleted', { count: autoDeleted }) : ''
                setNotice({
                  tone: 'ok',
                  text: t('notice.backupChecked', { probed: Number(payload.probed) || 0, deleted: deletedText }),
                })
              }
            } else if (!auto) {
              setNotice({
                tone: 'error',
                text: t('notice.backupCheckFailed', {
                  message: payload && payload.error ? String(payload.error) : 'unknown error',
                }),
              })
            }
          } catch (error) {
            if (!auto) {
              setNotice({
                tone: 'error',
                text: t('notice.backupCheckFailed', {
                  message: String(error && error.message ? error.message : error),
                }),
              })
            }
          } finally {
            setBackupBusy('')
          }
        },
        [backupBusy, busy, t],
      )

      React.useEffect(() => {
        if (!advancedOpen) {
          backupAutoCheckedRef.current = false
          return
        }
        if (backupAutoCheckedRef.current || phase !== 'ready' || !state) return
        const summary = state.backupSummary
        if (!summary) return
        if (summary.unknown > 0 || (summary.autoDeleteDead && summary.dead > 0)) {
          backupAutoCheckedRef.current = true
          checkBackups({ auto: true })
        }
      }, [advancedOpen, phase, state, checkBackups])

      async function deleteBackup(item) {
        const name = typeof item === 'string' ? item : item && item.name ? item.name : ''
        const display = (typeof item === 'object' && item && item.label) || name
        if (name === '' || backupBusy !== '' || busy !== '') return
        if (!(typeof item === 'object' && item && item.status === 'dead')) {
          let confirmed = false
          try {
            confirmed = window.confirm(t('notice.backupDeleteConfirm', { name: display }))
          } catch {
            confirmed = false
          }
          if (!confirmed) return
        }
        setBackupBusy(`del:${name}`)
        setNotice(null)
        try {
          const payload = await callJson(`${API}/accounts/backups/delete`, {
            method: 'POST',
            body: JSON.stringify({ name }),
          })
          if (payload && payload.state) setState(payload.state)
          if (payload && payload.ok === true) {
            setNotice({ tone: 'ok', text: t('notice.backupDeleted', { name: display }) })
          } else {
            setNotice({
              tone: 'error',
              text: t('notice.backupDeleteFailed', {
                message: payload && payload.error ? String(payload.error) : 'unknown error',
              }),
            })
          }
        } catch (error) {
          setNotice({
            tone: 'error',
            text: t('notice.backupDeleteFailed', {
              message: String(error && error.message ? error.message : error),
            }),
          })
        } finally {
          setBackupBusy('')
        }
      }

      async function cleanDeadBackups() {
        if (backupBusy !== '' || busy !== '') return
        setBackupBusy('__clean_dead__')
        setNotice(null)
        try {
          const payload = await callJson(`${API}/accounts/backups/delete`, {
            method: 'POST',
            body: JSON.stringify({ mode: 'dead' }),
          })
          if (payload && payload.state) setState(payload.state)
          if (payload && payload.ok === true) {
            setNotice({
              tone: 'ok',
              text:
                payload.removed > 0
                  ? t('notice.backupDeadCleaned', { removed: payload.removed, remaining: payload.remaining ?? 0 })
                  : t('notice.backupDeadNone'),
            })
          } else {
            setNotice({
              tone: 'error',
              text: t('notice.backupDeleteFailed', {
                message: payload && payload.error ? String(payload.error) : 'unknown error',
              }),
            })
          }
        } catch (error) {
          setNotice({
            tone: 'error',
            text: t('notice.backupDeleteFailed', {
              message: String(error && error.message ? error.message : error),
            }),
          })
        } finally {
          setBackupBusy('')
        }
      }

      async function toggleAutoDeleteDead(next) {
        if (backupBusy !== '' || busy !== '') return
        setBackupBusy('__auto_del__')
        setNotice(null)
        let shouldCheckNow = false
        try {
          const payload = await callJson(`${API}/accounts/backups/settings`, {
            method: 'POST',
            body: JSON.stringify({ autoDeleteDead: next === true }),
          })
          if (payload && payload.state) setState(payload.state)
          if (payload && payload.ok === true) {
            setNotice({
              tone: 'ok',
              text: t(next === true ? 'notice.backupAutoDeleteOn' : 'notice.backupAutoDeleteOff'),
            })
            const summary = payload.state && payload.state.backupSummary
            if (next === true && summary && (summary.dead > 0 || summary.unknown > 0)) {
              shouldCheckNow = true
            }
          } else {
            setNotice({
              tone: 'error',
              text: t('notice.backupDeleteFailed', {
                message: payload && payload.error ? String(payload.error) : 'unknown error',
              }),
            })
          }
        } catch (error) {
          setNotice({
            tone: 'error',
            text: t('notice.backupDeleteFailed', {
              message: String(error && error.message ? error.message : error),
            }),
          })
        } finally {
          setBackupBusy('')
        }
        if (shouldCheckNow) {
          await checkBackups({ auto: false, force: false })
        }
      }

      async function pruneBackups() {
        if (backupBusy !== '' || busy !== '') return
        setBackupBusy('__prune__')
        setNotice(null)
        try {
          const payload = await callJson(`${API}/accounts/backups/prune`, { method: 'POST', body: '{}' })
          if (payload && payload.state) setState(payload.state)
          if (payload && payload.ok === true) {
            setNotice({
              tone: 'ok',
              text:
                payload.removed > 0
                  ? t('notice.pruned', { removed: payload.removed, kept: payload.kept })
                  : t('notice.pruneNone'),
            })
          } else {
            setNotice({
              tone: 'error',
              text: t('notice.pruneFailed', { message: payload && payload.error ? String(payload.error) : 'unknown error' }),
            })
          }
        } catch (error) {
          setNotice({
            tone: 'error',
            text: t('notice.pruneFailed', { message: String(error && error.message ? error.message : error) }),
          })
        } finally {
          setBackupBusy('')
        }
      }

      async function toggleJailbreak(patch) {
        if (busy !== '') return
        setBusy(PENDING.jailbreak)
        setNotice(null)
        try {
          const payload = await callJson(`${API}/jailbreak`, { method: 'POST', body: JSON.stringify(patch) })
          if (payload && payload.state) setState(payload.state)
          if (payload && payload.ok === true) {
            setNotice({ tone: 'ok', text: t('notice.jailbreakDone') })
          } else {
            setNotice({
              tone: 'error',
              text: t('notice.jailbreakFailed', { message: payload && payload.error ? String(payload.error) : 'unknown error' }),
            })
          }
        } catch (error) {
          setNotice({
            tone: 'error',
            text: t('notice.jailbreakFailed', { message: String(error && error.message ? error.message : error) }),
          })
        } finally {
          setBusy('')
        }
      }

      async function importFromOfficial() {
        if (busy !== '') return
        setBusy(PENDING.officialImport)
        setNotice(null)
        try {
          const payload = await callJson(`${API}/official/import`, { method: 'POST', body: '{}' })
          if (payload && payload.state) setState(payload.state)
          if (payload && payload.ok === true) {
            const items = Array.isArray(payload.imported) ? payload.imported : []
            const names = items.map((item) => (item && (item.name || item.uid)) || 'WorkBuddy').join('、') || '当前账号'
            const method =
              payload.method === 'offline-decrypt'
                ? t('notice.officialImportMethodOffline')
                : t('notice.officialImportMethodMem')
            setNotice({ tone: 'ok', text: t('notice.officialImportDone', { names, method }) })
          } else {
            setNotice({
              tone: 'error',
              text: t('notice.officialImportFailed', {
                message: payload && payload.error ? String(payload.error) : 'unknown error',
              }),
            })
          }
        } catch (error) {
          setNotice({
            tone: 'error',
            text: t('notice.officialImportFailed', { message: String(error && error.message ? error.message : error) }),
          })
        } finally {
          setBusy('')
        }
      }

      async function launchOfficialSlot(account, fresh) {
        if (busy !== '') return
        setBusy(PENDING.officialLaunch)
        setNotice(null)
        try {
          const body = {
            route: account && account.route ? account.route : undefined,
            uid: account && account.uid ? account.uid : undefined,
            fresh: fresh === true,
          }
          const payload = await callJson(`${API}/official/launch`, { method: 'POST', body: JSON.stringify(body) })
          if (payload && payload.state) setState(payload.state)
          if (payload && payload.ok === true) {
            const label = (account && (account.name || account.route)) || ''
            const key =
              payload.mode === 'restored'
                ? 'notice.officialLaunchRestored'
                : payload.mode === 'already-active'
                  ? 'notice.officialLaunchAlready'
                  : 'notice.officialLaunchClean'
            setNotice({ tone: 'ok', text: t(key, { name: label }) })
          } else {
            setNotice({
              tone: 'error',
              text: t('notice.officialLaunchFailed', {
                message: payload && payload.error ? String(payload.error) : 'unknown error',
              }),
            })
          }
        } catch (error) {
          setNotice({
            tone: 'error',
            text: t('notice.officialLaunchFailed', { message: String(error && error.message ? error.message : error) }),
          })
        } finally {
          setBusy('')
        }
      }

      async function refreshAccountTokenAction(route, name) {
        if (busy !== '') return
        setBusy(PENDING.refreshToken)
        setNotice(null)
        try {
          const payload = await callJson(`${API}/refresh`, { method: 'POST', body: JSON.stringify({ route }) })
          if (payload && payload.state) setState(payload.state)
          if (payload && payload.ok === true) {
            setNotice({ tone: 'ok', text: t('notice.refreshTokenDone', { name: name || route }) })
          } else {
            setNotice({
              tone: 'error',
              text: t('notice.refreshTokenFailed', {
                message: payload && payload.error ? String(payload.error) : 'unknown error',
              }),
            })
          }
        } catch (error) {
          setNotice({
            tone: 'error',
            text: t('notice.refreshTokenFailed', { message: String(error && error.message ? error.message : error) }),
          })
        } finally {
          setBusy('')
        }
      }

      async function closeOfficialApp() {
        if (busy !== '') return
        setBusy(PENDING.officialClose)
        setNotice(null)
        try {
          const payload = await callJson(`${API}/official/close`, { method: 'POST', body: '{}' })
          if (payload && payload.state) setState(payload.state)
          if (payload && payload.ok === true) {
            setNotice({ tone: 'ok', text: t(payload.closed ? 'notice.officialCloseDone' : 'notice.officialCloseNone') })
          } else {
            setNotice({
              tone: 'error',
              text: t('notice.officialCloseFailed', {
                message: payload && payload.error ? String(payload.error) : 'unknown error',
              }),
            })
          }
        } catch (error) {
          setNotice({
            tone: 'error',
            text: t('notice.officialCloseFailed', { message: String(error && error.message ? error.message : error) }),
          })
        } finally {
          setBusy('')
        }
      }

      const notices = []
      if (state && state.pin && state.pin.stale === true) {
        notices.push({ key: 'stale', tone: 'warn', text: t('pinStale') })
      }
      if (notice) notices.push({ key: 'action', tone: notice.tone, text: notice.text })

      const official = state && state.official ? state.official : null
      const usageData = state && state.usage ? state.usage : null
      const currentUsage = usageData && usageData.current ? usageData.current : null
      const historyUsage = usageData && usageData.history ? usageData.history : { days: [], runs: [] }
      const lastSyncedAt = (() => {
        const fromMeta = usageData && usageData.sync ? Number(usageData.sync.lastSyncedAt) || 0 : 0
        const fromAccs = accounts.reduce(
          (max, acc) => Math.max(max, Number(acc && acc.balance && acc.balance.fetchedAt) || 0),
          0,
        )
        return Math.max(fromMeta, fromAccs)
      })()

      function renderUsageTab() {
        const cur = currentUsage || {
          startedAt: Date.now(),
          calls: 0,
          inputTokens: 0,
          cacheReadTokens: 0,
          outputTokens: 0,
          totalTokens: 0,
          spentCredits: null,
          hasCreditData: false,
          pendingSync: false,
          models: [],
          accounts: [],
        }
        const curCachePct = cacheHitPercent(cur.inputTokens, cur.cacheReadTokens)
        const tokenStatText =
          cur.totalTokens > 0
            ? curCachePct !== null
              ? `${formatTokensCompact(cur.totalTokens)}（${curCachePct}%）`
              : formatTokensCompact(cur.totalTokens)
            : '0'
        const creditStatNode =
          cur.calls === 0
            ? '0'
            : cur.hasCreditData && typeof cur.spentCredits === 'number'
              ? cur.pendingSync
                ? [
                    h('span', { key: 'v' }, formatCredits(cur.spentCredits)),
                    h(
                      'span',
                      { key: 'p', className: 'wba-usage-sub', style: { fontWeight: 400, marginLeft: '6px' } },
                      t('usage.pending'),
                    ),
                  ]
                : formatCredits(cur.spentCredits)
              : t('usage.pending')

        const currentCard = h(
          'section',
          { key: 'usage-current', className: 'wba-card' },
          h(
            'div',
            { className: 'wba-usage-head' },
            h(
              'div',
              { className: 'wba-usage-title' },
              h('h2', null, t('usage.currentTitle')),
              h('span', { className: 'wba-usage-sub' }, t('usage.startedAt', { time: formatClock(cur.startedAt) })),
            ),
            h(
              'button',
              {
                type: 'button',
                className: 'wba-btn wba-btn-small',
                disabled: busy !== '' || accounts.length === 0,
                onClick: refreshBalances,
              },
              busy === PENDING.balance ? t('actions.refreshBalanceBusy') : t('usage.alignNow'),
            ),
          ),
          h(
            'dl',
            { className: 'wba-usage-stats' },
            h(
              'div',
              { className: 'wba-stat' },
              h('dt', null, t('usage.statCalls')),
              h('dd', null, formatNumber(cur.calls)),
            ),
            h(
              'div',
              { className: 'wba-stat' },
              h('dt', null, t('usage.statTokens')),
              h('dd', null, tokenStatText),
            ),
            h(
              'div',
              { className: 'wba-stat' },
              h('dt', null, t('usage.statCredits')),
              h('dd', null, creditStatNode),
            ),
          ),
          Array.isArray(cur.accounts) && cur.accounts.length > 0
            ? h(
                'div',
                { className: 'wba-acc-deltas' },
                cur.accounts.map((acc) => {
                  const parts = [acc.name || acc.route]
                  if (typeof acc.baselineRemain === 'number' && typeof acc.latestRemain === 'number') {
                    parts.push(`${formatCredits(acc.baselineRemain)} → ${formatCredits(acc.latestRemain)}`)
                  }
                  if (acc.balanceIncreased) {
                    parts.push(t('usage.balanceIncreased'))
                  } else if (typeof acc.spentCredits === 'number') {
                    parts.push(formatSignedCredits(acc.spentCredits))
                  }
                  if (acc.checkinBonus > 0) {
                    parts.push(t('usage.checkinAdj', { credit: formatNumber(acc.checkinBonus) }))
                  }
                  return h('span', { key: acc.route, className: 'wba-badge', 'data-tone': 'idle' }, parts.join(' · '))
                }),
              )
            : null,
          cur.calls === 0 || !Array.isArray(cur.models) || cur.models.length === 0
            ? h('p', { className: 'wba-sub' }, t('usage.empty'))
            : h(
                'div',
                { className: 'wba-table-wrap' },
                h(
                  'table',
                  { className: 'wba-table' },
                  h(
                    'thead',
                    null,
                    h(
                      'tr',
                      null,
                      h('th', null, t('usage.colModel')),
                      h('th', { className: 'wba-num' }, t('usage.colCalls')),
                      h('th', { className: 'wba-num' }, t('usage.colTokens')),
                      h('th', { className: 'wba-num' }, t('usage.colCredits')),
                    ),
                  ),
                  h(
                    'tbody',
                    null,
                    cur.models.map((m) => {
                      const hitPct = cacheHitPercent(m.inputTokens, m.cacheReadTokens)
                      const tokenText =
                        m.totalTokens > 0
                          ? `${formatTokensCompact(m.inputTokens)} / ${formatTokensCompact(m.cacheReadTokens)}${hitPct !== null ? ` (${hitPct}%)` : ''} / ${formatTokensCompact(m.outputTokens)}`
                          : '—'
                      let creditCell
                      if (m.creditsRate === 0) {
                        creditCell = [
                          h('span', { key: 'v' }, '0.00'),
                          ' ',
                          h('span', { key: 't', className: 'wba-usage-sub' }, t('usage.free')),
                        ]
                      } else if (m.hasCreditData && typeof m.allocatedCredits === 'number') {
                        creditCell = [
                          h('span', { key: 'v' }, formatCredits(m.allocatedCredits)),
                          ' ',
                          h('span', { key: 't', className: 'wba-usage-sub' }, m.exact ? t('usage.exactTag') : t('usage.splitTag')),
                        ]
                      } else {
                        creditCell = h('span', { className: 'wba-usage-sub' }, t('usage.pending'))
                      }
                      return h(
                        'tr',
                        { key: m.model },
                        h(
                          'td',
                          null,
                          h('strong', null, m.name || m.model),
                          m.creditsText
                            ? h('span', { className: 'wba-badge', style: { marginLeft: '6px' } }, m.creditsText)
                            : null,
                        ),
                        h('td', { className: 'wba-num' }, formatNumber(m.calls)),
                        h('td', { className: 'wba-num' }, tokenText),
                        h('td', { className: 'wba-num' }, creditCell),
                      )
                    }),
                  ),
                ),
              ),
        )

        const days = Array.isArray(historyUsage.days) ? historyUsage.days : []
        const runs = Array.isArray(historyUsage.runs) ? historyUsage.runs : []
        const rows = historyView === 'days' ? days : runs
        const sumCalls = days.reduce((s, d) => s + (d.calls || 0), 0)
        const sumTokens = days.reduce((s, d) => s + (d.totalTokens || 0), 0)
        const sumCredits = days.reduce((s, d) => s + (d.hasCreditData && typeof d.spentCredits === 'number' ? d.spentCredits : 0), 0)
        const sumHasCredit = days.some((d) => d.hasCreditData)
        const unstatedDays = days.filter((d) => !d.hasCreditData || d.unstatedCalls > 0).length
        const summaryText =
          t('usage.summary', {
            calls: formatNumber(sumCalls),
            tokens: formatTokensCompact(sumTokens),
            credits: sumHasCredit ? formatSignedCredits(sumCredits, unstatedDays > 0) : t('usage.unstated'),
          }) + (unstatedDays > 0 ? t('usage.summaryUnstated', { days: unstatedDays }) : '')

        const historyCard = h(
          'section',
          { key: 'usage-history', className: 'wba-card' },
          h(
            'div',
            { className: 'wba-usage-head' },
            h('div', { className: 'wba-usage-title' }, h('h2', null, t('usage.historyTitle'))),
            h(
              'div',
              { className: 'wba-seg', role: 'tablist' },
              h(
                'button',
                {
                  type: 'button',
                  role: 'tab',
                  'aria-selected': historyView === 'days' ? 'true' : 'false',
                  'data-active': historyView === 'days' ? 'true' : 'false',
                  onClick: () => setHistoryView('days'),
                },
                t('usage.viewDays'),
              ),
              h(
                'button',
                {
                  type: 'button',
                  role: 'tab',
                  'aria-selected': historyView === 'runs' ? 'true' : 'false',
                  'data-active': historyView === 'runs' ? 'true' : 'false',
                  onClick: () => setHistoryView('runs'),
                },
                t('usage.viewRuns'),
              ),
            ),
          ),
          days.length > 0 ? h('p', { className: 'wba-sub' }, summaryText) : null,
          rows.length === 0
            ? h('p', { className: 'wba-sub' }, t('usage.historyEmpty'))
            : h(
                'div',
                { className: 'wba-history-list' },
                rows.map((item) => {
                  const key = historyView === 'days' ? item.dateKey : item.runId
                  const title =
                    historyView === 'days'
                      ? item.dateKey
                      : `${formatMonthDayClock(item.startedAt)}${item.lastUsedAt ? ` ~ ${formatClock(item.lastUsedAt)}` : ''}`
                  const isBackfill =
                    item.source === 'dsh-session-backfill' || String(item.runId || '').startsWith('backfill-')
                  const sub =
                    historyView === 'days'
                      ? item.runCount > 0 && item.hasBackfill
                        ? `${t('usage.runsCount', { count: item.runCount })} · ${t('usage.backfillTag')}`
                        : item.runCount > 0
                          ? t('usage.runsCount', { count: item.runCount })
                          : item.hasBackfill
                            ? t('usage.backfillTag')
                            : ''
                      : isBackfill
                        ? t('usage.backfillTag')
                        : ''
                  const hitPct = cacheHitPercent(item.inputTokens, item.cacheReadTokens)
                  const modelsList = Array.isArray(item.models) ? item.models : []
                  return h(
                    'div',
                    { key, className: 'wba-history-row' },
                    h(
                      'div',
                      { className: 'wba-history-top' },
                      h(
                        'div',
                        { className: 'wba-usage-title' },
                        h('span', { className: 'wba-history-key' }, title),
                        sub ? h('span', { className: 'wba-usage-sub' }, sub) : null,
                      ),
                      h(
                        'div',
                        { className: 'wba-history-metrics' },
                        h('span', null, `${formatNumber(item.calls)} ${t('usage.colCalls')}`),
                        item.totalTokens > 0
                          ? h(
                              'span',
                              null,
                              `${formatTokensCompact(item.totalTokens)}${hitPct !== null ? ` (${hitPct}%)` : ''}`,
                            )
                          : null,
                        item.hasCreditData && typeof item.spentCredits === 'number'
                          ? h('strong', null, formatSignedCredits(item.spentCredits, item.unstatedCalls > 0))
                          : null,
                        !item.hasCreditData || item.unstatedCalls > 0
                          ? h('span', { className: 'wba-usage-sub' }, item.hasCreditData ? t('usage.partial') : t('usage.unstated'))
                          : null,
                      ),
                    ),
                    modelsList.length > 0
                      ? h(
                          'div',
                          { className: 'wba-history-models' },
                          modelsList.map((m) => {
                            const parts = [
                              m.name || m.model,
                              t('usage.callsChip', { count: formatNumber(m.calls) }),
                              m.totalTokens > 0 ? formatTokensCompact(m.totalTokens) : '—',
                            ]
                            if (m.creditsRate === 0) {
                              parts.push(t('usage.free'))
                            } else if (m.hasCreditData && typeof m.allocatedCredits === 'number') {
                              parts.push(formatSignedCredits(m.allocatedCredits, m.unstatedCalls > 0))
                            } else {
                              parts.push(t('usage.unstated'))
                            }
                            return h('span', { key: m.model, className: 'wba-chip', 'data-tone': 'idle' }, parts.join(' · '))
                          }),
                        )
                      : null,
                  )
                }),
              ),
        )

        return h('div', { key: 'usage-tab', className: 'wba-usage-wrap' }, currentCard, historyCard)
      }

      let body
      if (phase === 'error') {
        body = [
          h(
            'div',
            { key: 'load-error', className: 'wba-notices' },
            h('div', { className: 'wba-notice', 'data-tone': 'error', role: 'alert' }, t('loadFailed', { message: errorMessage })),
          ),
          h(
            'div',
            { key: 'retry', style: { marginTop: '12px' } },
            h('button', { type: 'button', className: 'wba-btn', onClick: () => setReloadTick(reloadTick + 1) }, t('retry')),
          ),
        ]
      } else if (phase === 'loading' && state === null) {
        body = h('p', { key: 'loading', className: 'wba-loading' }, t('loading'))
      } else {
        const list =
          accounts.length === 0
            ? h('p', { key: 'empty', className: 'wba-empty' }, t('empty'))
            : h(
                'div',
                { key: 'list', className: 'wba-list' },
                accounts.map((account) => {
                  const isPinned = pinnedRoute === account.route
                  const availability = describeAvailability(account, t)
                  const balance = describeBalance(account.balance, t)
                  const checkin = describeCheckin(account.checkin, t)
                  return h(
                    'article',
                    {
                      key: account.route,
                      className: 'wba-card',
                      'data-current': isPinned ? 'true' : 'false',
                    },
                    h(
                      'div',
                      { className: 'wba-card-head' },
                      h(
                        'div',
                        { className: 'wba-name-row' },
                        h('span', { className: 'wba-name' }, account.name || account.route),
                        isPinned ? h('span', { className: 'wba-badge', 'data-tone': 'brand' }, t('badge.current')) : null,
                        h(
                          'span',
                          { className: 'wba-badge', 'data-tone': availability.tone, title: availability.title || undefined },
                          availability.text,
                        ),
                        account.hits > 0
                          ? h('span', { className: 'wba-badge', 'data-tone': 'idle' }, t('badge.hits', { count: account.hits }))
                          : null,
                        account.hasRefreshToken === true
                          ? h('span', { className: 'wba-badge', 'data-tone': 'idle' }, t('badge.autoRefresh'))
                          : null,
                        official && official.supported && account.uid && official.currentUid === account.uid
                          ? h('span', { className: 'wba-badge', 'data-tone': 'idle' }, t('official.activeBadge'))
                          : official &&
                              official.supported &&
                              account.uid &&
                              Array.isArray(official.savedSlots) &&
                              official.savedSlots.includes(account.uid)
                            ? h('span', { className: 'wba-badge', 'data-tone': 'idle' }, t('official.slotSaved'))
                            : null,
                      ),
                      h(
                        'div',
                        { className: 'wba-card-actions' },
                        !isPinned && account.usable !== false
                          ? h(
                              'button',
                              {
                                type: 'button',
                                className: 'wba-btn wba-btn-small',
                                disabled: busy !== '',
                                onClick: () => setPinned(account.route),
                              },
                              t('actions.use'),
                            )
                          : null,
                        official && official.supported && official.exeExists
                          ? h(
                              'button',
                              {
                                type: 'button',
                                className: 'wba-btn wba-btn-small',
                                disabled: busy !== '',
                                onClick: () => launchOfficialSlot(account, false),
                              },
                              busy === PENDING.officialLaunch ? t('actions.officialSwitchBusy') : t('actions.officialSwitch'),
                            )
                          : null,
                        account.hasRefreshToken === true && availability.text === t('badge.authExpired')
                          ? h(
                              'button',
                              {
                                type: 'button',
                                className: 'wba-btn wba-btn-small',
                                disabled: busy !== '',
                                onClick: () => refreshAccountTokenAction(account.route, account.name),
                              },
                              busy === PENDING.refreshToken ? t('actions.refreshTokenBusy') : t('actions.refreshToken'),
                            )
                          : null,
                        h(
                          'button',
                          {
                            type: 'button',
                            className: 'wba-btn wba-btn-small',
                            disabled: busy !== '',
                            onClick: () => testPoolAccount(account.route),
                          },
                          busy === PENDING.test ? t('actions.testBusy') : t('actions.test'),
                        ),
                        h(
                          'button',
                          {
                            type: 'button',
                            className: 'wba-btn wba-btn-small wba-btn-danger',
                            disabled: busy !== '',
                            onClick: () => removePoolAccount(account.route, account.name),
                          },
                          t('actions.remove'),
                        ),
                      ),
                    ),
                    h(
                      'dl',
                      { className: 'wba-facts' },
                      h(
                        'div',
                        { className: 'wba-fact' },
                        h('dt', null, t('credits.label')),
                        h(
                          'dd',
                          { 'data-bad': balance.bad ? 'true' : 'false' },
                          balance.text,
                          balance.detail ? h('span', { className: 'wba-detail' }, balance.detail) : null,
                        ),
                      ),
                      h(
                        'div',
                        { className: 'wba-fact' },
                        h('dt', null, t('checkin.label')),
                        h(
                          'dd',
                          { 'data-bad': checkin.bad ? 'true' : 'false' },
                          checkin.text,
                          checkin.detail ? h('span', { className: 'wba-detail' }, checkin.detail) : null,
                        ),
                      ),
                      h(
                        'div',
                        { className: 'wba-fact wba-span-all' },
                        h('dt', null, t('models.label')),
                        h(
                          'dd',
                          null,
                          h(
                            'div',
                            { className: 'wba-models' },
                            (account.models || []).length === 0
                              ? h('span', { className: 'wba-models-count' }, t('models.none'))
                              : h(
                                  React.Fragment,
                                  null,
                                  h(
                                    'span',
                                    { className: 'wba-models-count' },
                                    t('models.count', {
                                      count: account.models.length,
                                      friendly: account.models.filter((m) => m.friendly === true).length,
                                    }),
                                  ),
                                  account.models.slice(0, 6).map((model) => {
                                    const meta = describeModel(model, t)
                                    return h(
                                      'span',
                                      { key: model.id, className: 'wba-chip', 'data-tone': meta.tone, title: meta.title },
                                      `${meta.label} · ${model.name}`,
                                    )
                                  }),
                                  account.models.length > 6
                                    ? h(
                                        'button',
                                        {
                                          type: 'button',
                                          className: 'wba-btn wba-btn-small',
                                          onClick: () => setModelSheet(account.route),
                                        },
                                        `${t('models.all')}（${account.models.length}）`,
                                      )
                                    : null,
                                ),
                          ),
                        ),
                      ),
                      h(
                        'div',
                        { className: 'wba-fact' },
                        h('dt', null, t('test.label')),
                        h(
                          'dd',
                          { 'data-bad': account.lastTest && account.lastTest.ok === false ? 'true' : 'false' },
                          account.lastTest
                            ? account.lastTest.message ||
                                (account.lastTest.ok === true ? t('test.passedShort') : t('test.failedShort'))
                            : t('test.none'),
                        ),
                      ),
                    ),
                  )
                }),
              )

        const modelSheetView =
          modelSheet !== null
            ? (() => {
                const target = accounts.find((account) => account.route === modelSheet)
                if (!target) return null
                const items = Array.isArray(target.models) ? target.models : []
                return h(
                  'section',
                  { key: 'model-sheet', className: 'wba-model-sheet', 'aria-label': t('models.chips') },
                  h(
                    'div',
                    { className: 'wba-model-sheet-head' },
                    h('span', { className: 'wba-model-sheet-title' }, `${t('models.chips')} · ${target.name || target.route}`),
                    h('button', { type: 'button', className: 'wba-btn wba-btn-small', onClick: () => setModelSheet(null) }, t('login.close')),
                  ),
                  h(
                    'div',
                    { className: 'wba-models-grid' },
                    items.map((model) => {
                      const meta = describeModel(model, t)
                      return h(
                        'span',
                        { key: model.id, className: 'wba-chip', 'data-tone': meta.tone, title: meta.title },
                        `${meta.label} · ${model.name}`,
                      )
                    }),
                  ),
                )
              })()
            : null

        const results =
          checkinResults !== null && checkinResults.length > 0
            ? h(
                'section',
                { key: 'results', className: 'wba-results', 'aria-label': t('results.title') },
                h('h2', null, t('results.title')),
                h(
                  'ul',
                  null,
                  checkinResults.map((result) =>
                    h(
                      'li',
                      { key: result.route, 'data-ok': result.ok === true ? 'true' : 'false' },
                      h('span', { className: 'wba-result-name' }, result.name || result.route),
                      h('span', { className: 'wba-result-text' }, describeResult(result, t)),
                    ),
                  ),
                ),
              )
            : null

        const advanced = h(
          'details',
          {
            key: 'advanced',
            className: 'wba-advanced',
            open: advancedOpen,
            onToggle: (event) => setAdvancedOpen(event.currentTarget.open === true),
          },
          h('summary', null, t('advanced.title')),
          h('p', { className: 'wba-sub' }, t('import.hint')),
          h('textarea', {
            className: 'wba-field',
            value: importText,
            placeholder: IMPORT_EXAMPLE,
            spellCheck: false,
            onChange: (event) => setImportText(event.target.value),
          }),
          h(
            'div',
            { className: 'wba-row' },
            h(
              'button',
              {
                type: 'button',
                className: 'wba-btn wba-btn-primary',
                disabled: busy !== '' || importText.trim() === '',
                onClick: importAccounts,
              },
              busy === PENDING.import ? t('actions.importBusy') : t('actions.import'),
            ),
            h(
              'button',
              { type: 'button', className: 'wba-btn', disabled: busy !== '', onClick: applyPoolSettings },
              busy === PENDING.apply ? t('actions.applyAllBusy') : t('actions.applyAll'),
            ),
          ),
          importLog !== null && importLog.length > 0
            ? h(
                'div',
                { className: 'wba-log', role: 'status' },
                importLog.map((item) => h('div', { key: item.key, 'data-ok': item.ok ? 'true' : 'false' }, item.text)),
              )
            : null,
          h(
            'div',
            { className: 'wba-row' },
            h('span', { className: 'wba-sub', style: { marginTop: 0 } }, t('jailbreak.label')),
            h(
              'strong',
              { style: { fontSize: '0.9em' } },
              state && state.jailbreak
                ? state.jailbreak.enabled
                  ? t('jailbreak.on', {
                      mode: state.jailbreak.mode,
                      tail: state.jailbreak.userTail ? t('jailbreak.tail') : '',
                    })
                  : t('jailbreak.off')
                : '—',
            ),
            state && state.jailbreak
              ? h(
                  'button',
                  {
                    type: 'button',
                    className: 'wba-btn wba-btn-small',
                    disabled: busy !== '',
                    onClick: () => toggleJailbreak({ enabled: !state.jailbreak.enabled }),
                  },
                  state.jailbreak.enabled ? t('jailbreak.disable') : t('jailbreak.enable'),
                )
              : null,
            state && state.jailbreak
              ? h(
                  'button',
                  {
                    type: 'button',
                    className: 'wba-btn wba-btn-small',
                    disabled: busy !== '',
                    onClick: () => toggleJailbreak({ mode: state.jailbreak.mode === 'auto' ? 'always' : 'auto' }),
                  },
                  state.jailbreak.mode === 'always' ? t('jailbreak.modeToAuto') : t('jailbreak.modeToAlways'),
                )
              : null,
          ),
          h('p', { className: 'wba-sub' }, t('jailbreak.hint')),
          state && state.guard
            ? h(
                'p',
                { className: 'wba-sub' },
                t('guard.label', {
                  text:
                    state.guard.rewrites > 0
                      ? t('guard.rewrites', { count: state.guard.rewrites, hits: (state.guard.lastHits || []).join(', ') })
                      : t('guard.ready'),
                }),
              )
            : null,
          h(
            'div',
            { className: 'wba-row', style: { alignItems: 'center' } },
            h('span', { className: 'wba-sub', style: { marginTop: 0 } }, t('fallback.label')),
            h(
              'span',
              { className: 'wba-sub', style: { marginTop: 0 } },
              state && state.pinOnly === true
                ? t('pinOnly.onlyState')
                : state && state.fallback && state.fallback.count > 0
                  ? t('fallback.info', { count: state.fallback.count })
                  : t('fallback.none'),
            ),
          ),
          official && official.supported
            ? h(
                React.Fragment,
                null,
                h(
                  'div',
                  { className: 'wba-row', style: { alignItems: 'center' } },
                  h('span', { className: 'wba-sub', style: { marginTop: 0 } }, t('official.label')),
                  official.exeExists
                    ? h(
                        'button',
                        {
                          type: 'button',
                          className: 'wba-btn wba-btn-small',
                          disabled: busy !== '',
                          onClick: () => launchOfficialSlot(null, true),
                        },
                        busy === PENDING.officialLaunch ? t('actions.officialSwitchBusy') : t('actions.officialNewSlot'),
                      )
                    : null,
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'wba-btn wba-btn-small',
                      disabled: busy !== '',
                      onClick: closeOfficialApp,
                    },
                    busy === PENDING.officialClose ? t('actions.officialCloseBusy') : t('actions.officialClose'),
                  ),
                ),
                h('p', { className: 'wba-sub' }, official.exeExists ? t('official.hint') : t('official.notFound')),
              )
            : null,
          h(
            'div',
            { className: 'wba-row', style: { alignItems: 'center' } },
            h('span', { className: 'wba-sub', style: { marginTop: 0 } }, t('backup.title')),
            state && state.backupSummary && state.backupSummary.total > 0
              ? h(
                  'span',
                  { className: 'wba-usage-sub' },
                  t('backup.summary', {
                    total: state.backupSummary.total,
                    alive: state.backupSummary.alive ?? 0,
                    dead: state.backupSummary.dead ?? 0,
                  }),
                )
              : null,
            state && Array.isArray(state.backups) && state.backups.length > 0
              ? [
                  h(
                    'button',
                    {
                      key: 'check',
                      type: 'button',
                      className: 'wba-btn wba-btn-small',
                      disabled: busy !== '' || backupBusy !== '',
                      onClick: () => checkBackups({ auto: false, force: false }),
                    },
                    backupBusy === '__check__' ? t('backup.checkBusy') : t('backup.check'),
                  ),
                  state.backupSummary && state.backupSummary.dead > 0
                    ? h(
                        'button',
                        {
                          key: 'clean-dead',
                          type: 'button',
                          className: 'wba-btn wba-btn-small wba-btn-danger',
                          disabled: busy !== '' || backupBusy !== '',
                          onClick: cleanDeadBackups,
                        },
                        t('backup.cleanDead', { count: state.backupSummary.dead }),
                      )
                    : null,
                  h(
                    'button',
                    {
                      key: 'prune',
                      type: 'button',
                      className: 'wba-btn wba-btn-small',
                      disabled: busy !== '' || backupBusy !== '',
                      onClick: pruneBackups,
                    },
                    backupBusy === '__prune__' ? t('backup.pruneBusy') : t('backup.prune'),
                  ),
                  h(
                    'label',
                    { key: 'auto-del', className: 'wba-check', title: t('backup.autoDeleteHint') },
                    h('input', {
                      type: 'checkbox',
                      checked: Boolean(state.backupSummary && state.backupSummary.autoDeleteDead),
                      disabled: busy !== '' || backupBusy !== '',
                      onChange: (event) => toggleAutoDeleteDead(event.currentTarget.checked),
                    }),
                    h('span', null, t('backup.autoDelete')),
                  ),
                ]
              : h('span', { className: 'wba-sub', style: { marginTop: 0 } }, t('backup.none')),
          ),
          state && Array.isArray(state.backups) && state.backups.length > 0
            ? h(
                'div',
                { className: 'wba-backup-list' },
                state.backups.slice(0, 20).map((item) => {
                  const statusMeta = describeBackupStatus(item, t)
                  return h(
                    'div',
                    {
                      key: item.name,
                      className: 'wba-backup-item',
                      title: item.name,
                    },
                    h(
                      'div',
                      { className: 'wba-backup-meta' },
                      h('span', { className: 'wba-badge', 'data-tone': statusMeta.tone }, statusMeta.text),
                      item.sameAsCurrent
                        ? h('span', { className: 'wba-badge', 'data-tone': 'brand' }, t('backup.status.same'))
                        : null,
                      h(
                        'span',
                        { className: 'wba-sub', style: { marginTop: 0 } },
                        item.label || item.name.replace('accounts.json', ''),
                      ),
                    ),
                    h(
                      'div',
                      { className: 'wba-actions', style: { gap: '6px' } },
                      h(
                        'button',
                        {
                          type: 'button',
                          className: 'wba-btn wba-btn-small',
                          disabled: busy !== '' || backupBusy !== '',
                          onClick: () => restoreBackup(item),
                        },
                        t('backup.restore'),
                      ),
                      h(
                        'button',
                        {
                          type: 'button',
                          className: 'wba-btn wba-btn-small wba-btn-danger',
                          disabled: busy !== '' || backupBusy !== '',
                          onClick: () => deleteBackup(item),
                        },
                        t('backup.delete'),
                      ),
                    ),
                  )
                }),
              )
            : null,
        )

        const tabsBar = h(
          'div',
          { key: 'tabs', className: 'wba-tabs-bar' },
          h(
            'div',
            { className: 'wba-tabs', role: 'tablist' },
            h(
              'button',
              {
                type: 'button',
                role: 'tab',
                className: 'wba-tab',
                'aria-selected': activeTab === 'accounts' ? 'true' : 'false',
                'data-active': activeTab === 'accounts' ? 'true' : 'false',
                onClick: () => setActiveTab('accounts'),
              },
              t('tab.accounts'),
            ),
            h(
              'button',
              {
                type: 'button',
                role: 'tab',
                className: 'wba-tab',
                'aria-selected': activeTab === 'usage' ? 'true' : 'false',
                'data-active': activeTab === 'usage' ? 'true' : 'false',
                onClick: () => setActiveTab('usage'),
              },
              t('tab.usage'),
              currentUsage && currentUsage.calls > 0
                ? h('span', { className: 'wba-tab-count' }, formatNumber(currentUsage.calls))
                : null,
            ),
          ),
          h(
            'span',
            { className: 'wba-sync-meta' },
            autoSyncing
              ? t('sync.aligning')
              : lastSyncedAt > 0
                ? t('sync.alignedAt', { time: formatClock(lastSyncedAt) })
                : '',
          ),
        )

        body =
          activeTab === 'usage'
            ? [tabsBar, renderUsageTab()]
            : [
                tabsBar,
                h(
                  'div',
                  { key: 'toolbar', className: 'wba-toolbar' },
            h(
              'div',
              { className: 'wba-mode' },
              h('span', null, t('mode.label')),
              h(
                'strong',
                null,
                pinnedRoute === null
                  ? t('mode.auto')
                  : state && state.pinOnly === true
                    ? t('mode.fixedOnly', { name: pinnedName })
                    : t('mode.fixed', { name: pinnedName }),
              ),
              pinnedRoute !== null
                ? h(
                    'label',
                    { className: 'wba-check', title: t('pinOnly.autoHint') },
                    h('input', {
                      type: 'checkbox',
                      checked: !(state && state.pinOnly === true),
                      disabled: busy !== '',
                      onChange: (event) => setPinOnly(!event.currentTarget.checked),
                    }),
                    h('span', null, t('pinOnly.autoLabel')),
                  )
                : null,
            ),
            h(
              'div',
              { className: 'wba-actions' },
              h(
                'button',
                {
                  type: 'button',
                  className: 'wba-btn',
                  disabled: busy !== '' || loginFlow !== null,
                  onClick: beginLogin,
                },
                t('actions.add'),
              ),
              official && (official.canOfflineImport || (official.supported && official.scriptExists))
                ? h(
                    'button',
                    {
                      type: 'button',
                      className: 'wba-btn',
                      disabled: busy !== '',
                      onClick: importFromOfficial,
                    },
                    busy === PENDING.officialImport ? t('actions.officialImportBusy') : t('actions.officialImport'),
                  )
                : null,
              pinnedRoute !== null
                ? h(
                    'button',
                    {
                      type: 'button',
                      className: 'wba-btn',
                      disabled: busy !== '' || accounts.length === 0,
                      onClick: () => setPinned(null),
                    },
                    t('actions.unpin'),
                  )
                : null,
              h(
                'button',
                {
                  type: 'button',
                  className: 'wba-btn',
                  disabled: busy !== '' || accounts.length === 0,
                  onClick: refreshBalances,
                },
                busy === PENDING.balance ? t('actions.refreshBalanceBusy') : t('actions.refreshBalance'),
              ),
              h(
                'button',
                {
                  type: 'button',
                  className: 'wba-btn wba-btn-primary',
                  disabled: busy !== '' || accounts.length === 0,
                  onClick: runCheckin,
                },
                busy === PENDING.checkin ? t('actions.checkinBusy') : t('actions.checkin'),
              ),
            ),
          ),
          results,
          list,
          modelSheetView,
          advanced,
        ]
      }

      let loginModal = null
      if (loginFlow !== null) {
        const status = loginFlow.status
        const starting = status === 'starting'
        const waiting = status === 'waiting'
        loginModal = h(
          'div',
          { className: 'wba-modal-backdrop' },
          h(
            'div',
            { className: 'wba-modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': t('login.title') },
            h('h2', null, t('login.title')),
            starting
              ? h('p', null, t('login.starting'))
              : waiting
                ? [
                    h('p', { key: 'text' }, t('login.waiting')),
                    h(
                      'p',
                      { key: 'detail', className: 'wba-modal-detail' },
                      loginFlow.message && loginFlow.message !== '' ? loginFlow.message : t('login.waitingDetail'),
                    ),
                    h('p', { key: 'link', className: 'wba-modal-detail' }, t('login.linkHint')),
                    h(
                      'a',
                      {
                        key: 'link-url',
                        className: 'wba-modal-link',
                        href: loginFlow.authUrl,
                        target: '_blank',
                        rel: 'noopener noreferrer',
                      },
                      loginFlow.authUrl,
                    ),
                  ]
                : h(
                    'p',
                    null,
                    status === 'expired' ? t('login.expired') : t('login.failed', { message: loginFlow.message || '' }),
                  ),
            starting
              ? null
              : h(
                  'div',
                  { className: 'wba-modal-actions' },
                  waiting
                    ? [
                        h(
                          'a',
                          {
                            key: 'open',
                            className: 'wba-btn wba-btn-primary',
                            href: loginFlow.authUrl,
                            target: '_blank',
                            rel: 'noopener noreferrer',
                          },
                          t('login.open'),
                        ),
                        h('button', { key: 'cancel', type: 'button', className: 'wba-btn', onClick: cancelLogin }, t('login.cancel')),
                      ]
                    : [
                        h(
                          'button',
                          { key: 'retry', type: 'button', className: 'wba-btn wba-btn-primary', onClick: beginLogin },
                          t('login.retry'),
                        ),
                        h('button', { key: 'close', type: 'button', className: 'wba-btn', onClick: () => setLoginFlow(null) }, t('login.close')),
                      ],
                ),
          ),
        )
      }

      return h(
        React.Fragment,
        null,
        h(
          'div',
          { className: 'wba-page', 'data-wba-plugin': 'dsh-workbuddy-pro', 'aria-busy': busy !== '' ? 'true' : 'false' },
          h('style', null, CSS),
          h(
            'header',
            { className: 'wba-head' },
            h('h1', null, t('page.title')),
            h('p', null, t('page.subtitle')),
          ),
          notices.length > 0
            ? h(
                'div',
                { className: 'wba-notices', role: 'status', 'aria-live': 'polite' },
                notices.map((item) => h('div', { key: item.key, className: 'wba-notice', 'data-tone': item.tone }, item.text)),
              )
            : null,
          body,
        ),
        loginModal,
      )
    }

    function apply(ctx) {
      const translate = ctx.locale.bind(NS)
      ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-workbuddy-pro: dictionaries')

      const t = translate
      const disposeLauncher = ctx.slots.inject('sidebar.panellist', () =>
        ctx.slots.register(
          {
            name: 'sidebar.panellist',
            id: PANEL_ID,
            order: 40,
            label: () => t('panel.label'),
            inject: () => ({ t }),
          },
          AccountsGlyphIcon,
        ),
      )
      const disposePage = ctx.slots.inject('main', () =>
        ctx.slots.register(
          {
            name: 'main',
            key: PANEL_ID,
            inject: () => ({ t }),
          },
          AccountsPage,
        ),
      )

      ctx.effect(
        () => () => {
          try {
            disposePage?.()
          } catch {
            // ignore
          }
          try {
            disposeLauncher?.()
          } catch {
            // ignore
          }
          try {
            const layout = ctx.get?.('layout')
            if (layout && layout.panelInfo && typeof layout.panelInfo.getSnapshot === 'function') {
              const active = layout.panelInfo.getSnapshot().activePanelId
              if (active === PANEL_ID) layout.selectPanel(null)
            }
          } catch {
            // ignore
          }
        },
        'dsh-workbuddy-pro: ui',
      )
    }

    return { inject: ['slots', 'locale'], apply }
  },
})
