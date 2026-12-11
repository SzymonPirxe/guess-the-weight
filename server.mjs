import { createServer } from 'node:http';
import { readFileSync, createReadStream, statSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { openGameDatabase } from './database.mjs';
import { loadRound } from './weight-source.mjs';

const local = path => fileURLToPath(new URL(path, import.meta.url));
const config = JSON.parse(readFileSync(local('./data/round.json'), 'utf8'));
const round = await loadRound(config);
const db = openGameDatabase(process.env.WEIGHT_DB || local('./data/scores.sqlite'), round.id, config.id);
const activeSet = db.prepare(`SELECT id, week_start FROM model_sets
  WHERE round_id = ? AND (week_start IS NULL OR week_start <= date('now', 'localtime'))
    AND EXISTS (SELECT 1 FROM model_estimates WHERE set_id = model_sets.id)
  ORDER BY week_start DESC LIMIT 1`);
const modelEstimates = db.prepare(`SELECT model_name AS name, model_version AS version, grams
  FROM model_estimates WHERE set_id = ? ORDER BY rowid`);
const top = db.prepare(`SELECT nickname, grams, error_pct AS errorPct
  FROM personal_bests WHERE round_id = ? AND personal_order = 1
  ORDER BY error_pct, submitted_at, attempt LIMIT 5`);
const getScore = db.prepare('SELECT * FROM scores WHERE attempt = ? AND round_id = ?');
const insert = db.prepare(`INSERT INTO scores (attempt, round_id, nickname, grams, error_pct, submitted_at, model_set_id)
  VALUES (?, ?, ?, ?, ?, ?, ?)`);
const place = db.prepare(`SELECT 1 + COUNT(*) AS rank FROM personal_bests
  WHERE round_id = ? AND personal_order = 1 AND error_pct <
    (SELECT MIN(error_pct) FROM scores WHERE round_id = ? AND nickname = ?)`);
const attempts = new Map();
const lifetime = 2 * 60 * 60 * 1000;
setInterval(() => {
  for (const [id, attempt] of attempts) {
    if (Date.now() - attempt.time > lifetime) attempts.delete(id);
  }
}, 60_000).unref();

const files = new Map(Object.entries({
  '/': 'text/html; charset=utf-8', '/index.html': 'text/html; charset=utf-8',
  '/game.css': 'text/css', '/game.js': 'text/javascript', '/reveal.js': 'text/javascript',
  '/assets/scissors.png': 'image/png'
}));

function json(res, status, value) {
  res.writeHead(status, {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store'});
  res.end(JSON.stringify(value));
}

async function body(req) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') {
    throw new Error('Expected JSON.');
  }
  const chunks = [];
  let bytes = 0;
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > 2048) throw new Error('Request too large.');
    chunks.push(chunk);
  }
  const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Invalid data.');
  return parsed;
}

const errorPct = grams => Math.abs(grams - round.referenceGrams) / round.referenceGrams * 100;
async function handle(req, res) {
  const path = new URL(req.url, 'http://localhost').pathname;
  if (req.method === 'GET' && path === '/api/round') {
    const {id, name, photoUrl, photoAlt} = round;
    return json(res, 200, {id, name, photoUrl, photoAlt});
  }
  if (req.method === 'GET' && path === '/api/scores') {
    return json(res, 200, {scores: top.all(round.id)});
  }
  if (req.method === 'POST' && ['/api/guess', '/api/scores'].includes(path)) {
    let data;
    try { data = await body(req); }
    catch { return json(res, 400, {error: 'Could not read the submitted data.'}); }
    if (path === '/api/guess') {
      if (data.roundId !== round.id) return json(res, 409, {error: 'The round has changed. Refresh the page to play.'});
      if (!Number.isFinite(data.grams) || data.grams <= 0 || data.grams > 1e9) {
        return json(res, 400, {error: 'Enter a positive weight of up to 1,000,000,000 grams.'});
      }
      const attemptId = randomUUID();
      const user = {isPlayer: true, name: 'You', grams: data.grams, errorPct: errorPct(data.grams)};
      const set = activeSet.get(round.id);
      if (!set) return json(res, 503, {error: 'No model estimates are available for this round.'});
      const estimates = modelEstimates.all(set.id).map(m => ({...m, errorPct: errorPct(m.grams)}));
      attempts.set(attemptId, {grams: data.grams, modelSetId: set.id, time: Date.now()});
      const comparison = [user, ...estimates].sort((a, b) => a.errorPct - b.errorPct);
      return json(res, 200, {attemptId, referenceGrams: round.referenceGrams, referenceSource: round.referenceSource,
        examples: set.week_start === null, comparison});
    }
    const nickname = typeof data.nickname === 'string' ? data.nickname.trim() : '';
    if (!nickname || [...nickname].length > 24 || /[\u0000-\u001f\u007f]/u.test(nickname)) {
      return json(res, 400, {error: 'Enter a nickname between 1 and 24 characters.'});
    }
    if (typeof data.attemptId !== 'string') return json(res, 400, {error: 'No guess was submitted for this round.'});
    let score = getScore.get(data.attemptId, round.id);
    if (!score) {
      const attempt = attempts.get(data.attemptId);
      if (!attempt || Date.now() - attempt.time > lifetime) {
        return json(res, 410, {error: 'This attempt has expired. Play again to submit a new guess.'});
      }
      insert.run(data.attemptId, round.id, nickname, attempt.grams, errorPct(attempt.grams), Date.now(), attempt.modelSetId);
      attempts.delete(data.attemptId);
      score = getScore.get(data.attemptId, round.id);
    }
    return json(res, 200, {nickname: score.nickname, rank: place.get(round.id, round.id, score.nickname).rank,
      scores: top.all(round.id)});
  }
  if (files.has(path) && ['GET', 'HEAD'].includes(req.method)) {
    const file = local('./public' + (path === '/' ? '/index.html' : path));
    const size = statSync(file).size;
    res.writeHead(200, {'Content-Type': files.get(path), 'Content-Length': size, 'X-Content-Type-Options': 'nosniff'});
    if (req.method === 'HEAD') return res.end();
    return createReadStream(file).on('error', () => res.destroy()).pipe(res);
  }
  json(res, 404, {error: 'Resource not found.'});
}

const addresses = ['127.0.0.1'];
if (process.argv.includes('--lan')) {
  for (const [name, entries] of Object.entries(networkInterfaces())) {
    if (!/^(wi-?fi|wlan|ethernet|eth\d|en\d|enp|wlp)/i.test(name)) continue;
    for (const entry of entries || []) {
      if (entry.family === 'IPv4' && !entry.internal) addresses.push(entry.address);
    }
  }
}
const port = Number(process.env.PORT || 4173);
for (const address of new Set(addresses)) {
  const server = createServer((req, res) => handle(req, res).catch(err => {
    console.error(err.message);
    if (res.headersSent) res.destroy(); else json(res, 500, {error: 'Server error. Please try again.'});
  }));
  server.on('error', err => {console.error(address, err.message); process.exitCode = 1;});
  server.listen(port, address, () => console.log(`http://${address}:${server.address().port}/`));
}
