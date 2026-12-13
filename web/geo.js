// Calcoli geografici condivisi da mappa e statistiche.

function km(a, b) {
  const R = 6371, rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLon = (b.lon - a.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

// Tratti percorsi: coppie di punti consecutivi vicini nel tempo, abbastanza lunghi da non essere rumore GPS.
function* moveSteps(pts) {
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], dt = b.ts - a.ts;
    if (dt <= 0 || dt > 20 * 60000) continue;
    const d = km(a, b);
    if (d < 0.01 || d > 30 || d / (dt / 3600000) > 250) continue;
    yield { ts: a.ts, d, dt };
  }
}

// ---------- griglia esagonale (scratch map) ----------
// Gli esagoni si descrivono con il diametro reale (da vertice a vertice) in metri. Il calcolo è nel piano "mercatore":
// sullo schermo gli esagoni risultano regolari e a 44,5° N le misure coincidono con quelle reali.
const HEX_K = 1 / Math.cos(44.5 * Math.PI / 180);
const SQ3 = Math.sqrt(3);
const hexS = (diam) => (diam / 2) * HEX_K;   // raggio in metri mercatore

function hexOf(lat, lon, S) {
  const p = L.CRS.EPSG3857.project(L.latLng(lat, lon));
  const fq = (SQ3 / 3 * p.x - p.y / 3) / S, fr = (2 / 3 * p.y) / S;
  let x = fq, z = fr, y = -x - z;
  let rx = Math.round(x), ry = Math.round(y), rz = Math.round(z);
  const dx = Math.abs(rx - x), dy = Math.abs(ry - y), dz = Math.abs(rz - z);
  if (dx > dy && dx > dz) rx = -ry - rz; else if (dy > dz) ry = -rx - rz; else rz = -rx - ry;
  return [rx, rz];
}

function hexCenter(q, r, S) {
  const ll = L.CRS.EPSG3857.unproject(L.point(S * SQ3 * (q + r / 2), S * 1.5 * r));
  return [ll.lat, ll.lng];
}

function hexCorners(q, r, S) {
  const cx = S * SQ3 * (q + r / 2), cy = S * 1.5 * r;
  const out = [];
  for (let i = 0; i < 6; i++) {
    const a = (Math.PI / 180) * (60 * i + 30);
    const ll = L.CRS.EPSG3857.unproject(L.point(cx + S * Math.cos(a), cy + S * Math.sin(a)));
    out.push([ll.lat, ll.lng]);
  }
  return out;
}

// Esagoni visitati. Tra due punti vicini nel tempo si "gratta" anche il tratto in mezzo (un passo per raggio), perché
// i dati hanno un punto ogni qualche minuto. Con `bounds` si considera solo la parte di mappa visibile (veloce a zoom vicino).
// Ritorna celle [q, r, lat, lon, primoTs], il raggio S e l'area totale in km².
function hexVisits(pts, diam, bounds) {
  const S = hexS(diam), cells = new Map(), step = diam / 2 / 1000;
  const so = bounds ? bounds.getSouth() : -90, no = bounds ? bounds.getNorth() : 90;
  const we = bounds ? bounds.getWest() : -180, ea = bounds ? bounds.getEast() : 180;
  const add = (la, lo, ts) => {
    const [q, r] = hexOf(la, lo, S), k = (q + 50000) * 100000 + (r + 50000);
    if (!cells.has(k)) cells.set(k, [q, r, 0, 0, ts]);
  };
  let prev = null;
  for (const p of pts) {
    if (prev && p.ts - prev.ts <= 20 * 60000 && !(Math.max(prev.lat, p.lat) < so || Math.min(prev.lat, p.lat) > no || Math.max(prev.lon, p.lon) < we || Math.min(prev.lon, p.lon) > ea)) {
      const d = km(prev, p);
      if (d > step * 1.5 && d < 60) {
        const n = Math.min(3000, Math.floor(d / step));
        for (let i = 1; i < n; i++) {
          const f = i / n;
          add(prev.lat + (p.lat - prev.lat) * f, prev.lon + (p.lon - prev.lon) * f, prev.ts + (p.ts - prev.ts) * f);
        }
      }
    }
    if (p.lat >= so && p.lat <= no && p.lon >= we && p.lon <= ea) add(p.lat, p.lon, p.ts);
    prev = p;
  }
  let area = 0;
  const list = [...cells.values()];
  list.forEach((c) => {
    const ctr = hexCenter(c[0], c[1], S);
    c[2] = ctr[0]; c[3] = ctr[1];
    const s = (S * Math.cos(c[2] * Math.PI / 180)) / 1000;
    area += 1.5 * SQ3 * s * s;
  });
  return { cells: list, area, S };
}

