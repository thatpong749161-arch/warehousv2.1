'use strict';
/* ระบบเบิก/คืนเครื่อง v2 — PWA (vanilla JS + Supabase)
   ผู้เบิก      : เลือกรุ่น + จำนวน → ส่งคำขอ (ไม่ต้องสนสต็อก/IMEI)
   ผู้จ่ายเบิก  : สร้างรุ่น · สต็อกนับเป็นจำนวน · จ่ายตามคำขอโดยสแกน IMEI ทีละเครื่อง · รับคืน */
const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = d => new Date(d).toLocaleString('th-TH', { dateStyle: 'short', timeStyle: 'short' });
const dShort = d => new Date(d).toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: '2-digit' });
const dayTxt = n => n === 0 ? 'วันนี้' : n + ' วัน';
const dtLong = d => d ? new Date(d).toLocaleString('th-TH', { dateStyle: 'long', timeStyle: 'short' }) : '';
const num = n => Number(n || 0).toLocaleString('th-TH');
const DOC_T = { ISSUE: 'จ่าย', RETURN: 'คืน' };
const DOC_CLS = { ISSUE: 'warn', RETURN: 'ok' };
const REQ_T = { PENDING: 'รอจ่าย', ISSUED: 'จ่ายแล้ว', CANCELLED: 'ยกเลิก' };
const REQ_CLS = { PENDING: 'warn', ISSUED: 'ok', CANCELLED: '' };
const MOVE_T = { REG: 'ลง IMEI ของเดิม', SOLD: 'ขาย (ไม่คืนสต็อก)', INIT: 'ยอดเริ่มต้น', IN: 'รับเข้า', OUT: 'ตัดออก', SET: 'ตรวจนับ', ISSUE: 'จ่าย', RETURN: 'รับคืน' };
const ROLE_T = { requester: 'ผู้เบิก', issuer: 'ผู้จ่ายเบิก', viewer: 'ผู้ดู Activate' };
const DRAFT_KEY = 'draft-v2';
const APP_VER = '5.7.0';
// เข้าระบบด้วย ID: ระบบแปลง ID เป็นอีเมลภายใน (ไม่มีการส่งอีเมลจริง) · พิมพ์อีเมลเต็มก็ยังใช้ได้ (บัญชีเดิม)
const ID_DOMAIN = 'loan.local';
const toEmail = id => { id = String(id || '').trim(); return id.includes('@') ? id.toLowerCase() : id.toLowerCase() + '@' + ID_DOMAIN; };
const showId = email => String(email || '').endsWith('@' + ID_DOMAIN) ? email.slice(0, -ID_DOMAIN.length - 1) : (email || '');
const ID_RE = /^[a-z0-9._-]{3,30}$/i;

/* ---------- Supabase ---------- */
const cfg = window.APP_CONFIG || {};
const ORG = cfg.ORG_NAME || '';
const ALLOW_SIGNUP = !/^(0|false|no)$/i.test(String(cfg.ALLOW_SIGNUP ?? '1'));
const configured = !!(window.supabase && /^https?:\/\//.test(cfg.SUPABASE_URL || '') && cfg.SUPABASE_ANON_KEY && !/YOUR_/.test(cfg.SUPABASE_URL + cfg.SUPABASE_ANON_KEY));
const sb = configured ? window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY, { auth: { persistSession: true, autoRefreshToken: true } }) : null;

const state = {
  view: '', session: null, role: 'requester', me: { name: '', dept: '', username: '' }, authTab: 'login', signupOpen: true, operator: '', busy: false, loadErr: '',
  models: [], modelMap: new Map(), reqs: [], reqLimit: 200, anns: [], annEdit: null, annImgs: new Map(), annDraft: null, bills: null, billCats: [], billImgs: new Map(), billTab: 'dash', billEdit: null, billDraft: null, billRange: '30', billFrom: '', billTo: '', billF: {},
  acts: [], actQ: '', actM: '', actAccess: 'all', actShare: null, actAt: '', pub: null, actSel: null, actShares: null, imeiSel: new Set(), devDel: null, act: { imei: '', model_id: null, model: '', color: '', note: '', info: '', auto: false },
  avail: new Map(), devMap: new Map(), tpl: {}, tplNew: [], imp: null, impMode: 'new', impCreate: true, rcv: { model_id: null, mode: 'new', items: [], note: '' }, rcvQ: '', imeiQ: '',
  open: [], openMap: new Map(), docs: [], docsLimit: 300,
  req: { person: '', dept: '', purpose: '', note: '', qty: {} },
  ful: null, // { no, items: [{ imei, model_id }], cur: model_id }
  cart: { return: [] }, rnote: '', retPerson: '', retQ: '', loose: false,
  outQ: '', hq: '', ht: '', rq: 'PENDING', pq: '', mq: '', sq: '', newModel: '', newQty: '',
  stockTab: 'device', newItem: { name: '', unit: '', qty: '', ret: true }, iopen: [], retItems: {}
};
// v5.0 สิทธิ์รายคน: request = ขอเบิก · issue = จ่าย/คืน/สต็อก/บิล · act = บันทึก Activate · actview = ดู Activate · admin = ผู้ดูแลระบบ
const P = () => state.perm || {};
const isIssuer = () => !!P().issue;
const isAdmin = () => !!P().admin;
const actEditor = () => isAdmin() || !!P().issue;
const PERM_T = [['request', 'เบิก'], ['issue', 'จ่าย (+Activate)'], ['actview', 'ดู Activate'], ['billview', 'ดูบิลผิด'], ['debt', 'ติดตามหนี้สิน'], ['admin', 'ผู้ดูแล']];
const canBillView = () => !!(P().issue || P().billview);
const roleLabel = () => isAdmin() ? 'ผู้ดูแล' : isIssuer() ? 'ผู้จ่ายเบิก' : P().request ? 'ผู้เบิก' : P().act ? 'Activate' : P().actview ? 'ผู้ดู Activate' : P().billview ? 'ผู้ดูบิลผิด' : P().debt ? 'ติดตามหนี้' : 'ไม่มีสิทธิ์'
// v3.0 ของใช้ (เก้าอี้ บูธ ...) = models.kind 'item' · นับเป็นจำนวน ไม่มี IMEI
const isItemM = id => state.modelMap.get(+id)?.kind === 'item';
const unitOf = id => state.modelMap.get(+id)?.unit || 'เครื่อง';
const unitByName = n => state.models.find(m => m.name === n)?.unit || '';
const devModels = () => state.models.filter(m => m.kind !== 'item');
const ilRem = l => l.qty - l.returned - l.lost;

/* ---------- เมนูตามสิทธิ์ ---------- */
const IC = {
  req: '<path d="M12 14V3M7 8l5-5 5 5M4 17v3h16v-3"/>',
  list: '<path d="M8.5 3.5h7v3h-7zM6.5 5H4.5v16h15V5h-2M8 11h8M8 15h5"/>',
  ret: '<path d="M12 3v11M7 9l5 5 5-5M4 17v3h16v-3"/>',
  dev: '<rect x="7" y="2.5" width="10" height="19" rx="2"/><path d="M10.5 18.5h3"/>',
  box: '<path d="M3 7.5 12 3l9 4.5v9L12 21l-9-4.5zM3 7.5l9 4.5 9-4.5M12 12v9"/>',
  hist: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2V3zM9 8h6M9 12h6"/>',
  act: '<rect x="6" y="2.5" width="12" height="19" rx="2.5"/><path d="M9 12.2l2.1 2.1L15 10.4"/>',
  bill: '<path d="M6 2.5h12v19l-2.5-1.6L13 21.5l-2-1.6-2.5 1.6L6 19.9V2.5z"/><path d="M12 7.5v4.5M12 15.2v.3"/>',
  news: '<path d="M3 10.5v3h2.5L12 18V6L5.5 10.5H3zM15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/>',
  debt: '<circle cx="12" cy="12" r="9"/><path d="M14.8 9.2c-.5-1-1.6-1.6-2.8-1.6-1.6 0-2.8.9-2.8 2.1 0 2.8 5.6 1.5 5.6 4.4 0 1.2-1.2 2.2-2.8 2.2-1.3 0-2.4-.6-2.9-1.7M12 6v1.6M12 16.4V18"/>',
  more: '<rect x="3.5" y="3.5" width="7" height="7" rx="2"/><rect x="13.5" y="3.5" width="7" height="7" rx="2"/><rect x="3.5" y="13.5" width="7" height="7" rx="2"/><rect x="13.5" y="13.5" width="7" height="7" rx="2"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2.8v2.4M12 18.8v2.4M2.8 12h2.4M18.8 12h2.4M5.5 5.5l1.7 1.7M16.8 16.8l1.7 1.7M5.5 18.5l1.7-1.7M16.8 7.2l1.7-1.7"/>'
};
function navList() {
  const p = P(), n = [];
  if (p.issue) n.push(['requests', 'คำขอ', 'list'], ['return', 'รับคืน', 'ret'], ['out', 'ค้างอยู่', 'dev'], ['stock', 'สต็อก', 'box']);
  else if (p.request) n.push(['request', 'ขอเบิก', 'req'], ['requests', 'คำขอของฉัน', 'list']);
  if (p.act || p.actview || p.admin) n.push(['act', 'Activate', 'act']);
  if (p.issue) n.push(['bills', 'บันทึกบิลผิด', 'bill']); else if (p.billview) n.push(['bills', 'บิลผิด', 'bill']);
  if (p.debt || p.admin) n.push(['debt', 'ติดตามหนี้', 'debt']);
  if (p.request || p.issue) n.push(['news', 'ประกาศ', 'news']);
  if (p.issue) n.push(['history', 'ประวัติ', 'hist']);
  if (!n.length) n.push(['settings', 'ตั้งค่า', 'hist']);
  return n;
}
const extraList = () => { const p = P(), e = ['settings']; if (p.request || p.issue) e.push('request'); if (p.issue) e.push('fulfill', 'receive', 'import'); if (p.act) e.push('actimp'); return e; };
// แถบล่างแสดงได้ไม่เกิน 5 ปุ่ม — ที่เหลือรวมไว้ใน “☰ เมนู”
const MORE_D = { debt: 'ลูกหนี้ผ่อน · รับชำระ · Aging', act: 'บันทึก / ดูเครื่องที่ Activate', bills: 'บิลผิด หลักฐานไม่ครบ', news: 'ประกาศถึงทุกคน', history: 'เอกสารเบิก/จ่าย/คืนย้อนหลัง', settings: 'บัญชี · ผู้ใช้ · สิทธิ์', actimp: 'นำเข้ารายการ Activate จาก Excel', import: 'นำเข้าสต็อกจาก Excel' };
const navSplit = () => { const n = navList(); return n.length <= 5 ? [n, []] : [n.slice(0, 4), n.slice(4)]; };
function moreList() {
  const m = navSplit()[1].slice(), p = P();
  if (m.length) { if (p.act) m.push(['actimp', 'นำเข้า Activate', 'ret']); m.push(['settings', 'ตั้งค่า', 'gear']); }
  return m;
}
const allowed = v => v === 'more' ? moreList().length > 0 : navList().some(x => x[0] === v) || extraList().includes(v);
const fixView = () => { if (!allowed(state.view)) state.view = navList()[0][0]; };

function renderNav() {
  const pend = state.reqs.filter(r => r.status === 'PENDING').length;
  const badge = { requests: pend, out: new Set([...state.open, ...state.iopen].map(l => l.person)).size, news: annUnseen() };
  const on = v => state.view === v || (v === 'requests' && state.view === 'fulfill') || (v === 'stock' && /^(receive|import)$/.test(state.view));
  const [main, more] = navSplit(), inMore = more.some(([v]) => on(v)) || (more.length && /^(more|settings|actimp)$/.test(state.view));
  const mb = more.reduce((n, [v]) => n + (badge[v] || 0), 0);
  $('#nav').innerHTML = state.session ? main.map(([v, t, i]) => `<button data-view="${v}" class="${on(v) ? 'on' : ''}" data-n="${badge[v] || ''}"><svg viewBox="0 0 24 24">${IC[i]}</svg><span>${t}</span></button>`).join('')
    + (more.length ? `<button data-view="more" class="${inMore ? 'on' : ''}" data-n="${mb || ''}"><svg viewBox="0 0 24 24">${IC.more}</svg><span>${inMore && state.view !== 'more' ? esc((more.find(([v]) => on(v)) || [, state.view === 'settings' ? 'ตั้งค่า' : 'เมนู'])[1]) : 'เมนู'}</span></button>` : '') : '';
  renderTicker();
  const rb = $('#role'); if (rb) { rb.hidden = !state.session; rb.textContent = roleLabel(); rb.className = 'badge' + (isIssuer() || isAdmin() ? ' warn' : ''); }
}

/* ---------- helpers ---------- */
const errMsg = e => {
  const m = e?.message || String(e);
  if (/failed to fetch|networkerror|load failed/i.test(m)) return 'เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ — ตรวจสอบอินเทอร์เน็ต';
  if (/schema cache|relation .* does not exist|could not find the function/i.test(m)) return 'ฐานข้อมูลยังไม่ได้อัปเดต — รันไฟล์ supabase/schema.sql ใน Supabase SQL Editor';
  return m;
};
function toast(msg, err) {
  const t = $('#toast'), host = [...document.querySelectorAll('dialog[open]')].pop() || document.body;
  if (t.parentNode !== host) host.appendChild(t); // ถ้ามีหน้าต่างเปิดอยู่ ต้องอยู่ในหน้าต่าง ไม่งั้นจะถูกบัง
  t.textContent = msg; t.className = 'show' + (err ? ' err' : '');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.className = '', 2800);
}
let ac;
function beep(ok = true) {
  try {
    ac = ac || new (window.AudioContext || window.webkitAudioContext)();
    const o = ac.createOscillator(), g = ac.createGain();
    o.frequency.value = ok ? 1000 : 300; g.gain.value = .1; o.connect(g); g.connect(ac.destination);
    o.start(); o.stop(ac.currentTime + .12);
  } catch { }
  navigator.vibrate?.(ok ? 40 : [80, 40, 80]);
}
const loadScript = url => new Promise((res, rej) => {
  if (document.querySelector(`script[src="${url}"]`)) return res();
  const s = document.createElement('script'); s.src = url; s.onload = res; s.onerror = () => rej(new Error('โหลดไลบรารีไม่ได้ (ต้องออนไลน์ครั้งแรก)')); document.head.appendChild(s);
});
function download(name, text, mime) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: mime }));
  a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
const csvCell = v => '"' + String(v ?? '').replace(/"/g, '""') + '"';
const opName = () => state.operator.trim() || state.me.name || state.me.username || showId(state.session?.user?.email);
const daysSince = d => Math.max(0, Math.floor((Date.now() - new Date(d)) / 864e5));
const reqQty = r => r.request_items.reduce((a, i) => a + i.qty, 0);
const reqIssued = r => r.request_items.reduce((a, i) => a + (i.issued || 0), 0);
const saveDraft = () => { try { localStorage.setItem(DRAFT_KEY, JSON.stringify({ req: state.req, ful: state.ful, ret: state.cart.return, reti: state.retItems, rnote: state.rnote, retPerson: state.retPerson, rcv: state.rcv })); } catch { } };
function loadDraft() {
  try {
    const d = JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null'); if (!d) return;
    Object.assign(state.req, d.req || {}); state.req.qty = d.req?.qty || {};
    state.ful = d.ful || null; state.cart.return = d.ret || []; state.retItems = d.reti || {};
    if (state.ful && !state.ful.qty) state.ful.qty = {};
    state.rnote = d.rnote || ''; state.retPerson = d.retPerson || '';
    if (d.rcv) state.rcv = Object.assign({ model_id: null, mode: 'new', items: [], note: '' }, d.rcv);
  } catch { }
}
function cleanDraft() {
  Object.keys(state.req.qty).forEach(id => { if (!state.modelMap.get(+id)?.active) delete state.req.qty[id]; else if (state.req.qty[id] > availOf(+id)) { const a = availOf(+id); if (a > 0) state.req.qty[id] = a; else delete state.req.qty[id]; } });
  state.rcv.items = (state.rcv.items || []).filter(x => !state.devMap.has(x) && !state.openMap.has(x));
  if (state.ful && (!isIssuer() || state.reqs.find(r => r.req_no === state.ful.no)?.status !== 'PENDING')) state.ful = null;
  state.cart.return = isIssuer() ? state.cart.return.filter(l => state.openMap.has(l.imei)) : [];
  saveDraft();
}

/* ---------- Excel (.xlsx) แบบเบา: เขียน/อ่านเองในเบราว์เซอร์ ไม่ต้องโหลดไลบรารี ---------- */
const XL = (() => {
  const enc = new TextEncoder(), dec = new TextDecoder();
  const crcT = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  const crc32 = b => { let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = crcT[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
  function zip(files) {
    const parts = [], cd = []; let off = 0;
    for (const f of files) {
      const nm = enc.encode(f.name), d = enc.encode(f.data), c = crc32(d);
      const h = new DataView(new ArrayBuffer(30));
      h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(12, 0x21, true);
      h.setUint32(14, c, true); h.setUint32(18, d.length, true); h.setUint32(22, d.length, true); h.setUint16(26, nm.length, true);
      parts.push(new Uint8Array(h.buffer), nm, d);
      const e = new DataView(new ArrayBuffer(46));
      e.setUint32(0, 0x02014b50, true); e.setUint16(4, 20, true); e.setUint16(6, 20, true); e.setUint16(8, 0x0800, true); e.setUint16(14, 0x21, true);
      e.setUint32(16, c, true); e.setUint32(20, d.length, true); e.setUint32(24, d.length, true); e.setUint16(28, nm.length, true); e.setUint32(42, off, true);
      cd.push(new Uint8Array(e.buffer), nm);
      off += 30 + nm.length + d.length;
    }
    const size = cd.reduce((a, x) => a + x.length, 0), end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, size, true); end.setUint32(16, off, true);
    return new Blob([...parts, ...cd, new Uint8Array(end.buffer)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  }
  const x = v => String(v ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
  const col = i => { let s = ''; i++; while (i) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };
  // sheet: { name, widths:[...], rows:[[{v, s, n}]], freeze, validation:{sqref, formula} }  s = style index · n = ตัวเลข
  function sheetXml(sh) {
    const rows = sh.rows.map((r, ri) => `<row r="${ri + 1}">${r.map((c, ci) => { if (c == null) return ''; const ref = col(ci) + (ri + 1), st = c.s ? ` s="${c.s}"` : '';
      if (c.v === '' || c.v == null) return `<c r="${ref}"${st}/>`;
      return c.n ? `<c r="${ref}"${st}><v>${c.v}</v></c>` : `<c r="${ref}"${st} t="inlineStr"><is><t xml:space="preserve">${x(c.v)}</t></is></c>`; }).join('')}</row>`).join('');
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">`
      + (sh.freeze ? `<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>` : '')
      + `<cols>${(sh.widths || []).map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols><sheetData>${rows}</sheetData>`
      + (sh.filter && sh.rows.length ? `<autoFilter ref="A1:${col(sh.rows[0].length - 1)}${sh.rows.length}"/>` : '')
      + (sh.validation ? `<dataValidations count="1"><dataValidation type="list" allowBlank="1" showErrorMessage="0" sqref="${sh.validation.sqref}"><formula1>${x(sh.validation.formula)}</formula1></dataValidation></dataValidations>` : '')
      + `</worksheet>`;
  }
  const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<fonts count="4"><font><sz val="11"/><name val="Tahoma"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Tahoma"/></font><font><b/><sz val="14"/><name val="Tahoma"/></font><font><sz val="10"/><color rgb="FF5D6A75"/><name val="Tahoma"/></font></fonts>
<fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF101820"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFFF6D6"/><bgColor indexed="64"/></patternFill></fill></fills>
<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left style="thin"><color rgb="FFC9D0D6"/></left><right style="thin"><color rgb="FFC9D0D6"/></right><top style="thin"><color rgb="FFC9D0D6"/></top><bottom style="thin"><color rgb="FFC9D0D6"/></bottom><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="6"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/><xf numFmtId="49" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1"/><xf numFmtId="49" fontId="0" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFill="1" applyBorder="1"/><xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
  function workbook(sheets) {
    const files = [
      { name: '[Content_Types].xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>` },
      { name: '_rels/.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>` },
      { name: 'xl/workbook.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((sh, i) => `<sheet name="${x(sh.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>` },
      { name: 'xl/_rels/workbook.xml.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>` },
      { name: 'xl/styles.xml', data: STYLES },
      ...sheets.map((sh, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: sheetXml(sh) }))
    ];
    return zip(files);
  }
  // ---- อ่าน .xlsx (รองรับไฟล์จาก Excel / Google Sheets / LibreOffice)
  async function unzip(buf) {
    const dv = new DataView(buf), u8 = new Uint8Array(buf); let eocd = -1;
    for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 65557); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    if (eocd < 0) throw new Error('ไฟล์นี้ไม่ใช่ Excel (.xlsx)');
    const n = dv.getUint16(eocd + 10, true), ent = {}; let p = dv.getUint32(eocd + 16, true);
    for (let k = 0; k < n; k++) {
      const nl = dv.getUint16(p + 28, true), el = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true);
      ent[dec.decode(u8.subarray(p + 46, p + 46 + nl))] = { m: dv.getUint16(p + 10, true), size: dv.getUint32(p + 20, true), lho: dv.getUint32(p + 42, true) };
      p += 46 + nl + el + cl;
    }
    return async name => {
      const e = ent[name]; if (!e) return null;
      const st = e.lho + 30 + dv.getUint16(e.lho + 26, true) + dv.getUint16(e.lho + 28, true), data = u8.subarray(st, st + e.size);
      if (e.m === 0) return dec.decode(data);
      if (e.m !== 8) throw new Error('รูปแบบไฟล์ไม่รองรับ');
      if (typeof DecompressionStream === 'undefined') throw new Error('เบราว์เซอร์นี้เปิด .xlsx ไม่ได้ — บันทึกเป็น CSV แล้วนำเข้าแทน');
      return await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
    };
  }
  const parse = t => new DOMParser().parseFromString(t, 'application/xml');
  const tags = (n, t) => [...n.getElementsByTagNameNS('*', t)];
  const colIdx = r => { const m = /^([A-Z]+)/.exec(r || ''); let n = 0; if (!m) return -1; for (const ch of m[1]) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1; };
  // คืนค่า { sheets: [{name, rows:[[string]]}] }
  async function readXlsx(buf) {
    const read = await unzip(buf);
    const wb = parse(await read('xl/workbook.xml') || ''), rels = parse(await read('xl/_rels/workbook.xml.rels') || '');
    const ss = await read('xl/sharedStrings.xml'), shared = ss ? tags(parse(ss), 'si').map(si => tags(si, 't').map(t => t.textContent).join('')) : [];
    const target = {}; tags(rels, 'Relationship').forEach(r => target[r.getAttribute('Id')] = r.getAttribute('Target'));
    const out = [];
    for (const sh of tags(wb, 'sheet')) {
      const rid = sh.getAttribute('r:id') || [...sh.attributes].find(a => a.localName === 'id')?.value;
      let t = target[rid] || ''; t = t.startsWith('/') ? t.slice(1) : 'xl/' + t.replace(/^\.\//, '');
      const xml = await read(t); if (!xml) continue;
      const rows = [];
      tags(parse(xml), 'row').forEach(r => {
        const ri = (+r.getAttribute('r') || rows.length + 1) - 1, row = [];
        tags(r, 'c').forEach((c, k) => {
          const ci = c.getAttribute('r') ? colIdx(c.getAttribute('r')) : k, ty = c.getAttribute('t'), v = tags(c, 'v')[0]?.textContent ?? '';
          let val = ty === 's' ? (shared[+v] ?? '') : ty === 'inlineStr' ? tags(c, 't').map(t => t.textContent).join('') : v;
          if ((!ty || ty === 'n') && /^-?\d+(\.\d+)?(e[+-]?\d+)?$/i.test(val)) { const num = Number(val); if (Number.isInteger(num) && Math.abs(num) < 1e16) val = num.toFixed(0); }
          row[ci] = val;
        });
        rows[ri] = row;
      });
      out.push({ name: sh.getAttribute('name'), rows: Array.from(rows, r => Array.from(r || [], v => v ?? '')) });
    }
    return { sheets: out };
  }
  function readCsv(text) {
    text = text.replace(/^﻿/, '');
    const first = text.split(/\r?\n/)[0] || '', d = [',', ';', '\t'].sort((a, b) => first.split(b).length - first.split(a).length)[0];
    const rows = []; let row = [], cur = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (q) { if (ch === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
      else if (ch === '"') q = true;
      else if (ch === d) { row.push(cur); cur = ''; }
      else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cur); rows.push(row); row = []; cur = ''; }
      else cur += ch;
    }
    if (cur || row.length) { row.push(cur); rows.push(row); }
    return { sheets: [{ name: 'CSV', rows }] };
  }
  return { workbook, readXlsx, readCsv };
})();
const downloadBlob = (name, blob) => { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); };

/* ---------- data (Supabase) ---------- */
async function fetchAll(build) {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await build(from, from + 999);
    if (error) throw error;
    out.push(...data);
    if (data.length < 1000) break;
  }
  return out;
}
async function loadAppConfig() {
  try { const { data } = await sb.rpc('app_config'); if (data) { state.signupOpen = data.allow_signup !== false; state.actAccess = data.act_access || 'all'; } } catch { }
}
async function loadRole() {
  const { data, error } = await sb.from('profiles').select('role,name,dept,username,can_request,can_issue,can_act,can_actview,can_billview,can_debt,is_admin').eq('user_id', state.session.user.id).maybeSingle();
  if (error) throw error;
  state.perm = { request: !!data?.can_request, issue: !!data?.can_issue, act: !!data?.can_issue, actview: !!data?.can_actview, billview: !!data?.can_billview, debt: !!data?.can_debt, admin: !!data?.is_admin };
  state.role = state.perm.issue ? 'issuer' : state.perm.request ? 'requester' : 'viewer';
  state.me = { name: data?.name || '', dept: data?.dept || '', username: data?.username || showId(state.session.user.email) };
}
// จำนวนพร้อมเบิก/ลง IMEI แล้ว ต่อรุ่น (ทุกคน) · รายการ IMEI ในคลัง (ผู้จ่ายเบิก)
async function loadAvail() {
  const { data, error } = await sb.rpc('model_avail');
  if (error) throw error;
  state.avail = new Map((data || []).map(r => [r.model_id, r]));
}
async function loadDevices() {
  const rows = await fetchAll((a, b) => sb.from('devices').select('imei,model_id').eq('status', 'IN_STOCK').order('imei').range(a, b));
  state.devMap = new Map(rows.map(d => [d.imei, d.model_id]));
  const { data: ser } = await sb.from('item_serials').select('id, model_id, serial, status, person, issue_doc').order('serial');
  state.iser = ser || [];
}
const serOf = (mid, st) => (state.iser || []).filter(x => x.model_id === +mid && (!st || x.status === st));
const parseSerials = t => [...new Set(String(t || '').split(/[\s,;]+/).map(x => x.trim().toUpperCase()).filter(Boolean))];
const availOf = id => state.avail.get(id)?.avail ?? (state.modelMap.get(id)?.stock || 0);
const regOf = id => state.avail.get(id)?.registered ?? 0;
const unregOf = id => Math.max(0, (state.modelMap.get(id)?.stock || 0) - regOf(id));
async function loadActs() {
  state.acts = await fetchAll((a, b) => sb.from('activations').select('*').order('activated_at', { ascending: false }).order('id', { ascending: false }).range(a, b));
}
// รูปในประกาศ (โหลดเฉพาะตอนเปิดหน้าประกาศ)
async function loadAnnImgs() {
  const { data, error } = await sb.from('ann_images').select('id, ann_id, pos, data').order('ann_id').order('pos').order('id');
  if (error) return;
  const m = new Map(); data.forEach(r => { if (!m.has(r.ann_id)) m.set(r.ann_id, []); m.get(r.ann_id).push(r); });
  state.annImgs = m;
}
// ย่อรูปในเครื่องก่อนอัป: ด้านยาวสุด 1280px · JPEG 80% (PNG โปร่งใสก็แปลงเป็นพื้นขาว)
function shrinkImage(file, max = 1280, q = 0.8) {
  return new Promise((res, rej) => {
    if (!/^image\//.test(file.type)) return rej(new Error('ไฟล์นี้ไม่ใช่รูป'));
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => {
      const draw = m => { const k = Math.min(1, m / Math.max(img.naturalWidth, img.naturalHeight));
        const c = document.createElement('canvas'); c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
        const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height); return c; };
      let c = draw(max), d = c.toDataURL('image/jpeg', q);
      if (d.length > 1400000) d = c.toDataURL('image/jpeg', 0.6);
      for (let m = max; d.length > 1400000 && m > 800; ) { m = Math.round(m * 0.8); d = draw(m).toDataURL('image/jpeg', 0.7); } // รูปใหญ่มาก → ลดขนาดจนพอดีที่เก็บ
      URL.revokeObjectURL(url); res(d);
    };
    img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('เปิดรูปไม่ได้ (รองรับ JPG / PNG / WebP)')); };
    img.src = url;
  });
}
async function loadAnns() {
  const { data, error } = await sb.from('announcements').select('*').order('pinned', { ascending: false }).order('created_at', { ascending: false }).limit(100);
  if (error) throw error;
  state.anns = data;
}
async function loadModels() {
  const { data, error } = await sb.from('models').select('*').order('name');
  if (error) throw error;
  state.models = data; state.modelMap = new Map(data.map(m => [m.id, m]));
}
async function loadReqs() {
  const { data, error } = await sb.from('requests').select('*, request_items(*)').order('created_at', { ascending: false }).limit(state.reqLimit);
  if (error) throw error;
  data.forEach(r => r.request_items.sort((a, b) => a.id - b.id));
  state.reqs = data;
}
async function loadOpen() {
  state.open = await fetchAll((a, b) => sb.from('loans').select('*').is('returned_at', null).order('issued_at', { ascending: false }).order('id').range(a, b));
  state.openMap = new Map(state.open.map(l => [l.imei, l]));
  state.iopen = await fetchAll((a, b) => sb.from('item_loans').select('*').is('closed_at', null).order('issued_at').order('id').range(a, b));
}
async function loadDocs() {
  const { data, error } = await sb.from('documents').select('*, document_items(imei, model, qty, serials)').order('created_at', { ascending: false }).limit(state.docsLimit);
  if (error) throw error;
  state.docs = data;
}
async function refresh() {
  if (!sb || !state.session) return;
  try {
    await loadRole();
    const jobs = [loadModels(), loadReqs(), loadAppConfig(), loadAnns(), loadAvail(), loadActs()];
    if (isIssuer()) jobs.push(loadOpen(), loadDocs(), loadDevices()); else { state.open = []; state.iopen = []; state.openMap = new Map(); state.docs = []; state.devMap = new Map(); }
    await Promise.all(jobs); state.loadErr = '';
  } catch (e) { state.loadErr = errMsg(e); }
  fixView();
}
async function guarded(fn) {
  if (state.busy) return toast('กำลังบันทึก/โหลดข้อมูล รอสักครู่...');
  state.busy = true; document.body.classList.add('busy');
  let timer;
  const timeout = new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('เซิร์ฟเวอร์ตอบช้าเกินไป — ตรวจสอบอินเทอร์เน็ตแล้วลองใหม่ (กดรีเฟรชเพื่อดูว่าบันทึกแล้วหรือยัง)')), 30000); });
  try { await Promise.race([fn(), timeout]); } catch (e) { toast(errMsg(e), true); }
  finally { clearTimeout(timer); state.busy = false; document.body.classList.remove('busy'); }
}
async function rpc(name, args) {
  const { data, error } = await sb.rpc(name, args);
  if (error) throw error;
  return data;
}

/* ---------- scanner ---------- */
async function openScanner(onCode, { multi = true } = {}) {
  const dlg = $('#scanDlg'), msg = $('#scanMsg'), video = $('#scanVideo'), reader = $('#reader');
  msg.textContent = 'กำลังเปิดกล้อง...'; video.hidden = false; reader.hidden = true;
  let stopped = false, stream, timer, h5, last = '', lastT = 0, busy = false;
  const stop = () => {
    if (stopped) return; stopped = true; clearInterval(timer);
    stream?.getTracks().forEach(t => t.stop()); video.srcObject = null;
    if (h5) { h5.stop().catch(() => { }).finally(() => { try { h5.clear(); } catch { } }); }
    if (dlg.open) dlg.close();
  };
  const handle = code => {
    const now = Date.now();
    if (code === last && now - lastT < 1500) return;
    last = code; lastT = now;
    const r = onCode(code);
    const ok = r !== false && !(typeof r === 'string' && r.startsWith('✗'));
    beep(ok); msg.textContent = typeof r === 'string' ? r : (ok ? '✓ ' + code : '✗ ' + code);
    if (!multi && ok) stop();
  };
  dlg.onclose = stop; $('#scanClose').onclick = stop;
  dlg.showModal();
  if (!navigator.mediaDevices?.getUserMedia) { msg.textContent = 'เบราว์เซอร์นี้ไม่รองรับกล้อง (ต้องใช้ HTTPS) — ใช้เครื่องยิงบาร์โค้ดหรือพิมพ์รหัสแทนได้'; return; }
  try {
    if ('BarcodeDetector' in window) {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
      video.srcObject = stream; await video.play();
      const fmts = await BarcodeDetector.getSupportedFormats();
      const det = new BarcodeDetector({ formats: fmts });
      msg.textContent = 'เล็งกล้องไปที่บาร์โค้ด IMEI';
      timer = setInterval(async () => {
        if (busy || stopped) return; busy = true;
        try { const r = await det.detect(video); if (r[0]?.rawValue) handle(r[0].rawValue); } catch { }
        busy = false;
      }, 200);
    } else {
      await loadScript('https://unpkg.com/html5-qrcode@2.3.8/html5-qrcode.min.js');
      video.hidden = true; reader.hidden = false;
      h5 = new Html5Qrcode('reader');
      await h5.start({ facingMode: 'environment' }, { fps: 10, qrbox: { width: 260, height: 260 } }, handle, () => { });
      msg.textContent = 'เล็งกล้องไปที่บาร์โค้ด IMEI';
    }
  } catch (e) {
    msg.textContent = 'เปิดกล้องไม่ได้: ' + (e.message || e.name) + ' — ตรวจสอบสิทธิ์กล้อง/HTTPS';
  }
}

/* ---------- IMEI ---------- */
function validImei(s) {
  if (state.loose) return /^[A-Z0-9-]{5,30}$/.test(s);
  if (!/^\d{15}$/.test(s)) return false;
  let sum = 0;
  for (let i = 0; i < 15; i++) { let d = +s[i]; if (i % 2 === 1) { d *= 2; if (d > 9) d -= 9; } sum += d; }
  return sum % 10 === 0;
}
function normImei(raw) {
  let s = String(raw).trim().replace(/\s+/g, '');
  if (!state.loose) { const m = s.match(/\d{15}/); if (m) s = m[0]; }
  return s.toUpperCase();
}
const addImei = (kind, raw) => kind === 'ful' ? addFul(raw) : kind === 'rcv' ? addRcv(raw) : kind === 'act' ? actScan(raw) : addReturn(raw);

const retLoans = () => state.retPerson ? state.open.filter(l => l.person === state.retPerson) : [];
const retMissing = () => { const got = new Set(state.cart.return.map(x => x.imei)); return retLoans().filter(l => !got.has(l.imei)); };
function addReturn(raw) {
  const s = normImei(raw), c = state.cart.return;
  if (!validImei(s)) return `✗ ${s} ไม่ใช่ IMEI ที่ถูกต้อง (15 หลัก)`;
  const loan = state.openMap.get(s);
  if (!loan) return `✗ ${s} ไม่ได้อยู่ในสถานะถูกเบิก`;
  if (!state.retPerson) { state.retPerson = loan.person; const w = $('#retWho'); if (w) w.innerHTML = retWhoHtml(); }
  else if (loan.person !== state.retPerson) return `✗ ${s} เป็นเครื่องของ ${loan.person} (ไม่ใช่ ${state.retPerson})`;
  if (c.some(x => x.imei === s)) return `✗ ยิง ${s} ซ้ำ`;
  c.push({ imei: s, model: loan.model, person: loan.person });
  renderRet(); saveDraft();
  return `✓ ${s}${loan.model ? ' · ' + loan.model : ''} (${c.length}/${retLoans().length})`;
}

/* จ่ายตามคำขอ: ยิงได้เลย — ระบบหารุ่นจาก IMEI ในสต็อกเอง (กันยิงผิดรุ่น)
   เครื่องเดิมที่ยังไม่ลง IMEI: ใส่ในรุ่นที่แตะเลือกไว้ (หรือรุ่นเดียวที่ยังมีของไม่ลง IMEI) */
const curReq = () => state.ful && state.reqs.find(r => r.req_no === state.ful.no);
const fulCnt = id => isItemM(id) ? (state.ful.qty?.[id] || 0) : state.ful.items.filter(x => x.model_id === id).length;
const fulUnregUsed = id => state.ful.items.filter(x => x.model_id === id && x.unreg).length;
const mName = id => state.modelMap.get(id)?.name || '-';
function addFul(raw) {
  const r = curReq(); if (!r || r.status !== 'PENDING') return '✗ คำขอนี้ไม่ได้รอจ่ายแล้ว';
  const f = state.ful, s = normImei(raw), lines = r.request_items.filter(l => !isItemM(l.model_id));
  if (!lines.length) return '✗ คำขอนี้มีแต่ของใช้ — ใส่จำนวนแทนการยิง';
  if (!validImei(s)) return `✗ ${s} ไม่ใช่ IMEI ที่ถูกต้อง (15 หลัก)`;
  if (f.items.some(x => x.imei === s)) return `✗ ยิง ${s} ซ้ำ`;
  const loan = state.openMap.get(s);
  if (loan) return `✗ ${s} ถูกเบิกอยู่แล้ว (${loan.person})`;
  const nextCur = () => { f.cur = lines.find(l => fulCnt(l.model_id) < l.qty)?.model_id ?? f.cur; };
  const dev = state.devMap.get(s);
  if (dev != null) {
    const line = lines.find(l => l.model_id === dev);
    if (!line) return `✗ ${s} เป็นรุ่น ${mName(dev)} — ไม่อยู่ในคำขอนี้`;
    if (fulCnt(dev) >= line.qty) return `✗ ${s} รุ่น ${line.model} ครบ ${line.qty}/${line.qty} แล้ว`;
    f.items.push({ imei: s, model_id: dev });
    if (fulCnt(dev) >= line.qty) nextCur();
    renderFul(); saveDraft();
    return `✓ ${s} · ${line.model} (${fulCnt(dev)}/${line.qty})`;
  }
  // ไม่พบในสต็อก IMEI → ใช้ได้เฉพาะของเดิมที่ยังไม่ลง IMEI
  const cand = lines.filter(l => fulCnt(l.model_id) < l.qty && unregOf(l.model_id) - fulUnregUsed(l.model_id) > 0);
  if (!cand.length) return `✗ ${s} ไม่มีในสต็อก — รับเข้าสต็อกด้วย IMEI ก่อน (เมนูสต็อก)`;
  const line = cand.find(l => l.model_id === f.cur) || (cand.length === 1 ? cand[0] : null);
  if (!line) return `✗ ${s} ยังไม่ได้ลง IMEI — แตะเลือกรุ่นที่จะใส่ก่อน แล้วยิงใหม่`;
  f.items.push({ imei: s, model_id: line.model_id, unreg: true });
  if (fulCnt(line.model_id) >= line.qty) nextCur();
  renderFul(); saveDraft();
  return `✓ ${s} · ${line.model} (${fulCnt(line.model_id)}/${line.qty}) · เครื่องเดิมไม่ลง IMEI`;
}

const scanBox = (kind, bulk = true) => `
  <button class="primary big scanbtn" data-act="scan" data-k="${kind}"><i class="vfico"></i>สแกนด้วยกล้อง</button>
  <label style="margin-top:12px">เครื่องยิงบาร์โค้ด / พิมพ์ IMEI แล้วกด Enter
    <input class="wedge" data-k="${kind}" inputmode="numeric" placeholder="ยิง IMEI ที่นี่" autocomplete="off" enterkeyhint="done"></label>
  ${bulk ? `<details style="margin-bottom:10px"><summary class="muted" style="cursor:pointer">วางหลายเครื่องพร้อมกัน</summary>
    <textarea id="bulk-${kind}" rows="3" placeholder="คั่นด้วยบรรทัดหรือเว้นวรรค"></textarea>
    <button data-act="addBulk" data-k="${kind}" style="width:100%;margin-top:6px">เพิ่มรายการที่วาง</button></details>` : ''}
  <label class="chk"><input type="checkbox" data-bind="loose" ${state.loose ? 'checked' : ''}> ไม่ตรวจรูปแบบ IMEI (ใช้กับเลขซีเรียลอื่น)</label>`;

function retItemsHtml() {
  const il = retILoans(); if (!il.length) return '';
  return `<div class="ret-items"><div class="pk-h" style="margin-top:${retLoans().length ? 14 : 0}px">🪑 ของใช้ที่ยืม — ใส่จำนวนที่คืน</div>
    ${il.map(l => { const rem = ilRem(l), g = retIGot(l.id); return `<div class="ri-item ${g >= rem ? 'ok' : ''}">
      <div class="grow"><b>${esc(l.model)}</b>${l.serials?.length ? `<small class="code">${l.serials.map(esc).join(' · ')}</small>` : ''}<small>ค้าง ${num(rem)} ${esc(l.unit)}${l.returned ? ` (จาก ${num(l.qty)})` : ''} · <span class="code">${esc(l.issue_doc)}</span>${l.last_note ? ` · <span class="warn-t">${esc(l.last_note)}</span>` : ''}</small></div>
      <div class="step"><button data-act="retIQ" data-id="${l.id}" data-d="-1" aria-label="ลด">−</button><input type="number" inputmode="numeric" min="0" max="${rem}" data-reti="${l.id}" value="${g || ''}" placeholder="0" aria-label="คืน ${esc(l.model)}"><button data-act="retIQ" data-id="${l.id}" data-d="1" aria-label="เพิ่ม">+</button></div>
      <button class="sm ${g >= rem ? 'primary' : ''}" data-act="retIQ" data-id="${l.id}" data-d="all">ครบ</button></div>`; }).join('')}</div>`;
}
function retListHtml() {
  if (!state.retPerson) return '<p class="muted center" style="margin:6px 0">เลือกผู้เบิก หรือยิง IMEI ได้เลย — ระบบเลือกผู้เบิกให้เอง</p>';
  const list = retLoans(), got = new Set(state.cart.return.map(x => x.imei)), n = list.filter(l => got.has(l.imei)).length;
  if (!list.length) return retItemsHtml();
  const row = l => { const ok = got.has(l.imei); return `<div class="ri ${ok ? 'ok' : ''}"><span class="ck">${ok ? '✓' : ''}</span>
    <div class="grow"><b class="code">${esc(l.imei)}</b><small>${esc(l.model || '-')} · <span class="code">${esc(l.issue_doc)}</span>${l.last_note ? ` · <span class="warn-t">ค้างเพราะ: ${esc(l.last_note)}</span>` : ''}</small></div>
    ${ok ? `<button class="ghost" data-act="del" data-imei="${esc(l.imei)}" aria-label="ยกเลิกการยิง">✕</button>` : ''}</div>`; };
  return `<div class="retbar"><span>ยิงคืนแล้ว <b>${n}</b> / ${list.length} เครื่อง</span>${n === list.length && n ? '<span class="badge ok">ครบ</span>' : ''}</div>
    <div class="bar" style="margin:6px 0 10px"><i style="width:${list.length ? n / list.length * 100 : 0}%"></i></div>
    <div class="retlist">${[...list.filter(l => !got.has(l.imei)), ...list.filter(l => got.has(l.imei))].map(row).join('')}</div>` + retItemsHtml();
}
function retSumHtml() {
  const t = retLoans().length, n = state.cart.return.length, il = retILoans();
  if (!state.retPerson || (!t && !il.length)) return '<span>ยังไม่ได้เลือกผู้เบิก</span><b>0</b>';
  const ig = il.reduce((a, l) => a + Math.min(retIGot(l.id), ilRem(l)), 0), it = il.reduce((a, l) => a + ilRem(l), 0);
  return `<span>${esc(state.retPerson)}</span><b>${[t && `${n} / ${t} เครื่อง`, it && `ของใช้ ${ig} / ${it}`].filter(Boolean).join(' · ')}</b>`;
}
let retSig = '';
const retSignature = () => state.open.map(l => l.imei + '|' + l.person + '|' + (l.last_note || '')).sort().join(',') + '#' + state.iopen.map(l => [l.id, l.person, ilRem(l), l.last_note].join('|')).join(',');
function refreshReturnInPlace() {
  if (!$('#retWho')) return render();
  const sig = retSignature(); if (sig === retSig) return; // ข้อมูลไม่เปลี่ยน → ไม่แตะหน้าจอเลย
  retSig = sig;
  if (state.retPerson && !retPeople().has(state.retPerson)) { state.retPerson = ''; state.cart.return = []; }
  state.cart.return = state.cart.return.filter(x => state.openMap.has(x.imei));
  const ids = new Set(state.iopen.map(l => String(l.id))); Object.keys(state.retItems).forEach(k => { if (!ids.has(k)) delete state.retItems[k]; });
  renderRetAll();
}
function renderRet() {
  const a = $('#retList'); if (a) a.innerHTML = retListHtml();
  const b = $('#retSum'); if (b) b.innerHTML = retSumHtml();
}

/* ---------- views ---------- */
function viewLogin() {
  const canSignup = ALLOW_SIGNUP && state.signupOpen, su = canSignup && state.authTab === 'signup';
  return `<div class="login-brand"><img src="lemonit.png" alt="Lemon iT" width="141" height="120"><p>ระบบเบิก / คืนเครื่อง</p></div>
  <section class="card">
    ${canSignup ? `<div class="seg"><button data-act="authTab" data-t="login" class="${su ? '' : 'on'}">เข้าสู่ระบบ</button><button data-act="authTab" data-t="signup" class="${su ? 'on' : ''}">สมัครใช้งาน</button></div>` : '<h2>เข้าสู่ระบบ</h2>'}
    ${su ? `<form id="signupForm">
      <label>ID ผู้ใช้ * <small style="display:inline">(อังกฤษ/ตัวเลข 3–30 ตัว ใช้ตอนเข้าระบบ)</small><input name="uid" autocomplete="username" autocapitalize="none" spellcheck="false" required></label>
      <label>ชื่อ-นามสกุล * <small style="display:inline">(ใช้เป็นชื่อผู้เบิก)</small><input name="name" required></label>
      <label>แผนก / งาน<input name="dept"></label>
      <label>รหัสผ่าน * <small style="display:inline">(อย่างน้อย 6 ตัว)</small><input name="password" type="password" autocomplete="new-password" minlength="6" required></label>
      <label>ยืนยันรหัสผ่าน *<input name="password2" type="password" autocomplete="new-password" minlength="6" required></label>
      <button class="primary big" style="margin-top:4px">สมัครและเข้าใช้งาน</button>
    </form>
    <small style="margin-top:12px">สมัครแล้วเป็น “ผู้เบิก” · ผู้จ่ายเบิกเปลี่ยนสิทธิ์ให้ได้ในหน้าตั้งค่า</small>`
    : `<form id="loginForm">
      <label>ID ผู้ใช้ (หรืออีเมล)<input name="uid" autocomplete="username" autocapitalize="none" spellcheck="false" required></label>
      <label>รหัสผ่าน<input name="password" type="password" autocomplete="current-password" required></label>
      <button class="primary big" style="margin-top:4px">เข้าสู่ระบบ</button>
    </form>
    ${canSignup ? '<small style="margin-top:12px">ยังไม่มีบัญชี? กด “สมัครใช้งาน” ด้านบน</small>' : '<small style="margin-top:12px">ขอบัญชีได้จากผู้จ่ายเบิก</small>'}`}</section>
    <p class="muted center" style="font-size:12px;margin:6px 0 0">เวอร์ชัน ${APP_VER}</p>`;
}
const authErr = e => {
  const m = e?.message || String(e);
  if (/invalid login/i.test(m)) return 'ID หรือรหัสผ่านไม่ถูกต้อง';
  if (/already registered|already exists|duplicate/i.test(m)) return 'ID นี้มีคนใช้แล้ว — ลองชื่ออื่น';
  if (/signups? not allowed|signup is disabled/i.test(m)) return 'ระบบปิดการสมัครอยู่ — ผู้ดูแลต้องเปิด “Allow new users to sign up” ใน Supabase';
  if (/email not confirmed/i.test(m)) return 'บัญชียังไม่ยืนยัน — ผู้ดูแลต้องปิด “Confirm email” ใน Supabase';
  if (/password should be|weak password/i.test(m)) return 'รหัสผ่านสั้นหรือง่ายเกินไป (อย่างน้อย 6 ตัว)';
  if (/email address .* is invalid|invalid email/i.test(m)) return 'Supabase ไม่รับบัญชีนี้ (' + m + ')';
  if (/database error saving new user/i.test(m)) return 'บันทึกผู้ใช้ไม่สำเร็จ (ID อาจซ้ำ) — ลองชื่ออื่น';
  return errMsg(e);
};
const viewSetup = () => `<section class="card" style="margin-top:20px"><h2>ยังไม่ได้ตั้งค่า Supabase</h2>
  <p class="muted">ไม่พบ <code>SUPABASE_URL</code> / <code>SUPABASE_ANON_KEY</code> (หรือโหลดไลบรารีไม่สำเร็จ)<br>
  บน Vercel: Settings → Environment Variables แล้ว Redeploy<br>ในเครื่อง: แก้ไฟล์ <code>public/config.js</code></p></section>`;
const errBanner = () => state.loadErr ? `<p class="badge err" style="display:block;white-space:normal;margin-bottom:12px">โหลดข้อมูลไม่สำเร็จ: ${esc(state.loadErr)}</p>` : '';
const peopleList = () => [...new Set([...state.reqs.map(r => r.person), ...state.open.map(l => l.person)].filter(Boolean))].sort((a, b) => a.localeCompare(b, 'th'));
const peopleOpts = () => peopleList().map(x => `<option value="${esc(x)}">`).join('');

/* ขอเบิก: เลือกรุ่น + จำนวน */
// ป้ายจำนวนพร้อมเบิก = คงเหลือ − ที่คำขออื่นจองไว้ · ขอได้ไม่เกินจำนวนนี้
const stockTag = id => { const n = availOf(id), a = state.avail.get(id);
  return `<span class="stk-tag ${n <= 0 ? 'out' : n <= 3 ? 'low' : 'ok'}">${n <= 0 ? 'หมด' : 'พร้อมเบิก ' + num(n) + (isItemM(id) ? ' ' + esc(unitOf(id)) : '')}${n > 0 && n <= 3 ? ' · ใกล้หมด' : ''}</span>`
    + (isIssuer() && a ? `<small class="stk-sub">คงเหลือ ${num(a.stock)}${a.reserved ? ` · จองแล้ว ${num(a.reserved)}` : ''}</small>` : ''); };
function modelPickHtml() {
  const q = state.mq.trim().toLowerCase();
  const ms = state.models.filter(m => m.active);
  if (!ms.length) return `<div class="empty"><i>📦</i><b>ยังไม่มีรุ่นเครื่องให้เลือก</b><span>${isIssuer() ? 'เพิ่มรุ่นได้ที่เมนู “สต็อก”' : 'ติดต่อผู้จ่ายเบิกให้เพิ่มรุ่น'}</span></div>`;
  const list = ms.filter(m => !q || m.name.toLowerCase().includes(q) || state.req.qty[m.id]);
  const row = m => { const n = state.req.qty[m.id] || 0, av = availOf(m.id); return `<div class="pick ${n ? 'on' : ''} ${av <= 0 && !n ? 'dis' : ''}" id="pk-${m.id}">
    <div class="nm">${esc(m.name)}${m.kind === 'item' ? ` <small class="unit-t">(${esc(m.unit)})</small>` : ''}${stockTag(m.id)}</div>
    <div class="step"><button data-act="qty" data-id="${m.id}" data-d="-1" aria-label="ลด">−</button><input type="number" inputmode="numeric" min="0" max="${av}" data-qty="${m.id}" value="${n || ''}" placeholder="0" ${av <= 0 && !n ? 'disabled' : ''} aria-label="จำนวน ${esc(m.name)}"><button data-act="qty" data-id="${m.id}" data-d="1" ${n >= av ? 'disabled' : ''} aria-label="เพิ่ม">+</button></div></div>`; };
  const srt = a => a.sort((a, b) => (availOf(b.id) > 0) - (availOf(a.id) > 0) || a.name.localeCompare(b.name, 'th'));
  const dv = srt(list.filter(m => m.kind !== 'item')), it = srt(list.filter(m => m.kind === 'item'));
  if (!dv.length && !it.length) return '<p class="muted center">ไม่พบรายการที่ค้นหา</p>';
  const both = dv.length && it.length;
  return (both ? '<div class="pk-h">📱 เครื่อง</div>' : '') + dv.map(row).join('') + (it.length ? '<div class="pk-h">🪑 ของใช้ / อุปกรณ์</div>' + it.map(row).join('') : '');
}
const reqLines = () => Object.entries(state.req.qty).filter(([id, n]) => n > 0 && state.modelMap.get(+id)?.active).map(([id, n]) => ({ model_id: +id, qty: n }));
function reqSumHtml() {
  const l = reqLines(), t = l.reduce((a, x) => a + x.qty, 0);
  const dv = l.filter(x => !isItemM(x.model_id)).reduce((a, x) => a + x.qty, 0), it = t - dv;
  return l.length ? `<span>${l.length} รายการ</span><b>${[dv && `${dv} เครื่อง`, it && `ของใช้ ${it}`].filter(Boolean).join(' · ')}</b>` : '<span>ยังไม่ได้เลือก</span><b>0</b>';
}
function setQty(id, n, syncInput = true) {
  n = Math.max(0, Math.min(9999, Math.floor(+n || 0)));
  const av = availOf(+id);
  if (id && n > av) { n = av; syncInput = true; toast(av > 0 ? `${mName(+id)} พร้อมเบิกได้สูงสุด ${av} ${unitOf(id)}` : `${mName(+id)} หมดแล้ว`, true); }
  if (n) state.req.qty[id] = n; else delete state.req.qty[id];
  const row = $('#pk-' + id);
  if (row) { row.classList.toggle('on', n > 0); if (syncInput) row.querySelector('input').value = n || ''; const plus = row.querySelector('[data-d="1"]'); if (plus) plus.disabled = n >= av; }
  const s = $('#reqSum'); if (s) s.innerHTML = reqSumHtml();
  saveDraft();
}
function viewRequest() {
  const r = state.req;
  if (!isIssuer()) { if (!r.person) r.person = state.me.name || state.operator; if (!r.dept) r.dept = state.me.dept; }
  return errBanner() + (isIssuer() ? `<button class="ghost" data-view="requests" style="margin-bottom:8px">← กลับไปหน้าคำขอ</button>` : '')
  + `<section class="card"><h2>ข้อมูลผู้เบิก</h2>
    <label>ผู้เบิก *<input data-bind="req.person" value="${esc(r.person)}" list="people" autocomplete="off"></label>
    <datalist id="people">${peopleOpts()}</datalist>
    <label>แผนก / งาน<input data-bind="req.dept" value="${esc(r.dept)}"></label>
    <label>วัตถุประสงค์การใช้<input data-bind="req.purpose" value="${esc(r.purpose)}"></label>
    <label style="margin-bottom:0">หมายเหตุ<input data-bind="req.note" value="${esc(r.note)}"></label></section>
  <section class="card"><h2>เลือกรุ่น / ของใช้ และจำนวน</h2>
    <p class="hint">ขอได้ไม่เกินจำนวน “พร้อมเบิก” ของแต่ละรายการ</p>
    ${state.models.filter(m => m.active).length > 6 ? `<input data-bind="mq" placeholder="ค้นหารุ่น" value="${esc(state.mq)}" style="margin:0 0 6px">` : ''}
    <div id="modelPick">${modelPickHtml()}</div></section>
  <div class="cta"><div class="sum" id="reqSum">${reqSumHtml()}</div>
    <button class="primary big" data-act="submitReq">ส่งคำขอเบิก</button></div>`;
}

/* คำขอ */
const reqSummary = r => r.request_items.map(i => `${esc(i.model)} ×${i.qty}`).join(' · ');
function reqListHtml() {
  const q = state.pq.trim().toLowerCase(), s = state.rq;
  const list = state.reqs.filter(r => (!s || r.status === s) && (!q || [r.req_no, r.person, r.dept, r.purpose, r.note, r.issue_doc, ...r.request_items.map(i => i.model)].some(x => String(x || '').toLowerCase().includes(q))));
  const more = state.reqs.length >= state.reqLimit ? '<button data-act="moreReqs" style="width:100%">โหลดเพิ่ม</button>' : '';
  if (!list.length) return '<div class="empty"><i>🗂️</i><b>ไม่มีคำขอในหมวดนี้</b><span>ลองเปลี่ยนแท็บด้านบน หรือค้นหาด้วยคำอื่น</span></div>' + more;
  return list.map(r => `<div class="card item doc s-${r.status}" data-act="viewReq" data-no="${esc(r.req_no)}"><div class="line" style="border:0;padding:0"><div class="grow">
    <span class="badge ${REQ_CLS[r.status]}">${REQ_T[r.status]}</span> <b class="code">${esc(r.req_no)}</b>
    <small><b>${esc(r.person)}</b>${r.dept ? ' · ' + esc(r.dept) : ''} · ${fmt(r.created_at)}</small>
    <small>${reqSummary(r)}</small></div>
    <div class="side"><b class="bignum">${r.status === 'ISSUED' ? reqIssued(r) + '<i>/' + reqQty(r) + '</i>' : reqQty(r)}</b><small>จำนวน</small>
    ${isIssuer() && r.status === 'PENDING' ? `<button class="primary sm" data-act="startFul" data-no="${esc(r.req_no)}">จ่าย</button>` : ''}</div></div></div>`).join('') + more;
}
const renderReqList = () => { const e = $('#reqList'); if (e) e.innerHTML = reqListHtml(); };
function viewRequests() {
  const c = s => state.reqs.filter(r => r.status === s).length;
  const segs = [['PENDING', 'รอจ่าย', c('PENDING')], ['ISSUED', 'จ่ายแล้ว'], ['CANCELLED', 'ยกเลิก'], ['', 'ทั้งหมด']];
  return errBanner() + (isIssuer() ? `<button class="big" data-view="request" style="margin:0 0 12px">＋ สร้างคำขอแทนผู้เบิก</button>` : '')
    + `<div class="seg">${segs.map(([k, t, n]) => `<button data-act="setRq" data-s="${k}" class="${state.rq === k ? 'on' : ''}">${t}${n ? ` <i>${n}</i>` : ''}</button>`).join('')}</div>
    <input data-bind="pq" placeholder="ค้นหา เลขที่คำขอ / ผู้เบิก / รุ่น" value="${esc(state.pq)}" style="margin:0 0 12px">
    <div id="reqList">${reqListHtml()}</div>`;
}

/* จ่ายตามคำขอ */
function fulLinesHtml() {
  const r = curReq(), f = state.ful;
  return r.request_items.map(l => {
    const n = fulCnt(l.model_id), m = state.modelMap.get(l.model_id), its = f.items.filter(x => x.model_id === l.model_id);
    if (m?.kind === 'item') return `<div class="tile item-tile ${n >= l.qty ? 'done' : ''}">
      <div class="tl"><b>🪑 ${esc(l.model)}</b><span class="cnt">${n}<i>/${l.qty} ${esc(m.unit)}</i></span></div>
      <div class="bar"><i style="width:${Math.min(100, n / l.qty * 100)}%"></i></div>
      <div class="step ful-step"><button data-act="fulQ" data-id="${l.model_id}" data-d="-1" aria-label="ลด">−</button><input type="number" inputmode="numeric" min="0" max="${l.qty}" data-fulq="${l.model_id}" value="${n || ''}" placeholder="0" aria-label="จำนวนจ่าย ${esc(l.model)}"><button data-act="fulQ" data-id="${l.model_id}" data-d="1" aria-label="เพิ่ม">+</button><button data-act="fulQ" data-id="${l.model_id}" data-d="all">ครบ</button></div>
      <small class="${m.stock < l.qty ? 'warn-t' : 'muted'}">คงเหลือในคลัง ${num(m.stock)} ${esc(m.unit)} · ${m.returnable ? 'ต้องคืน' : 'ใช้แล้วหมด (ไม่ต้องคืน)'}</small>
      <div class="fser"><input data-fser="${l.model_id}" placeholder="ยิง / พิมพ์ IMEI ซีเรียล (ถ้ามี) แล้วกด Enter" autocomplete="off" autocapitalize="characters" class="code">
        ${(state.ful.ser?.[l.model_id] || []).length ? `<div class="chips">${state.ful.ser[l.model_id].map(x => `<span class="chip">${esc(x)}<button data-act="fserRm" data-id="${l.model_id}" data-v="${esc(x)}" aria-label="เอาออก">✕</button></span>`).join('')}</div>` : ''}
        ${serOf(l.model_id, 'IN_STOCK').length ? `<small>ในคลังมีเลข ${num(serOf(l.model_id, 'IN_STOCK').length)} ชิ้น</small>` : ''}</div></div>`;
    return `<div class="tile ${f.cur === l.model_id ? 'cur' : ''} ${n >= l.qty ? 'done' : ''}" data-act="setCur" data-id="${l.model_id}">
      <div class="tl"><b>${esc(l.model)}</b><span class="cnt">${n}<i>/${l.qty}</i></span></div>
      <div class="bar"><i style="width:${Math.min(100, n / l.qty * 100)}%"></i></div>
      ${unregOf(l.model_id) ? `<small class="muted">ของเดิมไม่ลง IMEI ${unregOf(l.model_id) - fulUnregUsed(l.model_id)} เครื่อง — แตะการ์ดนี้ก่อนยิงเครื่องเหล่านั้น</small>` : ''}
      ${m && m.stock < l.qty ? `<small class="warn-t">⚠ คงเหลือในคลัง ${num(m.stock)}</small>` : ''}
      ${its.length ? `<div class="chips">${its.map(x => `<span class="chip ${x.unreg ? 'unreg' : ''}">${esc(x.imei)}<button data-act="fulDel" data-imei="${esc(x.imei)}" aria-label="ลบ">✕</button></span>`).join('')}</div>` : ''}
    </div>`;
  }).join('');
}
function fulSumHtml() {
  const r = curReq(), dl = r.request_items.filter(l => !isItemM(l.model_id)), il = r.request_items.filter(l => isItemM(l.model_id));
  const dt = dl.reduce((a, l) => a + l.qty, 0), it = il.reduce((a, l) => a + l.qty, 0), ni = il.reduce((a, l) => a + fulCnt(l.model_id), 0);
  return `<span>จ่ายแล้ว</span><b>${[dt && `${state.ful.items.length} / ${dt} เครื่อง`, it && `ของใช้ ${ni} / ${it}`].filter(Boolean).join(' · ')}</b>`;
}
function renderFul() {
  const a = $('#fulLines'); if (a) a.innerHTML = fulLinesHtml();
  const b = $('#fulSum'); if (b) b.innerHTML = fulSumHtml();
}
function viewFulfill() {
  const r = curReq();
  const back = `<button class="ghost" data-view="requests" style="margin-bottom:8px">← กลับไปหน้าคำขอ</button>`;
  if (!r || r.status !== 'PENDING') return back + `<section class="card"><p class="muted center" style="margin:0">คำขอนี้ไม่ได้อยู่ในสถานะรอจ่ายแล้ว</p></section>`;
  return errBanner() + back + `<section class="card"><h2>จ่ายตามคำขอ <span class="code">${esc(r.req_no)}</span></h2>
    <p style="margin:0"><b>${esc(r.person)}</b>${r.dept ? ' · ' + esc(r.dept) : ''}</p>
    <small>${fmt(r.created_at)}${r.purpose ? ' · ' + esc(r.purpose) : ''}${r.note ? ' · ' + esc(r.note) : ''}</small></section>
  ${(() => { const hasDev = r.request_items.some(l => !isItemM(l.model_id)); return `<section class="card"><h2>${hasDev ? 'ยิง IMEI ได้เลย' : 'ใส่จำนวนที่จ่าย'}</h2>
    <p class="hint">${hasDev ? 'ยิงเครื่องไหนก็ได้ ไม่ต้องเรียงรุ่น — ระบบดูจาก IMEI ว่าเป็นรุ่นอะไร แล้วใส่ให้เอง · ยิงผิดรุ่นหรือเกินจำนวนระบบจะไม่รับ' : ''}${r.request_items.some(l => isItemM(l.model_id)) ? `${hasDev ? '<br>' : ''}ของใช้ 🪑 ไม่ต้องยิง — ใส่จำนวนที่จ่ายจริง (ตั้งไว้ให้ตามคำขอแล้ว)` : ''}</p>
    <div id="fulLines">${fulLinesHtml()}</div>
    ${hasDev ? `<div style="margin-top:14px">${scanBox('ful')}</div>` : ''}</section>`; })()}
  <div class="cta"><div class="sum" id="fulSum">${fulSumHtml()}</div>
    <button class="primary big" data-act="commitFul">✅ ยืนยันการจ่าย</button></div>`;
}

/* รับคืน: เลือกผู้เบิก → เห็น IMEI ทั้งหมด → ยิงอย่างเดียว */
function retPeople() {
  const by = new Map(), get = l => { const g = by.get(l.person) || { n: 0, it: 0, oldest: l.issued_at }; if (new Date(l.issued_at) < new Date(g.oldest)) g.oldest = l.issued_at; by.set(l.person, g); return g; };
  state.open.forEach(l => { get(l).n++; });
  state.iopen.forEach(l => { get(l).it += ilRem(l); });
  return by;
}
const retILoans = () => state.retPerson ? state.iopen.filter(l => l.person === state.retPerson) : [];
const retIGot = id => Math.max(0, Math.floor(+state.retItems[id] || 0));
const retIMissing = () => retILoans().filter(l => retIGot(l.id) < ilRem(l));
// ผู้เบิก: เลือกแล้วโชว์ชื่อ + ปุ่มเปลี่ยน · ยังไม่เลือก โชว์การ์ดรายชื่อ (ปุ่มใหญ่ แตะง่าย ไม่ใช้ dropdown)
function retWhoHtml() {
  const by = retPeople();
  if (state.retPerson && by.has(state.retPerson)) return `<div class="who"><div class="grow"><small>ผู้เบิก</small><b>${esc(state.retPerson)}</b></div>
    <button data-act="retClear">เปลี่ยนผู้เบิก</button></div>`;
  if (!by.size) return '<p class="muted center" style="margin:0">ไม่มีเครื่องค้างอยู่</p>';
  return `<small style="margin-bottom:8px">แตะชื่อผู้เบิก หรือยิง IMEI ได้เลย — ระบบเลือกผู้เบิกให้เอง</small>
    ${by.size > 8 ? `<input data-bind="retQ" placeholder="ค้นหาชื่อผู้เบิก" value="${esc(state.retQ)}" autocomplete="off" style="margin:0 0 8px">` : ''}
    <div class="plist" id="plist">${plistHtml(by)}</div>`;
}
function plistHtml(by = retPeople()) {
  const q = state.retQ.trim().toLowerCase();
  const list = [...by].filter(([p]) => !q || p.toLowerCase().includes(q)).sort((a, b) => a[0].localeCompare(b[0], 'th'));
  return list.length ? list.map(([p, g]) => { const d = daysSince(g.oldest); return `<button class="pbtn" data-act="pickPerson" data-p="${esc(p)}">
    <b>${esc(p)}</b><span>${[g.n && `<i>${g.n}</i> เครื่อง`, g.it && `ของใช้ <i>${num(g.it)}</i>`].filter(Boolean).join(' · ')}${d >= 7 ? ` · <em>${d} วัน</em>` : ''}</span></button>`; }).join('') : '<p class="muted center" style="margin:4px 0">ไม่พบชื่อ</p>';
}
function renderRetAll() {
  const w = $('#retWho'); if (w) w.innerHTML = retWhoHtml();
  renderRet();
}
function viewReturn() {
  const by = retPeople();
  if (state.retPerson && !by.has(state.retPerson)) { state.retPerson = ''; state.cart.return = []; state.retItems = {}; }
  retSig = retSignature();
  return errBanner() + `<section class="card"><h2>รับคืนเครื่อง</h2>
    <div id="retWho">${retWhoHtml()}</div>
    <label style="margin:12px 0 0">หมายเหตุ (เช่น สภาพเครื่อง)<input data-bind="rnote" value="${esc(state.rnote)}"></label></section>
  <section class="card"><h2>ยิง IMEI ที่คืน${state.iopen.length ? ' / ใส่จำนวนของใช้' : ''}</h2>${scanBox('return', false)}
    <div id="retList" style="margin-top:12px">${retListHtml()}</div></section>
  <div class="cta"><div class="sum" id="retSum">${retSumHtml()}</div>
    <button class="primary big" data-act="commitReturn">✅ ยืนยันการรับคืน</button></div>`;
}

/* ค้างอยู่: รวมเป็นรายชื่อผู้เบิก */
function outGroups() {
  const q = state.outQ.trim().toLowerCase(), map = new Map();
  state.open.forEach(l => {
    let g = map.get(l.person);
    if (!g) map.set(l.person, g = { person: l.person, dept: l.dept, items: [], oldest: l.issued_at, docs: new Set(), models: new Map(), hit: !q, notes: 0 });
    g.items.push(l); g.docs.add(l.issue_doc); g.models.set(l.model || '-', (g.models.get(l.model || '-') || 0) + 1);
    if (new Date(l.issued_at) < new Date(g.oldest)) g.oldest = l.issued_at;
    if (l.last_note) g.notes++;
    if (q && [l.imei, l.model, l.person, l.dept, l.purpose, l.issue_doc, l.req_no].some(x => String(x || '').toLowerCase().includes(q))) g.hit = true;
  });
  state.iopen.forEach(l => {
    let g = map.get(l.person);
    if (!g) map.set(l.person, g = { person: l.person, dept: l.dept, items: [], oldest: l.issued_at, docs: new Set(), models: new Map(), hit: !q, notes: 0 });
    (g.its = g.its || []).push(l); g.docs.add(l.issue_doc);
    if (new Date(l.issued_at) < new Date(g.oldest)) g.oldest = l.issued_at;
    if (l.last_note) g.notes++;
    if (q && [l.model, l.person, l.dept, l.purpose, l.issue_doc, l.req_no].some(x => String(x || '').toLowerCase().includes(q))) g.hit = true;
  });
  return [...map.values()].filter(g => g.hit).sort((a, b) => new Date(a.oldest) - new Date(b.oldest));
}
// รวมตาม รุ่น + วันที่เบิก (วันเดียวกันรวมบรรทัดเดียว)
function outRowsHtml(g) {
  const rows = new Map(), day = d => new Date(d).toDateString();
  g.items.forEach(l => { const k = (l.model || '-') + '|' + day(l.issued_at); const r = rows.get(k) || { m: l.model || '-', at: l.issued_at, c: 0, u: 'เครื่อง' }; r.c++; rows.set(k, r); });
  (g.its || []).forEach(l => { const k = '🪑' + l.model + '|' + day(l.issued_at); const r = rows.get(k) || { m: '🪑 ' + l.model, at: l.issued_at, c: 0, u: l.unit }; r.c += ilRem(l); rows.set(k, r); });
  return [...rows.values()].sort((a, b) => new Date(a.at) - new Date(b.at)).map(r => { const n = daysSince(r.at);
    return `<div class="out-r"><span class="m">${esc(r.m)} <b>×${num(r.c)}</b></span><span class="d ${n >= 7 ? 'old' : ''}">📅 ${dShort(r.at)} · ${dayTxt(n)}</span></div>`; }).join('');
}
function outListHtml() {
  const gs = outGroups();
  return gs.length ? gs.map(g => { const n = daysSince(g.oldest); return `<div class="card item doc t-ISSUE" data-act="personDlg" data-p="${esc(g.person)}"><div class="line" style="border:0;padding:0">
    <div class="grow"><b style="font-size:16.5px">${esc(g.person)}</b>${g.dept ? `<small>${esc(g.dept)}</small>` : ''}
      <div class="out-rows">${outRowsHtml(g)}</div>
      <small><span class="badge ${n >= 7 ? 'err' : 'warn'}">${n === 0 ? 'วันนี้' : 'นานสุด ' + n + ' วัน'}</span> · ${g.docs.size} ใบจ่าย${g.notes ? ` · <span class="warn-t">มีเหตุผลค้าง ${g.notes}</span>` : ''}</small></div>
    <div class="side"><b class="bignum">${g.items.length || (g.its || []).reduce((a, l) => a + ilRem(l), 0)}</b><small>${g.items.length ? 'เครื่อง' : 'ของใช้'}</small>
      <button class="primary sm" data-act="retPerson" data-p="${esc(g.person)}">รับคืน</button>
      <button class="sm" data-act="printOut" data-p="${esc(g.person)}" aria-label="พิมพ์รายการค้างของ ${esc(g.person)}">🖨️ พิมพ์</button></div></div></div>`; }).join('')
    : '<div class="empty"><i>✅</i><b>ไม่มีของค้าง</b><span>ทุกรายการคืนครบแล้ว</span></div>';
}
const renderOutList = () => { const e = $('#outList'); if (e) e.innerHTML = outListHtml(); };
function viewOut() {
  const people = new Set([...state.open, ...state.iopen].map(l => l.person)).size, iq = state.iopen.reduce((a, l) => a + ilRem(l), 0);
  return errBanner() + `<input data-bind="outQ" placeholder="ค้นหา ผู้เบิก / IMEI / รุ่น / เลขที่เอกสาร" value="${esc(state.outQ)}" style="margin-bottom:10px">
    <div class="stats"><div><b>${people}</b><small>ผู้เบิก</small></div><div><b>${num(state.open.length)}</b><small>เครื่องค้าง</small></div>${iq ? `<div><b>${num(iq)}</b><small>ของใช้ค้าง</small></div>` : `<div><b>${state.open.filter(l => daysSince(l.issued_at) >= 7).length}</b><small>เกิน 7 วัน</small></div>`}</div>
    <div class="row"><button data-act="reload">🔄 รีเฟรช</button><button data-act="printOut">🖨️ พิมพ์${state.outQ.trim() ? 'ที่ค้นหา' : 'ทั้งหมด'}</button><button data-act="exportCsv">⬇️ CSV</button></div>
    <div id="outList">${outListHtml()}</div>`;
}
function personDlg(p) {
  const list = state.open.filter(l => l.person === p), il = state.iopen.filter(l => l.person === p); if (!list.length && !il.length) return;
  showDialog(`<h2>${esc(p)} · ค้าง ${[list.length && list.length + ' เครื่อง', il.length && 'ของใช้ ' + il.length + ' รายการ'].filter(Boolean).join(' · ')}</h2>
    ${il.length ? `<table style="margin-bottom:10px"><tr><th>ของใช้</th><th class="r">ค้าง</th><th class="r">วันที่เบิก</th></tr>${il.map(l => `<tr><td class="txt">${esc(l.model)}${l.serials?.length ? `<small class="code">${l.serials.map(esc).join(' · ')}</small>` : ''}<small>${esc(l.issue_doc)}${l.last_note ? ` · <span class="warn-t">${esc(l.last_note)}</span>` : ''}</small></td><td class="r">${num(ilRem(l))} ${esc(l.unit)}</td><td class="r dcol">${dShort(l.issued_at)}<small>${dayTxt(daysSince(l.issued_at))}</small></td></tr>`).join('')}</table>` : ''}
    ${list.length ? `<table><tr><th>IMEI</th><th>รุ่น</th><th class="r">วันที่เบิก</th></tr>
    ${[...list].sort((a, b) => new Date(a.issued_at) - new Date(b.issued_at)).map(l => `<tr><td>${esc(l.imei)}<small style="font-family:var(--f)">${esc(l.issue_doc)}${l.last_note ? ` · <span class="warn-t">${esc(l.last_note)}</span>` : ''}</small></td><td class="txt">${esc(l.model || '-')}</td><td class="r dcol">${dShort(l.issued_at)}<small class="${daysSince(l.issued_at) >= 7 ? 'warn-t' : ''}">${dayTxt(daysSince(l.issued_at))}</small></td></tr>`).join('')}</table>` : ''}
    <button class="primary big" data-act="retPerson" data-p="${esc(p)}">รับคืนจากคนนี้</button>
    <button class="big" data-act="printOut" data-p="${esc(p)}">🖨️ พิมพ์รายการค้างของคนนี้</button>
    <button class="big" data-act="closeDlg">ปิด</button>`);
}

/* สต็อก: จำนวนรวม + แยกที่ลง IMEI แล้ว / ของเดิมที่ยังไม่ลง */
// ไฮไลต์ส่วนที่ตรงกับคำค้น
const hl = (t, q) => { t = String(t || ''); if (!q) return esc(t); const i = t.toLowerCase().indexOf(q.toLowerCase()); return i < 0 ? esc(t) : esc(t.slice(0, i)) + '<mark>' + esc(t.slice(i, i + q.length)) + '</mark>' + esc(t.slice(i + q.length)); };
// ค้นหา IMEI แบบพิมพ์บางส่วน: ในคลัง + ถูกเบิกอยู่
function imeiHits(q) {
  const k = q.replace(/\s+/g, '').toUpperCase(); if (k.length < 3) return [];
  const hits = [];
  for (const [imei, mid] of state.devMap) if (imei.includes(k)) hits.push({ imei, model: mName(mid), mid, st: 'in' });
  for (const [imei, l] of state.openMap) if (imei.includes(k)) hits.push({ imei, model: l.model || mName(l.model_id), mid: l.model_id, st: 'out', person: l.person, at: l.issued_at });
  return hits.sort((x, y) => x.imei.localeCompare(y.imei));
}
function serHits(q) {
  const k = q.replace(/\s+/g, '').toUpperCase(); if (k.length < 3) return [];
  return (state.iser || []).filter(x => x.serial.includes(k)).map(x => ({ imei: x.serial, model: mName(x.model_id), mid: x.model_id, st: x.status === 'IN_STOCK' ? 'in' : 'out', person: x.person, ser: true }));
}
function imeiHitsHtml(q, itm) {
  const h = itm ? serHits(q) : imeiHits(q); if (!h.length) return '';
  const k = q.replace(/\s+/g, '').toUpperCase();
  return `<div class="card hits"><div class="hits-h"><b>${itm ? 'IMEI / ซีเรียลของใช้ที่ตรง' : 'IMEI ที่ตรง'}</b><span>${num(h.length)} เครื่อง${h.length > 60 ? ' · แสดง 60 แรก' : ''}</span></div>
    ${h.slice(0, 60).map(x => `<button class="hit" data-act="${x.ser ? 'itemSer' : 'imeiHit'}" data-imei="${esc(x.imei)}" data-id="${x.mid || ''}" data-p="${esc(x.person || '')}">
      <span class="hit-l"><span class="code">${hl(x.imei, k)}</span><small>${esc(x.model || '-')}</small></span>
      ${x.st === 'in' ? '<span class="pill-st in">ในคลัง</span>' : `<span class="pill-st out">ถูกเบิก<small>${esc(x.person)}${x.at ? ' · ' + dShort(x.at) : ''}</small></span>`}</button>`).join('')}</div>`;
}
const stockLvl = (n, low = 3) => n <= 0 ? 'zero' : n <= low ? 'low' : 'ok';
function stockListHtml() {
  const q = state.sq.trim(), ql = q.toLowerCase();
  const out = new Map(); state.open.forEach(l => l.model_id && out.set(l.model_id, (out.get(l.model_id) || 0) + 1));
  const itm = state.stockTab === 'item', all = state.models.filter(m => (m.kind === 'item') === itm);
  const hitIds = new Set((itm ? serHits(q) : imeiHits(q)).map(x => x.mid));
  const list = all.filter(m => !ql || m.name.toLowerCase().includes(ql) || hitIds.has(m.id)).sort((a, b) => b.active - a.active || a.name.localeCompare(b.name, 'th'));
  const imeiBox = imeiHitsHtml(q, itm);
  if (!list.length && !imeiBox) return `<div class="empty"><b>${all.length ? `ไม่พบ “${esc(q)}”` : itm ? 'ยังไม่มีของใช้' : 'ยังไม่มีรุ่นเครื่อง'}</b><span>${all.length ? 'ลองพิมพ์ชื่อรุ่นบางส่วน หรือเลข IMEI อย่างน้อย 3 ตัว' : 'เพิ่มได้จากปุ่ม “＋ เพิ่ม” ด้านล่าง'}</span></div>`;
  const iout = new Map(); state.iopen.forEach(l => iout.set(l.model_id, (iout.get(l.model_id) || 0) + ilRem(l)));
  const rows = list.map(m => {
    const a = state.avail.get(m.id) || {}, res = a.reserved || 0, lv = stockLvl(m.stock);
    const sub = itm
      ? [m.returnable ? (iout.get(m.id) ? `ยืมอยู่ ${num(iout.get(m.id))}` : 'ต้องคืน') : 'ใช้แล้วหมด', serOf(m.id).length && `มีเลข ${num(serOf(m.id, 'IN_STOCK').length)}`, res && `จอง ${num(res)}`].filter(Boolean)
      : [`ลง IMEI ${num(regOf(m.id))}`, unregOf(m.id) && `<em>ยังไม่ลง ${num(unregOf(m.id))}</em>`, out.get(m.id) && `เบิกอยู่ ${num(out.get(m.id))}`, res && `จอง ${num(res)}`].filter(Boolean);
    return `<button class="srow ${m.active ? '' : 'off'}" data-act="stkSheet" data-id="${m.id}">
      <span class="srow-l"><b>${itm ? '🪑 ' : ''}${hl(m.name, q)}${m.active ? '' : ' <span class="badge">ปิด</span>'}</b><small>${sub.join(' · ')}${res > m.stock ? ' · <i class="bad">ไม่พอจ่าย</i>' : ''}</small></span>
      <span class="srow-n ${lv}"><b>${num(m.stock)}</b><small>${itm ? esc(m.unit) : 'เหลือ'}</small></span><span class="srow-go" aria-hidden="true">›</span></button>`;
  }).join('');
  return imeiBox + (list.length ? `<div class="card slist">${q && !itm ? '<div class="hits-h"><b>รุ่น</b><span>' + list.length + ' รุ่น</span></div>' : ''}${rows}</div>` : '');
}
// IMEI / ซีเรียลของของใช้
function itemSerDlg(id) {
  const m = state.modelMap.get(+id); if (!m) return;
  const all = serOf(m.id), inS = all.filter(x => x.status === 'IN_STOCK'), outS = all.filter(x => x.status === 'OUT');
  showDialog(`<h2>IMEI / ซีเรียล · ${esc(m.name)}</h2>
    <p class="muted" style="margin-bottom:8px">ในคลัง ${num(inS.length)} · ถูกเบิก ${num(outS.length)} · คงเหลือตามจำนวน ${num(m.stock)} ${esc(m.unit)}</p>
    ${all.length ? `<div class="misslist ser-list">${[...inS, ...outS].map(x => `<label class="mrow"><input type="checkbox" class="serck" data-id="${x.id}"><b class="code grow">${esc(x.serial)}</b>${x.status === 'IN_STOCK' ? '<span class="pill-st in">ในคลัง</span>' : `<span class="pill-st out">ถูกเบิก<small>${esc(x.person || x.issue_doc || '')}</small></span>`}</label>`).join('')}</div>
      <button class="danger" data-act="serDel" data-id="${m.id}" style="width:100%;margin-top:8px">🗑 ลบเลขที่ติ๊ก</button>` : '<p class="muted center">ยังไม่มีเลข</p>'}
    <label style="margin-top:14px">เพิ่มเลขให้ของที่มีอยู่แล้ว <small style="display:inline">(1 บรรทัดต่อ 1 ชิ้น · ไม่เปลี่ยนจำนวน)</small><textarea id="serNew" rows="3" style="font-size:14px"></textarea></label>
    <button class="primary big" data-act="serAdd" data-id="${m.id}" style="margin-top:0">＋ ลงเลข</button>
    <button class="big ghost" data-act="closeDlg">ปิด</button>`);
}
// เมนูของรุ่น (แตะแถว)
function stkSheet(id) {
  const m = state.modelMap.get(+id); if (!m) return;
  const itm = m.kind === 'item', a = state.avail.get(m.id) || {};
  showDialog(`<h2>${itm ? '🪑 ' : ''}${esc(m.name)}</h2>
    <div class="sheet-n"><div><b>${num(m.stock)}</b><small>คงเหลือ${itm ? ' (' + esc(m.unit) + ')' : ''}</small></div>
      ${itm ? `<div><b>${num(state.iopen.filter(l => l.model_id === m.id).reduce((x, l) => x + ilRem(l), 0))}</b><small>ยืมอยู่</small></div>` : `<div><b>${num(regOf(m.id))}</b><small>ลง IMEI</small></div><div><b>${num(state.open.filter(l => l.model_id === m.id).length)}</b><small>ถูกเบิก</small></div>`}
      <div><b>${num(a.reserved || 0)}</b><small>จองแล้ว</small></div></div>
    <div class="sheet-b">
    ${itm ? `<button class="primary big" data-act="stockDlg" data-id="${m.id}">± รับเข้า / ตัดออก</button><button class="big" data-act="itemSer" data-id="${m.id}">📋 IMEI / ซีเรียล (${num(serOf(m.id, 'IN_STOCK').length)} ในคลัง)</button><button class="big" data-act="itemDlg" data-id="${m.id}">✎ แก้ไขของใช้</button>`
      : `<button class="primary big" data-act="rcvGo" data-id="${m.id}">📥 รับเข้า IMEI</button><button class="big" data-act="imeiDlg" data-id="${m.id}">📋 ดู / แก้ IMEI (${num(regOf(m.id))})</button>
         <button class="big" data-act="stockDlg" data-id="${m.id}">± ปรับจำนวน (ไม่มี IMEI)</button><button class="big" data-act="modelDlg" data-id="${m.id}">✎ แก้ไขรุ่น</button>`}
    <button class="big ghost" data-act="closeDlg">ปิด</button></div>`);
}
const renderStockList = () => { const e = $('#stockList'); if (e) e.innerHTML = stockListHtml(); };
function viewStock() {
  const itm = state.stockTab === 'item', tabs = `<div class="seg stk-tabs"><button data-act="stockTab" data-t="device" class="${itm ? '' : 'on'}">📱 เครื่อง (IMEI)</button><button data-act="stockTab" data-t="item" class="${itm ? 'on' : ''}">🪑 ของใช้ / อุปกรณ์</button></div>`;
  if (itm) { const its = state.models.filter(m => m.kind === 'item'), ni = state.newItem, out = state.iopen.reduce((a, l) => a + ilRem(l), 0);
    return errBanner() + tabs + `<div class="sbox"><input data-bind="sq" type="search" placeholder="🔍 ค้นหาของใช้ หรือ IMEI / ซีเรียล" value="${esc(state.sq)}" autocomplete="off" enterkeyhint="search">${state.sq ? '<button class="ghost" data-act="sqClear" aria-label="ล้างคำค้น">✕</button>' : ''}</div><div class="stats"><div><b>${its.filter(m => m.active).length}</b><small>รายการ</small></div><div><b>${num(its.filter(m => m.active).reduce((a, m) => a + m.stock, 0))}</b><small>คงเหลือรวม</small></div><div><b>${num(out)}</b><small>ถูกยืมอยู่</small></div></div>

    <div id="stockList">${stockListHtml()}</div>
    <details class="card" style="padding:12px 14px" ${its.length ? '' : 'open'}><summary style="cursor:pointer;font-weight:700">＋ เพิ่มของใช้ใหม่</summary>
      <label style="margin:10px 0 8px">ชื่อ<input data-bind="newItem.name" value="${esc(ni.name)}" placeholder="เช่น เก้าอี้พับ, บูธ 3x3, โต๊ะ, ป้ายตั้ง"></label>
      <div class="row" style="margin:0"><label style="margin:0">หน่วย<input data-bind="newItem.unit" value="${esc(ni.unit)}" placeholder="ตัว / ชุด / ใบ" list="units"></label>
      <label style="margin:0">จำนวนตั้งต้น<input data-bind="newItem.qty" type="number" inputmode="numeric" min="0" value="${esc(ni.qty)}" placeholder="0"></label></div>
      <datalist id="units">${['ตัว', 'ชุด', 'ชิ้น', 'ใบ', 'อัน', 'ม้วน', 'กล่อง', 'แผ่น'].map(u => `<option value="${u}">`).join('')}</datalist>
      <div class="seg" style="margin:12px 0 0"><button data-act="niRet" data-v="1" class="${ni.ret ? 'on' : ''}">↩ ต้องคืน<br><small>เก้าอี้ บูธ โต๊ะ</small></button><button data-act="niRet" data-v="0" class="${ni.ret ? '' : 'on'}">✓ ใช้แล้วหมด<br><small>ถุง สติกเกอร์ ของแจก</small></button></div>
      <button class="primary big" data-act="addItem">＋ เพิ่มของใช้</button></details>`; }
  const act = devModels().filter(m => m.active), tot = act.reduce((a, m) => a + m.stock, 0), reg = act.reduce((a, m) => a + regOf(m.id), 0);
  return errBanner() + tabs + `<div class="sbox"><input data-bind="sq" type="search" placeholder="🔍 ค้นหารุ่น หรือ IMEI (พิมพ์บางส่วนได้)" value="${esc(state.sq)}" autocomplete="off" enterkeyhint="search">${state.sq ? '<button class="ghost" data-act="sqClear" aria-label="ล้างคำค้น">✕</button>' : ''}</div><div class="row" style="margin:0 0 14px"><button class="primary big" data-act="rcvGo" style="margin:0;flex:3">📥 รับเข้าสต็อก (ยิง IMEI)</button><button class="big" data-view="import" style="margin:0;flex:2">📄 Excel</button></div>
  <div class="stats"><div><b>${num(tot)}</b><small>คงเหลือทั้งหมด</small></div><div><b>${num(reg)}</b><small>ลง IMEI แล้ว</small></div><div><b>${num(state.open.length)}</b><small>ถูกเบิกอยู่</small></div></div>

  <div id="stockList">${stockListHtml()}</div>
  <details class="card" style="padding:12px 14px" ${devModels().length ? '' : 'open'}><summary style="cursor:pointer;font-weight:700">＋ เพิ่มรุ่นใหม่</summary>
    <div class="row" style="margin:10px 0 0"><label style="flex:2;margin:0">ชื่อรุ่น<input data-bind="newModel" value="${esc(state.newModel)}" placeholder="เช่น iPhone 15 128GB"></label>
    <label style="margin:0">จำนวนตั้งต้น<input data-bind="newQty" type="number" inputmode="numeric" min="0" value="${esc(state.newQty)}" placeholder="0"></label></div>
    <small style="margin-top:6px">ใส่ 0 แล้วค่อยกด “รับเข้า IMEI” ได้ · จำนวนตั้งต้นนับเป็นของเดิมที่ยังไม่ลง IMEI</small>
    <button class="primary big" data-act="addModel">＋ เพิ่มรุ่น</button></details>`;
}

/* รับเข้าสต็อกด้วยการยิง IMEI */
function addRcv(raw) {
  const r = state.rcv, s = normImei(raw);
  if (!r.model_id || !state.modelMap.get(r.model_id)) return '✗ เลือกรุ่นก่อนยิง';
  if (!validImei(s)) return `✗ ${s} ไม่ใช่ IMEI ที่ถูกต้อง (15 หลัก)`;
  if (r.items.includes(s)) return `✗ ยิง ${s} ซ้ำ`;
  if (state.devMap.has(s)) return `✗ ${s} มีในสต็อกแล้ว (${mName(state.devMap.get(s))})`;
  const loan = state.openMap.get(s); if (loan) return `✗ ${s} ถูกเบิกอยู่ (${loan.person}) — ต้องรับคืนก่อน`;
  if (r.mode === 'register' && r.items.length >= unregOf(r.model_id)) return `✗ ของเดิมที่ยังไม่ลง IMEI ลงครบแล้ว (${unregOf(r.model_id)} เครื่อง)`;
  r.items.push(s); renderRcv(); saveDraft();
  return `✓ ${s} · ${mName(r.model_id)} (${r.items.length})`;
}
function rcvModelsHtml() {
  const q = state.rcvQ.trim().toLowerCase(), ms = devModels().filter(m => m.active && (!q || m.name.toLowerCase().includes(q)));
  return ms.length ? ms.map(m => `<button class="pbtn" data-act="rcvModel" data-id="${m.id}"><b>${esc(m.name)}</b><span>คงเหลือ <i>${num(m.stock)}</i>${unregOf(m.id) ? ` · <em>ไม่ลง IMEI ${unregOf(m.id)}</em>` : ''}</span></button>`).join('')
    : '<p class="muted center" style="margin:4px 0">ไม่พบรุ่น — เพิ่มรุ่นที่หน้าสต็อก</p>';
}
function rcvTopHtml() {
  const r = state.rcv, m = state.modelMap.get(r.model_id);
  if (!m) return `${devModels().filter(x => x.active).length > 8 ? `<input data-bind="rcvQ" placeholder="🔍 ค้นหารุ่น" value="${esc(state.rcvQ)}" autocomplete="off" style="margin:0 0 8px">` : ''}<div class="plist" id="rcvModels">${rcvModelsHtml()}</div>`;
  const un = unregOf(m.id);
  if (r.mode === 'register' && !un) r.mode = 'new';
  return `<div class="who"><div class="grow"><small>รุ่นที่รับเข้า</small><b>${esc(m.name)}</b><small>คงเหลือ ${num(m.stock)} · ลง IMEI แล้ว ${num(regOf(m.id))}${un ? ` · ยังไม่ลง ${num(un)}` : ''}</small></div><button data-act="rcvModel" data-id="">เปลี่ยนรุ่น</button></div>
    <div class="seg" style="margin:12px 0 4px"><button data-act="rcvMode" data-m="new" class="${r.mode === 'new' ? 'on' : ''}">📦 รับเข้าใหม่</button><button data-act="rcvMode" data-m="register" class="${r.mode === 'register' ? 'on' : ''}" ${un ? '' : 'disabled'}>🏷️ ลง IMEI ของเดิม${un ? ` (${un})` : ''}</button></div>
    <small>${r.mode === 'new' ? 'เครื่องเข้ามาใหม่ — สต็อกเพิ่มตามจำนวนที่ยิง' : 'เครื่องที่มีอยู่แล้วในสต็อกแต่ยังไม่มี IMEI — สต็อกไม่เปลี่ยน'}</small>`;
}
function rcvListHtml() {
  const it = state.rcv.items;
  return it.length ? `<div class="chips">${it.slice().reverse().map(x => `<span class="chip">${esc(x)}<button data-act="rcvDel" data-imei="${esc(x)}" aria-label="ลบ">✕</button></span>`).join('')}</div>` : '<p class="muted center" style="margin:6px 0">ยังไม่ได้ยิง IMEI</p>';
}
const rcvSumHtml = () => `<span>${state.rcv.model_id ? esc(mName(state.rcv.model_id)) : 'ยังไม่ได้เลือกรุ่น'}</span><b>${state.rcv.items.length} เครื่อง</b>`;
function renderRcv(top) {
  if (top) { const t = $('#rcvTop'); if (t) t.innerHTML = rcvTopHtml(); }
  const l = $('#rcvList'); if (l) l.innerHTML = rcvListHtml();
  const s = $('#rcvSum'); if (s) s.innerHTML = rcvSumHtml();
}
function viewReceive() {
  return errBanner() + `<button class="ghost" data-view="stock" style="margin-bottom:8px">← กลับไปหน้าสต็อก</button>
  <section class="card"><h2>รับเข้าสต็อกด้วย IMEI</h2><div id="rcvTop">${rcvTopHtml()}</div>
    <label style="margin:12px 0 0">หมายเหตุ (เช่น เลขที่ใบส่งของ / ผู้ส่ง)<input data-bind="rcv.note" value="${esc(state.rcv.note)}"></label></section>
  <section class="card"><h2>ยิง IMEI</h2>${scanBox('rcv')}<div id="rcvList" style="margin-top:12px">${rcvListHtml()}</div></section>
  <div class="cta"><div class="sum" id="rcvSum">${rcvSumHtml()}</div><button class="primary big" data-act="rcvCommit">📥 บันทึกรับเข้า</button></div>`;
}
const imeiSelBarHtml = id => state.imeiSel.size ? `<div class="selbar" style="margin-top:8px"><b>เลือก ${state.imeiSel.size}</b><button class="danger" data-act="devDelSel" data-id="${id}">🗑 ลบที่เลือก</button><button data-act="imeiSelClear" data-id="${id}">ล้าง</button></div>` : '<p class="hint" style="margin:6px 0 0">ติ๊กเลือกเพื่อลบหลายเครื่อง · กด ✎ เพื่อแก้เลข IMEI / ย้ายรุ่น</p>';
function devEditDlg(imei, id) {
  const m = state.modelMap.get(+id);
  showDialog(`<h2>แก้ไข IMEI ในสต็อก</h2><p class="muted" style="margin-bottom:10px">เดิม: <b class="code">${esc(imei)}</b> · ${esc(m?.name || '')}</p>
    <label>เลข IMEI<input id="deImei" value="${esc(imei)}" inputmode="numeric" autocomplete="off" class="code"></label>
    <label>รุ่น<select id="deModel">${devModels().filter(x => x.active || x.id === +id).map(x => `<option value="${x.id}" ${x.id === +id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>
    <p class="hint" style="margin-top:-4px">ย้ายรุ่นแล้ว จำนวนสต็อกจะย้ายจากรุ่นเดิมไปรุ่นใหม่ 1 เครื่อง</p>
    <button class="primary big" data-act="devEditSave" data-imei="${esc(imei)}" data-id="${id}" style="margin-top:0">บันทึก</button>
    <div class="row" style="margin:10px 0 0"><button class="danger" data-act="devDelOne" data-imei="${esc(imei)}" data-id="${id}">🗑 ลบ (ลงผิด)</button><button data-act="imeiRemove" data-imei="${esc(imei)}" data-id="${id}">📤 ตัดออก (เสีย/หาย)</button></div>
    <button class="big ghost" data-act="imeiBack" data-id="${id}">← กลับ</button>`);
}
function devDelDlg(imeis, id) {
  if (!imeis.length) return;
  state.devDel = imeis;
  showDialog(`<h2>ลบ IMEI ที่ลงผิด ${imeis.length} เครื่อง</h2>
    <div class="misslist" style="max-height:24vh;background:#fff;border-color:var(--line);margin-bottom:10px">${imeis.map(i => `<div class="mrow"><b class="code">${esc(i)}</b></div>`).join('')}</div>
    <p class="hint">เลือกว่าจะทำอย่างไรกับ <b>จำนวนสต็อก</b>:</p>
    <button class="danger big" data-act="devDelGo" data-keep="0" data-id="${id}" style="margin-top:4px">ลบ + ลดจำนวนสต็อก<br><small style="font-weight:400">ไม่มีเครื่องนี้จริง (รับเข้าผิด / ยิงซ้ำ)</small></button>
    <button class="big" data-act="devDelGo" data-keep="1" data-id="${id}">ลบเฉพาะเลข · จำนวนคงเดิม<br><small style="font-weight:400">มีเครื่องจริงแต่ยิงเลขผิด — ลงเลขที่ถูกใหม่ทีหลัง</small></button>
    <button class="big ghost" data-act="imeiBack" data-id="${id}">ยกเลิก</button>`);
}
function imeiDlg(id) {
  const m = state.modelMap.get(+id); if (!m) return;
  const list = [...state.devMap].filter(([, mid]) => mid === m.id).map(([i]) => i).sort();
  const q = state.imeiQ.trim().toUpperCase(), shown = list.filter(i => !q || i.includes(q));
  showDialog(`<h2>IMEI ในสต็อก · ${esc(m.name)}</h2>
    <p class="muted" style="margin-bottom:8px">ลง IMEI แล้ว <b>${list.length}</b> เครื่อง${unregOf(m.id) ? ` · ของเดิมยังไม่ลง ${unregOf(m.id)} เครื่อง` : ''}</p>
    ${list.length > 10 ? `<input id="imeiFind" placeholder="🔍 ค้นหา IMEI" value="${esc(state.imeiQ)}" autocomplete="off" style="margin:0 0 8px">` : ''}
    <div class="misslist" style="max-height:44vh;background:#fff;border-color:var(--line)">${shown.length ? shown.map(i => `<div class="mrow imrow${state.imeiSel.has(i) ? ' picked' : ''}"><label class="grow imck"><input type="checkbox" class="imeick" data-imei="${esc(i)}" data-id="${m.id}" ${state.imeiSel.has(i) ? 'checked' : ''}><b class="code">${esc(i)}</b></label><button class="ghost" style="padding:4px 12px;font-size:15px" data-act="devEdit" data-imei="${esc(i)}" data-id="${m.id}" aria-label="แก้ไข">✎</button></div>`).join('') : '<p class="muted center" style="margin:6px 0">ยังไม่มี IMEI</p>'}</div>
    <div id="imeiSelBar">${imeiSelBarHtml(m.id)}</div>
    <button class="primary big" data-act="rcvGo" data-id="${m.id}">📥 รับเข้า IMEI รุ่นนี้</button>
    <button class="big" data-act="closeDlg">ปิด</button>`);
  const f = $('#imeiFind'); if (f) { f.oninput = () => { state.imeiQ = f.value; const pos = f.selectionStart; imeiDlg(id); const g = $('#imeiFind'); g?.focus(); g?.setSelectionRange(pos, pos); }; }
}

/* ---------- นำเข้า/ส่งออกตาราง IMEI (Excel) ---------- */
const tplTotal = () => Object.values(state.tpl).reduce((a, n) => a + n, 0) + state.tplNew.reduce((a, r) => a + r.qty, 0);
function tplListHtml() {
  const ms = devModels().filter(m => m.active);
  return (ms.length ? ms.map(m => { const n = state.tpl[m.id] || 0; return `<div class="pick ${n ? 'on' : ''}" id="tp-${m.id}"><div class="nm">${esc(m.name)}<small class="stk-sub">คงเหลือ ${num(m.stock)}${unregOf(m.id) ? ` · ยังไม่ลง IMEI ${unregOf(m.id)}` : ''}</small></div>
    <div class="step"><button data-act="tplQty" data-id="${m.id}" data-d="-1" aria-label="ลด">−</button><input type="number" inputmode="numeric" min="0" max="2000" data-tpl="${m.id}" value="${n || ''}" placeholder="0"><button data-act="tplQty" data-id="${m.id}" data-d="1" aria-label="เพิ่ม">+</button></div></div>`; }).join('') : '')
    + state.tplNew.map((r, i) => `<div class="pick on"><div class="nm">${esc(r.name)} <span class="badge pri">รุ่นใหม่</span></div><b class="bignum" style="font-size:18px">${r.qty}</b><button class="ghost" data-act="tplNewDel" data-i="${i}" aria-label="ลบ">✕</button></div>`).join('')
    + `<div class="row" style="margin:10px 0 0"><input id="tpNewName" placeholder="รุ่นใหม่ที่ยังไม่มีในระบบ (ถ้ามี)" style="flex:3;margin:0"><input id="tpNewQty" type="number" inputmode="numeric" min="1" placeholder="จำนวน" style="flex:1;margin:0"><button data-act="tplNewAdd" style="flex:0 0 auto">เพิ่ม</button></div>`;
}
function renderTpl() { const e = $('#tplList'); if (e) e.innerHTML = tplListHtml(); const t = $('#tplTotal'); if (t) t.textContent = tplTotal(); }
function exportTemplate() {
  const H = v => ({ v, s: 1 }), T = v => ({ v, s: 2 }), I = () => ({ v: '', s: 3 });
  const rows = [[H('ลำดับ'), H('รุ่น'), H('IMEI / ซีเรียล'), H('หมายเหตุ')]];
  let k = 0;
  const add = (name, n) => { for (let i = 0; i < n; i++) rows.push([{ v: ++k, s: 2, n: 1 }, T(name), I(), T('')]); };
  state.models.filter(m => state.tpl[m.id] > 0).forEach(m => add(m.name, state.tpl[m.id]));
  state.tplNew.forEach(r => add(r.name, r.qty));
  for (let i = 0; i < (k ? 10 : 50); i++) rows.push([{ v: ++k, s: 2, n: 1 }, T(''), I(), T('')]); // แถวว่างเผื่อเพิ่มเอง
  const names = [...devModels().filter(m => m.active).map(m => m.name), ...state.tplNew.map(r => r.name)];
  const guide = [[{ v: 'วิธีใช้ตารางรับเข้าสต็อก', s: 4 }], [], ...[
    '1) กรอก IMEI ในคอลัมน์ C (ช่องสีเหลือง) ทีละ 1 เครื่องต่อ 1 แถว — ยิงบาร์โค้ดลงช่องได้เลย',
    '2) คอลัมน์ B คือรุ่น ต้องตรงกับชื่อรุ่นในระบบ (เลือกจากรายการได้) · ใส่ชื่อรุ่นใหม่ได้ ระบบจะถามก่อนสร้าง',
    '3) แถวที่ไม่กรอก IMEI จะถูกข้ามไป ไม่ต้องลบ',
    '4) อย่าเปลี่ยนคอลัมน์ C เป็นตัวเลข (ให้เป็นข้อความ) เพื่อไม่ให้ Excel แปลงเลขยาวเป็น 3.57E+14',
    '5) บันทึกไฟล์ แล้วไปที่ แอป → สต็อก → นำเข้า/ส่งออก Excel → เลือกไฟล์นี้',
    `ไฟล์สร้างเมื่อ ${new Date().toLocaleString('th-TH')} · ระบบเบิก/คืนเครื่อง v${APP_VER}`].map(t => [{ v: t, s: 5 }])];
  const wb = XL.workbook([
    { name: 'กรอก IMEI', widths: [8, 34, 24, 26], rows, freeze: true, validation: names.length ? { sqref: `B2:B${rows.length + 500}`, formula: `'รายชื่อรุ่น'!$A$2:$A$${names.length + 1}` } : null },
    { name: 'รายชื่อรุ่น', widths: [40], rows: [[{ v: 'รุ่นในระบบ', s: 1 }], ...names.map(n => [{ v: n, s: 2 }])] },
    { name: 'วิธีใช้', widths: [110], rows: guide }
  ]);
  downloadBlob(`ตาราง-IMEI-${todayISO()}.xlsx`, wb);
  toast(`ดาวน์โหลดตาราง ${k} แถวแล้ว — กรอก IMEI แล้วนำเข้ากลับมา`);
}
// แปลงตารางเป็นรายการ {line, model, imei, note} — หาแถวหัวตารางที่มีคำว่า IMEI
function rowsToItems(book) {
  const sh = book.sheets.find(x => /imei/i.test(x.name)) || book.sheets.find(x => x.rows.some(r => (r || []).some(c => /imei/i.test(c)))) || book.sheets[0];
  if (!sh) throw new Error('ไม่พบข้อมูลในไฟล์');
  const rows = sh.rows; let h = rows.findIndex(r => (r || []).some(c => /imei|ซีเรียล|serial/i.test(String(c))));
  let ci = 2, cm = 1, cn = 3;
  if (h >= 0) { const r = rows[h].map(c => String(c || '')); ci = r.findIndex(c => /imei|ซีเรียล|serial/i.test(c)); cm = r.findIndex(c => /รุ่น|model/i.test(c)); cn = r.findIndex(c => /หมายเหตุ|note/i.test(c)); } else h = -1;
  const out = [];
  for (let i = h + 1; i < rows.length; i++) { const r = rows[i] || []; const imei = String(r[ci] ?? '').trim(), model = cm >= 0 ? String(r[cm] ?? '').trim() : '';
    if (!imei && !model) continue; out.push({ line: i + 1, model, imei, note: cn >= 0 ? String(r[cn] ?? '').trim() : '' }); }
  return { sheet: sh.name, items: out, noModelCol: cm < 0 };
}
function analyzeImport() {
  const im = state.imp; if (!im) return;
  const byName = new Map(state.models.map(m => [m.name.trim().toLowerCase(), m]));
  const seen = new Set(), groups = new Map(), problems = []; let blank = 0;
  im.items.forEach(it => {
    const raw = it.imei; if (!raw) { blank++; return; }
    const s = normImei(raw), key = it.model.toLowerCase(), m = byName.get(key);
    let why = '';
    if (/e\+?\d+$/i.test(raw.replace(/\s/g, '')) && /\./.test(raw)) why = 'Excel แปลงเป็นตัวเลขวิทยาศาสตร์ (ตั้งคอลัมน์ IMEI เป็นข้อความ)';
    else if (!validImei(s)) why = 'IMEI ไม่ถูกต้อง';
    else if (seen.has(s)) why = 'ซ้ำในไฟล์';
    else if (state.devMap.has(s)) why = `มีในสต็อกแล้ว (${mName(state.devMap.get(s))})`;
    else if (state.openMap.has(s)) why = `ถูกเบิกอยู่ (${state.openMap.get(s).person})`;
    else if (!it.model) why = 'ไม่ได้ระบุรุ่น';
    else if (!m && !state.impCreate) why = `ไม่มีรุ่น “${it.model}” ในระบบ`;
    if (why) { problems.push({ ...it, imei: s || raw, why }); return; }
    seen.add(s);
    const gk = m ? 'id:' + m.id : 'new:' + key;
    if (!groups.has(gk)) groups.set(gk, { model: m || null, name: m ? m.name : it.model, imeis: [], isNew: !m });
    groups.get(gk).imeis.push(s);
  });
  im.groups = [...groups.values()]; im.problems = problems; im.blank = blank;
  im.ok = im.groups.reduce((a, g) => a + g.imeis.length, 0);
  // โหมดลง IMEI ของเดิม: ต้องไม่เกินจำนวนที่ยังไม่ลง
  im.groups.forEach(g => { g.over = state.impMode === 'register' ? Math.max(0, g.imeis.length - (g.model ? unregOf(g.model.id) : 0)) : 0; });
}
function impPreviewHtml() {
  const im = state.imp; if (!im) return '';
  const over = im.groups.some(g => g.over);
  return `<div class="imp-file">📄 <b>${esc(im.fileName)}</b><small>ชีต “${esc(im.sheet)}” · ${im.items.length} แถว${im.blank ? ` · ข้ามแถวที่ไม่กรอก IMEI ${im.blank}` : ''}</small></div>
    ${im.groups.length ? `<table class="imp-t"><tr><th>รุ่น</th><th class="r">IMEI</th><th class="r">หลังนำเข้า</th></tr>${im.groups.map(g => { const st = g.model ? g.model.stock : 0, after = state.impMode === 'new' ? st + g.imeis.length : st;
      return `<tr><td class="txt">${esc(g.name)}${g.isNew ? ' <span class="badge pri">สร้างรุ่นใหม่</span>' : ''}${g.over ? `<small class="warn-t">ของเดิมไม่ลง IMEI มีแค่ ${g.model ? unregOf(g.model.id) : 0} — เกิน ${g.over}</small>` : ''}</td><td class="r">${g.imeis.length}</td><td class="r">${num(after)}</td></tr>`; }).join('')}</table>` : ''}
    ${im.problems.length ? `<details class="imp-bad" ${im.ok ? '' : 'open'}><summary><b>${im.problems.length} แถวมีปัญหา</b> — จะไม่ถูกนำเข้า (แตะเพื่อดู)</summary>
      <table class="imp-t">${im.problems.slice(0, 300).map(p => `<tr><td>แถว ${p.line}</td><td>${esc(p.imei)}</td><td class="txt">${esc(p.why)}</td></tr>`).join('')}</table>
      <button data-act="impBadExport" style="width:100%;margin-top:8px">⬇️ ดาวน์โหลดรายการที่มีปัญหา</button></details>` : ''}
    ${over ? '<p class="badge err" style="display:block;white-space:normal;margin-top:10px">โหมด “ลง IMEI ของเดิม” ยิงเกินจำนวนของเดิม — เปลี่ยนเป็น “รับเข้าใหม่” หรือแก้ไฟล์</p>' : ''}
    <div class="cta cta-static" style="margin-top:12px"><div class="sum"><span>${im.groups.length} รุ่น · ${im.problems.length ? `ข้าม ${im.problems.length}` : 'ไม่มีปัญหา'}</span><b>${im.ok} เครื่อง</b></div>
    <button class="primary big" data-act="impCommit" ${im.ok && !over ? '' : 'disabled'}>📥 นำเข้า ${im.ok} เครื่อง</button></div>`;
}
const renderImp = () => { analyzeImport(); const e = $('#impPreview'); if (e) e.innerHTML = impPreviewHtml(); };
function viewImport() {
  return errBanner() + `<button class="ghost" data-view="stock" style="margin-bottom:8px">← กลับไปหน้าสต็อก</button>
  <section class="card"><h2>① ดาวน์โหลดตารางไปกรอก IMEI</h2>
    <p class="hint">เลือกรุ่นและจำนวนเครื่อง → ดาวน์โหลดไฟล์ Excel ที่มีรุ่นใส่ไว้ให้แล้ว → กรอก/ยิง IMEI ลงคอลัมน์สีเหลือง</p>
    <div id="tplList">${tplListHtml()}</div>
    <button class="primary big" data-act="tplExport">⬇️ ดาวน์โหลดตาราง Excel (<span id="tplTotal">${tplTotal()}</span> แถว)</button>
    <small style="margin-top:6px">ไม่เลือกรุ่นก็ได้ — จะได้ตารางเปล่า 50 แถวไว้กรอกเอง</small></section>
  <section class="card"><h2>② นำเข้าไฟล์ที่กรอกแล้ว</h2>
    <div class="seg" style="margin-bottom:6px"><button data-act="impMode" data-m="new" class="${state.impMode === 'new' ? 'on' : ''}">📦 รับเข้าใหม่</button><button data-act="impMode" data-m="register" class="${state.impMode === 'register' ? 'on' : ''}">🏷️ ลง IMEI ของเดิม</button></div>
    <small style="margin-bottom:10px">${state.impMode === 'new' ? 'เครื่องเข้ามาใหม่ — สต็อกเพิ่มตามจำนวน IMEI' : 'เครื่องที่มีอยู่แล้วแต่ยังไม่มี IMEI — สต็อกไม่เปลี่ยน'}</small>
    <label class="chk" style="margin-bottom:10px"><input type="checkbox" id="impCreate" ${state.impCreate ? 'checked' : ''}> สร้างรุ่นใหม่ให้อัตโนมัติ ถ้าในไฟล์มีรุ่นที่ยังไม่มีในระบบ</label>
    <label class="filebtn">📂 เลือกไฟล์ (.xlsx หรือ .csv)<input type="file" id="impFile" accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv" hidden></label>
    <div id="impPreview">${impPreviewHtml()}</div></section>`;
}
async function readImportFile(file) {
  try {
    const buf = await file.arrayBuffer();
    const book = /\.csv$/i.test(file.name) || file.type === 'text/csv' ? XL.readCsv(new TextDecoder().decode(buf)) : await XL.readXlsx(buf);
    const r = rowsToItems(book);
    if (!r.items.length) throw new Error('ไม่พบแถวที่มีข้อมูล — ตรวจว่ามีคอลัมน์ IMEI');
    state.imp = { fileName: file.name, ...r };
    renderImp();
    toast(`อ่านไฟล์แล้ว ${r.items.length} แถว — ตรวจรายการก่อนกดนำเข้า`);
  } catch (e) { state.imp = null; renderImp(); toast('อ่านไฟล์ไม่ได้: ' + (e.message || e), true); }
}

/* ---------- นำเข้า Activate จาก Excel ---------- */
const canActWrite = () => !!P().act;
function actTemplate() {
  const H = v => ({ v, s: 1 }), T = v => ({ v, s: 2 }), I = () => ({ v: '', s: 3 });
  const rows = [[H('ลำดับ'), H('IMEI / ซีเรียล'), H('รุ่น'), H('สี'), H('วันที่ Activate'), H('หมายเหตุ')]];
  for (let k = 1; k <= 100; k++) rows.push([{ v: k, s: 2, n: 1 }, I(), T(''), T(''), T(''), T('')]);
  const names = devModels().filter(m => m.active).map(m => m.name);
  const guide = [[{ v: 'วิธีใช้ตารางนำเข้า Activate', s: 4 }], [], ...[
    '1) กรอก 1 เครื่องต่อ 1 แถว: IMEI (ช่องเหลือง) · รุ่น · สี — ต้องมีครบ 3 ช่องนี้',
    '2) รุ่น เลือกจากรายการได้ (ตรงกับชื่อรุ่นในสต็อก) หรือพิมพ์เองก็ได้',
    '3) วันที่ Activate ไม่บังคับ — เว้นว่าง = วันที่นำเข้า · ใส่แบบ 25/11/2569 หรือ 25/11/2026 หรือ 2026-11-25 (มีเวลาได้ เช่น 25/11/2569 14:30)',
    '4) IMEI ที่ Activate ไปแล้ว / ซ้ำในไฟล์ / วันที่ในอนาคต จะถูกข้าม และแจ้งให้เห็นก่อนกดนำเข้า',
    '5) ตั้งคอลัมน์ IMEI เป็นข้อความ เพื่อไม่ให้ Excel แปลงเลขยาวเป็น 3.57E+14',
    '6) บันทึกไฟล์ แล้วไปที่ แอป → Activate → นำเข้าหลายเครื่องจาก Excel → เลือกไฟล์นี้',
    `ไฟล์สร้างเมื่อ ${new Date().toLocaleString('th-TH')} · v${APP_VER}`].map(t => [{ v: t, s: 5 }])];
  downloadBlob(`ตาราง-Activate-${todayISO()}.xlsx`, XL.workbook([
    { name: 'Activate', widths: [8, 24, 30, 16, 20, 26], rows, freeze: true, validation: names.length ? { sqref: 'C2:C2000', formula: `'รายชื่อรุ่น'!$A$2:$A$${names.length + 1}` } : null },
    { name: 'รายชื่อรุ่น', widths: [40], rows: [[{ v: 'รุ่นในระบบ', s: 1 }], ...names.map(n => [{ v: n, s: 2 }])] },
    { name: 'วิธีใช้', widths: [120], rows: guide }]));
  toast('ดาวน์โหลดตารางแล้ว — กรอกแล้วนำเข้ากลับมา');
}
// วันที่จาก Excel: เลขวันที่ของ Excel / 25/11/2569 / 25/11/2026 14:30 / 2026-11-25 → ISO (ไม่ใส่ = null) · ผิดรูปแบบ = 'bad'
function parseActDate(v) {
  v = String(v ?? '').trim(); if (!v) return null;
  let d;
  if (/^\d+(\.\d+)?$/.test(v) && +v > 20000 && +v < 80000) { const u = new Date(Math.round((+v - 25569) * 864e5)); d = new Date(u.getUTCFullYear(), u.getUTCMonth(), u.getUTCDate(), u.getUTCHours() || 12, u.getUTCMinutes()); }
  else {
    let m = v.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2,4})(?:\s+(\d{1,2})[:.](\d{2}))?/), y, mo, da;
    if (m) { da = +m[1]; mo = +m[2]; y = +m[3]; }
    else if ((m = v.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2}))?/))) { y = +m[1]; mo = +m[2]; da = +m[3]; }
    else return 'bad';
    if (y < 100) y += y >= 60 ? 2500 : 2000;
    if (y > 2400) y -= 543;
    d = new Date(y, mo - 1, da, m[4] ? +m[4] : 12, m[5] ? +m[5] : 0);
    if (d.getMonth() !== mo - 1 || d.getDate() !== da) return 'bad';
  }
  if (isNaN(d) || d.getFullYear() < 2000) return 'bad';
  return d.toISOString();
}
function readActRows(book) {
  const sh = book.sheets.find(x => /activate/i.test(x.name)) || book.sheets.find(x => x.rows.some(r => (r || []).some(c => /imei/i.test(c)))) || book.sheets[0];
  if (!sh) throw new Error('ไม่พบข้อมูลในไฟล์');
  const rows = sh.rows, h = rows.findIndex(r => (r || []).some(c => /imei|ซีเรียล|serial/i.test(String(c))));
  if (h < 0) throw new Error('ไม่พบหัวคอลัมน์ IMEI — ใช้ตารางที่ดาวน์โหลดจากระบบ');
  const hd = rows[h].map(c => String(c || '')), col = re => hd.findIndex(c => re.test(c));
  const ci = col(/imei|ซีเรียล|serial/i), cm = col(/รุ่น|model/i), cc = col(/สี|colou?r/i), cd = col(/วันที่|date/i), cn = col(/หมายเหตุ|note/i);
  const out = [];
  for (let i = h + 1; i < rows.length; i++) { const r = rows[i] || [], g = c => c >= 0 ? String(r[c] ?? '').trim() : '';
    if (!g(ci) && !g(cm) && !g(cc)) continue;
    out.push({ line: i + 1, imei: g(ci), model: g(cm), color: g(cc), date: g(cd), note: g(cn) }); }
  return { sheet: sh.name, items: out };
}
function analyzeActImp() {
  const im = state.actImp; if (!im) return;
  const byName = new Map(devModels().map(m => [m.name.trim().toLowerCase(), m.name])), seen = new Set(), had = new Map(state.acts.map(a => [a.imei, a]));
  im.ok = []; im.bad = [];
  for (const it of im.items) {
    const raw = it.imei.replace(/\s/g, ''), s = raw.toUpperCase(), at = parseActDate(it.date);
    let why = '';
    if (!raw) why = 'ไม่ได้กรอก IMEI';
    else if (/e\+?\d+$/i.test(raw) && /\./.test(raw)) why = 'Excel แปลงเป็นตัวเลขวิทยาศาสตร์ (ตั้งคอลัมน์ IMEI เป็นข้อความ)';
    else if (!/^[A-Z0-9-]{5,30}$/.test(s)) why = 'IMEI ไม่ถูกต้อง';
    else if (seen.has(s)) why = 'ซ้ำในไฟล์';
    else if (had.has(s)) why = `Activate ไปแล้ว (${dShort(had.get(s).activated_at)})`;
    else if (!it.model) why = 'ไม่ได้ระบุรุ่น';
    else if (!it.color) why = 'ไม่ได้ระบุสี';
    else if (at === 'bad') why = `วันที่ “${it.date}” อ่านไม่ได้`;
    else if (at && new Date(at) > new Date(Date.now() + 6e5)) why = 'วันที่อยู่ในอนาคต';
    if (why) { im.bad.push({ line: it.line, imei: s || '-', why }); continue; }
    seen.add(s);
    im.ok.push({ line: it.line, imei: s, model: byName.get(it.model.toLowerCase()) || it.model, known: byName.has(it.model.toLowerCase()), color: it.color, note: it.note, at });
  }
}
function actImpPreviewHtml() {
  const im = state.actImp; if (!im) return '';
  const g = new Map(); im.ok.forEach(r => { const k = r.model; const x = g.get(k) || { n: 0, known: r.known }; x.n++; g.set(k, x); });
  const back = im.ok.filter(r => r.at).length;
  return `<div class="imp-file">📄 <b>${esc(im.fileName)}</b><small>ชีต “${esc(im.sheet)}” · ${im.items.length} แถว${back ? ` · ลงวันที่ย้อนหลัง ${back} เครื่อง` : ''}</small></div>
    ${g.size ? `<table class="imp-t"><tr><th>รุ่น</th><th class="r">เครื่อง</th></tr>${[...g].sort((a, b) => b[1].n - a[1].n).map(([k, x]) => `<tr><td class="txt">${esc(k)}${x.known ? '' : ' <span class="badge">นอกสต็อก</span>'}</td><td class="r">${num(x.n)}</td></tr>`).join('')}</table>` : ''}
    ${im.bad.length ? `<details class="imp-bad" ${im.ok.length ? '' : 'open'}><summary><b>${im.bad.length} แถวมีปัญหา</b> — จะไม่ถูกนำเข้า (แตะเพื่อดู)</summary>
      <table class="imp-t">${im.bad.slice(0, 300).map(b => `<tr><td>แถว ${b.line}</td><td>${esc(b.imei)}</td><td class="txt">${esc(b.why)}</td></tr>`).join('')}</table></details>` : ''}
    <div class="cta cta-static" style="margin-top:12px"><div class="sum"><span>${g.size} รุ่น · ${im.bad.length ? `ข้าม ${im.bad.length}` : 'ไม่มีปัญหา'}</span><b>${num(im.ok.length)} เครื่อง</b></div>
    <button class="primary big" data-act="actImpGo" ${im.ok.length ? '' : 'disabled'}>✅ นำเข้า Activate ${num(im.ok.length)} เครื่อง</button></div>`;
}
const renderActImp = () => { analyzeActImp(); const e = $('#actImpPreview'); if (e) e.innerHTML = actImpPreviewHtml(); };
function viewActImp() {
  if (!canActWrite()) return `<div class="empty"><i>🔒</i><b>บัญชีนี้นำเข้า Activate ไม่ได้</b></div>`;
  return errBanner() + `<button class="ghost" data-view="act" style="margin-bottom:8px">← กลับไปหน้า Activate</button>
  <section class="card"><h2>① ดาวน์โหลดตาราง</h2>
    <p class="hint">ตารางมีคอลัมน์ IMEI · รุ่น · สี · วันที่ Activate · หมายเหตุ — กรอก 1 เครื่องต่อ 1 แถว · วันที่เว้นว่างได้ (= วันที่นำเข้า)</p>
    <button class="primary big" data-act="actTpl" style="margin-top:0">⬇️ ดาวน์โหลดตาราง Excel</button></section>
  <section class="card"><h2>② นำเข้าไฟล์ที่กรอกแล้ว</h2>
    <label class="filebtn">📂 เลือกไฟล์ (.xlsx หรือ .csv)<input type="file" id="actImpFile" accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv" hidden></label>
    <div id="actImpPreview">${actImpPreviewHtml()}</div></section>`;
}
async function readActImpFile(file) {
  try {
    const buf = await file.arrayBuffer();
    const book = /\.csv$/i.test(file.name) || file.type === 'text/csv' ? XL.readCsv(new TextDecoder().decode(buf)) : await XL.readXlsx(buf);
    const r = readActRows(book);
    if (!r.items.length) throw new Error('ไม่พบแถวที่มีข้อมูล');
    state.actImp = { fileName: file.name, ...r }; renderActImp();
    toast(`อ่านไฟล์แล้ว ${r.items.length} แถว — ตรวจรายการก่อนกดนำเข้า`);
  } catch (e) { state.actImp = null; renderActImp(); toast('อ่านไฟล์ไม่ได้: ' + (e.message || e), true); }
}

/* ---------- Activate ---------- */
const actMine = a => a.created_by === state.session?.user?.id;
const isViewer = () => !P().act;
const canEditAct = a => !state.pub && (actEditor() || (P().act && actMine(a)));
function actEditDlg(id) {
  const a = state.acts.find(x => x.id === +id); if (!a) return;
  showDialog(`<h2>แก้ไข Activate</h2><p class="code" style="font-size:15px;margin-bottom:10px">${esc(a.imei)}</p>
    <label>วันเวลา Activate<input id="aeAt" type="datetime-local" value="${toLocalDT(a.activated_at)}" max="${toLocalDT(new Date())}"></label>
    <label>รุ่น<input id="aeModel" list="actModels2" value="${esc(a.model)}"></label><datalist id="actModels2">${devModels().map(m => `<option value="${esc(m.name)}">`).join('')}</datalist>
    <label>สี<input id="aeColor" value="${esc(a.color)}"></label>
    <label>หมายเหตุ<input id="aeNote" value="${esc(a.note || '')}"></label>
    <button class="primary big" data-act="actEditSave" data-id="${a.id}" style="margin-top:0">บันทึก</button>
    <div class="row" style="margin:10px 0 0"><button class="danger" data-act="actDel" data-id="${a.id}" data-imei="${esc(a.imei)}">🗑 ลบรายการนี้</button><button data-act="closeDlg">ยกเลิก</button></div>`);
}
const recentColors = () => [...new Set(state.acts.map(a => a.color).filter(Boolean))].slice(0, 8);
const toLocalDT = d => { const x = new Date(d); x.setMinutes(x.getMinutes() - x.getTimezoneOffset()); return x.toISOString().slice(0, 16); };
function actFormHtml() {
  const f = state.act, colors = recentColors();
  return `<label>IMEI * <small style="display:inline">(ยิงบาร์โค้ด / พิมพ์แล้วกด Enter)</small>
      <div class="row" style="margin:4px 0 0;flex-wrap:nowrap"><input id="actImei" value="${esc(f.imei)}" inputmode="numeric" autocomplete="off" placeholder="ยิง IMEI ที่นี่" enterkeyhint="next" style="margin:0;flex:1;font-family:var(--mono)">
      <button data-act="scan" data-k="act" style="flex:0 0 auto" aria-label="สแกนด้วยกล้อง">📷</button></div></label>
    <div id="actInfo">${f.info}</div>
    <label>รุ่น *<input id="actModel" list="actModels" value="${esc(f.model)}" placeholder="ระบบเติมให้ถ้า IMEI อยู่ในสต็อก" autocomplete="off"></label>
    <datalist id="actModels">${devModels().map(m => `<option value="${esc(m.name)}">`).join('')}</datalist>
    <label>สี *<input id="actColor" list="actColors" value="${esc(f.color)}" placeholder="เช่น ดำ / ขาว / Titanium Blue" autocomplete="off"></label>
    <datalist id="actColors">${colors.map(c => `<option value="${esc(c)}">`).join('')}</datalist>
    ${colors.length ? `<div class="chips" style="margin:-4px 0 12px">${colors.map(c => `<button class="rchip" data-act="actColor" data-v="${esc(c)}">${esc(c)}</button>`).join('')}</div>` : ''}
    <label>วันเวลา Activate <small style="display:inline">(เว้นว่าง = ตอนนี้ · ใส่เพื่อลงข้อมูลย้อนหลัง)</small>
      <div class="row" style="margin:4px 0 0;flex-wrap:nowrap"><input id="actAt" type="datetime-local" value="${esc(state.actAt)}" max="${toLocalDT(new Date())}" style="margin:0;flex:1"><button data-act="actAtClear" style="flex:0 0 auto">ตอนนี้</button></div></label>
    ${state.actAt ? `<p class="act-info warn">📅 กำลังลงย้อนหลัง: ${esc(new Date(state.actAt).toLocaleString('th-TH', { dateStyle: 'medium', timeStyle: 'short' }))} — ทุกเครื่องที่บันทึกจะใช้วันนี้ จนกว่าจะกด “ตอนนี้”</p>` : ''}
    <label>หมายเหตุ<input id="actNote" value="${esc(f.note)}" placeholder="ไม่บังคับ"></label>
    <label class="chk" style="margin-bottom:12px"><input type="checkbox" id="actAuto" ${f.auto ? 'checked' : ''}> ยิงแล้วบันทึกทันที (ใช้รุ่นที่ระบบหาเจอ + สีที่กรอกไว้) — เหมาะกับ Activate หลายเครื่องสีเดียวกัน</label>
    <button class="primary big" data-act="actSave" style="margin-top:0">✅ บันทึก Activate</button>`;
}
// ตารางสรุป: ทุกรุ่นเรียงลงมา 1 บรรทัด/รุ่น (รวมรุ่นที่ยังไม่มีการ Activate) · แตะเพื่อดูเฉพาะรุ่นนั้น
function actSummaryHtml() {
  const today = todayISO(), cnt = new Map();
  state.acts.forEach(a => { const g = cnt.get(a.model) || { n: 0, t: 0 }; g.n++; if (new Date(a.activated_at).toLocaleDateString('sv-SE') === today) g.t++; cnt.set(a.model, g); });
  if (!state.pub) devModels().filter(m => m.active).forEach(m => { if (!cnt.has(m.name)) cnt.set(m.name, { n: 0, t: 0 }); });
  const rows = [...cnt].sort((a, b) => a[0].localeCompare(b[0], 'th'));
  if (!rows.length) return '<p class="muted center" style="margin:0">ยังไม่มีรายการ</p>';
  return `<table class="sum-t"><thead><tr><th>รุ่น</th><th class="r">Activated</th><th class="r">วันนี้</th></tr></thead><tbody>
    <tr class="${state.actM ? '' : 'sel'}" data-act="actPick" data-m=""><td><b>ทุกรุ่น</b></td><td class="r"><b>${num(state.acts.length)}</b></td><td class="r">${num(rows.reduce((a, [, g]) => a + g.t, 0))}</td></tr>
    ${rows.map(([m, g]) => `<tr class="${state.actM === m ? 'sel' : ''} ${g.n ? '' : 'zero'}" data-act="actPick" data-m="${esc(m)}"><td>${esc(m)}</td><td class="r">${num(g.n)}</td><td class="r">${g.t ? num(g.t) : '–'}</td></tr>`).join('')}</tbody></table>`;
}
// รายการ IMEI แบบตารางแน่น จัดกลุ่มตามรุ่น
function actRowsHtml() {
  const q = state.actQ.trim().toLowerCase();
  const list = state.acts.filter(a => (!state.actM || a.model === state.actM) && (!q || [a.imei, a.model, a.color, a.by_name, a.note, a.checked_by].some(x => String(x || '').toLowerCase().includes(q))));
  if (!list.length) return `<div class="empty"><i>📱</i><b>${state.acts.length ? 'ไม่พบรายการ' : 'ยังไม่มีเครื่องที่ Activate'}</b>${state.acts.length ? '<span>ลองล้างคำค้นหา หรือเลือก “ทุกรุ่น”</span>' : '<span>บันทึกเครื่องแรกจากฟอร์มด้านบน</span>'}</div>`;
  const groups = new Map(); list.slice(0, 1000).forEach(a => { if (!groups.has(a.model)) groups.set(a.model, []); groups.get(a.model).push(a); });
  const dt = d => new Date(d).toLocaleString('th-TH', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  return `<div class="act-tbl">${[...groups].sort((a, b) => a[0].localeCompare(b[0], 'th')).map(([m, arr]) => `
    <div class="act-gh"><b>${esc(m)}</b><span>${arr.length} เครื่อง</span></div>
    ${arr.map(a => { const sel = state.actSel, ok = canEditAct(a), tag = sel && ok ? 'label' : 'div';
      return `<${tag} class="act-tr${sel ? ' selmode' : ''}${sel?.has(a.id) ? ' picked' : ''}">${sel ? (ok ? `<input type="checkbox" class="actck" data-id="${a.id}" ${sel.has(a.id) ? 'checked' : ''}>` : '<i></i>') : '<span class="ok-dot" title="Activated">✓</span>'}<span class="imei-box"><span class="code imei">${esc(a.imei)}</span><span class="clr">🎨 ${esc(a.color)}</span>${a.checked_by ? `<span class="chk-tag" title="ยืนยันการ Act ${dt(a.checked_at)}">☑ ยืนยัน Act แล้ว · ${esc(a.checked_by)}</span>` : ''}</span>
      <span class="when">${dt(a.activated_at)}${a.by_name ? `<br>${esc(a.by_name)}` : ''}</span>
      ${!sel && ok ? `<span class="act-btns"><button class="ghost" data-act="actEdit" data-id="${a.id}" aria-label="แก้ไข">✎</button><button class="ghost del" data-act="actDel" data-id="${a.id}" data-imei="${esc(a.imei)}" aria-label="ลบ">✕</button></span>` : '<i></i>'}</${tag}>`; }).join('')}`).join('')}</div>`
    + (list.length > 1000 ? `<p class="muted center">แสดง 1,000 จาก ${num(list.length)} — ใช้ช่องค้นหาเพื่อกรอง</p>` : '');
}
const actVisible = () => { const q = state.actQ.trim().toLowerCase(); return state.acts.filter(a => canEditAct(a) && (!state.actM || a.model === state.actM) && (!q || [a.imei, a.model, a.color, a.by_name, a.note].some(x => String(x || '').toLowerCase().includes(q)))).slice(0, 1000); };
function actSelBarHtml() {
  if (state.pub) return '';
  if (!state.actSel) return state.acts.some(canEditAct) ? `<button class="ghost selbtn" data-act="actSelOn">☑ เลือกหลายรายการเพื่อลบ</button>` : '';
  const n = state.actSel.size;
  return `<div class="selbar"><b>เลือก ${num(n)}</b><button data-act="actSelAll">เลือกทั้งหมด</button><button class="danger" data-act="actSelDel" ${n ? '' : 'disabled'}>🗑 ลบ${n ? ' ' + n : ''}</button><button data-act="actSelOff">ยกเลิก</button></div>`;
}
const renderSelBar = () => { const b = $('#actSelBar'); if (b) b.innerHTML = actSelBarHtml(); };
const renderActs = () => { renderSelBar(); const e = $('#actList'); if (e) e.innerHTML = state.pub ? pubRowsHtml() : actRowsHtml(); const c = $('#actCount'); if (c) c.innerHTML = actStatsHtml(); const t = $('#actSum'); if (t) t.innerHTML = actSummaryHtml(); };
function actStatsHtml() {
  const today = todayISO(), month = today.slice(0, 7), d = a => new Date(a.activated_at).toLocaleDateString('sv-SE');
  return `<div><b>${num(state.acts.length)}</b><small>Activate ทั้งหมด</small></div><div><b>${num(state.acts.filter(a => d(a) === today).length)}</b><small>วันนี้</small></div><div><b>${num(state.acts.filter(a => d(a).startsWith(month)).length)}</b><small>เดือนนี้</small></div>`;
}

const shareUrl = t => `${location.origin}${location.pathname.replace(/index\.html$/, '')}?share=${t}`;
const kwMatch = (model, kw) => !kw?.length || kw.some(k => k.trim() && String(model || '').toLowerCase().includes(k.trim().toLowerCase()));
function actAdminHtml() {
  const L = state.actShares;
  return `<p class="hint" style="margin-top:10px">ลิงก์ดูตาราง Activate <b>โดยไม่ต้องล็อกอิน</b> — สร้างได้หลายลิงก์ แยกตามยี่ห้อ · ใครมีลิงก์ก็เปิดดูได้ (ดูอย่างเดียว) จนกว่าจะปิด / สร้างรหัสใหม่ / ลบ</p>
    ${L == null ? '<p class="muted">กำลังโหลด...</p>' : L.map(x => `<div class="sh-card ${x.on ? '' : 'off'}">
      <div class="sh-top"><b>🔗 ${esc(x.name)}</b><span class="badge ${x.on ? 'ok' : ''}">${x.on ? 'เปิดอยู่' : 'ปิด'}</span></div>
      <small class="muted">${x.keywords.length ? 'รุ่นที่มีคำว่า: ' + x.keywords.map(k => `<span class="kw">${esc(k)}</span>`).join(' ') : 'ทุกยี่ห้อ'} · ${num(x.count)} เครื่อง</small>
      ${x.on ? `<div class="share-box"><input readonly value="${esc(shareUrl(x.token))}" id="shl-${x.id}"><button class="primary" data-act="shCopy" data-id="${x.id}">📋 คัดลอก</button></div>` : ''}
      <div class="sh-btns">${x.on ? `<button data-act="shOpen" data-id="${x.id}">↗ เปิดดู</button>` : ''}<button data-act="shToggle" data-id="${x.id}">${x.on ? '⏸ ปิด' : '▶ เปิด'}</button><button data-act="shEdit" data-id="${x.id}">✎ แก้ไข</button></div></div>`).join('')}
    <button class="primary big" data-act="shEdit" style="margin-top:8px">＋ สร้างลิงก์ใหม่</button>`;
}
const shCntTxt = () => state.actShares?.length ? ` (${state.actShares.filter(x => x.on).length} ลิงก์เปิดอยู่)` : '';
async function loadActShare() {
  if (!isAdmin()) return;
  try { state.actShares = await rpc('act_share_list', {}); } catch { state.actShares = []; }
  const e = $('#actAdmin'); if (e) e.innerHTML = actAdminHtml();
  const c = $('#shCnt'); if (c) c.textContent = shCntTxt();
}
// คำแนะนำยี่ห้อ = คำแรกของชื่อรุ่น
const brandHints = () => [...new Set([...devModels().map(m => m.name), ...state.acts.map(a => a.model)].map(n => String(n || '').trim().split(/\s+/)[0]).filter(w => w && w.length > 1))].sort((a, b) => a.localeCompare(b, 'th')).slice(0, 24);
function shEditDlg(id) {
  const x = id ? state.actShares.find(v => v.id === +id) : { name: '', keywords: [], on: true };
  showDialog(`<h2>${id ? 'แก้ไขลิงก์' : 'สร้างลิงก์ใหม่'}</h2>
    <label>ชื่อลิงก์ (เห็นบนหน้าที่เปิด)<input id="shName" value="${esc(x.name)}" placeholder="เช่น Samsung, iPhone, OPPO"></label>
    <label>คำในชื่อรุ่น (คั่นด้วย ,) <small style="display:inline">— เว้นว่าง = ทุกยี่ห้อ</small><input id="shKw" value="${esc(x.keywords.join(', '))}" placeholder="เช่น Samsung, Galaxy"></label>
    <div class="chips" style="margin:-4px 0 6px">${brandHints().map(w => `<button class="rchip" data-act="shKwAdd" data-v="${esc(w)}">+ ${esc(w)}</button>`).join('')}</div>
    <div id="shPrev" class="act-info" style="margin:6px 0 12px"></div>
    <button class="primary big" data-act="shSave" data-id="${id || ''}" style="margin-top:0">${id ? 'บันทึก' : 'สร้างลิงก์'}</button>
    ${id ? `<div class="row" style="margin:10px 0 0"><button data-act="shRegen" data-id="${id}">🔄 สร้างรหัสใหม่<br><small>ลิงก์เก่าใช้ไม่ได้</small></button><button class="danger" data-act="shDel" data-id="${id}">🗑 ลบลิงก์</button></div>` : ''}
    <button class="big ghost" data-act="closeDlg">ยกเลิก</button>`);
  shPreview();
}
const shKwList = () => ($('#shKw')?.value || '').split(/[,،]/).map(k => k.trim()).filter(Boolean);
function shPreview() {
  const e = $('#shPrev'); if (!e) return;
  const kw = shKwList(), ms = [...new Set(state.acts.filter(a => kwMatch(a.model, kw)).map(a => a.model))];
  const n = state.acts.filter(a => kwMatch(a.model, kw)).length;
  e.innerHTML = kw.length ? `ตอนนี้ตรง <b>${num(n)}</b> เครื่อง · ${ms.length} รุ่น${ms.length ? ': ' + ms.slice(0, 8).map(esc).join(', ') + (ms.length > 8 ? ' …' : '') : ''}<br><small>รุ่นใหม่ที่มีคำเหล่านี้จะขึ้นในลิงก์อัตโนมัติ</small>` : `ทุกยี่ห้อ · ${num(n)} เครื่อง`;
}
function viewAct() {
  if (isAdmin() && state.actShares == null) setTimeout(loadActShare, 0);
  return errBanner() + `<div class="stats" id="actCount">${actStatsHtml()}</div>
  ${isViewer() ? '<p class="act-info" style="margin:0 0 12px">👁 บัญชีนี้ดูได้อย่างเดียว</p>' : `<button class="act-imp-btn" data-view="actimp">📄 นำเข้าหลายเครื่องจาก Excel <span>›</span></button><section class="card"><h2>บันทึก Activate</h2><p class="hint">กรอกครบ รุ่น · IMEI · สี แล้วกดบันทึก = <b>Activated</b> ทันที</p><div id="actForm">${actFormHtml()}</div></section>`}
  <section class="card"><h2>สถานะ Activate แยกตามรุ่น</h2><div id="actSum">${actSummaryHtml()}</div></section>
  ${isAdmin() ? `<details class="card act-admin" ${state.actShares?.some(x => x.on) ? 'open' : ''}><summary><b>🔒 สิทธิ์การดู & ลิงก์แชร์<span id="shCnt">${shCntTxt()}</span></b></summary><div id="actAdmin">${actAdminHtml()}</div></details>` : ''}
  <section class="card" style="padding:14px 12px"><h2>รายการ IMEI</h2>
    <div class="row" style="margin:0 0 10px;flex-wrap:nowrap"><input data-bind="actQ" placeholder="🔍 ค้นหา IMEI / สี / ผู้บันทึก" value="${esc(state.actQ)}" style="margin:0;flex:1"><button data-act="actExport" style="flex:0 0 auto">⬇️ Excel</button></div>
    <div id="actSelBar">${actSelBarHtml()}</div>
    <div id="actList">${actRowsHtml()}</div></section>`;
}
// อ่านค่าจากฟอร์มเก็บไว้ (กันหายเวลาวาดฟอร์มใหม่)
function actReadForm() {
  const f = state.act, g = id => $(id)?.value ?? '';
  if ($('#actImei')) { f.imei = g('#actImei').trim(); f.model = g('#actModel').trim(); f.color = g('#actColor').trim(); f.note = g('#actNote').trim(); f.auto = !!$('#actAuto')?.checked; state.actAt = g('#actAt'); }
  return f;
}
const actSetInfo = html => { state.act.info = html; const e = $('#actInfo'); if (e) e.innerHTML = html; };
async function actLookup(imei) {
  const f = state.act, done = state.acts.find(a => a.imei === imei);
  if (done) { actSetInfo(`<p class="act-info err">⚠ IMEI นี้ Activate ไปแล้วเมื่อ ${fmt(done.activated_at)}${done.by_name ? ' โดย ' + esc(done.by_name) : ''} (${esc(done.model)} · ${esc(done.color)})</p>`); return false; }
  try {
    const { data } = await sb.rpc('imei_info', { p_imei: imei });
    if (data?.activated) { actSetInfo(`<p class="act-info err">⚠ IMEI นี้ Activate ไปแล้ว${data.activated_by ? ' โดย ' + esc(data.activated_by) : ''}</p>`); return false; }
    if (data?.model) {
      f.model_id = data.model_id; f.model = data.model;
      const m = $('#actModel'); if (m) m.value = data.model;
      actSetInfo(`<p class="act-info ok">✓ พบในระบบ: <b>${esc(data.model)}</b></p>`);
    } else { f.model_id = null; actSetInfo('<p class="act-info">IMEI นี้ไม่อยู่ในสต็อก — กรอกรุ่นเอง</p>'); }
  } catch { actSetInfo(''); }
  return true;
}
function actScan(raw) {
  const s = normImei(raw);
  if (!validImei(s)) return `✗ ${s} ไม่ใช่ IMEI ที่ถูกต้อง (15 หลัก)`;
  actReadForm(); state.act.imei = s; state.act.model_id = null;
  const i = $('#actImei'); if (i) i.value = s;
  actLookup(s).then(ok => { if (ok && state.act.auto) actSave(true); else $('#actColor')?.focus(); });
  return `✓ ${s}`;
}
const actSave = auto => guarded(async () => {
  const f = actReadForm(), s = normImei(f.imei);
  if (!s || !validImei(s)) return toast('IMEI ไม่ถูกต้อง', true);
  if (!f.model) return toast(auto ? 'ไม่พบรุ่นในระบบ — กรอกรุ่นแล้วกดบันทึก' : 'กรุณาระบุรุ่น', true);
  if (!f.color) return toast('กรุณาระบุสี', true);
  const m = state.models.find(x => x.name.trim().toLowerCase() === f.model.toLowerCase());
  if (state.actAt && new Date(state.actAt) > new Date(Date.now() + 6e5)) return toast('วันที่ Activate อยู่ในอนาคตไม่ได้', true);
  await rpc('act_add', { p_imei: s, p_model_id: m ? m.id : null, p_model: f.model, p_color: f.color, p_note: f.note, p_by: opName(), p_at: state.actAt ? new Date(state.actAt).toISOString() : null });
  // เตรียมเครื่องถัดไป: ล้าง IMEI/หมายเหตุ เก็บรุ่น+สีไว้
  Object.assign(state.act, { imei: '', note: '', info: `<p class="act-info ok">✓ Activate ${esc(s)} แล้ว — ยิงเครื่องถัดไปได้เลย</p>` });
  await loadActs(); renderActs();
  const fe = $('#actForm'); if (fe) fe.innerHTML = actFormHtml();
  beep(true); toast(`Activated ${s} · ${f.model} · ${f.color}`);
  if (!matchMedia('(hover:none)').matches) $('#actImei')?.focus();
});
// ส่งออกตามที่แสดงอยู่ (ค้นหา / กรองรุ่น) · รุ่น · IMEI · วันที่ · สี · สถานะ · ผู้ลงข้อมูล — ใหม่อยู่บน · มีปุ่มกรองที่หัวคอลัมน์
function exportActs() {
  const q = state.actQ.trim().toLowerCase(), pub = !!state.pub;
  const f = pub ? state.pubF || '' : '';
  const list = state.acts.filter(a => (!state.actM || a.model === state.actM) && (!f || (f === 'ok') === !!a.checked_by) && (!q || [a.imei, a.model, a.color, a.by_name, a.note, a.checked_by].some(x => String(x || '').toLowerCase().includes(q))))
    .sort((a, b) => new Date(b.activated_at) - new Date(a.activated_at));
  if (!list.length) return toast('ไม่มีรายการให้ส่งออก', true);
  const H = v => ({ v, s: 1 }), T = v => ({ v: v ?? '', s: 2 });
  const d = x => { const t = new Date(x); return t.toLocaleDateString('th-TH', { day: '2-digit', month: '2-digit', year: 'numeric' }) + ' ' + t.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' }); };
  const head = [H('ลำดับ'), H('รุ่น'), H('IMEI'), H('วันที่ Activate'), H('สี'), H('สถานะ'), H('ผู้ลงข้อมูล'), H('ยืนยัน Act'), H('ผู้ยืนยัน'), H('วันที่ยืนยัน'), ...(pub ? [] : [H('หมายเหตุ')])];
  const rows = [head, ...list.map((a, i) => [{ v: list.length - i, s: 2, n: 1 }, T(a.model), { v: a.imei, s: 3 }, T(d(a.activated_at)), T(a.color), T('Activated'), T(a.by_name), T(a.checked_by ? '✓ ยืนยันแล้ว' : ''), T(a.checked_by), T(a.checked_at ? d(a.checked_at) : ''), ...(pub ? [] : [T(a.note)])])];
  const tag = [state.actM, f && (f === 'ok' ? 'ยืนยันแล้ว' : 'ยังไม่ยืนยัน'), q && 'ค้นหา-' + q].filter(Boolean).join('-').replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 40);
  const ln = pub && state.pub.name && state.pub.name !== 'ทุกยี่ห้อ' ? '-' + state.pub.name.replace(/[\\/:*?"<>|\s]+/g, '_') : '';
  downloadBlob(`Activate${ln}-${todayISO()}${tag ? '-' + tag : ''}.xlsx`, XL.workbook([{ name: 'Activate', widths: [8, 28, 20, 18, 14, 12, 18, 12, 18, 18, ...(pub ? [] : [26])], rows, freeze: true, filter: true }]));
  toast(`ส่งออก ${num(list.length)} รายการ`);
}

/* ---------- หน้าดูตาราง Activate ผ่านลิงก์ (ไม่ต้องล็อกอิน) ---------- */
const shareToken = new URLSearchParams(location.search).get('share');
async function loadPublic() {
  try {
    const { data, error } = await sb.rpc('act_public', { p_token: shareToken });
    if (error) throw error;
    state.pub = data?.ok ? { ok: true, at: data.at, name: data.name || '' } : { ok: false };
    state.acts = data?.ok ? data.items : [];
  } catch (e) { state.pub = { ok: false, err: errMsg(e) }; }
  renderPublic();
  if (state.pub?.ok && !pubName()) setTimeout(() => pubNameDlg(), 300);
}
/* ชื่อผู้ยืนยันการ Act: จำไว้ในเครื่องนี้ (กรอกครั้งแรกครั้งเดียว) */
const pubName = () => { try { return localStorage.getItem('pubChecker') || ''; } catch { return state.pubNameMem || ''; } };
const setPubName = v => { state.pubNameMem = v; try { localStorage.setItem('pubChecker', v); } catch { } };
function pubNameDlg(pend) {
  showDialog(`<h2>ชื่อผู้ยืนยันการ Act</h2><p class="hint">ใส่ครั้งเดียว ระบบจะจำไว้ในเครื่องนี้ และแสดงชื่อนี้ในรายการที่คุณติ๊ก “ยืนยันการ Act”</p>
    <label>ชื่อ<input id="pubNm" maxlength="60" value="${esc(pubName())}" placeholder="เช่น สมหญิง (ร้านสาขาบางนา)" autocomplete="name"></label>
    <div class="row" style="margin:12px 0 0"><button data-act="closeDlg">${pubName() ? 'ยกเลิก' : 'ดูอย่างเดียว'}</button><button class="primary" data-act="pubNameSave" ${pend ? `data-id="${pend}"` : ''}>บันทึกชื่อ</button></div>`);
  setTimeout(() => $('#pubNm')?.focus(), 50);
}
const pubFHtml = () => { const all = state.acts.length, ok = state.acts.filter(a => a.checked_by).length;
  return [['', 'ทั้งหมด', all], ['no', 'ยังไม่ยืนยัน', all - ok], ['ok', 'ยืนยันแล้ว', ok]].map(([k, t, n]) => `<button class="rchip ${(state.pubF || '') === k ? 'on' : ''}" data-act="pubF" data-f="${k}">${t} ${num(n)}</button>`).join(''); };
async function pubCheck(id) {
  const a = state.acts.find(x => x.id === +id); if (!a) return;
  const name = pubName(); if (!name) return pubNameDlg(id);
  const on = !a.checked_by;
  if (!on && a.checked_by !== name && !confirm(`รายการนี้ ${a.checked_by} ยืนยันการ Act ไว้แล้ว — ยกเลิกการยืนยัน?`)) return;
  const old = [a.checked_by, a.checked_at]; a.checked_by = on ? name : null; a.checked_at = on ? new Date().toISOString() : null; renderActs();
  try {
    const { data, error } = await sb.rpc('act_public_check', { p_token: shareToken, p_id: a.id, p_checked: on, p_name: name });
    if (error) throw error; a.checked_by = data.checked_by; a.checked_at = data.checked_at; renderActs();
  } catch (e) { [a.checked_by, a.checked_at] = old; renderActs(); toast(errMsg(e), true); }
}
function renderPublic() {
  applyXmas();
  document.body.classList.add('noauth', 'public');
  const p = state.pub;
  $('#app').innerHTML = !p ? '<p class="muted center" style="margin-top:40px">กำลังโหลด...</p>'
    : !p.ok ? `<div class="empty" style="margin-top:24px"><i>🔒</i><b>ลิงก์นี้ปิดใช้งานแล้ว หรือไม่ถูกต้อง</b><span>${p.err ? esc(p.err) : 'ขอลิงก์ใหม่จากผู้ดูแล'}</span></div>`
    : `<div class="news-hero"><img class="hero-mk" src="lemonit-icon.png" alt="Lemon iT"><div style="flex:1;position:relative;z-index:1"><small>${ORG ? esc(ORG) + ' · ' : ''}ดู + ติ๊กยืนยันการ Act</small><b>สถานะ Activate${p.name && p.name !== 'ทุกยี่ห้อ' ? ' · ' + esc(p.name) : ''}</b><small style="color:#d9d3cc;letter-spacing:0">อัปเดต ${fmt(p.at)}</small></div><button class="pub-ref" data-act="pubRefresh" aria-label="โหลดใหม่">🔄</button></div>
      <div class="stats" id="actCount">${actStatsHtml()}</div>
      <section class="card" style="padding:14px 12px"><h2>รายการ IMEI</h2>
        <div class="chk-me">${pubName() ? `ผู้ยืนยัน: <b>${esc(pubName())}</b>` : 'ยังไม่ได้ใส่ชื่อผู้ยืนยัน'}<button class="ghost" data-act="pubNameDlg">${pubName() ? '✎ เปลี่ยนชื่อ' : '＋ ใส่ชื่อ'}</button></div>
        <div class="rchips" id="pubF" style="margin:0 0 10px">${pubFHtml()}</div>
        <div class="row" style="margin:0 0 10px;flex-wrap:nowrap"><input data-bind="actQ" placeholder="🔍 ค้นหา รุ่น / IMEI / สี / ผู้ลงข้อมูล" value="${esc(state.actQ)}" style="margin:0;flex:1"><button data-act="actExport" style="flex:0 0 auto">⬇️ Excel</button></div>
        <div id="actList">${pubRowsHtml()}</div></section>`;
}
// ตารางแบบแถวเดียว: รุ่น · IMEI · วันที่ · สี · สถานะ · ผู้ลงข้อมูล — ใหม่อยู่บน เก่าอยู่ล่าง
function pubRowsHtml() {
  const q = state.actQ.trim().toLowerCase();
  const f = state.pubF || '';
  const list = state.acts.filter(a => (!state.actM || a.model === state.actM) && (!f || (f === 'ok') === !!a.checked_by) && (!q || [a.imei, a.model, a.color, a.by_name, a.checked_by].some(x => String(x || '').toLowerCase().includes(q))))
    .sort((a, b) => new Date(b.activated_at) - new Date(a.activated_at));
  const pf = $('#pubF'); if (pf) pf.innerHTML = pubFHtml();
  if (!list.length) return '<p class="muted center" style="margin:6px 0">ไม่พบรายการ</p>';
  const shown = list.slice(0, 2000);
  return `<p class="hint" style="margin:0 0 6px">${num(list.length)} รายการ${state.actM ? ` · รุ่น ${esc(state.actM)}` : ''} · ใหม่สุดอยู่บน</p>
  <div class="pub-wrap"><table class="pub-tbl"><thead><tr><th>#</th><th class="ck">ยืนยัน<br>Act</th><th>รุ่น</th><th>IMEI</th><th>วันที่</th><th>สี</th><th>สถานะ</th><th>ผู้ลงข้อมูล</th></tr></thead><tbody>
  ${shown.map((a, i) => `<tr class="${a.checked_by ? 'chk' : ''}"><td class="n">${list.length - i}</td><td class="ck"><button class="ckb ${a.checked_by ? 'on' : ''}" data-act="pubCheck" data-id="${a.id}" aria-pressed="${!!a.checked_by}" aria-label="${a.checked_by ? 'ยืนยันการ Act แล้ว โดย ' + esc(a.checked_by) : 'ติ๊กเพื่อยืนยันการ Act'}">${a.checked_by ? '✓' : ''}</button>${a.checked_by ? `<small>${esc(a.checked_by)}<br>${new Date(a.checked_at).toLocaleDateString('th-TH', { day: '2-digit', month: '2-digit' })}</small>` : ''}</td><td>${esc(a.model)}</td><td class="code">${esc(a.imei)}</td><td class="dt">${new Date(a.activated_at).toLocaleDateString('th-TH', { day: '2-digit', month: '2-digit', year: '2-digit' })}<small>${new Date(a.activated_at).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })}</small></td><td>${esc(a.color)}</td><td><span class="st">✓<span class="st-t"> Activated</span></span></td><td>${esc(a.by_name || '-')}</td></tr>`).join('')}
  </tbody></table></div><p class="pub-swipe">เลื่อนตารางไปทางซ้ายเพื่อดู สี · สถานะ · ผู้ลงข้อมูล →</p><button class="primary big pub-xl" data-act="actExport">⬇️ โหลด Excel ตามตารางนี้ (${num(list.length)} รายการ)</button>${list.length > shown.length ? `<p class="hint center">แสดง ${num(shown.length)} รายการล่าสุด — ค้นหาหรือโหลด Excel เพื่อดูทั้งหมด</p>` : ''}`;
}

/* ประวัติเอกสาร */
const docDev = d => d.document_items.filter(i => i.imei), docItm = d => d.document_items.filter(i => !i.imei);
const docSummary = d => { const dv = docDev(d), n = dv.length, f = dv[0], it = docItm(d); return [n ? `${esc(f.model ? f.model + ' · ' : '')}${esc(f.imei)}${n > 1 ? ` และอีก ${n - 1} เครื่อง` : ''}` : '', ...it.map(i => `🪑 ${esc(i.model)} ×${num(i.qty)}`)].filter(Boolean).join(' · ') + (d.sold?.length ? `${n ? ' · ' : ''}ขาย ${d.sold.length} เครื่อง` : ''); };
function historyListHtml() {
  const q = state.hq.trim().toLowerCase(), t = state.ht;
  const list = state.docs.filter(d => (!t || d.type === t) && (!q || [d.doc_no, d.req_no, d.person, d.dept, d.purpose, d.note, ...d.document_items.flatMap(i => [i.imei, i.model])].some(x => String(x || '').toLowerCase().includes(q))));
  const html = list.length ? list.map(d => {
    let st = '';
    if (d.type === 'ISSUE') { const n = docDev(d).filter(i => state.openMap.get(i.imei)?.issue_doc === d.doc_no).length + state.iopen.filter(l => l.issue_doc === d.doc_no).reduce((a, l) => a + ilRem(l), 0); st = `<span class="badge ${n ? 'warn' : 'ok'}">${n ? 'ค้าง ' + n : 'คืนครบ'}</span>`; }
    return `<div class="card item doc t-${d.type}" data-act="viewDoc" data-no="${esc(d.doc_no)}"><div class="line" style="border:0;padding:0"><div class="grow">
      <span class="badge ${DOC_CLS[d.type]}">${DOC_T[d.type]}</span> <b class="code">${esc(d.doc_no)}</b>
      <small>${fmt(d.created_at)} · ${esc(d.person || '-')}${d.dept ? ' · ' + esc(d.dept) : ''}</small><small>${docSummary(d)}</small></div>${st}</div></div>`;
  }).join('') : '<div class="empty"><i>🧾</i><b>ยังไม่มีเอกสาร</b></div>';
  return html + (state.docs.length >= state.docsLimit ? '<button data-act="moreDocs" style="width:100%">โหลดเพิ่ม</button>' : '');
}
const renderHistoryList = () => { const e = $('#histList'); if (e) e.innerHTML = historyListHtml(); };
function viewHistory() {
  return errBanner() + `<div class="row"><input data-bind="hq" placeholder="ค้นหา เลขที่เอกสาร / ผู้เบิก / IMEI" value="${esc(state.hq)}">
    <select data-bind="ht"><option value="">ทั้งหมด</option>${Object.entries(DOC_T).map(([k, v]) => `<option value="${k}" ${state.ht === k ? 'selected' : ''}>${v}</option>`).join('')}</select></div>
    <div id="histList">${historyListHtml()}</div>`;
}

/* ---------- ธีมคริสต์มาส (อัตโนมัติ 1 ธ.ค. – 6 ม.ค. · ปิด/เปิดเองได้ในตั้งค่า · เก็บในเครื่องนี้) ---------- */
const xmasSeason = () => { const d = new Date(), m = d.getMonth() + 1; return m === 12 || (m === 1 && d.getDate() <= 6); };
const xmasPref = () => { try { return localStorage.getItem('xmas') || 'auto'; } catch { return state.xmasMem || 'auto'; } };
const xmasOn = () => { const p = xmasPref(); return p === 'on' || (p === 'auto' && xmasSeason()); };
function applyXmas() {
  const on = xmasOn(); document.body.classList.toggle('xmas', on);
  let s = document.getElementById('snow');
  if (on && !s) {
    s = document.createElement('div'); s.id = 'snow'; s.setAttribute('aria-hidden', 'true');
    s.innerHTML = Array.from({ length: 26 }, (_, i) => `<i style="left:${(i * 37 + 5) % 100}%;animation-delay:-${(i * 7) % 15}s;animation-duration:${11 + (i * 13) % 9}s;font-size:${9 + (i * 5) % 10}px;opacity:${(.35 + ((i * 3) % 5) / 10).toFixed(2)}">${i % 3 ? '❄' : '•'}</i>`).join('');
    document.body.appendChild(s);
  } else if (!on && s) s.remove();
}
function viewSettings() {
  const xp = xmasPref();
  return errBanner() + `<section class="card xmas-set"><h2>ธีม 🎄</h2><p class="hint" style="margin:0 0 8px">ธีมคริสต์มาส: หิมะ + ไฟประดับ (เปิดอัตโนมัติ 1 ธ.ค. – 6 ม.ค.) · ตั้งค่าเฉพาะเครื่องนี้</p>
    <div class="seg seg3">${[['auto', 'อัตโนมัติ'], ['on', 'เปิด'], ['off', 'ปิด']].map(([k, t]) => `<button data-act="xmasSet" data-v="${k}" class="${xp === k ? 'on' : ''}">${t}</button>`).join('')}</div></section>
  <section class="card"><h2>ผู้ใช้งาน</h2>
    <p class="muted" style="margin-bottom:8px">ID <b class="code">${esc(state.me.username || showId(state.session?.user?.email) || '-')}</b> · สิทธิ์ ${PERM_T.filter(([k]) => P()[k]).map(([, t]) => `<span class="badge ${t === 'ผู้ดูแล' ? 'warn' : ''}">${t}</span>`).join(' ') || '<span class="badge err">ไม่มีสิทธิ์</span>'}</p>
    <div class="row" style="margin:0"><label style="margin:0">ชื่อ-นามสกุล<input id="meName" value="${esc(state.me.name)}"></label><label style="margin:0">แผนก / งาน<input id="meDept" value="${esc(state.me.dept)}"></label></div>
    <button data-act="saveMe" style="width:100%;margin:10px 0">บันทึกชื่อ/แผนก</button>
    ${isIssuer() ? `<label>ชื่อผู้บันทึกบนเอกสาร (ถ้าเว้นว่างใช้ชื่อด้านบน)<input data-bind="operator" value="${esc(state.operator)}"></label>` : ''}
    <details style="margin-bottom:10px"><summary class="muted" style="cursor:pointer">เปลี่ยนรหัสผ่าน</summary>
      <div class="row" style="margin:6px 0 0"><input id="myPw" type="password" autocomplete="new-password" placeholder="รหัสผ่านใหม่ (≥ 6 ตัว)" style="margin:0"><button data-act="myPw" style="flex:0 0 auto">บันทึก</button></div></details>
    <button class="danger" data-act="logout" style="width:100%">ออกจากระบบ</button></section>
  ${isAdmin() ? `<section class="card"><h2>เพิ่มผู้ใช้</h2>
    <div class="row" style="margin:0"><label style="margin:0">ID ผู้ใช้<input id="nuId" autocapitalize="none" spellcheck="false" placeholder="เช่น somchai"></label><label style="margin:0">ชื่อ-นามสกุล<input id="nuName"></label></div>
    <div class="row" style="margin:8px 0 0"><label style="margin:0">รหัสผ่าน (≥ 6 ตัว)<input id="nuPw" type="text" autocomplete="off"></label></div>
    <p class="hint" style="margin:10px 0 6px">สิทธิ์ (ติ๊กได้หลายอย่าง)</p>
    <div class="perm-ticks" id="nuPerms">${PERM_T.map(([k, t]) => `<label class="ptick"><input type="checkbox" data-nup="${k}" ${k === 'request' ? 'checked' : ''}><span>${t}</span></label>`).join('')}</div>
    <button class="primary big" data-act="addUser">＋ เพิ่มผู้ใช้</button>
    <label class="chk" style="margin:12px 0 0"><input type="checkbox" id="allowSignup" ${state.signupOpen ? 'checked' : ''}> ให้ผู้ใช้กด “สมัครใช้งาน” เองได้ที่หน้าเข้าสู่ระบบ</label></section>
  <section class="card"><h2>สิทธิ์ผู้ใช้</h2>
    <small style="margin-bottom:8px">แตะเพื่อเปิด/ปิดสิทธิ์ (บันทึกทันที) · <b>เบิก</b> ขอเบิก · <b>จ่าย</b> จ่าย/รับคืน/สต็อก/บิลผิด และบันทึก Activate · <b>ดู Activate</b> ดูรายการ Activate อย่างเดียว · <b>ดูบิลผิด</b> ดู Dashboard/รายการบิลผิด + โหลด Excel (แก้ไม่ได้) · <b>ติดตามหนี้สิน</b> ลูกหนี้ผ่อน / รับชำระ / นำเข้า Excel · <b>ผู้ดูแล</b> จัดการผู้ใช้/ตั้งค่า/ลิงก์แชร์ · คนที่สมัครเองได้ “เบิก”</small>
    <div id="users"><p class="muted">กำลังโหลด...</p></div></section>
  <section class="card"><h2>ข้อมูล</h2>
    <p class="muted">ข้อมูลเก็บบน Supabase ใช้ร่วมกันทุกเครื่อง/ทุกคน (ต้องออนไลน์)</p>
    <div class="row"><button data-act="reload">🔄 โหลดข้อมูลใหม่</button><button data-act="exportCsv">⬇️ ส่งออก CSV</button></div></section>` : ''}
  <section class="card danger-zone"><h2>ล้างข้อมูล</h2>
    <button data-act="clearLocal" style="width:100%">🧹 ล้างข้อมูลในเครื่องนี้</button>
    <small style="margin:4px 0 ${isAdmin() ? '12px' : '0'}">ลบร่างที่ยังไม่ยืนยันและแคชของแอปในเครื่องนี้ แล้วโหลดแอปใหม่ (ข้อมูลในระบบไม่หาย) — ใช้เมื่อแอปค้างหรือไม่อัปเดต</small>
    ${isAdmin() ? `<button class="danger" data-act="resetDlg" data-scope="tx" style="width:100%">ล้างประวัติทั้งหมดในระบบ</button>
    <small style="margin:4px 0 12px">ลบคำขอ ใบจ่าย ใบคืน รายการเครื่องค้าง และประวัติสต็อก — <b>เก็บรุ่นและยอดสต็อกไว้</b></small>
    <button class="danger" data-act="resetDlg" data-scope="all" style="width:100%">ล้างทั้งหมด รวมรุ่นและสต็อก</button>
    <small style="margin-top:4px">เริ่มใหม่หมด (บัญชีผู้ใช้และสิทธิ์ยังอยู่)</small>` : ''}</section>
  <section class="card"><h2>วิธีใช้</h2><p class="muted">${isIssuer()
    ? '1) เมนู “สต็อก” เพิ่มรุ่น และใส่จำนวนที่มี (รับเข้า/ตรวจนับ)<br>2) เมนู “คำขอ” เปิดคำขอที่รอจ่าย → กด “จ่าย” → สแกน IMEI ทีละเครื่อง → ยืนยัน (สต็อกลดอัตโนมัติ)<br>3) เมนู “รับคืน” สแกนเครื่องที่คืน (สต็อกเพิ่มอัตโนมัติ)<br>4) พิมพ์ใบขอเบิก/ใบจ่าย/ใบคืนได้จากหน้ารายละเอียด'
    : '1) เมนู “ขอเบิก” กรอกชื่อ → เลือกรุ่นและจำนวน → ส่งคำขอ<br>2) เมนู “คำขอของฉัน” ติดตามสถานะ เมื่อจ่ายแล้วจะเห็นเลข IMEI ของเครื่องที่ได้รับ'}
    <br>· กล้องต้องใช้ผ่าน HTTPS · ติดตั้งเป็นแอปได้จากเมนูเบราว์เซอร์ “เพิ่มไปยังหน้าจอหลัก”</p></section>
  <p class="muted center" style="font-size:12.5px">เวอร์ชัน ${APP_VER}</p>`;
}
async function loadUsersInto() {
  const box = $('#users'); if (!box) return;
  const { data, error } = await sb.from('profiles').select('user_id,email,role,username,name,can_request,can_issue,can_act,can_actview,can_billview,can_debt,is_admin').order('created_at');
  if (error) { box.innerHTML = `<p class="badge err">${esc(errMsg(error))}</p>`; return; }
  const me = state.session.user.id;
  box.innerHTML = data.map(u => `<div class="line"><div class="grow"><b>${esc(u.name || u.username || showId(u.email) || '-')}</b><small><span class="code">${esc(u.username || showId(u.email))}</span>${u.user_id === me ? ' · คุณ' : ''}</small></div>
    ${u.user_id === me ? '' : `<button class="ghost" data-act="resetPw" data-u="${u.user_id}" data-n="${esc(u.username || showId(u.email))}" title="ตั้งรหัสผ่านใหม่" style="padding:6px">🔑</button>`}
    </div><div class="perm-ticks sm" data-pu="${u.user_id}">${PERM_T.map(([k, t]) => { const col = { request: 'can_request', issue: 'can_issue', act: 'can_act', actview: 'can_actview', billview: 'can_billview', debt: 'can_debt', admin: 'is_admin' }[k];
      return `<label class="ptick"><input type="checkbox" data-perm="${k}" ${u[col] ? 'checked' : ''} ${u.user_id === me && k === 'admin' ? 'disabled' : ''}><span>${t}</span></label>`; }).join('')}</div>`).join('');
}

/* ---------- ประกาศ ---------- */
const ANN_K = { new: ['🆕', 'เครื่องเข้าใหม่'], info: ['📢', 'ข่าวสาร'], urgent: ['⚠️', 'ด่วน'] };
const todayISO = () => new Date().toLocaleDateString('sv-SE'); // YYYY-MM-DD ตามเวลาเครื่อง
const annVisible = a => a.active && (!a.show_until || a.show_until >= todayISO());
const annShown = () => state.anns.filter(annVisible);
function etaText(eta) {
  if (!eta) return '';
  const d = Math.round((new Date(eta + 'T00:00:00') - new Date(todayISO() + 'T00:00:00')) / 864e5);
  return d > 1 ? `อีก ${d} วัน` : d === 1 ? 'พรุ่งนี้' : d === 0 ? 'เข้าวันนี้' : 'มาถึงแล้ว';
}
const dateTH = iso => iso ? new Date(iso + 'T00:00:00').toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: '2-digit' }) : '';
const SEEN_KEY = 'ann-seen';
const annUnseen = () => { let t = ''; try { t = localStorage.getItem(SEEN_KEY) || ''; } catch { } return annShown().filter(a => a.updated_at > t).length; };
const markAnnSeen = () => { const m = annShown().reduce((x, a) => a.updated_at > x ? a.updated_at : x, ''); if (m) try { localStorage.setItem(SEEN_KEY, m); } catch { } };
// แถบตัวหนังสือวิ่งใต้หัวแอป (แตะเพื่อเปิดหน้าประกาศ)
let tickerSig = '';
function renderTicker() {
  const el = $('#ticker'); if (!el) return;
  const list = state.session ? annShown() : [];
  const sig = list.map(a => a.id + a.updated_at).join();
  if (sig === tickerSig) return; tickerSig = sig;
  if (!list.length) { el.hidden = true; el.innerHTML = ''; return; }
  const items = list.map(a => `<span class="tk-item k-${a.kind}"><b>${ANN_K[a.kind][0]} ${esc(a.title)}</b>${a.eta ? `<em>${etaText(a.eta)} · ${dateTH(a.eta)}</em>` : ''}</span>`).join('<span class="tk-sep">◆</span>');
  const len = list.reduce((n, a) => n + a.title.length + 20, 0);
  el.innerHTML = `<div class="tk-label">ประกาศ</div><div class="tk-win"><div class="tk-track" style="--dur:${Math.max(14, Math.round(len * 0.32))}s">${items}<span class="tk-sep">◆</span>${items}<span class="tk-sep">◆</span></div></div>`;
  el.hidden = false;
}
function annImgsHtml(id) {
  const im = state.annImgs.get(id) || []; if (!im.length) return '';
  return `<div class="ann-imgs n${Math.min(im.length, 3)}">${im.map((r, i) => `<button class="ann-img" data-act="annImgView" data-a="${id}" data-i="${i}" aria-label="ดูรูปที่ ${i + 1}"><img src="${r.data}" alt="" loading="lazy">${i === 2 && im.length > 3 ? `<span>+${im.length - 3}</span>` : ''}</button>`).slice(0, 3).join('')}</div>`;
}
function annImgDlg(id, i) { imgViewer(state.annImgs.get(+id) || [], +i, 'annImgView', 'a', id); }
function annCardHtml(a) {
  const [ic, kt] = ANN_K[a.kind] || ANN_K.info, vis = annVisible(a);
  const body = esc(a.body).replace(/\n/g, '<br>');
  return `<article class="ann k-${a.kind} ${vis ? '' : 'off'}">
    <div class="ann-top"><span class="ann-kind">${ic} ${kt}</span>${a.pinned ? '<span class="ann-pin">📌 ปักหมุด</span>' : ''}${!vis ? `<span class="ann-off">${a.active ? 'หมดเวลาแสดง' : 'ซ่อนอยู่'}</span>` : ''}</div>
    <h3>${esc(a.title)}</h3>
    ${a.eta ? `<div class="ann-eta"><b>${etaText(a.eta)}</b><span>คาดว่าเข้า ${dateTH(a.eta)}</span></div>` : ''}
    ${body ? `<p>${body}</p>` : ''}
    ${annImgsHtml(a.id)}
    <footer>${esc(a.by_name || '')}${a.by_name ? ' · ' : ''}${fmt(a.updated_at)}${a.show_until ? ` · แสดงถึง ${dateTH(a.show_until)}` : ''}</footer>
    ${isIssuer() ? `<div class="row" style="margin:10px 0 0"><button data-act="annEdit" data-id="${a.id}">✎ แก้ไข</button><button data-act="annToggle" data-id="${a.id}">${a.active ? '🙈 ซ่อน' : '👁 แสดง'}</button><button class="danger" data-act="annDel" data-id="${a.id}">ลบ</button></div>` : ''}
  </article>`;
}
// รูปที่กำลังแก้: keep = รูปเดิมที่ยังเก็บไว้ · add = รูปใหม่ (data URL) · del = id รูปเดิมที่จะลบ
const annDraftInit = a => { state.annDraft = { keep: (a ? state.annImgs.get(a.id) || [] : []).map(r => ({ id: r.id, data: r.data })), add: [], del: [] }; };
function annImgEdHtml() {
  const d = state.annDraft || { keep: [], add: [] }, all = [...d.keep.map(r => ({ src: r.data, k: 'k' + r.id })), ...d.add.map((src, i) => ({ src, k: 'n' + i }))];
  return `<div class="ann-thumbs">${all.map(x => `<div class="ann-th"><img src="${x.src}" alt=""><button class="ghost" data-act="annImgRm" data-k="${x.k}" aria-label="เอารูปออก">✕</button></div>`).join('')}
    ${all.length < 6 ? `<label class="ann-th add" aria-label="เพิ่มรูป"><input type="file" id="anFiles" accept="image/*" multiple hidden><span>📷<br>เพิ่มรูป</span></label><button class="ann-th add" data-act="pasteImg" aria-label="วางรูปที่ copy ไว้"><span>📋<br>วางรูป</span></button>` : ''}</div>`;
}
function annFormHtml() {
  const e = state.annEdit, a = e && e !== 'new' ? state.anns.find(x => x.id === e) : null;
  if (!e) return `<button class="primary big" data-act="annNew" style="margin:0 0 14px">＋ เขียนประกาศใหม่</button>`;
  return `<section class="card ann-form"><h2>${a ? 'แก้ไขประกาศ' : 'เขียนประกาศใหม่'}</h2>
    <label>ประเภท<div class="seg" style="margin:4px 0 0">${Object.entries(ANN_K).map(([k, [ic, t]]) => `<button data-act="annKind" data-k="${k}" class="${(a?.kind || state.annKind || 'new') === k ? 'on' : ''}">${ic} ${t}</button>`).join('')}</div></label>
    <label>หัวข้อ * <small style="display:inline">(แสดงในแถบตัวหนังสือวิ่ง)</small><input id="anTitle" value="${esc(a?.title || '')}" placeholder="เช่น iPhone 17 Pro Max เข้า 20 เครื่อง"></label>
    <label>รายละเอียด<textarea id="anBody" rows="4" style="font-family:var(--f);font-size:15px" placeholder="รุ่น / สี / ความจุ / จำนวน / วิธีขอเบิก ...">${esc(a?.body || '')}</textarea></label>
    <div class="row" style="margin:0"><label style="margin:0">วันที่คาดว่าเข้า<input id="anEta" type="date" value="${a?.eta || ''}"></label><label style="margin:0">แสดงถึงวันที่<input id="anUntil" type="date" value="${a?.show_until || ''}"></label></div>
    <label style="margin-top:10px">รูปภาพ <small style="display:inline">(สูงสุด 6 รูป · ย่อรูปอัตโนมัติ · copy รูปแล้วกด 📋 วางรูป หรือ Ctrl+V ได้)</small></label>
    <div id="annImgEd">${annImgEdHtml()}</div>
    <label class="chk" style="margin-top:10px"><input type="checkbox" id="anPin" ${a?.pinned ? 'checked' : ''}> 📌 ปักหมุดไว้บนสุด</label>
    <div class="row" style="margin:12px 0 0"><button data-act="annCancel">ยกเลิก</button><button class="primary" data-act="annSave">${a ? 'บันทึก' : 'ประกาศ'}</button></div></section>`;
}
function viewNews() {
  markAnnSeen();
  if (!state.annImgsAt || Date.now() - state.annImgsAt > 60000) { state.annImgsAt = Date.now(); loadAnnImgs().then(() => { if (state.view === 'news' && !state.annEdit) render(); }); }
  const list = isIssuer() ? state.anns : annShown();
  return errBanner() + `<div class="news-hero"><div><small>ประกาศ</small><b>เครื่องเข้าใหม่ &amp; ข่าวสาร</b></div><span>${annShown().length}</span></div>
    ${isIssuer() ? annFormHtml() : ''}
    ${list.length ? list.map(annCardHtml).join('') : '<div class="empty"><i>📢</i><b>ยังไม่มีประกาศ</b><span>ประกาศเครื่องเข้าใหม่จะแสดงที่นี่</span></div>'}`;
}

/* ---------- v5.0 บิลที่ไม่ถูกต้อง (ผู้จ่ายเบิก) ---------- */
async function loadBills() {
  const [b, c] = await Promise.all([
    fetchAll((x, y) => sb.from('bad_bills').select('*').order('bill_date', { ascending: false }).order('id', { ascending: false }).range(x, y)),
    sb.rpc('bill_cats')]);
  state.bills = b; state.billCats = c.data || [];
}
async function loadBillImgs(ids) {
  const need = ids.filter(id => !state.billImgs.has(id)); if (!need.length) return false;
  const { data, error } = await sb.from('bill_images').select('id, bill_id, pos, data').in('bill_id', need).order('bill_id').order('pos').order('id');
  if (error) return false;
  need.forEach(id => state.billImgs.set(id, []));
  data.forEach(r => state.billImgs.get(r.bill_id).push(r));
  return true;
}
const isoAdd = (iso, n) => { const d = new Date(iso + 'T00:00:00'); d.setDate(d.getDate() + n); return d.toLocaleDateString('sv-SE'); };
const BILL_R = [['7', '7 วัน'], ['30', '30 วัน'], ['month', 'เดือนนี้'], ['90', '3 เดือน'], ['all', 'ทั้งหมด'], ['custom', 'กำหนดเอง']];
function billSpan() {
  const t = todayISO(), r = state.billRange;
  if (r === 'all') return [state.bills?.length ? state.bills[state.bills.length - 1].bill_date : t, t];
  if (r === 'month') return [t.slice(0, 8) + '01', t];
  if (r === 'custom') { const a = state.billFrom || isoAdd(t, -29), b = state.billTo || t; return a <= b ? [a, b] : [b, a]; }
  return [isoAdd(t, -(+r - 1)), t];
}
const billInSpan = () => { const [a, b] = billSpan(); return (state.bills || []).filter(x => x.bill_date >= a && x.bill_date <= b); };
const billFiltered = () => { const f = state.billF; return billInSpan().filter(x => (!f.cat || x.category === f.cat) && (!f.sales || x.sales === f.sales) && (!f.day || x.bill_date === f.day)); };
const countBy = (rows, k) => { const m = new Map(); rows.forEach(r => m.set(r[k], (m.get(r[k]) || 0) + 1)); return [...m].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0]), 'th')); };
const dDay = iso => new Date(iso + 'T00:00:00').toLocaleDateString('th-TH', { day: 'numeric', month: 'short' });
function barsHtml(rows, key, total) {
  if (!rows.length) return '<p class="muted">ไม่มีข้อมูลในช่วงนี้</p>';
  const max = rows[0][1];
  return `<div class="hbars">${rows.map(([k, n]) => `<button class="hbar ${state.billF[key] === k ? 'on' : ''}" data-act="billPick" data-k="${key}" data-v="${esc(k)}" title="${esc(k)}: ${n} บิล">
    <span class="hb-l">${esc(k)}</span><span class="hb-t"><i style="width:${Math.max(3, n / max * 100)}%"></i></span><span class="hb-n">${n}<small>${Math.round(n / total * 100)}%</small></span></button>`).join('')}</div>`;
}
function dayChartHtml(rows) {
  const [a, b] = billSpan(), days = Math.round((new Date(b) - new Date(a)) / 864e5) + 1, byMonth = days > 92;
  const m = new Map(); rows.forEach(r => { const k = byMonth ? r.bill_date.slice(0, 7) : r.bill_date; m.set(k, (m.get(k) || 0) + 1); });
  const keys = []; if (byMonth) { for (let d = a.slice(0, 7); d <= b.slice(0, 7);) { keys.push(d); const [y, mo] = d.split('-').map(Number); d = mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`; } }
  else for (let d = a; d <= b; d = isoAdd(d, 1)) keys.push(d);
  const max = Math.max(1, ...m.values()), lab = k => byMonth ? new Date(k + '-01T00:00:00').toLocaleDateString('th-TH', { month: 'short', year: '2-digit' }) : dDay(k);
  const every = Math.ceil(keys.length / 8);
  return `<p class="hint" style="margin:0 0 6px">${byMonth ? 'รายเดือน' : 'รายวัน'} · แตะแท่งเพื่อดูบิลของ${byMonth ? 'เดือน' : 'วัน'}นั้น · สูงสุด ${max} บิล/${byMonth ? 'เดือน' : 'วัน'}</p>
  <div class="vbars" style="--n:${keys.length}">${keys.map((k, i) => { const n = m.get(k) || 0;
    return `<button class="vbar ${state.billF.day === k ? 'on' : ''} ${n ? '' : 'z'}" ${n && !byMonth ? `data-act="billPick" data-k="day" data-v="${k}"` : n ? `data-act="billMonth" data-v="${k}"` : 'disabled'} title="${lab(k)}: ${n} บิล" aria-label="${lab(k)} ${n} บิล">
      ${n ? `<em>${n}</em>` : ''}<i style="height:${n ? Math.max(4, n / max * 86) : 0}%"></i><span>${(keys.length - 1 - i) % every === 0 ? lab(k) : ''}</span></button>`; }).join('')}</div>`;
}
function billCardHtml(b) {
  const im = state.billImgs.get(b.id) || [];
  return `<article class="bill">
    <div class="bill-top"><span class="bill-cat">${esc(b.category)}</span><span class="bill-date">📅 ${dateTH(b.bill_date)}</span></div>
    <h3>${esc(b.sales)}${b.bill_no ? ` <small class="code">#${esc(b.bill_no)}</small>` : ''}</h3>
    ${b.reason ? `<p>${esc(b.reason).replace(/\n/g, '<br>')}</p>` : ''}
    ${im.length ? `<div class="ann-imgs n${Math.min(im.length, 3)}">${im.map((r, i) => `<button class="ann-img" data-act="billImgView" data-b="${b.id}" data-i="${i}" aria-label="ดูรูปที่ ${i + 1}"><img src="${r.data}" alt="" loading="lazy">${i === 2 && im.length > 3 ? `<span>+${im.length - 3}</span>` : ''}</button>`).slice(0, 3).join('')}</div>` : ''}
    <footer>${esc(b.by_name || '')}${b.by_name ? ' · ' : ''}บันทึก ${fmt(b.created_at)}</footer>
    ${isIssuer() ? `<div class="row" style="margin:10px 0 0"><button data-act="billEdit" data-id="${b.id}">✎ แก้ไข</button><button class="danger" data-act="billDel" data-id="${b.id}">🗑 ลบ</button></div>` : ''}
  </article>`;
}
function billImgDlg(id, i) { imgViewer(state.billImgs.get(+id) || [], +i, 'billImgView', 'b', id); }
function billImgEdHtml() {
  const d = state.billDraft || { keep: [], add: [] }, all = [...d.keep.map(r => ({ src: r.data, k: 'k' + r.id })), ...d.add.map((src, i) => ({ src, k: 'n' + i }))];
  return `<div class="ann-thumbs">${all.map(x => `<div class="ann-th"><img src="${x.src}" alt=""><button class="ghost" data-act="billImgRm" data-k="${x.k}" aria-label="เอารูปออก">✕</button></div>`).join('')}
    ${all.length < 6 ? `<label class="ann-th add" aria-label="เพิ่มรูป"><input type="file" id="billFiles" accept="image/*" multiple hidden><span>📷<br>เพิ่มรูป</span></label><button class="ann-th add" data-act="pasteImg" aria-label="วางรูปที่ copy ไว้"><span>📋<br>วางรูป</span></button>` : ''}</div>`;
}
function billFormHtml() {
  const e = state.billEdit, b = e && e !== 'new' ? state.bills.find(x => x.id === e) : null;
  const sales = [...new Set((state.bills || []).map(x => x.sales))].sort((x, y) => x.localeCompare(y, 'th'));
  const cats = state.billCats.includes(b?.category) || !b ? state.billCats : [...state.billCats, b.category];
  return `<section class="card bill-form"><h2>${b ? 'แก้ไขบิลที่ไม่ถูกต้อง' : 'บันทึกบิลที่ไม่ถูกต้อง'}</h2>
    <div class="row" style="margin:0"><label style="margin:0">วันที่บิล *<input id="biDate" type="date" max="${todayISO()}" value="${b?.bill_date || todayISO()}"></label>
      <label style="margin:0">เลขที่บิล <small style="display:inline">(ถ้ามี)</small><input id="biNo" value="${esc(b?.bill_no || '')}" autocapitalize="characters"></label></div>
    <label>ชื่อเซลล์ *<input id="biSales" list="biSalesL" value="${esc(b?.sales || '')}" placeholder="พิมพ์หรือเลือกชื่อที่เคยลง"><datalist id="biSalesL">${sales.map(x => `<option value="${esc(x)}">`).join('')}</datalist></label>
    <label>ผิดเนื่องจาก *</label>
    <div class="bill-cats">${cats.map(c => `<label class="ptick"><input type="radio" name="biCat" value="${esc(c)}" ${(b?.category || '') === c ? 'checked' : ''}><span>${esc(c)}</span></label>`).join('')}</div>
    <label style="margin-top:10px">รายละเอียด / เพราะอะไร <small style="display:inline">(หัวข้อ “อื่นๆ” ต้องใส่)</small><textarea id="biReason" rows="3" style="font-family:var(--f);font-size:15px" placeholder="เช่น ไม่มีสำเนาบัตรประชาชน, ลูกค้าไม่ได้เซ็นหน้า 2">${esc(b?.reason || '')}</textarea></label>
    <label style="margin-top:10px">รูปบิล <small style="display:inline">(สูงสุด 6 รูป · ย่อรูปอัตโนมัติ · copy รูปแล้วกด 📋 วางรูป หรือ Ctrl+V ได้)</small></label>
    <div id="billImgEd">${billImgEdHtml()}</div>
    <div class="row" style="margin:12px 0 0"><button data-act="billCancel">ยกเลิก</button><button class="primary" data-act="billSave">บันทึก</button></div></section>`;
}
function billCatsDlg() {
  showDialog(`<h2>หัวข้อความผิด</h2><p class="hint">หนึ่งบรรทัดต่อหนึ่งหัวข้อ เรียงตามลำดับที่ต้องการให้แสดง · บิลเก่าที่ใช้หัวข้อที่ลบไปยังอยู่ครบ</p>
    <textarea id="billCatsTx" rows="8" style="font-family:var(--f);font-size:15px">${esc(state.billCats.join('\n'))}</textarea>
    <div class="row" style="margin:10px 0 0"><button data-act="closeDlg">ยกเลิก</button><button class="primary" data-act="billCatsSave">บันทึกหัวข้อ</button></div>`);
}
function viewBills() {
  if (state.bills == null) { loadBills().then(render).catch(e => toast(errMsg(e), true)); return '<p class="muted center" style="padding:40px 0">กำลังโหลด...</p>'; }
  if (state.billEdit && isIssuer()) return billFormHtml();
  const rows = billInSpan(), [a, b] = billSpan(), list = billFiltered(), f = state.billF;
  const tabs = `<div class="seg" style="margin:0 0 12px"><button data-act="billTab" data-t="dash" class="${state.billTab === 'dash' ? 'on' : ''}">📊 Dashboard</button><button data-act="billTab" data-t="list" class="${state.billTab === 'list' ? 'on' : ''}">🧾 รายการ (${list.length})</button></div>`;
  const range = `<div class="rchips">${BILL_R.map(([k, t]) => `<button class="rchip ${state.billRange === k ? 'on' : ''}" data-act="billRange" data-r="${k}">${t}</button>`).join('')}</div>
    ${state.billRange === 'custom' ? `<div class="row" style="margin:8px 0 0"><label style="margin:0">ตั้งแต่<input type="date" data-bind="billFrom" value="${state.billFrom || a}"></label><label style="margin:0">ถึง<input type="date" data-bind="billTo" value="${state.billTo || b}"></label></div>` : ''}
    <p class="hint" style="margin:6px 0 0">${dateTH(a)} – ${dateTH(b)}</p>`;
  const flt = Object.entries(f).filter(([, v]) => v);
  const fbar = flt.length ? `<div class="bill-flt">กรอง: ${flt.map(([k, v]) => `<button class="rchip on" data-act="billPick" data-k="${k}" data-v="${esc(v)}">${k === 'day' ? dateTH(v) : esc(v)} ✕</button>`).join('')}</div>` : '';
  const head = `<div class="news-hero bill-hero"><div><small>${isIssuer() ? 'เฉพาะผู้จ่ายเบิก' : 'ดูอย่างเดียว'}</small><b>บิลที่ไม่ถูกต้อง</b></div><span>${rows.length}</span></div>
    ${isIssuer() ? `<div class="row" style="margin:0 0 12px"><button class="primary big" data-act="billNew" style="margin:0">＋ บันทึกบิลผิด</button><button data-act="billCats" style="flex:0 0 auto" title="แก้หัวข้อความผิด">⚙️ หัวข้อ</button></div>` : ''}`;
  if (state.billTab === 'list') {
    const page = list.slice(0, state.billShow || 30);
    loadBillImgs(page.map(x => x.id)).then(ch => { if (ch && state.view === 'bills' && state.billTab === 'list' && !state.billEdit) render(); });
    return errBanner() + head + tabs + `<section class="card">${range}</section>` + fbar +
      (page.length ? page.map(billCardHtml).join('') + (list.length > page.length ? `<button class="big" data-act="billMore">แสดงเพิ่ม (${list.length - page.length})</button>` : '')
        : '<div class="empty"><i>🧾</i><b>ไม่มีบิลในช่วงนี้</b><span>ลองเปลี่ยนช่วงวันที่ หรือกด ＋ บันทึกบิลผิด</span></div>');
  }
  const cats = countBy(rows, 'category'), sales = countBy(rows, 'sales'), dayN = new Set(rows.map(r => r.bill_date)).size;
  const days = Math.round((new Date(b) - new Date(a)) / 864e5) + 1;
  return errBanner() + head + tabs + `<section class="card">${range}</section>
    <div class="kpis"><div class="kpi"><b>${rows.length}</b><span>บิลผิดทั้งหมด</span></div><div class="kpi"><b>${dayN}<small>/${days}</small></b><span>วันที่มีบิลผิด</span></div>
      <div class="kpi"><b>${(rows.length / Math.max(1, days)).toFixed(1)}</b><span>เฉลี่ยต่อวัน</span></div><div class="kpi"><b class="sm">${cats[0] ? esc(cats[0][0]) : '-'}</b><span>ผิดบ่อยสุด</span></div></div>
    ${rows.length ? `<section class="card"><h2>ผิดวันไหน</h2>${dayChartHtml(rows)}</section>
    <section class="card"><h2>ผิดเพราะอะไร</h2><p class="hint" style="margin:0 0 8px">แตะหัวข้อเพื่อดูรายการและรายละเอียด</p>${barsHtml(cats, 'cat', rows.length)}</section>
    <section class="card"><h2>แยกตามเซลล์</h2>${barsHtml(sales.slice(0, 15), 'sales', rows.length)}${sales.length > 15 ? `<p class="hint">+ อีก ${sales.length - 15} คน</p>` : ''}</section>
    <button data-act="billExport" style="width:100%;margin-bottom:14px">⬇️ ส่งออก Excel (ช่วงที่เลือก)</button>`
    : '<div class="empty"><i>🎉</i><b>ไม่มีบิลผิดในช่วงนี้</b><span>เลือกช่วงวันที่อื่น หรือกด ＋ บันทึกบิลผิด</span></div>'}`;
}

/* ---------- วางรูปจากคลิปบอร์ด (ฟอร์มบิลผิด / ประกาศ) ---------- */
function imgDraftCtx() {
  if (state.view === 'bills' && state.billEdit && state.billDraft) return { r: state.billDraft, box: '#billImgEd', html: billImgEdHtml, max: 2000 };
  if (state.view === 'news' && state.annEdit && state.annDraft) return { r: state.annDraft, box: '#annImgEd', html: annImgEdHtml };
  return null;
}
async function addDraftImgs(blobs) {
  const c = imgDraftCtx(); if (!c || !blobs.length) return 0;
  const room = 6 - c.r.keep.length - c.r.add.length;
  if (room <= 0) { toast('ใส่รูปได้สูงสุด 6 รูป', true); return 0; }
  let n = 0;
  for (const b of blobs.slice(0, room)) { try { c.r.add.push(await shrinkImage(b, c.max || 1280)); n++; } catch (err) { toast(err.message, true); } const el = $(c.box); if (el) el.innerHTML = c.html(); }
  if (blobs.length > room) toast(`ใส่ได้อีก ${room} รูป — ข้ามรูปที่เกิน`, true); else if (n) toast(`วางรูปแล้ว ${n} รูป`);
  return n;
}
async function pasteImgBtn() {
  if (!imgDraftCtx()) return;
  if (!navigator.clipboard?.read) return toast('เบราว์เซอร์นี้กดปุ่มวางไม่ได้ — กด Ctrl+V (⌘V) แทน', true);
  try {
    const items = await navigator.clipboard.read(), blobs = [];
    for (const it of items) { const t = it.types.find(x => x.startsWith('image/')); if (t) blobs.push(await it.getType(t)); }
    if (!blobs.length) return toast('ในคลิปบอร์ดยังไม่มีรูป — กด copy รูปก่อน แล้วค่อยกดวาง', true);
    await addDraftImgs(blobs);
  } catch (err) {
    toast(err?.name === 'NotAllowedError' ? 'ไม่ได้รับอนุญาตให้อ่านคลิปบอร์ด — กด “อนุญาต/วาง” เมื่อมีหน้าต่างถาม หรือกด Ctrl+V แทน' : 'วางรูปไม่ได้ — ลองกด Ctrl+V (⌘V) หรือใช้ 📷 เพิ่มรูป', true);
  }
}
document.addEventListener('paste', e => {
  if (!imgDraftCtx()) return;
  const cd = e.clipboardData; if (!cd) return;
  const blobs = [...cd.items].filter(i => i.kind === 'file' && i.type.startsWith('image/')).map(i => i.getAsFile()).filter(Boolean);
  if (!blobs.length) return; // เป็นข้อความธรรมดา ให้วางตามปกติ
  if (!cd.types.includes('text/plain') || !/^(INPUT|TEXTAREA)$/.test(e.target.tagName)) e.preventDefault();
  addDraftImgs(blobs);
});

/* ================= v5.5 ติดตามหนี้สิน (ลูกค้าผ่อน · ใบหนี้ · รับชำระ) ================= */
const D_TAB = [['dash', '📊 ภาพรวม'], ['col', '📞 คิวติดตาม'], ['cust', '👥 ลูกค้า'], ['inv', '🧾 ใบหนี้'], ['pay', '💵 รับชำระ'], ['set', '⚙️ ตั้งค่า / นำเข้า']];
const D_LIST = [['contact', 'contact_status', 'การติดต่อ'], ['account', 'account_status', 'สถานะบัญชี'], ['contract', 'contract_status', 'สถานะสัญญา'], ['pay', 'pay_status', 'การชำระ']];
const D_ST = { open: 'ยังไม่ครบกำหนด', overdue: 'เกินกำหนด', paid: 'ชำระแล้ว', draft: 'ร่าง', cancelled: 'ยกเลิก' };
const D_KIND = { pay: 'รับเงิน', credit: 'ลดหนี้' };
const baht = n => Number(n || 0).toLocaleString('th-TH', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
const daysBetween = (a, b) => Math.round((new Date(b + 'T00:00:00') - new Date(a + 'T00:00:00')) / 864e5);
const canDebt = () => !!(P().debt || P().admin);

async function loadDebt() {
  const [c, i, p, l, n] = await Promise.all([
    fetchAll((x, y) => sb.from('debt_customers').select('*').order('id').range(x, y)),
    fetchAll((x, y) => sb.from('debt_invoices').select('*').order('id').range(x, y)),
    fetchAll((x, y) => sb.from('debt_payments').select('*').order('pay_date', { ascending: false }).order('id', { ascending: false }).range(x, y)),
    sb.rpc('debt_lists'),
    fetchAll((x, y) => sb.from('debt_notes').select('*').order('created_at', { ascending: false }).order('id', { ascending: false }).range(x, y))]);
  if (l.error) throw l.error;
  state.debt = { cust: c, inv: i, pay: p, lists: l.data || {}, notes: n };
  debtCalc();
}
// คำนวณยอดทั้งหมด ณ วันนี้ (เหมือนสูตรในไฟล์ Excel: คงเหลือ = ยอดหนี้ − รับชำระ/ลดหนี้ · เกินกำหนด = วันนี้ − วันครบกำหนด)
function debtCalc() {
  const D = state.debt, today = todayISO(), paid = new Map(), lastPay = new Map(), cById = new Map(D.cust.map(c => [c.id, c]));
  D.pay.forEach(p => { paid.set(p.invoice_id, (paid.get(p.invoice_id) || 0) + Number(p.amount)); });
  D.invById = new Map();
  D.inv.forEach(i => {
    i.paid = Math.round((paid.get(i.id) || 0) * 100) / 100;
    const live = i.state === 'active';
    i.bal = live ? Math.round((Number(i.amount) - i.paid) * 100) / 100 : 0;
    i.over = live && i.bal > 0.01 && i.due_date && i.due_date < today ? daysBetween(i.due_date, today) : 0;
    i.st = !live ? i.state : i.bal <= 0.01 ? 'paid' : i.over > 0 ? 'overdue' : 'open';
    i.bucket = i.bal > 0.01 ? (!i.due_date ? 9 : i.over <= 0 ? 0 : i.over <= 30 ? 1 : i.over <= 60 ? 2 : i.over <= 90 ? 3 : 4) : null;
    i.cust = cById.get(i.customer_id);
    D.invById.set(i.id, i);
  });
  D.pay.forEach(p => { const i = D.invById.get(p.invoice_id); p.inv = i; p.cust = i?.cust; if (i && (!lastPay.get(i.customer_id) || p.pay_date > lastPay.get(i.customer_id))) lastPay.set(i.customer_id, p.pay_date); });
  D.cust.forEach(c => { Object.assign(c, { bal: 0, credit: 0, overAmt: 0, maxDays: 0, openN: 0, invN: 0, nextDue: null, lastPay: lastPay.get(c.id) || null, notes: [] }); });
  (D.notes || []).forEach(n => { const c = cById.get(n.customer_id); if (c) c.notes.push(n); });
  D.inv.forEach(i => {
    const c = i.cust; if (!c || i.state !== 'active') return; c.invN++;
    if (i.bal > 0.01) { c.bal += i.bal; c.openN++; if (i.over > 0) { c.overAmt += i.bal; c.maxDays = Math.max(c.maxDays, i.over); } if (i.due_date && (!c.nextDue || i.due_date < c.nextDue)) c.nextDue = i.due_date; }
    else if (i.bal < -0.01) c.credit -= i.bal;
  });
  D.cust.forEach(c => { c.bal = Math.round(c.bal * 100) / 100; c.overAmt = Math.round(c.overAmt * 100) / 100; });
}
const dCust = id => state.debt.cust.find(c => c.id === +id);
const dInv = id => state.debt.invById.get(+id);
const dStBadge = st => `<span class="dst s-${st}">${D_ST[st] || st}</span>`;
const dOpts = (list, cur, blank = '— ไม่ระบุ —') => { const L = [...(list || [])]; if (cur && !L.includes(cur)) L.push(cur);
  return `<option value="">${blank}</option>` + L.map(v => `<option ${v === cur ? 'selected' : ''}>${esc(v)}</option>`).join(''); };
const telLink = t => t ? `<a class="tel" href="tel:${esc(String(t).replace(/[^\d+]/g, ''))}">${esc(t)}</a>` : '<span class="muted">-</span>';

function viewDebt() {
  if (!state.debt) { loadDebt().then(() => { if (state.view === 'debt') renderDebt(); }).catch(e => { toast(errMsg(e), true); }); return '<p class="muted center" style="padding:60px 0">กำลังโหลดข้อมูลหนี้...</p>'; }
  const D = state.debt, t = state.debtTab || 'dash';
  const live = D.inv.filter(i => i.state === 'active'), bal = live.reduce((a, i) => a + Math.max(0, i.bal), 0);
  const counts = { col: D.inv.filter(i => i.over > 0).length, cust: D.cust.length, inv: D.inv.length, pay: D.pay.length };
  return `<div class="debt">
    <div class="dhead"><div><small>ติดตามหนี้สิน · ณ ${dateTH(todayISO())}</small><h2>ลูกหนี้คงเหลือ <b>${baht(bal)}</b> <span>บาท</span></h2></div>
      <div class="dact"><button class="primary" data-act="dPayNew">＋ รับชำระ</button><button data-act="dCustNew">＋ ลูกค้า</button><button data-act="dInvNew">＋ ใบหนี้</button></div></div>
    <div class="dtabs">${D_TAB.map(([k, l]) => `<button data-act="dTab" data-t="${k}" class="${t === k ? 'on' : ''}">${l}${counts[k] != null ? ` <small>${num(counts[k])}</small>` : ''}</button>`).join('')}</div>
    <div id="dBody">${({ dash: dDashHtml, col: dColHtml, cust: dCustHtml, inv: dInvHtml, pay: dPayHtml, set: dSetHtml })[t]()}</div></div>`;
}
function renderDebt() { if (state.view !== 'debt') return; const y = window.scrollY; $('#app').innerHTML = viewDebt(); window.scrollTo(0, y); }
function renderDBody() { const b = $('#dBody'); if (!b) return renderDebt(); const t = state.debtTab || 'dash'; b.innerHTML = ({ dash: dDashHtml, col: dColHtml, cust: dCustHtml, inv: dInvHtml, pay: dPayHtml, set: dSetHtml })[t](); }

/* ---------- ภาพรวม ---------- */
// ภาพ ณ วันที่ (เหมือน “วันที่รายงาน” ใน Excel): นับเฉพาะใบที่ออกแล้วและรับชำระที่เกิดขึ้นถึงวันนั้น
function dSnap(asOf) {
  const D = state.debt, t = todayISO();
  if (!asOf || asOf >= t) return { inv: D.inv, pay: D.pay, asOf: t, now: true };
  const pay = D.pay.filter(p => p.pay_date <= asOf), paid = new Map(); pay.forEach(p => paid.set(p.invoice_id, (paid.get(p.invoice_id) || 0) + Number(p.amount)));
  const inv = D.inv.filter(i => i.inv_date <= asOf).map(i => { const live = i.state === 'active', pd = Math.round((paid.get(i.id) || 0) * 100) / 100, bal = live ? Math.round((Number(i.amount) - pd) * 100) / 100 : 0;
    const over = live && bal > 0.01 && i.due_date && i.due_date < asOf ? daysBetween(i.due_date, asOf) : 0;
    return { ...i, paid: pd, bal, over, st: !live ? i.state : bal <= 0.01 ? 'paid' : over > 0 ? 'overdue' : 'open', bucket: bal > 0.01 ? (!i.due_date ? 9 : over <= 0 ? 0 : over <= 30 ? 1 : over <= 60 ? 2 : over <= 90 ? 3 : 4) : null }; });
  return { inv, pay, asOf, now: false };
}
const dMonthEnd = m => { const [y, mo] = m.split('-').map(Number); return new Date(y, mo, 0).toLocaleDateString('sv-SE'); };
const dMonthTH = (m, long) => new Date(m + '-01T00:00:00').toLocaleDateString('th-TH', { month: long ? 'long' : 'short', year: long ? 'numeric' : '2-digit' });
const dAddM = (m, k) => { const d = new Date(m + '-01T00:00:00'); d.setMonth(d.getMonth() + k); return d.toLocaleDateString('sv-SE').slice(0, 7); };
function dDashHtml() {
  const D = state.debt, today = todayISO(), curM = today.slice(0, 7), sel = state.dDM || '';
  const asOf = sel ? (sel >= curM ? today : dMonthEnd(sel)) : today, S = dSnap(asOf), aA = S.now ? '' : asOf;
  const live = S.inv.filter(i => i.state === 'active'), openI = live.filter(i => i.bal > 0.01), overI = openI.filter(i => i.over > 0);
  const bal = openI.reduce((a, i) => a + i.bal, 0), over = overI.reduce((a, i) => a + i.bal, 0);
  const payM = sel ? S.pay.filter(p => p.pay_date.slice(0, 7) === sel) : S.pay, payMA = payM.reduce((a, p) => a + Number(p.amount), 0);
  const newI = sel ? live.filter(i => String(i.inv_date).slice(0, 7) === sel) : live;
  const custBal = new Map(); live.forEach(i => custBal.set(i.customer_id, (custBal.get(i.customer_id) || 0) + i.bal));
  const owing = [...custBal.values()].filter(v => v > 0.01).length, credit = live.reduce((a, i) => a + (i.bal < -0.01 ? -i.bal : 0), 0);
  const penBase = S.pay.filter(p => Number(p.penalty) > 0), penSel = sel ? penBase.filter(p => p.pay_date.slice(0, 7) === sel) : penBase, penA = penSel.reduce((a, p) => a + Number(p.penalty), 0);
  const total = live.reduce((a, i) => a + Number(i.amount), 0), paidAll = live.reduce((a, i) => a + Math.min(i.paid, Number(i.amount)), 0);
  const B = [['ยังไม่ครบกำหนด', 0], ['เกิน 1–30 วัน', 1], ['31–60 วัน', 2], ['61–90 วัน', 3], ['เกิน 90 วัน', 4], ['ไม่มีวันครบกำหนด', 9]]
    .map(([l, k]) => { const r = openI.filter(i => i.bucket === k); return { l, k, n: r.length, a: r.reduce((x, i) => x + i.bal, 0) }; }).filter(b => b.n || b.k <= 4);
  const maxB = Math.max(1, ...B.map(b => b.a));
  const endM = sel || curM, months = [5, 4, 3, 2, 1, 0].map(k => dAddM(endM, -k));
  const mSum = months.map(m => D.pay.filter(p => p.pay_date.slice(0, 7) === m).reduce((a, p) => a + Number(p.amount), 0)), mMax = Math.max(1, ...mSum);
  const top = [...overI].sort((a, b) => b.over - a.over || b.bal - a.bal).slice(0, 10);
  const soon = openI.filter(i => i.due_date && i.due_date >= asOf && daysBetween(asOf, i.due_date) <= 7).sort((a, b) => a.due_date.localeCompare(b.due_date)).slice(0, 12);
  const grp = (f, title) => { const m = new Map(); D.cust.forEach(c => { const k = c[f] || 'ไม่ระบุ'; const v = m.get(k) || { n: 0, a: 0 }; v.n++; v.a += c.bal; m.set(k, v); });
    const rows = [...m].sort((a, b) => b[1].n - a[1].n), mx = Math.max(1, ...rows.map(r => r[1].n));
    return `<section class="card dcard"><h3>${title}${sel ? ' <small class="muted">(สถานะปัจจุบัน)</small>' : ''}</h3><div class="hbars">${rows.map(([k, v]) => `<button class="hbar" data-act="dPickCust" data-f="${f}" data-v="${esc(k)}" title="${esc(k)}: ${v.n} ราย · คงเหลือ ${baht(v.a)} บาท">
      <span class="hb-l">${esc(k)}</span><span class="hb-t"><i style="width:${Math.max(3, v.n / mx * 100)}%"></i></span><span class="hb-n">${v.n}<small>${baht(Math.round(v.a))}</small></span></button>`).join('')}</div></section>`; };
  const L = sel ? `เดือน${dMonthTH(sel)}` : 'ทั้งหมด';
  const picker = `<div class="dmsel"><span class="lb">ดูภาพรวม</span><div class="rchips">
      <button class="rchip ${!sel ? 'on' : ''}" data-act="dDM" data-m="">ทั้งหมด</button><button class="rchip ${sel === curM ? 'on' : ''}" data-act="dDM" data-m="${curM}">เดือนนี้</button><button class="rchip ${sel === dAddM(curM, -1) ? 'on' : ''}" data-act="dDM" data-m="${dAddM(curM, -1)}">เดือนก่อน</button></div>
      ${sel ? `<button class="sm ghost navm" data-act="dDM" data-m="${dAddM(sel, -1)}" title="เดือนก่อนหน้า">‹</button>` : ''}<input type="month" data-bind="dDM" value="${sel}" max="${curM}" aria-label="เลือกเดือน">${sel && sel < curM ? `<button class="sm ghost navm" data-act="dDM" data-m="${dAddM(sel, 1)}" title="เดือนถัดไป">›</button>` : ''}
      <span class="asof">${sel ? `${dMonthTH(sel, true)} · ยอดคงเหลือ ณ ${dateTH(asOf)}` : `ทุกเดือน · ยอดคงเหลือ ณ วันนี้ ${dateTH(today)}`}</span></div>`;
  return `${picker}<div class="dkpis">
      <div class="kpi tap" data-act="dBreak" data-k="bal" data-a="${aA}"><b>${baht(Math.round(bal))}</b><span>ลูกหนี้คงเหลือ ณ ${S.now ? 'วันนี้' : dateTH(asOf)} · ${num(openI.length)} ใบ</span><i class="go">ดูรายคน ›</i></div>
      <div class="kpi warn tap" data-act="dBreak" data-k="over" data-a="${aA}"><b>${baht(Math.round(over))}</b><span>เกินกำหนด · ${num(overI.length)} ใบ</span><i class="go">ดูรายคน ›</i></div>
      <div class="kpi ok tap" data-act="dBreak" data-k="pay" data-m="${sel}"><b>${baht(Math.round(payMA))}</b><span>รับชำระ${L} · ${num(payM.length)} รายการ</span><i class="go">ดูรายคน ›</i></div>
      <div class="kpi pen tap" data-act="dBreak" data-k="pen" data-m="${sel}"><b>${baht(penA)}</b><span>ค่าปรับ${L} · ${num(penSel.length)} รายการ</span><i class="go">ดูรายคน ›</i></div>
      ${sel ? `<div class="kpi tap" data-act="dBreak" data-k="newi" data-m="${sel}"><b>${num(newI.length)}</b><span>ใบหนี้ใหม่ในเดือน · ${baht(Math.round(newI.reduce((a, i) => a + Number(i.amount), 0)))} บาท</span><i class="go">ดูรายคน ›</i></div>` : ''}
      <div class="kpi"><b>${num(owing)}<small>/${num(custBal.size)}</small></b><span>ลูกค้าที่ยังค้าง</span></div>
      <div class="kpi"><b>${total ? Math.round(paidAll / total * 100) : 0}%</b><span>เก็บได้แล้ว ${baht(Math.round(paidAll))} จาก ${baht(Math.round(total))}</span></div>
      ${credit > 0.01 ? `<div class="kpi"><b>${baht(Math.round(credit))}</b><span>จ่ายเกิน (เครดิตลูกค้า)</span></div>` : ''}</div>
    <div class="dgrid">
      <section class="card dcard"><h3>อายุหนี้ (Aging)${S.now ? '' : ` <small class="muted">ณ ${dateTH(asOf)}</small>`}</h3><p class="hint" style="margin:0 0 8px">ยอดคงเหลือแยกตามจำนวนวันที่เกินกำหนด${S.now ? ' · แตะเพื่อดูใบหนี้' : ''}</p>
        <div class="hbars">${B.map(b => `<${S.now ? 'button' : 'div'} class="hbar ${b.k >= 3 && b.k < 9 ? 'hot' : ''}" ${S.now ? `data-act="dPickInv" data-b="${b.k}"` : ''} title="${b.l}: ${b.n} ใบ · ${baht(b.a)} บาท">
          <span class="hb-l">${b.l}</span><span class="hb-t"><i style="width:${b.a ? Math.max(3, b.a / maxB * 100) : 0}%"></i></span><span class="hb-n">${baht(Math.round(b.a))}<small>${b.n} ใบ · ${bal ? Math.round(b.a / bal * 100) : 0}%</small></span></${S.now ? 'button' : 'div'}>`).join('')}</div></section>
      <section class="card dcard"><h3>รับชำระรายเดือน <small class="muted">${dMonthTH(months[0])} – ${dMonthTH(months[5])}</small></h3>
        <p class="hint" style="margin:0 0 4px">แตะแท่งเพื่อดูว่ารับจากใครบ้าง · ${months.map((m, k) => mSum[k]).some(Boolean) ? `รวม 6 เดือน ${baht(mSum.reduce((a, b) => a + b, 0))} บาท` : ''}</p><div class="vbars dm" style="--n:6">${months.map((m, k) => `<div class="vbar ${mSum[k] ? 'tap' : ''} ${m === sel ? 'sel' : ''}" ${mSum[k] ? `data-act="dBreak" data-k="pay" data-m="${m}"` : ''} title="${m}: ${baht(mSum[k])} บาท">${mSum[k] ? `<em>${mSum[k] >= 10000 ? baht(Math.round(mSum[k] / 100) / 10) + 'k' : baht(Math.round(mSum[k]))}</em>` : ''}<i style="height:${mSum[k] ? Math.max(4, mSum[k] / mMax * 86) : 0}%"></i><span>${dMonthTH(m)}</span></div>`).join('')}</div>
        <div class="dtw" style="margin-top:34px"><table class="dt"><thead><tr><th>เดือน</th><th class="r">รายการ</th><th class="r">รับชำระ</th><th class="r">ค่าปรับ</th><th></th></tr></thead><tbody>${months.slice().reverse().map(m => { const r = D.pay.filter(p => p.pay_date.slice(0, 7) === m);
          return `<tr class="${m === sel ? 'selrow' : ''}"><td>${dMonthTH(m, true)}</td><td class="r">${num(r.length)}</td><td class="r b">${baht(r.reduce((a, p) => a + Number(p.amount), 0))}</td><td class="r">${baht(r.reduce((a, p) => a + Number(p.penalty || 0), 0))}</td><td class="r">${r.length ? `<button class="sm ghost" data-act="dBreak" data-k="pay" data-m="${m}">รายคน ›</button>` : ''}</td></tr>`; }).join('')}</tbody></table></div></section>
      ${dPenCardHtml(penBase, sel)}
      <section class="card dcard"><h3>พยากรณ์เงินเข้า${S.now ? '' : ` <small class="muted">นับจาก ${dateTH(asOf)}</small>`}</h3><p class="hint" style="margin:0 0 8px">จากวันครบกำหนดของใบที่ยังค้าง (ไม่ใช่พฤติกรรมจ่ายจริง)</p>${(() => { const F = dForecast(S.inv, asOf), mx = Math.max(1, ...F.map(f => f[1]));
        return `<div class="hbars">${F.filter((f, k) => f[1] || k < 6).map(([l, a], k) => `<div class="hbar ${k === 0 ? 'hot' : ''}" title="${l}: ${baht(a)} บาท"><span class="hb-l">${l}</span><span class="hb-t"><i style="width:${a ? Math.max(3, a / mx * 100) : 0}%"></i></span><span class="hb-n">${baht(Math.round(a))}</span></div>`).join('')}</div>`; })()}</section>
      <section class="card dcard"><h3>ตรวจความถูกต้อง <small class="muted">(ข้อมูลปัจจุบัน)</small></h3>${dChecks().map(c => `<div class="dchk ${c.sev}"><b>${c.sev === 'ok' ? '✓' : c.sev === 'err' ? '!' : 'ⓘ'}</b><span>${esc(c.label)}${c.n ? ` <b>${num(c.n)}</b>` : ''}${c.n && c.hint ? `<small>${esc(c.hint)}</small>` : ''}</span></div>`).join('')}</section>
      <section class="card dcard span2"><h3>ค้างนานสุด · ควรตามก่อน${S.now ? '' : ` <small class="muted">ณ ${dateTH(asOf)}</small>`} <button class="sm ghost" data-act="dTab" data-t="col" style="float:right;width:auto;min-height:0;padding:4px 10px">ไปคิวติดตาม →</button></h3>${top.length ? `<div class="dtw"><table class="dt"><thead><tr><th>#</th><th>ลูกค้า</th><th>โทร</th><th>สถานะบัญชี</th><th class="r">คงเหลือ</th><th class="r">เกิน (วัน)</th><th>ครบกำหนด</th><th></th></tr></thead><tbody>
        ${top.map((i, k) => `<tr><td class="n">${k + 1}</td><td><button class="lnk" data-act="dCustOpen" data-id="${i.customer_id}">${esc(i.cust?.name)}</button></td><td>${telLink(i.cust?.phone)}</td><td>${esc(i.cust?.account_status || '')}</td>
          <td class="r b">${baht(i.bal)}</td><td class="r"><span class="dday">${i.over}</span></td><td>${dateTH(i.due_date)}</td><td class="r">${S.now ? `<button class="sm" data-act="dPayNew" data-inv="${i.id}">รับชำระ</button>` : ''}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">ไม่มีใบเกินกำหนด 🎉</p>'}</section>
      <section class="card dcard span2"><h3>ครบกำหนดใน 7 วัน${S.now ? 'นี้' : ` นับจาก ${dateTH(asOf)}`}</h3>${soon.length ? `<div class="dtw"><table class="dt"><thead><tr><th>ครบกำหนด</th><th>ลูกค้า</th><th>โทร</th><th>เลขที่</th><th class="r">คงเหลือ</th><th></th></tr></thead><tbody>
        ${soon.map(i => `<tr><td>${dateTH(i.due_date)}${i.due_date === today ? ' <span class="dst s-overdue">วันนี้</span>' : ''}</td><td><button class="lnk" data-act="dCustOpen" data-id="${i.customer_id}">${esc(i.cust?.name)}</button></td><td>${telLink(i.cust?.phone)}</td><td class="code">${esc(i.inv_no)}</td><td class="r b">${baht(i.bal)}</td><td class="r">${S.now ? `<button class="sm" data-act="dPayNew" data-inv="${i.id}">รับชำระ</button>` : ''}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">ไม่มีใบที่ครบกำหนดในช่วงนี้</p>'}</section>
      ${grp('account_status', 'สถานะบัญชี')}${grp('contract_status', 'สถานะสัญญา')}${grp('pay_status', 'การชำระ')}${grp('contact_status', 'การติดต่อ')}
    </div>`;
}

/* ---------- คิวติดตาม (เรียงตามความเร่งด่วน = ยอด × ความนานที่ค้าง) ---------- */
const D_DEF_MSG = 'เรียน คุณ{ชื่อ}\nยอดค้างชำระสัญญาเลขที่ {เลขที่} จำนวน {ยอด} บาท ครบกำหนด {วันครบกำหนด} (เกินมา {วันเกิน} วัน)\nรบกวนชำระภายในวันนี้ หากชำระแล้วขออภัยมา ณ ที่นี้ ขอบคุณค่ะ';
const D_SEG = [['over', 'เกินกำหนดทั้งหมด', i => i.over > 0], ['1', 'เกิน 1–30 วัน', i => i.bucket === 1], ['2', '31–60 วัน', i => i.bucket === 2], ['3', '61–90 วัน', i => i.bucket === 3], ['4', 'เกิน 90 วัน', i => i.bucket === 4],
  ['soon', 'ครบกำหนดใน 7 วัน', i => i.bal > 0.01 && i.due_date && i.due_date >= todayISO() && daysBetween(todayISO(), i.due_date) <= 7], ['nodue', 'ไม่มีวันครบกำหนด', i => i.bucket === 9], ['open', 'ค้างทั้งหมด', i => i.bal > 0.01]];
function dColGroups() {
  const D = state.debt, seg = D_SEG.find(x => x[0] === (state.dSeg || 'over')) || D_SEG[0], q = (state.dQ || '').trim().toLowerCase(), acct = state.dAcct || '';
  const g = new Map(); D.inv.forEach(i => { if (i.state !== 'active' || !seg[2](i)) return; const k = i.customer_id; if (!g.has(k)) g.set(k, []); g.get(k).push(i); });
  return [...g].map(([cid, invs]) => { const c = dCust(cid), amt = invs.reduce((a, i) => a + i.bal, 0), oldest = Math.max(0, ...invs.map(i => i.over));
    return { c, invs: invs.sort((a, b) => b.over - a.over), amt, oldest, score: amt * (1 + oldest / 30) }; })
    .filter(x => x.c && (!acct || x.c.account_status === acct) && (!q || [x.c.name, x.c.code, x.c.phone, x.c.note, ...x.invs.map(i => i.inv_no)].some(v => String(v || '').toLowerCase().includes(q))))
    .sort((a, b) => b.score - a.score);
}
function dColHtml() {
  const D = state.debt, list = dColGroups(), show = list.slice(0, state.dShow || 60), seg = state.dSeg || 'over';
  const soonAmt = D.inv.filter(D_SEG[5][2]).reduce((a, i) => a + i.bal, 0), unreach = list.filter(x => x.c.contact_status === 'ติดต่อไม่ได้').length;
  const lv = d => d > 90 ? 4 : d > 60 ? 3 : d > 30 ? 2 : d > 0 ? 1 : 0;
  return `<div class="dkpis"><div class="kpi"><b>${num(list.length)}</b><span>ลูกค้าในคิวนี้</span></div><div class="kpi warn"><b>${baht(Math.round(list.reduce((a, x) => a + x.amt, 0)))}</b><span>ยอดในคิวนี้ (บาท)</span></div>
      <div class="kpi"><b>${baht(Math.round(soonAmt))}</b><span>ครบกำหนดใน 7 วัน</span></div><div class="kpi"><b>${num(unreach)}</b><span>ติดต่อไม่ได้</span></div>
      <div class="kpi"><b>${num((D.notes || []).filter(n => new Date(n.created_at).toLocaleDateString('sv-SE') === todayISO()).length)}</b><span>โน้ตติดตามวันนี้</span></div></div>
    <section class="card dcard"><div class="dbar"><div class="rchips">${D_SEG.map(([k, l, f]) => `<button class="rchip ${seg === k ? 'on' : ''}" data-act="dSeg" data-k="${k}">${l} <b>${D.inv.filter(i => i.state === 'active' && f(i)).length}</b></button>`).join('')}</div></div>
      <div class="dbar" style="margin-top:8px"><input type="search" placeholder="ค้นหา ชื่อ / เบอร์ / เลขที่ใบ" data-bind="dQ" value="${esc(state.dQ || '')}" class="dq">
        <select data-dacct="1"><option value="">สถานะบัญชี: ทั้งหมด</option>${(D.lists.account || []).map(v => `<option ${state.dAcct === v ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select>
        <span class="muted" style="font-size:12.5px">เรียงตาม ยอด × ความนานที่ค้าง</span></div></section>
    ${list.length ? `<div class="dqueue">${show.map(x => { const c = x.c, top = x.invs[0];
      return `<article class="dq-card lv${lv(x.oldest)}"><div class="dq-main"><div class="dq-name"><button class="lnk" data-act="dCustOpen" data-id="${c.id}">${esc(c.name)}</button> <small class="muted">${esc(c.code || '')}</small></div>
        <div class="dq-tags">${[c.contact_status, c.account_status, c.contract_status, c.pay_status].filter(Boolean).map(t => `<span class="tag">${esc(t)}</span>`).join('')}</div>
        <div class="dq-sub">${x.invs.length} ใบ: ${x.invs.slice(0, 3).map(i => `<span class="code">${esc(i.inv_no)}</span>${i.over ? ` <span class="dday">${i.over}</span>` : ''}`).join(' · ')}${x.invs.length > 3 ? ' …' : ''} · ${c.lastPay ? 'รับล่าสุด ' + dateTH(c.lastPay) : 'ยังไม่เคยรับชำระ'}${c.note ? ` · <span class="dq-note">${esc(c.note)}</span>` : ''}</div>
        ${c.notes[0] ? `<div class="dq-last" data-act="dNote" data-c="${c.id}">📝 <b>${dNoteWhen(c.notes[0].created_at)}</b> ${esc(c.notes[0].note)}${c.notes[0].by_name ? ` <small>— ${esc(c.notes[0].by_name)}</small>` : ''}${c.notes.length > 1 ? ` <small class="dq-more">+${c.notes.length - 1} โน้ต</small>` : ''}</div>` : ''}</div>
        <div class="dq-amt"><b>${baht(x.amt)}</b><small>${x.oldest ? `ค้างนานสุด ${x.oldest} วัน` : 'ยังไม่เกินกำหนด'}</small></div>
        <div class="dq-act"><button class="sm" data-act="dNote" data-c="${c.id}">📝 โน้ต${c.notes.length ? ` <small>${c.notes.length}</small>` : ''}</button><button class="sm primary" data-act="dPayNew" data-inv="${top.id}">＋ รับชำระ</button><button class="sm ghost" data-act="dDue" data-id="${top.id}" title="เลื่อนนัด">📅 นัด</button>
          <select class="dsel" data-dcs="${c.id}" data-f="contact_status" title="การติดต่อ">${dOpts(D.lists.contact, c.contact_status, 'ติดต่อ…')}</select><select class="dsel" data-dcs="${c.id}" data-f="account_status" title="สถานะบัญชี">${dOpts(D.lists.account, c.account_status, 'บัญชี…')}</select></div></article>`; }).join('')}</div>
      ${list.length > show.length ? `<button class="big" data-act="dMore">แสดงเพิ่ม (${num(list.length - show.length)} ราย)</button>` : ''}` : '<div class="empty"><i>🎉</i><b>ไม่มีลูกค้าในคิวนี้</b></div>'}`;
}
const dNoteWhen = iso => { const d = new Date(iso), t = todayISO(), ds = d.toLocaleDateString('sv-SE'), hm = d.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' });
  return ds === t ? `วันนี้ ${hm}` : daysBetween(ds, t) === 1 ? `เมื่อวาน ${hm}` : `${dateTH(ds)} ${hm}`; };
function dNoteDlg(cid) {
  const c = dCust(cid); if (!c) return; const me = state.session?.user?.id;
  showDialog(`<div class="ddlg"><div class="ddlg-h"><h2>📝 โน้ตติดตาม · ${esc(c.name)}</h2><button class="zv-x dk" data-act="closeDlg" aria-label="ปิด">✕</button></div>
    <p class="hint" style="margin-top:0">คงเหลือ <b>${baht(c.bal)}</b> บาท${c.maxDays ? ` · ค้างนานสุด ${c.maxDays} วัน` : ''}${c.phone ? ` · ${telLink(c.phone)}` : ''}</p>
    <label>บันทึกโน้ตใหม่<textarea id="dNoteTx" rows="3" maxlength="2000" style="font-family:var(--f);font-size:15px" placeholder="เช่น โทรแล้ว ลูกค้านัดโอนวันที่ 10 / ติดต่อไม่ได้ / ล็อคเครื่องแล้ว"></textarea></label>
    <div class="dquick" style="margin:-4px 0 8px">${['โทรแล้ว ไม่รับสาย', 'ลูกค้านัดชำระ', 'ติดต่อไม่ได้', 'ล็อคเครื่องแล้ว', 'ส่งข้อความแล้ว'].map(t => `<button type="button" class="sm ghost" data-act="dNoteQuick" data-v="${t}">${t}</button>`).join('')}</div>
    <div class="row" style="margin:0 0 14px"><button data-act="closeDlg">ปิด</button><button class="primary" data-act="dNoteSave" data-c="${c.id}">บันทึกโน้ต</button></div>
    <h3 class="dsub" style="margin-top:4px">ประวัติโน้ต (${c.notes.length})</h3>
    ${c.notes.length ? `<div class="dnotes">${c.notes.map(n => `<div class="dnote"><div><b>${dNoteWhen(n.created_at)}</b>${n.by_name ? ` · ${esc(n.by_name)}` : ''}</div><p>${esc(n.note).replace(/\n/g, '<br>')}</p>
      ${n.created_by === me || isAdmin() ? `<button class="sm ghost" data-act="dNoteDel" data-id="${n.id}" data-c="${c.id}" title="ลบโน้ต">🗑</button>` : ''}</div>`).join('')}</div>` : '<p class="muted">ยังไม่มีโน้ต</p>'}</div>`, 'ddlgw sm');
  setTimeout(() => $('#dNoteTx')?.focus(), 60);
}
function dMsgText(c) {
  const od = state.debt.inv.filter(i => i.customer_id === c.id && i.state === 'active' && i.bal > 0.01).sort((a, b) => b.over - a.over), over = od.filter(i => i.over > 0), use = over.length ? over : od.slice(0, 1);
  if (!use.length) return '';
  const t = state.debt.lists.msg || D_DEF_MSG, due = use.map(i => i.due_date).filter(Boolean).sort()[0];
  return t.replace(/\{ชื่อ\}/g, String(c.name).replace(/^(นาย|นางสาว|นาง|น\.ส\.)\s*/, '')).replace(/\{ยอด\}/g, baht(use.reduce((a, i) => a + i.bal, 0)))
    .replace(/\{เลขที่\}/g, use.map(i => i.inv_no).join(', ')).replace(/\{วันครบกำหนด\}/g, due ? dateTH(due) : '-').replace(/\{วันเกิน\}/g, Math.max(0, ...use.map(i => i.over)));
}
async function copyText(t) {
  try { await navigator.clipboard.writeText(t); return true; } catch { }
  const a = document.createElement('textarea'); a.value = t; a.style.cssText = 'position:fixed;opacity:0'; document.body.appendChild(a); a.select();
  let ok = false; try { ok = document.execCommand('copy'); } catch { } a.remove(); return ok;
}
function dMsgDlg(cid) {
  const c = dCust(cid), t = c && dMsgText(c); if (!t) return toast('ลูกค้านี้ไม่มียอดค้าง', true);
  showDialog(`<h2>ข้อความทวงถาม</h2><p class="hint">${esc(c.name)} · คัดลอกแล้ววางใน LINE / SMS ได้เลย (แก้ข้อความก่อนคัดลอกได้)</p>
    <textarea id="dMsgTx" rows="6" style="font-family:var(--f);font-size:15px">${esc(t)}</textarea>
    <div class="row" style="margin:10px 0 0">${c.phone ? `<a class="btn" href="sms:${esc(String(c.phone).replace(/[^\d+]/g, ''))}?body=${encodeURIComponent(t)}">✉️ เปิด SMS</a>` : ''}<button data-act="closeDlg">ปิด</button><button class="primary" data-act="dMsgCopy">📋 คัดลอก</button></div>`);
}
function dMsgEditDlg() {
  showDialog(`<h2>แก้ข้อความทวงถาม</h2><p class="hint">ใช้ตัวแปร {ชื่อ} {ยอด} {เลขที่} {วันครบกำหนด} {วันเกิน} · ถ้าลูกค้ามีหลายใบเกินกำหนด ระบบรวมยอดและเลขที่ให้</p>
    <textarea id="dMsgTpl" rows="7" style="font-family:var(--f);font-size:15px">${esc(state.debt.lists.msg || D_DEF_MSG)}</textarea>
    <div class="row" style="margin:10px 0 0"><button data-act="dMsgReset" style="flex:0 0 auto">ใช้ข้อความเริ่มต้น</button><button data-act="closeDlg">ยกเลิก</button><button class="primary" data-act="dMsgSave">บันทึกข้อความ</button></div>`);
}
/* ---------- รายละเอียดจากหน้าภาพรวม: มาจากใคร เท่าไหร่ ---------- */
const D_BK = {
  pen: { t: 'ค่าปรับ', col: 'ค่าปรับ', src: m => state.debt.pay.filter(p => Number(p.penalty) > 0 && (!m || p.pay_date.slice(0, 7) === m)), val: p => Number(p.penalty), cust: p => p.cust,
    row: p => [dateTH(p.pay_date), p.inv?.inv_no || '', `รับ ${baht(p.amount)}${p.note ? ' · ' + p.note : ''}`] , rh: ['วันที่', 'เลขที่ใบ', 'รายละเอียด'] },
  pay: { t: 'รับชำระ', col: 'รับชำระ', src: m => state.debt.pay.filter(p => !m || p.pay_date.slice(0, 7) === m), val: p => Number(p.amount), cust: p => p.cust,
    row: p => [dateTH(p.pay_date), p.inv?.inv_no || '', [p.method, Number(p.penalty) ? `ค่าปรับ ${baht(p.penalty)}` : '', p.note].filter(Boolean).join(' · ')], rh: ['วันที่', 'เลขที่ใบ', 'รายละเอียด'] },
  newi: { t: 'ใบหนี้ใหม่', col: 'ยอดหนี้', src: m => state.debt.inv.filter(i => i.state === 'active' && (!m || String(i.inv_date).slice(0, 7) === m)), val: i => Number(i.amount), cust: i => i.cust,
    row: i => [i.inv_no, dateTH(i.inv_date), dateTH(i.due_date)], rh: ['เลขที่ใบ', 'วันที่ออก', 'ครบกำหนด'] },
  bal: { t: 'ลูกหนี้คงเหลือ', col: 'คงเหลือ', src: (m, a) => dSnap(a).inv.filter(i => i.bal > 0.01), val: i => i.bal, cust: i => i.cust,
    row: i => [i.inv_no, dateTH(i.due_date), i.over ? `เกิน ${i.over} วัน` : 'ยังไม่ครบกำหนด'], rh: ['เลขที่ใบ', 'ครบกำหนด', 'สถานะ'] },
  over: { t: 'เกินกำหนด', col: 'เกินกำหนด', src: (m, a) => dSnap(a).inv.filter(i => i.bal > 0.01 && i.over > 0), val: i => i.bal, cust: i => i.cust,
    row: i => [i.inv_no, dateTH(i.due_date), `เกิน ${i.over} วัน`], rh: ['เลขที่ใบ', 'ครบกำหนด', 'วันเกิน'] },
};
function dBreakData(k, m, a) {
  const B = D_BK[k], items = B.src(m, a), g = new Map();
  items.forEach(x => { const c = B.cust(x); const key = c ? c.id : 0; const v = g.get(key) || { c, n: 0, a: 0, items: [] }; v.n++; v.a += B.val(x); v.items.push(x); g.set(key, v); });
  const rows = [...g.values()].sort((a, b) => b.a - a.a || b.n - a.n);
  return { B, items, rows, total: rows.reduce((a, r) => a + r.a, 0) };
}
function dBreakDlg(k, m, a) {
  const { B, items, rows, total } = dBreakData(k, m, a), mL = m ? dMonthTH(m, true) : a ? `ณ ${dateTH(a)}` : '';
  showDialog(`<div class="ddlg"><div class="ddlg-h"><h2>${B.t}${mL ? ` · ${mL}` : ''} — มาจากใคร เท่าไหร่</h2><button class="zv-x dk" data-act="closeDlg" aria-label="ปิด">✕</button></div>
    <div class="dkpis sm"><div class="kpi"><b>${baht(total)}</b><span>รวม${B.col} (บาท)</span></div><div class="kpi"><b>${num(rows.length)}</b><span>ลูกค้า</span></div><div class="kpi"><b>${num(items.length)}</b><span>รายการ</span></div></div>
    <p class="hint" style="margin:0 0 8px">แตะชื่อเพื่อดูแต่ละรายการ · เรียงจากยอดมากไปน้อย</p>
    ${rows.length ? `<div class="dbreak">${rows.map((r, i) => `<details class="dbk"><summary><span class="n">${i + 1}</span><span class="nm">${esc(r.c?.name || 'ไม่พบลูกค้า')}${r.c?.code ? ` <small>${esc(r.c.code)}</small>` : ''}</span>
        <span class="cnt">${r.n} รายการ</span><span class="bar"><i style="width:${Math.max(2, r.a / rows[0].a * 100)}%"></i></span><b>${baht(r.a)}</b><small class="pct">${total ? Math.round(r.a / total * 1000) / 10 : 0}%</small></summary>
        <table class="dt"><thead><tr>${B.rh.map(h => `<th>${h}</th>`).join('')}<th class="r">${B.col}</th></tr></thead><tbody>${r.items.map(x => `<tr>${B.row(x).map(v => `<td>${esc(v)}</td>`).join('')}<td class="r b">${baht(B.val(x))}</td></tr>`).join('')}</tbody></table>
        ${r.c ? `<button class="sm ghost" data-act="dCustOpen" data-id="${r.c.id}">เปิดข้อมูลลูกค้า →</button>` : ''}</details>`).join('')}</div>` : '<p class="muted">ไม่มีรายการ</p>'}
    <div class="row" style="margin:12px 0 0"><button data-act="dBreakXl" data-k="${k}" data-m="${m || ''}" data-a="${a || ''}" style="flex:0 0 auto">⬇️ Excel</button><button class="primary" data-act="closeDlg">ปิด</button></div></div>`, 'ddlgw');
}
function dBreakXl(k, m, a) {
  const { B, rows } = dBreakData(k, m, a), H = v => ({ v, s: 1 }), T = v => ({ v: v ?? '', s: 2 });
  const wb = XL.workbook([
    { name: 'สรุปรายลูกค้า', widths: [6, 10, 32, 10, 14], freeze: true, filter: true, rows: [['#', 'รหัส', 'ลูกค้า', 'รายการ', B.col].map(H), ...rows.map((r, i) => [{ v: i + 1 }, T(r.c?.code), T(r.c?.name), { v: r.n }, { v: Math.round(r.a * 100) / 100 }])] },
    { name: 'รายละเอียด', widths: [30, ...B.rh.map(() => 18), 14], freeze: true, filter: true, rows: [['ลูกค้า', ...B.rh, B.col].map(H), ...rows.flatMap(r => r.items.map(x => [T(r.c?.name), ...B.row(x).map(T), { v: Math.round(B.val(x) * 100) / 100 }]))] }]);
  downloadBlob(`${B.t}${m ? '-' + m : a ? '-ณ' + a : ''}-${todayISO()}.xlsx`, wb);
}

/* ---------- รายงานค่าปรับ ---------- */
function dPenCardHtml(rows, sel) {
  const curM = todayISO().slice(0, 7), endM = sel || curM, months = [5, 4, 3, 2, 1, 0].map(k => dAddM(endM, -k)), total = rows.reduce((a, p) => a + Number(p.penalty), 0);
  const mSum = months.map(m => rows.filter(p => p.pay_date.slice(0, 7) === m).reduce((a, p) => a + Number(p.penalty), 0)), mMax = Math.max(1, ...mSum);
  const thisM = rows.filter(p => p.pay_date.slice(0, 7) === endM), thisA = thisM.reduce((a, p) => a + Number(p.penalty), 0);
  const use = sel ? thisM : rows, byC = new Map(); use.forEach(p => { const c = p.cust; if (!c) return; const v = byC.get(c.id) || { c, n: 0, a: 0 }; v.n++; v.a += Number(p.penalty); byC.set(c.id, v); });
  const top = [...byC.values()].sort((a, b) => b.a - a.a || b.n - a.n).slice(0, 8), avg = rows.length ? total / rows.length : 0;
  return `<section class="card dcard span2"><h3>รายงานค่าปรับ <button class="sm ghost" data-act="dPenList" style="float:right;width:auto;min-height:0;padding:4px 10px">ดูทุกรายการ →</button></h3>
    <div class="dkpis sm"><div class="kpi pen tap" data-act="dBreak" data-k="pen"><b>${baht(total)}</b><span>ค่าปรับทั้งหมด${sel ? ` ถึง${dMonthTH(sel)}` : ''} · ดูรายคน ›</span></div><div class="kpi tap" data-act="dBreak" data-k="pen" data-m="${endM}"><b>${baht(thisA)}</b><span>${sel ? 'เดือน' + dMonthTH(sel) : 'เดือนนี้'} · ${num(thisM.length)} รายการ ›</span></div>
      <div class="kpi"><b>${num(rows.length)}</b><span>รายการที่มีค่าปรับ (${num(new Set(rows.map(p => p.cust?.id)).size)} ราย)</span></div><div class="kpi"><b>${baht(Math.round(avg))}</b><span>เฉลี่ยต่อครั้ง</span></div></div>
    ${rows.length ? `<div class="dpen-grid"><div><p class="hint" style="margin:0 0 4px">ค่าปรับรายเดือน (แตะแท่งเพื่อดูรายคน)</p>
      <div class="vbars dm pen" style="--n:6">${months.map((m, k) => `<div class="vbar ${mSum[k] ? 'tap' : ''} ${m === sel ? 'sel' : ''}" ${mSum[k] ? `data-act="dBreak" data-k="pen" data-m="${m}"` : ''} title="${m}: ${baht(mSum[k])} บาท">${mSum[k] ? `<em>${baht(mSum[k])}</em>` : ''}<i style="height:${mSum[k] ? Math.max(4, mSum[k] / mMax * 86) : 0}%"></i><span>${dMonthTH(m)}</span></div>`).join('')}</div></div>
      <div><p class="hint" style="margin:0 0 4px">ลูกค้าที่เสียค่าปรับมากสุด${sel ? ` (${dMonthTH(sel)})` : ''} · <button class="lnkb" data-act="dBreak" data-k="pen" data-m="${sel}">ดูทั้งหมด</button></p>${top.length ? `<div class="dtw"><table class="dt"><thead><tr><th>ลูกค้า</th><th class="r">ครั้ง</th><th class="r">ค่าปรับรวม</th></tr></thead><tbody>
        ${top.map(x => `<tr><td><button class="lnk" data-act="dCustOpen" data-id="${x.c.id}">${esc(x.c.name)}</button></td><td class="r">${x.n}</td><td class="r b">${baht(x.a)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">ไม่มีค่าปรับในเดือนนี้</p>'}</div></div>`
      : '<p class="muted" style="margin:6px 0 0">ยังไม่มีค่าปรับ — กรอกได้ที่คอลัมน์ “ค่าปรับ” ในแท็บรับชำระ</p>'}</section>`;
}
/* ---------- พยากรณ์เงินเข้า (จากวันครบกำหนดของใบที่ยังค้าง) ---------- */
function dForecast(invs = state.debt.inv, t = todayISO()) {
  const m0 = t.slice(0, 7), addM = (ym, k) => { const d = new Date(ym + '-01T00:00:00'); d.setMonth(d.getMonth() + k); return d.toLocaleDateString('sv-SE').slice(0, 7); };
  const keys = [m0, addM(m0, 1), addM(m0, 2), addM(m0, 3)], out = [['เกินกำหนดแล้ว', 0], ['เดือนนี้', 0], ['+1 เดือน', 0], ['+2 เดือน', 0], ['+3 เดือน', 0], ['หลังจากนั้น', 0], ['ไม่มีวันครบ', 0]];
  invs.forEach(i => { if (!(i.bal > 0.01)) return; let k; if (!i.due_date) k = 6; else if (i.due_date < t) k = 0; else { const j = keys.indexOf(i.due_date.slice(0, 7)); k = j >= 0 ? j + 1 : 5; } out[k][1] += i.bal; });
  return out;
}
/* ---------- ตรวจความถูกต้อง ---------- */
function dChecks() {
  const D = state.debt, r = [];
  const add = (sev, label, n, hint) => r.push({ sev: n ? sev : 'ok', label, n, hint });
  add('info', 'ใบที่ยังค้างแต่ไม่มีวันครบกำหนด', D.inv.filter(i => i.bal > 0.01 && !i.due_date).length, 'ใส่วันนัดชำระเพื่อให้คิดวันเกินได้');
  add('err', 'ใบที่วันที่ออกผิดปกติ (ก่อนปี 2000)', D.inv.filter(i => String(i.inv_date || '') < '2000' || String(i.inv_date || '').length !== 10).length, 'แก้วันที่ในใบ หรือนำเข้าไฟล์ซ้ำ');
  add('err', 'รับชำระก่อนวันที่ออกใบ', D.pay.filter(p => p.inv && p.pay_date < p.inv.inv_date).length, 'ตรวจวันที่หรือเลขที่ใบ');
  add('info', 'รับเกินยอดหนี้ (เครดิตลูกค้า)', D.inv.filter(i => i.state === 'active' && i.bal < -0.01).length, 'อาจลงผิดใบ');
  add('info', 'รับชำระในใบที่ยกเลิก/ร่าง', D.pay.filter(p => p.inv && p.inv.state !== 'active').length, 'ยอดนี้ไม่ถูกนับ');
  add('info', 'ลูกค้าไม่มีเบอร์โทร', D.cust.filter(c => c.bal > 0.01 && !c.phone).length, 'ลูกค้าที่ยังค้าง');
  add('info', 'ลูกค้าที่ไม่มีใบหนี้', D.cust.filter(c => !c.invN).length, '');
  return r;
}

/* ---------- ลูกค้า ---------- */
function dCustRows() {
  const D = state.debt, q = (state.dQ || '').trim().toLowerCase(), f = state.dCF || {};
  let r = D.cust.filter(c => (!q || [c.code, c.name, c.phone, c.note, c.email].some(x => String(x || '').toLowerCase().includes(q)))
    && D_LIST.every(([, k]) => !f[k] || (f[k] === 'ไม่ระบุ' ? !c[k] : c[k] === f[k]))
    && (!f.only || (f.only === 'owe' ? c.bal > 0.01 : f.only === 'over' ? c.overAmt > 0.01 : c.bal <= 0.01)));
  const s = state.dCS || 'days', dir = state.dCD || -1, key = { days: c => c.maxDays, bal: c => c.bal, name: c => c.name, code: c => c.code || '', due: c => c.nextDue || '9999', last: c => c.lastPay || '' }[s];
  return r.sort((a, b) => { const x = key(a), y = key(b); return (x < y ? -1 : x > y ? 1 : 0) * dir || (b.bal - a.bal); });
}
function dCustHtml() {
  const D = state.debt, f = state.dCF || {}, rows = dCustRows(), show = rows.slice(0, state.dShow || 200);
  const sum = rows.reduce((a, c) => a + c.bal, 0);
  const th = (k, l, cls = '') => `<th class="${cls} sortable ${state.dCS === k ? 'on' : ''}" data-act="dSort" data-k="${k}">${l}${state.dCS === k ? (state.dCD > 0 ? ' ▲' : ' ▼') : ''}</th>`;
  return `<section class="card dcard"><div class="dbar">
      <input type="search" placeholder="ค้นหา ชื่อ / โทร / รหัส / หมายเหตุ" data-bind="dQ" value="${esc(state.dQ || '')}" class="dq">
      ${D_LIST.map(([lk, k, l]) => `<select data-dcf="${k}" title="${l}"><option value="">${l}: ทั้งหมด</option>${[...(D.lists[lk] || []), 'ไม่ระบุ'].map(v => `<option ${f[k] === v ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select>`).join('')}
      <div class="rchips">${[['', 'ทั้งหมด'], ['owe', 'ยังค้าง'], ['over', 'เกินกำหนด'], ['clear', 'ไม่มีค้าง']].map(([k, l]) => `<button class="rchip ${(f.only || '') === k ? 'on' : ''}" data-act="dOnly" data-k="${k}">${l}</button>`).join('')}</div>
      ${Object.values(f).some(Boolean) || state.dQ ? `<button class="ghost sm" data-act="dClr">ล้างตัวกรอง</button>` : ''}</div>
    <p class="hint" style="margin:8px 0">${num(rows.length)} ราย · คงเหลือรวม <b>${baht(Math.round(sum))}</b> บาท · เปลี่ยนสถานะในตารางได้เลย (บันทึกทันที) · แตะชื่อเพื่อดูประวัติ</p>
    <div class="dtw"><table class="dt dcust"><thead><tr>${th('code', 'รหัส')}${th('name', 'ชื่อลูกค้า')}<th>โทร</th>${D_LIST.map(([, , l]) => `<th>${l}</th>`).join('')}
      ${th('bal', 'คงเหลือ', 'r')}${th('days', 'เกิน (วัน)', 'r')}${th('due', 'ครบกำหนด')}${th('last', 'รับล่าสุด')}<th>หมายเหตุ</th></tr></thead><tbody>
      ${show.map(c => `<tr class="${c.overAmt > 0.01 ? 'over' : c.bal <= 0.01 ? 'clear' : ''}"><td class="code">${esc(c.code || '')}</td>
        <td><button class="lnk" data-act="dCustOpen" data-id="${c.id}">${esc(c.name)}</button></td><td>${telLink(c.phone)}</td>
        ${D_LIST.map(([lk, k]) => `<td><select class="dsel" data-dcs="${c.id}" data-f="${k}">${dOpts(D.lists[lk], c[k], '-')}</select></td>`).join('')}
        <td class="r b">${c.bal > 0.01 ? baht(c.bal) : c.credit > 0.01 ? `<span class="okc">เครดิต ${baht(c.credit)}</span>` : '<span class="okc">0</span>'}</td>
        <td class="r">${c.maxDays ? `<span class="dday">${c.maxDays}</span>` : ''}</td><td>${dateTH(c.nextDue)}</td><td>${dateTH(c.lastPay)}</td>
        <td class="note" title="${esc(c.note || '')}">${esc(c.note || '')}</td></tr>`).join('')}</tbody></table></div>
    ${rows.length > show.length ? `<button class="big" data-act="dMore">แสดงเพิ่ม (${num(rows.length - show.length)})</button>` : ''}
    ${!rows.length ? '<div class="empty"><i>👥</i><b>ไม่พบลูกค้า</b><span>ลองล้างตัวกรอง หรือกด ＋ ลูกค้า</span></div>' : ''}</section>`;
}

/* ---------- ใบหนี้ ---------- */
function dInvRows() {
  const q = (state.dQ || '').trim().toLowerCase(), f = state.dIF || {};
  return state.debt.inv.filter(i => (!q || [i.inv_no, i.cust?.name, i.cust?.phone, i.note, i.description].some(x => String(x || '').toLowerCase().includes(q)))
    && (!f.st || (f.st === 'owe' ? i.bal > 0.01 : i.st === f.st)) && (f.b == null || f.b === '' || i.bucket === +f.b))
    .sort((a, b) => (b.over - a.over) || (b.bal - a.bal) || String(b.inv_date).localeCompare(String(a.inv_date)));
}
function dInvHtml() {
  const f = state.dIF || {}, rows = dInvRows(), show = rows.slice(0, state.dShow || 200), BL = { 0: 'ยังไม่ครบกำหนด', 1: 'เกิน 1–30 วัน', 2: '31–60 วัน', 3: '61–90 วัน', 4: 'เกิน 90 วัน', 9: 'ไม่มีวันครบกำหนด' };
  return `<section class="card dcard"><div class="dbar">
      <input type="search" placeholder="ค้นหา เลขที่ / ลูกค้า / โทร / หมายเหตุ" data-bind="dQ" value="${esc(state.dQ || '')}" class="dq">
      <div class="rchips">${[['', 'ทั้งหมด'], ['owe', 'ยังค้าง'], ['overdue', 'เกินกำหนด'], ['open', 'ยังไม่ครบกำหนด'], ['paid', 'ชำระแล้ว'], ['cancelled', 'ยกเลิก'], ['draft', 'ร่าง']].map(([k, l]) => `<button class="rchip ${(f.st || '') === k ? 'on' : ''}" data-act="dIst" data-k="${k}">${l}</button>`).join('')}</div>
      ${f.b != null && f.b !== '' ? `<button class="rchip on" data-act="dPickInv" data-b="">${BL[f.b]} ✕</button>` : ''}</div>
    <p class="hint" style="margin:8px 0">${num(rows.length)} ใบ · ยอดหนี้ ${baht(Math.round(rows.reduce((a, i) => a + (i.state === 'active' ? Number(i.amount) : 0), 0)))} · คงเหลือ <b>${baht(Math.round(rows.reduce((a, i) => a + Math.max(0, i.bal), 0)))}</b> บาท</p>
    <div class="dtw"><table class="dt"><thead><tr><th>เลขที่</th><th>วันที่</th><th>ลูกค้า</th><th class="r">ยอดหนี้</th><th class="r">รับแล้ว</th><th class="r">คงเหลือ</th><th>ครบกำหนด</th><th class="r">เกิน (วัน)</th><th>สถานะ</th><th>หมายเหตุ</th><th></th></tr></thead><tbody>
      ${show.map(i => `<tr class="${i.st === 'overdue' ? 'over' : i.st === 'paid' ? 'clear' : i.st === 'cancelled' || i.st === 'draft' ? 'void' : ''}">
        <td class="code">${esc(i.inv_no)}</td><td>${dateTH(i.inv_date)}</td><td><button class="lnk" data-act="dCustOpen" data-id="${i.customer_id}">${esc(i.cust?.name || '?')}</button></td>
        <td class="r">${baht(i.amount)}</td><td class="r">${i.paid ? baht(i.paid) : ''}</td><td class="r b">${i.state === 'active' ? baht(i.bal) : ''}</td>
        <td>${dateTH(i.due_date)}</td><td class="r">${i.over ? `<span class="dday">${i.over}</span>` : ''}</td><td>${dStBadge(i.st)}</td><td class="note" title="${esc(i.note || '')}">${esc(i.note || '')}</td>
        <td class="r nowrap">${i.bal > 0.01 ? `<button class="sm" data-act="dPayNew" data-inv="${i.id}">รับชำระ</button><button class="sm ghost" data-act="dDue" data-id="${i.id}" title="เลื่อนนัด">📅</button>` : ''}<button class="sm ghost" data-act="dInvEdit" data-id="${i.id}" title="แก้ไข">✎</button></td></tr>`).join('')}</tbody></table></div>
    ${rows.length > show.length ? `<button class="big" data-act="dMore">แสดงเพิ่ม (${num(rows.length - show.length)})</button>` : ''}
    ${!rows.length ? '<div class="empty"><i>🧾</i><b>ไม่พบใบหนี้</b></div>' : ''}</section>`;
}

/* ---------- รับชำระ ---------- */
function dPayRows() {
  const q = (state.dQ || '').trim().toLowerCase(), m = state.dPM ?? todayISO().slice(0, 7);
  return state.debt.pay.filter(p => (!m || p.pay_date.slice(0, 7) === m) && (!state.dPen || Number(p.penalty) > 0) && (!q || [p.ref, p.inv?.inv_no, p.cust?.name, p.note, p.method].some(x => String(x || '').toLowerCase().includes(q))));
}
function dPayHtml() {
  const rows = dPayRows(), show = rows.slice(0, state.dShow || 200), m = state.dPM ?? todayISO().slice(0, 7);
  const sum = rows.reduce((a, p) => a + Number(p.amount), 0), pen = rows.reduce((a, p) => a + Number(p.penalty || 0), 0), byM = new Map(); rows.forEach(p => byM.set(p.method || '-', (byM.get(p.method || '-') || 0) + Number(p.amount)));
  return `<section class="card dcard"><div class="dbar">
      <label class="dmon">เดือน<input type="month" data-bind="dPM" value="${m}"></label><button class="rchip ${m ? '' : 'on'}" data-act="dPMall">ทุกเดือน</button><button class="rchip ${state.dPen ? 'on' : ''}" data-act="dPenOnly">เฉพาะมีค่าปรับ</button>
      <input type="search" placeholder="ค้นหา อ้างอิง / เลขที่ / ลูกค้า / หมายเหตุ" data-bind="dQ" value="${esc(state.dQ || '')}" class="dq"></div>
    <p class="hint" style="margin:8px 0" id="dPaySum">${num(rows.length)} รายการ · รวม <b>${baht(sum)}</b> บาท · ค่าปรับรวม <b>${baht(pen)}</b> บาท ${[...byM].map(([k, v]) => `· ${esc(k)} ${baht(v)}`).join(' ')} · <small>ช่องค่าปรับพิมพ์ได้เลย บันทึกเมื่อกด Enter หรือออกจากช่อง</small></p>
    <div class="dtw"><table class="dt"><thead><tr><th>วันที่รับ</th><th>อ้างอิง (สลิป)</th><th>เลขที่ใบ</th><th>ลูกค้า</th><th class="r">จำนวนเงิน</th><th class="r">ค่าปรับ</th><th>วิธีชำระ</th><th>ประเภท</th><th>หมายเหตุ</th><th>ผู้บันทึก</th><th></th></tr></thead><tbody>
      ${show.map(p => `<tr><td>${dateTH(p.pay_date)}</td><td class="code sm">${esc(p.ref || '')}</td><td class="code">${esc(p.inv?.inv_no || '?')}</td>
        <td>${p.cust ? `<button class="lnk" data-act="dCustOpen" data-id="${p.cust.id}">${esc(p.cust.name)}</button>` : ''}</td><td class="r b">${baht(p.amount)}</td>
        <td class="r"><input class="dpen" type="number" inputmode="decimal" min="0" step="1" data-dpen="${p.id}" value="${Number(p.penalty) ? Number(p.penalty) : ''}" placeholder="0" aria-label="ค่าปรับ"></td>
        <td>${esc(p.method || '')}</td><td>${D_KIND[p.kind] || p.kind}</td><td class="note" title="${esc(p.note || '')}">${esc(p.note || '')}</td><td class="muted">${esc(p.by_name || '')}</td>
        <td class="r nowrap"><button class="sm ghost" data-act="dPayEdit" data-id="${p.id}" title="แก้ไข">✎</button><button class="sm ghost" data-act="dPayDel" data-id="${p.id}" title="ลบ">🗑</button></td></tr>`).join('')}</tbody></table></div>
    ${rows.length > show.length ? `<button class="big" data-act="dMore">แสดงเพิ่ม (${num(rows.length - show.length)})</button>` : ''}
    ${!rows.length ? `<div class="empty"><i>💵</i><b>ไม่มีรายการรับชำระ${m ? 'ในเดือนนี้' : ''}</b><span>กด ＋ รับชำระ ด้านบน</span></div>` : ''}</section>`;
}

/* ---------- ตั้งค่า / นำเข้า / ส่งออก ---------- */
function dSetHtml() {
  const L = state.debt.lists, LL = [...D_LIST.map(([k, , l]) => [k, l]), ['method', 'วิธีชำระ']];
  return `<div class="dgrid">
    <section class="card dcard"><h3>นำเข้าจากไฟล์ Excel ระบบลูกหนี้</h3>
      <p class="hint">เลือกไฟล์ .xlsx “ระบบลูกหนี้และกระแสเงินสด” (แท็บ ลูกค้า · ลูกหนี้ · รับชำระ) หรือ Seed.gs · ระบบจะแสดงจำนวนก่อนยืนยัน<br>นำเข้าซ้ำได้: ลูกค้าเทียบตามชื่อ · ใบหนี้ตามเลขที่ · รับชำระที่ซ้ำ (อ้างอิง+วันที่+ใบ+ยอดเดียวกัน) จะข้าม</p>
      <label class="filebtn primary"><input type="file" id="dImpFile" accept=".xlsx,.gs,.json,.js,.txt" hidden>📂 เลือกไฟล์ Excel หรือ Seed.gs</label>
      <p class="hint" style="margin-top:8px">รองรับไฟล์ Seed.gs จากเว็บแอป Google Apps Script ด้วย (ข้อมูลชุดเดียวกัน)</p></section>
    <section class="card dcard"><h3>ข้อความทวงถาม</h3><p class="hint">ใช้กับปุ่ม 💬 ข้อความ ในหน้าข้อมูลลูกค้า</p><button data-act="dMsgEdit">✎ แก้ข้อความทวงถาม</button></section>
    <section class="card dcard"><h3>ส่งออก</h3><p class="hint">ดาวน์โหลด Excel 3 แท็บ (ลูกค้า · ใบหนี้ · รับชำระ) พร้อมยอดคงเหลือ ณ วันนี้</p>
      <button data-act="dExport">⬇️ ส่งออก Excel ทั้งหมด</button></section>
    <section class="card dcard span2"><h3>รายการตัวเลือก</h3><p class="hint">หนึ่งบรรทัดต่อหนึ่งตัวเลือก · ลูกค้าที่ใช้ค่าที่ลบไปแล้วยังเก็บค่าเดิมไว้</p>
      <div class="dlists">${LL.map(([k, l]) => `<label>${l}<textarea data-dl="${k}" rows="6">${esc((L[k] || []).join('\n'))}</textarea></label>`).join('')}</div>
      <button class="primary" data-act="dListSave">บันทึกรายการตัวเลือก</button></section></div>`;
}

/* ---------- หน้าต่างลูกค้า (ข้อมูล + ประวัติ) ---------- */
function dCustDlg(id) {
  const D = state.debt, c = id ? dCust(id) : null, inv = c ? D.inv.filter(i => i.customer_id === c.id).sort((a, b) => String(b.inv_date).localeCompare(String(a.inv_date))) : [];
  const pays = c ? D.pay.filter(p => p.cust?.id === c.id) : [];
  showDialog(`<div class="ddlg"><div class="ddlg-h"><h2>${c ? esc(c.name) : 'เพิ่มลูกค้า'}${c?.code ? ` <small class="code">${esc(c.code)}</small>` : ''}</h2><button class="zv-x dk" data-act="closeDlg" aria-label="ปิด">✕</button></div>
    ${c ? `<div class="dkpis sm"><div class="kpi"><b>${baht(c.bal)}</b><span>คงเหลือ</span></div><div class="kpi warn"><b>${baht(c.overAmt)}</b><span>เกินกำหนด${c.maxDays ? ` · ${c.maxDays} วัน` : ''}</span></div>
      <div class="kpi"><b>${dateTH(c.nextDue) || '-'}</b><span>ครบกำหนดถัดไป</span></div><div class="kpi ok"><b>${dateTH(c.lastPay) || '-'}</b><span>รับชำระล่าสุด</span></div></div>` : ''}
    <div class="dform">
      <label>ชื่อลูกค้า *<input id="dcName" value="${esc(c?.name || '')}" maxlength="160"></label>
      <label>โทรศัพท์<input id="dcPhone" value="${esc(c?.phone || '')}" inputmode="tel"></label>
      ${D_LIST.map(([lk, k, l]) => `<label>${l}<select id="dc_${k}">${dOpts(D.lists[lk], c?.[k])}</select></label>`).join('')}
      <label>อีเมล<input id="dcEmail" value="${esc(c?.email || '')}" inputmode="email"></label>
      <label class="w2">หมายเหตุ<textarea id="dcNote" rows="2">${esc(c?.note || '')}</textarea></label></div>
    <div class="row" style="margin:10px 0 0">${c && !inv.length ? `<button class="danger" data-act="dCustDel" data-id="${c.id}" style="flex:0 0 auto">🗑 ลบ</button>` : ''}${c ? `<button data-act="dNote" data-c="${c.id}" style="flex:0 0 auto">📝 โน้ต (${c.notes.length})</button><button data-act="dCustPrint" data-id="${c.id}" style="flex:0 0 auto">🖨 พิมพ์รายงาน</button>${c.bal > 0.01 ? `<button data-act="dMsg" data-c="${c.id}" style="flex:0 0 auto">💬 ข้อความ</button>` : ''}` : ''}<button class="primary" data-act="dCustSave" data-id="${c?.id || ''}">บันทึกข้อมูลลูกค้า</button></div>
    ${c ? `<h3 class="dsub">ใบหนี้ (${inv.length}) <button class="sm" data-act="dInvNew" data-c="${c.id}">＋ ใบหนี้</button></h3>
      ${inv.length ? `<div class="dtw"><table class="dt"><thead><tr><th>เลขที่</th><th>วันที่</th><th class="r">ยอดหนี้</th><th class="r">รับแล้ว</th><th class="r">คงเหลือ</th><th>ครบกำหนด</th><th>สถานะ</th><th></th></tr></thead><tbody>
        ${inv.map(i => `<tr><td class="code">${esc(i.inv_no)}</td><td>${dateTH(i.inv_date)}</td><td class="r">${baht(i.amount)}</td><td class="r">${baht(i.paid)}</td><td class="r b">${i.state === 'active' ? baht(i.bal) : ''}</td>
          <td>${dateTH(i.due_date)}${i.over ? ` <span class="dday">${i.over}</span>` : ''}</td><td>${dStBadge(i.st)}</td>
          <td class="r nowrap">${i.bal > 0.01 ? `<button class="sm" data-act="dPayNew" data-inv="${i.id}">รับชำระ</button><button class="sm ghost" data-act="dDue" data-id="${i.id}" title="เลื่อนนัด">📅</button>` : ''}<button class="sm ghost" data-act="dInvEdit" data-id="${i.id}">✎</button></td></tr>
          ${i.note ? `<tr class="sub"><td colspan="8">📝 ${esc(i.note)}</td></tr>` : ''}`).join('')}</tbody></table></div>` : '<p class="muted">ยังไม่มีใบหนี้</p>'}
      <h3 class="dsub">ประวัติรับชำระ (${pays.length}) · รวม ${baht(pays.reduce((a, p) => a + Number(p.amount), 0))} บาท</h3>
      ${pays.length ? `<div class="dtw"><table class="dt"><thead><tr><th>วันที่</th><th>อ้างอิง</th><th>เลขที่ใบ</th><th class="r">จำนวน</th><th class="r">ค่าปรับ</th><th>วิธี</th><th>หมายเหตุ</th><th></th></tr></thead><tbody>
        ${pays.map(p => `<tr><td>${dateTH(p.pay_date)}</td><td class="code sm">${esc(p.ref || '')}</td><td class="code">${esc(p.inv?.inv_no || '')}</td><td class="r b">${baht(p.amount)}</td><td class="r">${Number(p.penalty) ? baht(p.penalty) : ''}</td><td>${esc(p.method || '')}</td><td class="note">${esc(p.note || '')}</td>
          <td class="r nowrap"><button class="sm ghost" data-act="dPayEdit" data-id="${p.id}">✎</button></td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">ยังไม่มีการรับชำระ</p>'}` : ''}</div>`, 'ddlgw');
}
function dInvDlg(id, custId) {
  const D = state.debt, i = id ? dInv(id) : null, c = i?.cust || (custId ? dCust(custId) : null);
  showDialog(`<div class="ddlg"><div class="ddlg-h"><h2>${i ? 'แก้ไขใบหนี้' : 'เพิ่มใบหนี้ / สัญญา'}</h2><button class="zv-x dk" data-act="closeDlg" aria-label="ปิด">✕</button></div>
    <div class="dform">
      <label>เลขที่ใบหนี้ / สัญญา *<input id="diNo" value="${esc(i?.inv_no || '')}" maxlength="60"></label>
      <label>ลูกค้า *<input id="diCust" list="diCustL" value="${esc(c?.name || '')}" placeholder="พิมพ์ชื่อ แล้วเลือก"><datalist id="diCustL">${D.cust.map(x => `<option value="${esc(x.name)}">${esc(x.code || '')} ${esc(x.phone || '')}</option>`).join('')}</datalist></label>
      <label>วันที่ออก *<input id="diDate" type="date" value="${i?.inv_date || todayISO()}"></label>
      <label>วันครบกำหนด / วันนัดชำระ<input id="diDue" type="date" value="${i?.due_date || ''}"></label>
      <label>ยอดหนี้ (บาท) *<input id="diAmt" type="number" inputmode="decimal" min="0" step="0.01" value="${i ? Number(i.amount) : ''}"></label>
      <label>สถานะ<select id="diState">${[['active', 'ปกติ'], ['draft', 'ร่าง (ไม่นับยอด)'], ['cancelled', 'ยกเลิก (ไม่นับยอด)']].map(([k, l]) => `<option value="${k}" ${(i?.state || 'active') === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label class="w2">รายละเอียด<input id="diDesc" value="${esc(i?.description || '')}" placeholder="เช่น รุ่นเครื่อง / จำนวนงวด"></label>
      <label class="w2">หมายเหตุ<textarea id="diNote" rows="2">${esc(i?.note || '')}</textarea></label></div>
    ${i ? `<p class="hint">รับแล้ว ${baht(i.paid)} · คงเหลือ ${baht(i.bal)} บาท</p>` : ''}
    <div class="row" style="margin:10px 0 0">${i && !i.paid ? `<button class="danger" data-act="dInvDel" data-id="${i.id}" style="flex:0 0 auto">🗑 ลบ</button>` : ''}${i ? `<button data-act="dInvDup" data-id="${i.id}" style="flex:0 0 auto" title="สร้างใบใหม่ลูกค้าเดิม ยอดเดิม">⧉ คัดลอกเป็นใบใหม่</button>` : ''}<button data-act="closeDlg">ยกเลิก</button><button class="primary" data-act="dInvSave" data-id="${i?.id || ''}">บันทึก</button></div></div>`, 'ddlgw sm');
}
const dInvLabel = i => `${i.inv_no} · ${i.cust?.name || '?'} · คงเหลือ ${baht(i.bal)}`;
function dPayDlg(id, invId) {
  const D = state.debt, p = id ? D.pay.find(x => x.id === +id) : null, i = p ? p.inv : invId ? dInv(invId) : null;
  const opts = D.inv.filter(x => x.state === 'active' && (x.bal > 0.01 || x.id === i?.id)).sort((a, b) => (a.cust?.name || '').localeCompare(b.cust?.name || '', 'th'));
  showDialog(`<div class="ddlg"><div class="ddlg-h"><h2>${p ? 'แก้ไขรับชำระ' : 'บันทึกรับชำระ'}</h2><button class="zv-x dk" data-act="closeDlg" aria-label="ปิด">✕</button></div>
    <div class="dform">
      <label class="w2">ใบหนี้ / ลูกค้า *<input id="dpInv" list="dpInvL" value="${i ? esc(dInvLabel(i)) : ''}" placeholder="พิมพ์ชื่อลูกค้า หรือเลขที่ใบ แล้วเลือก" autocomplete="off">
        <datalist id="dpInvL">${opts.map(x => `<option value="${esc(dInvLabel(x))}">`).join('')}</datalist></label>
      <div class="w2" id="dpInfo">${i ? dPayInfo(i) : ''}</div>
      <label>วันที่รับ *<input id="dpDate" type="date" value="${p?.pay_date || todayISO()}"></label>
      <label>จำนวนเงิน (บาท) *<input id="dpAmt" type="number" inputmode="decimal" min="0" step="0.01" value="${p ? Number(p.amount) : ''}"><span class="dquick" id="dpQuick">${i ? dPayQuick(i) : ''}</span></label>
      <label>ค่าปรับ (บาท)<input id="dpPen" type="number" inputmode="decimal" min="0" step="1" value="${p && Number(p.penalty) ? Number(p.penalty) : ''}" placeholder="0"><span class="dquick">${[50, 100].map(v => `<button type="button" class="sm ghost" data-act="dSetPen" data-v="${v}">${v}</button>`).join('')}<button type="button" class="sm ghost" data-act="dSetPen" data-v="">ไม่มี</button></span></label>
      <label>วิธีชำระ<select id="dpMethod">${dOpts(D.lists.method, p?.method || (D.lists.method || [])[0], '-')}</select></label>
      <label>ประเภท<select id="dpKind">${Object.entries(D_KIND).map(([k, l]) => `<option value="${k}" ${(p?.kind || 'pay') === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label>อ้างอิง / เลขสลิป<input id="dpRef" value="${esc(p?.ref || '')}"></label>
      <label>หมายเหตุ<input id="dpNote" value="${esc(p?.note || '')}" list="dpNoteL" placeholder="เช่น ไม่มีค่าปรับ / มีค่าปรับ 50 บาท"><datalist id="dpNoteL">${[...new Set(D.pay.map(x => x.note).filter(Boolean))].slice(0, 30).map(n => `<option value="${esc(n)}">`).join('')}</datalist>
        <span class="dquick">${(() => { const m = new Map(); D.pay.forEach(x => x.note && m.set(x.note, (m.get(x.note) || 0) + 1)); return [...m].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([n]) => `<button type="button" class="sm ghost" data-act="dSetNote" data-v="${esc(n)}">${esc(n)}</button>`).join(''); })()}</span></label></div>
    <div class="row" style="margin:10px 0 0"><button data-act="closeDlg">ยกเลิก</button><button class="primary" data-act="dPaySave" data-id="${p?.id || ''}">บันทึกรับชำระ</button></div></div>`, 'ddlgw sm');
  setTimeout(() => { if (!i) $('#dpInv')?.focus(); else $('#dpAmt')?.focus(); }, 60);
}
function dPayQuick(i) {
  const last = state.debt.pay.filter(p => p.invoice_id === i.id)[0];
  return (i.bal > 0.01 ? `<button type="button" class="sm ghost" data-act="dSetAmt" data-v="${i.bal}">เต็มยอด ${baht(i.bal)}</button>` : '') + (last ? `<button type="button" class="sm ghost" data-act="dSetAmt" data-v="${Number(last.amount)}">เท่างวดล่าสุด ${baht(last.amount)}</button>` : '');
}
function dPayInfo(i) {
  const last = state.debt.pay.filter(p => p.invoice_id === i.id)[0];
  return `<div class="dinfo"><span>${esc(i.cust?.name || '')} ${telLink(i.cust?.phone)}</span><span>ยอดหนี้ ${baht(i.amount)} · รับแล้ว ${baht(i.paid)} · <b>คงเหลือ ${baht(i.bal)}</b></span>
    <span>ครบกำหนด ${dateTH(i.due_date) || '-'}${i.over ? ` · <span class="dday">เกิน ${i.over} วัน</span>` : ''}${last ? ` · รับล่าสุด ${dateTH(last.pay_date)} (${baht(last.amount)})` : ''}</span></div>`;
}
const dFindInv = v => { v = (v || '').trim(); if (!v) return null; const D = state.debt;
  return D.inv.find(x => dInvLabel(x) === v) || D.inv.find(x => x.inv_no === v) || D.inv.find(x => x.inv_no === v.split(' · ')[0]) || null; };
function dDueDlg(id) {
  const i = dInv(id); if (!i) return;
  showDialog(`<h2>เลื่อนวันนัดชำระ</h2><p class="hint">${esc(i.cust?.name || '')} · ${esc(i.inv_no)} · คงเหลือ ${baht(i.bal)} บาท</p>
    <label>วันนัดใหม่<input id="ddDate" type="date" value="${i.due_date || todayISO()}"></label>
    <label>หมายเหตุ (ถ้ามี)<input id="ddNote" placeholder="เช่น ลูกค้านัดจ่ายวันที่ 10"></label>
    <div class="row" style="margin:12px 0 0"><button data-act="closeDlg">ยกเลิก</button><button class="primary" data-act="dDueSave" data-id="${i.id}">บันทึกวันนัด</button></div>`);
}

function dCustPrint(id) {
  const D = state.debt, c = dCust(id); if (!c) return;
  const inv = D.inv.filter(i => i.customer_id === c.id).sort((a, b) => String(a.inv_date).localeCompare(String(b.inv_date))), pays = D.pay.filter(p => p.cust?.id === c.id).slice().reverse();
  const w = openWin(); if (!w) return;
  const body = `<section>${sheetHead({ title: 'รายงานลูกค้า', en: 'Customer Statement', no: c.code || '-', sub: `ข้อมูล ณ ${dateTH(todayISO())}` })}
    ${metaGrid([['ชื่อลูกค้า', esc(c.name)], ['โทรศัพท์', esc(c.phone || '-')], ['การติดต่อ', esc(c.contact_status || '-')], ['สถานะบัญชี', esc(c.account_status || '-')], ['สถานะสัญญา', esc(c.contract_status || '-')], ['การชำระ', esc(c.pay_status || '-')], ['หมายเหตุ', esc(c.note || ''), 1]])}
    <div class="total" style="justify-content:flex-start;gap:28px"><span>คงเหลือ<b>${baht(c.bal)}</b>บาท</span><span>เกินกำหนด<b>${baht(c.overAmt)}</b>บาท</span>${c.maxDays ? `<span>ค้างนานสุด<b>${c.maxDays}</b>วัน</span>` : ''}</div>
    <table><thead><tr><th class="n">#</th><th>เลขที่ใบ / สัญญา</th><th>วันที่ออก</th><th>ครบกำหนด</th><th class="r">ยอดหนี้</th><th class="r">รับแล้ว</th><th class="r">คงเหลือ</th><th>สถานะ</th></tr></thead><tbody>
      ${inv.map((i, k) => `<tr><td class="n">${String(k + 1).padStart(2, '0')}</td><td class="imei">${esc(i.inv_no)}</td><td>${dateTH(i.inv_date)}</td><td>${dateTH(i.due_date)}</td><td class="r">${baht(i.amount)}</td><td class="r">${baht(i.paid)}</td><td class="r"><b>${i.state === 'active' ? baht(i.bal) : '-'}</b></td><td>${D_ST[i.st]}${i.over ? ` (${i.over} วัน)` : ''}</td></tr>`).join('')}</tbody></table>
    <h3 style="margin:16px 0 6px;font-size:14px">รายการรับชำระ (${pays.length})</h3>
    <table><thead><tr><th class="n">#</th><th>วันที่รับ</th><th>เลขที่ใบ</th><th>อ้างอิง</th><th>วิธี</th><th>หมายเหตุ</th><th class="r">จำนวนเงิน</th><th class="r">ค่าปรับ</th></tr></thead><tbody>
      ${pays.length ? pays.map((p, k) => `<tr><td class="n">${String(k + 1).padStart(2, '0')}</td><td>${dateTH(p.pay_date)}</td><td class="imei">${esc(p.inv?.inv_no || '')}</td><td>${esc(p.ref || '')}</td><td>${esc(p.method || '')}</td><td>${esc(p.note || '')}</td><td class="r">${baht(p.amount)}</td><td class="r">${Number(p.penalty) ? baht(p.penalty) : ''}</td></tr>`).join('') : '<tr><td colspan="8" style="text-align:center;color:#888">ยังไม่มีการรับชำระ</td></tr>'}</tbody>
      <tfoot><tr><td colspan="6" class="r"><b>รวม</b></td><td class="r"><b>${baht(pays.reduce((a, p) => a + Number(p.amount), 0))}</b></td><td class="r"><b>${baht(pays.reduce((a, p) => a + Number(p.penalty || 0), 0))}</b></td></tr></tfoot></table>
    ${c.notes.length ? `<h3 style="margin:16px 0 6px;font-size:14px">โน้ตติดตาม (${c.notes.length})</h3><table><thead><tr><th style="width:22%">วันที่</th><th>โน้ต</th><th style="width:16%">ผู้บันทึก</th></tr></thead><tbody>${c.notes.map(n => `<tr><td>${dNoteWhen(n.created_at)}</td><td>${esc(n.note)}</td><td>${esc(n.by_name || '')}</td></tr>`).join('')}</tbody></table>` : ''}</section>`;
  writePrint(w, 'ST-' + (c.code || c.id), body);
}

/* ---------- นำเข้าไฟล์ Excel ---------- */
const xDate = v => { const r = xDate0(v), y = r ? +r.split('-')[0] : 0; return y >= 1990 && y <= 2200 ? r : null; }; // ปีผิดรูป (เช่น 206) ถือว่าไม่มีวันที่
const xDate0 = v => { v = String(v ?? '').trim(); if (!v) return null;
  if (/^\d+(\.\d+)?$/.test(v)) { const n = Math.floor(+v); if (n > 20000 && n < 80000) return new Date(Date.UTC(1899, 11, 30) + n * 864e5).toISOString().slice(0, 10); return null; }
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(v); if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/.exec(v); if (m) { let y = +m[3]; if (y < 100) y += 2000; if (y > 2400) y -= 543; return `${y}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`; }
  return null; };
const xNum = v => { const n = Number(String(v ?? '').replace(/[, ฿]/g, '')); return Number.isFinite(n) ? n : null; };
function parseDebtBook(book) {
  const sh = n => book.sheets.find(s => s.name.trim() === n);
  const sc = sh('ลูกค้า'), si = sh('ลูกหนี้'), sp = sh('รับชำระ');
  if (!sc || !si || !sp) throw new Error('ไม่พบแท็บ ลูกค้า / ลูกหนี้ / รับชำระ — ไฟล์นี้ไม่ใช่ “ระบบลูกหนี้” หรือชื่อแท็บถูกเปลี่ยน');
  const t = (r, k) => String((r || [])[k] ?? '').trim();
  if (!/ชื่อลูกค้า/.test(t(sc.rows[3], 2)) || !/เลขที่ใบ/.test(t(si.rows[5], 1)) || !/เลขที่ใบ/.test(t(sp.rows[5], 3))) throw new Error('หัวตารางไม่ตรงกับไฟล์ระบบลูกหนี้ (v4.x) — ตรวจว่าไม่ได้แทรก/ลบคอลัมน์');
  const customers = [], invoices = [], payments = [], warn = [];
  sc.rows.slice(4).forEach(r => { const name = t(r, 2); if (!name) return;
    customers.push({ code: t(r, 1), name, contact_status: t(r, 3), account_status: t(r, 4), contract_status: t(r, 5), pay_status: t(r, 6), credit_limit: xNum(t(r, 7)) || '', phone: t(r, 8), email: t(r, 9), note: t(r, 10) }); });
  si.rows.slice(6).forEach((r, k) => { const no = t(r, 1); if (!no) return;
    const P = t(r, 15), state = P === 'ร่าง' ? 'draft' : P === 'ยกเลิก' ? 'cancelled' : 'active';
    let inv_date = xDate(t(r, 2)), due_date = xDate(t(r, 14)), note = state === 'active' ? P : '';
    if (!inv_date && due_date) { const raw = t(r, 2); inv_date = due_date; note = (note ? note + ' ' : '') + '(ไฟล์เดิมไม่มีวันที่ออก ใช้วันครบกำหนด)'; warn.push(`ใบ ${no}: ${raw ? `วันที่ออกไม่ถูกต้อง (${xDate0(raw) || raw})` : 'ไม่มีวันที่ออก'} ใช้วันครบกำหนดแทน`); }
    const amount = xNum(t(r, 12)) ?? xNum(t(r, 6));
    invoices.push({ inv_no: no, inv_date, customer: t(r, 3), description: t(r, 5), amount, due_date, state, note, _row: k + 7 }); });
  sp.rows.slice(6).forEach(r => { const inv = t(r, 3), ref = t(r, 1); if (!inv && !ref) return;
    payments.push({ ref, pay_date: xDate(t(r, 2)), inv_no: inv, amount: xNum(t(r, 5)), method: t(r, 6), note: t(r, 7), kind: t(r, 9) === 'ลดหนี้' ? 'credit' : 'pay' }); });
  // ตรวจช่อง “รับชำระแล้ว” (Q) ที่ถูกพิมพ์ทับสูตร — ระบบใหม่ยึดรายการรับชำระจริง
  const ps = new Map(); payments.forEach(p => ps.set(p.inv_no, (ps.get(p.inv_no) || 0) + (p.amount || 0)));
  si.rows.slice(6).forEach(r => { const no = t(r, 1), q = xNum(t(r, 16)); if (no && q != null && Math.abs(q - (ps.get(no) || 0)) > 0.01) warn.push(`ใบ ${no}: Excel รับแล้ว ${baht(q)} แต่รายการรับชำระรวม ${baht(ps.get(no) || 0)} — ระบบใช้ยอดจากรายการรับชำระ`); });
  return { customers, invoices, payments, warn };
}
// ไฟล์ Seed.gs จากเว็บแอป Google Apps Script (JSON ชุดเดียวกับ Excel)
function parseDebtSeed(text) {
  const a = text.indexOf('{', text.indexOf('return')), b = text.lastIndexOf('}', text.lastIndexOf('}') - 1);
  let j; try { j = JSON.parse(text.slice(a, b + 1)); } catch { try { j = JSON.parse(text); } catch { throw new Error('อ่านไฟล์ Seed ไม่ได้'); } }
  if (!Array.isArray(j.customers) || !Array.isArray(j.invoices)) throw new Error('ไฟล์นี้ไม่มีข้อมูล customers / invoices');
  const s = v => String(v ?? '').trim(), warn = [], lists = j.config?.lists;
  const customers = j.customers.filter(c => s(c.name)).map(c => ({ code: s(c.code), name: s(c.name), contact_status: s(c.status), account_status: s(c.acct), contract_status: s(c.contract), pay_status: s(c.term), credit_limit: xNum(c.limit) || '', phone: s(c.phone), email: s(c.email), note: s(c.note) }));
  const invoices = j.invoices.filter(i => s(i.no)).map(i => { const F = s(i.flag), state = F === 'ร่าง' ? 'draft' : F === 'ยกเลิก' ? 'cancelled' : 'active';
    let inv_date = xDate(i.date), due_date = xDate(i.due), note = state === 'active' ? F : '';
    if ((!inv_date || inv_date < '1990') && due_date) { inv_date = due_date; note = (note ? note + ' ' : '') + '(ไฟล์เดิมไม่มีวันที่ออก ใช้วันครบกำหนด)'; warn.push(`ใบ ${s(i.no)}: วันที่ออกไม่ถูกต้อง ใช้วันครบกำหนดแทน`); }
    return { inv_no: s(i.no), inv_date, customer: s(i.customer), description: s(i.desc), amount: (xNum(i.base) || 0) + (xNum(i.vat) || 0), due_date, state, note, _pm: s(i.paidManual) === '' ? null : xNum(i.paidManual) }; });
  const payments = (j.payments || []).filter(p => s(p.invoice) || s(p.ref)).map(p => ({ ref: s(p.ref), pay_date: xDate(p.date), inv_no: s(p.invoice), amount: xNum(p.amount), method: s(p.method), note: s(p.note), kind: s(p.type) === 'ลดหนี้' ? 'credit' : 'pay' }));
  const ps = new Map(); payments.forEach(p => ps.set(p.inv_no, (ps.get(p.inv_no) || 0) + (p.amount || 0)));
  invoices.forEach(i => { if (i._pm != null && Math.abs(i._pm - (ps.get(i.inv_no) || 0)) > 0.01) warn.push(`ใบ ${i.inv_no}: กรอกเองว่ารับแล้ว ${baht(i._pm)} แต่รายการรับชำระรวม ${baht(ps.get(i.inv_no) || 0)} — ระบบใช้ยอดจากรายการรับชำระ`); delete i._pm; });
  if ((j.expenses || []).length) warn.push(`รายจ่าย (Cashflow) ${j.expenses.length} รายการ ไม่นำเข้า`);
  return { customers, invoices, payments, warn, lists };
}
async function readDebtFile(f) {
  try {
    const isSeed = /\.(gs|js|json|txt)$/i.test(f.name);
    const d = isSeed ? parseDebtSeed(await f.text()) : parseDebtBook(await XL.readXlsx(await f.arrayBuffer()));
    const amt = d.invoices.filter(i => i.state === 'active').reduce((a, i) => a + (i.amount || 0), 0), paid = d.payments.reduce((a, p) => a + (p.amount || 0), 0);
    state.dImp = d;
    showDialog(`<h2>ตรวจก่อนนำเข้า</h2><p class="hint">ไฟล์: ${esc(f.name)}</p>
      <div class="dkpis sm"><div class="kpi"><b>${num(d.customers.length)}</b><span>ลูกค้า</span></div><div class="kpi"><b>${num(d.invoices.length)}</b><span>ใบหนี้ · ${baht(amt)} บาท</span></div>
        <div class="kpi"><b>${num(d.payments.length)}</b><span>รับชำระ · ${baht(paid)} บาท</span></div><div class="kpi"><b>${baht(amt - paid)}</b><span>คงเหลือโดยประมาณ</span></div></div>
      ${d.warn.length ? `<div class="dbanner" style="margin:8px 0"><b>หมายเหตุ</b><br>${d.warn.slice(0, 8).map(esc).join('<br>')}</div>` : ''}
      ${d.lists ? `<label class="ptick" style="display:block;margin:6px 0"><input type="checkbox" id="dImpLists" checked><span>ใช้รายการตัวเลือก (สถานะต่างๆ / วิธีชำระ) จากไฟล์</span></label>` : ''}
      <p class="hint">ข้อมูลที่มีอยู่แล้วจะถูกอัปเดต ไม่สร้างซ้ำ · คอลัมน์ VAT / หัก ณ ที่จ่าย / Cashflow ไม่นำเข้า</p>
      <div class="row" style="margin:10px 0 0"><button data-act="closeDlg">ยกเลิก</button><button class="primary" data-act="dImpGo">นำเข้า</button></div>`);
  } catch (e) { toast(e.message || errMsg(e), true); }
}
async function dImportGo() {
  const d = state.dImp; if (!d) return;
  const strip = a => a.map(({ _row, ...x }) => x), res = { cust_new: 0, cust_upd: 0, inv_new: 0, inv_upd: 0, pay_new: 0, pay_skip: 0, bad: [] }, add = r => Object.keys(res).forEach(k => k === 'bad' ? res.bad.push(...(r.bad || [])) : res[k] += r[k] || 0);
  const chunk = (a, n) => Array.from({ length: Math.ceil(a.length / n) }, (_, k) => a.slice(k * n, k * n + n));
  if (d.lists && d.useLists) { const L = d.lists; await rpc('debt_lists_set', { p: { contact: L.custStatus, account: L.acctStatus, contract: L.contractStatus, pay: L.term, method: L.payMethod, msg: state.debt.lists.msg || '' } }); }
  toast('กำลังนำเข้าลูกค้า...'); add(await rpc('debt_import', { p: { customers: d.customers }, p_by: opName() }));
  for (const [k, c] of chunk(strip(d.invoices), 1500).entries()) { toast(`กำลังนำเข้าใบหนี้ ${k + 1}...`); add(await rpc('debt_import', { p: { invoices: c }, p_by: opName() })); }
  for (const [k, c] of chunk(d.payments, 1500).entries()) { toast(`กำลังนำเข้ารับชำระ ${k + 1}...`); add(await rpc('debt_import', { p: { payments: c }, p_by: opName() })); }
  state.dImp = null; await loadDebt(); state.debtTab = 'dash'; renderDebt();
  showDialog(`<h2>นำเข้าเสร็จแล้ว ✓</h2><div class="dkpis sm"><div class="kpi ok"><b>${res.cust_new}<small> ใหม่</small></b><span>ลูกค้า · อัปเดต ${res.cust_upd}</span></div>
    <div class="kpi ok"><b>${res.inv_new}<small> ใหม่</small></b><span>ใบหนี้ · อัปเดต ${res.inv_upd}</span></div><div class="kpi ok"><b>${res.pay_new}<small> ใหม่</small></b><span>รับชำระ · ข้ามซ้ำ ${res.pay_skip}</span></div></div>
    ${res.bad.length ? `<div class="dbanner" style="margin:8px 0"><b>ข้าม ${res.bad.length} รายการ</b><br>${res.bad.slice(0, 15).map(b => `${esc(b.type)} ${esc(b.key)} — ${esc(b.why)}`).join('<br>')}</div>` : ''}
    <button class="primary big" data-act="closeDlg">ตกลง</button>`);
}
function dExport() {
  const D = state.debt, H = v => ({ v, s: 1 }), T = v => ({ v: v ?? '', s: 2 }), N = v => ({ v: v === '' || v == null ? '' : Number(v) });
  const custR = [...D.cust].sort((a, b) => String(a.code || '').localeCompare(String(b.code || ''), 'th', { numeric: true }));
  const wb = XL.workbook([
    { name: 'ลูกค้า', widths: [9, 30, 14, 13, 18, 22, 12, 13, 11, 13, 13, 30], freeze: true, filter: true,
      rows: [['รหัส', 'ชื่อลูกค้า', 'โทร', 'การติดต่อ', 'สถานะบัญชี', 'สถานะสัญญา', 'การชำระ', 'คงเหลือ', 'เกิน (วัน)', 'ครบกำหนดถัดไป', 'รับล่าสุด', 'หมายเหตุ'].map(H),
        ...custR.map(c => [T(c.code), T(c.name), T(c.phone), T(c.contact_status), T(c.account_status), T(c.contract_status), T(c.pay_status), N(c.bal), N(c.maxDays || ''), T(c.nextDue), T(c.lastPay), T(c.note)])] },
    { name: 'ใบหนี้', widths: [17, 12, 30, 12, 12, 12, 12, 10, 14, 30], freeze: true, filter: true,
      rows: [['เลขที่', 'วันที่ออก', 'ลูกค้า', 'ยอดหนี้', 'รับแล้ว', 'คงเหลือ', 'ครบกำหนด', 'เกิน (วัน)', 'สถานะ', 'หมายเหตุ'].map(H),
        ...D.inv.map(i => [T(i.inv_no), T(i.inv_date), T(i.cust?.name), N(i.amount), N(i.paid), N(i.state === 'active' ? i.bal : ''), T(i.due_date), N(i.over || ''), T(D_ST[i.st]), T(i.note)])] },
    { name: 'รับชำระ', widths: [12, 24, 17, 30, 12, 10, 12, 10, 28, 14], freeze: true, filter: true,
      rows: [['วันที่รับ', 'อ้างอิง', 'เลขที่ใบ', 'ลูกค้า', 'จำนวนเงิน', 'ค่าปรับ', 'วิธีชำระ', 'ประเภท', 'หมายเหตุ', 'ผู้บันทึก'].map(H),
        ...[...D.pay].reverse().map(p => [T(p.pay_date), T(p.ref), T(p.inv?.inv_no), T(p.cust?.name), N(p.amount), N(Number(p.penalty) || ''), T(p.method), T(D_KIND[p.kind]), T(p.note), T(p.by_name)])] },
    { name: 'โน้ตติดตาม', widths: [18, 30, 60, 16], freeze: true, filter: true,
      rows: [['วันเวลา', 'ลูกค้า', 'โน้ต', 'ผู้บันทึก'].map(H), ...(D.notes || []).map(n => [T(new Date(n.created_at).toLocaleString('sv-SE').slice(0, 16)), T(dCust(n.customer_id)?.name), T(n.note), T(n.by_name)])] }]);
  downloadBlob(`ติดตามหนี้-${todayISO()}.xlsx`, wb); toast('ดาวน์โหลดแล้ว');
}
const dAfterSave = async (msg, keepDlg) => { await loadDebt(); if (!keepDlg) { try { dlg().close(); } catch { } } renderDebt(); toast(msg); };
const DEBT_ACTS = {
  dTab: d => { state.debtTab = d.t; state.dShow = 200; renderDebt(); },
  dSort: d => { if (state.dCS === d.k) state.dCD = -(state.dCD || -1); else { state.dCS = d.k; state.dCD = d.k === 'name' || d.k === 'code' || d.k === 'due' ? 1 : -1; } renderDBody(); },
  dOnly: d => { state.dCF = { ...(state.dCF || {}), only: d.k }; renderDBody(); },
  dClr: () => { state.dCF = {}; state.dQ = ''; renderDBody(); },
  dIst: d => { state.dIF = { ...(state.dIF || {}), st: d.k }; renderDBody(); },
  dMore: () => { state.dShow = (state.dShow || 200) + 200; renderDBody(); },
  dPMall: () => { state.dPM = ''; renderDBody(); },
  dPenOnly: () => { state.dPen = !state.dPen; renderDBody(); },
  dBreak: d => dBreakDlg(d.k, d.m || '', d.a || ''),
  dBreakXl: d => { dBreakXl(d.k, d.m || '', d.a || ''); toast('ดาวน์โหลดแล้ว'); },
  dDM: d => { state.dDM = d.m; renderDBody(); },
  dPenList: () => { state.dPen = true; state.dPM = ''; state.dQ = ''; state.debtTab = 'pay'; state.dShow = 200; renderDebt(); window.scrollTo(0, 0); },
  dPickCust: d => { state.dCF = { [d.f]: d.v }; state.dQ = ''; state.debtTab = 'cust'; renderDebt(); window.scrollTo(0, 0); },
  dPickInv: d => { state.dIF = { st: '', b: d.b }; state.dQ = ''; state.debtTab = 'inv'; renderDebt(); window.scrollTo(0, 0); },
  dCustOpen: d => dCustDlg(d.id),
  dCustNew: () => dCustDlg(null),
  dCustSave: d => guarded(async () => {
    const name = $('#dcName').value.trim(); if (!name) return toast('กรุณาใส่ชื่อลูกค้า', true);
    const p = { id: d.id || null, name, phone: $('#dcPhone').value, email: $('#dcEmail').value, note: $('#dcNote').value };
    D_LIST.forEach(([, k]) => p[k] = $('#dc_' + k).value);
    const id = await rpc('debt_cust_save', { p }); await loadDebt(); renderDebt(); toast(d.id ? 'บันทึกแล้ว' : 'เพิ่มลูกค้าแล้ว'); dCustDlg(id);
  }),
  dCustDel: d => { const c = dCust(d.id); if (!c || !confirm(`ลบลูกค้า ${c.name}?`)) return; guarded(async () => { await rpc('debt_cust_delete', { p_id: c.id }); await dAfterSave('ลบแล้ว'); }); },
  dInvNew: d => dInvDlg(null, d.c),
  dInvEdit: d => dInvDlg(d.id),
  dInvSave: d => guarded(async () => {
    const c = state.debt.cust.find(x => x.name === $('#diCust').value.trim()); if (!c) return toast('เลือกลูกค้าจากรายการ (หรือเพิ่มลูกค้าก่อน)', true);
    const p = { id: d.id || null, inv_no: $('#diNo').value.trim(), customer_id: c.id, inv_date: $('#diDate').value, due_date: $('#diDue').value, amount: $('#diAmt').value, state: $('#diState').value, description: $('#diDesc').value, note: $('#diNote').value };
    if (!p.inv_no) return toast('กรุณาใส่เลขที่', true); if (!(+p.amount >= 0) || p.amount === '') return toast('กรุณาใส่ยอดหนี้', true);
    await rpc('debt_inv_save', { p }); await dAfterSave(d.id ? 'บันทึกใบหนี้แล้ว' : 'เพิ่มใบหนี้แล้ว');
  }),
  dInvDel: d => { const i = dInv(d.id); if (!i || !confirm(`ลบใบหนี้ ${i.inv_no}?`)) return; guarded(async () => { await rpc('debt_inv_delete', { p_id: i.id }); await dAfterSave('ลบแล้ว'); }); },
  dDue: d => dDueDlg(d.id),
  dDueSave: d => guarded(async () => { await rpc('debt_inv_due', { p_id: +d.id, p_due: $('#ddDate').value || null, p_note: $('#ddNote').value }); await dAfterSave('บันทึกวันนัดแล้ว'); }),
  dPayNew: d => dPayDlg(null, d.inv),
  dPayEdit: d => dPayDlg(d.id),
  dPaySave: d => guarded(async () => {
    const i = dFindInv($('#dpInv').value); if (!i) return toast('เลือกใบหนี้จากรายการ', true);
    const amt = +$('#dpAmt').value; if (!(amt > 0)) return toast('ใส่จำนวนเงินที่ได้รับ', true);
    if (!d.id && amt > i.bal + 0.01 && !confirm(`ยอดรับ ${baht(amt)} มากกว่าคงเหลือ ${baht(i.bal)} บาท — บันทึกต่อ? (ส่วนเกินเป็นเครดิตของลูกค้า)`)) return;
    const pen = +($('#dpPen').value || 0); if (pen < 0) return toast('ค่าปรับต้องไม่ติดลบ', true);
    await rpc('debt_pay_save', { p: { id: d.id || null, invoice_id: i.id, pay_date: $('#dpDate').value, amount: amt, penalty: pen, method: $('#dpMethod').value, kind: $('#dpKind').value, ref: $('#dpRef').value, note: $('#dpNote').value, by_name: opName() } });
    await dAfterSave(`บันทึกรับชำระ ${baht(amt)} บาท${pen ? ` + ค่าปรับ ${baht(pen)}` : ''} แล้ว`);
  }),
  dPayDel: d => { const p = state.debt.pay.find(x => x.id === +d.id); if (!p || !confirm(`ลบรายการรับชำระ ${baht(p.amount)} บาท (${dateTH(p.pay_date)})?`)) return; guarded(async () => { await rpc('debt_pay_delete', { p_id: p.id }); await dAfterSave('ลบแล้ว'); }); },
  dListSave: () => guarded(async () => {
    const p = { msg: state.debt.lists.msg || '' }; document.querySelectorAll('[data-dl]').forEach(t => p[t.dataset.dl] = t.value.split('\n').map(x => x.trim()).filter(Boolean));
    await rpc('debt_lists_set', { p }); await dAfterSave('บันทึกรายการตัวเลือกแล้ว', true);
  }),
  dImpGo: () => guarded(async () => { if (state.dImp) state.dImp.useLists = !!$('#dImpLists')?.checked; try { dlg().close(); } catch { } await dImportGo(); }),
  dSeg: d => { state.dSeg = d.k; state.dShow = 60; renderDBody(); },
  dNote: d => dNoteDlg(d.c),
  dNoteQuick: d => { const t = $('#dNoteTx'); if (t) { t.value = (t.value.trim() ? t.value.trim() + ' · ' : '') + d.v; t.focus(); } },
  dNoteSave: d => guarded(async () => { const v = ($('#dNoteTx')?.value || '').trim(); if (!v) return toast('พิมพ์โน้ตก่อน', true);
    await rpc('debt_note_add', { p_customer: +d.c, p_note: v, p_by: opName() }); await loadDebt(); renderDebt(); dNoteDlg(d.c); toast('บันทึกโน้ตแล้ว'); }),
  dNoteDel: d => { if (!confirm('ลบโน้ตนี้?')) return; guarded(async () => { await rpc('debt_note_delete', { p_id: +d.id }); await loadDebt(); renderDebt(); dNoteDlg(d.c); toast('ลบโน้ตแล้ว'); }); },
  dSetPen: d => { const a = $('#dpPen'); if (a) a.value = d.v; },
  dMsg: d => dMsgDlg(d.c),
  dMsgCopy: async () => { const ok = await copyText($('#dMsgTx').value); toast(ok ? 'คัดลอกข้อความแล้ว — วางใน LINE / SMS ได้เลย' : 'คัดลอกไม่สำเร็จ — กดค้างที่ข้อความแล้วเลือกคัดลอก', !ok); if (ok) dlg().close(); },
  dMsgEdit: () => dMsgEditDlg(),
  dMsgReset: () => { $('#dMsgTpl').value = D_DEF_MSG; },
  dMsgSave: () => guarded(async () => { const L = state.debt.lists; await rpc('debt_lists_set', { p: { ...L, msg: $('#dMsgTpl').value.trim() } }); await dAfterSave('บันทึกข้อความแล้ว'); }),
  dSetAmt: d => { const a = $('#dpAmt'); if (a) { a.value = d.v; a.focus(); } },
  dSetNote: d => { const a = $('#dpNote'); if (a) a.value = d.v; },
  dCustPrint: d => dCustPrint(d.id),
  dInvDup: d => { const i = dInv(d.id); if (!i) return; dInvDlg(null, i.customer_id);
    setTimeout(() => { $('#diAmt').value = Number(i.amount); $('#diDesc').value = i.description || ''; if (i.due_date) { const x = new Date(i.due_date + 'T00:00:00'); x.setMonth(x.getMonth() + 1); $('#diDue').value = x.toLocaleDateString('sv-SE'); } $('#diNo').focus(); toast('คัดลอกแล้ว — ใส่เลขที่ใบใหม่'); }, 60); },
  dExport: () => dExport(),
};
// อินพุต/ตัวเลือกของหน้าหนี้ (คืน true ถ้าจัดการแล้ว)
function debtBind(e) {
  const t = e.target;
  if (t.dataset.dcs && e.type === 'change') { const id = +t.dataset.dcs, f = t.dataset.f, v = t.value;
    guarded(async () => { try { await rpc('debt_cust_save', { p: { id, name: dCust(id).name, [f]: v } }); dCust(id)[f] = v || null; toast('บันทึกแล้ว'); } catch (err) { renderDBody(); throw err; } }); return true; }
  if (t.dataset.dpen) { if (e.type !== 'change') return true;
    const p = state.debt.pay.find(x => x.id === +t.dataset.dpen), v = t.value === '' ? 0 : Math.round(+t.value * 100) / 100;
    if (!p || !(v >= 0)) { toast('ค่าปรับไม่ถูกต้อง', true); t.value = Number(p?.penalty) || ''; return true; }
    if (v === Number(p.penalty || 0)) return true;
    guarded(async () => { try { await rpc('debt_pay_penalty', { p_id: p.id, p_penalty: v }); p.penalty = v; t.classList.add('saved'); setTimeout(() => t.classList.remove('saved'), 900);
      const r = dPayRows(), b = $('#dPaySum'); if (b) b.querySelectorAll('b')[1].textContent = baht(r.reduce((a, x) => a + Number(x.penalty || 0), 0)); toast(`บันทึกค่าปรับ ${baht(v)} บาท`); }
      catch (err) { t.value = Number(p.penalty) || ''; throw err; } }); return true; }
  if (t.dataset.dcf && e.type === 'change') { state.dCF = { ...(state.dCF || {}), [t.dataset.dcf]: t.value }; renderDBody(); return true; }
  if (t.dataset.bind === 'dQ') { if (e.type !== 'input') return true; state.dQ = t.value; clearTimeout(state._dqT); state._dqT = setTimeout(() => { const pos = t.selectionStart; renderDBody(); const n = document.querySelector('[data-bind="dQ"]'); if (n) { n.focus(); try { n.setSelectionRange(pos, pos); } catch { } } }, 220); return true; }
  if (t.dataset.bind === 'dPM' && e.type === 'change') { state.dPM = t.value; renderDBody(); return true; }
  if (t.dataset.bind === 'dDM') { if (e.type === 'change') { state.dDM = t.value > todayISO().slice(0, 7) ? todayISO().slice(0, 7) : t.value; renderDBody(); } return true; }
  if (t.id === 'dpInv') { const i = dFindInv(t.value), b = $('#dpInfo'), q = $('#dpQuick'), set = (el, h) => { if (el && el.dataset.h !== h) { el.dataset.h = h; el.innerHTML = h; } }; // วาดใหม่เฉพาะเมื่อเปลี่ยน (กันปุ่มหายระหว่างกด)
    set(b, i ? dPayInfo(i) : ''); set(q, i ? dPayQuick(i) : ''); return true; }
  if (t.dataset.dacct && e.type === 'change') { state.dAcct = t.value; renderDBody(); return true; }
  if (t.id === 'dImpFile' && e.type === 'change') { const f = t.files?.[0]; t.value = ''; if (f) readDebtFile(f); return true; }
  return false;
}

function viewMore() {
  const badge = { news: annUnseen() };
  return `<div class="more-grid">${moreList().map(([v, t, i]) => `<button class="more-tile" data-view="${v}">
    <span class="mt-ic"><svg viewBox="0 0 24 24">${IC[i]}</svg>${badge[v] ? `<em>${badge[v]}</em>` : ''}</span><b>${t}</b><small>${MORE_D[v] || ''}</small></button>`).join('')}</div>`;
}
const views = { debt: viewDebt, more: viewMore, bills: viewBills, act: viewAct, actimp: viewActImp, import: viewImport, receive: viewReceive, news: viewNews, request: viewRequest, requests: viewRequests, fulfill: viewFulfill, return: viewReturn, out: viewOut, stock: viewStock, history: viewHistory, settings: viewSettings };
function render() {
  document.body.classList.toggle('noauth', !state.session);
  document.body.classList.toggle('wide', !!state.session && state.view === 'debt');
  applyXmas();
  if (state.session) fixView();
  renderNav();
  $('#app').innerHTML = !configured ? viewSetup() : !state.session ? viewLogin() : views[state.view]();
  window.scrollTo(0, 0);
  if (state.session && state.view === 'settings' && isAdmin()) loadUsersInto();
}
function go(v) {
  if (!state.session || !allowed(v)) return;
  document.querySelectorAll('dialog[open]').forEach(d => { try { d.close(); } catch { } }); // กันหน้าต่างค้างบังหน้า
  state.view = v; render();
  if (v === 'settings') return;
  refresh().then(() => {
    if (state.view !== v) return;
    if (v === 'request') { const a = $('#modelPick'); if (a) a.innerHTML = modelPickHtml(); const p = $('#people'); if (p) p.innerHTML = peopleOpts(); const s = $('#reqSum'); if (s) s.innerHTML = reqSumHtml(); renderNav(); }
    else if (v === 'fulfill' && curReq()?.status === 'PENDING') { renderFul(); renderNav(); }
    else if (v === 'return') { refreshReturnInPlace(); renderNav(); }
    else if (v === 'news' && state.annEdit) renderNav();
    else if (v === 'receive') { renderRcv(); renderNav(); }
    else if (v === 'debt') renderNav();
    else if (v === 'act') { renderActs(); renderNav(); } // ไม่ล้างฟอร์มที่กำลังกรอก // ไม่วาดการ์ดรุ่นใหม่ทับ (กันแตะไม่ติด)
    else render();
  });
}

/* ---------- commits ---------- */
const submitReq = () => guarded(async () => {
  const r = state.req, items = reqLines();
  if (!r.person.trim()) return toast('กรุณาระบุผู้เบิก', true);
  if (!items.length) return toast('ยังไม่ได้เลือกรุ่นและจำนวน', true);
  const over = items.find(x => x.qty > availOf(x.model_id));
  if (over) return toast(`${mName(over.model_id)} พร้อมเบิกเหลือ ${availOf(over.model_id)} เครื่อง`, true);
  const no = await rpc('req_create', { p_person: r.person, p_dept: r.dept, p_purpose: r.purpose, p_note: r.note, p_by: opName(), p_items: items });
  state.req = { person: isIssuer() ? '' : r.person, dept: isIssuer() ? '' : r.dept, purpose: '', note: '', qty: {} }; saveDraft();
  await refresh(); state.view = 'requests'; state.rq = 'PENDING'; render();
  toast('ส่งคำขอแล้ว ' + no); showReq(no);
});
function startFul(no) {
  const r = state.reqs.find(x => x.req_no === no);
  if (!r || r.status !== 'PENDING') return toast('คำขอนี้ไม่ได้รอจ่ายแล้ว', true);
  if (state.ful && state.ful.no !== no && state.ful.items.length && !confirm(`มีรายการสแกนค้างของคำขอ ${state.ful.no} (${state.ful.items.length} เครื่อง) — ทิ้งแล้วเริ่มคำขอนี้?`)) return;
  if (!state.ful || state.ful.no !== no) state.ful = { no, items: [], cur: r.request_items.find(l => !isItemM(l.model_id))?.model_id,
    qty: Object.fromEntries(r.request_items.filter(l => isItemM(l.model_id)).map(l => [l.model_id, Math.max(0, Math.min(l.qty, state.modelMap.get(l.model_id)?.stock || 0))])) };
  saveDraft(); if (dlg().open) dlg().close(); go('fulfill');
}
const commitFul = () => guarded(async () => {
  const r = curReq(), f = state.ful;
  if (!r) return;
  const iq = r.request_items.filter(l => isItemM(l.model_id)).map(l => ({ model_id: l.model_id, qty: f.qty?.[l.model_id] || 0, serials: f.ser?.[l.model_id] || [] })).filter(x => x.qty > 0);
  const over = iq.find(x => x.serials.length > x.qty); if (over) return toast(`${mName(over.model_id)}: IMEI/ซีเรียล ${over.serials.length} เลข มากกว่าจำนวนที่จ่าย ${over.qty}`, true);
  const got = f.items.length + iq.reduce((a, x) => a + x.qty, 0);
  if (!got) return toast('ยังไม่ได้สแกนเครื่อง / ใส่จำนวน', true);
  const t = reqQty(r);
  if (got < t && !confirm(`จ่าย ${got} จาก ${t} (ไม่ครบตามคำขอ)\nคำขอจะถูกปิดเป็น “จ่ายแล้ว” — ยืนยัน?`)) return;
  let doc;
  try { doc = await rpc('req_fulfill', { p_req_no: r.req_no, p_by: opName(), p_items: [...f.items, ...iq] }); }
  catch (e) { await refresh(); renderFul(); throw e; }
  state.ful = null; saveDraft();
  await refresh(); state.view = 'requests'; render(); toast('บันทึกการจ่าย ' + doc); showDoc(doc);
});
const REASONS = ['ผู้เบิกยังใช้งานอยู่', 'ยังไม่ได้นำมาคืน', 'ส่งซ่อม', 'เครื่องเสียหาย', 'สูญหาย'];
let retSold = new Set(), retLost = new Set(), retReason = '';
function commitReturn() {
  if (!state.retPerson) return toast('เลือกผู้เบิก หรือยิง IMEI ก่อน', true);
  const miss = retMissing(), imiss = retIMissing();
  retSold = new Set(); retLost = new Set(); retReason = '';
  if (!miss.length && !imiss.length) return doReturn([], '', []);
  renderMissDlg();
}
// แต่ละเครื่องที่ไม่ได้ยิง: กด “ขาย” = ปิดรายการ ไม่คืนสต็อก · ที่เหลือ = ยังค้าง ต้องมีเหตุผล
function renderMissDlg() {
  const reasonEl = $('#missReason'); if (reasonEl) retReason = reasonEl.value;
  const miss = retMissing(), sold = miss.filter(l => retSold.has(l.imei)), keep = miss.filter(l => !retSold.has(l.imei));
  const imiss = retIMissing(), ikeep = imiss.filter(l => !retLost.has(l.id));
  const n = state.cart.return.length, ni = retILoans().reduce((a, l) => a + Math.min(retIGot(l.id), ilRem(l)), 0);
  const parts = [n && `คืน ${n} เครื่อง`, ni && `คืนของใช้ ${ni}`, sold.length && `ขาย ${sold.length}`, retLost.size && `ไม่คืน ${retLost.size} รายการ`, (keep.length || ikeep.length) && `ค้างต่อ ${keep.length + ikeep.length} รายการ`].filter(Boolean).join(' · ');
  showDialog(`<h2>${miss.length ? `ไม่ได้ยิงคืน ${miss.length} เครื่อง` : 'ของใช้ยังคืนไม่ครบ'}</h2>
    ${miss.length ? `<p class="muted" style="margin-bottom:8px">${esc(state.retPerson)} — เครื่องที่ <b>ขายแล้ว</b> กด “ขาย” (ไม่ต้องยิง และไม่คืนเข้าสต็อก) · ที่เหลือจะค้างต่อ ต้องใส่เหตุผล</p>
    <div class="misslist">${miss.map(l => { const on = retSold.has(l.imei); return `<div class="mrow ${on ? 'sold' : ''}"><div class="grow"><b class="code">${esc(l.imei)}</b><small>${esc(l.model || '-')}</small></div>
      <button class="soldbtn ${on ? 'on' : ''}" data-act="toggleSold" data-imei="${esc(l.imei)}">${on ? '✓ ขายแล้ว' : 'ขาย?'}</button></div>`; }).join('')}</div>
    ${miss.length > 1 ? `<button data-act="soldAll" style="width:100%;margin-top:8px">${sold.length === miss.length ? 'ยกเลิกขายทั้งหมด' : `ขายทั้งหมด ${miss.length} เครื่อง`}</button>` : ''}` : ''}
    ${imiss.length ? `<p class="muted" style="margin:${miss.length ? 14 : 0}px 0 8px">🪑 ของใช้ที่คืนไม่ครบ — ถ้า <b>เสีย / หาย / ใช้หมด</b> กด “ไม่คืนแล้ว” เพื่อปิดรายการ · ที่เหลือค้างต่อ</p>
    <div class="misslist">${imiss.map(l => { const on = retLost.has(l.id), left = ilRem(l) - Math.min(retIGot(l.id), ilRem(l)); return `<div class="mrow ${on ? 'sold' : ''}"><div class="grow"><b>${esc(l.model)}</b><small>ยังไม่คืน ${num(left)} ${esc(l.unit)}</small></div>
      <button class="soldbtn ${on ? 'on' : ''}" data-act="toggleLost" data-id="${l.id}">${on ? '✓ ไม่คืนแล้ว' : 'ไม่คืนแล้ว?'}</button></div>`; }).join('')}</div>` : ''}
    ${keep.length || ikeep.length || retLost.size ? `<label style="margin-top:12px">เหตุผล${keep.length || ikeep.length ? `ที่ยังค้าง (${keep.length + ikeep.length} รายการ)` : 'ที่ไม่คืน'} *<input id="missReason" value="${esc(retReason)}" placeholder="เช่น ผู้เบิกยังใช้งานอยู่" autocomplete="off"></label>
    <div class="chips" style="margin:-4px 0 12px">${(keep.length || ikeep.length ? REASONS : ['เสียหาย', 'สูญหาย', 'ใช้หมดแล้ว']).map(r => `<button class="rchip" data-act="pickReason" data-v="${esc(r)}">${esc(r)}</button>`).join('')}</div>` : '<div style="height:12px"></div>'}
    <button class="primary big" data-act="confirmReturn" style="margin-top:0">ยืนยัน: ${parts || '-'}</button>
    <button class="big" data-act="closeDlg">กลับไปยิงต่อ</button>`);
}
const doReturn = (missing, reason, sold) => guarded(async () => {
  const cart = state.cart.return;
  let doc;
  const items = retILoans().map(l => { const g = Math.min(retIGot(l.id), ilRem(l)); return { id: l.id, ret: g, lost: retLost.has(l.id) ? ilRem(l) - g : 0 }; });
  try { doc = await rpc('dev_return', { p_imeis: cart.map(l => l.imei), p_by: opName(), p_note: state.rnote.trim(), p_missing: missing, p_reason: reason, p_sold: sold, p_items: items }); }
  catch (e) { await refresh(); renderRet(); throw e; }
  if (dlg().open) dlg().close();
  state.cart.return = []; state.retItems = {}; state.rnote = ''; state.retPerson = ''; saveDraft();
  await refresh(); render(); toast('บันทึกแล้ว ' + doc); showDoc(doc);
});

/* ---------- dialogs ---------- */
const dlg = () => $('#dlg');
function showDialog(html, cls = '') { const t = $('#toast'); if (t && dlg().contains(t)) document.body.appendChild(t); dlg().className = cls; dlg().innerHTML = html; if (!dlg().open) dlg().showModal(); }
/* ตัวดูรูป: เต็มจอ · จีบนิ้ว/ดับเบิลแตะ/ล้อเมาส์ เพื่อซูม · ลากเพื่อเลื่อน · ปัดซ้าย-ขวาเปลี่ยนรูป · แตะพื้นที่ว่างเพื่อปิด */
function imgViewer(list, i, act, key, id) {
  const n = list.length; if (!list[i]) return;
  const nav = d => `data-act="${act}" data-${key}="${id}" data-i="${(i + d + n) % n}"`;
  showDialog(`<div class="zv" id="zv"><img id="zvImg" src="${list[i].data}" alt="รูปที่ ${i + 1}" draggable="false"></div>
    <div class="zv-top"><span>${n > 1 ? `${i + 1} / ${n}` : ''}</span><button class="zv-x" data-act="closeDlg" aria-label="ปิด">✕</button></div>
    ${n > 1 ? `<button class="zv-nav l" ${nav(-1)} aria-label="รูปก่อนหน้า">‹</button><button class="zv-nav r" ${nav(1)} aria-label="รูปถัดไป">›</button>` : ''}
    <div class="zv-bar"><button data-zoom="-1" aria-label="ซูมออก">－</button><button data-zoom="0" id="zvPct">100%</button><button data-zoom="1" aria-label="ซูมเข้า">＋</button></div>
    <p class="zv-hint">จีบนิ้วหรือแตะ 2 ครั้งเพื่อซูม · แตะพื้นที่ว่างเพื่อปิด</p>`, 'imgdlg');
  const box = $('#zv'), img = $('#zvImg'), pct = $('#zvPct'), pts = new Map();
  let sc = 1, tx = 0, ty = 0, st = null, moved = false, lastTap = 0, t0 = 0, downImg = false;
  const clamp = () => {
    sc = Math.min(6, Math.max(1, sc));
    if (sc === 1) { tx = ty = 0; return; }
    const r = box.getBoundingClientRect(), w = img.offsetWidth * sc, h = img.offsetHeight * sc;
    const mx = Math.max(0, (w - r.width) / 2), my = Math.max(0, (h - r.height) / 2);
    tx = Math.min(mx, Math.max(-mx, tx)); ty = Math.min(my, Math.max(-my, ty));
  };
  const apply = (anim) => { clamp(); img.style.transition = anim ? 'transform .2s' : 'none'; img.style.transform = `translate(${tx}px,${ty}px) scale(${sc})`; pct.textContent = Math.round(sc * 100) + '%'; box.classList.toggle('zoomed', sc > 1); };
  const zoomAt = (ns, cx, cy, anim) => { const r = box.getBoundingClientRect(), ox = cx - r.left - r.width / 2, oy = cy - r.top - r.height / 2, k = Math.min(6, Math.max(1, ns)) / sc; tx = ox - (ox - tx) * k; ty = oy - (oy - ty) * k; sc *= k; apply(anim); };
  const mid = () => { const [a, b] = [...pts.values()]; return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) }; };
  box.addEventListener('pointerdown', e => {
    try { box.setPointerCapture(e.pointerId); } catch { } pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 1) { moved = false; t0 = Date.now(); downImg = e.target === img; st = { x: e.clientX, y: e.clientY, tx, ty }; }
    if (pts.size === 2) { const m = mid(); st = { pinch: true, d: m.d, sc, x: m.x, y: m.y, tx, ty }; moved = true; }
  });
  box.addEventListener('pointermove', e => {
    if (!pts.has(e.pointerId)) return; pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (st?.pinch && pts.size >= 2) {
      const m = mid(); sc = st.sc; tx = st.tx + (m.x - st.x); ty = st.ty + (m.y - st.y); zoomAt(st.sc * m.d / st.d, m.x, m.y);
    } else if (st && pts.size === 1) {
      const dx = e.clientX - st.x, dy = e.clientY - st.y; if (Math.abs(dx) + Math.abs(dy) > 8) moved = true;
      if (sc > 1) { tx = st.tx + dx; ty = st.ty + dy; apply(); }
    }
  });
  const end = e => {
    if (!pts.has(e.pointerId)) return; pts.delete(e.pointerId);
    if (pts.size === 1 && st?.pinch) { const [q] = pts.values(); st = { x: q.x, y: q.y, tx, ty }; return; }
    if (pts.size) return;
    const dx = e.clientX - (st?.x ?? e.clientX), dy = e.clientY - (st?.y ?? e.clientY);
    if (st && !st.pinch && sc === 1 && n > 1 && Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) { st = null; return void imgViewer(list, (i + (dx < 0 ? 1 : -1) + n) % n, act, key, id); }
    if (!moved && e.type === 'pointerup' && Date.now() - t0 < 400) {
      const now = Date.now();
      if (now - lastTap < 320) { lastTap = 0; zoomAt(sc > 1.05 ? 1 : 2.5, e.clientX, e.clientY, true); }
      else { lastTap = now; const onImg = downImg; setTimeout(() => { if (lastTap === now && !onImg && sc === 1 && dlg().open) dlg().close(); }, 330); }
    }
    st = null;
  };
  box.addEventListener('pointerup', end); box.addEventListener('pointercancel', end);
  box.addEventListener('wheel', e => { e.preventDefault(); zoomAt(sc * (e.deltaY < 0 ? 1.2 : 1 / 1.2), e.clientX, e.clientY); }, { passive: false });
  dlg().querySelectorAll('[data-zoom]').forEach(b => b.addEventListener('click', () => { const z = +b.dataset.zoom, r = box.getBoundingClientRect(); zoomAt(z ? sc * (z > 0 ? 1.6 : 1 / 1.6) : 1, r.left + r.width / 2, r.top + r.height / 2, true); }));
  img.addEventListener('load', () => apply(), { once: true });
}
function showReq(no) {
  const r = state.reqs.find(x => x.req_no === no); if (!r) return;
  const iss = r.status === 'ISSUED', mine = r.created_by === state.session?.user?.id, no_ = esc(r.req_no);
  showDialog(`<h2><span class="badge ${REQ_CLS[r.status]}">${REQ_T[r.status]}</span> คำขอ ${no_}</h2>
    <p>วันที่: ${fmt(r.created_at)}<br>ผู้เบิก: <b>${esc(r.person)}</b>${r.dept ? '<br>แผนก/งาน: ' + esc(r.dept) : ''}
    ${r.purpose ? '<br>วัตถุประสงค์: ' + esc(r.purpose) : ''}${r.note ? '<br>หมายเหตุ: ' + esc(r.note) : ''}<br>บันทึกโดย: ${esc(r.by_name || '-')}
    ${iss ? `<br>จ่ายเมื่อ ${fmt(r.issued_at)} โดย ${esc(r.issued_by || '-')} · ใบจ่าย <span class="code">${esc(r.issue_doc)}</span>` : ''}
    ${r.status === 'CANCELLED' ? `<br>ยกเลิกเมื่อ ${fmt(r.cancelled_at)}${r.cancelled_by ? ' โดย ' + esc(r.cancelled_by) : ''}` : ''}</p>
    <table><tr><th>รุ่น</th><th class="r">ขอ</th>${iss ? '<th class="r">จ่าย</th>' : ''}</tr>
    ${r.request_items.map(i => `<tr><td class="txt">${esc(i.model)}</td><td class="r">${i.qty}</td>${iss ? `<td class="r">${i.issued}</td>` : ''}</tr>`).join('')}</table>
    <p class="muted" style="margin-top:8px">รวม ${reqQty(r)} เครื่อง${iss ? ` · จ่ายจริง ${reqIssued(r)} เครื่อง` : ''}</p>
    ${iss ? '<div id="reqImeis"><p class="muted">กำลังโหลด IMEI...</p></div>' : ''}
    <div class="row" style="margin-top:12px"><button data-act="printReq" data-no="${no_}">🖨️ พิมพ์ใบขอเบิก</button>${iss ? `<button data-act="printDoc" data-no="${esc(r.issue_doc)}" data-mode="table">🖨️ พิมพ์ใบจ่าย</button>` : ''}</div>
    ${r.status === 'PENDING' && isIssuer() ? `<button class="primary big" data-act="startFul" data-no="${no_}" style="margin-top:0">📦 จ่ายเครื่องตามคำขอนี้</button>` : ''}
    ${r.status === 'PENDING' && (isIssuer() || mine) ? `<button class="danger big" data-act="cancelReq" data-no="${no_}">ยกเลิกคำขอ</button>` : ''}
    <button class="big" data-act="closeDlg">ปิด</button>`);
  if (iss) sb.from('loans').select('imei,model,returned_at').eq('req_no', r.req_no).order('id').then(({ data, error }) => {
    const box = $('#reqImeis'); if (!box) return;
    box.innerHTML = error ? `<p class="badge err">${esc(errMsg(error))}</p>` : data.length
      ? `<small style="margin-bottom:4px">IMEI ที่จ่าย</small><div class="chips" style="margin-top:0">${data.map(l => `<span class="chip" style="padding-right:8px" title="${esc(l.model)}">${esc(l.imei)}${l.returned_at ? ' ✓คืน' : ''}</span>`).join('')}</div>` : '';
  });
}
async function getDoc(no) {
  const d = state.docs.find(x => x.doc_no === no); if (d) return d;
  const { data, error } = await sb.from('documents').select('*, document_items(imei, model, qty, serials)').eq('doc_no', no).maybeSingle();
  if (error) throw error; return data;
}
async function showDoc(no) {
  let d; try { d = await getDoc(no); } catch (e) { return toast(errMsg(e), true); }
  if (!d) return;
  const iss = d.type === 'ISSUE';
  showDialog(`<h2>${iss ? 'ใบจ่าย' : 'ใบคืน'} · ${esc(d.doc_no)}</h2>
    <p>วันที่: ${fmt(d.created_at)}<br>${iss ? 'ผู้เบิก' : 'ผู้คืน'}: <b>${esc(d.person || '-')}</b>${d.dept ? '<br>แผนก/งาน: ' + esc(d.dept) : ''}
    ${d.purpose ? '<br>วัตถุประสงค์: ' + esc(d.purpose) : ''}${d.note ? '<br>หมายเหตุ: ' + esc(d.note) : ''}${d.req_no ? '<br>อ้างอิงคำขอ: <span class="code">' + esc(d.req_no) + '</span>' : ''}<br>บันทึกโดย: ${esc(d.by_name || '-')}</p>
    ${docDev(d).length ? `<table><tr><th>IMEI</th><th>รุ่น</th>${iss && isIssuer() ? '<th class="r">สถานะ</th>' : ''}</tr>
    ${docDev(d).map(i => `<tr><td>${esc(i.imei)}</td><td>${esc(i.model || '-')}</td>${iss && isIssuer() ? `<td class="r">${state.openMap.get(i.imei)?.issue_doc === d.doc_no ? '<span class="badge warn">ค้าง</span>' : '<span class="badge ok">คืนแล้ว</span>'}</td>` : ''}</tr>`).join('')}</table>
    <p class="muted" style="margin-top:8px">รวม ${docDev(d).length} เครื่อง</p>` : ''}
    ${docItm(d).length ? `<table style="margin-top:8px"><tr><th>ของใช้</th><th class="r">จำนวน</th>${iss && isIssuer() ? '<th class="r">สถานะ</th>' : ''}</tr>
    ${docItm(d).map(i => { const l = state.iopen.find(x => x.issue_doc === d.doc_no && x.model === i.model), u = unitByName(i.model); return `<tr><td class="txt">🪑 ${esc(i.model)}${i.serials?.length ? `<small class="code">${i.serials.map(esc).join(' · ')}</small>` : ''}</td><td class="r">${num(i.qty)} ${esc(u)}</td>${iss && isIssuer() ? `<td class="r">${l ? `<span class="badge warn">ค้าง ${num(ilRem(l))}</span>` : `<span class="badge ok">${state.models.find(m => m.name === i.model)?.returnable === false ? 'ใช้หมด' : 'คืนแล้ว'}</span>`}</td>` : ''}</tr>`; }).join('')}</table>` : ''}
    ${d.sold?.length ? `<div class="missbox sold"><b>ขายแล้ว ${d.sold.length} เครื่อง</b> (ปิดรายการ ไม่คืนสต็อก)<div class="chips">${d.sold.map(m => `<span class="chip" style="padding-right:8px">${esc(m.imei)}</span>`).join('')}</div></div>` : ''}
    ${d.missing?.length ? `<div class="missbox"><b>ยังไม่คืน ${d.missing.length} เครื่อง</b> — เหตุผล: ${esc(d.missing_reason)}<div class="chips">${d.missing.map(m => `<span class="chip" style="padding-right:8px">${esc(m.imei)}</span>`).join('')}</div></div>` : ''}
    <div class="row" style="margin-top:12px"><button data-act="printDoc" data-no="${esc(d.doc_no)}" data-mode="table">🖨️ พิมพ์ทั้งใบ</button>${docDev(d).length ? `<button data-act="printDoc" data-no="${esc(d.doc_no)}" data-mode="slip">🖨️ แยกทีละเครื่อง</button>` : ''}</div>
    <button class="primary big" data-act="closeDlg" style="margin-top:0">ปิด</button>`);
}
function stockDlg(id) {
  const m = state.modelMap.get(+id); if (!m) return;
  const itm = m.kind === 'item';
  showDialog(`<h2>${itm ? 'รับเข้า / ตัดออก' : 'ปรับสต็อก'} · ${esc(m.name)}</h2>
    <p>คงเหลือปัจจุบัน <b class="bignum">${num(m.stock)}</b> ${esc(itm ? m.unit : 'เครื่อง')}</p>
    ${itm ? '' : '<p class="hint">ใช้กับเครื่องที่<b>ยังไม่ลง IMEI</b> · เครื่องที่มี IMEI ให้รับเข้า/ตัดออกด้วยการยิง IMEI</p>'}
    <label>จำนวน<input id="adjQty" type="number" inputmode="numeric" min="0" placeholder="0"></label>
    ${itm ? `<label>IMEI / ซีเรียล <small style="display:inline">(ไม่บังคับ — ถ้ามี ยิงหรือพิมพ์ 1 บรรทัดต่อ 1 ชิ้น · ใช้ตอน “รับเข้า”)</small><textarea id="adjSer" rows="3" placeholder="SN-0001&#10;SN-0002" style="font-size:14px"></textarea><small id="adjSerN"></small></label>` : ''}
    <label>หมายเหตุ (เช่น รับเข้าจากซัพพลายเออร์, ตรวจนับประจำเดือน)<input id="adjNote"></label>
    <div class="row"><button class="primary" data-act="adjust" data-id="${m.id}" data-mode="add">＋ รับเข้า</button><button data-act="adjust" data-id="${m.id}" data-mode="sub">− ตัดออก</button></div>
    <button style="width:100%" data-act="adjust" data-id="${m.id}" data-mode="set">ตั้งยอดคงเหลือเป็นจำนวนนี้ (ตรวจนับ)</button>
    <h2 style="margin-top:20px;font-size:15px">ความเคลื่อนไหวล่าสุด</h2><div id="moves"><p class="muted">กำลังโหลด...</p></div>
    <button class="big" data-act="closeDlg">ปิด</button>`);
  setTimeout(() => $('#adjQty')?.focus(), 60);
  sb.from('stock_moves').select('*').eq('model_id', m.id).order('created_at', { ascending: false }).limit(15).then(({ data, error }) => {
    const box = $('#moves'); if (!box) return;
    box.innerHTML = error ? `<p class="badge err">${esc(errMsg(error))}</p>` : !data.length ? '<p class="muted">ยังไม่มีรายการ</p>'
      : `<table><tr><th>วันที่</th><th>รายการ</th><th class="r">±</th><th class="r">คงเหลือ</th></tr>${data.map(x => `<tr><td>${fmt(x.created_at)}</td><td class="txt">${MOVE_T[x.reason] || x.reason}${x.ref ? ` <span class="code">${esc(x.ref)}</span>` : ''}${x.note ? `<small>${esc(x.note)}</small>` : ''}</td><td class="r" style="color:${x.delta < 0 ? 'var(--red)' : 'var(--grn)'}">${x.delta > 0 ? '+' : ''}${x.delta}</td><td class="r">${x.balance ?? ''}</td></tr>`).join('')}</table>`;
  });
}
function itemDlg(id) {
  const m = state.modelMap.get(+id); if (!m) return;
  showDialog(`<h2>แก้ไขของใช้</h2>
    <label>ชื่อ<input id="iName" value="${esc(m.name)}"></label>
    <label>หน่วย<input id="iUnit" value="${esc(m.unit)}" list="units2"></label><datalist id="units2">${['ตัว', 'ชุด', 'ชิ้น', 'ใบ', 'อัน', 'ม้วน', 'กล่อง', 'แผ่น'].map(u => `<option value="${u}">`).join('')}</datalist>
    <label class="chk"><input type="checkbox" id="iRet" ${m.returnable ? 'checked' : ''}> ต้องคืน (ติดตามในหน้า “ค้างอยู่” และรับคืนได้)</label>
    <label class="chk" style="margin-top:8px"><input type="checkbox" id="iActive" ${m.active ? 'checked' : ''}> เปิดใช้งาน (แสดงให้ผู้เบิกเลือก)</label>
    <p class="hint" style="margin-top:8px">เปลี่ยน “ต้องคืน” มีผลกับการเบิกครั้งต่อไป — ที่ยืมไปแล้วยังต้องคืนตามเดิม</p>
    <button class="primary big" data-act="saveItem" data-id="${m.id}">บันทึก</button><button class="big" data-act="closeDlg">ยกเลิก</button>`);
}
function modelDlg(id) {
  const m = state.modelMap.get(+id); if (!m) return;
  showDialog(`<h2>แก้ไขรุ่น</h2>
    <label>ชื่อรุ่น<input id="mName" value="${esc(m.name)}"></label>
    <label class="chk"><input type="checkbox" id="mActive" ${m.active ? 'checked' : ''}> เปิดใช้งาน (แสดงให้ผู้เบิกเลือก)</label>
    <button class="primary big" data-act="saveModel" data-id="${m.id}">บันทึก</button><button class="big" data-act="closeDlg">ยกเลิก</button>`);
}

/* ---------- พิมพ์เอกสาร (A4) ---------- */
const PRINT_MARK = '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="4" rx="1" fill="#ff9d4d"/><rect x="4.5" y="9.6" width="15" height="10.4" rx="1" fill="#ff9d4d"/><rect x="4.5" y="9.6" width="15" height="2.8" fill="#ffc28f"/><rect x="10" y="13.8" width="4" height="2.2" fill="#141414"/></svg>';
const imeiFmt = s => String(s ?? '').replace(/\s+/g, ''); // พิมพ์เป็นเลขติดกัน ไม่เว้นวรรค
// cells: [label, value, span] — span: ไม่ใส่ = 1 ช่อง, 2 = 2 ช่อง, 1/true = เต็มแถว
function metaGrid(cells, cols = 3) {
  let html = '', used = 0;
  const pad = k => { html += '<div></div>'.repeat(k); };
  cells.filter(x => x[1]).forEach(([k, v, sp]) => {
    const w = sp === 2 ? Math.min(2, cols) : sp ? cols : 1;
    if (used + w > cols) { pad(cols - used); used = 0; }
    html += `<div style="${w > 1 ? `grid-column:span ${w}` : ''}"><span class="lbl">${k}</span><span class="val">${v}</span></div>`;
    used = (used + w) % cols;
  });
  if (used) pad(cols - used);
  return `<div class="meta c${cols}">${html}</div>`;
}
// โลโก้ในใบพิมพ์: ฝังเป็นข้อมูลรูป (data URL) — หน้าต่างพิมพ์ไม่ต้องโหลดรูปเอง
let LOGO_DATA = '';
const loadLogoData = () => fetch('lemonit-h.png').then(r => r.ok ? r.blob() : Promise.reject()).then(b => new Promise(res => { const f = new FileReader(); f.onload = () => res(f.result); f.readAsDataURL(b); })).then(d => { LOGO_DATA = d; }).catch(() => {});
loadLogoData();
const LOGO_URL = () => LOGO_DATA || new URL('lemonit-h.png', location.href).href;
const sheetHead = ({ title, en, no, sub, status }) => `<header class="hd"><div class="brand"><img class="plogo" src="${LOGO_URL()}" alt="Lemon iT"><div class="bsep"></div><div>
  <div class="kicker">${en}${ORG ? ' · ' + esc(ORG) : ''}</div><h1>${title}</h1>${sub ? `<div class="sub">${sub}</div>` : ''}</div></div>
  <div class="docno"><small>เลขที่เอกสาร</small><div class="v">${esc(no)}</div>${status || ''}</div></header>`;
const signBox = (a, b) => `<div class="sign">${[a, b].map(t => `<div><div class="ttl">${t}</div><div class="ln"></div>
  <div class="nm"><span>( ........................................ )</span><span>วันที่ ____ / ____ / ______</span></div></div>`).join('')}</div>`;
const PRINT_CSS = `@page{size:A4;margin:13mm 13mm 15mm;@bottom-right{content:"หน้า " counter(page) " / " counter(pages);font:9.5px "Prompt","Noto Sans Thai",sans-serif;color:#57524c}}
*{box-sizing:border-box}
:root{--ink:#141414;--mut:#4a4540;--line:#e2ddd7;--soft:#f1ede8;--yel:#ffc61a;--or:#ff9640}
body{font:12.5px/1.6 "Prompt","Noto Sans Thai","Sukhumvit Set","Leelawadee UI",system-ui,sans-serif;color:var(--ink);margin:0;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.mono,.imei,.docno .v,.kicker,td.n,.pill b,.q{font-family:"JetBrains Mono","IBM Plex Mono",ui-monospace,Menlo,monospace}
.hd{display:flex;justify-content:space-between;align-items:flex-start;gap:20px;padding-bottom:16px;border-bottom:1px solid var(--line);position:relative}
.hd::after{content:"";position:absolute;left:0;bottom:-1px;width:84px;height:3px;background:linear-gradient(90deg,var(--yel),var(--or));border-radius:2px}
.brand{display:flex;gap:14px;align-items:center}
.mark{width:48px;height:48px;border-radius:13px;background:var(--ink);display:grid;place-items:center;flex:none}
.mark svg{width:28px;height:28px}
.plogo{height:44px;width:auto;flex:none}.bsep{width:1px;align-self:stretch;background:var(--line);margin:2px 2px}
.kicker{font-weight:500;font-size:9.5px;letter-spacing:.2em;text-transform:uppercase;color:var(--mut);margin-bottom:5px}
h1{font-size:25px;line-height:1.1;margin:0;font-weight:600;letter-spacing:-.01em}
.sub{color:var(--mut);font-size:12px;margin-top:4px}
.docno{text-align:right;flex:none}
.docno small{display:block;color:var(--mut);font-size:10.5px;margin-bottom:5px}
.docno .v{font-weight:500;font-size:17px;letter-spacing:.02em;background:var(--yel);padding:5px 12px;border-radius:8px;display:inline-block}
.st{margin-top:7px}
.pst{display:inline-block;font-size:10.5px;font-weight:500;padding:2px 10px;border-radius:99px;border:1px solid var(--line)}
.pst.s-PENDING{background:#ffe5cf;border-color:#ffcfa5;color:#8a4712}.pst.s-ISSUED{background:#e7f6ee;border-color:#b7e2c9;color:#1c9a57}.pst.s-CANCELLED{color:var(--mut)}
.meta{display:grid;gap:1px;background:var(--line);border:1px solid var(--line);border-radius:12px;overflow:hidden;margin:18px 0}
.meta.c3{grid-template-columns:repeat(3,1fr)}.meta.c2{grid-template-columns:repeat(2,1fr)}.meta.c1{grid-template-columns:1fr}
.meta>div{background:#fff;padding:8px 14px 9px;min-height:20px}
.meta>div.w{grid-column:1/-1}
.lbl{display:block;font-size:10px;font-weight:500;color:var(--mut);letter-spacing:.02em;margin-bottom:1px}
.val{font-weight:500;font-size:13px}
.sumrow{display:flex;flex-wrap:wrap;gap:6px;margin:0 0 16px}
.pill{display:inline-flex;align-items:center;gap:8px;border:1px solid #cdc6be;border-radius:99px;padding:3px 4px 3px 12px;font-weight:500;font-size:12px;background:#fff}
.pill b{background:var(--ink);color:#fff;border-radius:99px;padding:0 9px;font-size:11px;font-weight:500;line-height:19px}
table{width:100%;border-collapse:separate;border-spacing:0}
thead{display:table-header-group}
th{font-size:10.5px;font-weight:500;color:#fff;background:var(--ink);text-align:left;padding:6px 10px;letter-spacing:.03em;white-space:nowrap}
th:first-child{border-radius:6px 0 0 6px}th:last-child{border-radius:0 6px 6px 0}
td{padding:6px 10px;border-bottom:1px solid var(--line);vertical-align:middle}
tr{break-inside:avoid}
td.n,th.n{width:38px;font-size:10.5px}td.n{color:var(--mut)}
.r{text-align:right}
td.q{font-weight:500;font-size:14px}
.imei{font-weight:500;font-size:13px;letter-spacing:0;white-space:nowrap}
td.wr{border-bottom:1px solid var(--line)}
tr.grp td{background:var(--soft);color:var(--ink);font-weight:600;font-size:11.5px;padding:6px 10px;border-bottom:0}
tr.grp td span{color:var(--mut);font-weight:500}
.total{display:flex;justify-content:flex-end;align-items:baseline;gap:22px;margin-top:12px;color:var(--mut)}
.total b{font-size:20px;color:var(--ink);font-family:"IBM Plex Mono",monospace;margin:0 3px}
.sign{display:grid;grid-template-columns:1fr 1fr;gap:16px;margin-top:34px;break-inside:avoid}
.sign>div{border:1px solid var(--line);border-radius:12px;padding:12px 16px 10px}
.sign .ttl{font-size:11px;color:var(--ink);font-weight:600}
.sign .ln{border-bottom:1px dashed #a8a199;height:40px;margin-bottom:6px}
.sign .nm{display:flex;justify-content:space-between;gap:8px;font-size:10.5px;color:var(--mut)}
.slip{border:1px solid var(--line);border-left:5px solid var(--yel);border-radius:14px;padding:14px 18px 14px;break-inside:avoid;page-break-inside:avoid}
.slip .hd{padding-bottom:10px}.slip .mark{width:38px;height:38px;border-radius:10px}.slip .mark svg{width:22px;height:22px}
.slip h1{font-size:19px}.slip .docno .v{font-size:14px;padding:3px 10px}
.slipbody{display:grid;grid-template-columns:1.15fr 1fr;gap:12px;margin-top:12px}
.slipbody .meta{margin:0}
.dev{background:#fff6ee;border:1px solid #ffcfa5;border-radius:12px;padding:10px 14px}
.dev b{display:block;font-size:16px;margin-bottom:6px}.dev b.imei{font-size:19px;margin:0}
.slip .sign{margin-top:14px}.slip .sign .ln{height:30px}
.cut{display:flex;align-items:center;gap:8px;color:#bdb6ae;font-size:11px;margin:9px 0}
.cut::before,.cut::after{content:"";flex:1;border-top:1px dashed #d6d0c9}
.foot{margin-top:18px;color:#6f6a64;font-size:10px;display:flex;justify-content:space-between}
.meta.c4{grid-template-columns:repeat(4,1fr)}
/* โหมดกะทัดรัด (มากกว่า 6 เครื่อง): IMEI 4 คอลัมน์ ~70–90 เครื่องต่อหน้า */
.cp .plogo{height:36px}.cp .kicker{margin-bottom:2px}.cp .sub{margin-top:2px;font-size:11px}
.cp .docno .v{font-size:15px;padding:3px 10px}
.cp table th{padding:3px 8px;font-size:10px}.cp table td{padding:2px 8px;font-size:11px;line-height:1.35}
.cp .grp2[style]{margin-top:6px!important}
.cp .ic{padding:1px 2px;line-height:1.22}.cp .grp2{margin-top:4px}.cp .ig{margin-top:1px}
.cp .meta>div{padding:3px 11px 4px}.cp .lbl{font-size:9.5px;margin:0}.cp .hd{gap:14px}
.cp .hd{padding-bottom:10px}.cp .mark{width:40px;height:40px;border-radius:11px}.cp .mark svg{width:23px;height:23px}.cp h1{font-size:21px}
.cp .meta{margin:8px 0 4px}.cp .meta>div{padding:4px 11px 5px}.cp .val{font-size:12px}
.grp2{margin-top:5px;break-inside:auto}
.grp2 .gh{display:flex;justify-content:space-between;align-items:center;background:var(--ink);color:#fff;border-radius:5px;padding:1px 10px;font-size:10.5px;line-height:1.55;break-after:avoid}
.grp2 .gh span{background:var(--yel);color:var(--ink);font-weight:600;border-radius:99px;padding:0 8px;font-size:10.5px}
.ig{display:grid;grid-template-columns:repeat(4,1fr);column-gap:10px;margin-top:2px}
.ic{display:flex;align-items:center;gap:5px;padding:1.5px 2px;border-bottom:1px solid var(--line);font-size:10.5px;line-height:1.3;white-space:nowrap;break-inside:avoid}
.ic .n{font:500 9px "IBM Plex Mono",monospace;color:var(--mut);min-width:15px}
.ic .imei{font-size:11px;letter-spacing:0;font-weight:500}
.ic i.box{display:inline-block;width:9px;height:9px;border:1.2px solid #5f5a54;border-radius:2px;flex:none}
.cp .total{margin-top:5px}.cp .total b{font-size:17px}
.cp .sign{margin-top:10px}.cp .sign>div{padding:8px 14px 7px}.cp .sign .ln{height:28px}
.miss{margin-top:14px;border:1px solid #ffcfa5;background:#fff6ee;border-radius:10px;padding:9px 14px;break-inside:avoid}
.miss .mh{font-weight:600;font-size:12px}.miss .mh span{font-weight:500;color:var(--mut);margin-left:6px}
.miss .mi{display:flex;flex-wrap:wrap;gap:4px 16px;margin-top:4px;font-size:11px}
.miss .mi span{font-family:"IBM Plex Mono",monospace}
.miss.sold{border-color:#c9c3bc;background:#f3f1ee}
.op{margin-top:14px;break-inside:auto}
.op .gh{display:flex;align-items:baseline;gap:10px;padding:6px 2px;border-bottom:2px solid var(--ink);margin-bottom:4px;break-after:avoid}
.op .gh b{font-size:14px}.op .gh .dp{color:var(--mut);font-size:11.5px}.op .gh span:last-child{margin-left:auto;font-size:11px;color:var(--mut)}`;
function openWin() {
  const w = window.open('', '_blank');
  if (!w) { toast('เบราว์เซอร์บล็อกหน้าต่างพิมพ์', true); return null; }
  w.document.write('<p style="font:16px system-ui;padding:24px">กำลังเตรียมเอกสาร...</p>');
  return w;
}
function writePrint(w, no, body) {
  const safe = String(no).replace(/[^\w-]/g, '');
  const stamp = ((ORG ? ORG + ' · ' : '') + 'พิมพ์เมื่อ ' + new Date().toLocaleString('th-TH', { dateStyle: 'medium', timeStyle: 'short' })).replace(/["\\]/g, '');
  w.document.open();
  w.document.write(`<!doctype html><html lang="th"><head><meta charset="utf-8"><title>${safe}</title>
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Prompt:wght@300;400;500;600;700&family=JetBrains+Mono:wght@500;600;700&display=swap">
  <style>${PRINT_CSS}@page{@bottom-left{content:"${safe}  ·  ${stamp}";font:9.5px "Prompt","Noto Sans Thai",sans-serif;color:#57524c}}</style></head><body>${body}
  <script>Promise.all([document.fonts&&document.fonts.ready||0,...[...document.images].map(i=>i.complete?0:new Promise(r=>{i.onload=i.onerror=r}))]).then(()=>setTimeout(()=>print(),300));<\/script></body></html>`);
  w.document.close();
}
// พิมพ์รายการค้างคืน: p = คนเดียว · ไม่ใส่ = ทุกคน (ตามที่ค้นหาอยู่)
function printOut(p) {
  const gs = outGroups().filter(g => !p || g.person === p);
  if (!gs.length) return toast('ไม่มีรายการค้าง', true);
  const w = openWin(); if (!w) return;
  const now = new Date(), no = 'OUT-' + now.toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' }).slice(2).replace(/-/g, '');
  const dFull = d => new Date(d).toLocaleDateString('th-TH', { day: '2-digit', month: '2-digit', year: '2-digit' });
  const dv = gs.reduce((a, g) => a + g.items.length, 0), iq = gs.reduce((a, g) => a + (g.its || []).reduce((x, l) => x + ilRem(l), 0), 0);
  const tot = [dv && `${num(dv)} เครื่อง`, iq && `ของใช้ ${num(iq)} ชิ้น`].filter(Boolean).join(' · ');
  const person = g => {
    const devs = [...g.items].sort((a, b) => new Date(a.issued_at) - new Date(b.issued_at) || (a.model || '').localeCompare(b.model || '', 'th'));
    const its = [...(g.its || [])].sort((a, b) => new Date(a.issued_at) - new Date(b.issued_at));
    const dTbl = devs.length ? `<table><thead><tr><th class="n">#</th><th style="width:25%">IMEI / S/N</th><th>รุ่น</th><th style="width:12%">วันที่เบิก</th><th style="width:8%;text-align:right">ค้าง</th><th style="width:16%">ใบจ่าย</th><th style="width:20%">หมายเหตุ</th></tr></thead><tbody>
      ${devs.map((l, k) => { const n = daysSince(l.issued_at); return `<tr><td class="n">${String(k + 1).padStart(2, '0')}</td><td class="imei">${esc(imeiFmt(l.imei))}</td><td>${esc(l.model || '-')}</td><td>${dFull(l.issued_at)}</td><td style="text-align:right;${n >= 7 ? 'font-weight:700' : ''}">${n} วัน</td><td class="mono" style="font-size:10.5px">${esc(l.issue_doc)}</td><td style="font-size:10.5px">${esc(l.last_note || '')}</td></tr>`; }).join('')}</tbody></table>` : '';
    const iTbl = its.length ? `<table style="margin-top:${devs.length ? 8 : 0}px"><thead><tr><th class="n">#</th><th>ของใช้ / อุปกรณ์</th><th style="width:13%;text-align:right">ค้าง</th><th style="width:12%">วันที่เบิก</th><th style="width:8%;text-align:right">นาน</th><th style="width:16%">ใบจ่าย</th><th style="width:20%">หมายเหตุ</th></tr></thead><tbody>
      ${its.map((l, k) => `<tr><td class="n">${String(k + 1).padStart(2, '0')}</td><td>${esc(l.model)}</td><td style="text-align:right;font-weight:700">${num(ilRem(l))} ${esc(l.unit)}</td><td>${dFull(l.issued_at)}</td><td style="text-align:right">${daysSince(l.issued_at)} วัน</td><td class="mono" style="font-size:10.5px">${esc(l.issue_doc)}</td><td style="font-size:10.5px">${esc(l.last_note || '')}</td></tr>`).join('')}</tbody></table>` : '';
    const sub = [g.items.length && `${g.items.length} เครื่อง`, its.length && `ของใช้ ${num(its.reduce((a, l) => a + ilRem(l), 0))} ชิ้น`].filter(Boolean).join(' · ');
    return { devs, its, sub, html: dTbl + iTbl };
  };
  let body;
  if (p) {
    const g = gs[0], x = person(g);
    body = `<section>${sheetHead({ title: 'รายการค้างคืน', en: 'Outstanding Items', no, sub: `${esc(g.person)} · ${x.sub}` })}
      ${metaGrid([['ผู้เบิก', esc(g.person)], ['แผนก/งาน', esc(g.dept || '')], ['ข้อมูล ณ วันที่', esc(now.toLocaleString('th-TH', { dateStyle: 'medium', timeStyle: 'short' }))], ['เบิกนานสุด', `${daysSince(g.oldest)} วัน (ตั้งแต่ ${dFull(g.oldest)})`], ['ใบจ่ายที่เกี่ยวข้อง', esc([...g.docs].join(', ')), 2]], 3)}
      <div style="margin-top:12px">${x.html}</div>
      <div class="total"><span>ค้างรวม<b>${g.items.length || num(x.its.reduce((a, l) => a + ilRem(l), 0))}</b>${g.items.length ? 'เครื่อง' : 'ชิ้น'}${g.items.length && x.its.length ? ` · ของใช้ ${num(x.its.reduce((a, l) => a + ilRem(l), 0))} ชิ้น` : ''}</span></div>
      ${signBox('ผู้เบิก (รับทราบรายการค้าง)', 'ผู้จ่ายเบิก')}</section>`;
  } else {
    body = `<section>${sheetHead({ title: 'รายงานรายการค้างคืน', en: 'Outstanding Report', no, sub: `${gs.length} คน · ${tot}${state.outQ.trim() ? ` · ค้นหา “${esc(state.outQ.trim())}”` : ''}` })}
      ${metaGrid([['ข้อมูล ณ วันที่', esc(now.toLocaleString('th-TH', { dateStyle: 'medium', timeStyle: 'short' }))], ['ผู้เบิกที่ค้าง', gs.length + ' คน'], ['ค้างเกิน 7 วัน', gs.filter(g => daysSince(g.oldest) >= 7).length + ' คน']], 3)}
      ${gs.map(g => { const x = person(g), n = daysSince(g.oldest); return `<div class="op"><div class="gh"><b>${esc(g.person)}</b>${g.dept ? `<span class="dp">${esc(g.dept)}</span>` : ''}<span>${x.sub} · นานสุด ${n} วัน</span></div>${x.html}</div>`; }).join('')}
      <div class="total"><span>ค้างรวมทั้งสิ้น ${gs.length} คน ·<b>${num(dv || iq)}</b>${dv ? 'เครื่อง' : 'ชิ้น'}${dv && iq ? ` · ของใช้ ${num(iq)} ชิ้น` : ''}</span></div></section>`;
  }
  writePrint(w, no, body);
}
function printReq(no) {
  const r = state.reqs.find(x => x.req_no === no); if (!r) return;
  const w = openWin(); if (!w) return;
  const iss = r.status === 'ISSUED';
  const body = `<section>${sheetHead({ title: 'ใบขอเบิกเครื่อง', en: 'Device Request', no: r.req_no, sub: `${r.request_items.length} รุ่น · ${reqQty(r)} เครื่อง`, status: `<div class="st"><span class="pst s-${r.status}">${REQ_T[r.status]}</span></div>` })}
    ${metaGrid([['ผู้เบิก', esc(r.person)], ['แผนก / งาน', esc(r.dept)], ['วันที่ขอ', dtLong(r.created_at)], ['ผู้บันทึก', esc(r.by_name)], ['ใบจ่ายอ้างอิง', iss ? esc(r.issue_doc) : ''], ['จ่ายเมื่อ', iss ? dtLong(r.issued_at) : ''], ['วัตถุประสงค์', esc(r.purpose), 1], ['หมายเหตุ', esc(r.note), 1]], 3)}
    <table><thead><tr><th class="n">#</th><th>รุ่นเครื่อง</th><th class="r" style="width:15%">จำนวนที่ขอ</th><th class="r" style="width:15%">จ่ายจริง</th><th style="width:26%">หมายเหตุ</th></tr></thead><tbody>
    ${r.request_items.map((i, k) => `<tr><td class="n">${String(k + 1).padStart(2, '0')}</td><td><b>${esc(i.model)}</b></td><td class="r q">${i.qty}</td><td class="r q">${iss ? i.issued : ''}</td><td></td></tr>`).join('')}</tbody></table>
    <div class="total"><span>จำนวนที่ขอ<b>${reqQty(r)}</b>เครื่อง</span>${iss ? `<span>จ่ายจริง<b>${reqIssued(r)}</b>เครื่อง</span>` : ''}</div>
    ${signBox('ผู้ขอเบิก', 'ผู้อนุมัติ / ผู้จ่ายเบิก')}</section>`;
  writePrint(w, r.req_no, body);
}
async function printDoc(no, mode = 'table') {
  const w = openWin(); if (!w) return;
  let d; try { d = await getDoc(no); } catch (e) { w.close(); return toast(errMsg(e), true); }
  if (!d) { w.close(); return toast('ไม่พบเอกสาร', true); }
  const its = docItm(d), hasDev = docDev(d).length > 0;
  const iss = d.type === 'ISSUE', what = !its.length ? 'เครื่อง' : hasDev ? 'เครื่องและอุปกรณ์' : 'อุปกรณ์';
  const title = iss ? 'ใบจ่าย' + what : 'ใบรับคืน' + what, en = (iss ? 'Issue Note' : 'Return Note');
  const itTbl = its.length ? `<div class="grp2" style="margin-top:10px"><div class="gh"><b>ของใช้ / อุปกรณ์</b><span>${its.length} รายการ</span></div></div>
    <table><thead><tr><th class="n">#</th><th>รายการ</th><th style="width:16%;text-align:right">จำนวน</th><th style="width:12%">หน่วย</th><th style="width:30%">สภาพ / หมายเหตุ</th></tr></thead><tbody>
    ${its.map((i, k) => `<tr><td class="n">${String(k + 1).padStart(2, '0')}</td><td>${esc(i.model)}${i.serials?.length ? `<div class="imei" style="font-size:10px;color:var(--mut);margin-top:2px">${i.serials.map(esc).join(' · ')}</div>` : ''}</td><td style="text-align:right;font-weight:700">${num(i.qty)}</td><td>${esc(unitByName(i.model))}</td><td></td></tr>`).join('')}</tbody></table>` : '';
  const itTotal = its.length ? ` · ของใช้ ${num(its.reduce((a, i) => a + i.qty, 0))} ชิ้น` : '';
  const items = [...docDev(d)].sort((a, b) => (a.model || '').localeCompare(b.model || '', 'th')), n = items.length;
  const groups = new Map(); items.forEach(i => { const k = i.model || '-'; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(i); });
  const who = iss ? 'ผู้เบิก / ผู้รับเครื่อง' : 'ผู้คืนเครื่อง';
  const sign = iss ? signBox('ผู้รับเครื่อง', 'ผู้จ่ายเครื่อง') : signBox('ผู้คืนเครื่อง', 'ผู้รับคืน');
  let body;
  if (mode === 'slip') {
    body = items.map((it, k) => `<section class="slip">${sheetHead({ title, en, no: d.doc_no, sub: `เครื่องที่ ${k + 1} / ${n}` })}
      <div class="slipbody"><div class="dev"><span class="lbl">รุ่นเครื่อง</span><b>${esc(it.model || '-')}</b><span class="lbl">IMEI / ซีเรียล</span><b class="imei">${esc(imeiFmt(it.imei))}</b></div>
      ${metaGrid([[who, esc(d.person)], ['แผนก / งาน', esc(d.dept)], ['วันที่', dtLong(d.created_at)]], 1)}</div>${sign}</section>`).join('<div class="cut">✂</div>');
  } else {
    const metaCells = [[who, esc(d.person)], ['แผนก / งาน', esc(d.dept)], ['วันที่', dtLong(d.created_at)], ['ผู้บันทึก', esc(d.by_name)], ['วัตถุประสงค์', esc(d.purpose), 2], ['หมายเหตุ', esc(d.note), 2]];
    const pills = `<div class="sumrow">${[...groups].map(([m, a]) => `<span class="pill">${esc(m)}<b>${a.length}</b></span>`).join('')}</div>`;
    const miss = !iss && d.missing?.length ? `<div class="miss"><div class="mh">เครื่องที่ยังไม่คืน ${d.missing.length} เครื่อง<span>เหตุผล: ${esc(d.missing_reason)}</span></div>
      <div class="mi">${d.missing.map(m => `<span>${esc(imeiFmt(m.imei))} · ${esc(m.model || '-')}</span>`).join('')}</div></div>` : '';
    const sold = !iss && d.sold?.length ? `<div class="miss sold"><div class="mh">ขายแล้ว ${d.sold.length} เครื่อง<span>ปิดรายการ ไม่คืนเข้าสต็อก</span></div>
      <div class="mi">${d.sold.map(m => `<span>${esc(imeiFmt(m.imei))} · ${esc(m.model || '-')}</span>`).join('')}</div></div>` : '';
    const head = sheetHead({ title, en, no: d.doc_no, sub: `${n} เครื่อง · ${groups.size} รุ่น${its.length ? ` · อุปกรณ์ ${its.length} รายการ` : ''}${d.req_no ? ' · อ้างอิงคำขอ ' + esc(d.req_no) : ''}` });
    if (!n) {
      body = `<section>${sheetHead({ title, en, no: d.doc_no, sub: its.length ? `อุปกรณ์ ${its.length} รายการ${d.req_no ? ' · อ้างอิงคำขอ ' + esc(d.req_no) : ''}` : 'ไม่มีเครื่องคืนเข้าคลัง' })}${metaGrid(metaCells, 4)}${itTbl}${its.length ? `<div class="total"><span>รวมทั้งสิ้น<b>${num(its.reduce((a, i) => a + i.qty, 0))}</b>ชิ้น · ${its.length} รายการ</span></div>` : ''}${sold}${miss}${sign}</section>`;
    } else if (n + (groups.size > 1 ? groups.size : 0) + its.length <= 6) { // แบบตารางใหญ่ (มีช่องสภาพ/หมายเหตุ) — เฉพาะใบเล็ก ให้จบ 1 หน้าเสมอแม้พิมพ์จากมือถือ
      let k = 0;
      body = `<section>${head}${metaGrid(metaCells, 4)}${pills}
      <table><thead><tr><th class="n">#</th><th>IMEI / ซีเรียล</th><th>รุ่นเครื่อง</th><th style="width:30%">สภาพ / หมายเหตุ</th></tr></thead><tbody>
      ${[...groups].map(([m, a]) => (groups.size > 1 ? `<tr class="grp"><td colspan="4">${esc(m)} <span>· ${a.length} เครื่อง</span></td></tr>` : '')
        + a.map(it => `<tr><td class="n">${String(++k).padStart(2, '0')}</td><td class="imei">${esc(imeiFmt(it.imei))}</td><td>${esc(it.model || '-')}</td><td></td></tr>`).join('')).join('')}
      </tbody></table>
      ${itTbl}<div class="total"><span>รวมทั้งสิ้น<b>${n}</b>เครื่อง${itTotal}</span></div>${sold}${miss}${sign}</section>`;
    } else {
      // แบบกะทัดรัด: จัดกลุ่มตามรุ่น · IMEI เรียง 4 คอลัมน์ (≈ 70–90 เครื่อง + ของใช้ จบใน A4 ใบเดียว)
      let k = 0;
      body = `<section class="cp">${head}${metaGrid(metaCells, 4)}
        ${[...groups].map(([m, a]) => `<div class="grp2"><div class="gh"><b>${esc(m)}</b><span>${a.length} เครื่อง</span></div>
          <div class="ig">${a.map(it => `<div class="ic"><i class="box"></i><span class="n">${String(++k).padStart(2, '0')}</span><span class="imei">${esc(imeiFmt(it.imei))}</span></div>`).join('')}</div></div>`).join('')}
        ${itTbl}<div class="total"><span>รวมทั้งสิ้น<b>${n}</b>เครื่อง · ${groups.size} รุ่น${itTotal}</span></div>${sold}${miss}${sign}</section>`;
    }
  }
  writePrint(w, d.doc_no, body);
}

/* ---------- actions ---------- */
const actions = {
  ...DEBT_ACTS,
  scan: d => openScanner(code => addImei(d.k, code), { multi: true }),
  del: d => { state.cart.return = state.cart.return.filter(x => x.imei !== d.imei); renderRet(); saveDraft(); },
  pickReason: d => { const i = $('#missReason'); if (i) { i.value = d.v; i.focus(); } },
  toggleSold: d => { retSold.has(d.imei) ? retSold.delete(d.imei) : retSold.add(d.imei); renderMissDlg(); },
  soldAll: () => { const m = retMissing(); retSold = m.every(l => retSold.has(l.imei)) ? new Set() : new Set(m.map(l => l.imei)); renderMissDlg(); },
  confirmReturn: () => {
    const sold = retMissing().filter(l => retSold.has(l.imei)).map(l => l.imei);
    const keep = retMissing().filter(l => !retSold.has(l.imei)).map(l => l.imei);
    const ikeep = retIMissing().filter(l => !retLost.has(l.id));
    const iany = retILoans().some(l => retIGot(l.id) > 0) || retLost.size;
    if (!state.cart.return.length && !sold.length && !iany) { toast('ยังไม่มีเครื่องหรือของที่คืน', true); return; }
    const reason = ($('#missReason')?.value || '').trim();
    if ((keep.length || ikeep.length || retLost.size) && !reason) { const i = $('#missReason'); if (i) { i.setCustomValidity('กรุณาระบุเหตุผล หรือเลือกจากตัวเลือกด้านล่าง'); i.reportValidity(); i.oninput = () => i.setCustomValidity(''); } return; }
    doReturn(keep, reason, sold);
  },
  toggleLost: d => { const id = +d.id; retLost.has(id) ? retLost.delete(id) : retLost.add(id); renderMissDlg(); },
  retIQ: d => { const l = state.iopen.find(x => x.id === +d.id); if (!l) return; const rem = ilRem(l);
    const v = d.d === 'all' ? (retIGot(l.id) >= rem ? 0 : rem) : Math.max(0, Math.min(rem, retIGot(l.id) + +d.d));
    if (v) state.retItems[l.id] = v; else delete state.retItems[l.id]; saveDraft(); renderRet(); },
  fserRm: d => { const a = state.ful.ser?.[d.id]; if (!a) return; state.ful.ser[d.id] = a.filter(x => x !== d.v); saveDraft(); renderFul(); },
  fulQ: d => { const r = curReq(), l = r?.request_items.find(x => x.model_id === +d.id); if (!l) return; const cur = state.ful.qty[l.model_id] || 0;
    state.ful.qty[l.model_id] = d.d === 'all' ? (cur >= l.qty ? 0 : l.qty) : Math.max(0, Math.min(l.qty, cur + +d.d)); saveDraft(); renderFul(); },
  printOut: d => printOut(d.p),
  pickPerson: d => { if (state.retPerson !== d.p) { state.retPerson = d.p; state.cart.return = []; state.retItems = {}; saveDraft(); } renderRetAll(); },
  retClear: () => {
    if (state.cart.return.length && !confirm(`ยิงไปแล้ว ${state.cart.return.length} เครื่อง — เปลี่ยนผู้เบิกจะล้างรายการที่ยิงไว้`)) return;
    state.retPerson = ''; state.cart.return = []; state.retItems = {}; state.retQ = ''; saveDraft(); renderRetAll();
  },
  retPerson: d => {
    if (state.retPerson !== d.p) { state.retPerson = d.p; state.cart.return = []; state.retItems = {}; saveDraft(); }
    if (dlg().open) dlg().close();
    go('return');
  },
  addBulk: d => {
    const ta = $('#bulk-' + d.k); if (!ta) return;
    const bad = [];
    ta.value.split(/[\s,;]+/).filter(Boolean).forEach(x => { if (addImei(d.k, x).startsWith('✗')) bad.push(x); });
    ta.value = bad.join('\n');
    toast(bad.length ? `เพิ่มไม่ได้ ${bad.length} รายการ (เหลือไว้ในช่องวาง)` : 'เพิ่มรายการแล้ว', !!bad.length);
  },
  qty: d => setQty(+d.id, (state.req.qty[d.id] || 0) + +d.d),
  submitReq, commitFul, commitReturn,
  setRq: d => { state.rq = d.s; document.querySelectorAll('.seg button').forEach(b => b.classList.toggle('on', b.dataset.s === d.s)); renderReqList(); },
  viewReq: d => showReq(d.no),
  startFul: d => startFul(d.no),
  setCur: d => { state.ful.cur = +d.id; renderFul(); saveDraft(); },
  fulDel: d => { state.ful.items = state.ful.items.filter(x => x.imei !== d.imei); renderFul(); saveDraft(); },
  cancelReq: d => guarded(async () => {
    if (!confirm(`ยกเลิกคำขอ ${d.no}?`)) return;
    await rpc('req_cancel', { p_req_no: d.no, p_by: opName() });
    if (state.ful?.no === d.no) { state.ful = null; saveDraft(); }
    dlg().close(); await refresh(); render(); toast('ยกเลิกคำขอแล้ว');
  }),
  moreReqs: () => guarded(async () => { state.reqLimit += 200; await loadReqs(); renderReqList(); }),
  addModel: () => guarded(async () => {
    const name = state.newModel.trim(), qty = Math.floor(+state.newQty || 0);
    if (!name) return toast('กรุณาระบุชื่อรุ่น', true);
    if (qty < 0) return toast('สต็อกต้องไม่ติดลบ', true);
    await rpc('model_save', { p_id: null, p_name: name, p_active: true, p_stock: qty, p_by: opName() });
    state.newModel = ''; state.newQty = ''; await refresh(); render(); toast('เพิ่มรุ่น ' + name);
  }),
  stockDlg: d => stockDlg(d.id),
  stkSheet: d => stkSheet(d.id),
  actTpl: () => actTemplate(),
  actImpGo: () => guarded(async () => {
    const im = state.actImp; if (!im?.ok.length) return;
    let added = 0, skipped = [];
    for (let i = 0; i < im.ok.length; i += 500) {
      const part = im.ok.slice(i, i + 500); toast(`กำลังนำเข้า ${Math.min(i + 500, im.ok.length)} / ${im.ok.length}...`);
      const r = await rpc('act_import', { p_rows: part.map(x => ({ line: x.line, imei: x.imei, model: x.model, color: x.color, note: x.note, at: x.at })), p_by: opName() });
      added += r.added; skipped = skipped.concat(r.skipped || []);
    }
    state.actImp = null; await loadActs(); go('act');
    toast(`นำเข้า Activate แล้ว ${num(added)} เครื่อง${skipped.length ? ` · ข้าม ${skipped.length} (เช่น แถว ${skipped[0].line}: ${skipped[0].why})` : ''}`, !!skipped.length && !added);
  }),
  sqClear: () => { state.sq = ''; const i = $('[data-bind=sq]'); if (i) { i.value = ''; i.focus(); } renderStockList(); },
  imeiHit: d => { if (d.p) personDlg(d.p); else if (d.id) devEditDlg(d.imei, +d.id); },
  stockTab: d => { state.stockTab = d.t; state.sq = ''; render(); },
  niRet: d => { state.newItem.ret = d.v === '1'; document.querySelectorAll('[data-act=niRet]').forEach(b => b.classList.toggle('on', b.dataset.v === d.v)); },
  addItem: () => guarded(async () => {
    const ni = state.newItem, name = ni.name.trim(), qty = Math.floor(+ni.qty || 0);
    if (!name) return toast('กรุณาระบุชื่อ', true);
    if (qty < 0) return toast('จำนวนต้องไม่ติดลบ', true);
    await rpc('item_save', { p_id: null, p_name: name, p_unit: ni.unit.trim() || 'ชิ้น', p_returnable: ni.ret, p_active: true, p_stock: qty, p_by: opName() });
    state.newItem = { name: '', unit: '', qty: '', ret: ni.ret }; await refresh(); render(); toast('เพิ่ม ' + name);
  }),
  itemDlg: d => itemDlg(d.id),
  saveItem: d => guarded(async () => {
    await rpc('item_save', { p_id: +d.id, p_name: $('#iName').value, p_unit: $('#iUnit').value, p_returnable: $('#iRet').checked, p_active: $('#iActive').checked, p_stock: null, p_by: opName() });
    dlg().close(); await loadModels(); renderStockList(); toast('บันทึกแล้ว');
  }),
  personDlg: d => personDlg(d.p),
  actSave: () => actSave(false),
  actAtClear: () => { state.actAt = ''; actReadForm(); state.actAt = ''; const fe = $('#actForm'); if (fe) fe.innerHTML = actFormHtml(); },
  actEdit: d => actEditDlg(d.id),
  actEditSave: d => guarded(async () => {
    const at = $('#aeAt').value, model = $('#aeModel').value.trim(), color = $('#aeColor').value.trim();
    if (!at) return toast('กรุณาระบุวันที่', true);
    if (new Date(at) > new Date(Date.now() + 6e5)) return toast('วันที่อยู่ในอนาคตไม่ได้', true);
    if (!model || !color) return toast('กรุณาระบุรุ่นและสี', true);
    const m = state.models.find(x => x.name.trim().toLowerCase() === model.toLowerCase());
    await rpc('act_update', { p_id: +d.id, p_model_id: m ? m.id : null, p_model: model, p_color: color, p_note: $('#aeNote').value, p_at: new Date(at).toISOString() });
    dlg().close(); await loadActs(); renderActs(); toast('แก้ไขแล้ว');
  }),
  actAccess: d => guarded(async () => {
    await rpc('act_set_access', { p_mode: d.m }); state.actAccess = d.m;
    document.querySelectorAll('[data-act=actAccess]').forEach(b => b.classList.toggle('on', b.dataset.m === d.m)); toast('บันทึกสิทธิ์แล้ว');
  }),
  shCopy: async d => { const i = $('#shl-' + d.id), v = i?.value || ''; try { await navigator.clipboard.writeText(v); } catch { i?.select(); document.execCommand?.('copy'); } toast('คัดลอกลิงก์แล้ว'); },
  shOpen: d => { const x = state.actShares?.find(v => v.id === +d.id); if (x) window.open(shareUrl(x.token), '_blank'); },
  shToggle: d => guarded(async () => { const x = state.actShares.find(v => v.id === +d.id); await rpc('act_share_save', { p_id: x.id, p_name: x.name, p_keywords: x.keywords, p_on: !x.on, p_new: false }); await loadActShare(); toast(x.on ? `ปิดลิงก์ ${x.name} แล้ว — ลิงก์เปิดไม่ได้` : `เปิดลิงก์ ${x.name} แล้ว`); }),
  shEdit: d => shEditDlg(d.id),
  shKwAdd: d => { const kw = shKwList(); if (!kw.some(k => k.toLowerCase() === d.v.toLowerCase())) kw.push(d.v); $('#shKw').value = kw.join(', '); if (!$('#shName').value.trim()) $('#shName').value = d.v; shPreview(); },
  shSave: d => guarded(async () => {
    const name = $('#shName').value.trim(); if (!name) return toast('กรุณาตั้งชื่อลิงก์', true);
    const x = d.id ? state.actShares.find(v => v.id === +d.id) : null;
    await rpc('act_share_save', { p_id: x ? x.id : null, p_name: name, p_keywords: shKwList(), p_on: x ? x.on : true, p_new: false });
    dlg().close(); await loadActShare(); toast(x ? 'บันทึกแล้ว' : `สร้างลิงก์ ${name} แล้ว — กดคัดลอกส่งได้เลย`);
  }),
  shRegen: d => { if (!confirm('สร้างรหัสลิงก์ใหม่? ลิงก์เดิมที่ส่งไปแล้วจะเปิดไม่ได้อีก')) return; guarded(async () => { const x = state.actShares.find(v => v.id === +d.id);
    await rpc('act_share_save', { p_id: x.id, p_name: x.name, p_keywords: x.keywords, p_on: true, p_new: true }); dlg().close(); await loadActShare(); toast('สร้างลิงก์ใหม่แล้ว'); }); },
  shDel: d => { const x = state.actShares.find(v => v.id === +d.id); if (!confirm(`ลบลิงก์ “${x.name}”? คนที่มีลิงก์นี้จะเปิดไม่ได้อีก`)) return;
    guarded(async () => { await rpc('act_share_delete', { p_id: x.id }); dlg().close(); await loadActShare(); toast('ลบลิงก์แล้ว'); }); },
  pubRefresh: () => loadPublic(),
  actPick: d => { state.actM = d.m || ''; renderActs(); $('#actList')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); },
  actColor: d => { const c = $('#actColor'); if (c) c.value = d.v; state.act.color = d.v; },
  actExport: () => exportActs(),
  actSelOn: () => { state.actSel = new Set(); renderActs(); },
  actSelOff: () => { state.actSel = null; renderActs(); },
  actSelAll: () => { const v = actVisible(); const all = v.length && v.every(a => state.actSel.has(a.id)); v.forEach(a => all ? state.actSel.delete(a.id) : state.actSel.add(a.id)); renderActs(); },
  actSelDel: () => {
    const ids = [...state.actSel]; if (!ids.length) return;
    if (!confirm(`ลบรายการ Activate ${ids.length} รายการ? (ลบแล้วกู้คืนไม่ได้)`)) return;
    guarded(async () => { const n = await rpc('act_delete_many', { p_ids: ids }); state.actSel = null; await loadActs(); renderActs(); toast(`ลบแล้ว ${n} รายการ`); });
  },
  actDel: d => {
    if (!confirm(`ลบรายการ Activate ของ ${d.imei}?`)) return;
    guarded(async () => { await rpc('act_delete', { p_id: +d.id }); if (dlg().open) dlg().close(); await loadActs(); renderActs(); toast('ลบแล้ว'); });
  },
  tplQty: d => { const n = Math.max(0, Math.min(2000, (state.tpl[d.id] || 0) + +d.d)); if (n) state.tpl[d.id] = n; else delete state.tpl[d.id]; const i = $(`[data-tpl="${d.id}"]`); if (i) { i.value = n || ''; i.closest('.pick').classList.toggle('on', n > 0); } const t = $('#tplTotal'); if (t) t.textContent = tplTotal(); },
  tplNewAdd: () => {
    const name = $('#tpNewName').value.trim(), qty = Math.floor(+$('#tpNewQty').value || 0);
    if (!name) return toast('ใส่ชื่อรุ่นใหม่', true);
    if (qty < 1) return toast('ใส่จำนวนเครื่อง', true);
    if (state.models.some(m => m.name.trim().toLowerCase() === name.toLowerCase())) return toast('รุ่นนี้มีในระบบแล้ว — ใช้ปุ่ม + ด้านบนแทน', true);
    state.tplNew.push({ name, qty }); renderTpl();
  },
  tplNewDel: d => { state.tplNew.splice(+d.i, 1); renderTpl(); },
  tplExport: () => exportTemplate(),
  impMode: d => { state.impMode = d.m; document.querySelectorAll('[data-act=impMode]').forEach(b => b.classList.toggle('on', b.dataset.m === d.m)); renderImp(); },
  impBadExport: () => {
    const im = state.imp; if (!im) return;
    const rows = [[{ v: 'แถว', s: 1 }, { v: 'รุ่น', s: 1 }, { v: 'IMEI', s: 1 }, { v: 'ปัญหา', s: 1 }], ...im.problems.map(p => [{ v: p.line, s: 2, n: 1 }, { v: p.model, s: 2 }, { v: p.imei, s: 3 }, { v: p.why, s: 2 }])];
    downloadBlob(`IMEI-มีปัญหา-${todayISO()}.xlsx`, XL.workbook([{ name: 'มีปัญหา', widths: [8, 30, 22, 50], rows, freeze: true }]));
  },
  impCommit: () => guarded(async () => {
    const im = state.imp; if (!im) return; analyzeImport();
    if (!im.ok) return toast('ไม่มีรายการที่นำเข้าได้', true);
    if (im.groups.some(g => g.over)) return toast('โหมดลง IMEI ของเดิม: บางรุ่นเกินจำนวนของเดิม', true);
    const newOnes = im.groups.filter(g => g.isNew);
    if (newOnes.length && !confirm(`จะสร้างรุ่นใหม่ ${newOnes.length} รุ่น:\n• ${newOnes.map(g => g.name).join('\n• ')}\n\nยืนยันนำเข้า?`)) return;
    for (const g of newOnes) { const id = await rpc('model_save', { p_id: null, p_name: g.name, p_active: true, p_stock: 0, p_by: opName() }); g.model = { id, name: g.name, stock: 0 }; }
    // โหมดลง IMEI ของเดิมใช้กับรุ่นที่เพิ่งสร้างไม่ได้ (ยังไม่มีของเดิม) → รับเข้าใหม่
    const done = [], fail = [];
    for (const g of im.groups) {
      const mode = g.isNew ? 'new' : state.impMode;
      try { await rpc('stock_receive', { p_model_id: g.model.id, p_imeis: g.imeis, p_mode: mode, p_note: `นำเข้าจากไฟล์ ${im.fileName}`, p_by: opName() }); done.push(`${g.name} ${g.imeis.length}`); }
      catch (e) { fail.push(`${g.name}: ${errMsg(e)}`); }
    }
    state.imp = null; state.tpl = {}; state.tplNew = [];
    await refresh(); state.view = 'stock'; render();
    if (fail.length) showDialog(`<h2>นำเข้าเสร็จบางส่วน</h2>${done.length ? `<p>✅ สำเร็จ: ${done.map(esc).join(' · ')}</p>` : ''}<p style="color:var(--red)">❌ ไม่สำเร็จ:<br>${fail.map(esc).join('<br>')}</p><button class="primary big" data-act="closeDlg">ปิด</button>`);
    else toast(`นำเข้าสต็อกแล้ว ${im.ok} เครื่อง (${done.length} รุ่น)`);
  }),
  rcvGo: d => { if (d.id && +d.id !== state.rcv.model_id) state.rcv = { model_id: +d.id, mode: 'new', items: [], note: '' }; saveDraft(); go('receive'); },
  rcvModel: d => {
    const id = d.id ? +d.id : null;
    if (state.rcv.items.length && id !== state.rcv.model_id && !confirm(`ยิงไปแล้ว ${state.rcv.items.length} เครื่อง — เปลี่ยนรุ่นจะล้างรายการที่ยิงไว้`)) return;
    if (id !== state.rcv.model_id) state.rcv.items = [];
    state.rcv.model_id = id; state.rcv.mode = 'new'; saveDraft(); renderRcv(true);
  },
  rcvMode: d => {
    if (d.m === 'register' && state.rcv.items.length > unregOf(state.rcv.model_id)) return toast(`ของเดิมที่ยังไม่ลง IMEI มี ${unregOf(state.rcv.model_id)} เครื่อง — ลบรายการที่ยิงเกินก่อน`, true);
    state.rcv.mode = d.m; saveDraft(); renderRcv(true);
  },
  rcvDel: d => { state.rcv.items = state.rcv.items.filter(x => x !== d.imei); saveDraft(); renderRcv(); },
  rcvCommit: () => guarded(async () => {
    const r = state.rcv;
    if (!r.model_id) return toast('เลือกรุ่นก่อน', true);
    if (!r.items.length) return toast('ยังไม่ได้ยิง IMEI', true);
    const n = r.items.length, name = mName(r.model_id);
    const bal = await rpc('stock_receive', { p_model_id: r.model_id, p_imeis: r.items, p_mode: r.mode, p_note: r.note, p_by: opName() });
    state.rcv = { model_id: null, mode: 'new', items: [], note: '' }; saveDraft();
    await refresh(); state.view = 'stock'; render(); toast(`${r.mode === 'new' ? 'รับเข้า' : 'ลง IMEI'} ${name} ${n} เครื่องแล้ว · คงเหลือ ${num(bal)}`);
  }),
  imeiDlg: d => { state.imeiQ = ''; state.imeiSel = new Set(); imeiDlg(d.id); },
  imeiBack: d => imeiDlg(d.id),
  imeiSelClear: d => { state.imeiSel = new Set(); imeiDlg(d.id); },
  devEdit: d => devEditDlg(d.imei, d.id),
  devEditSave: d => guarded(async () => {
    const ni = $('#deImei').value.trim().toUpperCase(), mid = +$('#deModel').value;
    if (!/^[A-Z0-9-]{5,30}$/.test(ni)) return toast('IMEI ไม่ถูกต้อง', true);
    if (ni === d.imei && mid === +d.id) return imeiDlg(d.id);
    await rpc('dev_edit', { p_imei: d.imei, p_new_imei: ni, p_model_id: mid, p_by: opName() });
    state.imeiSel.delete(d.imei); await refresh(); renderStockList(); imeiDlg(mid);
    toast(mid !== +d.id ? `ย้าย ${ni} ไปรุ่น ${state.modelMap.get(mid)?.name || ''} แล้ว` : `แก้เป็น ${ni} แล้ว`);
  }),
  devDelOne: d => devDelDlg([d.imei], d.id),
  devDelSel: d => devDelDlg([...state.imeiSel], d.id),
  devDelGo: d => guarded(async () => {
    const list = state.devDel || []; if (!list.length) return;
    const n = await rpc('dev_delete', { p_imeis: list, p_keep_qty: d.keep === '1', p_by: opName() });
    list.forEach(i => state.imeiSel.delete(i)); state.devDel = null;
    await refresh(); renderStockList(); imeiDlg(d.id); toast(`ลบ IMEI ${n} เครื่องแล้ว${d.keep === '1' ? ' · จำนวนสต็อกคงเดิม' : ' · ลดจำนวนสต็อกแล้ว'}`);
  }),
  imeiRemove: d => {
    const why = prompt(`ตัด ${d.imei} ออกจากสต็อก — ระบุเหตุผล (เช่น เครื่องเสีย / สูญหาย / ย้ายคลัง)`); if (why == null) return;
    if (!why.trim()) return toast('กรุณาระบุเหตุผล', true);
    guarded(async () => { await rpc('stock_remove', { p_imeis: [d.imei], p_note: why, p_by: opName() }); await refresh(); renderStockList(); imeiDlg(d.id); toast(`ตัด ${d.imei} ออกแล้ว`); });
  },
  authTab: d => { state.authTab = d.t; render(); },
  billTab: d => { state.billTab = d.t; state.billShow = 30; render(); },
  billRange: d => { state.billRange = d.r; state.billF.day = null; render(); },
  billPick: d => { state.billF[d.k] = state.billF[d.k] === d.v ? null : d.v; state.billTab = 'list'; state.billShow = 30; render(); window.scrollTo(0, 0); },
  billMonth: d => { state.billRange = 'custom'; state.billFrom = d.v + '-01'; const [y, m] = d.v.split('-').map(Number); state.billTo = new Date(y, m, 0).toLocaleDateString('sv-SE'); render(); },
  billMore: () => { state.billShow = (state.billShow || 30) + 30; render(); },
  billNew: () => { if (!isIssuer()) return; state.billEdit = 'new'; state.billDraft = { keep: [], add: [], del: [] }; render(); window.scrollTo(0, 0); },
  billEdit: d => { const b = state.bills.find(x => x.id === +d.id); if (!b) return; state.billEdit = b.id;
    state.billDraft = { keep: (state.billImgs.get(b.id) || []).map(r => ({ id: r.id, data: r.data })), add: [], del: [] }; render(); window.scrollTo(0, 0); },
  billCancel: () => { state.billEdit = null; state.billDraft = null; render(); },
  billImgView: d => billImgDlg(d.b, +d.i),
  pasteImg: () => pasteImgBtn(),
  xmasSet: d => { state.xmasMem = d.v; try { localStorage.setItem('xmas', d.v); } catch { } applyXmas(); render(); toast(d.v === 'off' ? 'ปิดธีมคริสต์มาสแล้ว' : xmasOn() ? 'เปิดธีมคริสต์มาสแล้ว 🎄' : 'ตั้งเป็นอัตโนมัติแล้ว'); },
  pubCheck: d => pubCheck(d.id),
  pubF: d => { state.pubF = d.f; renderActs(); },
  pubNameDlg: () => pubNameDlg(),
  pubNameSave: d => { const v = ($('#pubNm')?.value || '').trim().slice(0, 60); if (!v) return toast('กรุณาใส่ชื่อ', true);
    setPubName(v); dlg().close(); renderPublic(); toast('บันทึกชื่อแล้ว — ติ๊กยืนยันการ Act ได้เลย'); if (d.id) pubCheck(d.id); },
  billImgRm: d => { const r = state.billDraft; if (!r) return;
    if (d.k[0] === 'k') { const id = +d.k.slice(1); r.keep = r.keep.filter(x => x.id !== id); r.del.push(id); } else r.add.splice(+d.k.slice(1), 1);
    $('#billImgEd').innerHTML = billImgEdHtml(); },
  billSave: () => guarded(async () => {
    const e = state.billEdit, b = e && e !== 'new' ? state.bills.find(x => x.id === e) : null;
    const date = $('#biDate').value, sales = $('#biSales').value.trim(), cat = document.querySelector('[name=biCat]:checked')?.value || '', reason = $('#biReason').value.trim();
    if (!date) return toast('กรุณาใส่วันที่บิล', true);
    if (!sales) return toast('กรุณาใส่ชื่อเซลล์', true);
    if (!cat) return toast('กรุณาเลือกว่าผิดเนื่องจากอะไร', true);
    if (cat === 'อื่นๆ' && !reason) return toast('หัวข้อ “อื่นๆ” ต้องใส่รายละเอียด', true);
    const id = await rpc('bill_save', { p_id: b ? b.id : null, p_date: date, p_no: $('#biNo').value, p_sales: sales, p_cat: cat, p_reason: reason, p_by: opName() });
    const dr = state.billDraft || { add: [], del: [] }, bid = id || b.id;
    for (const iid of dr.del) await rpc('bill_img_delete', { p_id: iid });
    for (let i = 0; i < dr.add.length; i++) { toast(`กำลังอัปโหลดรูป ${i + 1}/${dr.add.length}...`); await rpc('bill_img_add', { p_bill: bid, p_data: dr.add[i] }); }
    state.billImgs.delete(bid); state.billEdit = null; state.billDraft = null; state.billTab = 'list'; if (!b) state.billF = {};
    await loadBills(); render(); toast(b ? 'บันทึกการแก้ไขแล้ว' : 'บันทึกบิลผิดแล้ว');
  }),
  billDel: d => { const b = state.bills.find(x => x.id === +d.id); if (!b) return;
    if (!confirm(`ลบบิลของ ${b.sales} (${dateTH(b.bill_date)} · ${b.category})?\nรูปที่แนบไว้จะถูกลบด้วย`)) return;
    guarded(async () => { await rpc('bill_delete', { p_id: b.id }); state.billImgs.delete(b.id); await loadBills(); render(); toast('ลบแล้ว'); }); },
  billCats: () => billCatsDlg(),
  billCatsSave: () => guarded(async () => {
    const cats = $('#billCatsTx').value.split('\n').map(x => x.trim()).filter(Boolean);
    if (!cats.length) return toast('ต้องมีอย่างน้อย 1 หัวข้อ', true);
    await rpc('bill_cats_set', { p_cats: cats }); dlg().close(); await loadBills(); render(); toast('บันทึกหัวข้อแล้ว');
  }),
  billExport: () => {
    const [a, b] = billSpan(), rows = billInSpan().slice().sort((x, y) => x.bill_date.localeCompare(y.bill_date) || x.id - y.id);
    const H = ['วันที่บิล', 'เลขที่บิล', 'ชื่อเซลล์', 'ผิดเนื่องจาก', 'รายละเอียด', 'ผู้บันทึก', 'บันทึกเมื่อ'];
    const sum = countBy(rows, 'category');
    downloadBlob(`บิลผิด_${a}_${b}.xlsx`, XL.workbook([
      { name: 'บิลผิด', widths: [12, 14, 22, 20, 46, 16, 18], freeze: true, filter: true,
        rows: [H.map(v => ({ v, s: 1 })), ...rows.map(r => [r.bill_date, r.bill_no || '', r.sales, r.category, r.reason || '', r.by_name || '', fmt(r.created_at)].map(v => ({ v, s: 2 })))] },
      { name: 'สรุปตามหัวข้อ', widths: [26, 10, 10],
        rows: [['ผิดเนื่องจาก', 'จำนวน', '%'].map(v => ({ v, s: 1 })), ...sum.map(([k, n]) => [{ v: k, s: 2 }, { v: n }, { v: Math.round(n / rows.length * 1000) / 10 }])] },
      { name: 'สรุปตามเซลล์', widths: [26, 10],
        rows: [['ชื่อเซลล์', 'จำนวน'].map(v => ({ v, s: 1 })), ...countBy(rows, 'sales').map(([k, n]) => [{ v: k, s: 2 }, { v: n }])] }]));
  },
  annImgView: d => annImgDlg(d.a, +d.i),
  annImgRm: d => { const r = state.annDraft; if (!r) return;
    if (d.k[0] === 'k') { const id = +d.k.slice(1); r.keep = r.keep.filter(x => x.id !== id); r.del.push(id); } else r.add.splice(+d.k.slice(1), 1);
    $('#annImgEd').innerHTML = annImgEdHtml(); },
  annNew: () => { state.annEdit = 'new'; state.annKind = 'new'; annDraftInit(null); render(); setTimeout(() => $('#anTitle')?.focus(), 50); },
  annEdit: d => { state.annEdit = +d.id; state.annKind = state.anns.find(a => a.id === +d.id)?.kind; annDraftInit(state.anns.find(a => a.id === +d.id)); render(); },
  annCancel: () => { state.annEdit = null; state.annDraft = null; render(); },
  annKind: d => { state.annKind = d.k; document.querySelectorAll('.ann-form .seg button').forEach(b => b.classList.toggle('on', b.dataset.k === d.k)); },
  annSave: () => guarded(async () => {
    const e = state.annEdit, a = e && e !== 'new' ? state.anns.find(x => x.id === e) : null;
    const title = $('#anTitle').value.trim(); if (!title) return toast('กรุณาใส่หัวข้อประกาศ', true);
    const id = await rpc('ann_save', { p_id: a ? a.id : null, p_title: title, p_body: $('#anBody').value, p_kind: state.annKind || 'new',
      p_eta: $('#anEta').value || null, p_show_until: $('#anUntil').value || null, p_pinned: $('#anPin').checked, p_active: a ? a.active : true, p_by: opName() });
    const dr = state.annDraft || { add: [], del: [] };
    for (const iid of dr.del) await rpc('ann_img_delete', { p_id: iid });
    for (let i = 0; i < dr.add.length; i++) { toast(`กำลังอัปโหลดรูป ${i + 1}/${dr.add.length}...`); await rpc('ann_img_add', { p_ann: id || a.id, p_data: dr.add[i] }); }
    state.annEdit = null; state.annDraft = null; await loadAnns(); await loadAnnImgs(); render(); toast(a ? 'บันทึกประกาศแล้ว' : 'ประกาศแล้ว');
  }),
  annToggle: d => guarded(async () => {
    const a = state.anns.find(x => x.id === +d.id); if (!a) return;
    await rpc('ann_save', { p_id: a.id, p_title: a.title, p_body: a.body, p_kind: a.kind, p_eta: a.eta, p_show_until: a.show_until, p_pinned: a.pinned, p_active: !a.active, p_by: a.by_name });
    await loadAnns(); render(); toast(a.active ? 'ซ่อนประกาศแล้ว' : 'แสดงประกาศแล้ว');
  }),
  annDel: d => guarded(async () => {
    if (!confirm('ลบประกาศนี้?')) return;
    await rpc('ann_delete', { p_id: +d.id }); await loadAnns(); render(); toast('ลบประกาศแล้ว');
  }),
  tickerGo: () => go('news'),
  myPw: () => guarded(async () => {
    const pw = $('#myPw').value; if (pw.length < 6) return toast('รหัสผ่านอย่างน้อย 6 ตัว', true);
    await rpc('my_set_password', { p_password: pw }); $('#myPw').value = ''; toast('เปลี่ยนรหัสผ่านแล้ว');
  }),
  resetPw: d => {
    const pw = prompt(`ตั้งรหัสผ่านใหม่ให้ ${d.n} (อย่างน้อย 6 ตัว)`); if (pw == null) return;
    if (pw.length < 6) return toast('รหัสผ่านอย่างน้อย 6 ตัว', true);
    guarded(async () => { await rpc('admin_set_password', { p_user: d.u, p_password: pw }); toast(`ตั้งรหัสใหม่ให้ ${d.n} แล้ว`); });
  },
  saveMe: () => guarded(async () => {
    await rpc('profile_update', { p_name: $('#meName').value, p_dept: $('#meDept').value });
    await loadRole(); toast('บันทึกแล้ว');
  }),
  addUser: () => guarded(async () => {
    const id = $('#nuId').value.trim(), name = $('#nuName').value.trim(), pw = $('#nuPw').value;
    const perms = Object.fromEntries([...document.querySelectorAll('[data-nup]')].map(x => [x.dataset.nup, x.checked])); perms.act = !!perms.issue;
    if (!Object.values(perms).some(Boolean)) return toast('ติ๊กสิทธิ์อย่างน้อย 1 อย่าง', true);
    if (!ID_RE.test(id)) return toast('ID ต้องเป็นตัวอังกฤษ/ตัวเลข 3–30 ตัว', true);
    if (!name) return toast('กรุณาใส่ชื่อ', true);
    if (pw.length < 6) return toast('รหัสผ่านอย่างน้อย 6 ตัว', true);
    await rpc('app_signup', { p_username: id, p_password: pw, p_name: name, p_dept: '', p_role: perms.issue ? 'issuer' : perms.request ? 'requester' : 'viewer', p_perms: perms });
    ['#nuId', '#nuName', '#nuPw'].forEach(x => $(x).value = '');
    toast(`เพิ่มผู้ใช้ ${id} แล้ว`); loadUsersInto();
  }),
  clearLocal: async () => {
    if (!confirm('ล้างร่างที่ยังไม่ยืนยันและแคชของแอปในเครื่องนี้?\n(ข้อมูลในระบบไม่หาย ไม่ต้องเข้าสู่ระบบใหม่)')) return;
    try { localStorage.removeItem(DRAFT_KEY); localStorage.removeItem('draft-v1'); } catch { }
    try { for (const k of await caches.keys()) await caches.delete(k); } catch { }
    try { for (const r of await navigator.serviceWorker.getRegistrations()) await r.unregister(); } catch { }
    location.reload();
  },
  resetDlg: d => {
    const all = d.scope === 'all';
    showDialog(`<h2 style="color:var(--red)">⚠ ${all ? 'ล้างทั้งหมด รวมรุ่นและสต็อก' : 'ล้างประวัติทั้งหมดในระบบ'}</h2>
      <p>จะลบ <b>คำขอ ใบจ่าย ใบคืน รายการเครื่องค้าง ประวัติสต็อก</b>${all ? ' <b>และรุ่นเครื่องทั้งหมดพร้อมยอดสต็อก</b>' : ' (รุ่นและยอดสต็อกคงเหลือยังอยู่)'} ของทุกคน <b>กู้คืนไม่ได้</b></p>
      <button data-act="exportCsv" style="width:100%;margin-bottom:12px">⬇️ ส่งออก CSV เก็บไว้ก่อน</button>
      <label>พิมพ์คำว่า <b>ล้างข้อมูล</b> เพื่อยืนยัน<input id="resetConfirm" autocomplete="off"></label>
      <button class="danger big" data-act="doReset" data-scope="${all ? 'all' : 'tx'}" style="margin-top:0;background:var(--red);color:#fff">ยืนยันล้างข้อมูล</button>
      <button class="big" data-act="closeDlg">ยกเลิก</button>`);
  },
  doReset: d => guarded(async () => {
    const c = ($('#resetConfirm')?.value || '').trim();
    if (c !== 'ล้างข้อมูล') { const i = $('#resetConfirm'); i.setCustomValidity('พิมพ์คำว่า ล้างข้อมูล'); i.reportValidity(); i.oninput = () => i.setCustomValidity(''); return; }
    await rpc('admin_reset', { p_scope: d.scope, p_confirm: c });
    state.cart.return = []; state.ful = null; state.req.qty = {}; saveDraft();
    dlg().close(); await refresh(); render(); toast('ล้างข้อมูลแล้ว');
  }),
  modelDlg: d => modelDlg(d.id),
  adjust: d => guarded(async () => {
    const ser = parseSerials($('#adjSer')?.value);
    let raw = $('#adjQty')?.value ?? '';
    if (ser.length && d.mode !== 'add') return toast('IMEI / ซีเรียล ใช้กับ “รับเข้า” เท่านั้น', true);
    if (ser.length && raw === '') { raw = String(ser.length); }
    const q = Math.floor(+raw);
    if (raw === '' || !(q >= 0) || (d.mode !== 'set' && q === 0)) return toast('กรุณาใส่จำนวน', true);
    if (ser.length > q) return toast(`ใส่ IMEI/ซีเรียล ${ser.length} เลข แต่รับเข้าแค่ ${q}`, true);
    const bal = await rpc('stock_adjust', { p_model_id: +d.id, p_mode: d.mode, p_qty: q, p_note: $('#adjNote')?.value || '', p_by: opName() });
    let msg = 'บันทึกแล้ว — คงเหลือ ' + num(bal);
    if (ser.length) { const r = await rpc('item_serial_add', { p_model_id: +d.id, p_serials: ser }); msg += ` · ลงเลข ${r.added}${r.dup.length ? ` (ซ้ำ ${r.dup.length}: ${r.dup.slice(0, 3).join(', ')})` : ''}`; }
    dlg().close(); await loadModels(); await loadDevices(); renderStockList(); toast(msg);
  }),
  serAdd: d => guarded(async () => {
    const ser = parseSerials($('#serNew')?.value); if (!ser.length) return toast('ยิงหรือพิมพ์ IMEI / ซีเรียลก่อน', true);
    const r = await rpc('item_serial_add', { p_model_id: +d.id, p_serials: ser }); await loadDevices(); itemSerDlg(d.id);
    toast(`ลงเลขแล้ว ${r.added}${r.dup.length ? ` · ซ้ำ ${r.dup.length}` : ''}${r.in_stock > r.stock ? ` · ⚠ เลขในคลัง (${r.in_stock}) มากกว่าจำนวนคงเหลือ (${r.stock})` : ''}`, !r.added);
  }),
  serDel: d => { const ids = [...document.querySelectorAll('.serck:checked')].map(x => +x.dataset.id); if (!ids.length) return toast('ติ๊กเลขที่จะลบก่อน', true);
    if (!confirm(`ลบ IMEI / ซีเรียล ${ids.length} เลข? (จำนวนสต็อกไม่เปลี่ยน)`)) return;
    guarded(async () => { await rpc('item_serial_delete', { p_ids: ids }); await loadDevices(); itemSerDlg(d.id); toast('ลบแล้ว'); }); },
  itemSer: d => itemSerDlg(d.id),
  saveModel: d => guarded(async () => {
    await rpc('model_save', { p_id: +d.id, p_name: $('#mName').value, p_active: $('#mActive').checked, p_stock: null, p_by: opName() });
    dlg().close(); await loadModels(); renderStockList(); toast('บันทึกรุ่นแล้ว');
  }),
  viewDoc: d => showDoc(d.no),
  printDoc: d => printDoc(d.no, d.mode),
  printReq: d => printReq(d.no),
  closeDlg: () => dlg().close(),
  reload: () => guarded(async () => { await refresh(); render(); toast(state.loadErr || 'โหลดข้อมูลแล้ว', !!state.loadErr); }),
  moreDocs: () => guarded(async () => { state.docsLimit += 300; await loadDocs(); renderHistoryList(); }),
  logout: async () => {
    if (!confirm('ออกจากระบบ?')) return;
    await sb.auth.signOut();
    Object.assign(state, { session: null, role: 'requester', me: { name: '', dept: '', username: '' }, anns: [], annEdit: null, annImgs: new Map(), annDraft: null, bills: null, billCats: [], billImgs: new Map(), billTab: 'dash', billEdit: null, billDraft: null, billRange: '30', billFrom: '', billTo: '', billF: {}, acts: [], actShares: null, view: '', open: [], openMap: new Map(), docs: [], reqs: [], models: [], modelMap: new Map() });
    render();
  },
  exportCsv: () => guarded(async () => {
    const rows = await fetchAll((a, b) => sb.from('loans').select('*').order('issued_at', { ascending: false }).order('id').range(a, b));
    const head = ['IMEI', 'รุ่น', 'ผู้เบิก', 'แผนก', 'วัตถุประสงค์', 'วันที่จ่าย', 'เลขที่คำขอ', 'เลขที่ใบจ่าย', 'ผู้จ่าย', 'สถานะ', 'วันที่คืน', 'เลขที่ใบคืน', 'ผู้รับคืน'];
    const lines = rows.map(l => [l.imei, l.model, l.person, l.dept, l.purpose, new Date(l.issued_at).toLocaleString('sv-SE'), l.req_no || '', l.issue_doc, l.issued_by,
      l.returned_at ? (l.closed_reason === 'SOLD' ? 'ขายแล้ว' : 'คืนแล้ว') : 'ค้างอยู่', l.returned_at ? new Date(l.returned_at).toLocaleString('sv-SE') : '', l.return_doc || '', l.returned_by || '']);
    download('loans-' + new Date().toISOString().slice(0, 10) + '.csv', '﻿' + [head, ...lines].map(r => r.map(csvCell).join(',')).join('\r\n'), 'text/csv');
  })
};

/* ---------- events ---------- */
// ---- การแตะ/คลิก ----
// จอสัมผัส: ทำงานทันทีตอนยกนิ้ว (ถ้านิ้วไม่ได้ลาก) ไม่รอ click — กันอาการ "กดไม่ติด" ตอนคีย์บอร์ดหุบ/หน้าขยับ/เครื่อง PDA
// เมาส์/คีย์บอร์ด: ใช้ click ตามปกติ
const actTarget = el => el && el.closest ? el.closest('[data-view],[data-act]') : null;
function runTarget(el) {
  try {
    if (!el || el.disabled) return;
    if (el.hasAttribute('data-view')) return go(el.dataset.view);
    const f = actions[el.dataset.act]; if (f) f(el.dataset);
  } catch (err) { showError(err); }
}
let tap = null, tapDoneAt = 0, tapEl = null, ghost = false;
document.addEventListener('pointerdown', e => {
  tap = null; ghost = false; // แตะครั้งใหม่ = ไม่ใช่คลิกผี
  if (e.pointerType === 'mouse' || !e.isPrimary) return;
  const el = actTarget(e.target);
  if (el && !el.disabled) tap = { el, x: e.clientX, y: e.clientY };
}, { passive: true });
document.addEventListener('pointermove', e => { if (tap && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) > 14) tap = null; }, { passive: true });
document.addEventListener('pointercancel', () => { tap = null; }, { passive: true });
document.addEventListener('pointerup', e => {
  const t = tap; tap = null;
  if (!t || e.pointerType === 'mouse' || Math.hypot(e.clientX - t.x, e.clientY - t.y) > 14) return;
  tapDoneAt = Date.now(); tapEl = t.el; ghost = true; runTarget(t.el);
});
// กัน “คลิกผี”: หลังแตะปุ่มแล้วมีหน้าต่าง/ปุ่มใหม่โผล่ใต้นิ้ว เบราว์เซอร์จะยิง click ตามมา → ไม่ให้ไปโดนของใหม่ (เช่น ติ๊กช่องในหน้าต่างที่เพิ่งเปิด)
document.addEventListener('click', e => {
  if (!ghost || !e.isTrusted) return; // คลิกที่โค้ดสั่งเอง (เช่น ดาวน์โหลดไฟล์) ไม่ใช่คลิกผี
  ghost = false; // บล็อกแค่คลิกเดียวที่ตามมาจากการแตะเดิม
  if (Date.now() - tapDoneAt < 700 && tapEl && !(tapEl.isConnected && tapEl.contains(e.target))) { e.preventDefault(); e.stopPropagation(); }
}, true);
document.addEventListener('click', e => {
  const el = actTarget(e.target); if (!el) return;
  if (Date.now() - tapDoneAt < 700) return; // ทำไปแล้วตอนยกนิ้ว
  runTarget(el);
});
// error ที่หลุดจากทุกที่ → แสดงบนจอ (ช่วยหาสาเหตุเวลาใช้งานจริง)
function showError(err) {
  const m = err?.message || String(err || 'unknown');
  console.error(err);
  try { toast(`เกิดข้อผิดพลาด: ${m} (v${APP_VER})`, true); } catch { }
}
addEventListener('error', e => { if (e.error || e.message) showError(e.error || e.message); });
addEventListener('unhandledrejection', e => showError(e.reason));
function onBind(e) {
  const t = e.target;
  if (debtBind(e)) return;
  if (t.dataset.qty) { if (e.type === 'input') setQty(+t.dataset.qty, t.value, false); else setQty(+t.dataset.qty, t.value); return; }
  if (t.dataset.fulq) { const l = curReq()?.request_items.find(x => x.model_id === +t.dataset.fulq); if (!l) return;
    state.ful.qty[l.model_id] = Math.max(0, Math.min(l.qty, Math.floor(+t.value || 0))); saveDraft();
    if (e.type === 'change') renderFul(); else { const b = $('#fulSum'); if (b) b.innerHTML = fulSumHtml(); } return; }
  if (t.dataset.reti) { const l = state.iopen.find(x => x.id === +t.dataset.reti); if (!l) return;
    const v = Math.max(0, Math.min(ilRem(l), Math.floor(+t.value || 0))); if (v) state.retItems[l.id] = v; else delete state.retItems[l.id]; saveDraft();
    if (e.type === 'change') renderRet(); else { const b = $('#retSum'); if (b) b.innerHTML = retSumHtml(); } return; }
  if (t.id === 'actImpFile' && e.type === 'change') { const f = t.files && t.files[0]; t.value = ''; if (f) readActImpFile(f); return; }
  if (t.id === 'billFiles' && e.type === 'change') {
    const r = state.billDraft; if (!r) return;
    const files = [...t.files].slice(0, 6 - r.keep.length - r.add.length); t.value = '';
    (async () => { for (const f of files) { try { r.add.push(await shrinkImage(f, 2000)); } catch (err) { toast(err.message, true); } $('#billImgEd').innerHTML = billImgEdHtml(); } })();
    return;
  }
  if (t.id === 'anFiles' && e.type === 'change') {
    const r = state.annDraft; if (!r) return;
    const files = [...t.files].slice(0, 6 - r.keep.length - r.add.length); t.value = '';
    (async () => { for (const f of files) { try { r.add.push(await shrinkImage(f)); } catch (err) { toast(err.message, true); } $('#annImgEd').innerHTML = annImgEdHtml(); } })();
    return;
  }
  if (t.classList?.contains('actck') && e.type === 'change') {
    const id = +t.dataset.id; if (!state.actSel) return; t.checked ? state.actSel.add(id) : state.actSel.delete(id); t.closest('.act-tr')?.classList.toggle('picked', t.checked); renderSelBar(); return;
  }
  if (t.classList?.contains('imeick') && e.type === 'change') {
    t.checked ? state.imeiSel.add(t.dataset.imei) : state.imeiSel.delete(t.dataset.imei); t.closest('.mrow')?.classList.toggle('picked', t.checked);
    const b = $('#imeiSelBar'); if (b) b.innerHTML = imeiSelBarHtml(t.dataset.id); return;
  }
  if (t.id === 'shKw') { shPreview(); return; }
  if (t.id === 'impFile' && e.type === 'change') { const f = t.files && t.files[0]; t.value = ''; if (f) readImportFile(f); return; }
  if (t.id === 'impCreate' && e.type === 'change') { state.impCreate = t.checked; renderImp(); return; }
  if (t.dataset.tpl) { const n = Math.max(0, Math.min(2000, Math.floor(+t.value || 0))); if (n) state.tpl[t.dataset.tpl] = n; else delete state.tpl[t.dataset.tpl]; t.closest('.pick').classList.toggle('on', n > 0); const tt = $('#tplTotal'); if (tt) tt.textContent = tplTotal(); return; }
  if (t.id === 'allowSignup' && e.type === 'change') {
    guarded(async () => { try { await rpc('set_allow_signup', { p_on: t.checked }); state.signupOpen = t.checked; toast(t.checked ? 'เปิดให้สมัครเองแล้ว' : 'ปิดการสมัครเองแล้ว'); } catch (err) { t.checked = !t.checked; throw err; } });
    return;
  }
  if (t.dataset.perm && e.type === 'change') {
    const box = t.closest('[data-pu]'), uid = box.dataset.pu, v = k => !!box.querySelector(`[data-perm="${k}"]`)?.checked;
    guarded(async () => { try {
      await rpc('set_perms', { p_user: uid, p_request: v('request'), p_issue: v('issue'), p_act: v('issue'), p_actview: v('actview'), p_admin: v('admin'), p_billview: v('billview'), p_debt: v('debt') });
      toast('บันทึกสิทธิ์แล้ว'); if (uid === state.session.user.id) { await loadRole(); render(); }
    } catch (err) { loadUsersInto(); throw err; } });
    return;
  }
  const b = t.dataset.bind; if (!b) return;
  const v = t.type === 'checkbox' ? t.checked : t.value;
  const [o, k] = b.split('.');
  if (k) state[o][k] = v; else state[o] = v;
  if (b === 'actQ' && state.pub) { const e = $('#actList'); if (e) e.innerHTML = pubRowsHtml(); return; }
  if (b === 'outQ') renderOutList();
  else if (b === 'hq' || b === 'ht') renderHistoryList();
  else if (b === 'pq') renderReqList();
  else if (b === 'sq') { renderStockList(); const bx = t.closest('.sbox'); if (bx) { const x = bx.querySelector('[data-act=sqClear]'); if (state.sq && !x) bx.insertAdjacentHTML('beforeend', '<button class="ghost" data-act="sqClear" aria-label="ล้างคำค้น">✕</button>'); else if (!state.sq && x) x.remove(); } }
  else if (b === 'actQ') renderActs();
  else if ((b === 'billFrom' || b === 'billTo') && e.type === 'change') render();
  else if (b === 'rcvQ') { const pl = $('#rcvModels'); if (pl) pl.innerHTML = rcvModelsHtml(); }
  else if (b === 'retQ') { const pl = $('#plist'); if (pl) pl.innerHTML = plistHtml(); }
  else if (b === 'retPerson') {
    if (state.cart.return.some(x => x.person !== v)) state.cart.return = state.cart.return.filter(x => x.person === v);
    renderRet();
  }
  else if (b === 'mq') { const p = $('#modelPick'); if (p) p.innerHTML = modelPickHtml(); }
  else if (b === 'operator') { try { localStorage.setItem('operator', v); } catch { } }
  if (b.startsWith('req.') || b.startsWith('rcv.') || b === 'rnote' || b === 'retPerson') saveDraft();
}
document.addEventListener('input', onBind);
document.addEventListener('change', onBind);
let scanBuf = '', scanT = 0;
document.addEventListener('keydown', e => {
  const scanView = state.view === 'return' ? 'return' : state.view === 'fulfill' ? 'ful' : state.view === 'receive' ? 'rcv' : state.view === 'act' ? 'act' : '';
  const t = e.target, typing = /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName || '') || t.isContentEditable;
  if (scanView && !typing && !document.querySelector('dialog[open]') && !e.ctrlKey && !e.metaKey && !e.altKey) {
    const now = Date.now(); if (now - scanT > 400) scanBuf = ''; scanT = now;
    if (e.key === 'Enter') {
      if (scanBuf.length >= 5) { e.preventDefault(); const r = addImei(scanView, scanBuf); beep(!r.startsWith('✗')); toast(r, r.startsWith('✗')); }
      scanBuf = ''; return;
    }
    if (e.key.length === 1 && /[0-9A-Za-z-]/.test(e.key)) scanBuf += e.key;
    return;
  }
  if (e.key === 'Enter' && t.dataset?.fser) {
    e.preventDefault(); const mid = +t.dataset.fser, l = curReq()?.request_items.find(x => x.model_id === mid); if (!l) return;
    const add = parseSerials(t.value); t.value = ''; if (!add.length) return;
    const f = state.ful; f.ser = f.ser || {}; const cur = f.ser[mid] || [];
    for (const v of add) {
      if (cur.includes(v)) { beep(false); toast(`${v} ใส่ไปแล้ว`, true); continue; }
      const sx = (state.iser || []).find(x => x.serial === v);
      if (sx && sx.status === 'OUT') { beep(false); toast(`${v} ถูกเบิกอยู่ (${sx.person || sx.issue_doc})`, true); continue; }
      if (sx && sx.model_id !== mid) { beep(false); toast(`${v} เป็นของ ${mName(sx.model_id)}`, true); continue; }
      if (state.devMap.has(v) || state.openMap.has(v)) { beep(false); toast(`${v} เป็น IMEI ของเครื่อง ไม่ใช่ของใช้`, true); continue; }
      if (cur.length >= l.qty) { beep(false); toast(`ใส่เลขได้ไม่เกิน ${l.qty} (ตามจำนวนที่ขอ)`, true); break; }
      cur.push(v); beep(true);
    }
    f.ser[mid] = cur; if ((f.qty[mid] || 0) < cur.length) f.qty[mid] = cur.length;
    saveDraft(); renderFul(); setTimeout(() => document.querySelector(`[data-fser="${mid}"]`)?.focus(), 30); return;
  }
  if (e.key === 'Enter' && t.id === 'actImei') { e.preventDefault(); const v = t.value.trim(); if (v) { const r = actScan(v); if (r.startsWith('✗')) { beep(false); toast(r, true); } } return; }
  if (e.key !== 'Enter' || !t.classList?.contains('wedge')) return;
  e.preventDefault();
  const code = e.target.value.trim(); e.target.value = ''; if (!code) return;
  const r = addImei(e.target.dataset.k, code);
  beep(!r.startsWith('✗')); toast(r, r.startsWith('✗'));
});
document.addEventListener('submit', e => {
  const id = e.target.getAttribute('id'); // ไม่ใช้ e.target.id — ช่องกรอกในฟอร์มอาจบังชื่อนี้
  if (id !== 'loginForm' && id !== 'signupForm') return;
  e.preventDefault();
  const f = new FormData(e.target), get = k => String(f.get(k) || '').trim();
  guarded(async () => {
    let res;
    if (id === 'loginForm') {
      res = await sb.auth.signInWithPassword({ email: toEmail(get('uid')), password: String(f.get('password')) });
    } else {
      const uid = get('uid'), name = get('name'), pw = String(f.get('password'));
      if (!ID_RE.test(uid)) return toast('ID ต้องเป็นตัวอังกฤษ/ตัวเลข 3–30 ตัว', true);
      if (!name) return toast('กรุณาใส่ชื่อ-นามสกุล', true);
      if (pw.length < 6) return toast('รหัสผ่านอย่างน้อย 6 ตัว', true);
      if (pw !== String(f.get('password2'))) return toast('รหัสผ่านทั้งสองช่องไม่ตรงกัน', true);
      // สร้างบัญชีผ่านฟังก์ชันในฐานข้อมูล (ไม่ติดการตรวจอีเมลของ Supabase) แล้วเข้าสู่ระบบทันที
      const { error } = await sb.rpc('app_signup', { p_username: uid, p_password: pw, p_name: name, p_dept: get('dept') });
      if (error) return toast(authErr(error), true);
      res = await sb.auth.signInWithPassword({ email: toEmail(uid), password: pw });
    }
    if (res.error) return toast(authErr(res.error), true);
    state.session = res.data.session; state.view = ''; await refresh(); cleanDraft(); render();
    if (id === 'signupForm') toast('สมัครเรียบร้อย ยินดีต้อนรับ');
  });
});
const setNet = () => { const n = $('#net'); n.textContent = navigator.onLine ? 'ออนไลน์' : 'ออฟไลน์'; n.className = 'badge ' + (navigator.onLine ? 'ok' : 'err'); };
addEventListener('online', setNet); addEventListener('offline', setNet);

/* ---------- boot ---------- */
(async () => {
  setNet();
  if (shareToken && configured) { renderPublic(); await loadPublic(); setInterval(() => { if (!document.hidden) loadPublic(); }, 60000); return; }
  try { state.operator = localStorage.getItem('operator') || ''; } catch { }
  if (configured) {
    loadDraft();
    try { state.session = (await sb.auth.getSession()).data.session; } catch { }
    await loadAppConfig();
    sb.auth.onAuthStateChange((ev, s) => { if (ev === 'SIGNED_OUT') { state.session = null; render(); } else if (s) state.session = s; });
    if (state.session) { await refresh(); cleanDraft(); }
  }
  render();
  if ('serviceWorker' in navigator) {
    // มีเวอร์ชันใหม่ (SW ตัวใหม่เข้าควบคุม) → รีโหลดหน้าเอง 1 ครั้ง (ร่างที่ยังไม่ยืนยันเก็บไว้ในเครื่องอยู่แล้ว)
    const hadController = !!navigator.serviceWorker.controller; let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadController && !reloaded) { reloaded = true; location.reload(); } });
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(r => r.update()).catch(() => { });
  }
})();
