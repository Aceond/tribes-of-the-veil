# 种族纷争 · Tribes of the Shattered Veil

3–4 人的卡牌桌游，网页运行。三个章节：跑团抉择 → 抽卡备战 → 斗蛐蛐决斗，摧毁敌方基地者胜。

## 快速开始

```bash
node server/server.js
```

打开终端打印的地址：

- 本机：`http://localhost:8377/`
- 局域网：同一 Wi-Fi 的手机 / 电脑直接打开打印的 IP 地址

服务端是**多房间**的：入口页可以「创建房间」（创建者同时占一个席位并拿到主持台）、「输入房间码加入」、「继续我的房间」或「离线单机」。
创建房间时可勾选「**主持台可查看所有玩家的事件选择与手牌**」（默认不勾选，主持台只能看到自己的手牌与公开信息、不能代其他正在游戏的玩家操作）；离线单机默认可以看到全部玩家的事件与手牌。
每个房间独立保存席位、规则配置、自定义事件/卡牌与对局状态；房间码是 6 位十六进制。
玩家端可直达 `index.html#play=房间码`，主持台 `index.html#host=房间码`。
角色数据与规则全在浏览器里跑，服务器只做权威状态、房间隔离与暗置脱敏，不需要数据库。

主持台大厅还可以「加一个座位（主持台代操作）」或「添加服务端玩家」：服务端玩家由服务器自动决策（跑团选项、备战抽卡升级、决斗派兵），只拿脱敏视图、没有主持权限。

跨网段 / 外网联机：

```bash
node server/server.js --tunnel
```

需要本机有 `cloudflared`；也可以用 `server/start-tunnel.bat`。

## 玩法概要

| 阶段 | 内容 |
|---|---|
| ① 跑团 | 从 20 个事件组抽一组，10 个事件按序进行。每个事件四个选项，全员暗置选择后揭晓，直接结算，不掷骰 |
| ② 备战 | 2 金抽 1 次（种族随从 / 中立随从 / 装备 / 法术）。装备每随从限 1 件且永久绑定；升级 4 金/级，最多 3 级 |
| ③ 决斗 | 大回合 = 3 小回合。战场 A/B/C/D 按字母序结算，中央 F 为循环场，起始下单者每小回合轮换 |

三人局：A/B/C 两两 + F 三人循环，每人 3 个战场。
四人局：正方形四条边 A/B/C/D + F 四人循环，每人 3 个战场。

随从和法术在同一个大回合内都只能用一次，大回合结束全部刷新。

完整规则见 [`docs/规则书.md`](docs/规则书.md)。

## 事件导入器（自定义事件组）

主持台顶栏「**事件导入**」打开导入器：用一套简易文本 DSL（每行一句：`组名:` / `事件:` / `A 选项名 [需 条件] [禁 条件] => 效果串 # 说明` / `隐藏A: 条件 => 奖励 ; 代价` / `触发: 条件` …）写自己的事件组，点「编译预览」看排版与报错，再「导入并启用」。
导入的事件组会**优先进入跑团牌堆**（事件数不足 10 个时用内置组补齐）；离线存本机浏览器，联机按房间保存并只向本房间广播。也支持直接粘贴 JSON 格式事件组。
语法与示例见 [`docs/事件导入器.md`](docs/事件导入器.md)，导入器内置「载入示例」与语法速查。

## 公网部署（可选）

游戏是零依赖 Node 服务，可部署到任意有公网 IP 的机器（Docker 或直接 `node server/server.js`）：

- 部署编排示例见 `deploy/docker-compose.yml`（部署前把 `HOST_PASS` 与 `PUBLIC_URL` 改成你自己的值）
- 完整步骤、更新与反向代理示例见 [`docs/部署说明.md`](docs/部署说明.md)
- 公网入口请在云控制台安全组放行对应 TCP 端口，并务必设置主持密码 `HOST_PASS`

## 卡牌导入器（自定义卡牌）

主持台顶栏「**卡牌导入**」打开卡牌导入器（与事件导入器同一套流程：编译预览 → 导入并启用 → 已导入列表 / 删除 / 同名覆盖更新；联机时同样按房间保存）：
每张卡以 `卡牌: 卡名` 开头，必填 `类型`（随从/法术/装备）、`种族`、`稀有度`，随从再加 `攻击` / `生命`，法术 / 装备至少一条 `效果`；可写 `kb:战吼` / `dr:亡语` / `grow` / `evo` / `syn` / `ch:抉择` 等效果，`文本` 省略时自动生成。支持一次多张与 JSON 粘贴。
导入卡 ID 自动以 `uc` 开头，立即并入全局卡池（抽卡 / 事件奖励 / 进化与合成 / 图鉴）；离线存本机浏览器，联机按房间保存并只向本房间广播。完整字段、错误处理与最小示例见 [`docs/卡牌导入器.md`](docs/卡牌导入器.md)。

## 目录

```
data/src/           卡牌源数据（每个种族一个文件，可手工编辑）
data/src/groups/    20 组事件数据，每组 10 个事件
docs/               规则书 / 世界观 / 事件体系 / 事件组全览
server/             零依赖联机服务器（SSE + 暗置脱敏）
tools/              构建器与测试
web/                前端（index.html 主持台 + 玩家端）
web/data/           构建产物，已随仓库提交，克隆即可运行
```

