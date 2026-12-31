'use strict';
/*
 * Family Events: the page. It holds no names or schedules; those come from API after the passcode.
 * A game from the API: s/e start and end (ms), d all day, t title, w where, c canceled,
 * k kid ids, p kind (0 game, 1 practice, 2 one-time event). See games_ in the Google script.
 */
const API = 'https://script.google.com/macros/s/AKfycbxG_OhOw0UevhcvUAQtQn1t6BCgCEvY_A8Fo2K9sh065coC0KE8o96OUVsktxU0wk4zgw/exec';
const ZONE = 'America/Chicago';
const DAY = 86400000;
const KINDS = [[0, 'game', 'Games'], [2, 'event', 'Events'], [1, 'practice', 'Practices']];
const FAMILY_COLORS = ['#e2b23c', '#2b7a94', '#7a6bab', '#85c1e6', '#b3577a', '#8a7a35'];

const state = {
  data: { kids: [], games: [], teams: [], ones: [] }, code: '', loadedAt: 0,
  adding: false, editing: null,
  layout: recall('fg-view') === 'list' ? 'list' : 'month',
  month: null, day: null, laterOpen: null,
  families: [], shown: { 0: true, 1: false, 2: true }, filtersOpen: false
};

/* ---------- Small helpers ---------- */
function $(id) { return document.getElementById(id); }
function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
}
function button(text, onclick, id) {
  const b = el('button', '', text);
  if (id) b.id = id;
  b.onclick = onclick;
  return b;
}
function say(text, bad) { $('msg').textContent = text || ''; $('msg').className = bad ? 'bad' : ''; }
function sayTop(text, bad) { say(text, bad); scrollTo(0, 0); }
function recall(key) { try { return localStorage.getItem(key) || ''; } catch (e) { return ''; } }
function remember(key, value) { try { localStorage.setItem(key, value); } catch (e) { /* private window */ } }
function plural(n, word) { return n + ' ' + word + (n === 1 ? '' : 's'); }

/** Sends one request to the Google script. The page is locked until the answer comes back. */
async function call(fn, args, waiting) {
  $('main').inert = true;
  say(waiting);
  try {
    const res = await fetch(API, { method: 'POST', body: JSON.stringify({ fn, args: [state.code].concat(args) }) });
    const out = await res.json();
    if (out.error) throw Object.assign(new Error(out.error), { fromScript: true });
    say('');
    return out.value;
  } catch (e) {
    sayTop(e.fromScript ? e.message : 'Could not connect. Check your internet and try again.', true);
    return null;
  } finally {
    $('main').inert = false;
  }
}

/* ---------- Dates. A "day number" counts days, so days can be compared and added. ---------- */
const formatters = {};
function format(ms, options, zone = ZONE) {
  const key = zone + JSON.stringify(options);
  formatters[key] = formatters[key] || new Intl.DateTimeFormat('en-US', { ...options, timeZone: zone });
  return formatters[key].format(new Date(ms));
}
function isoDate(ms) {
  const [m, d, y] = format(ms, { year: 'numeric', month: '2-digit', day: '2-digit' }).split('/');
  return y + '-' + m + '-' + d;
}
function dayNumber(ms) { return Date.parse(isoDate(ms)) / DAY; }
function formatDay(n, options) { return format(n * DAY, options, 'UTC'); }
function dayName(n) { return formatDay(n, { weekday: 'long', month: 'long', day: 'numeric' }); }
function clock(ms) { return format(ms, { hour: 'numeric', minute: '2-digit' }); }
function clock24(ms) { return format(ms, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }); }
function range(a, b) {
  const first = formatDay(a, { month: 'short', day: 'numeric' }), last = formatDay(b, { month: 'short', day: 'numeric' });
  if (a >= b) return last;
  return first + ' to ' + (first.slice(0, 3) === last.slice(0, 3) ? formatDay(b, { day: 'numeric' }) : last);
}
/** Months are counted from year 0, so next month is always +1. */
function monthOf(n) { const d = new Date(n * DAY); return d.getUTCFullYear() * 12 + d.getUTCMonth(); }
function monthStart(m) { return Date.UTC(Math.floor(m / 12), m % 12, 1) / DAY; }

