/* Availability sheet for the admin portal.

   One row per vehicle, one column per day. Each day carries two things: what the
   van is doing and which branch it is at, replayed from its booking chain. The
   branch track is the point of the sheet: it shows vans drifting between islands
   on one-way hires, which is what makes a van that looks free on a calendar
   useless for an Auckland pick up.

   The booking types mirror RCM's own booking sheet. Checked against the data
   rather than assumed: restypeid 1 is a forward reservation (508 of 512 are in
   the future), 2 is a hire in progress (all 105 were running at the time of the
   check), 3 is a non-revenue block (all 629 flagged nonrevenue: SERVICE PRO,
   AIRPARK, MAINTENANCE, GARAGE10) and 6 is a finished hire (2,263 of 2,266 past). */

const CATS = [
  { slug: 'outrider', id: 6, label: 'Outrider' },
  { slug: 'explorer_neo', id: 5, label: 'Explorer Neo' },
  { slug: 'explorer', id: 4, label: 'Explorer' },
  { slug: 'explorer_saver', id: 2, label: 'Explorer Saver' }
];
const LOCS = [
  { slug: 'auckland', id: 1, label: 'Auckland', mark: 'A', code: 'AKL' },
  { slug: 'christchurch', id: 7, label: 'Christchurch', mark: 'C', code: 'CHC' },
  { slug: 'queenstown', id: 8, label: 'Queenstown', mark: 'Q', code: 'ZQN' }
];
/* Cell codes. The page fixes a colour to each and never changes it between
   light and dark, so the sheet reads the same whatever theme is on. */
const TYPES = [
  { key: 'reservation', code: 'R', restypeid: 1, label: 'Reservation' },
  { key: 'hired', code: 'H', restypeid: 2, label: 'Hired' },
  { key: 'maintenance', code: 'M', restypeid: 3, label: 'Maintenance, non revenue' },
  { key: 'returned', code: 'T', restypeid: 6, label: 'Returned' }
];
/* Vans Ops has taken off sale from our side. Not an RCM type: ours. */
const SERVICE = { key: 'service', code: 'S', label: 'Out of service' };
/* When more than one block lands on a day, the one furthest down this list wins,
   so a hire in progress is never hidden behind a finished one, and a camper in the
   workshop beats everything because it cannot go out whatever RCM says. */
const PRECEDENCE = ['T', 'M', 'R', 'H', 'S'];

const catBySlug = s => CATS.find(c => c.slug === String(s || '').toLowerCase());
const locBySlug = s => LOCS.find(l => l.slug === String(s || '').toLowerCase());
const locById = id => LOCS.find(l => l.id === Number(id));
const typeByRes = id => TYPES.find(t => t.restypeid === Number(id));

const ISO = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?$/;
function toMs(s) {
  const m = ISO.exec(String(s || '').trim());
  if (!m) return null;
  return Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0));
}
const DAY = 86400000;
const dayStr = ms => new Date(ms).toISOString().slice(0, 10);
const bad = (code, error) => [{ json: { httpStatus: 400, response: { ok: false, status: 'ERR', code, error } } }];

const body = $('Sheet Request').first().json.body || {};
const fleetRes = $('Read Fleet').first().json || {};
const rawBlocks = $('Read Blocks').all().map(i => i.json).filter(j => j && j.carid);
const vBlocks = $('Read Vehicle Blocks').all().map(i => i.json)
  .filter(j => j && j.fleetno && j.active !== false);

/* Window. RCM's sheet takes a From and a To, so this does too; start plus days
   still works for anything already calling it that way. */
const todayMs = Math.floor(Date.now() / DAY) * DAY;
let start = toMs(body.from || body.start);
if (start === null) start = todayMs;
start = Math.floor(start / DAY) * DAY;

let days;
const toMsVal = toMs(body.to);
if (toMsVal !== null) {
  days = Math.round((Math.floor(toMsVal / DAY) * DAY - start) / DAY) + 1;
  if (days < 1) return bad('BAD_WINDOW', 'the To date must not be before the From date');
} else {
  days = Number(body.days);
  if (!Number.isFinite(days)) days = 30;
  days = Math.round(days);
}
if (days > 180) return bad('TOO_LONG', 'the sheet covers at most 180 days at a time');
days = Math.max(1, days);
const end = start + days * DAY;

const wantCat = body.category ? catBySlug(body.category) : null;
if (body.category && !wantCat) return bad('BAD_CATEGORY', 'unknown category');
const wantLoc = body.branch ? locBySlug(body.branch) : null;
if (body.branch && !wantLoc) return bad('BAD_BRANCH', 'unknown branch');

