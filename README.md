# 种族纷争 · Tribes of the Shattered Veil

3–4 人的卡牌桌游，网页运行。三个章节：跑团抉择 → 抽卡备战 → 斗蛐蛐决斗，摧毁敌方基地者胜。

## 快速开始

```bash
node server/server.js
```

打开终端打印的地址：

- 本机：`http://localhost:8377/`
- 局域网：同一 Wi-Fi 的手机 / 电脑直接打开打印的 IP 地址

入口页选「我是主持人」或「我是玩家」。玩家需要填房间码，玩家端地址是同一网址 + `#play`。
角色数据与规则全在浏览器里跑，服务器只做权威状态与暗置脱敏，不需要数据库。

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
导入的事件组会**优先进入跑团牌堆**（事件数不足 10 个时用内置组补齐）；离线存本机浏览器，联机存 `server/custom-groups.json` 并广播给所有玩家。也支持直接粘贴 JSON 格式事件组。
语法与示例见 [`docs/事件导入器.md`](docs/事件导入器.md)，导入器内置「载入示例」与语法速查。

## 公网部署

示例部署在云服务器 `YOUR_SERVER_IP`：

- **游戏入口**：http://YOUR_SERVER_IP:8377/ （玩家端同地址加 `#play`；需在云控制台安全组放行入站 TCP 8377）
- **主持密码**：见 `deploy/docker-compose.yml` 的 `HOST_PASS`（当前 `CHANGE_ME`；公网入口必须带密码）
- 部署方式：`node:22-alpine` 容器，直接映射 `8377:8377`（不借用宿主 80 端口 / Caddy），完整说明与更新/回滚步骤见 [`docs/部署说明.md`](docs/部署说明.md)；编排见 `deploy/docker-compose.yml`（`deploy/Caddyfile.snippet` 为 80 端口反代备选）。
- 服务器目录：`/srv/wow-tribes/{docker-compose.yml,app,data}`；文件下载目录 `/srv/downloads/` 保留每次发行的 zip 包。

## 卡牌导入器（自定义卡牌）

主持台顶栏「**卡牌导入**」打开卡牌导入器（与事件导入器同一套流程：编译预览 → 导入并启用 → 已导入列表 / 删除 / 同名覆盖更新）：
每张卡以 `卡牌: 卡名` 开头，必填 `类型`（随从/法术/装备）、`种族`、`稀有度`，随从再加 `攻击` / `生命`，法术 / 装备至少一条 `效果`；可写 `kb:战吼` / `dr:亡语` / `grow` / `evo` / `syn` / `ch:抉择` 等效果，`文本` 省略时自动生成。支持一次多张与 JSON 粘贴。
导入卡 ID 自动以 `uc` 开头，立即并入全局卡池（抽卡 / 事件奖励 / 进化与合成 / 图鉴）；离线存本机浏览器，联机存 `server/custom-cards.json` 并广播给所有玩家。完整字段、错误处理与最小示例见 [`docs/卡牌导入器.md`](docs/卡牌导入器.md)。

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
node tools/test-server.js     # 联机服务器回归
node tools/test-event-import.js  # 事件导入器（DSL 编译 / 校验 / 运行时 / 存档）
node tools/test-card-import.js    # 卡牌导入器（DSL 编译 / 校验 / 重复项 / 自定义卡实战）
node tools/balance-sim.js     # 对局长度模拟
node tools/export-cards.js    # 导出全部卡牌到 docs/cards/（CSV / Markdown / JSON）
```

UI 冒烟需要 playwright-core 与本机 Edge：

```bash
node tools/ui-smoke.js        # 3 人局全流程
node tools/ui-smoke-4p.js     # 4 人局战场布局
node tools/ui-smoke-net.js    # 联机脱敏
node tools/ui-smoke-import.js # 事件导入器（打开/编译/报错/导入/开局进牌堆）
node tools/ui-smoke-card-import.js # 卡牌导入器（打开/预览/报错/导入/删除/图鉴）
```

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
