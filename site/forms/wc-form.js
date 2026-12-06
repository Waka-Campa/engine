/* The hirer-facing forms, as our own pages.
 *
 * Three forms run on this: the check-in form filled in before travel, and the
 * pick-up and drop-off inspections filled in standing at the campervan. Each
 * page describes its own questions as data and hands them here; the screens,
 * the booking look-up, the validation and the sending are the same for all
 * three and live in one place.
 *
 * WHAT THIS REPLACED. Each form was a GoHighLevel survey in an iframe, and the
 * only thing tying a submission to a customer was an email address in the
 * iframe's query string. GoHighLevel's own form_embed.js re-initialised
 * iframes by survey id against the bare URL, dropping that parameter, and
 * submissions arrived attached to nobody. The questions also lived inside
 * GoHighLevel, where only GoHighLevel could change them. Here the booking is
 * confirmed against the bookings we hold before a question is shown, and the
 * questions are data in the repository.
 */
(function (global) {
  'use strict';

  var LOOKUP = 'https://n8n.wakacampa.com/webhook/form-booking';
  var SUBMIT = 'https://n8n.wakacampa.com/webhook/form-submit';
  var SUPPORT = 'support@wakacampa.com';
  var PHONE = '+64 9 888 0708';

  /* How long a verified booking is remembered.
     WHY THIS EXISTS: on iOS, opening the camera from a file input routinely
     causes Safari to evict and reload the page when the hirer comes back. The
     drop-off form has a dozen photo fields, so there are a dozen chances per
     form for it to happen, on whatever signal exists at a depot. Without this
     the page falls back to the booking look-up and everything typed is gone.
     A hirer reported exactly that at his pick-up AND his drop-off, with no
     completed form from either. */
  var REMEMBER_MINUTES = 180;

  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function $(id) { return document.getElementById(id); }
  function qs(k) {
    var m = new RegExp('[?&]' + k + '=([^&]*)').exec(location.search);
    return m ? decodeURIComponent(m[1].replace(/\+/g, ' ')) : '';
  }
  /* Storage is a convenience throughout. Private browsing throws on access,
     and a form that fails because it could not save a convenience would be
     worse than one that never saved at all. */
  function store(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  function recall(k) {
    try { var raw = localStorage.getItem(k); return raw ? JSON.parse(raw) : null; }
    catch (e) { return null; }
  }
  function forget(k) { try { localStorage.removeItem(k); } catch (e) {} }

  function money(n) {
    var v = Number(n);
    if (!isFinite(v) || v === 0) return '';
    return 'NZD ' + v.toLocaleString('en-NZ', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function niceDate(iso) {
    if (!iso) return '';
    var d = new Date(iso + 'T00:00:00Z');
    if (isNaN(d.getTime())) return iso;
    var M = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
      'August', 'September', 'October', 'November', 'December'];
    return M[d.getUTCMonth()] + ' ' + d.getUTCDate() + ', ' + d.getUTCFullYear();
  }

  function footer() {
    return '<p class="foot">Waka Campa, <a href="mailto:' + SUPPORT + '">' + SUPPORT + '</a>, ' + PHONE + '</p>';
  }

  function Form(cfg) {
    this.cfg = cfg;
    this.slug = cfg.slug;
    this.key = 'waka_form_' + cfg.slug;
    this.view = $('view');
    this.state = { answers: {}, sigDrawn: {}, drivers: [] };
  }

  /* ---------------- booking look-up ---------------- */

  Form.prototype.boot = function () {
    var self = this;
    /* A form opened by a link rather than by a booking number. The token is
       part of the remembered key so that two people on one device, which is
       exactly what a couple sharing a phone at a depot is, do not resume into
       each other's form. */
    if (this.cfg.openUrl) {
      this.token = qs('d');
      this.key = this.key + '_' + this.token.slice(0, 8);
    }
    var saved = recall(this.key);
    if (saved && saved.booking && saved.at
        && (Date.now() - Number(saved.at)) < REMEMBER_MINUTES * 60 * 1000) {
      this.booking = saved.booking;
      this.state.answers = saved.answers || {};
      this.state.drivers = saved.drivers || [];
      this.resumed = true;
      this.showForm();
      return;
    }
    forget(this.key);
    if (this.cfg.openUrl) { this.openByToken(); return; }
    this.showStart('');
  };

  /* A link stands in for the booking number and the last name.
     WHY THERE IS NO FORM TO FILL IN FIRST. An additional driver was named by
     somebody else: they have not seen the booking number, and their surname
     is usually not the one on the booking, so the two questions every other
     form asks would lock them out of the form they are trying to fill in. */
  Form.prototype.openByToken = function () {
    var self = this;
    function dead(title, text) {
      self.view.innerHTML = '<h1>' + esc(title) + '</h1>' +
        '<p class="muted">' + esc(text) + '</p>' + footer();
    }
    if (!/^[0-9a-f]{32}$/.test(this.token || '')) {
      dead('That link is not one of ours',
        'Please open the link in the email we sent you. If it keeps happening, '
        + 'write to ' + SUPPORT + '.');
      return;
    }
    this.view.innerHTML = '<p class="muted">Loading…</p>';
    fetch(this.cfg.openUrl + '?d=' + encodeURIComponent(this.token))
      .then(function (r) {
        return r.json().catch(function () { return null; }).then(function (j) {
          if (!r.ok || !j || j.ok !== true) {
            throw new Error((j && j.error)
              || 'We could not open that just now. Please try again, or write to ' + SUPPORT + '.');
          }
          self.booking = j.booking || {};
          self.driver = j.driver || {};
          if (self.cfg.prefill) self.cfg.prefill(self.state.answers, self.driver);
          self.remember();
          self.showConfirm();
        });
      })
      .catch(function (e) {
        dead('We could not open that', e.message || 'Please try again.');
      });
  };

  Form.prototype.showStart = function (problem) {
    var self = this;
    this.view.innerHTML =
      '<h1>' + esc(this.cfg.title) + '</h1>' +
      '<p class="muted">' + esc(this.cfg.intro) + '</p>' +
      '<h2>Your booking</h2>' +
      '<p class="small muted">Both of these are on the confirmation email we sent you.</p>' +
      '<label for="bno">Booking number</label>' +
      '<input type="text" id="bno" autocomplete="off" autocapitalize="characters" spellcheck="false">' +
      '<label for="lname">Last name on the booking</label>' +
      '<input type="text" id="lname" autocomplete="family-name" spellcheck="false">' +
      '<button class="btn" type="button" id="go">Continue</button>' +
      '<div id="msg" class="note bad"' + (problem ? '' : ' hidden') + '>' + esc(problem || '') + '</div>' +
      footer();

    $('bno').value = qs('booking');
    $('lname').value = qs('lastName');
    function go() { self.lookup(); }
    $('go').addEventListener('click', go);
    $('bno').addEventListener('keydown', function (e) { if (e.key === 'Enter') go(); });
    $('lname').addEventListener('keydown', function (e) { if (e.key === 'Enter') go(); });
  };

  Form.prototype.say = function (t, kind) {
    var m = $('msg');
    if (!m) return;
    m.className = 'note ' + (kind || 'bad');
    m.textContent = t || '';
    m.hidden = !t;
    if (t) m.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  Form.prototype.lookup = function () {
    var self = this;
    var bno = ($('bno').value || '').trim();
    var last = ($('lname').value || '').trim();
    if (!bno) { this.say('Please enter your booking number.'); return; }
    if (!last) { this.say('Please enter the last name on the booking.'); return; }

    var btn = $('go');
    btn.disabled = true;
    btn.textContent = 'Finding your booking…';
    this.say('');

    /* Sent as form fields rather than json on purpose: a json body makes the
       browser ask permission first, and that preflight is one more thing to
       fail on a depot connection. */
    var body = new URLSearchParams();
    body.set('bookingNo', bno);
    body.set('lastName', last);
    body.set('form', this.slug);

    fetch(LOOKUP, { method: 'POST', body: body })
      .then(function (r) {
        return r.json().catch(function () { return null; }).then(function (j) {
          if (!r.ok || !j || j.ok !== true || !j.booking) {
            throw new Error((j && j.error)
              || 'We could not check that just now. Please try again, or write to ' + SUPPORT + '.');
          }
          self.booking = j.booking;
          self.remember();
          self.showConfirm();
        });
      })
      .catch(function (e) {
        btn.disabled = false;
        btn.textContent = 'Continue';
        self.say(e.message || 'Something went wrong. Please try again.');
      });
  };

  Form.prototype.remember = function () {
    store(this.key, {
      booking: this.booking,
      answers: this.state.answers,
      drivers: this.state.drivers,
      at: Date.now()
    });
  };

  /* ---------------- confirming the booking ---------------- */

  Form.prototype.showConfirm = function () {
    var self = this;
    var b = this.booking;
    function fact(label, value) {
      return value ? '<div><span>' + esc(label) + '</span> ' + esc(value) + '</div>' : '';
    }
    var subject = encodeURIComponent('Booking ' + (b.bookingNo || '') + ' details look wrong');

    this.view.innerHTML =
      '<h1>Booking ' + esc(b.bookingNo) + '</h1>' +
      '<p class="muted">' + esc(this.cfg.confirmIntro || 'Check this is you before you start.') + '</p>' +
      '<h2>Your booking</h2>' +
      '<div class="facts">' +
        fact(this.cfg.hirerLabel || 'Name', b.hirer) +
        fact('Campervan', b.category) +
        fact('Rego', b.rego) +
        fact('Pick up', [niceDate(b.pickupDate), b.pickupTime].filter(Boolean).join(', ')) +
        fact('From', b.pickupPlace) +
        fact('Drop off', [niceDate(b.dropoffDate), b.dropoffTime].filter(Boolean).join(', ')) +
        fact('To', b.dropoffPlace) +
        fact('Total', money(b.total)) +
        fact('Balance due', money(b.balanceDue)) +
      '</div>' +
      '<p style="margin-top:18px"><button class="btn" type="button" id="yes">That is right, continue</button></p>' +
      '<p><a class="btn ghost" style="display:inline-block" href="mailto:' + SUPPORT +
        '?subject=' + subject + '">Something here is wrong</a></p>' +
      '<div id="msg" class="note bad" hidden></div>' +
      footer();

    $('yes').addEventListener('click', function () { self.showForm(); });
    window.scrollTo(0, 0);
  };

  /* ---------------- the questions ---------------- */

  Form.prototype.fieldHtml = function (f, idx) {
    var id = 'f' + idx;
    var a = this.state.answers;
    var need = f.required ? ' <span class="muted">(needed)</span>' : '';
    var hideAttr = f.showWhen ? ' hidden' : '';
    var wrapOpen = '<div id="w' + idx + '"' + hideAttr + '>';
    var wrapClose = '</div>';

    if (f.type === 'note') return '<p class="small muted">' + esc(f.text) + '</p>';
    if (f.type === 'guide') {
      return '<img class="guide" src="' + esc(f.src) + '" alt="' + esc(f.alt || 'Photo guide') +
        '" loading="lazy">';
    }
    if (f.type === 'radio') {
      return wrapOpen + '<label>' + esc(f.label) + need + '</label><div class="choice">' +
        f.options.map(function (o, i) {
          return '<label><input type="radio" name="' + id + '" value="' + esc(o) + '"' +
            (a[f.key] === o ? ' checked' : '') + '> ' + esc(o) + '</label>';
        }).join('') + '</div>' + wrapClose;
    }
    if (f.type === 'rating') {
      var cur = Number(a[f.key] || 0);
      var r = '';
      for (var n = 1; n <= 5; n++) {
        r += '<label><input type="radio" name="' + id + '" value="' + n + '"' +
          (cur === n ? ' checked' : '') + '><span>' + n + '</span></label>';
      }
      return wrapOpen + '<label>' + esc(f.label) + need + '</label><div class="rate">' + r + '</div>' +
        '<p class="small muted">1 is poor, 5 is excellent.</p>' + wrapClose;
    }
    if (f.type === 'checks') {
      var picked = a[f.key] || [];
      return wrapOpen + '<label>' + esc(f.label) + '</label><div class="checks">' +
        f.options.map(function (o) {
          return '<label><input type="checkbox" name="' + id + '" value="' + esc(o) + '"' +
            (picked.indexOf(o) >= 0 ? ' checked' : '') + '> ' + esc(o) + '</label>';
        }).join('') + '</div>' + wrapClose;
    }
    if (f.type === 'textarea') {
      return wrapOpen + '<label for="' + id + '">' + esc(f.label) + need + '</label>' +
        '<textarea id="' + id + '">' + esc(a[f.key] || '') + '</textarea>' + wrapClose;
    }
    if (f.type === 'text') {
      return wrapOpen + '<label for="' + id + '">' + esc(f.label) + need + '</label>' +
        '<input type="text" id="' + id + '" value="' + esc(a[f.key] || '') + '">' + wrapClose;
    }
    if (f.type === 'number') {
      return wrapOpen + '<label for="' + id + '">' + esc(f.label) + need + '</label>' +
        '<input type="number" inputmode="numeric" id="' + id + '" value="' + esc(a[f.key] || '') + '">' + wrapClose;
    }
    /* A real date input, so a phone offers its own picker and we get an
       unambiguous YYYY-MM-DD rather than somebody's idea of 03/04. */
    if (f.type === 'date') {
      return wrapOpen + '<label for="' + id + '">' + esc(f.label) + need + '</label>' +
        '<input type="date" id="' + id + '" value="' + esc(a[f.key] || '') + '"' +
        (f.max ? ' max="' + esc(f.max) + '"' : '') + '>' + wrapClose;
    }
    if (f.type === 'file') {
      return wrapOpen + '<label for="' + id + '">' + esc(f.label) + need + '</label>' +
        '<input type="file" id="' + id + '" accept="' + esc(f.accept || 'image/*') + '"' +
        (f.multiple ? ' multiple' : '') + '>' + wrapClose;
    }
    if (f.type === 'signature') {
      return wrapOpen + '<label for="' + id + '">' + esc(f.label) + need + '</label>' +
        '<canvas id="' + id + '" class="sig"></canvas>' +
        '<p><button class="btn ghost" type="button" data-clear="' + id + '">Clear signature</button></p>' +
        wrapClose;
    }
    if (f.type === 'ack') {
      return wrapOpen + '<div class="choice"><label><input type="checkbox" id="' + id + '"' +
        (a[f.key] === 'yes' ? ' checked' : '') + '> ' + esc(f.label) + '</label></div>' + wrapClose;
    }
    if (f.type === 'drivers') return wrapOpen + '<div id="driverBox"></div>' +
      '<p><button class="btn ghost" type="button" id="addDriver">Add a driver</button></p>' + wrapClose;
    if (f.type === 'videos') {
      return wrapOpen + (this.cfg.videos || []).map(function (v, i) {
        return '<div class="vid"><div class="step">' + (i + 1) + ' of ' +
          (this.cfg.videos.length) + '</div><div class="t">' + esc(v[0]) + '</div>' +
          '<div class="d">' + esc(v[1]) + '</div></div>';
      }, this).join('') + wrapClose;
    }
    return '';
  };

  Form.prototype.showForm = function () {
    var self = this;
    var b = this.booking;
    this.fields = [];
    var html = '';

    (this.cfg.sections || []).forEach(function (sec) {
      html += '<h2>' + esc(sec.heading) + '</h2>';
      if (sec.intro) html += '<p class="small muted">' + esc(sec.intro) + '</p>';
      (sec.fields || []).forEach(function (f) {
        var idx = self.fields.length;
        self.fields.push(f);
        html += self.fieldHtml(f, idx);
      });
    });

    this.view.innerHTML =
      (this.resumed
        ? '<div class="resume"><span>Carrying on with booking <strong>' + esc(b.bookingNo) +
          '</strong></span><button class="btn ghost" type="button" id="startOver">Not you? Start over</button></div>'
        : '') +
      '<h1>' + esc(this.cfg.formTitle || this.cfg.title) + '</h1>' +
      '<p class="muted">Booking <strong>' + esc(b.bookingNo) + '</strong>' +
      (b.rego ? ', ' + esc(b.rego) : '') + '. ' + esc(this.cfg.formIntro || '') + '</p>' +
      (this.cfg.photoWarning !== false
        ? '<div class="note warn">Your answers are kept on this phone as you go, so a reload will not lose them. ' +
          'Photos are the exception. If the page reloads after you take one, choose that photo again.</div>'
        : '') +
      html +
      '<div id="msg" class="note bad" hidden></div>' +
      '<p style="margin-top:18px"><button class="btn" type="button" id="send">' +
        esc(this.cfg.sendLabel || 'Send it') + '</button></p>' +
      footer();

    this.wire();
    window.scrollTo(0, 0);
  };

  Form.prototype.wire = function () {
    var self = this;
    var a = this.state.answers;

    this.fields.forEach(function (f, idx) {
      var id = 'f' + idx;
      if (f.type === 'radio' || f.type === 'rating') {
        [].forEach.call(document.getElementsByName(id), function (el) {
          el.addEventListener('change', function () { a[f.key] = el.value; self.afterChange(); });
        });
      } else if (f.type === 'checks') {
        [].forEach.call(document.getElementsByName(id), function (el) {
          el.addEventListener('change', function () {
            var picked = [];
            [].forEach.call(document.getElementsByName(id), function (c) { if (c.checked) picked.push(c.value); });
            a[f.key] = picked;
            if (f.allKey) a[f.allKey] = f.options.slice();
            self.afterChange();
          });
        });
        if (f.allKey) a[f.allKey] = f.options.slice();
      } else if (f.type === 'textarea' || f.type === 'text' || f.type === 'number'
        || f.type === 'date') {
        var el = $(id);
        if (el) el.addEventListener('input', function () { a[f.key] = el.value; self.afterChange(); });
      } else if (f.type === 'ack') {
        var ck = $(id);
        if (ck) ck.addEventListener('change', function () { a[f.key] = ck.checked ? 'yes' : 'no'; self.afterChange(); });
      } else if (f.type === 'signature') {
        self.wireSignature(id);
      }
    });

    if ($('driverBox')) this.drawDrivers();
    if ($('addDriver')) {
      $('addDriver').addEventListener('click', function () {
        if (self.state.drivers.length >= 4) { self.say('Four is as many as we can take here.'); return; }
        self.state.drivers.push({ firstName: '', lastName: '', email: '' });
        self.drawDrivers();
        self.afterChange();
      });
    }
    if ($('startOver')) {
      $('startOver').addEventListener('click', function () {
        forget(self.key);
        self.booking = null; self.resumed = false;
        self.state = { answers: {}, sigDrawn: {}, drivers: [] };
        self.showStart('');
        window.scrollTo(0, 0);
      });
    }
    $('send').addEventListener('click', function () { self.submit(); });
    this.applyConditions();
  };

  Form.prototype.afterChange = function () {
    this.applyConditions();
    this.remember();
  };

  /* A question that only matters when another was answered a certain way.
     Hidden questions are never required and never sent. */
  Form.prototype.applyConditions = function () {
    var a = this.state.answers;
    this.fields.forEach(function (f, idx) {
      if (!f.showWhen) return;
      var box = $('w' + idx);
      if (!box) return;
      box.hidden = String(a[f.showWhen[0]] || '') !== f.showWhen[1];
    });
  };

  Form.prototype.visible = function (f, idx) {
    if (!f.showWhen) return true;
    return String(this.state.answers[f.showWhen[0]] || '') === f.showWhen[1];
  };

  /* ---------------- additional drivers ---------------- */

  Form.prototype.drawDrivers = function () {
    var self = this;
    var box = $('driverBox');
    if (!box) return;
    box.innerHTML = this.state.drivers.map(function (d, i) {
      return '<div class="driver">' +
        '<div class="head"><strong>Driver ' + (i + 1) + '</strong>' +
          '<button class="btn ghost" type="button" data-drop="' + i + '">Remove</button></div>' +
        '<div class="row">' +
          '<div><label>First name</label><input type="text" data-d="' + i + '" data-f="firstName" value="' + esc(d.firstName) + '"></div>' +
          '<div><label>Last name</label><input type="text" data-d="' + i + '" data-f="lastName" value="' + esc(d.lastName) + '"></div>' +
        '</div>' +
        '<label>Email</label><input type="email" data-d="' + i + '" data-f="email" value="' + esc(d.email) + '">' +
      '</div>';
    }).join('');

    [].forEach.call(box.querySelectorAll('[data-d]'), function (el) {
      el.addEventListener('input', function () {
        self.state.drivers[Number(el.getAttribute('data-d'))][el.getAttribute('data-f')] = el.value;
        self.remember();
      });
    });
    [].forEach.call(box.querySelectorAll('[data-drop]'), function (btn) {
      btn.addEventListener('click', function () {
        self.state.drivers.splice(Number(btn.getAttribute('data-drop')), 1);
        self.drawDrivers();
        self.remember();
      });
    });
  };

  /* ---------------- signature ----------------
     A drawn signature rather than a typed name, because that is what the old
     survey took and what the agreement expects. It leaves as a png like any
     other upload. */
  Form.prototype.wireSignature = function (id) {
    var self = this;
    var c = $(id);
    if (!c) return;
    var ratio = global.devicePixelRatio || 1;
    var ctx = c.getContext('2d');
    function size() {
      var w = c.clientWidth, h = c.clientHeight;
      c.width = w * ratio; c.height = h * ratio;
      ctx = c.getContext('2d');
      ctx.scale(ratio, ratio);
      ctx.lineWidth = 2; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.strokeStyle = getComputedStyle(document.body).color;
    }
    size();
    global.addEventListener('resize', function () { size(); self.state.sigDrawn[id] = false; });

    var drawing = false;
    function pos(e) {
      var r = c.getBoundingClientRect();
      var p = e.touches ? e.touches[0] : e;
      return { x: p.clientX - r.left, y: p.clientY - r.top };
    }
    function start(e) { drawing = true; var p = pos(e); ctx.beginPath(); ctx.moveTo(p.x, p.y); e.preventDefault(); }
    function move(e) {
      if (!drawing) return;
      var p = pos(e); ctx.lineTo(p.x, p.y); ctx.stroke();
      self.state.sigDrawn[id] = true; e.preventDefault();
    }
    function end() { drawing = false; }
    c.addEventListener('mousedown', start);
    c.addEventListener('mousemove', move);
    global.addEventListener('mouseup', end);
    c.addEventListener('touchstart', start, { passive: false });
    c.addEventListener('touchmove', move, { passive: false });
    c.addEventListener('touchend', end);

    var clear = document.querySelector('[data-clear="' + id + '"]');
    if (clear) {
      clear.addEventListener('click', function () {
        ctx.clearRect(0, 0, c.width, c.height);
        self.state.sigDrawn[id] = false;
      });
    }
  };

  Form.prototype.sigBlob = function (id, cb) {
    var c = $(id);
    if (!c || !this.state.sigDrawn[id] || !c.toBlob) { cb(null); return; }
    c.toBlob(cb, 'image/png');
  };

  /* ---------------- sending ---------------- */

  Form.prototype.submit = function () {
    var self = this;
    var a = this.state.answers;
    this.say('');

    /* Everything required and visible, checked before anything is uploaded.
       A hirer at a depot should be told what is missing in one go, not after
       waiting for twelve photos to go up. */
    var sigField = null, sigId = null;
    for (var i = 0; i < this.fields.length; i++) {
      var f = this.fields[i], id = 'f' + i;
      if (f.type === 'signature') { sigField = f; sigId = id; }
      if (!this.visible(f, i) || !f.required) continue;

      if (f.type === 'file') {
        if (!$(id) || !$(id).files.length) { this.say(f.missing || ('We need: ' + f.label)); return; }
      } else if (f.type === 'signature') {
        if (!this.state.sigDrawn[id]) { this.say(f.missing || 'Please sign in the box.'); return; }
      } else if (f.type === 'ack') {
        if (a[f.key] !== 'yes') { this.say(f.missing || 'Please tick the box to confirm.'); return; }
      } else if (f.type === 'checks') {
        if (!(a[f.key] || []).length) { this.say(f.missing || ('Please answer: ' + f.label)); return; }
      } else if (f.type === 'date') {
        var dv = String(a[f.key] == null ? '' : a[f.key]).trim();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(dv)) { this.say(f.missing || ('Please answer: ' + f.label)); return; }
        if (f.max && dv > f.max) { this.say(f.tooLate || 'That date is in the future.'); return; }
      } else if (!String(a[f.key] == null ? '' : a[f.key]).trim()) {
        this.say(f.missing || ('Please answer: ' + f.label));
        return;
      }
    }

    for (var d = 0; d < this.state.drivers.length; d++) {
      var dr = this.state.drivers[d];
      if (!dr.firstName || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(dr.email)) {
        this.say('Driver ' + (d + 1) + ' needs a first name and a working email address, or remove them.');
        return;
      }
    }

    var btn = $('send');
    btn.disabled = true;
    btn.textContent = 'Sending…';
    /* Said out loud because the photos are the slow part: eight of them off a
       phone at a depot is tens of megabytes, and a hirer who closes the page
       while it is going loses the lot. */
    this.say('Sending. This can take a minute or two on a slow connection. '
      + 'Please keep this page open until it says it is done.', 'warn');

    this.sigBlob(sigId, function (sig) {
      var body = new FormData();
      var labels = [];

      body.append('form', self.slug);
      if (self.token) {
        body.append('d', self.token);
      } else {
        body.append('bookingNo', self.booking.bookingNo);
        body.append('lastName', (self.booking.hirer || '').split(/\s+/).slice(-1)[0] || '');
        body.append('drivers', JSON.stringify(self.state.drivers));
        body.append('acknowledged', a.acknowledged === 'yes' ? 'yes' : 'no');
      }
      body.append('answers', JSON.stringify(a));

      /* The order files are appended is the only thing that says what each one
         is: n8n names an uploaded file after its position and not after the
         field it came from. The labels go up in the same order. */
      self.fields.forEach(function (f, i) {
        if (f.type !== 'file' || !self.visible(f, i)) return;
        var el = $('f' + i);
        if (!el || !el.files.length) return;
        for (var n = 0; n < el.files.length; n++) {
          labels.push(f.key + (el.files.length > 1 ? ' ' + (n + 1) : ''));
          body.append('file', el.files[n]);
        }
      });
      if (sig) { labels.push('signature'); body.append('file', sig, 'signature.png'); }
      body.append('fileLabels', JSON.stringify(labels));

      fetch(self.cfg.submitUrl || SUBMIT, { method: 'POST', body: body })
        .then(function (r) {
          return r.json().catch(function () { return null; }).then(function (j) {
            if (!r.ok || !j || j.ok !== true) {
              throw new Error((j && j.error)
                || 'We could not send that just then. Please try again, or write to ' + SUPPORT + '.');
            }
            forget(self.key);
            self.view.innerHTML =
              '<h1>' + esc(self.cfg.doneTitle || 'That is everything') + '</h1>' +
              '<p class="muted">' + esc(self.cfg.doneText || 'Thank you. We have what we needed.') + '</p>' +
              '<div class="note ok"><strong>Booking ' + esc(j.booking) + '</strong><br>' +
              j.files + ' file(s) received.</div>' +
              (j.warning ? '<div class="note bad">' + esc(j.warning) + '</div>' : '') +
              footer();
            window.scrollTo(0, 0);
          });
        })
        .catch(function (e) {
          btn.disabled = false;
          btn.textContent = self.cfg.sendLabel || 'Send it';
          self.say(e.message || 'Something went wrong. Please try again.');
        });
    });
  };

  global.WC = {
    start: function (cfg) {
      var f = new Form(cfg);
      f.boot();
      return f;
    }
  };
}(window));
