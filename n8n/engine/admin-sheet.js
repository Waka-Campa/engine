/* Availability sheet for the admin portal.

   One row per vehicle, one column per day. Each day carries two things: what the
   van is doing (free, on hire, blocked, not on fleet) and which branch it is at,
   replayed from its booking chain. The branch track is the point of the sheet:
   it shows vans drifting between islands on one-way hires, which is what makes a
   van that looks free on a calendar useless for an Auckland pick up. */

const CATS = [
  { slug: 'outrider', id: 6, label: 'Outrider' },
  { slug: 'explorer_neo', id: 5, label: 'Explorer Neo' },
  { slug: 'explorer', id: 4, label: 'Explorer' },
  { slug: 'explorer_saver', id: 2, label: 'Explorer Saver' }
];
const LOCS = [
  { slug: 'auckland', id: 1, label: 'Auckland', mark: 'A' },
  { slug: 'christchurch', id: 7, label: 'Christchurch', mark: 'C' },
  { slug: 'queenstown', id: 8, label: 'Queenstown', mark: 'Q' }
];
const catBySlug = s => CATS.find(c => c.slug === String(s || '').toLowerCase());
const locBySlug = s => LOCS.find(l => l.slug === String(s || '').toLowerCase());
const locById = id => LOCS.find(l => l.id === Number(id));

const ISO = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?$/;
function toMs(s) {
  const m = ISO.exec(String(s || '').trim());
  if (!m) return null;
  return Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0));
}
const DAY = 86400000;
const dayStr = ms => new Date(ms).toISOString().slice(0, 10);

const body = $('Sheet Request').first().json.body || {};
const fleetRes = $('Read Fleet').first().json || {};
const rawBlocks = $('Read Blocks').all().map(i => i.json).filter(j => j && j.carid);

const todayMs = Math.floor(Date.now() / DAY) * DAY;
let start = toMs(body.start);
if (start === null) start = todayMs;
start = Math.floor(start / DAY) * DAY;

let days = Number(body.days);
if (!Number.isFinite(days)) days = 30;
days = Math.max(1, Math.min(120, Math.round(days)));
const end = start + days * DAY;

const wantCat = body.category ? catBySlug(body.category) : null;
if (body.category && !wantCat) {
  return [{ json: { httpStatus: 400, response: { ok: false, status: 'ERR', code: 'BAD_CATEGORY', error: 'unknown category' } } }];
}
const wantLoc = body.branch ? locBySlug(body.branch) : null;
if (body.branch && !wantLoc) {
  return [{ json: { httpStatus: 400, response: { ok: false, status: 'ERR', code: 'BAD_BRANCH', error: 'unknown branch' } } }];
}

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
  byCar.get(key).push({
    pickup: toMs(b.pickup_iso),
    dropoff: toMs(b.dropoff_iso),
    pickup_iso: b.pickup_iso,
    dropoff_iso: b.dropoff_iso,
    pickup_locid: Number(b.pickup_locid) || 0,
    dropoff_locid: Number(b.dropoff_locid) || 0,
    nonrevenue: !!b.nonrevenue
  });
  if (b.fleetno) carByFleetno.set(String(b.fleetno).trim(), key);
}
for (const list of byCar.values()) list.sort((a, b) => a.pickup - b.pickup);

/* Day states: F free, H on hire, B blocked (non revenue), X not on fleet. */
function row(v) {
  const list = carByFleetno.has(v.fleetno) ? (byCar.get(carByFleetno.get(v.fleetno)) || []) : [];
  const state = [], where = [];
  for (let d = 0; d < days; d++) {
    const a = start + d * DAY, b = a + DAY;
    if (!v.bookable || (v.on_fleet && v.on_fleet >= b) || (v.off_fleet && v.off_fleet <= a)) {
      state.push('X'); where.push('-');
      continue;
    }
    const hit = list.find(x => x.pickup < b && x.dropoff > a);
    state.push(hit ? (hit.nonrevenue ? 'B' : 'H') : 'F');
    /* Where the van sits at the start of that day. */
    let last = null;
    for (const x of list) if (x.dropoff <= a && (!last || x.dropoff > last.dropoff)) last = x;
    const at = last && last.dropoff_locid ? last.dropoff_locid : v.locid;
    const l = locById(at);
    where.push(l ? l.mark : '-');
  }
  /* Spans give the sheet something to show on hover without sending a cell per booking. */
  const spans = list
    .filter(x => x.pickup < end && x.dropoff > start)
    .map(x => ({
      from: x.pickup_iso,
      to: x.dropoff_iso,
      kind: x.nonrevenue ? 'blocked' : 'hire',
      route: (locById(x.pickup_locid) || { mark: '?' }).mark + '>' + (locById(x.dropoff_locid) || { mark: '?' }).mark
    }));
  const free = state.filter(s => s === 'F').length;
  return {
    fleetno: v.fleetno, rego: v.rego, make_model: v.make_model,
    category: v.category, category_label: v.category_label,
    branch: v.branch, bookable: v.bookable,
    state: state.join(''), where: where.join(''),
    free_days: free, spans
  };
}

const rows = [];
for (const v of fleet) {
  if (wantCat && v.categoryid !== wantCat.id) continue;
  const r = row(v);
  /* Filtering by branch means "sitting at that branch at some point in the window",
     not "registered there": a van's home branch tells you nothing about where it is. */
  if (wantLoc && !r.where.includes(wantLoc.mark)) continue;
  rows.push(r);
}
/* Group by category, then by fleet number. Concatenating the two before comparing
   would interleave Explorer and Explorer Neo, because 'N' sorts before 'T'. */
rows.sort((a, b) =>
  a.category_label.localeCompare(b.category_label) || a.fleetno.localeCompare(b.fleetno));

const dates = [];
for (let d = 0; d < days; d++) dates.push(dayStr(start + d * DAY));

/* Per day totals, so the sheet can carry a free-vans line per branch. */
const totals = dates.map((_, d) => {
  const t = { free: 0, hire: 0, blocked: 0, off: 0, by_branch: { auckland: 0, christchurch: 0, queenstown: 0 } };
  for (const r of rows) {
    const s = r.state[d];
    if (s === 'F') {
      t.free++;
      const l = LOCS.find(x => x.mark === r.where[d]);
      if (l) t.by_branch[l.slug]++;
    } else if (s === 'H') t.hire++;
    else if (s === 'B') t.blocked++;
    else t.off++;
  }
  return t;
});

return [{
  json: {
    httpStatus: 200,
    response: {
      ok: true,
      status: 'OK',
      start: dayStr(start),
      days,
      dates,
      legend: { F: 'free', H: 'on hire', B: 'blocked', X: 'not on fleet', A: 'Auckland', C: 'Christchurch', Q: 'Queenstown' },
      categories: CATS.map(c => ({ slug: c.slug, label: c.label })),
      branches: LOCS.map(l => ({ slug: l.slug, label: l.label, mark: l.mark })),
      vehicles: rows,
      totals,
      fleet_size: fleet.length,
      blocks: rawBlocks.length,
      blocks_rebuilt_at: rawBlocks.length ? rawBlocks[0].rebuilt_at : null,
      generated_at: new Date().toISOString()
    }
  }
}];