// ---------- durate lunghe ----------
// Oltre 365 giorni un conteggio si scrive in anni, mesi e giorni ("2 anni, 3 mesi e 12 giorni"), più leggibile di "812 giorni".
// Un anno è 365 giorni e un mese 365/12 (circa 30,4); le parti a zero si omettono.
function fmtSpan(n, one = "giorno", many = "giorni") {
  n = Math.round(n);
  const plain = (v, o, m) => `${v.toLocaleString("it-IT")} ${v === 1 ? o : m}`;
  if (n <= 365) return plain(n, one, many);
  const MESE = 365 / 12, y = Math.floor(n / 365), rest = n - y * 365;
  const mo = Math.floor(rest / MESE), d = Math.round(rest - mo * MESE);
  const parts = [plain(y, "anno", "anni")];
  if (mo) parts.push(plain(mo, "mese", "mesi"));
  if (d) parts.push(plain(d, one, many));
  return parts.length > 1 ? parts.slice(0, -1).join(", ") + " e " + parts[parts.length - 1] : parts[0];
}
// Come fmtSpan, ma sotto i 365 dà il solo numero (per le righe che hanno già l'unità nell'etichetta)
const fmtCount = (n, one, many) => (Math.round(n) <= 365 ? Math.round(n).toLocaleString("it-IT") : fmtSpan(n, one, many));
// Tempo trascorso in un posto, in ore (sotto 48 h), giorni, oppure anni e giorni
function fmtHoursLong(h) {
  if (h < 48) return h.toFixed(1) + " ore";
  const d = h / 24;
  return d > 365 ? fmtSpan(d) : d.toFixed(1) + " giorni";
}

// Due punti lontani (> 300 m) presi a più di un minuto l'uno dall'altro: in mezzo non si sa che strada si è fatta, quindi Percorsi
// e Heatmap non li uniscono (una linea dritta attraverserebbe case e campi). Con un punto ogni pochi secondi non succede mai.
const sparseStep = (a, b) => b.ts - a.ts > 60000 && km(a, b) > 0.3;

