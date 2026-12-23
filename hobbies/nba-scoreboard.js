const $ = id => document.getElementById(id);
const endpoint = 'https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard';
const zone = 'America/New_York';
const dateKey = new Intl.DateTimeFormat('sv-SE', { timeZone: zone });
const format = (date, options) => date.toLocaleString('en-US', { timeZone: zone, ...options });
const time = date => format(date, { hour: 'numeric', minute: '2-digit' });
const aliases = { GS: 'GSW', NY: 'NYK', NO: 'NOP', SA: 'SAS', WSH: 'WAS', UTAH: 'UTA', PHO: 'PHX', BRK: 'BKN' };
let today = dateKey.format(new Date());
let day = today;
let request, timer, updated;
let games = [];

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  return node;
}

// Shift calendar days at UTC noon so DST never skips or repeats a date.
function shift(offset) {
  const date = new Date(day + 'T12:00:00Z');
  date.setUTCDate(date.getUTCDate() + offset);
  return date;
}

function calendar() {
  $('days').replaceChildren();
  for (let i = -2; i <= 2; i++) {
    const date = shift(i);
    const key = dateKey.format(date);
    const button = element('button');
    button.append(key === today ? 'Today' : format(date, { weekday: 'short' }),
      element('strong', format(date, { month: 'short', day: 'numeric' })));
    button.setAttribute('aria-label', format(date, { dateStyle: 'full' }));
    if (!i) button.setAttribute('aria-current', 'date');
    button.onclick = () => select(key);
    $('days').append(button);
  }
  $('today').hidden = day === today;
}

function team(side) {
  const code = side.team.abbreviation;
  const name = side.team.name || side.team.displayName;
  const badge = element('div', null, 'team');
  const img = element('img');
  img.alt = '';
  img.onerror = () => img.replaceWith(element('b', code, 'fallback'));
  img.src = '../graphs/team-logos/' + encodeURIComponent(aliases[code] || code).toLowerCase() + '.svg';
  const record = side.records?.find(r => r.type === 'total')?.summary;
  badge.append(img, element('strong', name), element('small', [side.homeAway, record].filter(Boolean).join(' · ')));
  return badge;
}

function breakdown(sides) {
  const table = element('table');
  table.setAttribute('aria-label', 'Scores by period');
  const count = Math.max(4, ...sides.map(side => side.linescores?.length || 0));
  const row = table.insertRow();
  row.append(element('th', 'Team'));
  for (let i = 1; i <= count; i++) row.append(element('th', i <= 4 ? 'Q' + i : 'OT' + (i - 4)));
  row.append(element('th', 'T'));
  for (const side of sides) {
    const line = table.insertRow();
    line.append(element('th', side.team.abbreviation));
    for (let i = 0; i < count; i++) line.append(element('td', side.linescores?.[i]?.value ?? '–'));
    line.append(element('td', side.score ?? '–'));
  }
  return table;
}

function gameClock({ type, period, displayClock }) {
  if (type.name !== 'STATUS_IN_PROGRESS' || !period || !displayClock) {
    return type.shortDetail || type.description;
  }
  const quarter = period <= 4 ? 'Q' + period : 'OT' + (period - 4);
  return quarter + ' · ' + displayClock + ' left';
}

