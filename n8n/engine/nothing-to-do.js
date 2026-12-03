const j = $input.first().json || {};
return [{ json: { httpStatus: 500, response: { status: 'ERR', error: 'no blocks built, table left untouched', read: j.read || 0 } } }];
