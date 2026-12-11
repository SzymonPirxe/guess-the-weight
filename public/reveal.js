const dialog = document.getElementById('weight-reveal');
const card = document.getElementById('meter-card');
const slot = document.getElementById('meter-slot');
const meter = document.getElementById('weight-meter');
const next = document.getElementById('reveal-next');
const heading = document.getElementById('reveal-heading');
const motion = matchMedia('(prefers-reduced-motion: reduce)');
const numbers = new Intl.NumberFormat('en-US', {maximumFractionDigits: 2});
const compact = new Intl.NumberFormat('en-US', {notation: 'compact', maximumFractionDigits: 2});
const font = '"Inter", "Segoe UI", sans-serif';
const countStart = 280;
const countEnd = 1600;
const zoomStart = 1920;
const duration = 3400;
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const smooth = t => t * t * (3 - 2 * t);
const grams = value => (value > 0 && value < 0.01 ? '<0.01' : numbers.format(value)) + ' g';
let paintCurrentMeter;
new ResizeObserver(() => paintCurrentMeter?.()).observe(meter);

function drawTape(ctx, width, top, center, span, bandStartX, bandEndX, actualX, reveal) {
  const left = center - span / 2;
  const bandHeight = 58;
  const gradient = ctx.createLinearGradient(0, top, 0, top + bandHeight);
  gradient.addColorStop(0, '#314c3f');
  gradient.addColorStop(1, '#253b30');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, top, width, bandHeight);
  if (reveal > 0) {
    ctx.fillStyle = `rgba(212,247,119,${0.13 * reveal})`;
    const start = clamp(bandStartX, 0, width);
    const end = clamp(bandEndX, 0, width);
    ctx.fillRect(start, top, end - start, bandHeight);
    ctx.fillStyle = `rgba(243,217,168,${0.65 * reveal})`;
    ctx.fillRect(actualX - 0.5, top, 1, bandHeight);
  }
  ctx.fillStyle = '#7b9481';
  ctx.fillRect(0, top, width, 1);
  ctx.fillStyle = '#4f6956';
  ctx.fillRect(0, top + bandHeight - 1, width, 1);

  // Use 1, 2 or 5 times a power of ten so the markings stay legible as the camera zooms.
  const targetStep = span * 70 / width;
  const magnitude = 10 ** Math.floor(Math.log10(targetStep));
  const major = [1, 2, 5, 10].find(step => step * magnitude >= targetStep) * magnitude;
  const minor = major / 10;
  const first = Math.max(0, Math.ceil(left / minor));
  const last = Math.floor((left + span) / minor);
  ctx.font = '12px ' + font;
  ctx.textAlign = 'center';
  for (let i = first; i <= last; i++) {
    const value = i * minor;
    const x = Math.round((value - left) / span * width);
    const isMajor = i % 10 === 0;
    ctx.fillStyle = isMajor ? '#e2ecda' : '#92a995';
    ctx.fillRect(x, top + 1, 1, isMajor ? 21 : i % 5 === 0 ? 14 : 8);
    if (isMajor && x > 15 && x < width - 15) {
      ctx.fillStyle = '#d7e4d4';
      ctx.fillText(value >= 10000 ? compact.format(value) : numbers.format(value), x, top + 44);
    }
  }
}

function placeLabels(ctx, items, width, columns) {
  const pad = 10, gap = 6;
  const maxWidth = (width - 2 * pad - gap * (columns - 1)) / columns;
  const sorted = items.slice().sort((a, b) => a.x - b.x);
  for (let start = 0; start < sorted.length; start += columns) {
    const row = sorted.slice(start, start + columns);
    let cursor = pad;
    for (const item of row) {
      ctx.font = '600 12px ' + font;
      const nameWidth = ctx.measureText(item.name).width;
      ctx.font = '700 17px ' + font;
      item.width = Math.min(maxWidth, Math.max(64, nameWidth + 18, ctx.measureText(item.value).width + 18));
      item.left = Math.max(cursor, item.x - item.width / 2);
      item.row = Math.floor(start / columns);
      cursor = item.left + item.width + gap;
    }
    let right = width - pad;
    for (const item of row.reverse()) {
      item.left = Math.min(item.left, right - item.width);
      right = item.left - gap;
    }
  }
}

