// Piirtää karttapalat taustasäikeessä, jotta kartan siirtäminen ei koskaan odota piirtoa.
'use strict';
const TASOT = [{ ruutu: 64000, yks: 8 }, { ruutu: 8000, yks: 2 }, { ruutu: 2000, yks: .5 }], PALA = 256;
let tieto = null, tekstit = [], tekstiruudut = new Map(), paketit = [], jono = [], tyossa = false;
const muisti = new Map(), MUISTIA = 60;

onmessage = e => {
  const v = e.data;
  if (v.tieto) { tieto = v.tieto; jarjestaTekstit(); }
  else if (v.paketti) paketit[v.i] = v.paketti;
  else if (v.peru) jono = jono.filter(p => p.id !== v.peru);
  else if (v.id) { jono.push(v); aja(); }
};
async function aja() {
  if (tyossa) return;
  tyossa = true;
  while (jono.length) {
    const p = jono.shift();
    try { const { kuva, puuttuu } = await piirra(p); postMessage({ id: p.id, kuva, puuttuu }, [kuva]); }
    catch (e) { postMessage({ id: p.id, virhe: String(e) }); }
    await new Promise(r => setTimeout(r)); // peruutukset pääsevät väliin
  }
  tyossa = false;
}

// ---- Ruutujen luku ----
async function ruutu(taso, x, y, puuttuu) {
  const nimi = taso + '_' + x + '_' + y, p = tieto.ruudut[nimi];
  if (!p) return null;
  let r = muisti.get(nimi);
  if (r) { muisti.delete(nimi); muisti.set(nimi, r); return r; }
  if (!paketit[p[0]]) { puuttuu.add(p[0]); return undefined; }
  const virta = paketit[p[0]].slice(p[1], p[1] + p[2]).stream().pipeThrough(new DecompressionStream('gzip'));
  r = pura(new Uint8Array(await new Response(virta).arrayBuffer()));
  muisti.set(nimi, r);
  if (muisti.size > MUISTIA) muisti.delete(muisti.keys().next().value);
  return r;
}
function pura(b) {
  let o = 0;
  const vi = () => { let v = 0, s = 0, c; do { c = b[o++]; v |= (c & 127) << s; s += 7; } while (c > 127); return v >>> 0; };
  const zz = () => { const v = vi(); return (v >>> 1) ^ -(v & 1); };
  const ryhmat = new Map();
  while (o < b.length) {
    const tyyli = b[o++], laji = b[o++], n = vi(), kohteet = [];
    let x = 0, y = 0;
    for (let i = 0; i < n; i++) {
      const osia = laji === 2 ? vi() : 1, osat = [];
      let a = 1e9, c = 1e9, d = -1e9, e = -1e9;
      for (let k = 0; k < osia; k++) {
        const m = laji ? vi() : 1, r = new Int32Array(2 * m);
        for (let j = 0; j < m; j++) { x += zz(); y += zz(); r[2 * j] = x; r[2 * j + 1] = y; if (x < a) a = x; if (x > d) d = x; if (y < c) c = y; if (y > e) e = y; }
        osat.push(r);
      }
      kohteet.push({ osat, a, c, d, e });
    }
    ryhmat.set(tyyli, kohteet);
  }
  return ryhmat;
}

// ---- Tekstit: [x, y, pienin taso, laji, teksti, kulma] ----
function jarjestaTekstit() {
  tekstit = tieto.tekstit; tekstiruudut = new Map();
  tekstit.forEach((t, i) => { const k = (t[0] >> 12) + '_' + (t[1] >> 12); if (!tekstiruudut.has(k)) tekstiruudut.set(k, []); tekstiruudut.get(k).push(i); });
}
// laji: 0 paikka, 1 vesistö, 2 kylä, 3 talo, 4 käyrän korkeus
const KIRJAIN = [['italic 600 13px', '#1b1b1b'], ['italic 600 13px', '#0b5f9e'], ['700 15px', '#000'], ['500 12px', '#333'], ['600 11px', '#9a5418']];