/* Which booking types to draw. Leaving one out does not delete it, it just stops
   it covering the day, exactly as unticking a box on RCM's sheet does. */
const show = {};
for (const t of TYPES.concat([SERVICE])) {
  const v = (body.show || {})[t.key];
  show[t.key] = v === undefined ? true : v === true;
}
const onlyOneWay = body.one_way_only === true;
const onlyOnRequest = body.on_request_only === true;

/* Supply */
const recs = fleetRes.records || fleetRes.data || [];
const fleet = recs.map(r => {
  const p = r.properties || {};
  const cat = catBySlug(p.category);
  const loc = locBySlug(p.current_branch);
  return {
    fleetno: String(p.fleet_number || '').trim(),
    rego: String(p.vehicle_rego_number || '').trim(),
    make_model: [p.make, p.model].filter(Boolean).join(' '),
    category: cat ? cat.slug : String(p.category || '').trim(),
    category_label: cat ? cat.label : String(p.category || '').trim(),
    categoryid: cat ? cat.id : null,
    branch: loc ? loc.slug : String(p.current_branch || '').trim(),
    locid: loc ? loc.id : null,
    on_fleet: toMs(p.date_on_fleet),
    off_fleet: toMs(p.date_off_fleet),
    bookable: ['yes', 'true', '1'].includes(String(p.bookable || '').toLowerCase())
  };
});

/* Demand */
const byCar = new Map();
const carByFleetno = new Map();
for (const b of rawBlocks) {
  const key = Number(b.carid);
  if (!byCar.has(key)) byCar.set(key, []);
  const t = typeByRes(b.restypeid);
  byCar.get(key).push({
    pickup: toMs(b.pickup_iso),
    dropoff: toMs(b.dropoff_iso),
    pickup_iso: b.pickup_iso,
    dropoff_iso: b.dropoff_iso,
    pickup_locid: Number(b.pickup_locid) || 0,
    dropoff_locid: Number(b.dropoff_locid) || 0,
    nonrevenue: !!b.nonrevenue,
    closed: !!b.closed,
    onrequest: !!b.onrequest,
    hirer: String(b.hirer || '').trim(),
    /* RCM writes reservationno 0 on a whole class of bookings, so this is for
       display only and the sheet says so rather than printing a bare 0. */
    resno: Number(b.resno) || 0,
    rental_days: Number(b.rental_days) || 0,
    code: t ? t.code : 'R',
    key: t ? t.key : 'reservation',
    /* RCM also carries a one-way flag, but it is set on 155 same-branch bookings
       as well, so the branches themselves are the honest test. */
    oneway: Number(b.pickup_locid) !== Number(b.dropoff_locid)
  });
  if (b.fleetno) carByFleetno.set(String(b.fleetno).trim(), key);
}
/* Out of service blocks hang off the fleet number rather than RCM's car id, since
   RCM knows nothing about them. They cover whole days. */
const serviceByFleetno = new Map();
for (const b of vBlocks) {
  const key = String(b.fleetno).trim().toUpperCase();
  if (!serviceByFleetno.has(key)) serviceByFleetno.set(key, []);
  serviceByFleetno.get(key).push({
    pickup: toMs(String(b.from_iso || '').slice(0, 10)),
    dropoff: toMs(String(b.to_iso || '').slice(0, 10)) + DAY - 60000,
    pickup_iso: String(b.from_iso || '').slice(0, 10) + 'T00:00',
    dropoff_iso: String(b.to_iso || '').slice(0, 10) + 'T23:59',
    pickup_locid: 0, dropoff_locid: 0,
    nonrevenue: true, closed: false, onrequest: false,
    hirer: String(b.reason || 'Out of service'),
    resno: 0, rental_days: 0,
    code: SERVICE.code, key: SERVICE.key, oneway: false, block_id: b.id
  });
}

for (const list of byCar.values()) list.sort((a, b) => a.pickup - b.pickup);

function wanted(b) {
  if (!show[b.key]) return false;
  if (onlyOneWay && !b.oneway) return false;
  if (onlyOnRequest && !b.onrequest) return false;
  return true;
}

