const built = $('Build Blocks').all().map(i => i.json);
if (built.length === 1 && built[0].__empty) {
  return [{ json: { httpStatus: 500, response: { status: 'ERR', error: 'no blocks built, table left untouched', read: built[0].read } } }];
}
return [{ json: { httpStatus: 200, response: { status: 'OK', written: built.length, rebuilt_at: built[0].rebuilt_at } } }];
