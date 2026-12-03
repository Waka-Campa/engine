/* The data table nodes replace the items on the wire, so the outcome is read back
   from the node that decided it. */
const plan = $('Plan').first().json || {};
if (plan.op === 'none') {
  return [{ json: { httpStatus: plan.httpStatus || 200, response: plan.response } }];
}
if (plan.op === 'add') {
  return [{ json: { httpStatus: 200, response: { ok: true, status: 'OK', added: plan.row } } }];
}
return [{ json: { httpStatus: 200, response: { ok: true, status: 'OK', removed: plan.id } } }];
