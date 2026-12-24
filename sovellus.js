'use strict';
const $ = id => document.getElementById(id);
const ARVIOT = ['Paras', 'Hyvä', 'Mahdollinen', 'Matala', 'Tunnettu'];
const KOKO = { Paras: 26, Hyvä: 23, Mahdollinen: 20, Matala: 18, Tunnettu: 20 };
const PUOLI = { pohjoinen: 'pohjoispuoli', koillinen: 'koillispuoli', itä: 'itäpuoli', kaakko: 'kaakkoispuoli', etelä: 'eteläpuoli', lounas: 'lounaispuoli', länsi: 'länsipuoli', luode: 'luoteispuoli' };
const CHECK = '<svg viewBox="0 0 12 12" fill="none" stroke="#0b6b25" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 6.5 5 9.5 10 3"/></svg>';
const KARTTAVARASTO = 'kivikartta-kartta-v2'; // vaihda numero, jos karttapaketit muuttuvat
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

let kartta, kivet = [], tapat = new Map(), valittu = null, tieto, paketit = [], tasot = [], oma = null;

function luoKartta() {
  // Kartan koordinaatit ovat metrejä (pohjoinen, itä); tasolla 0 yksi pikseli on 16 m
  const crs = L.extend({}, L.CRS.Simple, { transformation: new L.Transformation(1 / 16, -tieto.vasen / 16, -1 / 16, tieto.yla / 16) });
  const rajat = L.latLngBounds([tieto.yla - tieto.korkeus, tieto.vasen], [tieto.yla, tieto.vasen + tieto.leveys]);
  kartta = L.map('kartta', { crs, minZoom: -3.5, maxZoom: 6, zoomSnap: .25, zoomControl: false, maxBounds: rajat.pad(.15), attributionControl: false });
  L.control.attribution({ prefix: false, position: 'bottomleft' }).addAttribution('Peruskartta 2025 © Maanmittauslaitos, CC BY 4.0, muokattu').addTo(kartta);
  // Kauempaa katsottuna täpät pienenevät, jotta ne eivät peitä toisiaan.
  const pienet = () => { const z = kartta.getZoom(), c = kartta.getContainer().classList; c.toggle('kaukana', z < 1.5 && z >= -.5); c.toggle('kaukaisin', z < -.5); };
  kartta.on('zoomend', pienet);
  // Aloitus: viimeksi katsottu kohta, muuten koko alue
  let nakyma = null;
  try { nakyma = JSON.parse(localStorage.getItem('kivikartta-nakyma-v1')); } catch (e) { }
  if (nakyma && nakyma.every(Number.isFinite) && rajat.contains([nakyma[0], nakyma[1]])) kartta.setView([nakyma[0], nakyma[1]], nakyma[2]);
  else kartta.fitBounds(L.latLngBounds(kivet.map(k => [k.n, k.e])), { paddingTopLeft: [14, 70], paddingBottomRight: [14, 40] });
  kartta.on('moveend', () => { const p = kartta.getCenter(); try { localStorage.setItem('kivikartta-nakyma-v1', JSON.stringify([p.lat, p.lng, kartta.getZoom()])); } catch (e) { } });
  pienet();
  kartta.on('click', sulje);
}

const Palat = L.GridLayer.extend({
  createTile(c, valmis) {
    const img = document.createElement('img'), p = tieto.palat[c.z + '_' + c.x + '_' + c.y];
    img.alt = '';
    if (!p || !paketit[p[0]]) { setTimeout(() => valmis(null, img)); return img; }
    const url = URL.createObjectURL(paketit[p[0]].slice(p[1], p[1] + p[2], 'image/png'));
    img.onload = () => { URL.revokeObjectURL(url); valmis(null, img); };
    img.onerror = () => { URL.revokeObjectURL(url); img.removeAttribute('src'); valmis(new Error('karttapala'), img); };
    img.src = url;
    return img;
  }
});
function piirraKartta() {
  // Koko alue on mukana karkeana (tasot 0-1), kivien ympäristö tarkkana (tasot 2-4) sen päällä
  const uudet = [new Palat({ tileSize: 500, minNativeZoom: 0, maxNativeZoom: 1, minZoom: -4, maxZoom: 6, zIndex: 1 })];
  for (const z of [2, 3, 4]) if (tieto.tasot[z].some(i => paketit[i])) uudet.push(new Palat({ tileSize: 500, minZoom: z, maxNativeZoom: z, maxZoom: 6, zIndex: z }));
  uudet.forEach(t => t.addTo(kartta));
  tasot.forEach(t => t.remove());
  tasot = uudet;
}

