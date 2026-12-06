#!/usr/bin/env node
/**
 * 构建个人 GKD 订阅（云端版，跑在 GitHub Actions 上）
 * 从多个上游订阅合并，按 appId 去重，输出到 dist/
 * 用法: node build_sub.js [--offline]
 *   --offline 使用 rules/ 下已提交的缓存文件，不联网（兜底用）
 */
const fs = require('fs');
const path = require('path');
const J = require('json5');

const DIR = path.resolve(__dirname, 'rules');
const OUTDIR = path.resolve(__dirname, 'dist');
const OUT = path.join(OUTDIR, 'my_sub_gkd.json5');
const VER = path.join(OUTDIR, 'my_sub_gkd.version.json5');

// jsDelivr CDN 地址（订阅更新检查用，version 文件变化才会触发客户端更新）
const CDN_BASE = 'https://cdn.jsdelivr.net/gh/assassin002/gkd-sub@main/dist';
const CHECK_UPDATE_URL = `${CDN_BASE}/my_sub_gkd.version.json5`;

// 优先级从高到低：同一 App 由靠前的源提供规则，后面的源只补它没覆盖的 App
const SOURCES = [
  {
    name: 'Lin-arm(id667)',
    url: 'https://cdn.jsdelivr.net/gh/Lin-arm/GKD_subscription@main/dist/gkd.json5',
    cache: 'lin_id667.json5',
  },
  {
    name: '甘霖(id233)',
    url: 'https://registry.npmmirror.com/@ganlinte/gkd-subscription/latest/files',
    cache: 'ganlin_id233_v72.json5',
  },
  {
    name: '梦念(id1)',
    url: 'https://registry.npmmirror.com/gkd-subscription/latest/files/dist/gkd.json5',
    cache: 'mengnian_id1_v79.json5',
  },
];

const OFFLINE = process.argv.includes('--offline');

