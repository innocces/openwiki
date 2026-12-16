# Bot 协作 / Bot workspace

OpenWiki 可以把钉钉/飞书机器人接到**项目级知识库**：在群里问「xx 页面出错了，什么原因？」，机器人基于该知识库的检索上下文、源码与 git 历史作答；若判断为缺陷，会给出 1~3 个处理方案。**只有你明确选择方案后**才会创建 PR/MR，一次性回答即结束，不会自作主张改代码。

## 为什么需要中转服务

桌面 App 通常没有公网 IP，机器人平台无法回调 `127.0.0.1`。本项目采用**出站轮询中转**：

```
钉钉/飞书 → Cloudflare Worker（公网 webhook）→ App 主动轮询 Worker 取事件 → 直接调用机器人 API 回复
```

App 在「Bot 协作」页启用中转并生成 `clientId` / `token` 后，Worker 会给出两个 webhook 地址，分别填入钉钉/飞书机器人后台即可。轮询每 2.5 秒一次，事件在 Worker KV 中最多保留 20 条。

默认 Worker：`https://openwiki-download.jiangjiangjiangxi.workers.dev`（仓库 `cloudflare/` 自带部署脚本 `npx wrangler deploy`）。也可以填自己的 Worker，只需实现 `/relay/register`、`/relay/poll`、`/bots/:provider/webhook` 三个接口。

## 配置步骤

1. **会话绑定**：把群/会话 ID 绑定到某个知识库。未绑定的会话不会得到回答，避免信息泄露。
2. **机器人平台**：
   - 钉钉：启用并填签名密钥（可选）；webhook 用中转地址。
   - 飞书：启用并填 App ID / App Secret / Verification Token / Encrypt Key（可选）；事件订阅 URL 用中转地址，Worker 会自动回显 `challenge`。
3. **回答风格**：`专业`（结论 / 证据 / 代码引用 / 相关提交，含 commit hash 推断）或 `简洁`。
4. **Git 托管**：
   - GitHub：填 token，并在「知识库 → 仓库映射」里写 `{"1":{"owner":"xxx","repo":"yyy"}}`。
   - GitLab：填 token 与自部署域名（留空为 gitlab.com），映射写 `{"1":{"path":"group/project"}}` 或 `{"1":{"projectId":"123"}}`。
   - 点「探测版本」：自部署会读取 GitLab `/api/v4/version` 或 GitHub Enterprise 版本，老版本自动走兼容 API。

## 会话规则（单问题单处理）

- 每个问题创建一条会话，记录平台消息 ID（`issue_ref`）用于上下文关联。
- 回答后若给出方案，会话进入 `awaiting_confirm`；30 分钟内回复 `1` / `方案1` / `确认` 才会继续。
- 回复 `停止` / `取消` 或超时 → 结束，不再改动代码。
- 其它内容一律视为**新问题**，开启新会话；不会把上一条的上下文串到无关问题里。
- 确认后才生成最小补丁并提交到新分支，创建 PR（GitHub）/ MR（GitLab），返回链接供人工复核。

## API

| 接口 | 说明 |
|---|---|
| `GET/POST /api/settings/bots` | 机器人配置、绑定、风格、中转 |
| `POST /api/settings/bots/relay/register` | 注册 clientId/token，返回 webhook 地址 |
| `GET/POST /api/settings/git` | Git 托管配置 |
| `POST /api/settings/git/detect` | 探测平台版本 |
| `GET /api/bot-sessions` | 会话列表 |
| `GET /api/bot-sessions/:id` | 会话详情 |
| `POST /api/bot-sessions/:id/confirm` | 按方案创建 PR/MR |
| `POST /api/bot-sessions/:id/stop` | 结束会话 |
| `POST /api/bots/dingtalk/webhook` / `POST /api/bots/feishu/webhook` | 本机直连 webhook（有公网时可用） |

## 多机器人与作用域

- 可新增多个机器人，每个独立配置：平台、模型、作用域（`global` 全能 / `bound` 绑定知识库）、启用状态、流式开关
- **全能机器人**可跨所有已就绪知识库检索；**绑定型**只查 `repoIds` 指定的库
- 每个机器人有独立 webhook 地址（在中转地址后追加 `&bot=<机器人 ID>`），事件按 ID 路由到对应配置
- 在「知识库管理」每行点「Bot 设置」会带着该库进入配置页并预选

## 安全设计

