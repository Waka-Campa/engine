/* Record what RCM said. Written blind: no RCM call has ever run, so this reads
   defensively and never assumes a shape. */
const plan = $('Plan Flush').first().json || {};
let raw = {};
try { raw = $('Call RCM Booking').first().json || {}; } catch (e) { raw = {}; }

const status = Number(raw.statusCode || raw.status || 0);
let payload = raw.body;
if (typeof payload === 'string') { try { payload = JSON.parse(payload); } catch (e) { payload = { raw: payload.slice(0, 400) }; } }
payload = payload || {};

const results = Array.isArray(payload.results) ? payload.results : [];
const first = results[0] || payload || {};
const resno = Number(first.reservationno || 0) || 0;
const ref = String(first.reservationref || '');
const errText = String(payload.error || first.error || '').slice(0, 300);

const wrote = status >= 200 && status < 300 && !errText && (resno > 0 || ref);

return [{ json: {
  httpStatus: 200,
  wrote,
  update: {
    ref: plan.ref,
    status: wrote ? 'written' : 'failed',
    rcm_resno: resno,
    rcm_ref: ref,
    attempts: (Number(plan.attempts) || 0) + 1,
    last_error: wrote ? '' : (errText || ('RCM replied HTTP ' + status)).slice(0, 300),
    written_at: wrote ? new Date().toISOString() : ''
  },
  response: {
    ok: wrote, status: wrote ? 'OK' : 'ERR',
    ref: plan.ref,
    rcm_reservation: resno || null,
    rcm_reference: ref || null,
    error: wrote ? '' : (errText || ('RCM replied HTTP ' + status)),
    rcm_http: status
  }
} }];