// ---------- dove hai dormito ----------
// La notte porta la data della sera. Si guarda dove si era fermi verso le `anchor` (le 5) del mattino: se la sosta che comprende
// quell'ora dura almeno `minHours` entro `radius` metri, lì si è dormito (una serata fuori finita a casa conta a casa; girare per
// strada non conta). Se a quell'ora non c'è una sosta così (poco segnale, rientro tardi), vale la sosta più lunga nella fascia
// from–to, purché di almeno `minHours`. Un buco senza punti fa parte della sosta se si riappare nello stesso posto entro 12 ore.
// Le notti vicine (entro `merge` metri, default 400) si raggruppano nello stesso posto. `pts` è ordinato per tempo.
const NIGHT_GAP_MS = 12 * 36e5;
function sleepPlaces(pts, fromH, toH, anchorH = 5, minHours = 3, radiusM = 100, hidden = new Set(), merge = 400) {
  const r = radiusM / 1000;
  const firstAfter = (t) => { let a = 0, b = pts.length; while (a < b) { const m = (a + b) >> 1; if (pts[m].ts <= t) a = m + 1; else b = m; } return a; };
  const near = (p, i, j) => km(p, pts[i]) <= r && Math.abs(pts[j].ts - pts[i].ts) <= NIGHT_GAP_MS;
  // sosta che comprende l'istante t: si allunga avanti e indietro finché i punti restano attorno a quello di riferimento
  const stayAt = (t) => {
    const k = firstAfter(t) - 1;
    if (k < 0 || k + 1 >= pts.length || pts[k + 1].ts - pts[k].ts > NIGHT_GAP_MS) return null;
    const p = km(pts[k], pts[k + 1]) > r && pts[k + 1].ts - t < t - pts[k].ts ? pts[k + 1] : pts[k];
    let i = k, j = k;
    while (i > 0 && near(p, i - 1, i)) i--;
    while (j + 1 < pts.length && near(p, j + 1, j)) j++;
    return km(p, pts[i]) <= r ? { p, ms: pts[j].ts - pts[i].ts } : null;
  };
  // sosta più lunga tra t0 e t1 (contano solo le ore dentro la fascia)
  const longest = (t0, t1) => {
    let best = null;
    for (let i = Math.max(0, firstAfter(t0) - 1); i < pts.length && pts[i].ts < t1;) {
      const p = pts[i];
      let j = i;
      while (j + 1 < pts.length && near(p, j + 1, j)) j++;
      const ms = Math.min(pts[j].ts, t1) - Math.max(p.ts, t0);
      if (!best || ms > best.ms) best = { p, ms };
      i = j + 1;
    }
    return best;
  };
  const found = [];
  if (pts.length > 1) {
    const day = new Date(pts[0].ts), last = pts[pts.length - 1].ts;
    day.setHours(0, 0, 0, 0);
    day.setDate(day.getDate() - 1);
    const at = (h, next) => { const d = new Date(day); d.setDate(d.getDate() + next); d.setHours(h, 0, 0, 0); return d.getTime(); };
    for (; day.getTime() <= last; day.setDate(day.getDate() + 1)) {
      const t0 = at(fromH, 0), t1 = at(toH, fromH > toH ? 1 : 0), anchor = at(anchorH, fromH > toH && anchorH < fromH ? 1 : 0);
      // servono punti vicini alla fascia: senza, non si inventa una notte
      const k = firstAfter(t0 - 36e5);
      if (k >= pts.length || pts[k].ts > t1 + 36e5) continue;
      let s = stayAt(anchor);
      if (!s || s.ms < minHours * 36e5) {
        const l = longest(t0, t1);
        s = l && l.ms >= minHours * 36e5 ? l : null;
      }
      if (!s) continue;
      const d = new Date(day);
      found.push({ key: d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate(), lat: s.p.lat, lon: s.p.lon, ts: anchor });
    }
  }
  const places = [];
  const shown = found.filter((n) => !hidden.has(n.key)); // le notti nascoste non contano ma restano nell'elenco
  for (const n of shown) {
    let best = null, bd = merge / 1000;
    for (const pl of places) { const d = km(pl, n); if (d < bd) { bd = d; best = pl; } }
    if (!best) places.push(best = { lat: n.lat, lon: n.lon, nights: 0, first: n.ts, last: n.ts, sl: 0, so: 0, keys: [] });
    best.keys.push(n.key);
    best.nights++; best.sl += n.lat; best.so += n.lon;
    best.lat = best.sl / best.nights; best.lon = best.so / best.nights; best.last = n.ts;
  }
  // list: tutte le notti trovate (anche le nascoste), dalla più recente
  const list = [...found].sort((x, y) => y.ts - x.ts).map((n) => ({ ...n, hidden: hidden.has(n.key) }));
  return { places: places.sort((x, y) => y.nights - x.nights), nights: shown.length, list };
}

