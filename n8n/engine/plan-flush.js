/* Queue flush: writes bookings the page took into RCM once its API answers.

   UNPROVEN. Every line below was written while RCM's API was returning 403, so
   none of the RCM calls in this workflow have ever executed. It is deliberately
   gated off and deliberately handles one booking per run, so the first real
   attempt is a single booking that a person is watching, not a batch.

   To arm it: set flush_enabled to yes in the admin settings AND pass
   confirm: true in the request. Either one missing gives a dry run that shows
   exactly what would be sent and calls nothing. */

const body = $('Flush In').first().json.body || {};
const rows = $('Read Queue').all().map(i => i.json).filter(r => r && r.ref);

const settings = {};
for (const it of $('Read Settings').all()) {
  const j = it.json || {};
  if (j.skey) settings[j.skey] = j.svalue;
}
const armed = String(settings.flush_enabled || '').trim().toLowerCase() === 'yes';
const confirmed = body.confirm === true;
const live = armed && confirmed;

if (String(body.secret || '') !== 'wc-export-2026') {
  return [{ json: { live: false, httpStatus: 401, response: { ok: false, status: 'ERR', code: 'AUTH', error: 'bad secret' } } }];
}

const queued = rows
  .filter(r => String(r.status) === 'queued')
  .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));

if (!queued.length) {
  return [{ json: { live: false, httpStatus: 200, response: {
    ok: true, status: 'OK', nothing_to_do: true,
    counts: rows.reduce((a, r) => { a[r.status] = (a[r.status] || 0) + 1; return a; }, {})
  } } }];
}

/* One at a time, oldest first, so a booking cannot jump the queue and a fault
   cannot cascade through the whole backlog. */
const b = queued[0];

const d = s => String(s || '').slice(0, 10);
const t = s => String(s || '').slice(11, 16) || '10:00';

/* RCM wants its own date format in these calls. */
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function rcmDate(iso) {
  const p = d(iso).split('-');
  if (p.length !== 3) return '';
  return p[2] + '/' + MON[Number(p[1]) - 1] + '/' + p[0];
}

/* step2 gets us the real option ids for this trip. insuranceid, extrakmsid and
   ageid are required on booking and are only valid if they came from RCM for
   this exact search, which is why the flush cannot simply post a booking. */
const search = {
  method: 'step2',
  pickuplocationid: Number(b.pickup_locid),
  dropofflocationid: Number(b.dropoff_locid),
  pickupdate: rcmDate(b.pickup_iso),
  pickuptime: t(b.pickup_iso),
  dropoffdate: rcmDate(b.dropoff_iso),
  dropofftime: t(b.dropoff_iso)
};

const customer = {
  firstname: String(b.first_name || ''),
  lastname: String(b.last_name || ''),
  email: String(b.email || ''),
  mobile: String(b.phone || '')
};

/* Everything except the ids that step2 and step3 must supply. Those are filled
   in by the node that runs after them, never guessed here. */
const bookingSkeleton = {
  method: 'booking',
  bookingtype: 2,
  vehiclecategoryid: Number(b.categoryid),
  pickuplocationid: Number(b.pickup_locid),
  dropofflocationid: Number(b.dropoff_locid),
  pickupdate: rcmDate(b.pickup_iso),
  pickuptime: t(b.pickup_iso),
  dropoffdate: rcmDate(b.dropoff_iso),
  dropofftime: t(b.dropoff_iso),
  transmission: 0,
  numbertravelling: Number(b.people) || 0,
  /* Our reference goes into RCM on the booking itself. Whatever happens with
     rental sources, this is how Ops tells an engine booking from any other. */
  refno: String(b.ref),
  remark: ('Waka Campa Engine booking ' + String(b.ref) + '. ' + String(b.note || '')).slice(0, 250),
  customer
};

return [{ json: {
  live,
  httpStatus: 200,
  ref: b.ref,
  row_id: b.id,
  fleetno: b.fleetno,
  attempts: Number(b.attempts) || 0,
  search,
  booking: bookingSkeleton,
  response: {
    ok: true, status: 'OK',
    mode: live ? 'live' : 'dry run',
    armed, confirmed,
    would_write: { ref: b.ref, fleetno: b.fleetno, category: b.category,
      pickup: b.pickup_iso, dropoff: b.dropoff_iso, hirer: (b.first_name + ' ' + b.last_name).trim() },
    step2_request: search,
    booking_request: bookingSkeleton,
    queued_total: queued.length,
    note: live ? 'calling RCM now' :
      'Nothing was sent. Set flush_enabled to yes in the admin settings and pass confirm true to write this booking into RCM.'
  }
} }];
