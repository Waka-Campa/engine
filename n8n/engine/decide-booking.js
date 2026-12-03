/* Web booking intake.

   The page is not trusted. Whatever it thinks is available, this re-checks from
   the same sources the availability engine uses, picks a specific camper, and
   holds it by writing a queue row. Nothing reaches RCM here: the API is down, so
   the queue is the hold, and a separate flush writes it into RCM on recovery.

   The hold is the point. Two customers hitting the page at the same second must
   not be sold the same van, so a queued booking blocks its camper exactly like a
   real RCM booking does. */

const CATS = [
  { slug: 'outrider', id: 6, label: 'Outrider' },
  { slug: 'explorer_neo', id: 5, label: 'Explorer Neo' },
  { slug: 'explorer', id: 4, label: 'Explorer' },
  { slug: 'explorer_saver', id: 2, label: 'Explorer Saver' }
];
const LOCS = [
  { slug: 'auckland', id: 1, label: 'Auckland', code: 'AKL' },
  { slug: 'christchurch', id: 7, label: 'Christchurch', code: 'CHC' },
  { slug: 'queenstown', id: 8, label: 'Queenstown', code: 'ZQN' }
];
const norm = s => String(s == null ? '' : s).trim().toLowerCase().replace(/[\s-]+/g, '_');
const findCat = s => CATS.find(c => c.slug === norm(s) || norm(c.label) === norm(s));
const findLoc = s => LOCS.find(l => l.slug === norm(s) || norm(l.label) === norm(s) || norm(l.code) === norm(s));
const locById = id => LOCS.find(l => l.id === Number(id));

const ISO = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?$/;
function toMs(s) {
  const m = ISO.exec(String(s || '').trim());
  if (!m) return null;
  return Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0));
}
const DAY = 86400000, HOUR = 3600000;
const isoOf = ms => new Date(ms).toISOString().slice(0, 16);
const txt = (v, n) => String(v == null ? '' : v).trim().slice(0, n || 120);

const body = $('Book In').first().json.body || {};
const fleetRes = $('Read Fleet').first().json || {};
const rcmRows = $('Read Blocks').all().map(i => i.json).filter(j => j && j.carid);
const vRows = $('Read Vehicle Blocks').all().map(i => i.json).filter(j => j && j.fleetno && j.active !== false);
const qRows = $('Read Queue').all().map(i => i.json).filter(j => j && j.ref);

const settings = {};
for (const it of $('Read Settings').all()) {
  const j = it.json || {};
  if (j.skey) settings[j.skey] = j.svalue;
}
const num = (k, d) => { const v = Number(settings[k]); return Number.isFinite(v) ? v : d; };
const rules = {
  min_hire_days: num('min_hire_days', 1),
  pickup_cutoff_hours: num('pickup_cutoff_hours', 24),
  turnaround_hours: num('turnaround_hours', 0)
};
/* Booking stays off until somebody deliberately switches it on in the admin
   portal. Built is not the same as armed. */
const bookingOn = String(settings.booking_enabled || '').trim().toLowerCase() === 'yes';

const fail = (code, error, status) => [{ json: {
  ok: false, httpStatus: status || 400, response: { ok: false, status: 'ERR', code, error }
} }];

if (!bookingOn) {
  return fail('BOOKING_OFF', 'Online booking is not open yet. Please send a quote request and we will come back to you.', 503);
}

/* Who */
const email = txt(body.email, 160).toLowerCase();
if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return fail('BAD_EMAIL', 'Please enter a valid email address.');
const firstName = txt(body.firstName, 60);
if (!firstName) return fail('BAD_NAME', 'Please enter your first name.');
const lastName = txt(body.lastName, 60);
if (!lastName) return fail('BAD_SURNAME', 'Please enter your last name.');
const phone = txt(body.phone, 40);
if (!phone) return fail('BAD_PHONE', 'Please enter a phone number so we can reach you.');

/* What */
const cat = findCat(body.category);
if (!cat) return fail('BAD_CATEGORY', 'Please choose a campervan.');
const puLoc = findLoc(body.pickupBranch);
if (!puLoc) return fail('BAD_BRANCH', 'Please choose a pick up branch.');
const doLoc = body.dropoffBranch ? findLoc(body.dropoffBranch) : puLoc;
if (!doLoc) return fail('BAD_DROPOFF_BRANCH', 'Please choose a drop off branch.');

const puTime = /^\d{2}:\d{2}$/.test(txt(body.pickupTime, 5)) ? txt(body.pickupTime, 5) : '10:00';
const doTime = /^\d{2}:\d{2}$/.test(txt(body.dropoffTime, 5)) ? txt(body.dropoffTime, 5) : '10:00';
const pickup = toMs(txt(body.pickupDate, 10) + 'T' + puTime);
const dropoff = toMs(txt(body.dropoffDate, 10) + 'T' + doTime);
if (pickup === null) return fail('BAD_PICKUP', 'Please choose a pick up date.');
if (dropoff === null) return fail('BAD_DROPOFF', 'Please choose a drop off date.');
if (dropoff <= pickup) return fail('BAD_WINDOW', 'Drop off must be after pick up.');

const days = Math.round((dropoff - pickup) / DAY);
if (days < rules.min_hire_days) {
  return fail('TOO_SHORT', 'The minimum hire is ' + rules.min_hire_days + ' day' + (rules.min_hire_days === 1 ? '' : 's') + '.');
}
if (days > 365) return fail('TOO_LONG', 'Please contact us directly for hires longer than a year.');
const now = Date.now();
if (pickup < now + rules.pickup_cutoff_hours * HOUR) {
  return fail('TOO_SOON', 'Pick up must be at least ' + rules.pickup_cutoff_hours + ' hours from now. Please call us for same day hire.');
}