function row(v) {
  const rcm = carByFleetno.has(v.fleetno) ? (byCar.get(carByFleetno.get(v.fleetno)) || []) : [];
  const svc = serviceByFleetno.get(String(v.fleetno).toUpperCase()) || [];
  const all = rcm.concat(svc).sort((a, b) => a.pickup - b.pickup);
  const drawn = all.filter(wanted);
  const state = [], where = [];
  for (let d = 0; d < days; d++) {
    const a = start + d * DAY, b = a + DAY;
    if (!v.bookable || (v.on_fleet && v.on_fleet >= b) || (v.off_fleet && v.off_fleet <= a)) {
      state.push('X'); where.push('-');
      continue;
    }
    let best = '';
    for (const x of drawn) {
      if (x.pickup < b && x.dropoff > a && PRECEDENCE.indexOf(x.code) > PRECEDENCE.indexOf(best)) best = x.code;
    }
    state.push(best || 'F');
    /* Where the van sits at the start of that day. Position always uses every
       block, never just the drawn ones: hiding maintenance on screen must not
       teleport a van. */
    let last = null;
    for (const x of rcm) if (x.dropoff <= a && (!last || x.dropoff > last.dropoff)) last = x;
    const at = last && last.dropoff_locid ? last.dropoff_locid : v.locid;
    const l = locById(at);
    where.push(l ? l.mark : '-');
  }
  const spans = drawn
    .filter(x => x.pickup < end && x.dropoff > start)
    .map(x => ({
      from: x.pickup_iso, to: x.dropoff_iso, code: x.code, hirer: x.hirer,
      closed: x.closed, onrequest: x.onrequest,
      resno: x.resno, rental_days: x.rental_days,
      from_code: (locById(x.pickup_locid) || { code: '?' }).code,
      to_code: (locById(x.dropoff_locid) || { code: '?' }).code,
      route: (locById(x.pickup_locid) || { mark: '?' }).mark + '>' + (locById(x.dropoff_locid) || { mark: '?' }).mark
    }));
  return {
    fleetno: v.fleetno, rego: v.rego, make_model: v.make_model,
    category: v.category, category_label: v.category_label,
    branch: v.branch, bookable: v.bookable,
    state: state.join(''), where: where.join(''),
    free_days: state.filter(s => s === 'F').length,
    spans
  };
}

const rows = [];
for (const v of fleet) {
  if (wantCat && v.categoryid !== wantCat.id) continue;
  const r = row(v);
  /* Branch filter means "sitting at that branch at some point in the window",
     not "registered there": a home branch tells you nothing about where a van is. */
  if (wantLoc && !r.where.includes(wantLoc.mark)) continue;
  if ((onlyOneWay || onlyOnRequest) && !r.spans.length) continue;
  rows.push(r);
}
rows.sort((a, b) =>
  a.category_label.localeCompare(b.category_label) || a.fleetno.localeCompare(b.fleetno));

const dates = [];
for (let d = 0; d < days; d++) dates.push(dayStr(start + d * DAY));

const totals = dates.map((_, d) => {
  const t = { free: 0, busy: 0, off: 0, by_branch: { auckland: 0, christchurch: 0, queenstown: 0 } };
  for (const r of rows) {
    const s = r.state[d];
    if (s === 'F') {
      t.free++;
      const l = LOCS.find(x => x.mark === r.where[d]);
      if (l) t.by_branch[l.slug]++;
    } else if (s === 'X') t.off++;
    else t.busy++;
  }
  return t;
});

return [{
  json: {
    httpStatus: 200,
    response: {
      ok: true,
      status: 'OK',
      from: dayStr(start),
      to: dayStr(end - DAY),
      days,
      dates,
      types: TYPES.concat([SERVICE]).map(t => ({ key: t.key, code: t.code, label: t.label })),
      legend: { F: 'Free', R: 'Reservation', H: 'Hired', M: 'Maintenance, non revenue', T: 'Returned', S: 'Out of service', X: 'Not on fleet' },
      categories: CATS.map(c => ({ slug: c.slug, label: c.label })),
      branches: LOCS.map(l => ({ slug: l.slug, label: l.label, mark: l.mark, code: l.code })),
      filters: { branch: wantLoc ? wantLoc.slug : '', category: wantCat ? wantCat.slug : '', show, one_way_only: onlyOneWay, on_request_only: onlyOnRequest },
      vehicles: rows,
      totals,
      fleet_size: fleet.length,
      blocks: rawBlocks.length,
      vehicle_blocks: vBlocks.length,
      blocks_rebuilt_at: rawBlocks.length ? rawBlocks[0].rebuilt_at : null,
      generated_at: new Date().toISOString()
    }
  }
}];
