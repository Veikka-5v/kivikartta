'use strict';
const $ = id => document.getElementById(id);
const ARVIOT = ['Paras', 'Hyvä', 'Mahdollinen', 'Matala', 'Tunnettu'];
const KOKO = { Paras: 26, Hyvä: 23, Mahdollinen: 20, Matala: 18, Tunnettu: 20 };
const PUOLI = { pohjoinen: 'pohjoispuoli', koillinen: 'koillispuoli', itä: 'itäpuoli', kaakko: 'kaakkoispuoli', etelä: 'eteläpuoli', lounas: 'lounaispuoli', länsi: 'länsipuoli', luode: 'luoteispuoli' };
const VARIT = { Paras: '#168a34', Hyvä: '#12b8b0', Mahdollinen: '#ffcf24', Matala: '#8b9296', Tunnettu: '#2b62d9' };
const KARTTAVARASTO = 'kivikartta-kartta-v3'; // vaihda numero, jos aineistopaketit muuttuvat
const luku = x => x.toLocaleString('fi-FI', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const matka = m => m >= 1000 ? luku(m / 1000) + ' km' : Math.round(m) + ' m';

// ---- Käynnit: vain tämän puhelimen selaimessa ----
const AVAIN = 'kivikartta-kaynnit-v1';
let kaynnit = {};
try { kaynnit = JSON.parse(localStorage.getItem(AVAIN)) || {}; } catch (e) { }
function tallenna(uudet) {
  try { localStorage.setItem(AVAIN, JSON.stringify(uudet)); kaynnit = uudet; return true; }
  catch (e) { viesti('Merkintää ei voitu tallentaa tähän puhelimeen.'); return false; }
}
function tanaan() { const d = new Date(); return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-'); }
function suomeksi(p) { const [v, k, d] = p.split('-'); return +d + '.' + +k + '.' + v; }

let viestiAjastin;
function viesti(t) { $('viesti').textContent = t; $('viesti').hidden = false; clearTimeout(viestiAjastin); viestiAjastin = setTimeout(() => $('viesti').hidden = true, 7000); }

// ---- WGS84 -> ETRS-TM35FIN ----
function tm35(lat, lon) {
  const a = 6378137, f = 1 / 298.257222101, n = f / (2 - f), n2 = n * n, n3 = n2 * n, A = a / (1 + n) * (1 + n2 / 4 + n2 * n2 / 64), e = Math.sqrt(f * (2 - f));
  const h = [n / 2 - 2 * n2 / 3 + 5 * n3 / 16, 13 * n2 / 48 - 3 * n3 / 5, 61 * n3 / 240];
  const p = lat * Math.PI / 180, l = (lon - 27) * Math.PI / 180;
  const b = Math.atan(Math.sinh(Math.asinh(Math.tan(p)) - e * Math.atanh(e * Math.sin(p)))), et = Math.atanh(Math.cos(b) * Math.sin(l)), xi = Math.asin(Math.sin(b) * Math.cosh(et));
  let X = xi, Y = et;
  h.forEach((c, i) => { const k = 2 * (i + 1); X += c * Math.sin(k * xi) * Math.cosh(k * et); Y += c * Math.cos(k * xi) * Math.sinh(k * et); });
  return { e: 500000 + .9996 * A * Y, n: .9996 * A * X };
}

let kartta, kivet = [], nakyvat = [], valittu = null, tieto, paketit = [], pohja, tapat, oma = null;

function luoKartta() {
  // Kartan koordinaatit ovat metrejä (pohjoinen, itä); tasolla 0 yksi pikseli on 16 m
  const crs = L.extend({}, L.CRS.Simple, { transformation: new L.Transformation(1 / 16, -tieto.vasen / 16, -1 / 16, tieto.yla / 16) });
  const rajat = L.latLngBounds([tieto.yla - tieto.korkeus, tieto.vasen], [tieto.yla, tieto.vasen + tieto.leveys]);
  kartta = L.map('kartta', { crs, minZoom: -3.5, maxZoom: 6, zoomSnap: 0, zoomDelta: 1, zoomControl: false, maxBounds: rajat.pad(.15), attributionControl: false, bounceAtZoomLimits: false });
  L.control.attribution({ prefix: false, position: 'bottomleft' }).addAttribution('Maastotietokanta 2025 © Maanmittauslaitos, CC BY 4.0, muokattu').addTo(kartta);
  // Aloitus: viimeksi katsottu kohta, muuten koko alue
  let nakyma = null;
  try { nakyma = JSON.parse(localStorage.getItem('kivikartta-nakyma-v1')); } catch (e) { }
  if (nakyma && nakyma.every(Number.isFinite) && rajat.contains([nakyma[0], nakyma[1]])) kartta.setView([nakyma[0], nakyma[1]], nakyma[2]);
  else kartta.fitBounds(L.latLngBounds(kivet.map(k => [k.n, k.e])), { paddingTopLeft: [14, 70], paddingBottomRight: [14, 40] });
  kartta.on('moveend', () => { const p = kartta.getCenter(); try { localStorage.setItem('kivikartta-nakyma-v1', JSON.stringify([p.lat, p.lng, kartta.getZoom()])); } catch (e) { } });
  kartta.on('click', e => { const k = lahinTappa(e.containerPoint); if (k) avaa(k); else sulje(); });
  pohja = new Pohja({ tileSize: 256, minZoom: -4, maxZoom: 6, updateWhenIdle: false, updateWhenZooming: false, updateInterval: 60, keepBuffer: 2 }).addTo(kartta);
  tapat = new Tapat({ padding: .3 }).addTo(kartta);
}

// ---- Pohjakartta: palat piirretään taustasäikeessä näytön omalla tarkkuudella ----
const TARKKUUS = Math.min(3, Math.max(2, Math.round((window.devicePixelRatio || 1) * 2) / 2));
const piirtaja = new Worker('piirto.js'), odottaa = new Map();
let palanumero = 0;
// Valmiit palat näytetään pari kerrallaan, jotta liike ei pätki
const valmiit = [];
piirtaja.onmessage = ({ data }) => { if (valmiit.push(data) === 1) requestAnimationFrame(naytaValmiit); };
function naytaValmiit() { valmiit.splice(0, 2).forEach(naytaPala); if (valmiit.length) requestAnimationFrame(naytaValmiit); }
function naytaPala(d) {
  const p = odottaa.get(d.id); if (!p) { if (d.kuva) d.kuva.close(); return; }
  odottaa.delete(d.id);
  if (d.kuva) { p.el.width = d.kuva.width; p.el.height = d.kuva.height; p.el.getContext('bitmaprenderer').transferFromImageBitmap(d.kuva); p.el.puuttuu = d.puuttuu; }
  p.valmis(d.virhe ? new Error(d.virhe) : null);
  // Paketti ehti saapua, kun palaa vielä piirrettiin
  if (d.puuttuu && d.puuttuu.some(i => paketit[i])) { p.el.puuttuu = null; pyydaPala(p.el, p.c, () => { }); }
}
function pyydaPala(el, c, valmis) {
  const id = ++palanumero; el.pala = id; odottaa.set(id, { el, c, valmis });
  piirtaja.postMessage({ id, z: c.z, x: c.x, y: c.y, k: TARKKUUS });
}
const Pohja = L.GridLayer.extend({
  initialize(o) {
    L.GridLayer.prototype.initialize.call(this, o);
    this.on('tileunload', e => { if (odottaa.delete(e.tile.pala)) piirtaja.postMessage({ peru: e.tile.pala }); });
  },
  createTile(c, valmis) { const el = document.createElement('canvas'); pyydaPala(el, c, v => valmis(v, el)); return el; },
  // Kun uusi aineistopaketti saapuu, vain sitä odottaneet palat piirretään uudelleen
  taydenna(i) { for (const n in this._tiles) { const p = this._tiles[n]; if (p.el.puuttuu && p.el.puuttuu.includes(i)) { p.el.puuttuu = null; pyydaPala(p.el, p.coords, () => { }); } } }
});

// ---- Karttapaketit: ensin puhelimen muistista, muuten verkosta ----
async function haePaketti(i, edistyy) {
  const osoite = 'aineisto-' + i + '.bin', koko = tieto.koot[i];
  let varasto = null;
  try { varasto = await caches.open(KARTTAVARASTO); const r = await varasto.match(osoite); if (r) { const b = await r.blob(); if (b.size === koko) return { blob: b, tallessa: true }; } } catch (e) { }
  const v = await fetch(osoite, { cache: 'no-store' });
  if (!v.ok || !v.body) throw new Error('Kartan lataus ei onnistunut');
  const lukija = v.body.getReader(), palat = [];
  let n = 0;
  for (; ;) { const { done, value } = await lukija.read(); if (done) break; palat.push(value); n += value.length; edistyy(n); }
  const blob = new Blob(palat);
  if (blob.size !== koko) throw new Error('Kartta latautui vajaana');
  let tallessa = false;
  try { if (varasto) { await varasto.put(osoite, new Response(blob)); tallessa = true; } } catch (e) { }
  return { blob, tallessa };
}
async function lataaKartta() {
  const yht = tieto.koot.reduce((a, b) => a + b, 0), mt = x => Math.round(x / 1e6);
  let ladattu = 0, kaikki = true, verkosta = false;
  $('uudelleen').hidden = true;
  try {
    for (let i = 0; i < tieto.koot.length; i++) {
      if (!paketit[i]) {
        const r = await haePaketti(i, n => {
          verkosta = true; $('lataus').hidden = false; $('palkki').value = 100 * (ladattu + n) / yht;
          $('latausTeksti').textContent = 'Ladataan karttaa puhelimeen: ' + mt(ladattu + n) + ' / ' + mt(yht) + ' Mt';
        });
        paketit[i] = r.blob; kaikki = kaikki && r.tallessa; piirtaja.postMessage({ i, paketti: r.blob }); pohja.taydenna(i);
      }
      ladattu += tieto.koot[i];
    }
    $('lataus').hidden = true;
    if (verkosta) viesti(kaikki ? 'Kartta on tallessa. Se toimii nyt myös ilman verkkoa.' : 'Kartta näkyy, mutta se ei mahtunut puhelimen muistiin. Se vaatii verkon myös seuraavalla kerralla.');
  } catch (e) {
    $('lataus').hidden = false; $('uudelleen').hidden = false;
    $('latausTeksti').textContent = 'Kartan lataus keskeytyi. Kivet ja merkinnät toimivat silti.';
  }
}

// ---- Täpät: kaikki yhdellä piirtopinnalla, joka liikkuu kartan mukana ----
const koko = (k, z) => KOKO[k.arvio] / 2 * (z >= 1.5 ? 1 : z >= -.5 ? .68 : .42);
const Tapat = L.Renderer.extend({
  _initContainer() { this._container = document.createElement('canvas'); this._container.style.pointerEvents = 'none'; },
  _destroyContainer() { this._container.remove(); },
  onAdd(m) { L.Renderer.prototype.onAdd.call(this, m); m.on('move', this._tarkista, this); },
  onRemove(m) { m.off('move', this._tarkista, this); L.Renderer.prototype.onRemove.call(this, m); },
  // Pitkässä vedossa piirretään uudelleen vasta, kun pinnan reuna tulisi näkyviin
  _tarkista() { const m = this._map, a = m.containerPointToLayerPoint([0, 0]); if (!m._animatingZoom && m.getZoom() === this._zoom && !this._bounds.contains(L.bounds(a, a.add(m.getSize())))) this._update(); },
  _update() {
    if (this._map._animatingZoom && this._bounds) return;
    L.Renderer.prototype._update.call(this);
    const c = this._container, b = this._bounds, s = b.getSize(), k = Math.min(3, window.devicePixelRatio || 1), W = Math.round(s.x * k), H = Math.round(s.y * k);
    if (c.width !== W || c.height !== H) { c.width = W; c.height = H; c.style.width = s.x + 'px'; c.style.height = s.y + 'px'; }
    L.DomUtil.setPosition(c, b.min);
    const g = c.getContext('2d'), z = this._map.getZoom();
    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, W, H); g.setTransform(k, 0, 0, k, -b.min.x * k, -b.min.y * k);
    for (const q of nakyvat) { const p = this._map.latLngToLayerPoint([q.n, q.e]); if (p.x > b.min.x - 30 && p.y > b.min.y - 30 && p.x < b.max.x + 30 && p.y < b.max.y + 30) piirraTappa(g, p.x, p.y, q, koko(q, z)); }
  }
});
function piirraTappa(g, x, y, k, r) {
  const ympyra = (s, vari) => { g.beginPath(); g.arc(x, y, s, 0, 7); g.fillStyle = vari; g.fill(); }, reuna = Math.max(1.2, r * .2);
  if (k === valittu) ympyra(r + 5, '#d81b60');
  ympyra(r + 1.3, k.saari ? '#fff' : '#111');
  if (!k.saari) ympyra(r, '#fff');
  ympyra(r - reuna, VARIT[k.arvio]);
  if (k.saari) { g.beginPath(); g.arc(x, y, r - reuna / 2, 0, 7); g.setLineDash([r * .42, r * .3]); g.lineWidth = reuna; g.strokeStyle = '#111'; g.stroke(); g.setLineDash([]); }
  if (kaynnit[k.id]) {
    const s = Math.max(5, r * .75), a = x + r * .85, b = y - r * .85;
    g.beginPath(); g.arc(a, b, s, 0, 7); g.fillStyle = '#fff'; g.fill(); g.lineWidth = 1.3; g.strokeStyle = '#111'; g.stroke();
    g.beginPath(); g.moveTo(a - s * .5, b + s * .05); g.lineTo(a - s * .1, b + s * .45); g.lineTo(a + s * .52, b - s * .4); g.lineWidth = s * .3; g.lineCap = 'round'; g.lineJoin = 'round'; g.strokeStyle = '#0b6b25'; g.stroke(); g.lineCap = 'butt';
  }
}
function lahinTappa(p) {
  let paras = null, d = 26;
  for (const k of nakyvat) { const q = kartta.latLngToContainerPoint([k.n, k.e]), m = Math.hypot(q.x - p.x, q.y - p.y); if (m <= d) { d = m; paras = k; } }
  return paras;
}
function suodata() {
  const n = new Set([...document.querySelectorAll('#arviot input:checked')].map(i => i.value)), vain = $('vainKaymattomat').checked;
  // Parhaat piirretään viimeisinä eli päällimmäisiksi, valittu aivan ylimmäksi
  nakyvat = kivet.filter(k => k === valittu || (n.has(k.arvio) && !(vain && kaynnit[k.id]))).sort((a, b) => (a === valittu) - (b === valittu) || ARVIOT.indexOf(b.arvio) - ARVIOT.indexOf(a.arvio));
  tapat._update();
  $('laskuri').textContent = 'Käyty ' + kivet.filter(k => kaynnit[k.id]).length + ' / ' + kivet.length;
  $('suodataNappi').textContent = nakyvat.length < kivet.length ? 'Suodata (' + nakyvat.length + ')' : 'Suodata';
}

// ---- Laatikko ----
function rivi(otsikko, arvo) { const a = document.createElement('dt'), b = document.createElement('dd'); a.textContent = otsikko; b.textContent = arvo; $('tiedot').append(a, b); }
function naytaTiedot() {
  const k = valittu, kay = kaynnit[k.id];
  $('nimi').textContent = k.nimi + ' ';
  const t = document.createElement('small'); t.textContent = k.id; $('nimi').append(t);
  $('tila').replaceChildren(...[[k.arvio, k.arvio], k.saari && ['Saaressa, tarvitset veneen', ''], kay && ['Käyty ' + suomeksi(kay), '']].filter(Boolean).map(([teksti, luokka]) => { const s = document.createElement('span'); s.textContent = teksti; if (luokka) s.className = luokka; return s; }));
  $('tiedot').replaceChildren();
  rivi('Korkein sivu', luku(k.korkein) + ' m, ' + PUOLI[k.suunta]);
  rivi('Matalin sivu', luku(k.matalin) + ' m');
  rivi('Leveys', luku(k.leveys) + ' m');
  rivi('Jyrkkiä sivuja', k.jyrkat + ' / 8');
  rivi('Mittauksen varmuus', k.varmuus);
  rivi('Lähin tie', matka(k.tie));
  rivi('Polku tai ajoura', matka(k.polku));
  if (oma) rivi('Sinusta linnuntietä', matka(Math.hypot(oma.e - k.e, oma.n - k.n)));
  $('huom').textContent = k.huom;
  $('check').setAttribute('aria-pressed', String(!!kay));
  $('check').textContent = kay ? '✓ Käyty (peru)' : 'Check';
  $('navigoi').href = 'https://www.google.com/maps/dir/?api=1&destination=' + k.lat + ',' + k.lon;
}
function avaa(k) {
  valittu = k; suodata(); naytaTiedot();
  $('suodatin').hidden = true; $('suodataNappi').setAttribute('aria-expanded', 'false');
  $('laatikko').hidden = false; $('laatikko').scrollTop = 0; $('nimi').focus({ preventScroll: true });
  // Siirrä täppä laatikon yläpuolelle, jos se jäisi piiloon
  const p = kartta.latLngToContainerPoint([k.n, k.e]), yla = 80, ala = kartta.getSize().y - $('laatikko').offsetHeight - 30;
  if (p.y > ala || p.y < yla || p.x < 30 || p.x > kartta.getSize().x - 30) kartta.panBy([p.x < 30 || p.x > kartta.getSize().x - 30 ? p.x - kartta.getSize().x / 2 : 0, p.y - (yla + ala) / 2]);
}
function sulje() {
  $('suodatin').hidden = true; $('suodataNappi').setAttribute('aria-expanded', 'false');
  if (!valittu) return;
  valittu = null; $('laatikko').hidden = true; suodata();
}
$('check').onclick = () => {
  const k = valittu, uudet = { ...kaynnit };
  if (uudet[k.id]) delete uudet[k.id]; else uudet[k.id] = tanaan();
  if (!tallenna(uudet)) return;
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => { });
  suodata(); naytaTiedot();
};
$('sulje').onclick = sulje;
$('suodataNappi').onclick = () => { const auki = $('suodatin').hidden; sulje(); $('suodatin').hidden = !auki; $('suodataNappi').setAttribute('aria-expanded', String(auki)); };
$('uudelleen').onclick = lataaKartta;
addEventListener('keydown', e => { if (e.key === 'Escape') sulje(); });

