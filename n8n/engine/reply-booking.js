/* The GHL calls replace the items on the wire, so the decision is read back from
   the node that made it. */
const d = $('Decide').first().json || {};
let contactId = '', oppId = '';
try { contactId = (($('Upsert Contact').first().json || {}).contact || {}).id || ''; } catch (e) {}
try {
  const o = $('Create Opportunity').first().json || {};
  oppId = (o.opportunity || o).id || '';
} catch (e) {}
return [{ json: {
  httpStatus: 200,
  ghl_contact_id: contactId,
  ghl_opportunity_id: oppId,
  row: {
    ref: d.ref, status: 'queued', created_at: d.created_at,
    fleetno: d.fleetno, category: d.category, categoryid: d.categoryid,
    pickup_iso: d.pickup_iso, dropoff_iso: d.dropoff_iso,
    pickup_locid: d.pickup_locid, dropoff_locid: d.dropoff_locid,
    days: d.days, first_name: d.firstName, last_name: d.lastName,
    email: d.email, phone: d.phone, people: d.people, note: d.note,
    ghl_contact_id: contactId, ghl_opportunity_id: oppId,
    rcm_resno: 0, rcm_ref: '', attempts: 0, last_error: '', written_at: ''
  }
} }];