// ---- Piirto ----
const ALUEET = { 1: '#fff0a0', 2: '#ffe08a', 3: '#fff8cf', 4: '#dcefb8', 5: '#fbf9e6', 6: '#dcdcdc', 7: '#e9dcc8', 8: '#d9d7d3', 9: '#f6e7bf', 10: '#cfccc6', 14: '#a6e3fb' };
const SUOT = { 11: ['#7cc0e4', 8, .8], 12: ['#4aa6dc', 4, 1], 13: ['#5fb0df', 6, .9] };
function kuvio(ctx, s, k) {
  const [vari, vali, paksu] = SUOT[s], c = new OffscreenCanvas(32 * k, 2 * vali * k), g = c.getContext('2d');
  g.strokeStyle = vari; g.lineWidth = paksu * k; g.beginPath();
  for (const [y, x0, x1] of [[vali / 2, 2, 26], [vali * 1.5, -14, 10], [vali * 1.5, 18, 42]]) { g.moveTo(x0 * k, y * k); g.lineTo(x1 * k, y * k); }
  g.stroke();
  return ctx.createPattern(c, 'repeat');
}
function kivikuvio(ctx, k) {
  const c = new OffscreenCanvas(16 * k, 16 * k), g = c.getContext('2d'); g.fillStyle = '#4c4842'; g.beginPath();
  for (const [x, y] of [[4, 4], [12, 11]]) { g.moveTo(x * k, (y - 2.2) * k); g.lineTo((x + 2.3) * k, (y + 1.7) * k); g.lineTo((x - 2.3) * k, (y + 1.7) * k); g.closePath(); }
  g.fill(); return ctx.createPattern(c, 'repeat');
}
async function piirra({ z, x, y, k }) {
  const S = PALA * k, m = PALA * 16 / 2 ** z, X = x * m, Y = y * m, puuttuu = new Set();
  let kaikki = [];
  const hae = async t => {
    const { ruutu: C, yks } = TASOT[t], l = [], vara = 14 * m / PALA;
    let ehja = true;
    for (let cy = Math.floor((Y - vara) / C); cy * C < Y + m + vara; cy++) for (let cx = Math.floor((X - vara) / C); cx * C < X + m + vara; cx++) {
      const r = await ruutu(t, cx, cy, puuttuu);
      if (r) l.push({ r, s: yks / m * S, dx: (cx * C - X) / m * S, dy: (cy * C - Y) / m * S }); else if (r === undefined) ehja = false;
    }
    return { l, ehja };
  };
  // Jos tarkkoja tietoja ei ole vielä ladattu, näytetään yleiskartta
  let taso = z >= 2 ? 2 : z >= 0 ? 1 : 0;
  for (; ; taso--) { const h = await hae(taso); kaikki = h.l; if (h.ehja || taso === 0) break; }

  const c = new OffscreenCanvas(S, S), g = c.getContext('2d', { alpha: false });
  g.fillStyle = '#fff'; g.fillRect(0, 0, S, S); g.lineJoin = 'round'; g.lineCap = 'butt';
  const polku = (tyyli, sulje, ruudut = kaikki) => {
    const vara = 12 * k; let on = false;
    g.beginPath();
    for (const { r, s, dx, dy } of ruudut) for (const f of r.get(tyyli) || []) {
      if (f.d * s + dx < -vara || f.e * s + dy < -vara || f.a * s + dx > S + vara || f.c * s + dy > S + vara) continue;
      on = true;
      for (const o of f.osat) { g.moveTo(o[0] * s + dx, o[1] * s + dy); const n = o.length;
        // Korkeuskäyrät ja purot pyöristetään, kun katsotaan läheltä
        if (z >= 4 && tyyli >= 20 && tyyli <= 27 && tyyli !== 24 && tyyli !== 25 && n > 4) { for (let i = 2; i < n - 4; i += 2) g.quadraticCurveTo(o[i] * s + dx, o[i + 1] * s + dy, (o[i] + o[i + 2]) / 2 * s + dx, (o[i + 1] + o[i + 3]) / 2 * s + dy); g.quadraticCurveTo(o[n - 4] * s + dx, o[n - 3] * s + dy, o[n - 2] * s + dx, o[n - 1] * s + dy); }
        else for (let i = 2; i < n; i += 2) g.lineTo(o[i] * s + dx, o[i + 1] * s + dy);
        if (sulje) g.closePath(); }
    }
    return on;
  };
  // Ruutu kerrallaan: ruutujen pinnat menevät reunoilla hieman päällekkäin
  const alue = (t, vari) => { g.fillStyle = vari; for (const q of kaikki) if (polku(t, true, [q])) g.fill('evenodd'); };
  const viiva = (t, vari, w, kat) => { if (polku(t)) { g.strokeStyle = vari; g.lineWidth = w * k; g.setLineDash(kat ? kat.map(q => q * k) : []); g.stroke(); } };
  const pisteet = (t, f) => { for (const { r, s, dx, dy } of kaikki) for (const q of r.get(t) || []) { const a = q.a * s + dx, b = q.c * s + dy; if (a > -14 * k && b > -14 * k && a < S + 14 * k && b < S + 14 * k) f(a, b); } };
  const iso = z >= 4 ? 1.25 : z >= 3 ? 1 : .8;

  for (const t of [5, 4, 3, 1, 2, 7, 6, 9, 8, 10]) alue(t, ALUEET[t]);
  if (z >= 3) alue(10, kivikuvio(g, k));
  if (z >= 2) for (const t of [11, 13, 12]) alue(t, kuvio(g, t, k));
  if (z >= 2) { viiva(21, '#d9a877', .7 * iso); viiva(20, '#c98544', .9 * iso); }
  if (z >= 1) viiva(22, '#b8692a', (z >= 2 ? 1.7 : .7) * iso);
  alue(14, ALUEET[14]);
  viiva(42, '#2b86bd', z >= 2 ? 1 : .6);
  if (z >= 2) { viiva(23, '#5fb3d9', .7); viiva(24, '#6b6b5e', .7); viiva(25, '#8d8d80', .7, [4, 3]); }
  viiva(26, '#2f8fcb', 1 * iso); viiva(27, '#2f8fcb', (z >= 2 ? 2.2 : 1) * iso);
  if (z >= 3) { viiva(29, '#8a6a4a', 1, [2, 2]); viiva(30, '#777', .7); }
  // Suojelualue: vihreä reuna
  if (z >= 0) { viiva(41, '#0a9a3c55', (z >= 2 ? 7 : 3)); viiva(41, '#0a9a3c', 1.3); }
  // Polut ja tiet
  if (z >= 2) { viiva(37, '#666', 1, [2, 5]); viiva(34, '#1c1c1c', 1.2 * iso, [5, 3]); viiva(35, '#1c1c1c', 1.6 * iso, [8, 3]); viiva(36, '#1c1c1c', 1.7 * iso, [9, 4]); }
  if (z >= 1) viiva(33, '#222', (z >= 2 ? 1.8 : .8) * iso);
  const tie = z >= 4 ? 6 : z >= 3 ? 5 : z >= 2 ? 3.6 : z >= 1 ? 2 : 1.2;
  if (z >= 2) { viiva(32, '#222', tie); viiva(32, '#fff', tie - 1.6); } else viiva(32, z >= 0 ? '#444' : '#888', tie * .6);
  if (z >= 0) viiva(31, '#5a1008', tie * 1.35); viiva(31, '#e2553d', z >= 0 ? tie * 1.35 - (z >= 2 ? 1.8 : .8) : 1.3);
  viiva(38, '#111', z >= 2 ? 2.2 : 1); if (z >= 3) viiva(38, '#fff', 1, [7, 7]);
  if (z >= 2) { alue(16, '#777'); alue(15, '#1d1d1d'); }
  if (z >= 3) { viiva(39, '#7a3fa0', 1.1); viiva(40, '#a884bd', .8); }
  // Jyrkänne: paksu viiva ja hampaat alarinteen puolella
  if (z >= 2 && polku(28)) {
    g.setLineDash([]); g.strokeStyle = '#111'; g.lineWidth = 1.7 * iso * k; g.stroke();
    if (z >= 3) {
      g.beginPath(); const vali = 5 * k, pit = 4.5 * iso * k;
      for (const { r, s, dx, dy } of kaikki) for (const f of r.get(28) || []) for (const o of f.osat) {
        let l = vali / 2;
        for (let i = 0; i + 3 < o.length; i += 2) {
          const ax = o[i] * s + dx, ay = o[i + 1] * s + dy, ux = o[i + 2] * s + dx - ax, uy = o[i + 3] * s + dy - ay, d = Math.hypot(ux, uy);
          for (; l < d; l += vali) { const px = ax + ux * l / d, py = ay + uy * l / d; if (px > -9 * k && py > -9 * k && px < S + 9 * k && py < S + 9 * k) { g.moveTo(px, py); g.lineTo(px - uy / d * pit, py + ux / d * pit); } }
          l -= d;
        }
      }
      g.lineWidth = 1 * k; g.stroke();
    }
  }
  // Kivet, louhikot ja lähteet
  if (z >= 3) {
    const h = (z >= 5 ? 6 : z >= 4 ? 5 : 3.4) * k;
    g.fillStyle = '#111'; g.beginPath(); pisteet(50, (a, b) => { g.moveTo(a, b - h); g.lineTo(a + h * .95, b + h * .7); g.lineTo(a - h * .95, b + h * .7); g.closePath(); }); g.fill();
    g.fillStyle = '#77736c'; g.beginPath(); const q = .8 * k; pisteet(53, (a, b) => { for (const [i, j] of [[-3, 1], [0, -2.5], [3, 1.5]]) g.rect(a + i * k - q, b + j * k - q, 2 * q, 2 * q); }); g.fill();
    g.strokeStyle = '#0b78b8'; g.lineWidth = 1.5 * k; g.setLineDash([]); g.beginPath(); pisteet(51, (a, b) => { g.moveTo(a + 3 * k, b); g.arc(a, b, 3 * k, 0, 7); }); g.stroke();
  }
  // Tekstit
  g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round';
  const v = 110 * m / PALA;
  for (let cy = (Y - v) >> 12; cy <= (Y + m + v) >> 12; cy++) for (let cx = (X - v) >> 12; cx <= (X + m + v) >> 12; cx++) for (const i of tekstiruudut.get(cx + '_' + cy) || []) {
    const t = tekstit[i]; if (z < t[2]) continue;
    const a = (t[0] - X) / m * S, b = (t[1] - Y) / m * S; if (a < -110 * k || b < -110 * k || a > S + 110 * k || b > S + 110 * k) continue;
    const [f, vari] = KIRJAIN[t[3]], [tyyli, koko] = [f.slice(0, f.lastIndexOf(' ')), parseFloat(f.slice(f.lastIndexOf(' ') + 1))];
    g.font = tyyli + ' ' + koko * k + 'px system-ui,Roboto,sans-serif'; g.save(); g.translate(a, b); if (t[5]) g.rotate(t[5] * Math.PI / 180);
    if (t[3] === 3) g.translate(0, -13 * k);
    g.strokeStyle = '#ffffffd9'; g.lineWidth = 3 * k; g.strokeText(t[4], 0, 0); g.fillStyle = vari; g.fillText(t[4], 0, 0); g.restore();
  }
  return { kuva: c.transferToImageBitmap(), puuttuu: [...puuttuu] };
}
