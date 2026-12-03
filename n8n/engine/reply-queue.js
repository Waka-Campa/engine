const plan = $('Plan').first().json || {};
if (plan.op === 'none') return [{ json: { httpStatus: plan.httpStatus || 200, response: plan.response } }];
return [{ json: { httpStatus: 200, response: { ok: true, status: 'OK', cancelled: plan.ref, released: plan.fleetno } } }];