/* ---------- Kids, families and games ---------- */
function setData(data) {
  data.games.forEach(g => {
    g.first = dayNumber(g.s);
    g.last = g.d && g.e ? dayNumber(g.e - 1) : g.first;
  });
  state.data = data;
}
function kid(id) { return state.data.kids.find(k => k.id === id) || { name: '?', family: '' }; }
function families() { return [...new Set(state.data.kids.map(k => k.family))]; }
function familyColor(family) { return FAMILY_COLORS[Math.max(0, families().indexOf(family)) % FAMILY_COLORS.length]; }
function familyDot(family) { const dot = el('i', 'dot'); dot.style.setProperty('--c', familyColor(family)); return dot; }
/** One color, or equal stripes when cousins from several families share the event. */
function paint(e, kids) {
  const colors = [...new Set(kids.map(k => familyColor(k.family)))], part = 100 / colors.length;
  if (!colors.length) return e;
  e.style.setProperty('--c', colors.length === 1 ? colors[0]
    : 'linear-gradient(' + colors.map((c, i) => c + ' ' + i * part + '% ' + (i + 1) * part + '%').join(',') + ')');
  return e;
}
function filtered() {
  const who = $('who').value;
  return state.data.games.filter(g => (!who || g.k.includes(who)) && (!state.families.length || g.k.some(id => state.families.includes(kid(id).family))));
}
/** Day number -> events on that day, from today on. Something lasting several days is on each of them. */
function byDay(games) {
  const today = dayNumber(Date.now()), days = new Map();
  games.forEach(g => {
    for (let n = Math.max(g.first, today); n <= g.last; n++) {
      if (!days.has(n)) days.set(n, []);
      days.get(n).push(g);
    }
  });
  return new Map([...days].sort((a, b) => a[0] - b[0]));
}
function shownKinds(joiner) { return KINDS.filter(([p]) => state.shown[p]).map(([, word]) => word + 's').join(joiner); }
function nothingText() { return state.shown[0] && state.shown[1] && state.shown[2] ? 'Nothing scheduled' : 'No ' + shownKinds(' or '); }

function gameCard(g) {
  const kids = (g.k || []).map(kid), card = paint(el('div', 'game' + (g.c ? ' canceled' : '') + (g.p === 1 ? ' practice' : '')), kids);
  const time = el('time', '', g.d ? 'All day' : clock(g.s)), info = el('div');
  if (g.d && g.last > g.first) time.append(el('div', 'soft', range(g.first, g.last)));
  if (!g.d && g.e && g.e - g.s < 0.75 * DAY) time.append(el('div', 'soft', 'to ' + clock(g.e)));
  kids.forEach((k, i) => info.append(el('b', '', (i ? ', ' : '') + k.name), el('span', 'soft', ' ' + k.family)));
  info.append(el('div', 'title', g.t));
  if (g.c) info.append(el('div', 'bad', 'Canceled'));
  if (g.w) {
    const map = el('a', 'soft', g.w);
    map.href = 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(g.w);
    map.target = '_blank';
    map.rel = 'noopener';
    info.append(map);
  }
  card.append(time, info);
  return card;
}

