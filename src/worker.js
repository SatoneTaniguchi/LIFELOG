// 持ち物チェック: Notion中継 + 静的ファイル配信 (Cloudflare Workers)
// アプリは Notion MCP と同じ形の呼び出しを送り、ここで Notion 公式APIに変換します。
const NV = '2025-09-03';
const API = 'https://api.notion.com/v1';
const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const dash = (id) => { const h = String(id).replace(/-/g, ''); return h.length === 32 ? `${h.slice(0,8)}-${h.slice(8,12)}-${h.slice(12,16)}-${h.slice(16,20)}-${h.slice(20)}` : id; };
const dsId = (u) => dash(String(u).replace('collection://', ''));

async function nf(env, method, path, body) {
  const r = await fetch(API + path, { method, headers: { Authorization: 'Bearer ' + env.NOTION_TOKEN, 'Notion-Version': NV, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text(); let j; try { j = JSON.parse(t) } catch (e) { j = { message: t } }
  if (!r.ok) { const e = new Error(j.message || ('notion ' + r.status)); e.status = r.status; throw e }
  return j;
}
const plain = (a) => (a || []).map((x) => x.plain_text || '').join('');
const rkey = (k) => (k === 'id' || k === 'url') ? 'userDefined:' + k : k;

// Notion ページ -> MCP形式の平らな行
function toRow(pg) {
  const o = {};
  for (const [k, p] of Object.entries(pg.properties || {})) {
    switch (p.type) {
      case 'title': o[rkey(k)] = plain(p.title); break;
      case 'rich_text': o[rkey(k)] = plain(p.rich_text); break;
      case 'number': o[rkey(k)] = p.number; break;
      case 'select': o[rkey(k)] = p.select ? p.select.name : null; break;
      case 'multi_select': o[rkey(k)] = JSON.stringify((p.multi_select || []).map((s) => s.name)); break;
      case 'checkbox': o[rkey(k)] = p.checkbox ? '__YES__' : '__NO__'; break;
      case 'url': o[rkey(k)] = p.url; break;
      case 'email': o[rkey(k)] = p.email; break;
      case 'phone_number': o[rkey(k)] = p.phone_number; break;
      case 'date':
        o[`date:${k}:start`] = p.date ? p.date.start : null;
        o[`date:${k}:end`] = p.date ? p.date.end : null;
        o[`date:${k}:is_datetime`] = p.date && p.date.start && p.date.start.length > 10 ? 1 : 0; break;
      case 'files': o[rkey(k)] = JSON.stringify((p.files || []).map((f) => f.name)); break;
      default: break;
    }
  }
  o.url = pg.url;
  return o;
}

const rt = (s) => { s = String(s ?? ''); if (!s) return []; const out = []; for (let i = 0; i < s.length; i += 1900) out.push({ text: { content: s.slice(i, i + 1900) } }); return out; };
const nullish = (v) => v === null || v === undefined || v === '';

// 平らな値 -> Notion API のプロパティ値 (types: 名前 -> 型)
function toProps(flat, types) {
  const out = {}, dates = {};
  for (const [k0, v] of Object.entries(flat || {})) {
    let m = k0.match(/^date:(.+):(start|end|is_datetime)$/);
    if (m) { (dates[m[1]] = dates[m[1]] || {})[m[2]] = v; continue; }
    const k = k0.replace(/^userDefined:/, ''), t = types[k];
    if (!t) continue;
    switch (t) {
      case 'title': out[k] = { title: rt(v) }; break;
      case 'rich_text': out[k] = { rich_text: rt(v) }; break;
      case 'number': out[k] = { number: nullish(v) ? null : Number(v) }; break;
      case 'select': out[k] = { select: nullish(v) ? null : { name: String(v).replace(/,/g, '、') } }; break;
      case 'multi_select': { let a = v; if (typeof a === 'string') { try { a = JSON.parse(a) } catch (e) { a = a ? [a] : [] } } out[k] = { multi_select: (a || []).map((n) => ({ name: String(n) })) }; break; }
      case 'checkbox': out[k] = { checkbox: v === true || v === '__YES__' }; break;
      case 'url': out[k] = { url: nullish(v) ? null : String(v) }; break;
      case 'email': out[k] = { email: nullish(v) ? null : String(v) }; break;
      case 'phone_number': out[k] = { phone_number: nullish(v) ? null : String(v) }; break;
      default: break; // files等は書き込まない
    }
  }
  for (const [k, d] of Object.entries(dates)) {
    if (types[k] !== 'date') continue;
    out[k] = { date: nullish(d.start) ? null : { start: String(d.start), end: nullish(d.end) ? null : String(d.end) } };
  }
  return out;
}

const schemaCache = new Map();
async function schemaOf(env, id) {
  if (schemaCache.has(id)) return schemaCache.get(id);
  const ds = await nf(env, 'GET', '/data_sources/' + id);
  const t = {}; for (const [k, p] of Object.entries(ds.properties || {})) t[k] = p.type;
  schemaCache.set(id, t); return t;
}

const tools = {
  async 'notion-query-data-sources'(env, input) {
    const d = (input && input.data) || {};
    if (d.mode !== 'rows') throw new Error('rows mode only');
    const body = { page_size: Math.min(d.limit || 100, 100) };
    if (d.start_cursor) body.start_cursor = d.start_cursor;
    const r = await nf(env, 'POST', `/data_sources/${dsId(d.data_source_url)}/query`, body);
    return { results: r.results.map(toRow), has_more: !!r.has_more, next_cursor: r.next_cursor || undefined };
  },
  async 'notion-update-page'(env, input) {
    const id = dash(input.page_id);
    const pg = await nf(env, 'GET', '/pages/' + id);
    const types = {}; for (const [k, p] of Object.entries(pg.properties || {})) types[k] = p.type;
    const props = toProps(input.properties, types);
    if (Object.keys(props).length) await nf(env, 'PATCH', '/pages/' + id, { properties: props });
    return { ok: true };
  },
  async 'notion-create-pages'(env, input) {
    const id = dsId(input.parent.data_source_id);
    const types = await schemaOf(env, id), pages = [];
    for (const p of input.pages || []) {
      const r = await nf(env, 'POST', '/pages', { parent: { type: 'data_source_id', data_source_id: id }, properties: toProps(p.properties, types) });
      pages.push({ id: r.id, url: r.url, properties: { 'アプリID': plain((r.properties['アプリID'] || {}).rich_text) } });
    }
    return { pages };
  },
  async 'notion-delete-pages'(env, input) {
    for (const id of input.page_ids || []) await nf(env, 'PATCH', '/pages/' + dash(id), { in_trash: true });
    return { ok: true };
  },
};

export default {
  async fetch(req, env) {
    const u = new URL(req.url);
    if (u.pathname === '/api/tool' && req.method === 'POST') {
      const key = req.headers.get('x-app-key') || '';
      if (!env.APP_KEY || key !== env.APP_KEY) return json({ code: 'needs_reauth', message: '合言葉が違います' }, 401);
      if (!env.NOTION_TOKEN) return json({ code: 'server_not_connected', message: 'NOTION_TOKEN未設定' }, 503);
      let b; try { b = await req.json() } catch (e) { return json({ message: 'bad json' }, 400) }
      const fn = tools[b.tool];
      if (!fn) return json({ code: 'not_in_manifest', message: 'unknown tool' }, 400);
      try { return json({ payload: await fn(env, b.input || {}) }) }
      catch (e) { return json({ code: e.status === 401 || e.status === 403 ? 'server_not_connected' : 'tool_error', message: String(e.message || e) }, e.status && e.status < 500 ? e.status : 502) }
    }
    if (u.pathname === '/api/ping') return json({ ok: true });
    return env.ASSETS.fetch(req);
  },
};
export { toRow, toProps };
