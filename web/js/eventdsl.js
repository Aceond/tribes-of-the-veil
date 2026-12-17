/* 种族纷争 · 事件组导入器 DSL
 * 把一段简易文本（事件组）编译成游戏运行时使用的事件组对象（结构同 web/data/groups.json，带 custom:true）。
 * 浏览器：window.EventDSL；Node：module.exports（服务器用 sanitizeGroup 校验存档）。
 *
 * 语法示例见 SAMPLE_DSL；完整说明见 docs/事件导入器.md。
 */
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory();
  else root.EventDSL = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const FACTIONS = ['orc', 'human', 'undead', 'elf', 'naga', 'dragon', 'demon', 'troll', 'dwarf', 'elemental',
    'guild', 'merc', 'cult', 'scholar', 'smuggler'];
  const FACTION_CN = {
    orc: '兽族', human: '人族', undead: '亡灵', elf: '精灵', naga: '娜迦', dragon: '巨龙',
    demon: '恶魔', troll: '巨魔', dwarf: '矮人', elemental: '元素',
    guild: '灰烬商盟', merc: '自由佣兵团', cult: '蚀界教团', scholar: '三环学社', smuggler: '海上走私者',
  };
  const CARD_RACES = ['orc', 'human', 'undead', 'elf', 'naga', 'dragon', 'demon', 'troll', 'dwarf', 'elemental'];
  const RARITY_CN = { c: '普通', r: '稀有', e: '史诗', l: '传说', m: '神话' };
  const RARITY_MAP = { common: 'c', rare: 'r', epic: 'e', legend: 'l', mythic: 'm' };
  const POOL_CN = { minion: '种族随从', neutral: '中立随从', equip: '装备', spell: '法术', any: '随机卡牌' };

  // 默认示例（也是「载入示例」按钮的内容）
  const SAMPLE_DSL = `# ── 示例：雪原夜话（10 个事件一组最好用；1~10 个都能玩）──
组名: 雪原夜话
势力: orc
简介: 灰烬商盟的粮队、兽族狼骑与人族粮仓在雪原上互相咬，你站在哪边，冬天就决定给不给你饭吃。
主线: 雪线站队 → 商盟给你定价 / 狼骑递来邀约 → 最后一车粮谁伸手谁夜袭

事件: 雪线上的商队
正文: 雪线山口的风像刀子。灰烬商盟的粮队被兽族狼骑围在坳口，双方僵着，都在看你。
触发: none
A 劝双方各退一步 => g+1, rep:guild+1, flag:saved_caravan # 商盟记你一份人情，狼骑觉得你多管闲事。
B 帮商队击退狼骑 => g+4, rep:human+1, rep:orc-1, flag:saved_caravan # 人族会替你说话，兽族把你列进黑名单。
C 趁乱抢一车粮 => g+3, c:e, rep:guild-1, rep:orc+1, flag:raided_caravan # 商盟把你的画像贴遍驿站，狼骑把你当自己人。
D 押上全部家当赌商队赢 [需 !flag:saved_caravan] => g+6, c:e, flag:saved_caravan # 赢了够吃一冬，输了先修墙。
隐藏D: rep.orc>=1 => g+4 ; g-2 # 狼骑把抢来的粮分你一份。

事件: 粮价牌
正文: 雪停之后，你走进灰烬驿站，粮价牌上的数字比上个月翻了一倍。掌柜认得你，笑得很客气。
触发: flag:raided_caravan
未触发: 你没动过商盟的粮车，照原价买了粮，喝了碗热汤继续赶路。
未触发选项: 帮伙计卸货 / 在炭盆边烤干靴子 / 听掌柜讲行情 / 喝完汤继续赶路
未触发效果: g+1
A 替商盟清点货 => g+1, rep:guild+1 # 掌柜记住你会算账，往后给你留好货。
B 把抢来的粮倒卖 => g+2, c:c # 商盟查到了货源，只是暂时没动手。
C 向商盟坦白 => g+4, rep:guild+1, unflag:raided_caravan # 账清了，但「抢过商盟」留在了你履历上。
D 威胁把事捅出去 => g+2, rep:guild-1 # 讹到一笔，商盟从此把你当成麻烦。

事件: 狼骑的邀约
正文: 三名狼骑举着火把停在营地外，带话说明天有一批粮过境，问你要不要一起去。
A 婉拒，但送一壶酒 => h+1, rep:orc+1 # 狼骑记你的酒，不记你的仇。
B 一起去，只抢三成 => c:r, rep:orc+1, rep:human-1, flag:orc_share # 狼骑把你当半个族人，人族粮仓记下你的名字。
C 回头给人族报信 [禁 flag:raided_caravan] => g+6, rep:human+1, rep:orc-1 # 人族欠你一次，狼骑知道是谁走漏的风声。
D 里应外合吞下整批粮 => g+5, c:e, flag:orc_share # 成了够吃半年，败了人族会悬赏你的人头。
`;

  // ───────── 文案 / 规范化 ─────────
  function normalizeFxCn(s) {
    return String(s).trim()
      .replace(/^金币\s*([+-]\d+)$/, 'g$1')
      .replace(/^生命\s*([+-]\d+)$/, 'h$1')
      .replace(/^声望[.:：]([A-Za-z_]+)\s*([+-]\d+)$/, 'rep:$1$2')
      .replace(/^标记[:：]\s*([\w-]+)$/, 'flag:$1')
      .replace(/^取消标记[:：]\s*([\w-]+)$/, 'unflag:$1')
      .replace(/^免费抽卡[:：]?\s*(\d+)$/, 'free:$1');
  }
  function normalizeCondCn(s) {
    return String(s).trim()
      .replace(/基地生命|生命/g, 'hp')
      .replace(/金币/g, 'gold')
      .replace(/声望[.:：]/g, 'rep.')
      .replace(/旗帜[:：]|标记[:：]/g, 'flag:');
  }
  function factionName(id) { return FACTION_CN[id] || id; }
  function normalizeFaction(txt) {
    const s = String(txt || '').trim();
    if (!s) return '';
    if (FACTIONS.includes(s.toLowerCase())) return s.toLowerCase();
    for (const k of FACTIONS) if (FACTION_CN[k] === s) return k;
    return '';
  }

  // ───────── 效果解析 ─────────
  function parseFx(str, where, errs, cards) {
    const out = [];
    if (str == null || String(str).trim() === '') return out;
    for (const raw of String(str).replace(/，/g, ',').split(',')) {
      let s = raw.trim();
      if (!s) continue;
      s = normalizeFxCn(s);
      let m;
      if ((m = s.match(/^g([+-]\d+)$/))) {
        const n = +m[1];
        if (Math.abs(n) > 30) errs.push(`${where}：金币变化 ${m[1]} 过大（单次 ±30 以内）`);
        out.push({ t: 'gold', n });
      } else if ((m = s.match(/^h([+-]\d+)$/))) {
        const n = +m[1];
        if (Math.abs(n) > 30) errs.push(`${where}：生命变化 ${m[1]} 过大（单次 ±30 以内）`);
        out.push({ t: 'hp', n });
      } else if ((m = s.match(/^c:(minion|spell|equip|any)(?::(\d+))?$/))) {
        const n = m[2] ? +m[2] : 1;
        if (n > 5) errs.push(`${where}：一次给卡 ${n} 张过多（≤5）`);
        out.push({ t: 'card', pool: m[1], n });
      } else if ((m = s.match(/^c:neutral(?::(\d+))?$/))) {
        const n = m[1] ? +m[1] : 1;
        if (n > 5) errs.push(`${where}：一次给卡 ${n} 张过多（≤5）`);
        out.push({ t: 'card', pool: 'neutral', n });
      } else if ((m = s.match(/^c:(orc|human|undead|elf|naga|dragon|demon|troll|dwarf|elemental)(?::(\d+))?$/))) {
        const n = m[2] ? +m[2] : 1;
        if (n > 5) errs.push(`${where}：一次给卡 ${n} 张过多（≤5）`);
        out.push({ t: 'card', race: m[1], n });
      } else if ((m = s.match(/^c:([crelm])(?::(\d+))?$/))) {
        const n = m[2] ? +m[2] : 1;
        if (n > 5) errs.push(`${where}：一次给卡 ${n} 张过多（≤5）`);
        out.push({ t: 'card', rarity: m[1], n });
      } else if ((m = s.match(/^ncard:(.+)$/))) {
        const name = m[1].trim();
        const c = cards ? cards.find(x => x.name === name) : null;
        if (cards && !c) errs.push(`${where}：未知卡名「${name}」`);
        else if (cards && c) out.push({ t: 'card', name: c.name, cardType: c.type, rarity: RARITY_MAP[c.rarity] || 'c', n: 1 });
        else out.push({ t: 'card', name, n: 1 });
      } else if ((m = s.match(/^lc(?::(\d+))?$/))) {
        out.push({ t: 'losecard', n: m[1] ? +m[1] : 1 });
      } else if ((m = s.match(/^b([+-]?\d+)\/([+-]?\d+)$/))) {
        out.push({ t: 'buff', a: +m[1], h: +m[2] });
      } else if ((m = s.match(/^lvl\+(\d+)$/))) {
        out.push({ t: 'lvl', n: +m[1] });
      } else if ((m = s.match(/^free:(\d+)$/))) {
        const n = +m[1];
        if (n < 1 || n > 5) errs.push(`${where}：免费抽卡 ${n} 次不合理（1~5）`);
        out.push({ t: 'free', n });
      } else if ((m = s.match(/^rep:(\w+)([+-]\d+)$/))) {
        if (!FACTIONS.includes(m[1])) errs.push(`${where}：未知势力「${m[1]}」（可选：${FACTIONS.join('/')}）`);
        if (Math.abs(+m[2]) > 3) errs.push(`${where}：声望单次变化 ${m[2]} 超过 ±3`);
        out.push({ t: 'rep', faction: m[1], n: +m[2] });
      } else if ((m = s.match(/^flag:([\w-]+)$/))) {
        out.push({ t: 'flag', name: m[1] });
      } else if ((m = s.match(/^unflag:([\w-]+)$/))) {
        out.push({ t: 'unflag', name: m[1] });
      } else {
        errs.push(`${where}：未知效果「${s}」（可用：g±N / h±N / c:minion|neutral|equip|spell|any|种族|稀有度 / ncard:卡名 / rep:势力±N / flag:名 / unflag:名 / free:N / b±A/±H / lvl+N / lc）`);
      }
    }
    return out;
  }

  // ───────── 条件解析 ─────────
  function parseCond(str, where, errs) {
    if (str == null) return null;
    const raw = String(str).trim();
    if (!raw || /^(无|没有|none|null|-|—)$/i.test(raw)) return null;
    const terms = [];
    for (const orPart of raw.split('|')) {
      const ands = [];
      let seen = 0;
      for (const rawTerm of orPart.split('&')) {
        let s = rawTerm.trim();
        if (!s) continue;
        seen++;
        s = normalizeCondCn(s);
        let m;
        if ((m = s.match(/^(!?)flag:([\w-]+)$/))) ands.push({ k: 'flag', name: m[2], not: m[1] === '!' });
        else if ((m = s.match(/^rep\.(\w+)(>=|<=|>|<|=)([+-]?\d+)$/))) {
          if (!FACTIONS.includes(m[1])) errs.push(`${where}：条件里的势力「${m[1]}」不存在`);
          ands.push({ k: 'rep', faction: m[1], op: m[2], n: +m[3] });
        } else if ((m = s.match(/^(gold|hp)(>=|<=|>|<|=)(\d+)$/))) {
          ands.push({ k: 'res', res: m[1], op: m[2], n: +m[3] });
        } else {
          errs.push(`${where}：无法解析条件「${s}」（可用：flag:名 / !flag:名 / rep.势力>=N / gold>=N / hp<=N，& 表示且，| 表示或）`);
        }
      }
      if (!seen) errs.push(`${where}：条件为空`);
      else if (ands.length) terms.push(ands);
    }
    return terms.length ? { raw, terms } : null;
  }

  // ───────── 给人看的摘要 ─────────
  function fxText(fxList) {
    const parts = [];
    let gold = 0;
    for (const f of fxList || []) {
      if (!f) continue;
      const n = f.n || 1;
      switch (f.t) {
        case 'gold': gold += n; break;
        case 'hp': parts.push(`基地生命 ${n > 0 ? '+' : ''}${n}`); break;
        case 'rep': parts.push(`${factionName(f.faction)}声望 ${n > 0 ? '+' : ''}${n}`); break;
        case 'card': {
          let what;
          if (f.name) what = `【${f.name}】`;
          else if (f.rarity) what = `${RARITY_CN[f.rarity] || ''}卡`;
          else if (f.race) what = `${factionName(f.race)}卡`;
          else if (f.pool) what = POOL_CN[f.pool] || '卡牌';
          else what = '卡牌';
          parts.push(`获得 ${n} 张${what}`);
          break;
        }
        case 'losecard': parts.push(`失去 ${n} 张随机卡`); break;
        case 'buff': parts.push(`随机随从 ${f.a >= 0 ? '+' : ''}${f.a}/${f.h >= 0 ? '+' : ''}${f.h}`); break;
        case 'lvl': parts.push(`随机随从升级 ×${n}`); break;
        case 'free': parts.push(`免费抽卡 ×${n}`); break;
        case 'flag': parts.push(`标记「${f.name}」`); break;
        case 'unflag': parts.push(`清除标记「${f.name}」`); break;
        default: break;
      }
    }
    if (gold) parts.unshift(gold > 0 ? `获得 ${gold} 金币` : `失去 ${-gold} 金币`);
    return parts.length ? parts.join('；') : '无直接资源变化';
  }

  const OP_CN = { '>=': '≥', '<=': '≤', '>': '>', '<': '<', '=': '=' };
  function condTermText(t) {
    if (t.k === 'flag') return `${t.not ? '未' : ''}标记「${t.name}」`;
    if (t.k === 'rep') return `${factionName(t.faction)}声望 ${OP_CN[t.op] || t.op} ${t.n}`;
    return `${t.res === 'gold' ? '金币' : '基地生命'} ${OP_CN[t.op] || t.op} ${t.n}`;
  }
  function condText(cond) {
    if (!cond || !cond.terms) return '';
    return cond.terms.map(ands => (ands || []).map(condTermText).join(' 且 ')).join(' 或 ');
  }

  // ───────── 结构清洗 / 校验（编译结果、JSON 导入、服务器存档共用） ─────────
  function cleanFxList(list, where, errs) {
    const out = [];
    if (list == null) return out;
    if (!Array.isArray(list)) { errs.push(`${where}：效果列表必须是数组`); return out; }
    for (const x of list) {
      if (!x || typeof x !== 'object') { errs.push(`${where}：效果项格式错误`); continue; }
      switch (x.t) {
        case 'gold': case 'hp': {
          const n = Number(x.n);
          if (!Number.isFinite(n) || Math.abs(n) > 50) { errs.push(`${where}：${x.t} 数值无效`); break; }
          out.push({ t: x.t, n });
          break;
        }
        case 'rep': {
          if (!FACTIONS.includes(x.faction)) { errs.push(`${where}：未知势力 ${x.faction}`); break; }
          const n = Number(x.n);
          if (!Number.isFinite(n) || Math.abs(n) > 5) { errs.push(`${where}：声望数值无效`); break; }
          out.push({ t: 'rep', faction: x.faction, n });
          break;
        }
        case 'flag': case 'unflag': {
          if (typeof x.name !== 'string' || !/^[\w-]{1,40}$/.test(x.name)) { errs.push(`${where}：标记名无效`); break; }
          out.push({ t: x.t, name: x.name });
          break;
        }
        case 'free': case 'lvl': case 'losecard': {
          const n = Math.max(1, Math.min(9, Number(x.n) || 1));
          out.push({ t: x.t, n });
          break;
        }
        case 'buff': {
          const a = Number(x.a) || 0, h = Number(x.h) || 0;
          if (Math.abs(a) > 10 || Math.abs(h) > 10) { errs.push(`${where}：buff 数值过大`); break; }
          out.push({ t: 'buff', a, h });
          break;
        }
        case 'card': {
          const o = { t: 'card' };
          if (x.name) {
            if (typeof x.name !== 'string' || x.name.length > 40) { errs.push(`${where}：卡名无效`); break; }
            o.name = x.name;
            if (x.cardType) o.cardType = x.cardType;
            if (x.rarity) o.rarity = x.rarity;
          } else if (x.pool) {
            if (!['minion', 'spell', 'equip', 'any', 'neutral'].includes(x.pool)) { errs.push(`${where}：未知卡池 ${x.pool}`); break; }
            o.pool = x.pool;
          } else if (x.rarity) {
            if (!['c', 'r', 'e', 'l', 'm', 'common', 'rare', 'epic', 'legend', 'mythic'].includes(x.rarity)) { errs.push(`${where}：未知稀有度 ${x.rarity}`); break; }
            o.rarity = x.rarity;
          } else if (x.race) {
            if (!CARD_RACES.includes(x.race)) { errs.push(`${where}：未知种族 ${x.race}`); break; }
            o.race = x.race;
          } else { errs.push(`${where}：卡牌奖励缺少目标`); break; }
          o.n = Math.max(1, Math.min(5, Number(x.n) || 1));
          out.push(o);
          break;
        }
        default: errs.push(`${where}：未知效果类型「${x.t}」`);
      }
    }
    return out;
  }

  function cleanCond(c, where, errs) {
    if (c == null) return null;
    if (typeof c !== 'object' || !Array.isArray(c.terms)) { errs.push(`${where}：条件格式错误`); return null; }
    const terms = [];
    for (const orPart of c.terms) {
      if (!Array.isArray(orPart)) continue;
      const ands = [];
      for (const t of orPart) {
        if (!t || typeof t !== 'object') continue;
        if (t.k === 'flag') {
          if (typeof t.name !== 'string' || !/^[\w-]{1,40}$/.test(t.name)) { errs.push(`${where}：标记名无效`); continue; }
          ands.push({ k: 'flag', name: t.name, not: !!t.not });
        } else if (t.k === 'rep') {
          if (!FACTIONS.includes(t.faction)) { errs.push(`${where}：未知势力 ${t.faction}`); continue; }
          if (!['>=', '<=', '>', '<', '='].includes(t.op)) { errs.push(`${where}：比较符无效`); continue; }
          ands.push({ k: 'rep', faction: t.faction, op: t.op, n: Number(t.n) || 0 });
        } else if (t.k === 'res') {
          if (!['gold', 'hp'].includes(t.res)) { errs.push(`${where}：资源条件无效`); continue; }
          if (!['>=', '<=', '>', '<', '='].includes(t.op)) { errs.push(`${where}：比较符无效`); continue; }
          ands.push({ k: 'res', res: t.res, op: t.op, n: Number(t.n) || 0 });
        } else { errs.push(`${where}：未知条件类型`); }
      }
      if (ands.length) terms.push(ands);
    }
    if (!terms.length) { errs.push(`${where}：条件为空`); return null; }
    return { raw: typeof c.raw === 'string' && c.raw ? c.raw : condText({ terms }), terms };
  }

  // 服务器 / 读取存档时的消毒：只保留允许的字段，输出干净的运行时组对象
  function sanitizeGroup(g) {
    const errs = [];
    if (!g || typeof g !== 'object' || Array.isArray(g)) return { ok: false, errors: ['事件组必须是对象'] };
    const id = String(g.id || '').toLowerCase();
    if (!/^u[a-z0-9_]{1,23}$/.test(id)) errs.push('事件组 id 必须以 u 开头，仅小写字母/数字/下划线（如 u01）');
    const name = String(g.name || '').trim();
    if (!name) errs.push('缺少组名');
    if (!Array.isArray(g.events) || !g.events.length) errs.push('至少要有一个事件');
    if (g.events && g.events.length > 30) errs.push('事件组最多 30 个事件');
    const focus = g.focus ? String(g.focus) : '';
    if (focus && !FACTIONS.includes(focus)) errs.push('势力无效：' + focus);
    const events = [];
    let hiddenCount = 0;
    (Array.isArray(g.events) ? g.events : []).slice(0, 30).forEach((e, i) => {
      const n = i + 1;
      const E = `事件${n}`;
      if (!e || typeof e !== 'object') { errs.push(`${E}：格式错误`); return; }
      const title = String(e.title || '').trim();
      const bg = String(e.bg || '').trim();
      if (!title) errs.push(`${E}：缺少标题`);
      if (!bg) errs.push(`${E}：缺少正文`);
      const when = cleanCond(e.when, `${E} 触发`, errs);
      let miss = null;
      if (when) {
        const m = e.miss && typeof e.miss === 'object' ? e.miss : {};
        const opts = Array.isArray(m.opts) && m.opts.length === 4
          ? m.opts.map(s => String(s || '').trim()).map(s => s || '继续赶路') : null;
        miss = {
          note: String(m.note || '你没有卷入这件事，照旧赶路。').slice(0, 400),
          opts,
          fx: cleanFxList(m.fx, `${E} 未触发效果`, errs),
        };
      }
      const rawOpts = Array.isArray(e.opts) ? e.opts : [];
      if (rawOpts.length !== 4) errs.push(`${E}：需要 A、B、C、D 四个选项，实际 ${rawOpts.length} 个`);
      const opts = [];
      rawOpts.slice(0, 4).forEach((o, k) => {
        const K = 'ABCD'[k];
        const O = `${E}${K}`;
        if (!o || typeof o !== 'object') { errs.push(`${O}：格式错误`); return; }
        const label = String(o.label || '').trim();
        if (!label) errs.push(`${O}：缺少选项名称`);
        const effects = cleanFxList(o.effects, `${O} 效果`, errs);
        const set = cleanFxList(o.set, `${O} 附带`, errs);
        const need = cleanCond(o.need, `${O} 需`, errs);
        const closed = cleanCond(o.closed, `${O} 禁`, errs);
        let hidden = null;
        if (o.hidden) {
          const hw = `${O} 隐藏`;
          if (typeof o.hidden !== 'object') errs.push(`${hw}：格式错误`);
          else {
            const hn = cleanCond(o.hidden.need, `${hw} 条件`, errs);
            const give = cleanFxList(o.hidden.give, `${hw} 奖励`, errs);
            const cost = cleanFxList(o.hidden.cost, `${hw} 代价`, errs);
            if (!hn) errs.push(`${hw}：缺少触发条件`);
            if (!give.length) errs.push(`${hw}：奖励不能为空`);
            if (hn && give.length) {
              // 隐藏奖励的触发条件需要能通过 JSON 传递；cond 已在上面清洗
              hidden = { need: hn, give, cost, why: String(o.hidden.why || '额外奖励').slice(0, 120) };
              hiddenCount++;
            }
          }
        }
        const long = String(o.long || '').slice(0, 300);
        const res = String(o.res || o.long || '').slice(0, 300);
        opts.push({
          k: K, label: label.slice(0, 80), effects, set,
          long, res, ref: String(o.ref || '').slice(0, 200),
          need, closed, hidden,
        });
      });
      if (opts.length === 4 && opts.every(o => o.need || o.closed)) errs.push(`${E}：至少要有一个不带条件的保底选项（不写 [需]/[禁]）`);
      events.push({ n, title: title.slice(0, 60), bg: bg.slice(0, 800), when, miss, opts });
    });
    if (errs.length) return { ok: false, errors: errs };
    return {
      ok: true, errors: [],
      group: {
        id, name: name.slice(0, 40), focus,
        summary: String(g.summary || name).slice(0, 300),
        chain: String(g.chain || g.summary || name).slice(0, 300),
        events, avgEv: 0, hiddenCount, custom: true,
      },
    };
  }

  // ───────── 文本 DSL 编译 ─────────
  function hashStr(s) {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return (h >>> 0).toString(36);
  }

  function compile(text, options) {
    options = options || {};
    const errs = [], warns = [];
    const cards = options.cards || null;
    const src = String(text == null ? '' : text).replace(/^\uFEFF/, '');
    const trimmed = src.trim();
    if (!trimmed) return { ok: false, group: null, errors: ['内容为空：请写一个事件组（可点「载入示例」看写法）'], warnings: [] };

    // JSON 导入：直接粘贴编译好的事件组（服务器存档格式）
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      let j;
      try { j = JSON.parse(trimmed); } catch (e) { return { ok: false, group: null, errors: ['JSON 解析失败：' + e.message], warnings: [] }; }
      const one = Array.isArray(j) ? j[0] : j;
      if (Array.isArray(j) && j.length > 1) return { ok: false, group: null, errors: ['一次只能导入一个事件组（JSON 数组里有多项）'], warnings: [] };
      const sg = sanitizeGroup(one);
      if (!sg.ok) return { ok: false, group: null, errors: sg.errors, warnings: [] };
      return { ok: true, group: sg.group, errors: [], warnings: ['已按 JSON 格式导入'] };
    }

    const meta = { name: '', id: '', focus: '', summary: '', chain: '' };
    const events = [];
    let cur = null;
    let pendingOpt = null;

    const newEvent = (title, ln) => {
      cur = { title: String(title).trim(), bg: [], whenStr: '', missNote: '', missOptsStr: '', missFxStr: '', opts: {}, hiddens: {}, line: ln };
      events.push(cur);
    };

    const parseOption = (K, rest, ln) => {
      const where = `第 ${ln} 行选项 ${K}`;
      let str = rest;
      const conds = [];
      str = str.replace(/\[([^\]]*)\]/g, (_, inner) => { conds.push(inner.trim()); return ' '; });
      const am = str.match(/\s*(?:=>|->|→)\s*/);
      if (!am) {
        errs.push(`${where}：缺少「=> 效果」，例：A 劝双方各退一步 => g+1, rep:guild+1 # 说明`);
        return null;
      }
      const at = str.search(/\s*(?:=>|->|→)\s*/);
      const label = str.slice(0, at).trim();
      let right = str.slice(at).replace(/^\s*(?:=>|->|→)\s*/, '');
      let long = '';
      const hi = right.indexOf('#');
      if (hi >= 0) { long = right.slice(hi + 1).trim(); right = right.slice(0, hi); }
      const effects = parseFx(right, where, errs, cards);
      let need = null, closed = null;
      for (const c of conds) {
        const mm = c.match(/^(需|需要|need|禁|禁止|closed|ban)\s*[:：]?\s*(.+)$/i);
        if (!mm) { errs.push(`${where}：方括号里要写「[需 条件]」或「[禁 条件]」，实际「[${c}]」`); continue; }
        const k = mm[1].toLowerCase();
        const cond = parseCond(mm[2], where, errs);
        if (k === '需' || k === '需要' || k === 'need') need = cond; else closed = cond;
      }
      if (!label) errs.push(`${where}：选项缺少名称`);
      return { label, effects, long, need, closed };
    };

    const parseHidden = (K, rest, ln) => {
      const where = `第 ${ln} 行隐藏 ${K}`;
      let s = rest;
      let why = '额外奖励';
      const hi = s.indexOf('#');
      if (hi >= 0) { why = s.slice(hi + 1).trim() || why; s = s.slice(0, hi); }
      const mm = s.match(/^(.*?)\s*(?:=>|->|→)\s*(.+)$/);
      if (!mm) { errs.push(`${where}：写法「隐藏A: 条件 => 奖励效果 ; 代价 # 说明」`); return; }
      const need = parseCond(mm[1], where, errs);
      const right = mm[2];
      let giveStr = right, costStr = '';
      const sep = right.search(/\s*[;；]\s*/);
      if (sep >= 0) {
        giveStr = right.slice(0, sep);
        costStr = right.slice(sep).replace(/^\s*[;；]\s*/, '');
      }
      const give = parseFx(giveStr, where + ' 奖励', errs, cards);
      const cost = parseFx(costStr, where + ' 代价', errs, cards);
      if (!need) errs.push(`${where}：缺少触发条件`);
      if (!give.length) errs.push(`${where}：奖励不能为空`);
      cur.hiddens[K] = { need, give, cost, why };
    };

    const lines = src.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const ln = i + 1;
      let line = lines[i].trim();
      if (!line || line.startsWith('#') || line.startsWith('//')) continue;
      let m;
      if ((m = line.match(/^(组名|名称|name)\s*[:：]\s*(.+)$/i))) { meta.name = m[2].trim(); continue; }
      if ((m = line.match(/^(组ID|组id|id)\s*[:：]\s*(.+)$/i))) { meta.id = m[2].trim(); continue; }
      if ((m = line.match(/^(势力|focus)\s*[:：]\s*(.+)$/i))) { meta.focus = m[2].trim(); continue; }
      if ((m = line.match(/^(简介|摘要|summary)\s*[:：]\s*(.+)$/i))) { meta.summary = m[2].trim(); continue; }
      if ((m = line.match(/^(主线|chain)\s*[:：]\s*(.+)$/i))) { meta.chain = m[2].trim(); continue; }
      if ((m = line.match(/^(事件|事件名|event)\s*[:：]\s*(.+)$/i))) { newEvent(m[2], ln); continue; }
      if (!cur) { errs.push(`第 ${ln} 行：要写在「事件: 标题」之后，或在文件开头写「组名: …」${line.slice(0, 16)}`); continue; }
      if ((m = line.match(/^(正文|背景|text)\s*[:：]\s*(.*)$/i))) { if (m[2].trim()) cur.bg.push(m[2].trim()); continue; }
      if ((m = line.match(/^(触发|when)\s*[:：]\s*(.*)$/i))) { cur.whenStr = m[2].trim(); continue; }
      if ((m = line.match(/^(未触发|miss)\s*[:：]\s*(.*)$/i))) { cur.missNote = m[2].trim(); continue; }
      if ((m = line.match(/^(未触发选项|missopts|未触发时选项)\s*[:：]\s*(.*)$/i))) { cur.missOptsStr = m[2].trim(); continue; }
      if ((m = line.match(/^(未触发效果|missfx)\s*[:：]\s*(.*)$/i))) { cur.missFxStr = m[2].trim(); continue; }
      if ((m = line.match(/^隐藏\s*([A-Da-d])\s*[:：]?\s*(.+)$/)) || (m = line.match(/^([A-Da-d])\s*隐藏\s*[:：]?\s*(.+)$/))) {
        parseHidden(m[1].toUpperCase(), m[2], ln);
        continue;
      }
      if ((m = line.match(/^([A-Da-d])(?:[\s.、:：]+)(.+)$/))) {
        const K = m[1].toUpperCase();
        if (cur.opts[K] !== undefined) { errs.push(`第 ${ln} 行：选项 ${K} 重复`); continue; }
        cur.opts[K] = parseOption(K, m[2], ln);
        continue;
      }
      errs.push(`第 ${ln} 行：无法识别的语句「${line.slice(0, 28)}」`);
    }

    if (!meta.name) errs.push('缺少「组名: …」');
    if (!events.length) errs.push('至少要写一个「事件: 标题」');
    if (events.length > 20) errs.push(`事件过多（${events.length} 个）：单个事件组最多 20 个事件`);
    if (meta.focus && !normalizeFaction(meta.focus)) errs.push(`势力「${meta.focus}」不存在（可用：${FACTIONS.join('/')} 或对应中文名）`);
    const summary = meta.summary || meta.name;
    const chain = meta.chain || summary;
    if (meta.name && !meta.summary) warns.push('没写「简介」，已用组名代替');
    if (meta.name && !meta.chain) warns.push('没写「主线」，已用简介代替');
    if (events.length && events.length !== 10) warns.push(`本组有 ${events.length} 个事件（推荐 10 个一组；数量不同也能玩，会按实际事件数进牌堆）`);

    const usedTitles = new Set();
    const outEvents = [];
    events.forEach((ce, i) => {
      const n = i + 1;
      const E = `事件${n}《${ce.title || '未命名'}》`;
      if (!ce.title) errs.push(`事件${n}：缺少标题`);
      else if (usedTitles.has(ce.title)) warns.push(`${E}：标题与前面的事件重复`);
      else usedTitles.add(ce.title);
      const bg = ce.bg.join(' ').trim();
      if (!bg) errs.push(`${E}：缺少「正文」`);
      const when = parseCond(ce.whenStr, `${E} 触发`, errs);
      let miss = null;
      if (when) {
        let opts = null;
        if (ce.missOptsStr) {
          const arr = ce.missOptsStr.split(/\s*[\/|｜、]\s*/).map(s => s.trim()).filter(Boolean);
          if (arr.length !== 4) errs.push(`${E}：未触发选项要写 4 个，用 / 隔开，实际 ${arr.length} 个`);
          else opts = arr;
        }
        const fx = ce.missFxStr ? parseFx(ce.missFxStr, `${E} 未触发效果`, errs, cards) : [];
        let note = ce.missNote;
        if (!note) { note = '你没有卷入这件事，照旧赶路。'; warns.push(`${E}：有触发条件但没写「未触发」，已用默认文案`); }
        miss = { note, opts, fx };
      } else if (ce.missNote) {
        warns.push(`${E}：没写触发条件，「未触发」不会用到`);
      }
      if ((ce.whenStr && !/^(无|没有|none|null|-|—)$/i.test(ce.whenStr)) && !when && !errs.some(x => x.startsWith(`${E} 触发`))) {
        // parseCond 已经报错则不再重复
      }
      const opts = [];
      for (const K of ['A', 'B', 'C', 'D']) {
        const po = ce.opts[K];
        if (!po) { errs.push(`${E}：缺少选项 ${K}（需要 A、B、C、D 各一行）`); continue; }
        const fx = po.effects || [];
        const text = fxText(fx);
        let hidden = null;
        if (ce.hiddens[K]) {
          const h = ce.hiddens[K];
          if (h.need && h.give && h.give.length) hidden = { need: h.need, give: h.give, cost: h.cost || [], why: h.why || '额外奖励' };
        }
        opts.push({
          k: K, label: po.label,
          effects: fx, set: [],
          long: po.long || text,
          res: po.long || text,
          ref: text,
          need: po.need || null,
          closed: po.closed || null,
          hidden,
        });
      }
      for (const K of Object.keys(ce.hiddens)) if (!ce.opts[K]) errs.push(`${E}：写了「隐藏${K}」却没有对应选项 ${K}`);
      if (opts.length === 4 && opts.every(o => o.need || o.closed)) errs.push(`${E}：四个选项都带 [需]/[禁]，可能无人能选；至少留一个保底选项`);
      outEvents.push({ n, title: ce.title, bg, when, miss, opts });
    });

    if (errs.length) return { ok: false, group: null, errors: errs, warnings: warns };

    let id = (meta.id || options.id || '').toLowerCase().replace(/[^a-z0-9_]/g, '');
    if (id && !/^u/.test(id)) id = 'u' + id;
    if (!/^u[a-z0-9_]{1,23}$/.test(id)) id = 'u' + hashStr(meta.name + '|' + src).slice(0, 6);
    const focus = meta.focus ? normalizeFaction(meta.focus) : '';
    const built = {
      id, name: meta.name, focus, summary, chain,
      events: outEvents, avgEv: 0, hiddenCount: outEvents.reduce((s, e) => s + e.opts.filter(o => o.hidden).length, 0),
      custom: true,
    };
    const sg = sanitizeGroup(built);
    if (!sg.ok) return { ok: false, group: null, errors: sg.errors, warnings: warns };
    return { ok: true, group: sg.group, errors: [], warnings: warns };
  }

  // ───────── 安装 / 本地存档 ─────────
  // 把导入组并入 window.EVENT_GROUPS（就地修改，去掉旧的 custom 组再挂新的）
  function installCustom(groups, customList) {
    if (!Array.isArray(groups)) return groups;
    for (let i = groups.length - 1; i >= 0; i--) if (groups[i] && groups[i].custom) groups.splice(i, 1);
    (customList || []).forEach(g => {
      if (!g) return;
      const sg = sanitizeGroup(g);
      if (sg.ok) groups.push(sg.group);
    });
    return groups;
  }
  const LS_KEY = 'wowtribes.customGroups';
  function loadLocal() {
    try {
      const raw = localStorage.getItem(LS_KEY);
      if (!raw) return [];
      const arr = JSON.parse(raw);
      return (Array.isArray(arr) ? arr : []).map(g => sanitizeGroup(g)).filter(r => r.ok).map(r => r.group);
    } catch (e) { return []; }
  }
  function saveLocal(list) {
    try { localStorage.setItem(LS_KEY, JSON.stringify(list || [])); } catch (e) { }
  }

  return {
    SAMPLE_DSL, FACTIONS, FACTION_CN, CARD_RACES, RARITY_CN,
    compile, sanitizeGroup, parseFx, parseCond, fxText, condText,
    installCustom, loadLocal, saveLocal, LS_KEY, hashStr,
  };
});
