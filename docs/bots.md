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

安全提醒：机器人 token、Git token 只保存在本地 SQLite，不要提交到仓库；PR/MR 生成后必须人工复核。