- 所有 secret（钉钉签名、飞书 App Secret/Verification Token/Encrypt Key、中转 token、Git token）使用 **AES-256-GCM** 加密后落库；密钥存于数据目录 `.secret.key`（权限 0600），篡改会导致 GCM 校验失败
- 配置 API 一律返回掩码（`••••••••`），前端保存时若仍为掩码则沿用旧值，不会把 secret 回吐给浏览器
- 会话必须先绑定知识库才响应；每个会话记录平台消息 ID 作为引用
- 中转事件用 `clientId + token` 鉴权，webhook 地址中的 clientId 应视为密钥
- PR/MR 仅在用户明确确认后创建，且必须人工复核合并

## 模型与硬规则

- 机器人可单独选择模型；`/api/models/all` 会合并 opencode CLI 的 `opencode models` 与已配置 provider 的全部模型（如 `nvidia/xxx`），不再限制为 `opencode/*`
- 「全局硬规则」每行一条，注入问答与修复 prompt（最高优先级），例如「不得臆造 API」「所有改动必须带测试」

## 流式与状态优先

- 收到问题后先发送「正在检索知识库并分析问题…」状态消息，避免用户以为卡住
- 飞书：状态消息可被编辑（`PATCH /im/v1/messages/{id}`），并支持卡片 2.0 打字机流式更新（`cardkit:card:write`）
- 钉钉：webhook 模式先发文本状态、再发 Markdown 结果；AI 卡片流式更新需企业应用凭证与 `Card.Streaming.Write`（见设置页「接入指南」）
- 应用内问答改为 NDJSON 流式：先展示检索到的文件片段与分析状态，再呈现答案

## 自动增量与分支保护

- 每 5 分钟（及启动时）计算仓库指纹：优先 git HEAD + 分支，否则按文件 mtime/size 哈希
- 指纹变化才入队 `enhance` 任务；结构生成会把上次 wiki 页面作为升级参考，保留优质内容并补齐新增
- **分支回退保护**：新 HEAD 是已记录 HEAD 的祖先（切回旧分支/旧提交）→ 标记 `regressed`，不重建，防止旧内容污染
- **分叉保护**：无共同祖先 → 标记 `diverged`，暂停自动增量，等待用户在界面确认基线
- 知识库侧栏「Git」页签展示近期提交树，触发本次增量的 hash + commit message 会高亮
- 需恢复时可在 API `POST /api/repos/:id/sync-baseline` 接受当前 HEAD 为新基线

## 单知识库独立设置

从「知识库管理」每行点 Bot/设置图标进入独立页面（不再复用全局 Bot 页）。可单独配置：

- 该库生成/问答使用的模型（含全部 provider 的模型）
- Git 基线：目标分支、自动增量开关、当前同步状态、触发增量的提交；可「检查更新」或「接受当前为基线」
- Bot 绑定：平台、模型覆盖、流式开关
- **该库独立的硬规则**（与全局规则叠加，优先级最高）
- **本地 Agent 工具**：选择 `opencode` / `claude` / `codex` / `pi` 或自定义，模式支持 `cli` / `opencode service` / `daemon`；可填 endpoint 与命令模板，并做连通性探针

Agent 工具只探测本机已安装的 CLI，不读取任何工具凭据；凭据仍由各 CLI 自己管理。服务端通过子进程或 service/daemon HTTP 代理执行任务，便于把已有订阅/登录态接入知识库问答与修复流程。

已探测工具（「环境检测」页同样展示状态）：`opencode`、`claude`、`codex`、`pi`（可选，未安装不阻塞）。`pi` 的 `--list-models` 显示它复用 opencode provider 的免费模型（`big-pickle`、`mimo-v2.6-flash-free`、`hy4-flash-free` 等），免费额度与 OpenCode 共用；实测 `pi --print --model big-pickle` 能正常进入模型网关（返回额度提示而非 CLI 错误），说明调用链可用，能否生成取决于当前免费额度。`opencode-go` 订阅专属模型需要对应 workspace 已开通 Go。

## 界面

「知识库管理」行内操作改为图标按钮（Bot 设置 / 自动增量 / 打开 / 锁定 / 删除），避免窄屏溢出；「环境检测」的「必需」标记与组件名同行显示。

安全提醒：机器人 token、Git token 只保存在本地 SQLite（加密存储），不要提交到仓库；PR/MR 生成后必须人工复核。