/* ---------- Drawing ---------- */
/** Redraws everything, keeping whatever was just tapped focused and in the same place on screen. */
function draw() {
  const id = document.activeElement && document.activeElement.id, before = id && $(id).getBoundingClientRect().top;
  const { data, adding } = state;
  if (data.title) $('title').textContent = document.title = data.title;
  $('gate').hidden = true;
  $('screenButton').hidden = false;
  $('screenButton').textContent = adding ? 'Back' : '+ Add';
  $('view').hidden = adding;
  $('add').hidden = !adding;
  $('main').classList.toggle('wide', !adding && state.layout === 'month');
  fillKids($('who'), 'All kids', '', state.families);
  fillKids($('kid'), 'Pick a kid', '+ Add a kid');
  if (adding) drawAdded(); else { drawFilters(); drawSchedule(); }
  const again = id && $(id);
  if (again && again !== document.activeElement) again.focus({ preventScroll: true });
  if (again && !adding) scrollBy(0, again.getBoundingClientRect().top - before);
}
function fillKids(select, first, last, only = []) {
  const value = select.value;
  select.replaceChildren(new Option(first, ''));
  families().filter(f => !only.length || only.includes(f)).forEach(f => {
    const group = el('optgroup');
    group.label = f;
    state.data.kids.filter(k => k.family === f).forEach(k => group.append(new Option(k.name, k.id)));
    select.append(group);
  });
  if (last) select.append(new Option(last, '+'));
  select.value = value;
  if (select.selectedIndex < 0) select.selectedIndex = 0;
}
/** Any mix of families can be on. Everyone, or turning them all on or all off, means no family filter. */
function toggleFamily(f) {
  const all = families(), on = all.filter(x => (x === f) !== state.families.includes(x));
  state.families = !f || on.length === all.length ? [] : on;
}
function drawFilters() {
  $('showMonth').setAttribute('aria-pressed', state.layout === 'month');
  $('showList').setAttribute('aria-pressed', state.layout === 'list');
  const what = shownKinds(', '), who = $('who').value;
  $('filterText').textContent = what[0].toUpperCase() + what.slice(1) + ' · ' + (who ? kid(who).name : state.families.join(', ') || 'Everyone');
  $('filterLabel').textContent = state.filtersOpen ? 'Hide filters' : 'Filters';
  $('filterBar').setAttribute('aria-expanded', state.filtersOpen);
  $('filters').hidden = !state.filtersOpen;
  $('kinds').replaceChildren(...KINDS.map(([p, word, label]) => {
    const b = button((state.shown[p] ? '✓ ' : '') + label, () => {
      state.shown[p] = !state.shown[p];
      if (!KINDS.some(([q]) => state.shown[q])) state.shown[p] = true;
      draw();
    }, 'show-' + word);
    b.setAttribute('aria-pressed', state.shown[p]);
    return b;
  }));
  $('families').replaceChildren(...[''].concat(families()).map(f => {
    const b = button(f || 'Everyone', () => { toggleFamily(f); $('who').value = ''; draw(); }, 'family-' + f);
    b.setAttribute('aria-pressed', f ? state.families.includes(f) : !state.families.length);
    if (f) b.prepend(familyDot(f));
    return b;
  }));
}
function drawSchedule() {
  const box = $('schedule'), all = filtered(), days = byDay(all.filter(g => state.shown[g.p]));
  box.replaceChildren();
  if (!state.data.kids.length) { box.append(el('p', 'soft', 'Nothing here yet. Tap + Add to add a kid and their schedule.')); return; }
  if (!days.size) drawNothing(box, all);
  if (state.layout === 'month') drawMonths(box, days); else if (days.size) drawList(box, days);
}
/** Says when the filters are hiding something, such as a kid who only has practices so far. */
function drawNothing(box, all) {
  const hidden = KINDS.map(([p, word]) => [p, word, all.filter(g => g.p === p).length]).filter(([p, , n]) => n && !state.shown[p]);
  if (!hidden.length) { box.append(el('p', 'soft', 'Nothing coming up.')); return; }
  const single = hidden.length === 1 && hidden[0][2] === 1;
  box.append(el('p', 'soft', 'No ' + shownKinds(' or ') + ' coming up right now, but there ' + (single ? 'is ' : 'are ') + hidden.map(([, word, n]) => plural(n, word)).join(' and ') + '.'),
    button('Show ' + hidden.map(([, word]) => word + 's').join(' and '), () => { hidden.forEach(([p]) => { state.shown[p] = true; }); draw(); }, 'showHidden'));
}

/* ---------- List ---------- */
function drawList(box, days) {
  const today = dayNumber(Date.now()), monday = today - (today + 3) % 7;
  const between = (a, b) => [...days].filter(([n]) => n >= a && n <= b);
  const addDays = (parent, list) => list.forEach(([n, games]) => parent.append(el('h3', '', dayName(n)), ...games.map(gameCard)));
  let near = 0;
  [['This week', 0, 4], ['This weekend', 5, 6], ['Next week', 7, 11], ['Next weekend', 12, 13]].forEach(([name, a, b]) => {
    const from = Math.max(today, monday + a), to = monday + b;
    if (from > to) return;
    const list = between(from, to), head = el('h2', 'group', name);
    head.append(el('span', 'soft', range(from, to)));
    box.append(head);
    if (list.length) addDays(box, list); else box.append(el('p', 'soft', nothingText()));
    near += list.length;
  });
  const later = between(monday + 14, Infinity);
  if (!later.length) return;
  const more = el('details', 'later');
  more.append(el('summary', '', 'Later (' + new Set(later.flatMap(([, games]) => games)).size + ')'));
  more.open = state.laterOpen === null ? !near : state.laterOpen;
  more.ontoggle = () => { state.laterOpen = more.open; };
  addDays(more, later);
  box.append(more);
}