function card(event) {
  const game = event.competitions[0];
  const away = game.competitors.find(c => c.homeAway === 'away');
  const home = game.competitors.find(c => c.homeAway === 'home');
  const status = event.status.type;
  const live = status.state === 'in';
  const started = live || status.completed;
  const tip = time(new Date(event.date));
  const details = element('details', null, live ? 'active' : '');
  details.id = 'game-' + event.id;
  const summary = element('summary');
  const top = element('div', null, 'top');
  const stage = game.notes?.[0]?.headline || event.season?.slug?.replaceAll('-', ' ') || 'NBA';
  top.append(element('span', stage), element('span', live ? gameClock(event.status) : tip + ' ET'));
  const matchup = element('div', null, 'matchup');
  const center = element('div', null, 'center');
  if (started) {
    const score = element('div', null, 'score');
    for (const side of [away, home]) {
      const leader = Number(side.score) > Number(side === away ? home.score : away.score);
      score.append(element('b', side.score ?? '–', leader ? 'leader' : ''));
    }
    center.append(score, element('small', live ? '● Live' : status.shortDetail || 'Final'));
  } else {
    center.append(element('b', 'VS'), element('small', status.description));
  }
  matchup.append(team(away), center, team(home));
  summary.append(top, matchup);
  const extra = element('div', null, 'extra');
  if (started) extra.append(breakdown([away, home]));
  const link = element('a', 'Game details ↗');
  link.href = 'https://www.espn.com/nba/game/_/gameId/' + encodeURIComponent(event.id);
  link.target = '_blank';
  link.rel = 'noopener';
  extra.append(element('div', game.venue?.fullName), link);
  details.append(summary, extra);
  return details;
}

function render() {
  const open = new Set([...document.querySelectorAll('details[open]')].map(node => node.id));
  const focused = document.activeElement.closest('details')?.id;
  const cards = games.map(card);
  for (const node of cards) node.open = open.has(node.id);
  $('games').replaceChildren(...cards);
  if (focused) $(focused)?.querySelector('summary').focus({ preventScroll: true });
  if (!cards.length) $('games').append(element('p', 'No games scheduled', 'empty'));
  const live = games.filter(g => g.status.type.state === 'in').length;
  $('live').textContent = live ? '● ' + live + ' LIVE' : '';
}

function select(key) {
  day = key;
  games = [];
  updated = null;
  $('games').replaceChildren();
  $('live').textContent = '';
  calendar();
  load();
}

async function load() {
  clearTimeout(timer);
  request?.abort();
  const controller = request = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  $('refresh').disabled = true;
  if (!updated) $('stamp').textContent = 'Loading scores…';
  let delay = 60000;
  try {
    const response = await fetch(endpoint + '?dates=' + day.replaceAll('-', ''), { signal: controller.signal, cache: 'no-store' });
    if (!response.ok) throw new Error('Scoreboard unavailable');
    const data = await response.json();
    if (controller !== request) return;
    if (!Array.isArray(data.events)) throw new Error('Invalid schedule');
    games = data.events.filter(g => g.competitions?.[0]?.competitors?.length === 2 && g.status?.type);
    games.sort((a, b) => Number(b.status.type.state === 'in') - Number(a.status.type.state === 'in'));
    render();
    updated = time(new Date());
    $('stamp').textContent = games.length + (games.length === 1 ? ' game' : ' games') + ' · Updated ' + updated + ' ET';
    delay = games.some(g => g.status.type.state === 'in') ? 12000 : day === today ? 60000 : 300000;
  } catch {
    if (controller !== request) return;
    $('live').textContent = '';
    $('stamp').textContent = updated ? 'Refresh failed · Last update ' + updated + ' ET' : 'Scores unavailable';
    if (!updated) {
      const retry = element('button', 'Try again', 'retry');
      retry.onclick = load;
      $('games').replaceChildren(retry);
    }
  } finally {
    clearTimeout(timeout);
    if (controller === request) {
      $('refresh').disabled = false;
      if (!document.hidden) timer = setTimeout(refresh, delay);
    }
  }
}

function refresh() {
  const current = dateKey.format(new Date());
  if (today !== current) {
    const follow = day === today && !games.some(g => g.status.type.state === 'in');
    today = current;
    if (follow) return select(today);
    calendar();
  }
  load();
}

$('prev').onclick = () => select(dateKey.format(shift(-1)));
$('next').onclick = () => select(dateKey.format(shift(1)));
$('today').onclick = () => select(today);
$('refresh').onclick = refresh;
document.addEventListener('visibilitychange', () => document.hidden ? clearTimeout(timer) : refresh());
select(today);
