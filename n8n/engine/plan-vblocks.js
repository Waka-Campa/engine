/* Vehicle blocks: Ops taking a camper off sale from our side.

   While RCM is down nobody may block a van in RCM, because we cannot see it. This
   is where that goes instead. The availability engine honours these exactly like a
   booking, so a van in the workshop cannot be sold. */

const body = $('Blocks Request').first().json.body || {};
const action = String(body.action || 'list').toLowerCase();
const rows = $('Read Blocks Table').all().map(i => i.json).filter(r => r && r.fleetno);

const ISO = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?$/;
const day = s => (ISO.exec(String(s || '').trim()) || [])[0] ? String(s).trim().slice(0, 10) : null;

const fail = (code, error) => [{ json: { op: 'none', httpStatus: 400, response: { ok: false, status: 'ERR', code, error } } }];

if (action === 'list') {
  return [{ json: { op: 'none', httpStatus: 200, response: { ok: true, status: 'OK', blocks: rows } } }];
}

if (action === 'remove') {
  const id = Number(body.id);
  if (!id) return fail('BAD_ID', 'id is required');
  if (!rows.some(r => Number(r.id) === id)) return fail('NOT_FOUND', 'no block with that id');
  return [{ json: { op: 'remove', id, httpStatus: 200 } }];
}

if (action === 'add') {
  const fleetno = String(body.fleetno || '').trim().toUpperCase();
  const from = day(body.from);
  const to = day(body.to);
  const reason = String(body.reason || '').trim();
  if (!fleetno) return fail('BAD_FLEETNO', 'fleet number is required');
  if (!from) return fail('BAD_FROM', 'from must be YYYY-MM-DD');
  if (!to) return fail('BAD_TO', 'to must be YYYY-MM-DD');
  if (to < from) return fail('BAD_WINDOW', 'the To date must not be before the From date');
  if (!reason) return fail('BAD_REASON', 'a reason is required');
  /* An identical open block already covering the same window is almost always a
     double submit, not a second visit to the workshop. */
  if (rows.some(r => String(r.fleetno).toUpperCase() === fleetno && r.from_iso === from && r.to_iso === to)) {
    return fail('DUPLICATE', fleetno + ' is already blocked for those dates');
  }
  return [{
    json: {
      op: 'add', httpStatus: 200,
      row: {
        fleetno, from_iso: from, to_iso: to, reason,
        note: String(body.note || '').trim(),
        created_by: 'admin portal',
        created_at: new Date().toISOString(),
        active: true
      }
    }
  }];
}

return fail('BAD_ACTION', 'action must be list, add or remove');