// ---- Oma sijainti ----
let seuranta = null, omaPiste, omaRengas, keskita = false;
$('sijainti').onclick = () => {
  if (!navigator.geolocation) return viesti('Tämä selain ei tue sijaintia.');
  keskita = true;
  if (oma) { keskitaOmaan(); }
  if (seuranta !== null) return;
  if (!oma) viesti('Haetaan sijaintia…');
  seuranta = navigator.geolocation.watchPosition(s => {
    const p = tm35(s.coords.latitude, s.coords.longitude), ll = [p.n, p.e]; oma = p;
    if (!omaPiste) {
      omaRengas = L.circle(ll, { radius: s.coords.accuracy, color: '#1a73e8', weight: 1, fillOpacity: .12, interactive: false }).addTo(kartta);
      omaPiste = L.circleMarker(ll, { radius: 9, color: '#fff', weight: 3, fillColor: '#1a73e8', fillOpacity: 1, interactive: false }).addTo(kartta);
      $('viesti').hidden = true;
    }
    omaRengas.setLatLng(ll).setRadius(s.coords.accuracy); omaPiste.setLatLng(ll); $('sijainti').classList.add('paalla');
    if (keskita) keskitaOmaan();
    if (valittu) naytaTiedot();
  }, e => {
    if (e.code === 1) { navigator.geolocation.clearWatch(seuranta); seuranta = null; $('sijainti').classList.remove('paalla'); viesti('Sijainti on estetty. Salli se selaimen sivustoasetuksista.'); }
    else viesti('Sijaintia ei saatu. Yritä avoimemmalla paikalla.');
  }, { enableHighAccuracy: true, maximumAge: 5000, timeout: 30000 });
};
function keskitaOmaan() {
  keskita = false;
  if (oma.e < tieto.vasen || oma.e > tieto.vasen + tieto.leveys || oma.n > tieto.yla || oma.n < tieto.yla - tieto.korkeus) return viesti('Olet kartan alueen ulkopuolella.');
  kartta.setView([oma.n, oma.e], Math.max(kartta.getZoom(), 3));
}

