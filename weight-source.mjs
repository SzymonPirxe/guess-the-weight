import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

function measurementKey(measurement) {
  const {deviceId, id} = measurement ?? {};
  if (typeof deviceId !== 'string' || !/^[\w-][\w.-]*$/u.test(deviceId)) {
    throw new Error('Przypisz identyfikator urządzenia do rundy (measurement.deviceId).');
  }
  if (typeof id !== 'string' || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/iu.test(id)) {
    throw new Error('Przypisz UUID wybranego pomiaru do rundy (measurement.id).');
  }
  return deviceId + '/physical-properties/weight/weight_' + id + '.json';
}

async function readMeasurement(root, key, token) {
  if (!root.startsWith('gs://')) return readFile(join(root, key), 'utf8');

  const [bucket, ...prefix] = root.slice(5).replace(/\/+$/u, '').split('/');
  if (!bucket) throw new Error('Brakuje nazwy bucketu w WEIGHT_SOURCE.');
  const objectName = [...prefix, key].join('/');
  const url = 'https://storage.googleapis.com/storage/v1/b/' + encodeURIComponent(bucket)
    + '/o/' + encodeURIComponent(objectName) + '?alt=media';
  const response = await fetch(url, {
    headers: token ? {Authorization: 'Bearer ' + token} : {},
    redirect: 'error',
    signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) throw new Error('Odczyt pomiaru z GCS zakończony kodem HTTP ' + response.status + '.');
  return response.text();
}

function field(record, path, label) {
  if (!Array.isArray(path) || !path.every(key => typeof key === 'string')) {
    throw new Error('Uzupełnij measurement.' + label + ' zgodnie z formatem pliku z wagi.');
  }
  for (const key of path) {
    if (record === null || typeof record !== 'object' || !Object.hasOwn(record, key)) {
      throw new Error('Brak pola pomiaru: ' + path.join('.'));
    }
    record = record[key];
  }
  return record;
}

function measuredGrams(document, measurement) {
  const raw = field(document, measurement.valuePath, 'valuePath');
  const unit = measurement.unitPath === undefined
    ? measurement.unit : field(document, measurement.unitPath, 'unitPath');
  const scale = new Map([['mg', 0.001], ['g', 1], ['kg', 1000]]);
  if (!scale.has(unit)) throw new Error('Pomiar wymaga potwierdzonej jednostki mg, g lub kg.');
  const value = typeof raw === 'string' && /^\d+(?:[.,]\d+)?$/u.test(raw.trim())
    ? Number(raw.trim().replace(',', '.')) : raw;
  if (!Number.isFinite(value) || value <= 0) throw new Error('Pomiar musi zawierać dodatnią liczbę.');
  const grams = value * scale.get(unit);
  if (!Number.isFinite(grams) || grams <= 0) throw new Error('Masa w gramach poza zakresem.');
  return grams;
}

export async function loadRound(config, env = process.env) {
  if (!env.WEIGHT_SOURCE) return config;
  const key = measurementKey(config.measurement);
  const raw = await readMeasurement(env.WEIGHT_SOURCE, key, env.GCS_ACCESS_TOKEN);
  let document;
  try { document = JSON.parse(raw.replace(/^\uFEFF/u, '')); }
  catch { throw new Error('Plik pomiaru nie zawiera poprawnego JSON: ' + key); }
  const referenceGrams = measuredGrams(document, config.measurement);
  const revision = createHash('sha256').update(JSON.stringify([key, referenceGrams])).digest('hex').slice(0, 20);
  return {...config, id: config.id + '-' + revision, referenceGrams, referenceSource: 'Measured on a scale.'};
}
