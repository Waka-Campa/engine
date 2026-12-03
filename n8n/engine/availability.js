/* Availability engine.

   Supply is the GHL Vehicle Fleet register, which Ops maintains by hand.
   Demand is wc_blocks, rebuilt from the RCM booking export.

   A van is offered for a window at a branch when three things hold:
   it is on fleet for the whole window, nothing else is booked on it over the
   window, and the chain of its bookings leaves it at that branch when the hire
   starts. The chain is what makes this more than a calendar: RCM's one-way
   hires move vans between Auckland, Christchurch and Queenstown constantly,
   and a van free on paper is no use if it is in the wrong island.

   Replayed against 2,546 real bookings with prior history, the chain put the
   van at the right branch 99.69% of the time; the 8 misses are repositions
   RCM recorded no booking for. */

const CATS = [
  { slug: 'outrider', id: 6, label: 'Outrider' },
  { slug: 'explorer_neo', id: 5, label: 'Explorer Neo' },
  { slug: 'explorer', id: 4, label: 'Explorer' },
  { slug: 'explorer_saver', id: 2, label: 'Explorer Saver' }
];
const LOCS = [
  { slug: 'auckland', id: 1, label: 'Auckland' },
  { slug: 'christchurch', id: 7, label: 'Christchurch' },
  { slug: 'queenstown', id: 8, label: 'Queenstown' }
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
const HOUR = 3600000, DAY = 86400000;

const body = $('Avail In').first().json.body || {};
const fleetRes = $('Read Fleet').first().json || {};
const rawBlocks = $('Read Blocks').all().map(i => i.json).filter(j => j && j.carid);
/* Vans Ops has taken off sale from our side. While RCM is down nobody may block a
   camper in RCM, because we cannot see it, so this is where that lives instead. */
const vBlocks = $('Read Vehicle Blocks').all().map(i => i.json)
  .filter(j => j && j.fleetno && j.active !== false)
  .map(j => ({
    fleetno: String(j.fleetno).trim().toUpperCase(),
    from: toMs(String(j.from_iso || '').slice(0, 10)),
    to: toMs(String(j.to_iso || '').slice(0, 10)),
    reason: String(j.reason || 'out of service')
  }))
  .filter(j => j.from !== null && j.to !== null);

const settings = {};
for (const it of $('Read Settings').all()) {
  const j = it.json || {};
  if (j.skey) settings[j.skey] = j.svalue;
}
const num = (k, d) => {
  const v = Number(settings[k]);
  return Number.isFinite(v) ? v : d;
};

/* Brix set these: minimum hire is one day, and pick up is at least 24 hours out.
   The turnaround buffer is zero because that is what RCM does: across five years
   of handovers the shortest gap between two hires on one van was 12 minutes. It
   is a setting so the grooming system can raise it once that exists. */
const rules = {
  min_hire_days: num('min_hire_days', 1),
  pickup_cutoff_hours: num('pickup_cutoff_hours', 24),
  turnaround_hours: num('turnaround_hours', 0),
  onrequest_lead_days: num('onrequest_lead_days', 0),
  onrequest_hire_days: num('onrequest_hire_days', 0),
  one_way: true,
  substitution: false
};
/* The page asks here whether to show Book now at all, so the button and the
   endpoint are driven by one switch rather than two. */
const bookingOpen = String(settings.booking_enabled || '').trim().toLowerCase() === 'yes';

function fail(code, error) {
  return [{ json: { httpStatus: 400, response: { status: 'ERR', code, error, categories: [] } } }];
}

const pickup = toMs(body.pickup);
const dropoff = toMs(body.dropoff);
if (!pickup) return fail('BAD_PICKUP', 'pickup must be YYYY-MM-DDTHH:MM');
if (!dropoff) return fail('BAD_DROPOFF', 'dropoff must be YYYY-MM-DDTHH:MM');

const branch = locBySlug(body.branch);
if (!branch) return fail('BAD_BRANCH', 'branch must be auckland, christchurch or queenstown');
const dropBranch = body.dropoff_branch ? locBySlug(body.dropoff_branch) : branch;
if (!dropBranch) return fail('BAD_DROPOFF_BRANCH', 'dropoff_branch must be auckland, christchurch or queenstown');

const days = Math.round((dropoff - pickup) / DAY);
if (dropoff <= pickup) return fail('BAD_WINDOW', 'drop off must be after pick up');
if (days < rules.min_hire_days) {
  return fail('TOO_SHORT', 'minimum hire is ' + rules.min_hire_days + ' day' + (rules.min_hire_days === 1 ? '' : 's'));
}
const now = Date.now();
if (pickup < now + rules.pickup_cutoff_hours * HOUR) {
  return fail('TOO_SOON', 'pick up must be at least ' + rules.pickup_cutoff_hours + ' hours ahead');
}

const wantCat = body.category ? catBySlug(body.category) : null;
if (body.category && !wantCat) return fail('BAD_CATEGORY', 'unknown category');

/* Supply */
const recs = fleetRes.records || fleetRes.data || [];
const fleet = recs.map(r => {
  const p = r.properties || {};
  const cat = catBySlug(p.category);
  const loc = locBySlug(p.current_branch);
  return {
    id: r.id,
    fleetno: String(p.fleet_number || '').trim(),
    rego: String(p.vehicle_rego_number || '').trim(),
    category: cat ? cat.slug : String(p.category || '').trim(),
    categoryid: cat ? cat.id : null,
    branch: loc ? loc.slug : String(p.current_branch || '').trim(),
    locid: loc ? loc.id : null,
    /* No date_on_fleet means the van has been on fleet for as long as the register
       has existed, which is true of the two oldest vans. */
    on_fleet: toMs(p.date_on_fleet),
    off_fleet: toMs(p.date_off_fleet),
    bookable: ['yes', 'true', '1'].includes(String(p.bookable || '').toLowerCase())
  };
});

/* Bookings our own page has taken and is holding until RCM comes back. These must
   block exactly like an RCM booking, or two customers get sold the same camper. */
const qHolds = $('Read Queue').all().map(i => i.json)
  .filter(j => j && j.ref && String(j.status) === 'queued');

/* Demand, grouped by van and sorted so the chain can be walked. */
const byCar = new Map();
const carByFleetno = new Map();
for (const b of rawBlocks) {
  const key = Number(b.carid);
  if (!byCar.has(key)) byCar.set(key, []);
  byCar.get(key).push({
    pickup: toMs(b.pickup_iso),
    dropoff: toMs(b.dropoff_iso),
    pickup_locid: Number(b.pickup_locid) || 0,
    dropoff_locid: Number(b.dropoff_locid) || 0,
    nonrevenue: !!b.nonrevenue
  });
  if (b.fleetno) carByFleetno.set(String(b.fleetno).trim(), key);
}
for (const list of byCar.values()) list.sort((a, b) => a.pickup - b.pickup);

const buffer = rules.turnaround_hours * HOUR;

function blocksFor(v) {
  const carid = carByFleetno.get(v.fleetno);
  return carid ? (byCar.get(carid) || []) : [];
}

/* A queue hold is keyed on the fleet number, since RCM has never heard of it. */
function heldFor(v) {
  const key = String(v.fleetno).toUpperCase();
  const out = [];
  for (const q of qHolds) {
    if (String(q.fleetno || '').toUpperCase() !== key) continue;
    const a = toMs(q.pickup_iso), b = toMs(q.dropoff_iso);
    if (a !== null && b !== null) out.push({ pickup: a, dropoff: b, ref: q.ref });
  }
  return out;
}

function onFleet(v, start, end) {
  if (!v.bookable) return 'not bookable';
  if (v.on_fleet && v.on_fleet > start) return 'joins the fleet ' + new Date(v.on_fleet).toISOString().slice(0, 10);
  if (v.off_fleet && v.off_fleet < end) return 'leaves the fleet ' + new Date(v.off_fleet).toISOString().slice(0, 10);
  return null;
}

function clash(v, start, end) {
  for (const b of blocksFor(v)) {
    if (b.pickup - buffer < end && b.dropoff + buffer > start) return b;
  }
  return null;
}

/* An out of service block covers whole days, so it runs to the end of its last day. */
function outOfService(v, start, end) {
  const key = String(v.fleetno).toUpperCase();
  for (const b of vBlocks) {
    if (b.fleetno === key && b.from < end && b.to + DAY > start) return b;
  }
  return null;
}

/* Where the van is when the hire starts: the drop-off branch of the last booking
   that ended before then. With no such booking the register's current branch is
   the best information there is, and Ops keeps that current. */
function positionAt(v, when) {
  let last = null;
  for (const b of blocksFor(v)) {
    if (b.dropoff <= when && (!last || b.dropoff > last.dropoff)) last = b;
  }
  return last && last.dropoff_locid ? last.dropoff_locid : v.locid;
}

const explain = body.explain === true;
const out = [];
for (const cat of CATS) {
  if (wantCat && cat.id !== wantCat.id) continue;
  const free = [], why = [];
  for (const v of fleet) {
    if (v.categoryid !== cat.id) continue;
    const off = onFleet(v, pickup, dropoff);
    if (off) { if (explain) why.push({ fleetno: v.fleetno, reason: off }); continue; }
    const held = heldFor(v).find(h => h.pickup - buffer < dropoff && h.dropoff + buffer > pickup);
    if (held) { if (explain) why.push({ fleetno: v.fleetno, reason: 'held by booking ' + held.ref }); continue; }
    const oos = outOfService(v, pickup, dropoff);
    if (oos) { if (explain) why.push({ fleetno: v.fleetno, reason: 'out of service: ' + oos.reason }); continue; }
    const c = clash(v, pickup, dropoff);
    if (c) {
      if (explain) {
        why.push({
          fleetno: v.fleetno,
          reason: (c.nonrevenue ? 'blocked' : 'booked') + ' ' +
            new Date(c.pickup).toISOString().slice(0, 16) + ' to ' + new Date(c.dropoff).toISOString().slice(0, 16)
        });
      }
      continue;
    }
    const at = positionAt(v, pickup);
    if (at !== branch.id) {
      if (explain) {
        const l = locById(at);
        why.push({ fleetno: v.fleetno, reason: 'at ' + (l ? l.label : 'an unknown branch') + ' on that date' });
      }
      continue;
    }
    free.push(v.fleetno);
  }
  free.sort();

  /* On request means we will take the enquiry but not confirm it on the spot. */
  const leadDays = (pickup - now) / DAY;
  let onrequest = false, onrequestWhy = '';
  if (rules.onrequest_lead_days > 0 && leadDays > rules.onrequest_lead_days) {
    onrequest = true;
    onrequestWhy = 'pick up is more than ' + rules.onrequest_lead_days + ' days out';
  } else if (rules.onrequest_hire_days > 0 && days > rules.onrequest_hire_days) {
    onrequest = true;
    onrequestWhy = 'hire is longer than ' + rules.onrequest_hire_days + ' days';
  }

  out.push({
    category: cat.slug,
    label: cat.label,
    available: free.length,
    fleetnos: free,
    onrequest,
    onrequest_reason: onrequestWhy,
    unavailable: explain ? why : undefined
  });
}

const rebuiltAt = rawBlocks.length ? rawBlocks[0].rebuilt_at : null;
return [{
  json: {
    httpStatus: 200,
    response: {
      status: 'OK',
      query: {
        pickup: body.pickup, dropoff: body.dropoff, days,
        branch: branch.slug, dropoff_branch: dropBranch.slug,
        one_way: dropBranch.id !== branch.id
      },
      rules,
      booking_open: bookingOpen,
      categories: out,
      fleet_size: fleet.length,
      blocks: rawBlocks.length,
      vehicle_blocks: vBlocks.length,
      queue_holds: qHolds.length,
      blocks_rebuilt_at: rebuiltAt,
      generated_at: new Date().toISOString()
    }
  }
}];