function drawMarker(ctx, item, top, above) {
  const y = above ? top - 69 : top + 77 + item.row * 52;
  const edge = above ? top : top + 58;
  const labelEdge = above ? y + 44 : y;
  const leaderX = clamp(item.x, item.left + 10, item.left + item.width - 10);
  ctx.globalAlpha = item.opacity;
  ctx.strokeStyle = item.color;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(item.x, edge);
  ctx.lineTo(item.x, (edge + labelEdge) / 2);
  ctx.lineTo(leaderX, labelEdge);
  ctx.stroke();
  ctx.fillStyle = item.color;
  ctx.beginPath();
  ctx.arc(item.x, edge, above ? 4 : 3.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.roundRect(item.left, y, item.width, 44, 8);
  ctx.fillStyle = above ? item.color : '#22372d';
  ctx.fill();
  if (!above) {
    ctx.strokeStyle = '#4e6559';
    ctx.lineWidth = 1;
    ctx.stroke();
  }
  ctx.fillStyle = above ? '#17291e' : item.color;
  ctx.font = '600 12px ' + font;
  ctx.textAlign = 'center';
  const cx = item.left + item.width / 2;
  ctx.fillText(item.name, cx, y + 16, item.width - 12);
  ctx.font = '700 17px ' + font;
  ctx.fillText(item.value, cx, y + 35, item.width - 12);
  ctx.globalAlpha = 1;
}

export function openWeightReveal(result, objectName, showResults) {
  if (dialog.open) return;
  const ctx = meter.getContext('2d');
  if (!ctx) { showResults(); return; }
  const player = result.comparison.find(entry => entry.isPlayer);
  const actual = result.referenceGrams;
  const guess = player.grams;
  const delta = guess - actual;
  const distance = Math.abs(delta);
  const bandStart = Math.max(0, actual - distance);
  const bandEnd = actual + distance;
  const modelColors = ['#adcff1', '#d2baef', '#96dfd4', '#efa889', '#ebaec6'];
  const models = result.comparison
    .filter(entry => !entry.isPlayer)
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((entry, i) => ({name: entry.name, grams: entry.grams, color: modelColors[i % modelColors.length]}));
  const weights = [bandStart, bandEnd, ...models.map(model => model.grams)];
  const min = Math.min(...weights), max = Math.max(...weights);
  const finalSpan = Math.max(max - min, actual * 0.16, 0.1) * 1.55;
  const finalCenter = (min + max) / 2;
  const closeSpan = Math.min(finalSpan * 0.30, Math.max(guess * 0.18, Math.min(guess, 1), 0.01));
  let elapsed = 0, frame = 0;
  const start = performance.now();

  for (const animation of card.getAnimations()) animation.cancel();
  if (slot.contains(card)) slot.style.minHeight = slot.offsetHeight + 'px';
  dialog.append(card);
  document.getElementById('reveal-object').textContent = objectName;
  heading.textContent = 'Your guess';
  meter.setAttribute('aria-label', 'Your guess: ' + grams(guess));

  function paint() {
    const cssWidth = meter.clientWidth;
    if (cssWidth <= 0) return;
    const scale = slot.contains(card) ? 0.94 : 1;
    const width = cssWidth / scale;
    const columns = Math.max(2, Math.floor(width / 96));
    const height = 172 + 52 * Math.ceil(models.length / columns);
    const cssHeight = Math.ceil(height * scale);
    const dpr = Math.min(devicePixelRatio || 1, 3);
    if (meter.width !== Math.round(cssWidth * dpr) || meter.height !== Math.round(cssHeight * dpr)) {
      meter.style.height = cssHeight + 'px';
      meter.width = Math.round(cssWidth * dpr);
      meter.height = Math.round(cssHeight * dpr);
    }
    ctx.setTransform(dpr * scale, 0, 0, dpr * scale, 0, 0);
    ctx.clearRect(0, 0, width, cssHeight / scale);
    const count = smooth(clamp((elapsed - countStart) / (countEnd - countStart), 0, 1));
    const zoom = smooth(clamp((elapsed - zoomStart) / (duration - zoomStart), 0, 1));
    const span = closeSpan * (finalSpan / closeSpan) ** zoom;
    const travel = (span - closeSpan) / (finalSpan - closeSpan);
    // At zero the marker sits near the left edge. As the tape scrolls, it counts up to center.
    const shownGrams = guess * count;
    const zeroX = Math.min(48, width * 0.15);
    const startOffset = closeSpan * (0.5 - zeroX / width);
    const center = shownGrams + startOffset * (1 - count) + (finalCenter - guess) * travel;
    const position = value => width * (0.5 + (value - center) / span);
    const reveal = smooth(clamp((zoom - 0.12) / 0.7, 0, 1));
    const top = 84;
    const you = {name:'You', x:position(shownGrams), value:grams(shownGrams), color:'#d4f777', opacity:1};
    const ref = {name:'Actual weight', x:position(actual), value:grams(actual), color:'#f3d9a8', opacity:reveal};
    drawTape(ctx, width, top, center, span, position(bandStart), position(bandEnd), ref.x, reveal);
    const onScale = item => item.opacity > 0 && item.x >= 0 && item.x <= width;
    const above = [you, ref].filter(item => item === you || onScale(item));
    placeLabels(ctx, above, width, 2);
    if (reveal > 0) {
      const below = models.map(model => ({...model, x:position(model.grams), value:grams(model.grams), opacity:reveal})).filter(onScale);
      placeLabels(ctx, below, width, columns);
      // Paint the longer leaders first so they run behind the labels in nearer rows.
      for (const item of below.sort((a, b) => b.row - a.row)) drawMarker(ctx, item, top, false);
    }
    // Keep both exact positions visible when the player's guess matches the reference.
    for (const item of above.reverse()) drawMarker(ctx, item, top, true);
    ctx.fillStyle = '#d4f777';
    ctx.fillRect(you.x - 1, top + 1, 2, 26);
    if (reveal < 1) {
      ctx.globalAlpha = (1 - reveal) * .8;
      ctx.fillStyle = '#d4f777';
      ctx.fillRect(width/2 - 1, top + 58, 2, 9);
      ctx.globalAlpha = 1;
    }
  }

  function dock(animateMove) {
    cancelAnimationFrame(frame);
    elapsed = duration;
    const from = card.getBoundingClientRect();
    next.removeEventListener('click', skip);
    dialog.removeEventListener('cancel', skip);
    motion.removeEventListener('change', reduce);
    if (dialog.open) dialog.close();
    slot.append(card);
    slot.style.minHeight = '';
    heading.textContent = delta === 0 ? 'Exact match!' : grams(distance) + (delta > 0 ? ' over' : ' under');
    meter.setAttribute('aria-label', ['You: ' + grams(guess), 'Actual weight: ' + grams(actual),
      distance === 0 ? 'Exact match' : 'Highlighted range: ' + grams(bandStart) + ' to ' + grams(bandEnd),
      ...models.map(model => model.name + ': ' + grams(model.grams))].join('. '));
    showResults();
    paint();
    if (animateMove && !motion.matches) {
      const to = card.getBoundingClientRect();
      const translate = `translate(${from.left - to.left}px, ${from.top - to.top}px)`;
      const scale = `scale(${from.width / to.width}, ${from.height / to.height})`;
      card.animate([
        {transformOrigin: 'top left', transform: translate + ' ' + scale},
        {transformOrigin: 'top left', transform: 'none'}
      ], {duration: 380, easing: 'cubic-bezier(.22,.75,.22,1)'});
    }
  }
  function animate(now) {
    elapsed = now - start;
    if (elapsed >= duration) { dock(true); return; }
    paint();
    frame = requestAnimationFrame(animate);
  }
  const skip = event => {
    event.preventDefault();
    dock(false);
  };
  const reduce = () => { if (motion.matches) dock(false); };
  paintCurrentMeter = paint;
  if (motion.matches) { dock(false); return; }
  next.addEventListener('click', skip);
  dialog.addEventListener('cancel', skip);
  motion.addEventListener('change', reduce);
  dialog.showModal();
  paint();
  frame = requestAnimationFrame(animate);
}
