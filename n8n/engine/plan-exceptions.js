/* The RCM exceptions log.

   From cutover nobody is supposed to create or change anything in RCM, because we
   cannot see it and the engine would keep selling a camper that is already gone.
   Reality intervenes: a customer at the counter, a breakdown mid hire. This is
   where those get written down so the two systems can be reconciled on recovery.
   An exception nobody recorded is how a van gets sold twice. */

const body = $('Exceptions Request').first().json.body || {};
const action = String(body.action || 'list').toLowerCase();
const rows = $('Read Exceptions').all().map(i => i.json).filter(r => r && r.logged_at);

const KINDS = ['booking created', 'booking changed', 'booking cancelled',
  'vehicle blocked', 'vehicle changed', 'other'];
const txt = (v, n) => String(v == null ? '' : v).trim().slice(0, n || 200);
const fail = (code, error) => [{ json: { op: 'none', httpStatus: 400, response: { ok: false, status: 'ERR', code, error } } }];

if (action === 'list') {
  const open = body.open === true;
  const out = (open ? rows.filter(r => r.resolved !== true) : rows)
    .slice()
    .sort((a, b) => String(b.happened_at || b.logged_at).localeCompare(String(a.happened_at || a.logged_at)));
  return [{ json: { op: 'none', httpStatus: 200, response: { ok: true, status: 'OK',
    kinds: KINDS,
    counts: { total: rows.length, open: rows.filter(r => r.resolved !== true).length },
    exceptions: out } } }];
}

if (action === 'add') {
  const kind = txt(body.kind, 40).toLowerCase();
  if (!KINDS.includes(kind)) return fail('BAD_KIND', 'kind must be one of: ' + KINDS.join(', '));
  const who = txt(body.who, 60);
  if (!who) return fail('BAD_WHO', 'say who made the change, so we know who to ask');
  const what = txt(body.what, 500);
  if (!what) return fail('BAD_WHAT', 'describe what was changed in RCM');
  const happened = /^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2})?$/.test(txt(body.happened_at, 16))
    ? txt(body.happened_at, 16) : new Date().toISOString().slice(0, 16);
  return [{ json: { op: 'add', httpStatus: 200, row: {
    logged_at: new Date().toISOString(),
    happened_at: happened,
    who, kind,
    fleetno: txt(body.fleetno, 12).toUpperCase(),
    rcm_ref: txt(body.rcm_ref, 40),
    what,
    why: txt(body.why, 300),
    resolved: false, resolved_at: '', resolved_note: ''
  } } }];
}

if (action === 'resolve') {
  const id = Number(body.id);
  if (!id) return fail('BAD_ID', 'id is required');
  const hit = rows.find(r => Number(r.id) === id);
  if (!hit) return fail('NOT_FOUND', 'no exception with that id');
  if (hit.resolved === true) return fail('ALREADY_RESOLVED', 'that one is already marked done');
  return [{ json: { op: 'resolve', httpStatus: 200, id,
    note: txt(body.note, 300) || 'applied after RCM came back' } }];
}

return fail('BAD_ACTION', 'action must be list, add or resolve');