## 构建与测试

```bash
node tools/build-cards.js     # 校验并生成 web/data/cards.json（1760 张）
node tools/build-groups.js    # 校验并生成 web/data/groups.json + docs/事件组全览.md
node tools/test-engine.js     # 引擎回归
node tools/test-play.js       # 可玩性回归（20 组事件全遍历 / 奖励发放 / 完整对局 / 随机模糊）
node tools/test-server.js     # 联机服务器回归（房间接口）
node tools/test-rooms.js      # 多房间隔离 / 创建加入离开 / 服务端玩家 / 存档恢复
node tools/test-event-import.js  # 事件导入器（DSL 编译 / 校验 / 运行时 / 存档）
node tools/test-card-import.js    # 卡牌导入器（DSL 编译 / 校验 / 重复项 / 自定义卡实战）
node tools/test-battle-timeline.js  # 战斗时间线覆盖审计（全量法术施放 / 随从战吼亡语战后 / 装备触发都带卡牌效果文字）
node tools/balance-sim.js     # 对局长度模拟
node tools/export-cards.js    # 导出全部卡牌到 docs/cards/（CSV / Markdown / JSON）
```

UI 冒烟需要 playwright-core 与本机 Edge：

```bash
node tools/ui-smoke.js        # 3 人局全流程
node tools/ui-smoke-4p.js     # 4 人局战场布局
node tools/ui-smoke-net.js    # 联机房间制：主持台 + 2 名玩家 3 人局全流程
node tools/ui-smoke-rooms.js  # 房间界面：创建/加入/服务端玩家/离开/继续房间
node tools/ui-smoke-import.js # 事件导入器（打开/编译/报错/导入/开局进牌堆）
node tools/ui-smoke-card-import.js # 卡牌导入器（打开/预览/报错/导入/删除/图鉴）
node tools/ui-smoke-battle-fx.js   # 战斗结算动画：施法/战吼横幅 + 卡牌效果文字 + 结果条 + 逐条明细
```

## 战斗结算动画

决斗揭晓后按时间线逐拍播放（`res.timeline`）：法术施放 → 随从战吼 / 亡语 / 装备 / 光环触发 → 各类效果结果 → 随从对打 → 基地伤害。
每一拍都会在战场中央弹出横幅或结果条，展示**卡牌完整效果文字**与结果，同时在对应随从/目标上播放高亮、飘字动画；
右侧明细逐条保留「谁施放/触发 → 效果文字 → 造成了什么结果」。时间线权重：施法 4 拍、触发 3 拍、效果 2 拍、伤害 1 拍（每拍 520ms）；
决斗界面右上角「⏩ 回放 ×1」可切换回放速度（1× / 1.5× / 2× / 0.75× / 0.5×，选择会记住）。

## 卡牌

1760 张：10 个种族 × (100 随从 + 30 法术 + 30 装备) + 中立 160。
开局可选 7 个种族（兽族 / 人族 / 亡灵 / 精灵 / 娜迦 / 巨龙 / 恶魔）；巨魔、矮人、元素保留卡池与图鉴，只能通过事件奖励获取。

卡图全部由 `node tools/build-card-art.js` 程序化生成 SVG 插画（每个卡牌一张，输出 `web/assets/cards/<id>.svg`，不消耗绘图积分）；全部浏览见 `web/card-art-gallery.html`，节选见 `web/card-art-preview.html`。

## 文档

- [规则书](docs/规则书.md)
- [世界观](docs/世界观.md)
- [事件导入器](docs/事件导入器.md)
- [卡牌导入器](docs/卡牌导入器.md)
- [事件体系](docs/事件体系.md)
- [事件组全览](docs/事件组全览.md)（自动生成）
- [公网部署](docs/部署说明.md)
- [内网穿透](docs/内网穿透.md)

## 卡池说明（2026-12-23 起）
当前生效卡池为 `卡牌.xlsx` 的 505 张卡 + 按同风格补齐的 1255 张（11 族 × 160 = 1760 张收集卡，另 4 张召唤物/衍生卡，ID `x001`~`x1760`、`t001`~`t004`），由 `data/src/cards-xlsx.psv` + `cards-generated.psv` + `cards-tokens.psv` → `tools/build-xlsx-cards.js` 编译生成（补齐生成器 `tools/gen-remaining-cards.js`）；旧 1760 张卡池已备份到 `data/card-backups/20261223-before-xlsx/`，可用 `node tools/card-backup.js restore 20261223-before-xlsx` 恢复。逐卡触发/目标/结算/移除解析见 `docs/卡牌表分析.md`，导入与备份说明见 `docs/卡牌表导入与备份.md`。原表 505 张里曾需裁定的 186 张已由 `data/src/card-overrides.js` 逐张补齐（多选一自动抉择、动态数值、复制/控制/组合/装备等），当前 **1760 张收集卡全部可自动结算（0 张需裁定）**；机制测试 `tools/test-xlsx-mechanics.js`。
