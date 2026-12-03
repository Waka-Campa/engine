const plan = $('Plan').first().json || {};
if (plan.op === 'none') return [{ json: { httpStatus: plan.httpStatus || 200, response: plan.response } }];
if (plan.op === 'add') return [{ json: { httpStatus: 200, response: { ok: true, status: 'OK', logged: plan.row } } }];
return [{ json: { httpStatus: 200, response: { ok: true, status: 'OK', resolved: plan.id } } }];