const people = Math.max(0, Math.min(12, Number(body.people) || 0));
const note = txt(body.note, 500);

/* A double submit is a double booking if it is not caught. Same person, same van
   class, same dates, still queued: hand back the booking they already have. */
const dupe = qRows.find(r =>
  String(r.email || '').toLowerCase() === email &&
  r.pickup_iso === isoOf(pickup) && r.dropoff_iso === isoOf(dropoff) &&
  Number(r.categoryid) === cat.id && String(r.status) === 'queued');
if (dupe) {
  return [{ json: {
    ok: false, httpStatus: 200,
    response: { ok: true, status: 'OK', duplicate: true, ref: dupe.ref, fleetno: dupe.fleetno,
      message: 'We already have this booking. Your reference is ' + dupe.ref + '.' }
  } }];
}

/* Supply */
const recs = fleetRes.records || fleetRes.data || [];
const fleet = recs.map(r => {
  const p = r.properties || {};
  const c = findCat(p.category);
  const l = findLoc(p.current_branch);
  return {
    fleetno: String(p.fleet_number || '').trim(),
    categoryid: c ? c.id : null,
    locid: l ? l.id : null,
    on_fleet: toMs(p.date_on_fleet),
    off_fleet: toMs(p.date_off_fleet),
    bookable: ['yes', 'true', '1'].includes(String(p.bookable || '').toLowerCase())
  };
});

/* Demand: RCM's bookings, Ops's out of service blocks, and our own queue holds. */
const byFleetno = new Map();
const carToFleet = new Map();
for (const b of rcmRows) if (b.fleetno) carToFleet.set(Number(b.carid), String(b.fleetno).trim().toUpperCase());
const push = (key, span) => {
  if (!key) return;
  if (!byFleetno.has(key)) byFleetno.set(key, []);
  byFleetno.get(key).push(span);
};
for (const b of rcmRows) {
  push(carToFleet.get(Number(b.carid)), {
    pickup: toMs(b.pickup_iso), dropoff: toMs(b.dropoff_iso),
    dropoff_locid: Number(b.dropoff_locid) || 0, kind: 'rcm'
  });
}
for (const b of vRows) {
  push(String(b.fleetno).trim().toUpperCase(), {
    pickup: toMs(String(b.from_iso).slice(0, 10)),
    dropoff: toMs(String(b.to_iso).slice(0, 10)) + DAY - 60000,
    dropoff_locid: 0, kind: 'service'
  });
}
for (const b of qRows) {
  if (String(b.status) !== 'queued') continue;
  push(String(b.fleetno || '').trim().toUpperCase(), {
    pickup: toMs(b.pickup_iso), dropoff: toMs(b.dropoff_iso),
    dropoff_locid: Number(b.dropoff_locid) || 0, kind: 'queue'
  });
}
for (const list of byFleetno.values()) list.sort((a, b) => a.pickup - b.pickup);

const buffer = rules.turnaround_hours * HOUR;

function spansFor(v) { return byFleetno.get(String(v.fleetno).toUpperCase()) || []; }

function positionAt(v, when) {
  let last = null;
  /* An out of service block does not move a camper, so it is ignored here. */
  for (const s of spansFor(v)) {
    if (s.kind === 'service') continue;
    if (s.dropoff <= when && (!last || s.dropoff > last.dropoff)) last = s;
  }
  return last && last.dropoff_locid ? last.dropoff_locid : v.locid;
}

const candidates = [];
for (const v of fleet) {
  if (v.categoryid !== cat.id) continue;
  if (!v.bookable) continue;
  if (v.on_fleet && v.on_fleet > pickup) continue;
  if (v.off_fleet && v.off_fleet < dropoff) continue;
  let busy = false;
  for (const s of spansFor(v)) {
    if (s.pickup - buffer < dropoff && s.dropoff + buffer > pickup) { busy = true; break; }
  }
  if (busy) continue;
  if (positionAt(v, pickup) !== puLoc.id) continue;
  candidates.push(v);
}

if (!candidates.length) {
  return fail('NONE_FREE', 'That campervan is no longer available for those dates. Please try different dates or another campervan.', 409);
}

/* Take the van with the least slack before its next commitment, so long gaps stay
   open for long hires rather than being chopped up. */
candidates.sort((a, b) => {
  const nextOf = v => {
    let best = Infinity;
    for (const s of spansFor(v)) if (s.pickup >= dropoff && s.pickup < best) best = s.pickup;
    return best;
  };
  return (nextOf(a) - nextOf(b)) || a.fleetno.localeCompare(b.fleetno);
});
const chosen = candidates[0];

const ref = 'WC-' + new Date().toISOString().slice(2, 10).replace(/-/g, '') + '-' +
  Math.random().toString(36).toUpperCase().slice(2, 6);

return [{ json: {
  ok: true, httpStatus: 200,
  ref,
  fleetno: chosen.fleetno,
  category: cat.label, category_slug: cat.slug, categoryid: cat.id,
  pickup_iso: isoOf(pickup), dropoff_iso: isoOf(dropoff),
  pickupDate: isoOf(pickup).slice(0, 10), dropoffDate: isoOf(dropoff).slice(0, 10),
  pickupTime: puTime, dropoffTime: doTime,
  pickup_locid: puLoc.id, dropoff_locid: doLoc.id,
  pickupBranch: puLoc.label, dropoffBranch: doLoc.label,
  days, people, note,
  firstName, lastName, email, phone,
  candidates: candidates.length,
  created_at: new Date().toISOString()
} }];
