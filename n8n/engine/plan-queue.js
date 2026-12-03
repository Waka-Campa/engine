/* Booking queue admin. Ops needs to see what the page has taken and, when a
   booking falls over, release the camper it is holding. */

const body = $('Queue Request').first().json.body || {};
const action = String(body.action || 'list').toLowerCase();
const rows = $('Read Queue Table').all().map(i => i.json).filter(r => r && r.ref);

const fail = (code, error) => [{ json: { op: 'none', httpStatus: 400, response: { ok: false, status: 'ERR', code, error } } }];

if (action === 'list') {
  const want = String(body.status || '').trim().toLowerCase();
  const out = (want ? rows.filter(r => String(r.status).toLowerCase() === want) : rows)
    .slice()
    .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
  const counts = {};
  for (const r of rows) counts[r.status] = (counts[r.status] || 0) + 1;
  return [{ json: { op: 'none', httpStatus: 200, response: { ok: true, status: 'OK', counts, bookings: out } } }];
}

if (action === 'cancel') {
  const ref = String(body.ref || '').trim().toUpperCase();
  if (!ref) return fail('BAD_REF', 'a booking reference is required');
  const hit = rows.find(r => String(r.ref).toUpperCase() === ref);
  if (!hit) return fail('NOT_FOUND', 'no booking with that reference');
  if (String(hit.status) === 'written') {
    return fail('ALREADY_WRITTEN', 'that booking is already in RCM. Cancel it there instead.');
  }
  if (String(hit.status) === 'cancelled') return fail('ALREADY_CANCELLED', 'that booking is already cancelled');
  /* Cancelling releases the camper: the engine only treats queued rows as holds. */
  return [{ json: { op: 'cancel', httpStatus: 200, ref: hit.ref, fleetno: hit.fleetno,
    reason: String(body.reason || 'cancelled from the admin portal').slice(0, 200) } }];
}

return fail('BAD_ACTION', 'action must be list or cancel');
