/* Turn the raw RCM booking export into the small, engine-shaped table the
   availability engine reads on every query.

   Two things about RCM's data drive the shape of this:
   - reservationno is 0 on a whole class of bookings, so it is not a key. A booking
     is identified by the van plus its exact window.
   - the table holds several capture batches that overlap, so the same booking
     appears more than once. Deduping on the window collapses them. */
const MONTHS = { Jan: 1, Feb: 2, Mar: 3, Apr: 4, May: 5, Jun: 6, Jul: 7, Aug: 8, Sep: 9, Oct: 10, Nov: 11, Dec: 12 };
function toIso(s) {
  const m = /^(\d{2})-([A-Za-z]{3})-(\d{4})(?:\s+(\d{2}):(\d{2}))?$/.exec(String(s || '').trim());
  if (!m) return null;
  const mon = MONTHS[m[2].charAt(0).toUpperCase() + m[2].slice(1, 3).toLowerCase()];
  if (!mon) return null;
  return m[3] + '-' + String(mon).padStart(2, '0') + '-' + m[1] + 'T' + (m[4] || '00') + ':' + (m[5] || '00');
}

const rows = $input.all().map(i => i.json);
const stamp = new Date().toISOString();
/* A van's position comes from the last booking that ended before the query date, so
   recently finished bookings have to stay in the table, not only future ones. */
const horizon = new Date(Date.now() - 45 * 86400000).toISOString().slice(0, 16);

const seen = new Map();
let skipped = 0;
for (const r of rows) {
  const pu = toIso(r.pickup_dt), df = toIso(r.dropoff_dt);
  if (!pu || !df) { skipped++; continue; }
  if (df < horizon) continue;
  const key = r.carid + '|' + pu + '|' + df + '|' + r.restypeid;
  if (seen.has(key)) continue;
  seen.set(key, {
    carid: Number(r.carid) || 0,
    fleetno: String(r.registrationno || '').trim(),
    categoryid: Number(r.categoryid) || 0,
    pickup_iso: pu,
    dropoff_iso: df,
    pickup_locid: Number(r.pickup_locid) || 0,
    dropoff_locid: Number(r.dropoff_locid) || 0,
    nonrevenue: !!r.nonrevenue,
    /* RCM's reservation type, which is what its own booking sheet colours by.
       Checked against the data: 1 is a forward reservation (508 of 512 are in the
       future), 2 is a hire in progress (all 105 are running right now), 3 is a
       non-revenue block (all 629 are flagged nonrevenue: SERVICE PRO, AIRPARK,
       MAINTENANCE, GARAGE10), and 6 is a finished hire (2,263 of 2,266 are past). */
    restypeid: Number(r.restypeid) || 0,
    closed: !!r.closed,
    onrequest: !!r.onrequest,
    hirer: String(r.lastname || '').trim(),
    /* Carried for the hover panel, not as a key: RCM writes reservationno 0 on a
       whole class of bookings, so it identifies nothing. */
    resno: Number(r.reservationno) || 0,
    rental_days: Number(r.rental_days) || 0,
    source: 'rcm',
    rebuilt_at: stamp
  });
}
const blocks = Array.from(seen.values());
console.log('rebuild: read ' + rows.length + ', kept ' + blocks.length + ', unparsable ' + skipped);
if (!blocks.length) {
  /* Never wipe the table on an empty read: a bad read would take availability with it. */
  return [{ json: { __empty: true, stamp, read: rows.length } }];
}
return blocks.map(json => ({ json }));