async function load(src) {
  if (!OFFLINE) {
    try {
      const res = await fetch(src.url, { redirect: 'follow' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const txt = await res.text();
      fs.writeFileSync(path.join(DIR, src.cache), txt);
      return { data: J.parse(txt), fresh: true };
    } catch (e) {
      console.log(`  ! 联网获取失败(${e.message})，回退本地缓存`);
    }
  }
  const p = path.join(DIR, src.cache);
  if (!fs.existsSync(p)) return null; // 云端无缓存且联网失败 → 跳过该源
  return { data: J.parse(fs.readFileSync(p, 'utf8')), fresh: false };
}

(async () => {
  console.log('=== 拉取上游订阅 ===');
  const loaded = [];
  for (const s of SOURCES) {
    const r = await load(s);
    if (!r) {
      console.log(`  ${s.name.padEnd(16)} 不可用（联网失败且无缓存），跳过`);
      continue;
    }
    const appCount = r.data.apps ? r.data.apps.length : 0;
    console.log(`  ${s.name.padEnd(16)} v${r.data.version}  apps=${appCount}  ${r.fresh ? '在线' : '缓存'}`);
    loaded.push({ src: s, data: r.data });
  }
  if (!loaded.length) {
    console.error('所有上游都不可用，构建终止');
    process.exit(1);
  }

  const primary = loaded[0].data;
  const seen = new Map(); // appId -> 来源名
  const apps = [];
  const stat = {};

  for (const { src, data } of loaded) {
    let added = 0;
    for (const app of data.apps || []) {
      if (!app.id || seen.has(app.id)) continue;
      seen.set(app.id, src.name);
      apps.push(app);
      added++;
    }
    stat[src.name] = added;
  }

  // 规范化 rules：字符串简写 → {matches}，并剔除没有任何匹配条件的占位组
  let normalized = 0;
  let droppedGroups = 0;
  const cleanApps = [];
  for (const app of apps) {
    const keepGroups = [];
    for (const g of app.groups || []) {
      const raw = g.rules;
      let arr;
      if (typeof raw === 'string') { arr = [{ matches: raw }]; normalized++; }
      else if (Array.isArray(raw)) {
        arr = raw.map((r) => {
          if (typeof r === 'string') { normalized++; return { matches: r }; }
          return r;
        });
      } else if (raw && typeof raw === 'object') { arr = [raw]; normalized++; }
      else arr = [];

      arr = arr.filter((r) => r && typeof r === 'object' && Object.keys(r).length);
      const effective = arr.filter((r) => r.matches || r.anyMatches || r.allMatches);

      if (!effective.length) { droppedGroups++; continue; }
      g.rules = arr;
      keepGroups.push(g);
    }
    if (!keepGroups.length) continue;
    app.groups = keepGroups;
    cleanApps.push(app);
  }

  // 合并本地自定义规则（rules/my_extra.json5）
  // 用途：上游订阅没有覆盖的广告，在这里手写补充；同名规则组覆盖，不同名追加
  const EXTRA = path.join(DIR, 'my_extra.json5');
  let extraGroups = 0;
  let extraApps = 0;
  if (fs.existsSync(EXTRA)) {
    const extra = J.parse(fs.readFileSync(EXTRA, 'utf8'));
    for (const app of extra.apps || []) {
      if (!app.id) continue;
      const target = cleanApps.find((a) => a.id === app.id);
      if (target) {
        target.groups = target.groups || [];
        for (const g of app.groups || []) {
          const idx = target.groups.findIndex((x) => x.name === g.name);
          if (idx >= 0) target.groups[idx] = { ...g, key: target.groups[idx].key };
          else target.groups.push(g);
          extraGroups++;
        }
      } else {
        if (!app.name) app.name = app.id;
        cleanApps.push(app);
        extraApps++;
      }
    }
    console.log(`  本地自定义规则: 合并 ${extraGroups} 组, 新增 App ${extraApps} 个`);
  }

  // 重新编号 group key，保证全订阅唯一
  let key = 1;
  let groupCount = 0;
  for (const app of cleanApps) {
    for (const g of app.groups) {
      g.key = key++;
      groupCount++;
    }
  }
  console.log(`  规则简写规范化: ${normalized} 处, 剔除空占位组: ${droppedGroups} 个`);
  apps.length = 0;
  apps.push(...cleanApps);

  // version 用当天日期 YYMMDD；同日重复构建必须递增，否则 GKD 不会拉取
  let version = Number(new Date().toISOString().slice(2, 10).replace(/-/g, ''));
  if (fs.existsSync(VER)) {
    try {
      const prev = J.parse(fs.readFileSync(VER, 'utf8')).version;
      if (typeof prev === 'number' && prev >= version) version = prev + 1;
    } catch (e) { /* 旧文件解析失败则沿用当天日期 */ }
  }

  const out = {
    id: 9527,
    name: '我的GKD订阅',
    version,
    author: 'self-hosted',
    supportUri: '',
    checkUpdateUrl: CHECK_UPDATE_URL,
    categories: primary.categories || [],
    globalGroups: primary.globalGroups || [],
    apps,
  };

  fs.mkdirSync(OUTDIR, { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(out), 'utf8');
  fs.writeFileSync(VER, JSON.stringify({ version: out.version }), 'utf8');

  const size = fs.statSync(OUT).size;
  console.log('\n=== 合并结果 ===');
  for (const [k, v] of Object.entries(stat)) console.log(`  ${k.padEnd(16)} 贡献 App ${v} 个`);
  console.log(`  合计 App ${apps.length} 个 / 规则组 ${groupCount} 个`);
  console.log(`  体积 ${(size / 1024 / 1024).toFixed(2)} MB`);
  console.log(`  version = ${out.version}`);
  console.log(`  输出: ${OUT}`);

  // 自检：能重新解析 + key 唯一 + rules 结构合法
  const check = J.parse(fs.readFileSync(OUT, 'utf8'));
  const keys = new Set();
  let dup = 0, badRules = 0, emptyGroup = 0;
  for (const a of check.apps) {
    for (const g of a.groups || []) {
      if (keys.has(g.key)) dup++;
      keys.add(g.key);
      if (!Array.isArray(g.rules)) { badRules++; continue; }
      if (!g.rules.length) emptyGroup++;
      for (const r of g.rules) if (!(r && (r.matches || r.anyMatches || r.allMatches))) badRules++;
    }
  }
  console.log(`  自检: 解析OK, 重复key=${dup}, 唯一key=${keys.size}, 空规则组=${emptyGroup}, 非法规则=${badRules}`);
  if (dup || badRules) process.exitCode = 1;
})();
