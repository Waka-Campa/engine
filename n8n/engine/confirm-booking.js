/* What the customer is told. While RCM is down the booking is held in our queue,
   not in RCM, so the wording says so rather than promising outright. */
const d = $('Decide').first().json || {};
return [{ json: { httpStatus: 200, response: {
  ok: true, status: 'OK',
  ref: d.ref,
  category: d.category,
  pickup: { branch: d.pickupBranch, date: d.pickupDate, time: d.pickupTime },
  dropoff: { branch: d.dropoffBranch, date: d.dropoffDate, time: d.dropoffTime },
  days: d.days,
  message: 'Your booking is confirmed subject to final confirmation. We will be in touch within one business day.'
} } }];