// ---------- posti visitati ----------
// Una visita è un periodo di almeno 20 minuti in cui i punti restano entro 150 m dal primo (con buchi di dati fino a 3 ore).
// Le visite vicine (entro 150 m) si raggruppano nello stesso posto. Ritorna i posti ordinati per tempo totale.
function visitEpisodes(pts) {
  const episodes = [];
  for (let i = 0; i < pts.length;) {
    const a = pts[i];
    let j = i + 1, sl = a.lat, so = a.lon;
    while (j < pts.length && pts[j].ts - pts[j - 1].ts <= 3 * 36e5 && km(a, pts[j]) < 0.15) { sl += pts[j].lat; so += pts[j].lon; j++; }
    const n = j - i, end = pts[j - 1].ts;
    if (end - a.ts >= 20 * 60000) episodes.push({ lat: sl / n, lon: so / n, start: a.ts, end });
    i = j;
  }
  return episodes; // soste singole in ordine di tempo: {lat, lon, start, end}
}
function visitPlaces(pts) {
  const episodes = visitEpisodes(pts);
  const grid = new Map(), places = [], CELL = 0.0015;
  const cellOf = (la, lo) => [Math.round(la / CELL), Math.round(lo / CELL)];
  for (const e of episodes) {
    const [cy, cx] = cellOf(e.lat, e.lon);
    let best = null, bd = 0.15;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      for (const pl of grid.get(`${cy + dy},${cx + dx}`) || []) { const d = km(pl, e); if (d < bd) { bd = d; best = pl; } }
    }
    if (!best) {
      places.push(best = { lat: e.lat, lon: e.lon, visits: 0, ms: 0, first: e.start, last: e.end, sl: 0, so: 0 });
      const k = `${cy},${cx}`;
      (grid.get(k) || grid.set(k, []).get(k)).push(best);
    }
    best.visits++; best.ms += e.end - e.start; best.sl += e.lat; best.so += e.lon;
    best.lat = best.sl / best.visits; best.lon = best.so / best.visits; best.last = e.end;
  }
  return places.sort((x, y) => y.ms - x.ms);
}

// ---------- spostamenti ----------
// Uno spostamento è il tragitto tra due soste consecutive (visitEpisodes: almeno 20 minuti fermo entro 150 m) in luoghi diversi
// (almeno 300 m) a meno di 12 ore l'una dall'altra. I km sono i passi tra i punti del tragitto (come moveSteps); se in mezzo non ci
// sono punti, la distanza in linea retta (approx). Dopo l'ultima sosta, se ci si è allontanati di più di 300 m, c'è uno spostamento
// senza arrivo (open): "in corso" se l'ultimo punto è recente. Ritorna gli spostamenti in ordine di tempo; i0 e i1 sono gli indici
// dei punti del tragitto in `pts`, che deve essere ordinato per tempo.
function computeTrips(pts) {
  const eps = visitEpisodes(pts), trips = [];
  const lb = (ts) => { let lo = 0, hi = pts.length; while (lo < hi) { const m = (lo + hi) >> 1; if (pts[m].ts < ts) lo = m + 1; else hi = m; } return lo; };
  const dist = (i0, i1) => { let d = 0; for (const s of moveSteps(pts.slice(i0, i1))) d += s.d; return d; };
  for (let i = 0; i + 1 < eps.length; i++) {
    const a = eps[i], b = eps[i + 1], gap = b.start - a.end;
    if (gap <= 0 || gap > 12 * 36e5 || km(a, b) < 0.3) continue;
    const i0 = lb(a.end), i1 = lb(b.start), d = i1 - i0 >= 2 ? dist(i0, i1) : 0;
    trips.push({ from: { lat: a.lat, lon: a.lon }, to: { lat: b.lat, lon: b.lon }, start: a.end, end: b.start, km: d || km(a, b), approx: !d, i0, i1 });
  }
  const last = eps[eps.length - 1], lastPt = pts[pts.length - 1];
  if (last && lastPt && lastPt.ts > last.end && km(last, lastPt) >= 0.3) {
    const i0 = lb(last.end), d = dist(i0, pts.length);
    trips.push({ from: { lat: last.lat, lon: last.lon }, to: { lat: lastPt.lat, lon: lastPt.lon }, start: last.end, end: lastPt.ts, km: d || km(last, lastPt), approx: !d, i0, i1: pts.length, open: true, ongoing: Date.now() - lastPt.ts < 30 * 60000 });
  }
  return trips;
}

// Posti visitati senza quelli nascosti dall'utente (un posto nascosto copre i posti entro 150 m)
function visiblePlaces(pts) {
  const all = visitPlaces(pts);
  return Prefs.v.hidden.places.length ? all.filter((p) => !Prefs.isPlaceHidden(p.lat, p.lon)) : all;
}