// ---- Karttapaketit: ensin puhelimen muistista, muuten verkosta ----
async function haePaketti(i, edistyy) {
  const osoite = 'kartta-' + i + '.bin', koko = tieto.koot[i];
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
  let pohja = 0, kaikki = true, verkosta = false;
  $('uudelleen').hidden = true;
  try {
    for (let i = 0; i < tieto.koot.length; i++) {
      if (!paketit[i]) {
        const r = await haePaketti(i, n => {
          verkosta = true; $('lataus').hidden = false; $('palkki').value = 100 * (pohja + n) / yht;
          $('latausTeksti').textContent = 'Ladataan karttaa puhelimeen: ' + mt(pohja + n) + ' / ' + mt(yht) + ' Mt';
        });
        paketit[i] = r.blob; kaikki = kaikki && r.tallessa; piirraKartta();
      }
      pohja += tieto.koot[i];
    }
    $('lataus').hidden = true;
    if (verkosta) viesti(kaikki ? 'Kartta on tallessa. Se toimii nyt myös ilman verkkoa.' : 'Kartta näkyy, mutta se ei mahtunut puhelimen muistiin. Se vaatii verkon myös seuraavalla kerralla.');
  } catch (e) {
    $('lataus').hidden = false; $('uudelleen').hidden = false;
    $('latausTeksti').textContent = 'Kartan lataus keskeytyi. Kivet ja merkinnät toimivat silti.';
  }
}

// ---- Täpät ----
function kuvake(k) {
  const s = KOKO[k.arvio], el = document.createElement('div');
  el.innerHTML = '<b class="' + k.arvio + '" style="width:' + s + 'px;height:' + s + 'px">' + (kaynnit[k.id] ? '<em>' + CHECK + '</em>' : '') + '</b>';
  return L.divIcon({ className: 'tappa' + (k.saari ? ' saari' : '') + (k === valittu ? ' valittu' : ''), html: el.innerHTML, iconSize: [44, 44], iconAnchor: [22, 22] });
}
function paivitaTappa(k) {
  const m = tapat.get(k.id), nimi = k.nimi + ' ' + k.id + ', ' + k.arvio + (kaynnit[k.id] ? ', käyty' : '');
  m.setIcon(kuvake(k)); m.setZIndexOffset(k === valittu ? 10000 : (ARVIOT.length - ARVIOT.indexOf(k.arvio)) * 100);
  const el = m.getElement(); if (el) { el.setAttribute('aria-label', nimi); el.setAttribute('role', 'button'); }
}
function suodata() {
  const n = new Set([...document.querySelectorAll('#arviot input:checked')].map(i => i.value)), vain = $('vainKaymattomat').checked;
  let nakyvissa = 0;
  for (const k of kivet) {
    const m = tapat.get(k.id), nayta = k === valittu || (n.has(k.arvio) && !(vain && kaynnit[k.id]));
    if (nayta) { nakyvissa++; if (!kartta.hasLayer(m)) { m.addTo(kartta); paivitaTappa(k); } } else m.remove();
  }
  $('laskuri').textContent = 'Käyty ' + kivet.filter(k => kaynnit[k.id]).length + ' / ' + kivet.length;
  $('suodataNappi').textContent = nakyvissa < kivet.length ? 'Suodata (' + nakyvissa + ')' : 'Suodata';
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
  const ed = valittu; valittu = k;
  if (ed && ed !== k) paivitaTappa(ed);
  paivitaTappa(k); suodata(); naytaTiedot();
  $('suodatin').hidden = true; $('suodataNappi').setAttribute('aria-expanded', 'false');
  $('laatikko').hidden = false; $('laatikko').scrollTop = 0; $('nimi').focus({ preventScroll: true });
  // Siirrä täppä laatikon yläpuolelle, jos se jäisi piiloon
  const p = kartta.latLngToContainerPoint([k.n, k.e]), yla = 80, ala = kartta.getSize().y - $('laatikko').offsetHeight - 30;
  if (p.y > ala || p.y < yla || p.x < 30 || p.x > kartta.getSize().x - 30) kartta.panBy([p.x < 30 || p.x > kartta.getSize().x - 30 ? p.x - kartta.getSize().x / 2 : 0, p.y - (yla + ala) / 2]);
}
function sulje() {
  $('suodatin').hidden = true; $('suodataNappi').setAttribute('aria-expanded', 'false');
  if (!valittu) return;
  const k = valittu; valittu = null; $('laatikko').hidden = true; paivitaTappa(k); suodata();
}
$('check').onclick = () => {
  const k = valittu, uudet = { ...kaynnit };
  if (uudet[k.id]) delete uudet[k.id]; else uudet[k.id] = tanaan();
  if (!tallenna(uudet)) return;
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => { });
  paivitaTappa(k); suodata(); naytaTiedot();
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
    const [a, b] = await Promise.all(['kivet.json', 'kartta.json'].map(async f => { const r = await fetch(f); if (!r.ok) throw new Error(f); return r.json(); }));
    kivet = a; tieto = b;
  } catch (e) { $('laskuri').textContent = 'Tietoja ei saatu. Avaa sivu kerran verkossa.'; return; }
  luoKartta();
  for (const k of kivet) { const m = L.marker([k.n, k.e], { icon: kuvake(k), keyboard: true, alt: '' }).on('click', () => avaa(k)); tapat.set(k.id, m); }
  $('arviot').innerHTML = ARVIOT.map(a => '<label class="rivi"><input type="checkbox" checked value="' + a + '"><i class="' + a + '"></i><span>' + a + ' (' + kivet.filter(k => k.arvio === a).length + ')</span></label>').join('');
  $('suodatin').addEventListener('change', suodata);
  suodata();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => { });
  lataaKartta();
})();
