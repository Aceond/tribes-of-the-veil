// 测试专用：旧卡池已备份到 data/card-backups/20261223-before-xlsx/（线上卡池已换为表格新卡）。
// 旧规则用例仍按旧卡名验证引擎通用逻辑，这里仅在测试进程里把旧卡前置合并进 window.CARDS，不影响网页 / 服务器。
const fs = require('fs');
const path = require('path');
module.exports = function mergeLegacyPool() {
  const p = path.join(__dirname, '..', 'data', 'card-backups', '20261223-before-xlsx', 'cards.json');
  if (!fs.existsSync(p) || !global.window) return;
  const legacy = JSON.parse(fs.readFileSync(p, 'utf8'));
  // 旧规则用例完全使用旧卡池（含 1760 张旧卡），避免新卡的防御/闪避等属性或新事件奖励改变确定性用例
  global.window.CARDS = legacy;
};