// ---------- soste ----------
// Il tempo tra due punti vicini (<150 m, <3 h) va alla cella di partenza (~200 m). Ritorna le prime n.
function topStays(pts, n) {
  const S = 0.002, cells = new Map();
  pts.forEach((p, i) => {
    const nx = pts[i + 1];
    if (!nx) return;
    const dt = nx.ts - p.ts;
    if (dt <= 0 || dt > 3 * 3600000 || km(p, nx) > 0.15) return;
    const key = Math.floor(p.lat / S) * 100000 + Math.floor(p.lon / S);
    const c = cells.get(key) || { ms: 0, lat: 0, lon: 0, w: 0, first: p.ts, last: p.ts };
    c.ms += dt; c.lat += p.lat * dt; c.lon += p.lon * dt; c.w += dt;
    c.first = Math.min(c.first, p.ts); c.last = Math.max(c.last, nx.ts);
    cells.set(key, c);
  });
  return [...cells.values()].filter((c) => c.ms >= 20 * 60000).sort((a, b) => b.ms - a.ms).slice(0, n)
    .map((c) => ({ lat: c.lat / c.w, lon: c.lon / c.w, ms: c.ms, first: c.first, last: c.last }));
}

// Toglie i punti a meno di `meters` dall'ultimo tenuto (soste, rumore GPS): stessa forma, molti meno vertici da disegnare.
// Un punto si tiene comunque se è passato più di `gapMs`, così le interruzioni del tracciato restano visibili.
function thin(pts, meters, gapMs) {
  const out = [];
  let last = null;
  for (const p of pts) {
    if (!last || p.ts - last.ts > gapMs || km(last, p) * 1000 >= meters) { out.push(p); last = p; }
  }
  return out;
}

// Toglie i fix inutilizzabili: accuratezza peggiore di 120 m (Wi-Fi, celle), salti impossibili (>180 km/h per più di 300 m) e
// "picchi" (un punto che salta via di oltre 300 m e torna subito dopo: tipici dei fix di rete), che altrimenti disegnano righe
// lunghe chilometri attraverso la città e gonfiano i km. Dopo 3 scarti di fila il nuovo punto viene accettato.
function clean(pts) {
  const out = [];
  let last = null, bad = 0;
  for (const p of pts) {
    if (p.acc > 120) continue;
    if (last) {
      const h = (p.ts - last.ts) / 36e5, d = km(last, p);
      if (h > 0 && d > 0.3 && d / h > 180 && bad < 3) { bad++; continue; }
    }
    bad = 0; out.push(p); last = p;
  }
  return despike(out);
}

// Picco: B dista più di 300 m dal punto prima (A) e da quello dopo (C), ma A e C sono vicini tra loro (meno del 40%) ed entro 15 minuti.
// Le soste importate da Google (acc = -1) non si toccano. Stessa regola in PointStore.cleanup (Kotlin).
function despike(pts) {
  const out = [];
  for (let i = 0; i < pts.length; i++) {
    const a = out[out.length - 1], b = pts[i], c = pts[i + 1];
    if (a && c && b.acc !== -1 && c.ts - a.ts < 15 * 60000) {
      const d1 = km(a, b), d2 = km(b, c);
      if (d1 > 0.3 && d2 > 0.3 && km(a, c) < 0.4 * Math.min(d1, d2)) continue;
    }
    out.push(b);
  }
  return out;
}

// Un fix grossolano (accuratezza 80 m o peggio) non serve a disegnare i percorsi se un punto preciso è a meno di 5 minuti:
// altrimenti la linea fa zig-zag tra i due (tipico dei punti grezzi di Google accanto al tracciato).
function dropCoarse(pts) {
  const good = (q, p) => q && Math.abs(q.ts - p.ts) <= 5 * 60000 && q.acc < 80;
  return pts.filter((p, i) => !(p.acc >= 80 && (good(pts[i - 1], p) || good(pts[i + 1], p))));
}

const isStay = (p) => p.acc === -1; // visita di Google importata come punto ogni 30 minuti: serve per soste e notti, non per percorsi e heatmap