// ---- Käynnistys ----
(async () => {
  try {
    const [a, b] = await Promise.all(['kivet.json', 'aineisto.json'].map(async f => { const r = await fetch(f); if (!r.ok) throw new Error(f); return r.json(); }));
    kivet = a; tieto = b;
  } catch (e) { $('laskuri').textContent = 'Tietoja ei saatu. Avaa sivu kerran verkossa.'; return; }
  if (!window.OffscreenCanvas || !window.DecompressionStream) { $('laskuri').textContent = 'Selain on liian vanha. Päivitä se ja avaa sivu uudelleen.'; return; }
  piirtaja.postMessage({ tieto: { ruudut: tieto.ruudut, tekstit: tieto.tekstit } });
  luoKartta();
  $('arviot').innerHTML = ARVIOT.map(a => '<label class="rivi"><input type="checkbox" checked value="' + a + '"><i class="' + a + '"></i><span>' + a + ' (' + kivet.filter(k => k.arvio === a).length + ')</span></label>').join('');
  $('suodatin').addEventListener('change', suodata);
  suodata();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => { });
  // Poista edellisten versioiden kartat puhelimen muistista
  if (window.caches) caches.keys().then(l => l.filter(k => k.startsWith('kivikartta-kartta-') && k !== KARTTAVARASTO).forEach(k => caches.delete(k))).catch(() => { });
  lataaKartta();
})();
