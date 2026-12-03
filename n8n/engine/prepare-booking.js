/* Fill the booking with the option ids RCM just gave us for this exact search.

   UNPROVEN: RCM's API has been refusing all requests since before this was
   written, so the shape of the step2 reply below is taken from the captured API
   reference, not from a live call. If the first real flush fails, this node is
   the most likely reason, and the dry run output is the thing to compare against. */

const plan = $('Plan Flush').first().json || {};
let raw = {};
try { raw = $('Call RCM Search').first().json || {}; } catch (e) { raw = {}; }

const status = Number(raw.statusCode || raw.status || 0);
let payload = raw.body;
if (typeof payload === 'string') { try { payload = JSON.parse(payload); } catch (e) { payload = {}; } }
payload = payload || {};

if (status < 200 || status >= 300) {
  return [{ json: { failed: true, why: 'RCM search replied HTTP ' + status, booking: plan.booking, ref: plan.ref } }];
}

/* Take the default where RCM marks one, otherwise the first option. Never invent
   an id: if none is offered the flush stops rather than sending a guess. */
function pick(list, idField) {
  const arr = Array.isArray(list) ? list : [];
  const def = arr.find(x => x && (x.isdefault === true || x.isdefault === 'true'));
  const one = def || arr[0];
  return one ? Number(one[idField] != null ? one[idField] : one.id) : null;
}

const results = Array.isArray(payload.results) ? payload.results : [payload];
const r = results[0] || {};

const ageid = pick(r.driverages, 'id');
const vehicles = Array.isArray(r.vehiclecategories) ? r.vehiclecategories : (Array.isArray(r.vehicles) ? r.vehicles : []);
const mine = vehicles.find(v => Number(v.vehiclecategoryid || v.id) === Number(plan.booking.vehiclecategoryid));
const typeid = mine ? Number(mine.vehiclecategorytypeid || mine.categorytypeid || 0) : null;
const insuranceid = pick(mine && mine.insurances ? mine.insurances : r.insurances, 'id');
const extrakmsid = pick(mine && mine.extrakms ? mine.extrakms : r.extrakms, 'id');

const missing = [];
if (!ageid) missing.push('ageid');
if (!typeid) missing.push('vehiclecategorytypeid');
if (insuranceid === null) missing.push('insuranceid');
if (extrakmsid === null) missing.push('extrakmsid');
if (missing.length) {
  return [{ json: { failed: true, ref: plan.ref,
    why: 'RCM search did not return: ' + missing.join(', ') + '. Not sending a booking with guessed ids.',
    sample: JSON.stringify(r).slice(0, 400) } }];
}

const booking = Object.assign({}, plan.booking, {
  ageid, vehiclecategorytypeid: typeid, insuranceid, extrakmsid
});
return [{ json: { failed: false, ref: plan.ref, booking } }];
