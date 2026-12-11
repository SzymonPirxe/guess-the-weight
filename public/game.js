import { openWeightReveal } from './reveal.js';

const el = id => document.getElementById(id);
const format = new Intl.NumberFormat('en-US', {maximumFractionDigits: 2});
const mass = grams => format.format(grams) + ' g';
const pct = value => format.format(value) + '%';
const ordinals = new Intl.PluralRules('en-US', {type: 'ordinal'});
const ordinalSuffix = {one: 'st', two: 'nd', few: 'rd', other: 'th'};
let round;
let result;
let rankingRequest = 0;

async function api(path, payload) {
  const options = payload === undefined ? {} : {
    method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(payload)
  };
  let response;
  try { response = await fetch('./api/' + path, options); }
  catch { throw new Error('Could not connect to the game. Please try again.'); }
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Something went wrong. Please try again.');
  return data;
}


function appendRow(body, values, player = false) {
  const row = body.insertRow();
  if (player) row.className = 'player';
  for (const value of values) row.insertCell().textContent = value;
}
function focusResult() {
  const panel = el('result-panel');
  const top = panel.getBoundingClientRect().top;
  if (top < 12 || top > window.innerHeight * 0.35) {
    panel.scrollIntoView({block: 'start', behavior: 'instant'});
  }
  el('result-title').focus({preventScroll: true});
}
function roundVerdict(ahead, behind, ties) {
  const margin = rival => {
    const gap = Math.abs(rival.gap);
    return gap < 0.005 ? 'less than 0.01 g' : mass(gap);
  };
  if (ties.length) {
    const names = new Intl.ListFormat('en-US').format(ties.map(rival => rival.name));
    return `You and ${names} were equally close to the actual weight. It’s a tie!`;
  }
  if (ahead && behind) {
    return `You outsmarted ${behind.name} by ${margin(behind)}! ${ahead.name} was ${margin(ahead)} closer than you.`;
  }
  if (ahead) {
    return `Well, that was way off! Even ${ahead.name} was ${margin(ahead)} closer than you.`;
  }
  if (behind) {
    return `You outsmarted every AI this round! ${behind.name} came closest, and you still beat it by ${margin(behind)}. Are you secretly an LLM?`;
  }
  return '';
}
function showResult() {
  el('guess-panel').hidden = true;
  el('result-panel').hidden = false;
  el('reference').textContent = mass(result.referenceGrams);
  el('reference-source').textContent = result.referenceSource;
  const player = result.comparison.find(entry => entry.isPlayer);
  const playerError = Math.abs(player.grams - result.referenceGrams);
  // Decimal guesses equally far above and below the reference can differ by a rounding bit.
  const tolerance = 2 * Number.EPSILON * Math.max(player.grams, result.referenceGrams);
  const rivals = result.comparison.filter(entry => !entry.isPlayer).map(entry => ({
    name: entry.name, gap: Math.abs(entry.grams - result.referenceGrams) - playerError
  }));
  // The comparison is already ranked from smallest to largest error.
  const ahead = rivals.filter(rival => rival.gap < -tolerance);
  const behind = rivals.find(rival => rival.gap > tolerance);
  const ties = rivals.filter(rival => Math.abs(rival.gap) <= tolerance);
  const place = ahead.length + 1;
  el('placement').textContent = place + ordinalSuffix[ordinals.select(place)];
  el('field-size').textContent = 'of ' + result.comparison.length + (ties.length ? ' (tie)' : '');
  el('player-error').textContent = pct(player.errorPct);
  el('round-verdict').textContent = roundVerdict(ahead.at(-1), behind, ties);
  el('comparison').replaceChildren();
  for (const entry of result.comparison) {
    appendRow(el('comparison'), [entry.name, mass(entry.grams), pct(entry.errorPct)], entry.isPlayer);
  }
  el('example-note').hidden = !result.examples;
  el('join').hidden = false;
  el('nickname-form').hidden = true;
  el('nickname-form').reset();
  el('save-error').textContent = '';
  el('saved').hidden = true;
  focusResult();
}
function enteredNumber() {
  const raw = el('amount').value.trim();
  if (!/^(?:\d+(?:[.,]\d*)?|[.,]\d+)$/u.test(raw)) return NaN;
  return Number(raw.replace(',', '.'));
}
el('guess-form').addEventListener('submit', async event => {
  event.preventDefault();
  const grams = enteredNumber();
  el('guess-error').textContent = '';
  if (!Number.isFinite(grams) || grams <= 0 || grams > 1e9) {
    el('guess-error').textContent = grams > 1e9
      ? 'Enter a weight of up to 1,000,000,000 grams.'
      : 'Enter a positive weight in grams, such as 12.5.';
    el('amount').focus();
    return;
  }
  const button = event.currentTarget.querySelector('button');
  button.disabled = true;
  try {
    result = await api('guess', {roundId: round.id, grams});
    openWeightReveal(result, round.name, showResult);
  } catch (error) { el('guess-error').textContent = error.message; }
  finally { button.disabled = false; }
});
el('watch-reveal').addEventListener('click', () => {
  openWeightReveal(result, round.name, focusResult);
});
el('join').addEventListener('click', () => {
  el('join').hidden = true;
  el('nickname-form').hidden = false;
  el('nickname').focus();
});
el('nickname-form').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('button');
  button.disabled = true;
  el('replay').disabled = true;
  el('save-error').textContent = '';
  try {
    const saved = await api('scores', {attemptId: result.attemptId, nickname: el('nickname').value.trim()});
    form.hidden = true;
    el('saved').textContent = saved.nickname + ' · Your best rank is #' + saved.rank + '.';
    el('saved').hidden = false;
    openRanking(saved.scores);
  } catch (error) { el('save-error').textContent = error.message; }
  finally { button.disabled = false; el('replay').disabled = false; }
});

async function openRanking(knownScores) {
  const request = ++rankingRequest;
  const dialog = el('ranking');
  if (!dialog.open) dialog.showModal();
  el('ranking-table').hidden = true;
  el('ranking-status').textContent = 'Loading leaderboard…';
  try {
    const entries = knownScores ?? (await api('scores')).scores;
    if (request !== rankingRequest) return;
    el('rankings').replaceChildren();
    el('ranking-status').textContent = entries.length ? '' : 'No scores yet. Play a round to add yours.';
    let place = 0;
    entries.forEach((entry, index) => {
      if (!index || entry.errorPct !== entries[index - 1].errorPct) place = index + 1;
      appendRow(el('rankings'), [place + '. ' + entry.nickname, mass(entry.grams), pct(entry.errorPct)]);
    });
    el('ranking-table').hidden = !entries.length;
  } catch (error) { if (request === rankingRequest) el('ranking-status').textContent = error.message; }
}
el('open-ranking').addEventListener('click', () => openRanking());
el('close-ranking').addEventListener('click', () => el('ranking').close());
el('replay').addEventListener('click', () => {
  result = null;
  el('guess-form').reset();
  el('result-panel').hidden = true;
  el('guess-panel').hidden = false;
  el('amount').focus();
});
try {
  round = await api('round');
  el('object-name').textContent = round.name;
  const photo = el('photo');
  photo.alt = round.photoAlt || round.name;
  photo.src = round.photoUrl;
  try { await photo.decode(); }
  catch { throw new Error('Could not load the object photo. Refresh the page to try again.'); }
  el('load-status').hidden = true;
  el('game').hidden = false;
} catch (error) { el('load-status').textContent = error.message; }
