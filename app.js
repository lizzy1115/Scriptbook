/* ==========================================================
   Scriptbook — 英语台词本
   纯静态 · 本地 IndexedDB 存储 · 零构建
   ========================================================== */

/* ---------------- 小工具 ---------------- */
const APP_VER = 'v1.4 · 2026-12-17';
const $ = (s) => document.querySelector(s);
const esc = (v) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const COLORS = ['#c9755b', '#5b7fc9', '#4f9d7e', '#a86bb5', '#c9a227', '#4f9ec9', '#8b8b8b', '#d1795f'];
const colorAt = (i) => COLORS[i % COLORS.length];
const HAN = /[\u3000-\u303f\u4e00-\u9fa5\uff00-\uffef]+/g;

/** 角色名规范化：去掉首尾空白和各类引号、合并空格、去掉误带的冒号 */
const normName = (s) =>
  String(s ?? '')
    .replace(/^[\s"'“”‘’「」『』《》]+|[\s"'“”‘’「」『』《》]+$/g, '')
    .replace(/\s+/g, ' ')
    .replace(/[:：]\s*$/, '')
    .trim();

const prefs = {
  get fs() { return +(localStorage.getItem('sb_fs') || 17); },
  set fs(v) { localStorage.setItem('sb_fs', String(v)); },
  get mask() { return localStorage.getItem('sb_mask') === '1'; },
  set mask(v) { localStorage.setItem('sb_mask', v ? '1' : '0'); },
};

let toastTimer;
function toast(msg) {
  let el = $('#toast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'toast';
    el.className = 'toast';
    document.body.appendChild(el);
  }
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 1900);
}

/* ---------------- IndexedDB ---------------- */
const DB_NAME = 'scriptbook';
const DB_VER = 1;
let _dbp = null;

function openDB() {
  if (_dbp) return _dbp;
  _dbp = new Promise((res, rej) => {
    const r = indexedDB.open(DB_NAME, DB_VER);
    r.onupgradeneeded = () => {
      const d = r.result;
      if (!d.objectStoreNames.contains('scripts')) d.createObjectStore('scripts', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('nodes')) {
        const s = d.createObjectStore('nodes', { keyPath: 'id' });
        s.createIndex('scriptId', 'scriptId');
      }
      if (!d.objectStoreNames.contains('lines')) {
        const s = d.createObjectStore('lines', { keyPath: 'id' });
        s.createIndex('nodeId', 'nodeId');
        s.createIndex('scriptId', 'scriptId');
      }
      if (!d.objectStoreNames.contains('chars')) {
        const s = d.createObjectStore('chars', { keyPath: 'id' });
        s.createIndex('scriptId', 'scriptId');
      }
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return _dbp;
}

const reqp = (req) => new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); });
const store = async (name, mode = 'readonly') => (await openDB()).transaction(name, mode).objectStore(name);
const dGet = async (s, k) => reqp((await store(s)).get(k));
const dAll = async (s) => reqp((await store(s)).getAll());
const dPut = async (s, o) => reqp((await store(s, 'readwrite')).put(o));
const dDel = async (s, k) => reqp((await store(s, 'readwrite')).delete(k));
const dIdx = async (s, i, k) => reqp((await store(s)).index(i).getAll(k));

/* ---------------- 运行时状态 ---------------- */
const ui = {
  editing: false,
  forced: null,     // 手动选中的角色 id
  only: null,       // 阅读态角色筛选
  mask: prefs.mask,
  q: '',
  segKind: 'movie',
};

/* ---------------- 业务：剧本 ---------------- */
async function createScript(title, kind, year) {
  const s = {
    id: uid(), title: title.trim(), kind, year: (year || '').trim(),
    color: colorAt(Math.floor(Math.random() * COLORS.length)),
    createdAt: Date.now(), lastAt: Date.now(), lastNode: null,
  };
  await dPut('scripts', s);
  return s;
}

async function touchScript(script, nodeId) {
  script.lastAt = Date.now();
  if (nodeId) script.lastNode = nodeId;
  await dPut('scripts', script);
}

/* ---------------- 业务：节点（场景/季/集） ---------------- */
async function addNode(scriptId, parentId, type, title) {
  const nodes = await dIdx('nodes', 'scriptId', scriptId);
  const sib = nodes.filter((n) => (n.parentId || null) === (parentId || null));
  const order = sib.length ? Math.max(...sib.map((n) => n.order)) + 1 : 1;
  const n = { id: uid(), scriptId, parentId: parentId || null, type, title: title.trim(), order };
  await dPut('nodes', n);
  return n;
}

function childrenOf(nodes, parentId) {
  return nodes.filter((n) => (n.parentId || null) === (parentId || null)).sort((a, b) => a.order - b.order);
}

function sceneOrder(nodes) {
  const out = [];
  const walk = (pid) => {
    childrenOf(nodes, pid).forEach((n) => {
      if (n.type === 'scene') out.push(n);
      else walk(n.id);
    });
  };
  walk(null);
  return out;
}

/* ---------------- 业务：角色 ---------------- */
async function ensureChar(scriptId, rawName, pool) {
  const name = normName(rawName);
  if (!name) return null;
  const key = name.toLowerCase();
  const hit = pool.find((c) => c.name.toLowerCase() === key || (c.aliases || []).some((a) => a.toLowerCase() === key));
  if (hit) return hit;
  const c = { id: uid(), scriptId, name, aliases: [], color: colorAt(pool.length), order: pool.length, createdAt: Date.now() };
  await dPut('chars', c);
  pool.push(c);
  return c;
}

/* ---------------- 业务：台词行 ---------------- */
const ROW_RE = /^\s*(?:\[|\(|["'“”「」『』])?([A-Za-z][A-Za-z.'\u2019-]*(?:\s+[A-Za-z][A-Za-z.'\u2019-]*){0,2})\s*(?:\]|\)|["'“”「」『』])?\s*[:：]\s*(.+)$/;
const STAGE_RE = /^\s*[\[\(]\s*(.+?)\s*[\]\)]\s*$/;

/** 把整块文本解析成多行台词 */
async function addBlock(scriptId, nodeId, rawText, forcedCharId) {
  const pool = await dIdx('chars', 'scriptId', scriptId);
  const existing = await dIdx('lines', 'nodeId', nodeId);
  let order = existing.length ? Math.max(...existing.map((l) => l.order)) + 1 : 1;

  const rows = String(rawText).split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  let last = forcedCharId ? pool.find((c) => c.id === forcedCharId) || null : null;
  let added = 0;

  for (const row of rows) {
    let speaker = null;
    let text = row;
    let kind = 'line';

    const m = row.match(ROW_RE);
    if (m) {
      speaker = await ensureChar(scriptId, m[1], pool);
      text = m[2].trim();
      last = speaker || last;
    } else {
      const st = row.match(STAGE_RE);
      if (st) {
        kind = 'stage';
        text = st[1];
      } else {
        speaker = last;
      }
    }

    // 纯中文行跳过（双语字幕）
    if (kind === 'line' && !/[A-Za-z]/.test(text) && /\p{Script=Han}/u.test(text)) continue;
    // 中英混排只留英文
    if (kind === 'line' && /\p{Script=Han}/u.test(text)) {
      text = text.replace(HAN, ' ').replace(/\s+/g, ' ').trim();
      if (!text) continue;
    }
    if (!text) continue;

    await dPut('lines', {
      id: uid(), scriptId, nodeId,
      speakerId: speaker ? speaker.id : null,
      speakerName: speaker ? speaker.name : '',
      text, kind, order: order++,
    });
    added++;
  }
  return added;
}

async function updateLine(id, patch) {
  const l = await dGet('lines', id);
  if (!l) return;
  Object.assign(l, patch);
  await dPut('lines', l);
}

async function setLineSpeaker(lineId, rawName) {
  const l = await dGet('lines', lineId);
  if (!l) return;
  const name = normName(rawName);
  if (!name) {
    l.speakerId = null;
    l.speakerName = '';
    await dPut('lines', l);
    return;
  }
  const pool = await dIdx('chars', 'scriptId', l.scriptId);
  const key = name.toLowerCase();
  const match = pool.find(
    (c) => c.name.toLowerCase() === key || (c.aliases || []).some((a) => a.toLowerCase() === key)
  );
  if (match) {
    l.speakerId = match.id;
    l.speakerName = match.name;
    await dPut('lines', l);
    return;
  }
  // 这行原本挂着一个只被它使用的角色：直接改名，不另建新角色
  // （避免打错一个字就多出一个角色）
  if (l.speakerId) {
    const lines = await dIdx('lines', 'scriptId', l.scriptId);
    const usedBy = lines.filter((x) => x.speakerId === l.speakerId).length;
    const old = pool.find((c) => c.id === l.speakerId);
    if (old && usedBy <= 1) {
      old.name = name;
      await dPut('chars', old);
      l.speakerName = name;
      await dPut('lines', l);
      return;
    }
  }
  const c = await ensureChar(l.scriptId, name, pool);
  l.speakerId = c.id;
  l.speakerName = c.name;
  await dPut('lines', l);
}

async function moveLine(id, dir) {
  const l = await dGet('lines', id);
  if (!l) return;
  const sib = (await dIdx('lines', 'nodeId', l.nodeId)).sort((a, b) => a.order - b.order);
  const i = sib.findIndex((x) => x.id === id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= sib.length) return;
  const a = sib[i], b = sib[j];
  const t = a.order; a.order = b.order; b.order = t;
  await dPut('lines', a);
  await dPut('lines', b);
}

/* ==========================================================
   视图
   ========================================================== */
const app = () => $('#app');

function parseHash() {
  const raw = location.hash.replace(/^#\/?/, '');
  const p = raw.split('/').filter(Boolean);
  if (p[0] === 's' && p[1]) return { script: p[1], nodeId: p[3] || null };
  return {};
}

async function render() {
  const r = parseHash();
  if (!r.script) {
    ui.editing = false;
    return renderShelf();
  }
  const script = await dGet('scripts', r.script);
  if (!script) { location.hash = '#/'; return; }
  if (!r.nodeId) {
    ui.editing = false;
    return renderScript(script);
  }
  return renderReader(script, r.nodeId);
}

/* ---------------- 书架 ---------------- */
async function renderShelf() {
  const [scripts, nodes, lines] = await Promise.all([dAll('scripts'), dAll('nodes'), dAll('lines')]);
  const sceneCount = {}, lineCount = {};
  nodes.forEach((n) => { if (n.type === 'scene') sceneCount[n.scriptId] = (sceneCount[n.scriptId] || 0) + 1; });
  lines.forEach((l) => { lineCount[l.scriptId] = (lineCount[l.scriptId] || 0) + 1; });
  scripts.sort((a, b) => (b.lastAt || 0) - (a.lastAt || 0));

  const totalLines = lines.length;
  const totalScenes = nodes.filter((n) => n.type === 'scene').length;
  const q = ui.q.trim();

  let body = '';
  if (q) {
    const hits = lines.filter((l) => l.text.toLowerCase().includes(q.toLowerCase())).slice(0, 60);
    const nodeMap = {}, scriptMap = {};
    nodes.forEach((n) => (nodeMap[n.id] = n));
    scripts.forEach((s) => (scriptMap[s.id] = s));
    body = hits.length
      ? hits.map((l) => {
          const n = nodeMap[l.nodeId] || {};
          const sc = scriptMap[l.scriptId] || {};
          const re = new RegExp('(' + q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')', 'ig');
          const snip = esc(l.text).replace(re, '<mark>$1</mark>');
          return `<button class="result-hit" data-act="open-node" data-id="${n.id || ''}" data-script="${l.scriptId}">
            <div class="where">${esc(sc.title || '')} · ${esc(n.title || '')}</div>
            <div class="snip">${l.speakerName ? `<span class="spk2">${esc(l.speakerName)}</span>` : ''}${snip}</div>
          </button>`;
        }).join('')
      : `<div class="empty"><strong>没有找到“${esc(q)}”</strong><p>换个词试试，或者检查一下拼写</p></div>`;
  } else if (!scripts.length) {
    body = `<div class="empty">
      <strong>还没有台词本</strong>
      <p>从一部电影开始。建成之后，把看到的对话一段段录进去，<br>每天读一场，慢慢就背下来了。</p>
      <button class="btn" data-act="new-script">＋ 新建第一本</button>
      <p style="margin:16px 0 0"><button class="btn ghost" data-act="import" style="font-size:13px;padding:7px 14px">已有备份？导入数据</button></p>
    </div>`;
  } else {
    body = `<div class="cards">` + scripts.map((s) => `
      <button class="card" data-act="open" data-id="${s.id}">
        <span class="spine" style="background:${s.color}"></span>
        <span class="body">
          <h3>${esc(s.title)}</h3>
          <span class="meta">
            <span class="pill ${s.kind === 'series' ? '' : 'gray'}">${s.kind === 'series' ? '剧集' : '电影'}</span>
            ${s.year ? `<span>${esc(s.year)}</span>` : ''}
            <span>${sceneCount[s.id] || 0} 场</span>
            <span>${lineCount[s.id] || 0} 行</span>
          </span>
        </span>
        <span class="chev">›</span>
      </button>`).join('') + `</div>`;
  }

  app().innerHTML = `
    <div class="topbar"><h1>Scriptbook <span class="sub">台词本</span></h1></div>
    <div class="hero">
      <div class="kicker">English Script Library</div>
      <h2>我的台词本</h2>
      <p>${scripts.length} 部作品 · ${totalScenes} 个场景 · ${totalLines} 行台词</p>
    </div>
    <div class="searchbar">
      <svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>
      <input id="q" type="search" placeholder="搜索任何一句台词…" value="${esc(ui.q)}" autocomplete="off">
    </div>
    ${body}
    ${q ? '' : `<div class="reader-foot" style="margin-top:20px">
      <button class="btn ghost" data-act="export">导出备份</button>
      <button class="btn ghost" data-act="import">导入数据</button>
    </div>`}
    <div class="ver">${APP_VER}</div>
    <button class="fab" data-act="new-script" aria-label="新建台词本">＋</button>
  `;

  const input = $('#q');
  if (input) {
    input.addEventListener('input', () => {
      ui.q = input.value;
      clearTimeout(input._t);
      input._t = setTimeout(async () => {
        const pos = input.selectionStart;
        await renderShelf();
        const ni = $('#q');
        if (ni) { ni.focus(); ni.setSelectionRange(pos, pos); }
      }, 260);
    });
  }
}

/* ---------------- 剧本内页 ---------------- */
async function renderScript(script) {
  const [nodes, lines, chars] = await Promise.all([
    dIdx('nodes', 'scriptId', script.id),
    dIdx('lines', 'scriptId', script.id),
    dIdx('chars', 'scriptId', script.id),
  ]);
  const countOf = (nodeId) => lines.filter((l) => l.nodeId === nodeId).length;

  const rootType = script.kind === 'series' ? 'season' : 'scene';
  const rootLabel = script.kind === 'series' ? '季' : '场景';
  const childType = (t) => (t === 'season' ? 'episode' : 'scene');
  const addLabel = (t) => (t === 'season' ? '添加季' : t === 'episode' ? '添加集' : '添加场景');

  const renderLevel = (parentId, guard = 0) => {
    const kids = childrenOf(nodes, parentId);
    let html = kids.map((n, i) => {
      if (n.type === 'scene') {
        return `<button class="node" data-act="open-node" data-id="${n.id}" data-script="${script.id}">
            <span class="idx">${i + 1}</span>
            <span class="name">${esc(n.title)}</span>
            <span class="count">${countOf(n.id)} 行</span>
            <span class="icon-btn" data-act="node-menu" data-id="${n.id}" style="width:26px;height:26px;font-size:15px">⋯</span>
          </button>`;
      }
      return `<div class="node folder">
          <span class="idx">${n.type === 'season' ? 'S' : 'EP'}</span>
          <span class="name">${esc(n.title)}</span>
          <span class="count">${childrenOf(nodes, n.id).length} ${n.type === 'season' ? '集' : '场'}</span>
          <span class="icon-btn" data-act="node-menu" data-id="${n.id}" style="width:26px;height:26px;font-size:15px">⋯</span>
        </div>
        <div style="padding-left:10px">${renderLevel(n.id, guard + 1)}</div>`;
    }).join('');

    if (guard < 3) {
      const t = parentId ? childType((nodes.find((n) => n.id === parentId) || {}).type) : rootType;
      html += `<button class="node sub" data-act="add-node" data-parent="${parentId || ''}" data-type="${t}"
        style="border-style:dashed;background:none;color:var(--muted)">＋ ${addLabel(t)}</button>`;
    }
    return html;
  };

  app().innerHTML = `
    <div class="topbar">
      <button class="icon-btn" data-act="home" aria-label="返回书架">‹</button>
      <h1>${esc(script.title)} <span class="sub">${script.kind === 'series' ? '剧集' : '电影'}${script.year ? ' · ' + esc(script.year) : ''}</span></h1>
      <button class="icon-btn" data-act="script-menu" data-id="${script.id}" aria-label="更多">⋯</button>
    </div>
    <div class="section-label"><span>${rootLabel}目录 · ${nodes.filter((n) => n.type === 'scene').length} 场 / ${lines.length} 行</span>
      ${chars.length ? `<span>${chars.length} 个角色</span>` : ''}
    </div>
    ${renderLevel(null)}
    <div class="section-label"><span>数据</span></div>
    <div class="reader-foot">
      <button class="btn ghost" data-act="export">导出备份</button>
      <button class="btn ghost" data-act="import">导入数据</button>
    </div>
  `;
}

/* ---------------- 阅读 / 编辑 ---------------- */
async function renderReader(script, nodeId) {
  const [node, allLines, chars, nodes] = await Promise.all([
    dGet('nodes', nodeId),
    dIdx('lines', 'nodeId', nodeId),
    dIdx('chars', 'scriptId', script.id),
    dIdx('nodes', 'scriptId', script.id),
  ]);
  chars.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  if (!node) { location.hash = `#/s/${script.id}`; return; }
  allLines.sort((a, b) => a.order - b.order);

  const flat = sceneOrder(nodes);
  const at = flat.findIndex((n) => n.id === nodeId);
  const prev = at > 0 ? flat[at - 1] : null;
  const next = at >= 0 && at < flat.length - 1 ? flat[at + 1] : null;

  const charColor = (id) => (chars.find((c) => c.id === id) || {}).color || 'var(--muted)';

  const head = `
    <div class="topbar">
      <button class="icon-btn" data-act="back-script" data-id="${script.id}" aria-label="返回目录">‹</button>
      <h1>${esc(node.title)}</h1>
      ${ui.editing
        ? `<button class="icon-btn on wide" data-act="toggle-edit" aria-label="完成">完成</button>`
        : `<button class="icon-btn" data-act="font" aria-label="字号" style="font-size:14px;font-weight:600">Aa</button>
           <button class="icon-btn ${ui.mask ? 'on' : ''}" data-act="toggle-mask" aria-label="遮词背诵">
             <svg viewBox="0 0 24 24"><path d="M3 12s3.5-6 9-6 9 6 9 6-3.5 6-9 6-9-6-9-6z"/><circle cx="12" cy="12" r="2.6"/></svg>
           </button>
           <button class="icon-btn" data-act="toggle-edit" aria-label="编辑">
             <svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16v4z"/><path d="M14 6l4 4"/></svg>
           </button>`}
    </div>`;

  if (ui.editing) {
    return renderEditor(script, node, allLines, chars, nodes, head);
  }

  /* ---- 阅读态 ---- */
  const filterBar = chars.length > 1 || ui.only
    ? `<div class="chipbar">
        <button class="chip ${!ui.only ? 'on' : ''}" data-act="filter" data-id="">全部</button>
        ${chars.map((c) => `<button class="chip ${ui.only === c.id ? 'on' : ''}" data-act="filter" data-id="${c.id}"
          style="${ui.only === c.id ? `color:${c.color}` : ''}">${esc(c.name)}</button>`).join('')}
      </div>`
    : '';

  const body = allLines.length
    ? allLines.map((l) => {
        const hidden = ui.only && l.speakerId !== ui.only;
        const cls = ['line', l.kind !== 'line' ? l.kind : '', !l.speakerName && l.kind === 'line' ? 'unknown' : '',
          ui.mask && l.kind === 'line' ? 'masked' : '', hidden ? 'hidden' : ''].join(' ').trim();
        return `<div class="${cls}" data-line="${l.id}">
          ${l.speakerName ? `<span class="spk" style="color:${charColor(l.speakerId)}">${esc(l.speakerName)}</span>` : ''}
          <p class="txt">${esc(l.text)}</p>
        </div>`;
      }).join('')
    : `<div class="empty" style="margin-top:26px">
        <strong>这一场还是空的</strong>
        <p>点右上角的铅笔开始录入台词<br>可以一次粘贴整段对话</p>
        <button class="btn" data-act="toggle-edit">开始录入</button>
      </div>`;

  app().innerHTML = `
    ${head}
    ${filterBar}
    <div class="reader">
      <div class="scene-head">
        <h2>${esc(node.title)}</h2>
        <div class="meta">${allLines.length} 行 · 遮词${ui.mask ? '已开' : '已关'}${ui.only ? ' · 只看一个角色' : ''}</div>
      </div>
      ${body}
      <div class="reader-foot">
        ${prev ? `<button class="btn ghost" data-act="go" data-id="${prev.id}">‹ ${esc(prev.title.slice(0, 12))}</button>` : '<span style="flex:1"></span>'}
        ${next ? `<button class="btn ghost" data-act="go" data-id="${next.id}">${esc(next.title.slice(0, 12))} ›</button>` : '<span style="flex:1"></span>'}
      </div>
    </div>`;

  touchScript(script, nodeId);
}

function renderEditor(script, node, lines, chars, nodes, head) {
  const chips = `
    <div class="chipbar">
      ${chars.map((c) => `<button class="chip ${ui.forced === c.id ? 'on' : ''}" data-act="forced" data-id="${c.id}"
        style="${ui.forced === c.id ? `color:${c.color};border-color:${c.color}` : ''}">${esc(c.name)}</button>`).join('')}
      <button class="chip add" data-act="char-manage">⚙ 角色</button>
    </div>`;

  const rows = lines.map((l, i) => `
    <div class="ed-line" data-id="${l.id}">
      <span class="count" style="font-size:11px;color:var(--muted);width:16px;flex:none;padding-top:4px">${i + 1}</span>
      <div class="col">
        <input class="spk-in" data-act="spk" data-id="${l.id}" value="${esc(l.speakerName)}"
          placeholder="${l.kind === 'stage' ? '（动作/描述）' : '角色名'}" autocomplete="off" spellcheck="false">
        <textarea class="txt-ta" data-act="txt" data-id="${l.id}" rows="1" spellcheck="false">${esc(l.text)}</textarea>
      </div>
      <div class="tools">
        <button data-act="up" data-id="${l.id}" aria-label="上移">↑</button>
        <button data-act="down" data-id="${l.id}" aria-label="下移">↓</button>
        <button data-act="del" data-id="${l.id}" aria-label="删除">×</button>
      </div>
    </div>`).join('');

  app().innerHTML = `
    ${head}
    ${chips}
    <div class="reader">
      <div class="ed-list">${rows || ''}</div>
      ${lines.length ? '' : `<div style="color:var(--muted);font-size:13.5px;padding:18px 0">还没有内容，在下面输入框里开始吧。</div>`}
    </div>
    <div class="composer">
      <textarea id="composer" placeholder="MIKE: I'm not gonna do it.&#10;不写名字则沿用上一位"></textarea>
      <div class="row">
        <div class="hint">支持 <b>名字: 台词</b> 自动分角色，可整段粘贴</div>
        <button class="btn" data-act="add" data-node="${node.id}">添加</button>
      </div>
    </div>`;

  const ta = $('#composer');
  if (ta) {
    ta.style.height = '76px';
    ta.addEventListener('keydown', (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        e.preventDefault();
        document.querySelector('[data-act="add"]').click();
      }
    });
  }
  document.querySelectorAll('.txt-ta').forEach((t) => {
    t.style.height = 'auto';
    t.style.height = t.scrollHeight + 'px';
  });
}

/* ---------------- 弹窗 ---------------- */
const modal = () => $('#modal');
function openModal(html) {
  const d = modal();
  d.innerHTML = html;
  d.showModal();
  return d;
}
function closeModal() {
  const d = modal();
  if (d.open) d.close();
}

function askNewScript() {
  ui.segKind = 'movie';
  openModal(`
    <div class="dlg-body">
      <h3>新建台词本</h3>
      <div class="field">
        <label>片名</label>
        <input id="f-title" placeholder="例如 Before Sunrise" autocomplete="off">
      </div>
      <div class="field">
        <label>类型</label>
        <div class="seg" data-seg="kind">
          <button class="on" data-val="movie" data-act="seg">电影</button>
          <button data-val="series" data-act="seg">剧集</button>
        </div>
      </div>
      <div class="field">
        <label>年份（可选）</label>
        <input id="f-year" placeholder="1995" inputmode="numeric" autocomplete="off">
      </div>
    </div>
    <div class="dlg-foot">
      <button class="btn ghost" data-act="close">取消</button>
      <button class="btn" data-act="create-script">创建</button>
    </div>
  `);
  setTimeout(() => $('#f-title') && $('#f-title').focus(), 60);
}

function askNodeName(type, parentId) {
  const label = type === 'season' ? '季' : type === 'episode' ? '集' : '场景';
  openModal(`
    <div class="dlg-body">
      <h3>添加${label}</h3>
      <div class="field">
        <label>${label}名称</label>
        <input id="f-node" placeholder="${type === 'season' ? 'Season 1' : type === 'episode' ? 'S01E01' : '咖啡馆 · 初遇'}" autocomplete="off">
      </div>
    </div>
    <div class="dlg-foot">
      <button class="btn ghost" data-act="close">取消</button>
      <button class="btn" data-act="create-node" data-type="${type}" data-parent="${parentId || ''}">添加</button>
    </div>
  `);
  setTimeout(() => $('#f-node') && $('#f-node').focus(), 60);
}

function askNodeMenu(nodeId) {
  openModal(`
    <div class="dlg-body">
      <h3>管理节点</h3>
      <div class="field">
        <label>名称</label>
        <input id="f-rename" value="">
      </div>
      <p style="font-size:12px;color:var(--muted);margin:0 0 4px">删除后，这一节点下的台词会一并删除。</p>
    </div>
    <div class="dlg-foot">
      <button class="btn danger" data-act="delete-node" data-id="${nodeId}">删除</button>
      <button class="btn" data-act="save-node" data-id="${nodeId}">保存</button>
    </div>
  `);
  dGet('nodes', nodeId).then((n) => {
    const el = $('#f-rename');
    if (el && n) el.value = n.title;
  });
}

function askCharManage(scriptId) {
  dIdx('chars', 'scriptId', scriptId).then((chars) => {
    openModal(`
      <div class="dlg-body">
        <h3>角色</h3>
        <div style="max-height:44vh;overflow:auto;margin-bottom:12px">
          ${chars.length ? chars.map((c) => `
            <div class="char-row">
              <span class="dot" style="background:${c.color}"></span>
              <input class="nm-in" data-id="${c.id}" value="${esc(c.name)}"
                style="flex:1;border:0;background:none;font:inherit;font-weight:600;font-size:14px;color:var(--ink);outline:0;border-bottom:1px dashed var(--line)">
              <input class="al-in" data-id="${c.id}" value="${esc((c.aliases || []).join(', '))}"
                placeholder="别名，逗号分隔" style="width:38%;border:0;background:none;font:inherit;font-size:11.5px;color:var(--muted);outline:0;border-bottom:1px dashed var(--line)">
              <button data-act="del-char" data-id="${c.id}" style="color:var(--danger)">删</button>
            </div>`).join('') : `<p style="color:var(--muted);font-size:13px">还没有角色。录入时写 <code>MIKE: ...</code> 会自动生成。</p>`}
        </div>
        <div class="field">
          <label>新增角色</label>
          <input id="f-char" placeholder="角色名" autocomplete="off">
        </div>
        <button class="btn ghost" data-act="purge-chars" data-script="${scriptId}" style="width:100%">清理未使用的角色</button>
      </div>
      <div class="dlg-foot">
        <button class="btn ghost" data-act="close">关闭</button>
        <button class="btn" data-act="save-chars" data-script="${scriptId}">保存</button>
      </div>
    `);
  });
}

function askScriptMenu(script) {
  openModal(`
    <div class="dlg-body">
      <h3>${esc(script.title)}</h3>
      <div class="field">
        <label>片名</label>
        <input id="f-stitle" value="${esc(script.title)}">
      </div>
      <div class="field">
        <label>年份</label>
        <input id="f-syear" value="${esc(script.year || '')}" inputmode="numeric">
      </div>
    </div>
    <div class="dlg-foot">
      <button class="btn danger" data-act="delete-script" data-id="${script.id}">删除</button>
      <button class="btn" data-act="save-script" data-id="${script.id}">保存</button>
    </div>
  `);
}

/* ---------------- 导入导出 ---------------- */
async function exportAll() {
  const data = {
    app: 'scriptbook', version: 1, exportedAt: new Date().toISOString(),
    scripts: await dAll('scripts'), nodes: await dAll('nodes'),
    lines: await dAll('lines'), chars: await dAll('chars'),
  };
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `scriptbook-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  toast('已导出备份文件');
}

function readTextFile(f) {
  return new Promise((resolve, reject) => {
    try {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result || ''));
      r.onerror = () => reject(r.error || new Error('文件读取失败'));
      r.readAsText(f, 'utf-8');
    } catch (e) {
      reject(e);
    }
  });
}

function importFile() {
  const inp = document.createElement('input');
  inp.type = 'file';
  inp.accept = '.json,application/json';
  // iOS 上 file input 必须挂在文档里，change 才会稳定触发
  inp.style.cssText = 'position:fixed;left:-9999px;top:0;width:1px;height:1px;opacity:0';
  document.body.appendChild(inp);

  let handled = false;
  inp.onchange = async () => {
    if (handled) return;
    handled = true;
    const f = inp.files && inp.files[0];
    setTimeout(() => inp.remove(), 0);
    if (!f) return;

    toast('正在导入…');
    try {
      if (!f.size) throw new Error('文件是空的（可能还没从 iCloud 下载完）');
      const text = await readTextFile(f);
      let data;
      try {
        data = JSON.parse(text);
      } catch (e) {
        throw new Error('文件不是有效的 JSON');
      }
      if (!data || !Array.isArray(data.scripts)) {
        throw new Error('这不是 Scriptbook 的备份文件');
      }
      const putAll = async (st, arr) => {
        let n = 0;
        for (const o of arr || []) {
          if (o && o.id) { await dPut(st, o); n++; }
        }
        return n;
      };
      const ns = await putAll('scripts', data.scripts);
      await putAll('nodes', data.nodes);
      const nl = await putAll('lines', data.lines);
      await putAll('chars', data.chars);
      toast(`已导入 ${ns} 本台词本、${nl} 条台词`);
      render();
    } catch (err) {
      const msg = (err && err.message) || String(err);
      toast('导入失败：' + msg);
      // toast 可能一闪而过，关键错误再用对话框确认一次
      setTimeout(() => { try { alert('导入失败：' + msg); } catch (_) {} }, 400);
    }
  };

  inp.click();
}

/* ==========================================================
   事件
   ========================================================== */
document.addEventListener('click', async (e) => {
  // 遮词揭示
  const masked = e.target.closest('.line.masked');
  if (masked) { masked.classList.remove('masked'); return; }

  const el = e.target.closest('[data-act]');
  if (!el) return;
  const act = el.dataset.act;
  const id = el.dataset.id;

  switch (act) {
    /* --- 导航 --- */
    case 'home': location.hash = '#/'; break;
    case 'open': location.hash = `#/s/${id}`; break;
    case 'open-node':
      if (!id) return;
      location.hash = `#/s/${el.dataset.script || ''}/n/${id}`;
      if (!el.dataset.script) { /* 搜索结果里已带 script */ }
      break;
    case 'back-script':
      if (ui.editing) await flushSpeakers();
      ui.editing = false;
      location.hash = `#/s/${id}`;
      break;
    case 'go': location.hash = `#/s/${parseHash().script}/n/${id}`; break;

    /* --- 新建 --- */
    case 'new-script': askNewScript(); break;
    case 'seg': {
      ui.segKind = el.dataset.val;
      el.parentElement.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b === el));
      break;
    }
    case 'create-script': {
      const title = ($('#f-title').value || '').trim();
      if (!title) { toast('先给这本台词本起个名字'); return; }
      const s = await createScript(title, ui.segKind, $('#f-year').value);
      closeModal();
      location.hash = `#/s/${s.id}`;
      break;
    }
    case 'add-node':
      askNodeName(el.dataset.type, el.dataset.parent);
      break;
    case 'create-node': {
      const name = ($('#f-node').value || '').trim();
      if (!name) { toast('给它起个名字'); return; }
      const scriptId = parseHash().script;
      await addNode(scriptId, el.dataset.parent, el.dataset.type, name);
      closeModal();
      render();
      break;
    }
    case 'node-menu': askNodeMenu(id); break;
    case 'save-node': {
      const name = ($('#f-rename').value || '').trim();
      const n = await dGet('nodes', id);
      if (n && name) { n.title = name; await dPut('nodes', n); }
      closeModal();
      render();
      break;
    }
    case 'delete-node': {
      const n = await dGet('nodes', id);
      if (!n) { closeModal(); return; }
      const nodes = await dIdx('nodes', 'scriptId', n.scriptId);
      const collect = (pid) => {
        const kids = nodes.filter((x) => (x.parentId || null) === pid);
        return [pid, ...kids.flatMap((k) => collect(k.id))];
      };
      const ids = collect(id);
      for (const nid of ids) {
        const ls = await dIdx('lines', 'nodeId', nid);
        for (const l of ls) await dDel('lines', l.id);
        await dDel('nodes', nid);
      }
      closeModal();
      render();
      toast('已删除');
      break;
    }
    case 'script-menu': {
      const s = await dGet('scripts', id);
      if (s) askScriptMenu(s);
      break;
    }
    case 'save-script': {
      const s = await dGet('scripts', id);
      if (!s) { closeModal(); return; }
      s.title = ($('#f-stitle').value || s.title).trim();
      s.year = ($('#f-syear').value || '').trim();
      await dPut('scripts', s);
      closeModal();
      render();
      break;
    }
    case 'delete-script': {
      const s = await dGet('scripts', id);
      if (!s) { closeModal(); return; }
      for (const coll of ['lines', 'nodes', 'chars']) {
        const arr = await dIdx(coll, 'scriptId', id);
        for (const o of arr) await dDel(coll, o.id);
      }
      await dDel('scripts', id);
      closeModal();
      location.hash = '#/';
      toast('已删除');
      break;
    }

    /* --- 阅读态 --- */
    case 'font': {
      const seq = [15, 17, 19, 21, 23];
      const cur = prefs.fs;
      const idx = seq.indexOf(cur);
      const nv = seq[(idx + 1) % seq.length];
      prefs.fs = nv;
      document.documentElement.style.setProperty('--fs', nv + 'px');
      toast(`字号 ${nv}px`);
      break;
    }
    case 'toggle-mask': {
      ui.mask = !ui.mask;
      prefs.mask = ui.mask;
      render();
      break;
    }
    case 'filter':
      ui.only = el.dataset.id || null;
      render();
      break;
    case 'toggle-edit':
      if (ui.editing) await flushSpeakers();
      ui.editing = !ui.editing;
      if (ui.editing) ui.mask = false;
      render();
      break;

    /* --- 编辑态 --- */
    case 'forced':
      ui.forced = ui.forced === id ? null : id;
      render();
      break;
    case 'char-manage':
      askCharManage(parseHash().script);
      break;
    case 'purge-chars': {
      const scriptId = el.dataset.script;
      const chars = await dIdx('chars', 'scriptId', scriptId);
      const lines = await dIdx('lines', 'scriptId', scriptId);
      const used = new Set(lines.map((l) => l.speakerId).filter(Boolean));
      let n = 0;
      for (const c of chars) {
        if (!used.has(c.id)) { await dDel('chars', c.id); n++; }
      }
      await askCharManage(scriptId);
      toast(n ? `已清理 ${n} 个未使用的角色` : '没有需要清理的角色');
      break;
    }
    case 'del-char': {
      await dDel('chars', id);
      const lines = await dIdx('lines', 'scriptId', parseHash().script);
      for (const l of lines) {
        if (l.speakerId === id) { l.speakerId = null; await dPut('lines', l); }
      }
      askCharManage(parseHash().script);
      break;
    }
    case 'save-chars': {
      const scriptId = el.dataset.script;
      const chars = await dIdx('chars', 'scriptId', scriptId);
      for (const c of chars) {
        const nm = document.querySelector(`.nm-in[data-id="${c.id}"]`);
        const al = document.querySelector(`.al-in[data-id="${c.id}"]`);
        if (nm) c.name = nm.value.trim() || c.name;
        if (al) c.aliases = al.value.split(/[,，]/).map((s) => s.trim()).filter(Boolean);
        await dPut('chars', c);
      }
      const nf = $('#f-char');
      if (nf && nf.value.trim()) {
        await ensureChar(scriptId, nf.value, chars);
      }
      // 同步台词上的角色名
      const lines = await dIdx('lines', 'scriptId', scriptId);
      const map = {};
      (await dIdx('chars', 'scriptId', scriptId)).forEach((c) => (map[c.id] = c.name));
      for (const l of lines) {
        if (l.speakerId && map[l.speakerId] && map[l.speakerId] !== l.speakerName) {
          l.speakerName = map[l.speakerId];
          await dPut('lines', l);
        }
      }
      closeModal();
      render();
      break;
    }
    case 'add': {
      const ta = $('#composer');
      const text = (ta && ta.value || '').trim();
      if (!text) { toast('输入框是空的'); return; }
      const n = await addBlock(parseHash().script, el.dataset.node, text, ui.forced);
      if (ta) ta.value = '';
      await render();
      const c2 = $('#composer');
      if (c2) c2.focus();
      window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' });
      toast(`已添加 ${n} 行`);
      break;
    }
    case 'up': await moveLine(id, -1); await render(); break;
    case 'down': await moveLine(id, 1); await render(); break;
    case 'del': await dDel('lines', id); await render(); break;

    /* --- 其它 --- */
    case 'export': exportAll(); break;
    case 'import': importFile(); break;
    case 'close': closeModal(); break;
  }
});

/* 编辑态输入：只对台词正文延迟写库；角色名等失焦或退出编辑时统一提交，
   避免打字过程中的半成品被登记成新角色 */
const timers = new Map();
document.addEventListener('input', (e) => {
  const t = e.target;
  if (t.classList.contains('txt-ta')) {
    t.style.height = 'auto';
    t.style.height = t.scrollHeight + 'px';
    const key = 'txt' + t.dataset.id;
    clearTimeout(timers.get(key));
    timers.set(key, setTimeout(() => updateLine(t.dataset.id, { text: t.value }), 450));
  }
});

document.addEventListener('change', async (e) => {
  const t = e.target;
  if (t.classList && t.classList.contains('spk-in')) {
    await setLineSpeaker(t.dataset.id, t.value);
  }
});

/** 退出编辑前，把界面上所有角色名一次性落库并比对 */
async function flushSpeakers() {
  const inputs = [...document.querySelectorAll('.spk-in')];
  for (const inp of inputs) {
    const val = normName(inp.value);
    const l = await dGet('lines', inp.dataset.id);
    if (!l) continue;
    if (val === (l.speakerName || '')) continue;
    await setLineSpeaker(inp.dataset.id, val);
  }
}

/* ---------- 角色条横向滚动（鼠标拖拽 / 滚轮 / 触摸） ---------- */
function paintBar(bar) {
  const max = bar.scrollWidth - bar.clientWidth;
  if (max <= 1) { bar.style.maskImage = ''; bar.style.webkitMaskImage = ''; return; }
  const l = bar.scrollLeft > 2;
  const r = bar.scrollLeft < max - 2;
  let m;
  if (l && r) m = 'linear-gradient(to right, transparent 0, #000 18px, #000 calc(100% - 22px), transparent 100%)';
  else if (l) m = 'linear-gradient(to right, transparent 0, #000 18px, #000 100%)';
  else if (r) m = 'linear-gradient(to right, #000 0, #000 calc(100% - 22px), transparent 100%)';
  else m = '';
  bar.style.maskImage = m;
  bar.style.webkitMaskImage = m;
}

function initBars(root) {
  (root || document).querySelectorAll('.chipbar').forEach((b) => {
    paintBar(b);
    if (!b._obs) {
      b._obs = new ResizeObserver(() => paintBar(b));
      b._obs.observe(b);
    }
  });
}

const barObserver = new MutationObserver(() => initBars());
if (app()) barObserver.observe(app(), { childList: true, subtree: true });
setTimeout(() => initBars(), 0);

document.addEventListener('scroll', (e) => {
  const t = e.target;
  if (t && t.classList && t.classList.contains('chipbar')) paintBar(t);
}, true);

let barDrag = null;
let barMoved = false;

document.addEventListener('pointerdown', (e) => {
  // 触摸交给系统原生滚动，带惯性，比脚本拖更顺
  if (e.pointerType && e.pointerType !== 'mouse') return;
  const bar = e.target.closest && e.target.closest('.chipbar');
  if (!bar || e.button > 0) return;
  if (bar.scrollWidth <= bar.clientWidth + 1) return;
  barDrag = { bar, id: e.pointerId, x: e.clientX, y: e.clientY, left: bar.scrollLeft, moved: false };
}, true);

document.addEventListener('pointermove', (e) => {
  if (!barDrag || e.pointerId !== barDrag.id) return;
  const dx = e.clientX - barDrag.x;
  const dy = e.clientY - barDrag.y;
  if (!barDrag.moved) {
    if (Math.abs(dx) < 5 || Math.abs(dx) < Math.abs(dy)) return;
    barDrag.moved = true;
    barDrag.bar.classList.add('grabbing');
    try { barDrag.bar.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }
  }
  barDrag.bar.scrollLeft = barDrag.left - dx;
  e.preventDefault();
}, { passive: false });

['pointerup', 'pointercancel', 'blur'].forEach((t) => {
  document.addEventListener(t, () => {
    if (!barDrag) return;
    if (barDrag.moved) barMoved = true;
    barDrag.bar.classList.remove('grabbing');
    barDrag = null;
  }, true);
});

document.addEventListener('click', (e) => {
  if (!barMoved) return;
  if (e.target.closest && e.target.closest('.chipbar')) {
    e.stopPropagation();
    e.preventDefault();
  }
  barMoved = false;
}, true);

document.addEventListener('wheel', (e) => {
  const bar = e.target.closest && e.target.closest('.chipbar');
  if (!bar) return;
  if (bar.scrollWidth <= bar.clientWidth + 1) return;
  if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
  const before = bar.scrollLeft;
  bar.scrollLeft = before + e.deltaY;
  if (bar.scrollLeft !== before) e.preventDefault();
}, { passive: false });

/* 顶栏阴影 */
window.addEventListener('scroll', () => {
  const tb = document.querySelector('.topbar');
  if (tb) tb.classList.toggle('scrolled', window.scrollY > 4);
}, { passive: true });

/* ---------------- 启动 ---------------- */
document.documentElement.style.setProperty('--fs', prefs.fs + 'px');

window.addEventListener('hashchange', () => {
  ui.only = null;
  ui.editing = false;
  ui.forced = null;
  render();
});

function bootError(err) {
  const msg = (err && (err.stack || err.message)) || String(err);
  app().innerHTML = `<div style="padding:24px 18px;font:13px/1.7 ui-monospace,Menlo,Consolas,monospace;color:#b4513f;white-space:pre-wrap;word-break:break-word">启动失败，请把这段文字截图给助手：\n\n${esc(msg)}</div>`;
}
window.addEventListener('unhandledrejection', (e) => bootError(e.reason));

render().then(() => { document.body.dataset.ready = '1'; }).catch(bootError);

if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}