/* ---------- Month ---------- */
function drawMonths(box, days) {
  const today = dayNumber(Date.now()), now = monthOf(today);
  if (state.month === null || state.month < now) state.month = now;
  const month = state.month, last = Math.max(month, now + 1, ...[...days.keys()].map(monthOf));
  const go = (m, day) => () => { state.month = m; state.day = day; draw(); };
  const nav = [button('Today', go(now, today), 'monthToday'), button('‹', go(month - 1, null), 'monthBack'), button('›', go(month + 1, null), 'monthNext')];
  nav[1].disabled = month <= now;
  nav[2].disabled = month >= last;
  nav[1].setAttribute('aria-label', 'Previous month');
  nav[2].setAttribute('aria-label', 'Next month');
  // Near the end of a month most of it is over, so show what is left and the next month under it.
  const weekStart = today - (today + 4) % 7, ending = month === now && monthStart(now + 1) - weekStart <= 14;
  drawMonth(box, days, month, today, nav, ending ? weekStart : 0);
  if (ending) drawMonth(box, days, month + 1, today, [], 0);
  box.append(colorKey());
}
/** Which color is which family. Bigger screens always show the filters, which already say it. */
function colorKey() {
  const key = el('div', 'key');
  key.append(...families().map(f => { const e = el('span', '', f); e.prepend(familyDot(f)); return e; }));
  return key;
}
function drawMonth(box, days, month, today, nav, from) {
  const first = monthStart(month), end = monthStart(month + 1) - 1;
  const head = el('div', 'monthHead'), cal = el('div', 'cal'), names = el('div', 'week');
  head.append(el('h2', '', formatDay(first, { month: 'long', year: 'numeric' })), ...nav);
  names.append(...['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(d => el('div', 'weekday', d)));
  cal.append(names);
  for (let sunday = Math.max(first - (first + 4) % 7, from); sunday <= end; sunday += 7) {
    const week = el('div', 'week');
    for (let n = sunday; n < sunday + 7; n++) week.append(n < first || n > end ? blankDay() : dayCell(n, days.get(n) || [], today));
    cal.append(week);
    if (state.day >= Math.max(sunday, first) && state.day <= Math.min(sunday + 6, end)) cal.append(openDay(state.day, days.get(state.day) || []));
  }
  box.append(head, cal);
}
function blankDay() { const e = el('div', 'day blank'); e.setAttribute('aria-hidden', 'true'); return e; }
function dayCell(n, games, today) {
  const cell = button('', () => { state.day = state.day === n ? null : n; draw(); }, 'day-' + n);
  cell.className = 'day' + (n === today ? ' today' : '');
  cell.disabled = n < today;
  cell.setAttribute('aria-expanded', n === state.day);
  cell.setAttribute('aria-label', dayName(n) + ', ' + (games.length ? plural(games.length, 'thing') + ' scheduled' : 'nothing scheduled'));
  const mark = g => (g.p === 1 ? 'practice' : ''), dots = el('span', 'dots'), names = el('span', 'names');
  const dotRoom = games.length > 6 ? 5 : 6, nameRoom = games.length > 4 ? 3 : 4;
  games.slice(0, dotRoom).forEach(g => dots.append(paint(el('i', mark(g)), g.k.map(kid))));
  if (games.length > dotRoom) dots.append(el('b', '', '+' + (games.length - dotRoom)));
  games.slice(0, nameRoom).forEach(g => {
    const time = g.d ? '' : clock(g.s).replace(/:00|\s[AP]M/g, '') + ' ';
    names.append(paint(el('span', mark(g), time + g.k.map(id => kid(id).name).join(', ')), g.k.map(kid)));
  });
  if (games.length > nameRoom) names.append(el('em', '', '+' + (games.length - nameRoom) + ' more'));
  cell.append(el('span', 'num', formatDay(n, { day: 'numeric' })), dots, names);
  return cell;
}
function openDay(n, games) {
  const panel = el('div', 'open'), list = el('div', 'games');
  list.append(...(games.length ? games.map(gameCard) : [el('p', 'soft', nothingText())]));
  panel.append(el('h3', '', dayName(n)), list);
  return panel;
}

/* ---------- Adding, editing and removing ---------- */
function drawAdded() {
  const { kids, teams, ones } = state.data, box = $('added');
  $('familyNames').replaceChildren(...families().map(f => new Option(f)));
  $('newKid').hidden = $('kid').value !== '+';
  box.replaceChildren();
  if (!kids.length) box.append(el('p', 'soft', 'Nothing yet.'));
  kids.forEach(k => {
    const mine = teams.filter(t => t.kid === k.id), events = ones.filter(o => o.kid === k.id);
    box.append(el('h3', '', k.name + ' ' + k.family));
    mine.forEach(t => box.append(addedItem([t.title, t.sub, t.status], !t.ok, ['removeItem', ['team', t.id]], () => startEdit('team', t))));
    events.forEach(o => box.append(addedItem([o.title, dayName(dayNumber(o.s)) + (o.d ? '' : ', ' + clock(o.s))], false, ['removeItem', ['one', o.id]], () => startEdit('one', o))));
    if (!mine.length && !events.length) box.append(addedItem(['Nothing added yet'], false, ['removeKid', [k.id]]));
  });
}
function addedItem([title, ...lines], bad, [fn, args], onEdit) {
  const item = el('div', 'item'), info = el('div'), buttons = el('div', 'buttons'), label = onEdit ? 'Remove' : 'Remove kid';
  info.append(el('div', '', title), ...lines.filter(Boolean).map((text, i) => el('div', bad && i === lines.length - 1 ? 'bad' : 'soft', text)));
  const remove = button(label, async () => {
    if (remove.textContent === label) {
      remove.textContent = 'Tap again';
      setTimeout(() => { remove.textContent = label; }, 4000);
      return;
    }
    if (await save(fn, args, 'Removing...')) { if (state.editing) resetForms(); draw(); say('Removed.'); }
  });
  if (onEdit) buttons.append(button('Edit', onEdit));
  buttons.append(remove);
  item.append(info, buttons);
  return item;
}
/** Every change answers with the whole updated page. */
async function save(fn, args, waiting) {
  const data = await call(fn, args, waiting);
  if (data) setData(data);
  return data;
}
function setMode(team) {
  $('teamForm').hidden = !team;
  $('eventForm').hidden = team;
  $('modeTeam').setAttribute('aria-pressed', team);
  $('modeEvent').setAttribute('aria-pressed', !team);
}
function clearPreview() { $('preview').replaceChildren(); $('addTeam').hidden = true; }
function resetForms() {
  state.editing = null;
  ['kid', 'link', 'sport', 'otherSport', 'what', 'date', 'start', 'end', 'where'].forEach(id => { $(id).value = ''; });
  $('allDay').checked = false;
  $('times').hidden = false;
  $('editing').hidden = $('otherSport').hidden = $('newKid').hidden = true;
  $('modes').hidden = $('linkPart').hidden = false;
  $('previewTeam').textContent = 'Preview';
  $('saveEvent').textContent = 'Add event';
  clearPreview();
}
function startEdit(kind, o) {
  resetForms();
  state.editing = { kind, id: o.id };
  $('editing').hidden = false;
  $('editingTitle').textContent = 'Editing: ' + o.title;
  $('modes').hidden = true;
  $('kid').value = o.kid;
  setMode(kind === 'team');
  if (kind === 'team') {
    $('linkPart').hidden = true;
    $('previewTeam').textContent = 'Save changes';
    $('sport').value = o.title;
    if (!$('sport').value || o.title === 'Other') { $('sport').value = 'Other'; $('otherSport').value = o.title; $('otherSport').hidden = false; }
  } else {
    $('saveEvent').textContent = 'Save changes';
    $('what').value = o.title;
    $('where').value = o.w;
    $('date').value = isoDate(o.s);
    $('allDay').checked = $('times').hidden = !!o.d;
    if (!o.d) { $('start').value = clock24(o.s); $('end').value = o.e ? clock24(o.e) : ''; }
  }
  sayTop('');
}
function pickedKid() {
  const id = $('kid').value;
  if (id && id !== '+') return id;
  sayTop('Pick a kid first.', true);
  return '';
}
/** The link, kid and sport as the script wants them, or null after saying what is missing. */
function teamValues() {
  const id = pickedKid();
  if (!id) return null;
  let sport = $('sport').value;
  if (sport === 'Other') { sport = $('otherSport').value.trim(); sport = sport.charAt(0).toUpperCase() + sport.slice(1); }
  if (sport && (state.editing || $('link').value.trim())) return [$('link').value, id, sport];
  sayTop(state.editing ? 'Pick the sport.' : 'Paste the link and pick the sport.', true);
  return null;
}
/** Start time and length in minutes, or an error to show. */
function eventTime() {
  const start = $('start'), end = $('end');
  if ($('allDay').checked) return { time: '', mins: 0 };
  if (start.validity.badInput || end.validity.badInput) return { error: 'Finish the time, including AM or PM.' };
  if (!start.value) return { error: 'Pick a start time, or check All day.' };
  if (!end.value) return { time: start.value, mins: 0 };
  const minutes = v => v.slice(0, 2) * 60 + +v.slice(3), mins = minutes(end.value) - minutes(start.value);
  if (mins <= 0) return { error: 'The end time has to be after the start. Check AM and PM.' };
  if (mins > 720) return { error: 'That is more than 12 hours. Check AM and PM, or use All day.' };
  return { time: start.value, mins };
}
async function previewOrSaveTeam() {
  clearPreview();
  const values = teamValues();
  if (!values) return;
  if (state.editing) {
    if (await save('editTeam', [state.editing.id, values[1], values[2]], 'Saving...')) { resetForms(); draw(); sayTop('Changes saved.'); }
    return;
  }
  const p = await call('previewTeam', values, 'Reading the schedule...');
  if (!p) return;
  const box = $('preview');
  box.append(el('p', '', p.app + (p.name ? ' · ' + p.name : '') + ': ' + p.summary + '.'));
  if (p.repeats) box.append(el('p', 'warn', 'This schedule has repeating events, and only the first date of each will show. Compare it with the team app after you add it.'));
  if (!p.samples.length) box.append(el('p', 'soft', 'If the season is not posted yet, add it anyway. Events will appear on their own.'));
  p.samples.forEach(g => {
    g.first = dayNumber(g.s);
    g.last = g.d && g.e ? dayNumber(g.e - 1) : g.first;
    box.append(el('div', 'soft', dayName(g.first)), gameCard(g));
  });
  $('addTeam').hidden = false;
}
async function addTeam() {
  const values = teamValues();
  if (!values || !await save('addTeam', values, 'Adding...')) return;
  resetForms();
  draw();
  sayTop('Added. Any schedule changes will show up on their own.');
}
async function saveEvent() {
  const id = pickedKid();
  if (!id) return;
  const when = $('what').value.trim() && $('date').value ? eventTime() : { error: 'Enter what it is and the date.' };
  if (when.error) { sayTop(when.error, true); return; }
  const editing = state.editing;
  const event = { id: editing ? editing.id : '', kid: id, what: $('what').value, date: $('date').value, time: when.time, mins: when.mins, where: $('where').value };
  if (!await save('addEvent', [event], editing ? 'Saving...' : 'Adding...')) return;
  resetForms();
  setMode(false);
  draw();
  sayTop(editing ? 'Changes saved.' : 'Event added.');
}
async function saveKid() {
  const out = await call('addKid', [$('kidNames').value, $('kidFamily').value], 'Saving...');
  if (!out) return;
  setData(out.page);
  $('kidNames').value = $('kidFamily').value = '';
  draw();
  $('kid').value = out.kid;
  $('newKid').hidden = true;
  say('Saved.');
}

/* ---------- Start ---------- */
async function open(code) {
  state.code = code;
  const data = await call('getPage', [], 'Loading...');
  if (!data) { if (!state.loadedAt) $('gate').hidden = false; return; }
  setData(data);
  state.loadedAt = Date.now();
  remember('fg', code);
  draw();
}
function setLayout(layout) { state.layout = layout; remember('fg-view', layout); draw(); }

$('gate').onsubmit = e => { e.preventDefault(); open($('code').value); };
$('screenButton').onclick = () => { if (state.editing) resetForms(); state.adding = !state.adding; draw(); sayTop(''); };
$('showMonth').onclick = () => setLayout('month');
$('showList').onclick = () => setLayout('list');
$('filterBar').onclick = () => { state.filtersOpen = !state.filtersOpen; draw(); };
$('who').onchange = draw;
$('kid').onchange = () => { clearPreview(); $('newKid').hidden = $('kid').value !== '+'; };
$('link').oninput = $('otherSport').oninput = clearPreview;
$('sport').onchange = () => { clearPreview(); $('otherSport').hidden = $('sport').value !== 'Other'; };
$('modeTeam').onclick = () => setMode(true);
$('modeEvent').onclick = () => setMode(false);
$('allDay').onchange = () => { $('times').hidden = $('allDay').checked; };
$('cancelEdit').onclick = () => { resetForms(); say(''); };
$('previewTeam').onclick = previewOrSaveTeam;
$('addTeam').onclick = addTeam;
$('saveEvent').onclick = saveEvent;
$('saveKid').onclick = saveKid;
// Coming back to the page after a while brings it up to date.
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && state.loadedAt && !state.adding && Date.now() - state.loadedAt > 10 * 60000) open(state.code);
});

if (recall('fg')) open(recall('fg')); else $('gate').hidden = false;
