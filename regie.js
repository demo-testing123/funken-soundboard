/* START IT SMART – Regiezentrale „Aus einem Funken entsteht Zukunft“.
 * Grundsatz: Die Software kennt das Drehbuch, der Kollege bestimmt das Tempo.
 *  - Nur der Startknopf (Leertaste) startet etwas – immer genau den markierten Einsatz.
 *  - Nach dem Ende wird der nächste Einsatz markiert, nie gestartet. Kein Start nach Sprung, Neuladen oder Wiederverbindung.
 *  - Stopp markiert nicht als gespielt. Fehlende Dateien erscheinen nie als gespielt.
 *  - Sprache und Musik kommen aus diesem Fenster (Web Audio), der Film samt Ton aus der Leinwand.
 * Bewährte Bausteine aus dem bisherigen SMARTy-Soundboard (nur gelesen, nicht verändert): ladeAlle, spiele/stopp/ausklingend,
 * beendet, Tastenschutz (Eingabefelder, gehaltene Taste, Leertaste klickt keinen Knopf), Beamerverbindung über BroadcastChannel.
 * ?medien=<ordner>/  Medien aus einem anderen Ordner (nur für die automatische Prüfung, wird rot angezeigt)
 * ?pruefung=1        Prüfschnittstelle für werkzeuge/test */
'use strict';
(() => {
  const F = window.FUNKEN;
  const $ = (s, r = document) => r.querySelector(s);
  const q = new URLSearchParams(location.search);
  const PRUEFUNG = q.has('pruefung');
  const BASIS = (() => { const b = q.get('medien') || ''; return /^[\w\-./]*$/.test(b) && !b.includes('..') && !b.startsWith('/') ? b : ''; })();
  const medienUrl = (p) => new URL(BASIS + p, location.href).href;
  // Prüfmodus: eigener Speicher und eigener Kanal – stört nie eine echte Regie oder Leinwand im selben Browser
  const SP = PRUEFUNG ? 'funken.pruefung.' : 'funken.';
  const KANAL = F.KANAL + (PRUEFUNG ? '-pruefung' : '');
  if (PRUEFUNG) document.getElementById('vorschau').src = 'leinwand.html?vorschau=1&pruefung=1';
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const sek = (t) => (Math.round(t * 10) / 10).toFixed(1).replace('.', ',') + ' s';
  const mmss = (s) => `${Math.floor((s || 0) / 60)}:${String(Math.floor((s || 0) % 60)).padStart(2, '0')}`;
  const dauerText = (t) => (t >= 60 ? mmss(t) : sek(t));
  const klemme = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
  const speicher = {
    get(k, d) { try { const v = localStorage.getItem(SP + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem(SP + k, JSON.stringify(v)); } catch { /* privat */ } },
    del(k) { try { localStorage.removeItem(SP + k); } catch { /* privat */ } },
  };
  const sitzung = {
    get(k, d) { try { const v = sessionStorage.getItem(SP + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { sessionStorage.setItem(SP + k, JSON.stringify(v)); } catch { /* privat */ } },
  };
  const MOTIVNAME = { eroeffnung: 'Eröffnungsbild', funke: 'Funke', bildung: 'Bildung', netz: 'Netzwerk', botschaft: 'Schlussbotschaft', absender: 'Abschlussfolie (QR)' };
  const motivName = (s) => (s ? (s.motiv === 'bildung' ? `Bildung Gruppe ${s.gruppe}` : MOTIVNAME[s.motiv] || s.motiv) : '–');

  // ------------------------------------------------------------ Zustand
  let SZENEN = [], EINTRAEGE = [], CUES = [], MEDIEN = null, STIMMEN = {}, geladen = false;
  const status = new Map(Object.entries(speicher.get('status', {})));   // id → gespielt | simuliert | unterbrochen
  let ziel = 0;                         // Index des markierten Einsatzes in CUES
  let lauf = null;                      // { c, art: sprache|sim|film, … }
  let gestoppt = null;                  // { id, bei } – zuletzt gestoppter Einsatz
  let letzterGestartet = speicher.get('letzter', null);
  let letzterStartMs = -1e9;
  let modus = sitzung.get('modus', 'show');
  let soll = { motiv: 'eroeffnung', gruppe: 0, ...speicher.get('soll', {}), ki: false };
  let leuchtkraft = speicher.get('leuchtkraft', 1);
  let schrift = speicher.get('schrift', 1);
  let showStart = speicher.get('showStart', null);
  const vol = { sprache: 1, film: 0.9, musik: 0.35 };
  let musik = null;                     // { src, g, sim }
  let musikStatus = 'laedt', musikPuffer = null, filmDatei = 'laedt', logoOk = null, qrOk = null;
  const bildungListe = {};              // gruppe → [urls]
  let meldungBis = 0;

  // ------------------------------------------------------------ Audio (Web Audio): Sprache, Musik mit Absenkung, Not-Stopp
  let ctx = null, master, sprachBus, analyser, musikBus, musikDuck;
  const quellen = new Set();            // alle laufenden oder ausklingenden Quellen
  function audio() {
    if (ctx) return ctx;
    ctx = new AudioContext();
    master = ctx.createGain(); master.connect(ctx.destination);
    sprachBus = ctx.createGain(); analyser = ctx.createAnalyser(); analyser.fftSize = 1024;
    sprachBus.connect(analyser); analyser.connect(master);
    musikBus = ctx.createGain(); musikDuck = ctx.createGain();
    musikBus.connect(musikDuck); musikDuck.connect(master);
    ctx.onstatechange = () => tonsperreZeigen();
    lautstaerkenSetzen();
    return ctx;
  }
  const tonFrei = () => ctx && ctx.state === 'running';
  function tonFreigeben() { audio(); if (ctx.state !== 'running') ctx.resume().catch(() => {}); }
  function lautstaerkenSetzen() {
    if (!ctx) return;
    sprachBus.gain.setTargetAtTime(vol.sprache, ctx.currentTime, .02);
    musikBus.gain.setTargetAtTime(vol.musik, ctx.currentTime, .05);
  }
  function ducken(an) {
    if (!ctx) return;
    const db = (MEDIEN && MEDIEN.musik.unter_sprache_db) || -12;
    const t = ctx.currentTime, z = an ? Math.pow(10, db / 20) : 1;
    musikDuck.gain.cancelScheduledValues(t);
    musikDuck.gain.setValueAtTime(musikDuck.gain.value, t);
    musikDuck.gain.linearRampToValueAtTime(z, t + (an ? .3 : 1.2));
  }
  function stoppeAusklingende() {
    for (const s of [...quellen]) if (s.ausklingend) { try { s.stop(); } catch { /* aus */ } quellen.delete(s); }
  }
  function neueQuelle(puffer, ziel, schleife) {
    const src = ctx.createBufferSource(); src.buffer = puffer; src.loop = !!schleife;
    const g = ctx.createGain(); src.connect(g); g.connect(ziel);
    quellen.add(src);
    src.addEventListener('ended', () => quellen.delete(src));
    return { src, g };
  }
  /* Robo-Kette – unverändert aus dem Kinderuni-Soundboard (regie.js, Commit 320aa16): trocken + Ringmodulator (55 Hz)
     + metallischer Kammfilter (7 ms), danach Präsenz-EQ (3 kHz) und leichter Kompressor.
     a = Anteil laut daten/stimmen.json "robo" (SMARTy seit Killian 0 = kein Robo-Effekt; KI 0 = nur EQ und Kompressor).
     Einzige Ergänzung: gibt auch den Kompressor zurück, damit stimmen.json "kompressor" ihn sanfter stellen kann. */
  function baueKette(c, a, ziel) {
    const input = c.createGain();
    const hp = c.createBiquadFilter(); hp.type = 'highpass';
    input.connect(hp);
    const dry = c.createGain();
    const ring = c.createGain(); ring.gain.value = 0;
    const osc = c.createOscillator(); osc.type = 'sine'; osc.frequency.value = 55;
    osc.connect(ring.gain); osc.start();
    const ringOut = c.createGain();
    const delay = c.createDelay(0.05); delay.delayTime.value = 0.007;
    const fb = c.createGain(); fb.gain.value = 0.5;
    const combOut = c.createGain();
    hp.connect(dry);
    hp.connect(ring); ring.connect(ringOut);
    hp.connect(delay); delay.connect(fb); fb.connect(delay); delay.connect(combOut);
    const sum = c.createGain();
    dry.connect(sum); ringOut.connect(sum); combOut.connect(sum);
    const presence = c.createBiquadFilter();
    presence.type = 'peaking'; presence.frequency.value = 3000; presence.Q.value = 0.9; presence.gain.value = 2.5;
    const comp = c.createDynamicsCompressor();
    comp.threshold.value = -20; comp.knee.value = 8; comp.ratio.value = 3;
    comp.attack.value = 0.004; comp.release.value = 0.15;
    const out = c.createGain(); out.gain.value = 1.1;
    sum.connect(presence); presence.connect(comp); comp.connect(out); out.connect(ziel);
    dry.gain.value = 1 - 0.45 * a; ringOut.gain.value = 0.9 * a; combOut.gain.value = 0.7 * a; hp.frequency.value = 60 + 80 * a;
    return { input, comp };
  }
  const ketten = new Map();
  function stimmKette(sprecher) {
    if (!ketten.has(sprecher)) {
      const st = STIMMEN[sprecher] || {}, k = baueKette(audio(), st.robo || 0, sprachBus);
      if (st.kompressor) { k.comp.threshold.value = st.kompressor.schwelle; k.comp.ratio.value = st.kompressor.verhaeltnis; }
      ketten.set(sprecher, k);
    }
    return ketten.get(sprecher).input;
  }

  // ------------------------------------------------------------ Laden
  async function json(url) {
    const r = await fetch(url, { cache: 'no-store' });
    if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
    return r.json();
  }
  async function start() {
    let ab;
    try { [ab, MEDIEN, STIMMEN] = await Promise.all([json('daten/ablauf.json'), json('daten/medien.json'), json('daten/stimmen.json').catch(() => ({}))]); }
    catch (e) { meldung(`Die Ablaufdatei konnte nicht geladen werden (${e.message}). Über START.bat starten und neu laden.`, 'warn', 1e9); $('#zstand').textContent = 'FEHLER'; return; }
    Object.assign(vol, MEDIEN.lautstaerke || {}, speicher.get('vol', {}));
    SZENEN = ab.szenen; EINTRAEGE = ab.eintraege;
    CUES = EINTRAEGE.filter((e) => ['sprache', 'film', 'bild', 'musik'].includes(e.art)).map((e, i) => ({
      e, i, id: e.id, art: e.art, szene: e.szene, buchstabe: e.taste.buchstabe,
      medium: e.art === 'sprache' ? 'laedt' : e.art === 'film' ? 'laedt' : e.art === 'musik' ? (e.aktion === 'an' ? 'laedt' : 'keins') : 'keins',
      dauer: 0, puffer: null, el: null,
    }));
    const gemerkt = CUES.findIndex((c) => c.id === speicher.get('ziel', null));
    ziel = gemerkt >= 0 ? gemerkt : 0;
    // Wurde die Regie während eines Clips neu geladen? Dann ist er unterbrochen – nie gespielt, nie automatisch wieder gestartet.
    const laufend = speicher.get('laufend', null);
    if (laufend && laufend.art !== 'film') {
      status.set(laufend.id, 'unterbrochen'); statusSpeichern();
      const i = CUES.findIndex((c) => c.id === laufend.id); if (i >= 0) ziel = i;
      speicher.del('laufend');
      meldung(`Die Regie wurde neu geladen, während ${laufend.id} lief. ${laufend.id} ist als „unterbrochen“ markiert und nicht gestartet.`, 'warn', 12000);
    }
    if (laufend && laufend.art === 'film') filmNachNeuladen = laufend;
    audio();
    ablaufBauen();
    geladen = true;
    sendeZustand();
    aktualisieren(true);
    ladeAlle();
  }

  // Alle Clips laden und dekodieren (4 gleichzeitig) – danach startet jeder Clip ohne Verzögerung. Dauer aus der Datei.
  async function ladeAlle() {
    const warte = CUES.filter((c) => c.art === 'sprache');
    const arbeiter = async () => {
      while (warte.length) {
        const c = warte.shift();
        c.medium = await dekodiere(c.e.datei, (p) => { c.puffer = p; c.dauer = p.duration; });
        zeigeZeile(c);
      }
    };
    const musikCue = CUES.find((c) => c.art === 'musik' && c.e.aktion === 'an');
    const musikLaden = (async () => {
      musikStatus = await dekodiere(MEDIEN.musik.datei, (p) => { musikPuffer = p; });
      for (const c of CUES) if (c.art === 'musik' && c.e.aktion === 'an') { c.medium = musikStatus; c.dauer = musikPuffer ? musikPuffer.duration : 0; }
      if (musikCue) zeigeZeile(musikCue);
    })();
    const filmPruefen = (async () => {
      filmDatei = await vorhanden(MEDIEN.film.datei);
      const c = CUES.find((x) => x.art === 'film');
      if (c && filmDatei === 'ok') c.dauer = await new Promise((ok) => {   // tatsächliche Filmdauer für das Dashboard
        const v = document.createElement('video'); v.preload = 'metadata'; v.muted = true;
        v.onloadedmetadata = () => { ok(v.duration || 0); v.removeAttribute('src'); v.load(); }; v.onerror = () => ok(0);
        setTimeout(() => ok(0), 8000); v.src = medienUrl(MEDIEN.film.datei);
      });
      if (c) { c.medium = filmDatei; zeigeZeile(c); }
    })();
    const bildungLaden = bildungListen();
    const logo = new Image(); logo.onload = () => { logoOk = true; medienTabelle(); }; logo.onerror = () => { logoOk = false; medienTabelle(); }; logo.src = MEDIEN.logo;
    const qr = new Image(); qr.onload = () => { qrOk = true; medienTabelle(); }; qr.onerror = () => { qrOk = false; medienTabelle(); }; qr.src = MEDIEN.qr;
    await Promise.all([...[0, 1, 2, 3].map(arbeiter), musikLaden, filmPruefen, bildungLaden]);
    vorladen();
    aktualisieren();
  }
  async function dekodiere(pfad, fertig) {
    try {
      const r = await fetch(medienUrl(pfad), { cache: 'no-store' });
      if (r.status === 404) return 'fehlt';
      if (!r.ok) return 'fehlt';
      const daten = await r.arrayBuffer();
      if (!daten.byteLength) return 'defekt';
      const p = await audio().decodeAudioData(daten);
      if (!(p.duration > 0)) return 'defekt';
      fertig(p);
      return 'ok';
    } catch { return 'defekt'; }
  }
  async function vorhanden(pfad) {
    try { const r = await fetch(medienUrl(pfad), { method: 'HEAD', cache: 'no-store' }); return r.ok ? 'ok' : 'fehlt'; } catch { return 'fehlt'; }
  }
  // Bildungsgruppen: alle Fotos und stummen Videos im Ordner, in Namensreihenfolge (Dateiliste vom lokalen Server)
  async function bildungListen() {
    for (const gr of MEDIEN.bildung.gruppen) {
      let namen = [];
      try {
        const r = await fetch(medienUrl(gr.ordner), { cache: 'no-store' });
        if (r.ok) {
          const html = await r.text();
          namen = [...html.matchAll(/href="([^"?#]+)"/gi)].map((m) => { try { return decodeURIComponent(m[1]); } catch { return m[1]; } })
            .map((n) => n.split('/').filter(Boolean).pop() || '')
            .filter((n) => /\.(jpe?g|png|webp|mp4|webm|m4v)$/i.test(n) && !n.startsWith('.'));
        }
      } catch { /* Ordner fehlt */ }
      namen = [...new Set(namen)].sort((a, b) => a.localeCompare(b, 'de', { numeric: true }));
      bildungListe[gr.gruppe] = namen.map((n) => medienUrl(gr.ordner + encodeURIComponent(n)));
    }
  }
  function vorladen() {
    if (!MEDIEN) return;
    kanal.postMessage({ typ: 'vorladen', film: medienUrl(MEDIEN.film.datei), bildung: bildungListe, einstellungen: MEDIEN.bildung });
  }

  // ------------------------------------------------------------ Ablauf (vollständiger Live-Text)
  function ablaufBauen() {
    const box = $('#ablauf'); box.innerHTML = '';
    let szene = 0;
    const mark = new Map();               // MENSCH-Eintrag → Stichwort zum Hervorheben
    EINTRAEGE.forEach((e, i) => {
      if (!['sprache', 'film', 'bild', 'musik'].includes(e.art) || !e.stichwort) return;
      for (let j = i - 1; j >= 0; j--) {
        const v = EINTRAEGE[j];
        if (v.art === 'mensch') { if (v.text.includes(e.stichwort)) mark.set(v, e.stichwort); break; }
        if (v.art === 'sprache' || v.art === 'film') break;
      }
    });
    for (const e of EINTRAEGE) {
      if (e.szene !== szene) {
        szene = e.szene;
        const s = SZENEN.find((x) => x.nr === szene) || {};
        const d = document.createElement('div');
        d.className = 'kopfz'; d.id = 'szene' + szene;
        d.innerHTML = `<span class="nr">${String(szene).padStart(2, '0')}</span><b>${esc(s.titel)}</b><span>${esc(s.hinweis)}</span>`;
        box.append(d);
      }
      const d = document.createElement('div');
      if (e.art === 'mensch') {
        d.className = 'z mensch';
        const m = mark.get(e);
        const t = m ? esc(e.text).replace(esc(m), `<mark title="Stichwort für den nächsten Einsatz">${esc(m)}</mark>`) : esc(e.text);
        d.innerHTML = `<span class="wer">MENSCH</span><p>${t}</p>`;
      } else if (e.art === 'regie') {
        d.className = 'z regie'; d.innerHTML = `<span class="wer"></span><p>${esc(e.text)}</p>`;
      } else {
        const c = CUES.find((x) => x.e === e);
        c.el = d;
        const art = e.art === 'sprache' ? (e.sprecher === 'KI' ? 'ki' : 'smarty') : e.art;
        const wer = e.art === 'sprache' ? e.sprecher : e.art === 'film' ? 'FILM' : e.art === 'bild' ? 'BILD' : 'MUSIK';
        d.className = `z cue ${art}`;
        d.dataset.i = c.i;
        d.title = 'Klick: als nächsten Einsatz markieren (startet nichts)';
        d.innerHTML = `<span class="wer"><span class="id">${esc(e.id.replace('-', '·'))}</span><span class="sp">${wer}</span></span>
          <p>${esc(e.text || e.titel)}${wirkung(c) ? `<small>◆ ${esc(wirkung(c))}</small>` : ''}</p>
          <span class="rechts"><span>${e.szene} · <kbd>${c.buchstabe}</kbd></span><span class="dauer">–</span><span class="medium"></span><span class="status"></span></span>`;
      }
      box.append(d);
    }
    box.addEventListener('click', (ev) => {
      const z = ev.target.closest('.cue'); if (!z) return;
      markiere(Number(z.dataset.i));
    });
    $('#szenen').innerHTML = SZENEN.map((s) => `<button data-szene="${s.nr}" title="${String(s.nr).padStart(2, '0')} ${esc(s.titel)} – markiert den ersten Einsatz (startet nichts)">${s.nr}</button>`).join('');
    $('#szenen').addEventListener('click', (ev) => { const b = ev.target.closest('button'); if (b) markiereSzene(Number(b.dataset.szene)); });
  }
  function wirkung(c) {
    const e = c.e;
    if (e.art === 'sprache' && e.sprecher === 'KI') return 'Leinwand: KI-Licht, danach automatisch zurück zum vorherigen Bild';
    if (e.art === 'film') return 'Film mit eingebettetem Sprecher und Musik · endet im goldenen Funken · danach startet nichts';
    if (e.art === 'bild') return 'Bild-Impuls ohne Ton · weiche Überblendung';
    if (e.art === 'musik') return e.aktion === 'an' ? 'Musik blendet ein, läuft in Schleife, unter Sprache abgesenkt, zum Schlussmotiv leicht angehoben' : 'Musik blendet langsam aus';
    return '';
  }

  // ------------------------------------------------------------ Markieren (startet nie etwas)
  function markiere(i, scroll = true) {
    if (!CUES.length) return;
    ziel = klemme(i, 0, CUES.length);     // CUES.length = hinter dem letzten Einsatz (Ende)
    if (gestoppt && (!CUES[ziel] || CUES[ziel].id !== gestoppt.id)) gestoppt = null;
    speicher.set('ziel', CUES[ziel] ? CUES[ziel].id : null);
    aktualisieren(scroll);
  }
  function markiereSzene(nr) { const i = CUES.findIndex((c) => c.szene === nr); if (i >= 0) markiere(i); }
  function markiereBuchstabe(b) {
    const sz = (CUES[ziel] || CUES[CUES.length - 1]).szene;
    const i = CUES.findIndex((c) => c.szene === sz && c.buchstabe === b.toUpperCase());
    if (i >= 0) markiere(i); else meldung(`In Szene 0${sz} gibt es keinen Einsatz ${b.toUpperCase()}.`, 'info', 2500);
  }
  function markiereLetzten() {
    const i = CUES.findIndex((c) => c.id === letzterGestartet);
    if (i >= 0) markiere(i); else meldung('Es wurde noch kein Einsatz gestartet.', 'info', 2500);
  }

  // ------------------------------------------------------------ Start (einziger Weg, etwas auszulösen)
  function startPruefung(c, quelle) {
    if (!geladen) return { ok: false, grund: 'Ablauf lädt noch' };
    if (!c) return { ok: false, grund: 'Ende des Ablaufs' };
    if (lauf && c.art !== 'bild') return { ok: false, grund: `läuft noch: ${lauf.c.id} – erst stoppen` };
    if (c.art === 'sprache') {
      if (c.medium === 'ok') {
        if (!tonFrei() && quelle === 'leinwand') return { ok: false, grund: 'Ton der Regie gesperrt – einmal in die Regie klicken' };
        return { ok: true };
      }
      if (c.medium === 'laedt') return { ok: false, grund: 'Datei wird noch geladen' };
      if (modus === 'test') return { ok: true, sim: true };
      return { ok: false, grund: c.medium === 'defekt' ? 'Kann nicht starten – Datei defekt' : 'Kann nicht starten – Datei fehlt' };
    }
    if (c.art === 'film') {
      const lw = leinwandAktiv();
      const filmStatus = filmMedium();
      if (filmStatus === 'ok') {
        if (!lw) return { ok: false, grund: 'Leinwand nicht verbunden' };
        if (!lw.freigegeben) return { ok: false, grund: 'Leinwand nicht freigegeben – dort einmal klicken' };
        if (lw.geladen.film !== 'ok') return { ok: false, grund: lw.geladen.film === 'laedt' ? 'Film lädt noch in der Leinwand' : 'Film in der Leinwand nicht geladen' };
        return { ok: true };
      }
      if (filmStatus === 'laedt') return { ok: false, grund: 'Film wird noch geprüft' };
      if (modus === 'test') return { ok: true, sim: true };
      return { ok: false, grund: filmStatus === 'defekt' ? 'Kann nicht starten – Film defekt' : 'Kann nicht starten – Filmdatei fehlt' };
    }
    if (c.art === 'musik' && c.e.aktion === 'an') {
      if (musik) return { ok: false, grund: 'Musik läuft bereits' };
      if (musikStatus === 'ok') return { ok: true };
      if (musikStatus === 'laedt') return { ok: false, grund: 'Musik wird noch geladen' };
      if (modus === 'test') return { ok: true, sim: true };
      return { ok: false, grund: 'Kann nicht starten – Musikdatei fehlt' };
    }
    return { ok: true };
  }
  function filmMedium() {
    const lw = leinwandAktiv();
    if (lw && lw.geladen && lw.geladen.film === 'defekt') return 'defekt';
    return filmDatei;
  }

  let goWartet = false;
  async function go(quelle) {
    const jetztMs = performance.now();
    if (jetztMs - letzterStartMs < 800 || goWartet) return;   // versehentlicher Doppelstart
    const c = CUES[ziel];
    const p = startPruefung(c, quelle);
    if (!p.ok) { abgelehnt(p.grund); return; }
    letzterStartMs = jetztMs;
    // Ton erst starten, wenn der Browser ihn wirklich freigibt – nie verspätet nach einem späteren Klick
    if (!p.sim && (c.art === 'sprache' || (c.art === 'musik' && c.e.aktion === 'an')) && !tonFrei()) {
      goWartet = true;
      tonFreigeben();
      await Promise.race([ctx.resume().catch(() => {}), new Promise((r) => setTimeout(r, 600))]);
      goWartet = false;
      if (!tonFrei()) { abgelehnt('Ton der Regie ist gesperrt – einmal in die Regie klicken, dann erneut starten'); return; }
      if (CUES[ziel] !== c || !startPruefung(c, quelle).ok) return;
    }
    tonFreigeben();
    letzterGestartet = c.id; speicher.set('letzter', c.id);
    gestoppt = null;
    if (c.art === 'sprache') { if (p.sim) simuliere(c); else spieleSprache(c); }
    else if (c.art === 'film') starteFilm(c, p.sim);
    else if (c.art === 'bild') bildImpuls(c);
    else if (c.art === 'musik') musikImpuls(c, p.sim);
    aktualisieren(true);
  }
  function abgelehnt(grund) {
    const b = $('#start'); b.classList.remove('ruck'); void b.offsetWidth; b.classList.add('ruck');
    meldung(grund, 'warn', 3500);
  }

  function spieleSprache(c) {
    audio();
    stoppeAusklingende();
    const { src, g } = neueQuelle(c.puffer, stimmKette(c.e.sprecher));
    const t0 = ctx.currentTime + 0.01;
    src.start(t0);
    src.addEventListener('ended', () => { if (lauf && lauf.src === src) beendet(); });
    lauf = { c, art: 'sprache', src, g, t0, dauer: c.dauer };
    speicher.set('laufend', { id: c.id, art: 'sprache' });
    ducken(true);
    if (c.e.sprecher === 'KI') kiLicht(true);
  }
  function simuliere(c) {
    const zps = (MEDIEN.simulation && MEDIEN.simulation.zeichen_pro_sekunde) || 14;
    lauf = { c, art: 'sim', t0: performance.now() / 1000, dauer: Math.max(1.5, c.e.text.length / zps + .6) };
    speicher.set('laufend', { id: c.id, art: 'sim' });
    ducken(true);
    if (c.e.sprecher === 'KI') kiLicht(true);
  }
  function position() {
    if (!lauf) return 0;
    if (lauf.art === 'sprache') return klemme(ctx.currentTime - lauf.t0, 0, lauf.dauer);
    if (lauf.art === 'sim' || (lauf.art === 'film' && lauf.lokal)) return klemme(performance.now() / 1000 - lauf.t0, 0, lauf.dauer);
    if (lauf.art === 'film') { const f = LW.status && LW.status.film; return f && f.auftrag === lauf.auftrag ? f.zeit : 0; }
    return 0;
  }
  function laufDauer() {
    if (!lauf) return 0;
    if (lauf.art === 'film' && !lauf.lokal) { const f = LW.status && LW.status.film; return (f && f.auftrag === lauf.auftrag && f.dauer) || lauf.dauer || 0; }
    return lauf.dauer;
  }
  function beendet() {
    const l = lauf; if (!l) return;
    lauf = null;
    status.set(l.c.id, l.art === 'sim' || l.sim ? 'simuliert' : 'gespielt'); statusSpeichern();
    speicher.del('laufend');
    ducken(false);
    if (l.art !== 'film') kiLicht(false);
    if (ziel === l.c.i) markiere(l.c.i + 1);             // nächsten Einsatz markieren – NICHT starten
    else aktualisieren();
  }
  function stopp() {
    if (!lauf) return false;
    const l = lauf;
    if (l.art === 'film') { filmStoppen(true); return true; }
    const bei = position();
    lauf = null;
    if (l.art === 'sprache') {
      const t = ctx.currentTime;
      l.g.gain.cancelScheduledValues(t); l.g.gain.setValueAtTime(l.g.gain.value, t); l.g.gain.linearRampToValueAtTime(0, t + .08);
      try { l.src.stop(t + .1); } catch { /* schon aus */ }
      l.src.ausklingend = true;
    }
    gestoppt = { id: l.c.id, bei };
    speicher.del('laufend');
    ducken(false); kiLicht(false);
    ziel = l.c.i; speicher.set('ziel', l.c.id);           // bleibt markiert: Leertaste spielt ihn von vorn
    aktualisieren(true);
    return true;
  }

  // KI-Licht: erscheint mit dem Clip, verschwindet beim Ende oder Stopp – die Leinwand kehrt zum vorherigen Bild zurück
  let pegelTimer = 0;
  function kiLicht(an) {
    soll.ki = !!an; sendeZustand();
    clearInterval(pegelTimer);
    if (!an) return;
    const puffer = new Float32Array(analyser.fftSize);
    pegelTimer = setInterval(() => {
      let w = 0;
      if (lauf && lauf.art === 'sprache') { analyser.getFloatTimeDomainData(puffer); let s = 0; for (const v of puffer) s += v * v; w = Math.min(1, Math.sqrt(s / puffer.length) * 4); }
      else if (lauf && lauf.art === 'sim') { const t = performance.now() / 1000; w = .25 + .3 * Math.abs(Math.sin(t * 7.7) * Math.sin(t * 2.9)); }
      kanal.postMessage({ typ: 'pegel', w });
    }, 50);
  }

  function bildImpuls(c) {
    soll = { motiv: c.e.bild, gruppe: c.e.gruppe || 0, ki: soll.ki };
    speicher.set('soll', { motiv: soll.motiv, gruppe: soll.gruppe });
    sendeZustand();
    status.set(c.id, 'gespielt'); statusSpeichern();
    if (c.e.bild === 'botschaft') musikAnheben();
    if (c.e.bild === 'bildung' && !(bildungListe[c.e.gruppe] || []).length) {
      meldung(`Gruppe ${c.e.gruppe} hat keine Aufnahmen – ${modus === 'test' ? 'die Leinwand zeigt einen Platzhalter (Testmodus).' : 'die Leinwand bleibt beim Funken.'}`, modus === 'test' ? 'warn' : 'info', 5000);
    }
    if (ziel === c.i) markiere(c.i + 1);
  }
  function musikImpuls(c, sim) {
    if (c.e.aktion === 'an') musikAn(sim); else musikAus();
    status.set(c.id, sim ? 'simuliert' : 'gespielt'); statusSpeichern();
    if (ziel === c.i) markiere(c.i + 1);
  }
  function musikAn(sim) {
    if (musik) return;
    if (sim) { musik = { sim: true }; aktualisieren(); return; }
    audio();
    const { src, g } = neueQuelle(musikPuffer, musikBus, MEDIEN.musik.schleife !== false);
    const t = ctx.currentTime + .01;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(1, t + (MEDIEN.musik.einblenden_s || 3));
    src.start(t);
    musik = { src, g, sim: false };
    if (lauf && (lauf.art === 'sprache' || lauf.art === 'sim')) ducken(true);
  }
  function musikAnheben() {               // leichte Steigerung zum Schlussmotiv (B7-1), kein eigener Einsatz
    const db = MEDIEN.musik.schluss_anheben_db || 0;
    if (!musik || musik.sim || !db) return;
    const t = ctx.currentTime;
    musik.g.gain.cancelScheduledValues(t); musik.g.gain.setValueAtTime(musik.g.gain.value, t);
    musik.g.gain.linearRampToValueAtTime(10 ** (db / 20), t + (MEDIEN.musik.schluss_anheben_s || 8));
  }
  function musikAus(dauer) {
    if (!musik) return;
    const m = musik; musik = null;
    if (!m.sim) {
      const t = ctx.currentTime, d = dauer ?? (MEDIEN.musik.ausblenden_s || 4);
      m.g.gain.cancelScheduledValues(t); m.g.gain.setValueAtTime(m.g.gain.value, t); m.g.gain.linearRampToValueAtTime(0, t + d);
      try { m.src.stop(t + d + .05); } catch { /* aus */ }
      m.src.ausklingend = true;
    }
    aktualisieren();
  }

  // ------------------------------------------------------------ Film (läuft in der Leinwand, Ton dort)
  let filmNachNeuladen = null;
  const beendeteAuftraege = new Set();
  function starteFilm(c, sim) {
    const lw = leinwandAktiv();
    soll = { motiv: 'funke', gruppe: 0, ki: false }; speicher.set('soll', { motiv: 'funke', gruppe: 0 });
    if (sim && !(lw && lw.freigegeben)) {                // Testmodus ohne Leinwand: nur in der Regie simulieren
      lauf = { c, art: 'film', sim: true, lokal: true, t0: performance.now() / 1000, dauer: (MEDIEN.simulation && MEDIEN.simulation.film_s) || 52, bestaetigt: true };
      speicher.set('laufend', { id: c.id, art: 'sim' });
      sendeZustand();
      return;
    }
    const auftrag = Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
    lauf = { c, art: 'film', sim: !!sim, auftrag, t0: performance.now() / 1000, dauer: (lw.geladen && lw.geladen.filmDauer) || c.dauer || 0, bestaetigt: false };
    speicher.set('laufend', { id: c.id, art: 'film', auftrag });
    sendeZustand();
    kanal.postMessage({ typ: 'film', an: LW.id, auftrag, t: Date.now(), src: medienUrl(MEDIEN.film.datei), lautstaerke: vol.film, sim: !!sim, simDauer: (MEDIEN.simulation && MEDIEN.simulation.film_s) || 52 });
    // Sicherheitsnetz: ohne Bestätigung nichts als „läuft“ anzeigen
    setTimeout(() => {
      if (lauf && lauf.auftrag === auftrag && !lauf.bestaetigt) {
        lauf = null; speicher.del('laufend'); beendeteAuftraege.add(auftrag);
        kanal.postMessage({ typ: 'filmstopp', sanft: false });
        meldung('Die Leinwand hat den Filmstart nicht bestätigt – der Film läuft nicht. Leinwand prüfen (offen? einmal geklickt?) und erneut starten.', 'warn', 12000);
        aktualisieren();
      }
    }, F.BESTAETIGUNG_MS);
  }
  function filmStoppen(sanft) {
    if (!lauf || lauf.art !== 'film') return;
    const l = lauf;
    if (l.lokal) { lauf = null; gestoppt = { id: l.c.id, bei: position() }; speicher.del('laufend'); aktualisieren(); return; }
    kanal.postMessage({ typ: 'filmstopp', sanft });
    l.stoppAngefordert = true;
    gestoppt = { id: l.c.id, bei: position() };
    // Die Leinwand meldet „filmstopp“; bis dahin bleibt der Film als laufend gesperrt (max. 3 s)
    setTimeout(() => { if (lauf === l) filmFertig(false); }, 3000);
    aktualisieren();
  }
  function filmFertig(regulaer) {
    const l = lauf; if (!l || l.art !== 'film') return;
    lauf = null; speicher.del('laufend'); beendeteAuftraege.add(l.auftrag);
    soll = { motiv: 'funke', gruppe: 0, ki: false }; speicher.set('soll', { motiv: 'funke', gruppe: 0 }); sendeZustand();
    if (regulaer) {
      gestoppt = null;
      status.set(l.c.id, l.sim ? 'simuliert' : 'gespielt'); statusSpeichern();
      if (ziel === l.c.i) markiere(l.c.i + 1); else aktualisieren();
    } else {
      gestoppt = gestoppt && gestoppt.id === l.c.id ? gestoppt : { id: l.c.id, bei: 0 };
      ziel = l.c.i; speicher.set('ziel', l.c.id);
      aktualisieren(true);
    }
  }
  function filmUnterbrochen(grund) {
    const l = lauf; if (!l || l.art !== 'film' || l.lokal) return;
    lauf = null; speicher.del('laufend'); beendeteAuftraege.add(l.auftrag);
    status.set(l.c.id, 'unterbrochen'); statusSpeichern();
    ziel = l.c.i; speicher.set('ziel', l.c.id);
    soll = { motiv: 'funke', gruppe: 0, ki: false }; sendeZustand();
    meldung(`Film unterbrochen: ${grund}. Er wird nicht automatisch neu gestartet.`, 'warn', 15000);
    aktualisieren(true);
  }

  // ------------------------------------------------------------ Not-Stopp: aller Ton aus, alle Leinwände ruhig zum Funken
  function notstopp() {
    if (ctx) {
      const t = ctx.currentTime;
      master.gain.cancelScheduledValues(t); master.gain.setValueAtTime(master.gain.value, t); master.gain.linearRampToValueAtTime(0, t + .04);
      for (const s of quellen) { try { s.stop(t + .05); } catch { /* aus */ } s.ausklingend = true; }
      setTimeout(() => { for (const s of [...quellen]) { try { s.stop(); } catch { /* aus */ } } quellen.clear(); const t2 = ctx.currentTime; master.gain.cancelScheduledValues(t2); master.gain.setValueAtTime(1, t2); }, 150);
    }
    clearInterval(pegelTimer);
    const l = lauf; lauf = null;
    if (l) { gestoppt = { id: l.c.id, bei: 0 }; ziel = l.c.i; speicher.set('ziel', l.c.id); if (l.auftrag) beendeteAuftraege.add(l.auftrag); }
    musik = null;
    speicher.del('laufend');
    soll = { motiv: 'funke', gruppe: 0, ki: false }; speicher.set('soll', { motiv: 'funke', gruppe: 0 });
    kanal.postMessage({ typ: 'notstopp' });
    sendeZustand();
    if (ctx) ducken(false);
    meldung('NOT-STOPP: aller Ton aus, die Leinwand zeigt ruhig den Funken. Der unterbrochene Einsatz ist markiert, nicht gespielt.', 'warn', 8000);
    aktualisieren(true);
  }

  // ------------------------------------------------------------ Leinwand (BroadcastChannel, eine aktive Leinwand)
  const kanal = new BroadcastChannel(KANAL);
  const LW = { id: null, status: null, zuletzt: 0, fenster: null };
  const lwDa = () => !!(LW.id && performance.now() - LW.zuletzt < F.VERLOREN_MS);
  const leinwandAktiv = () => (lwDa() ? LW.status : null);
  function sendeZustand() {
    kanal.postMessage({ typ: 'zustand', soll: { ...soll }, modus, leuchtkraft, filmLautstaerke: vol.film });
  }
  kanal.onmessage = (ev) => {
    const m = ev.data || {};
    if (m.typ === 'status') {
      const wechsel = !LW.id || (m.id !== LW.id && (!lwDa() || (m.freigegeben && !(LW.status && LW.status.freigegeben))));
      if (wechsel) {
        const alt = LW.id;
        LW.id = m.id; LW.status = null;
        if (alt && lauf && lauf.art === 'film' && !lauf.lokal) filmUnterbrochen('Leinwandfenster gewechselt');
      }
      kanal.postMessage({ typ: 'waehle', id: LW.id });
      if (m.id !== LW.id) return;
      const neu = !LW.status;
      LW.status = m; LW.zuletzt = performance.now();
      if (neu) { sendeZustand(); vorladen(); }
      if (lauf && lauf.verloren) lauf.verloren = false;
      leinwandEreignis(m);
      filmAbgleich(m);
      if (neu || m.ereignis) aktualisieren(); else leichtAktualisieren();
    } else if (m.typ === 'taste' && m.id === LW.id) {
      taste({ key: m.key, shiftKey: m.shift, repeat: m.repeat, target: document.body, preventDefault() {} }, 'leinwand');
    } else if (m.typ === 'tschuess' && m.id === LW.id) {
      LW.id = null; LW.status = null;
      if (lauf && lauf.art === 'film' && !lauf.lokal) filmUnterbrochen('Leinwandfenster geschlossen oder neu geladen');
      aktualisieren();
    }
  };
  function leinwandEreignis(m) {
    const e = m.ereignis; if (!e) return;
    if (!lauf || lauf.art !== 'film' || lauf.auftrag !== e.auftrag) return;
    if (e.art === 'filmstart') { lauf.bestaetigt = true; if (m.film && m.film.dauer) lauf.dauer = m.film.dauer; }
    else if (e.art === 'filmende') filmFertig(true);
    else if (e.art === 'filmstopp') filmFertig(false);
    else if (e.art === 'filmfehler' || e.art === 'verworfen') {
      lauf = null; speicher.del('laufend'); beendeteAuftraege.add(e.auftrag);
      meldung(`Film nicht gestartet: ${e.text || 'Befehl zu alt, verworfen'}`, 'warn', 12000);
    }
  }
  // Abgleich: läuft in der Leinwand ein Film, den die Regie nicht führt (z. B. nach Neuladen der Regie) → als laufend übernehmen.
  // Führt die Regie einen Film, den die Leinwand nicht mehr spielt → unterbrochen.
  function filmAbgleich(m) {
    const c = CUES.find((x) => x.art === 'film');
    if (!c) return;
    if (!lauf && m.film && m.film.laeuft && !beendeteAuftraege.has(m.film.auftrag)) {
      lauf = { c, art: 'film', sim: !!m.film.sim, auftrag: m.film.auftrag, t0: performance.now() / 1000, dauer: m.film.dauer, bestaetigt: true };
      speicher.set('laufend', { id: c.id, art: 'film', auftrag: m.film.auftrag });
      if (status.get(c.id) === 'unterbrochen') { status.delete(c.id); statusSpeichern(); }
      ziel = c.i;
      if (filmNachNeuladen) meldung('Der Film lief beim Neuladen der Regie weiter und wird wieder als laufend angezeigt.', 'info', 8000);
      filmNachNeuladen = null;
      aktualisieren(true);
      return;
    }
    if (filmNachNeuladen && !m.film) {
      status.set(filmNachNeuladen.id, 'unterbrochen'); statusSpeichern(); speicher.del('laufend');
      const i = CUES.findIndex((x) => x.id === filmNachNeuladen.id); if (i >= 0) markiere(i);
      filmNachNeuladen = null;
    }
    if (lauf && lauf.art === 'film' && !lauf.lokal && lauf.bestaetigt && !lauf.stoppAngefordert && (!m.film || m.film.auftrag !== lauf.auftrag)) {
      filmUnterbrochen('die Leinwand spielt ihn nicht mehr');
    }
  }
  setInterval(() => {
    if (lauf && lauf.art === 'film' && !lauf.lokal && lauf.bestaetigt && !lwDa() && !lauf.verloren) {
      lauf.verloren = true;
      meldung('Verbindung zur Leinwand verloren – der Film läuft dort vermutlich weiter. Nächster Einsatz bleibt gesperrt. Esc beendet den Film.', 'warn', 15000);
      aktualisieren();
    }
    if (filmNachNeuladen && performance.now() > 6000) { const f = filmNachNeuladen; filmNachNeuladen = null; status.set(f.id, 'unterbrochen'); statusSpeichern(); speicher.del('laufend'); aktualisieren(); }
  }, 500);
  setInterval(sendeZustand, F.STATUS_MS);
  kanal.postMessage({ typ: 'hallo' });

  async function leinwandOeffnen() {
    if (lwDa()) {
      try { if (LW.fenster && !LW.fenster.closed) { LW.fenster.focus(); return; } } catch { /* nicht erlaubt */ }
      meldung('Eine Leinwand ist bereits verbunden (vermutlich auf dem Beamer).', 'info', 4000);
      return;
    }
    let merkmale = 'popup=yes,width=1280,height=720,left=80,top=80', recht = 'unbekannt';
    try { recht = (await navigator.permissions.query({ name: 'window-management' })).state; } catch { /* nicht unterstützt */ }
    if (recht === 'granted' && window.getScreenDetails) {
      try {
        const sd = await window.getScreenDetails();
        const anderer = sd.screens.find((x) => x !== sd.currentScreen);
        if (anderer) merkmale = `popup=yes,left=${anderer.availLeft},top=${anderer.availTop},width=${anderer.availWidth},height=${anderer.availHeight}`;
      } catch { /* dann von Hand verschieben */ }
    }
    LW.fenster = window.open(PRUEFUNG ? 'leinwand.html?pruefung=1' : 'leinwand.html', 'funkenLeinwand', merkmale);
    if (!LW.fenster) alert('Der Browser hat das Fenster blockiert. Bitte Pop-ups für diese Seite erlauben und erneut klicken.');
  }

  // ------------------------------------------------------------ Anzeige
  function leinwandText() {
    const s = leinwandAktiv();
    if (!s) return { t: 'Leinwand: nicht verbunden', kurz: 'Leinwand fehlt', art: 'warn' };
    if (!s.freigegeben) return { t: 'Leinwand verbunden – dort einmal klicken (Vollbild und Ton)', kurz: 'Leinwand: klicken', art: 'warn' };
    if (s.sichtbar === 'hidden') return { t: 'Leinwand ist verdeckt oder minimiert', kurz: 'Leinwand verdeckt', art: 'warn' };
    if (!s.vollbild) return { t: 'Leinwand bereit, aber nicht im Vollbild – dort doppelklicken', kurz: 'Leinwand: Vollbild?', art: 'warn' };
    const film = { ok: 'Film geladen', laedt: 'Film lädt …', fehlt: 'Film fehlt', defekt: 'Film defekt', keins: 'Film –' }[s.geladen && s.geladen.film] || '';
    return { t: `Leinwand bereit · Vollbild · Ton frei · ${film}`, kurz: 'Leinwand', art: s.geladen && s.geladen.film === 'ok' ? '' : 'warn' };
  }
  function cueZustand(c) {
    if (lauf && lauf.c === c) return lauf.art === 'sim' || lauf.sim ? 'sim-laeuft' : 'laeuft';
    if (gestoppt && gestoppt.id === c.id) return 'gestoppt';
    const st = status.get(c.id);
    if (st) return st;
    return 'bereit';
  }
  function mediumText(c) {
    const m = c.art === 'film' ? filmMedium() : c.medium;
    if (m === 'ok' || m === 'keins') {
      if (c.art === 'bild' && c.e.bild === 'bildung' && !(bildungListe[c.e.gruppe] || []).length) return modus === 'test' ? ['PLATZHALTER', 'sim'] : ['KEINE AUFNAHMEN', ''];
      return ['', ''];
    }
    if (m === 'laedt') return ['LÄDT', ''];
    if (modus === 'test') return ['SIMULATION', 'sim'];
    return [m === 'defekt' ? 'DEFEKT' : 'FEHLT', ''];
  }
  function zeigeZeile(c) {
    if (!c.el) return;
    const z = cueZustand(c);
    const naechster = c.i === ziel;
    const el = c.el;
    for (const k of ['laeuft', 'gespielt', 'simuliert', 'unterbrochen', 'gestoppt', 'naechster', 'danach', 'fehlt']) el.classList.remove(k);
    const [mt, mk] = mediumText(c);
    const blockiert = !!mt && !mk && mt !== 'LÄDT' && mt !== 'KEINE AUFNAHMEN';
    if (z === 'laeuft' || z === 'sim-laeuft') el.classList.add('laeuft');
    else if (naechster && z === 'gestoppt') el.classList.add('gestoppt');
    else if (naechster && blockiert) el.classList.add('fehlt');
    else if (naechster) el.classList.add('naechster');
    else if (z === 'gespielt' || z === 'simuliert' || z === 'unterbrochen') el.classList.add(z);
    if (lauf && lauf.c.i + 1 === c.i && ziel === lauf.c.i) el.classList.add('danach');
    const texte = { laeuft: `▶ läuft ${sek(position())}`, 'sim-laeuft': `▶ Simulation ${sek(position())}`, gestoppt: '■ gestoppt', gespielt: '✓ gespielt', simuliert: '◌ simuliert', unterbrochen: '⚠ unterbrochen' };
    let st = texte[z] || (c.art === 'bild' ? 'Bild-Impuls' : c.art === 'musik' ? 'Musik' : 'bereit');
    if (naechster && !lauf && z !== 'gestoppt') st = '→ nächster';
    el.querySelector('.status').textContent = st;
    const me = el.querySelector('.medium'); me.textContent = mt; me.className = 'medium' + (mk ? ' ' + mk : '');
    const d = el.querySelector('.dauer');
    if (c.art === 'film') { const lw = leinwandAktiv(), fd = (lw && lw.geladen && lw.geladen.filmDauer) || c.dauer; d.textContent = fd ? dauerText(fd) : '–'; }
    else if (c.art === 'bild') d.textContent = c.e.bild === 'bildung' ? `${(bildungListe[c.e.gruppe] || []).length} Dateien` : 'kein Ton';
    else d.textContent = c.dauer ? dauerText(c.dauer) : '–';
  }
  function aktualisieren(scroll) {
    if (!geladen) return;
    for (const c of CUES) zeigeZeile(c);
    const c = CUES[ziel];
    // Kopf
    const sz = c ? c.szene : SZENEN.length;
    const szene = SZENEN.find((s) => s.nr === sz) || {};
    $('#szeneNr').textContent = `SZENE ${String(sz).padStart(2, '0')} / ${String(SZENEN.length).padStart(2, '0')}`;
    $('#szeneTitel').textContent = szene.titel || '';
    for (const b of $('#szenen').children) {
      const nr = Number(b.dataset.szene);
      b.classList.toggle('aktiv', nr === sz);
      b.classList.toggle('fertig', CUES.filter((x) => x.szene === nr).every((x) => ['gespielt', 'simuliert'].includes(status.get(x.id))));
    }
    document.body.classList.toggle('test', modus === 'test');
    $('#modus').textContent = BASIS ? `${modus === 'test' ? 'TEST' : 'SHOW'} · PRÜFMEDIEN` : modus === 'test' ? 'TEST' : 'SHOW';
    $('#testleiste').hidden = modus !== 'test';
    goKarte();
    kopfStatus();
    medienTabelle();
    musikAnzeige();
    vorschauText();
    if (scroll && c && c.el) {
      const box = $('#ablauf');
      box.scrollTo({ top: c.el.offsetTop - box.clientHeight * .35, behavior: PRUEFUNG ? 'auto' : 'smooth' });
    }
  }
  function leichtAktualisieren() { kopfStatus(); vorschauText(); if (lauf && lauf.art === 'film') { goKarte(); zeigeZeile(lauf.c); } }

  let goZustandAlt = '';
  function goKarte() {
    const c = CUES[ziel];
    const go = $('#go'), start = $('#start'), info = $('#goInfo');
    let ueber, kl = '', stich = '', text = '', infoHtml = '', infoWarn = false, knopf, kbd = 'Leertaste', gesperrt = false, sim = false, kopf = 'BEREIT';
    if (!c) {
      ueber = 'ENDE DES ABLAUFS'; text = 'Alle Einsätze sind durchlaufen. Die Leinwand bleibt stehen.'; knopf = 'Ende des Ablaufs'; gesperrt = true; kbd = '–'; kopf = 'ENDE';
      $('#goTaste').textContent = '';
    } else {
      const wer = c.art === 'sprache' ? c.e.sprecher : c.art === 'film' ? 'Film' : c.art === 'bild' ? 'Bild' : 'Musik';
      const p = startPruefung(c, 'regie');
      const z = cueZustand(c);
      const dauer = c.art === 'film' ? (leinwandAktiv() && leinwandAktiv().geladen.filmDauer) || c.dauer : c.dauer;
      $('#goTaste').textContent = `Taste ${c.szene} · ${c.buchstabe}${dauer ? ' · ' + dauerText(dauer) : ''}`;
      const sw = c.e.stichwort ? `<b>Stichwort:</b> ${/^(Direkt|Zu Beginn|Bevor|Nach dem)/.test(c.e.stichwort) ? '' : '… '}${esc(c.e.stichwort)}` : '';
      stich = (c.e.regie_davor ? `<i>${esc(c.e.regie_davor)}</i> ` : '') + sw;
      text = c.art === 'sprache' ? `„${c.e.text}“` : c.art === 'film' ? 'Zukunftsfilm F01 mit eingebettetem Sprecher und Musik' : c.e.titel;
      if (lauf && lauf.c === c) {
        kl = 'zl'; ueber = `${lauf.art === 'sim' || lauf.sim ? 'SIMULATION LÄUFT' : 'LÄUFT'}  /  ${c.id} · ${wer}`; kopf = 'LÄUFT';
        knopf = lauf.stoppAngefordert ? 'wird gestoppt …' : 'läuft noch – erst stoppen'; kbd = 'gesperrt'; gesperrt = true;
        infoHtml = lauf.verloren ? 'Verbindung zur Leinwand verloren – Esc beendet den Film' : `<div class="balken"><i id="goBalken"></i></div><span id="goZeit"></span>`;
        infoWarn = !!lauf.verloren;
      } else if (lauf) {
        kl = 'zl'; kopf = 'LÄUFT';
        ueber = `NÄCHSTER EINSATZ  /  ${c.id} · ${wer}`;
        if (p.ok) { knopf = `Bild-Impuls ${c.id.replace('-', '·')} starten`; infoHtml = esc(`Läuft gerade: ${lauf.c.id} – der Bild-Impuls hat keinen Ton`); }
        else { knopf = `läuft noch: ${lauf.c.id} – erst stoppen`; kbd = 'gesperrt'; gesperrt = true; infoHtml = `<div class="balken"><i id="goBalken"></i></div><span id="goZeit"></span>`; }
      } else if (z === 'gestoppt') {
        kl = 'zw'; kopf = 'GESTOPPT';
        ueber = `GESTOPPT BEI ${sek(gestoppt.bei)}  /  ${c.id} · ${wer}`;
        stich = `nicht als gespielt markiert – Leertaste spielt ${esc(c.id)} von vorn, oder „Überspringen →“.`;
        knopf = `↺ ${c.id} von vorn starten`;
        if (!p.ok) { knopf = p.grund; kbd = 'gesperrt'; gesperrt = true; }
        infoHtml = esc(`Leinwand: ${motivName(soll)}`);
      } else if (!p.ok) {
        kl = 'zw'; gesperrt = true; kbd = 'gesperrt'; knopf = p.grund;
        const fehlt = /fehlt|defekt/i.test(p.grund);
        kopf = fehlt ? (/defekt/.test(p.grund) ? 'DATEI DEFEKT' : 'DATEI FEHLT') : 'GESPERRT';
        ueber = `${fehlt ? (/defekt/.test(p.grund) ? 'DATEI DEFEKT' : 'DATEI FEHLT') : 'NICHT BEREIT'}  /  ${c.id} · ${wer}`;
        infoHtml = esc(fehlt ? `${c.e.datei || (c.art === 'film' ? MEDIEN.film.datei : MEDIEN.musik.datei)} – Leinwand bleibt ruhig, Fehler nur hier. „Überspringen →“ oder Testmodus.` : p.grund);
        infoWarn = true;
      } else {
        ueber = `NÄCHSTER EINSATZ  /  ${c.id} · ${wer}`;
        knopf = z === 'unterbrochen' ? `↺ ${c.id} von vorn starten` : 'Nächsten Einsatz starten';
        if (z === 'unterbrochen') { kl = 'zw'; ueber = `UNTERBROCHEN  /  ${c.id} · ${wer}`; kopf = 'UNTERBROCHEN'; }
        if (p.sim) {
          sim = true; kopf = 'SIMULATION'; knopf = 'Simulation starten';
          infoHtml = esc(`SIMULATION – ${c.art === 'film' ? 'Filmdatei fehlt' : 'Datei fehlt'}, läuft stumm${c.art === 'film' && !(leinwandAktiv() && leinwandAktiv().freigegeben) ? ' nur in der Regie' : ''}. Wird als „simuliert“ markiert.`); infoWarn = true;
        } else infoHtml = esc(wirkungJetzt(c));
      }
      if (!gesperrt && !knopf.startsWith('↺')) knopf = '▶ ' + knopf;
    }
    const n = c ? CUES[c.i + 1] : null;
    const zustandSchluessel = [ziel, ueber, stich, text, infoHtml, knopf, kbd, gesperrt, sim, kl, n && n.id].join('|');
    if (zustandSchluessel !== goZustandAlt) {
      goZustandAlt = zustandSchluessel;
      go.className = 'karte go ' + kl;
      $('#goUeber').textContent = ueber;
      $('#goStich').innerHTML = stich;
      $('#goText').firstElementChild.textContent = text;
      info.innerHTML = infoHtml; info.classList.toggle('warn', infoWarn);
      start.innerHTML = `${esc(knopf)} <kbd>${esc(kbd)}</kbd>`;
      start.classList.toggle('gesperrt', gesperrt); start.classList.toggle('sim', sim);
      start.disabled = false;
      $('#goDanach').innerHTML = `Danach: <b>${n ? `${esc(n.id.replace('-', '·'))} · ${esc(n.e.text || n.e.titel)}` : '–'}</b>`;
      einpassen($('#goText'));
      $('#weiter').classList.toggle('hervor', gesperrt && !lauf);
    }
    const zs = $('#zstand'); zs.textContent = kopf; zs.classList.toggle('warn', /FEHLT|DEFEKT|GESTOPPT|GESPERRT|UNTERBROCHEN|SIMULATION/.test(kopf));
    fortschritt();
  }
  function wirkungJetzt(c) {
    const e = c.e;
    if (e.art === 'sprache') return e.sprecher === 'KI' ? `◆ Leinwand: KI-Licht, danach zurück zu ${motivName(soll)}` : `Leinwand bleibt: ${motivName(soll)}`;
    if (e.art === 'film') return 'Film geladen ✓ · endet im Funken · danach startet nichts';
    if (e.art === 'bild') return `Leinwand: ${motivName(soll)} → ${motivName({ motiv: e.bild, gruppe: e.gruppe })} · kein Ton`;
    if (e.art === 'musik') return e.aktion === 'an' ? `Musik blendet in ${MEDIEN.musik.einblenden_s} s ein, Schleife, unter Sprache leiser` : (musik ? `Musik blendet in ${MEDIEN.musik.ausblenden_s} s aus` : 'Musik läuft nicht – Impuls ohne Wirkung');
    return '';
  }
  function fortschritt() {
    if (!lauf) return;
    const pos = position(), d = laufDauer();
    const b = $('#goBalken'), z = $('#goZeit');
    if (b) b.style.width = (d ? klemme(pos / d) * 100 : 0).toFixed(1) + '%';
    if (z) z.textContent = `${dauerText(pos)} / ${d ? dauerText(d) : '…'}`;
    if (lauf.c.el) { lauf.c.el.style.setProperty('--fort', (d ? klemme(pos / d) * 100 : 0).toFixed(1) + '%'); lauf.c.el.querySelector('.status').textContent = `▶ ${lauf.art === 'sim' || lauf.sim ? 'Simulation' : 'läuft'} ${sek(pos)}`; }
  }
  // Langer Cliptext wird verkleinert, damit der Startknopf nie die Position wechselt
  function einpassen(el) {
    let fs = 1.6; el.style.fontSize = fs + 'rem';
    while (el.scrollHeight > el.clientHeight + 1 && fs > .9) { fs -= .05; el.style.fontSize = fs.toFixed(2) + 'rem'; }
  }
  function kopfStatus() {
    const lt = leinwandText();
    const sl = $('#statLeinwand'); sl.textContent = lt.kurz; sl.title = lt.t; sl.className = 'stat ' + lt.art;
    $('#lwText').textContent = lt.t;
    const zahl = medienZahlen();
    const sm = $('#statMedien'); sm.textContent = `Medien ${zahl.ok}/${zahl.gesamt}`;
    sm.className = 'stat ' + (zahl.ok === zahl.gesamt ? '' : 'warn');
    sm.title = modus === 'test' ? 'Echte Dateien vorhanden – der Rest wird im Testmodus simuliert' : 'Echte Dateien vorhanden';
    if (showStart) $('#uhrZeit').textContent = mmss((Date.now() - showStart) / 1000).padStart(5, '0');
    else $('#uhrZeit').textContent = '--:--';
    tonsperreZeigen();
  }
  function medienZahlen() {
    const sp = CUES.filter((c) => c.art === 'sprache');
    const grp = MEDIEN ? MEDIEN.bildung.gruppen.map((g) => (bildungListe[g.gruppe] || []).length > 0) : [];
    const ok = sp.filter((c) => c.medium === 'ok').length + (filmMedium() === 'ok' ? 1 : 0) + (musikStatus === 'ok' ? 1 : 0) + grp.filter(Boolean).length;
    return { ok, gesamt: sp.length + 2 + grp.length };
  }
  function tonsperreZeigen() { $('#tonsperre').hidden = !geladen || tonFrei(); }
  function musikAnzeige() {
    const m = $('#musikText').parentElement;
    m.classList.toggle('an', !!musik);
    $('#musikText').textContent = musik ? (musik.sim ? 'Musik: Simulation läuft (stumm)' : 'Musik läuft · unter Sprache abgesenkt') : `Musik: aus${musikStatus === 'ok' ? '' : musikStatus === 'laedt' ? ' · lädt' : ' · Datei fehlt'}`;
    $('#musikAus').hidden = !musik;
  }
  function vorschauText() {
    const s = leinwandAktiv(), b = $('#bestaetigt');
    if (!s) { b.textContent = `nicht verbunden · Soll: ${motivName(soll)}`; b.classList.add('warn'); return; }
    b.classList.remove('warn');
    b.textContent = `bestätigt: ${motivName(s)}${s.ki ? ' + KI-Licht' : ''}${s.film ? (s.film.sim ? ' · Film-Simulation' : ' · Film läuft') : ''}${s.testbild ? ' · Testbild' : ''}`;
  }
  function medienTabelle() {
    if (!MEDIEN || !CUES.length) return;
    const zeile = (name, wert, kl) => `<tr><td>${name}</td><td class="${kl}">${wert}</td></tr>`;
    const grp = (pre) => {
      const l = CUES.filter((c) => c.art === 'sprache' && c.id.startsWith(pre));
      const ok = l.filter((c) => c.medium === 'ok').length, fehlt = l.filter((c) => c.medium !== 'ok' && c.medium !== 'laedt');
      const defekt = l.filter((c) => c.medium === 'defekt').map((c) => c.id);
      let t = `${ok} von ${l.length} vorhanden`;
      if (defekt.length) t += ` · defekt: ${defekt.join(', ')}`;
      if (fehlt.length && modus === 'test') t += ' · Rest simuliert';
      return [t, ok === l.length ? 'ok-t' : modus === 'test' ? 'sim-t' : 'fehlt-t'];
    };
    const lw = leinwandAktiv();
    const fm = filmMedium();
    const fd = (lw && lw.geladen.filmDauer) || (CUES.find((x) => x.art === 'film') || {}).dauer;
    const filmT = fm === 'ok' ? `vorhanden${fd ? ' · ' + mmss(fd) : ''}${lw ? (lw.geladen.film === 'ok' ? ' · in der Leinwand geladen' : ' · Leinwand: ' + lw.geladen.film) : ''}` : fm === 'laedt' ? 'wird geprüft' : (fm === 'defekt' ? 'defekt' : 'fehlt') + (modus === 'test' ? ' · wird simuliert' : '');
    let h = '';
    h += zeile('SMARTy S01–S31', ...grp('S'));
    h += zeile('KI K01–K03', ...grp('K'));
    h += zeile(`Film ${esc(MEDIEN.film.datei)}`, filmT, fm === 'ok' ? 'ok-t' : modus === 'test' ? 'sim-t' : 'fehlt-t');
    h += zeile(`Musik ${esc(MEDIEN.musik.datei)}`, musikStatus === 'ok' ? `vorhanden · ${mmss(musikPuffer.duration)}` : musikStatus === 'laedt' ? 'lädt' : (musikStatus === 'defekt' ? 'defekt' : 'fehlt') + (modus === 'test' ? ' · wird simuliert' : ''), musikStatus === 'ok' ? 'ok-t' : modus === 'test' ? 'sim-t' : 'fehlt-t');
    for (const g of MEDIEN.bildung.gruppen) {
      const n = (bildungListe[g.gruppe] || []).length;
      const lg = lw && lw.geladen.bildung && lw.geladen.bildung[g.gruppe];
      h += zeile(`Bildung ${g.gruppe}: ${esc(g.titel)}`, n ? `${n} Dateien${lg ? ` · Leinwand ${lg.ok}/${lg.gesamt}${lg.fehler ? `, ${lg.fehler} defekt` : ''}` : ''}` : `keine Dateien${modus === 'test' ? ' · Platzhalter' : ' · Leinwand bleibt Funke'}`, n ? 'ok-t' : modus === 'test' ? 'sim-t' : 'fehlt-t');
    }
    h += zeile('Logo LogoNeu.png (Original, unverändert)', logoOk === null ? 'prüft' : logoOk ? 'vorhanden' : 'fehlt', logoOk ? 'ok-t' : 'fehlt-t');
    h += zeile('QR-Code Abschlussfolie → www.start-it-smart.de', qrOk === null ? 'prüft' : qrOk ? 'vorhanden' : 'fehlt', qrOk ? 'ok-t' : 'fehlt-t');
    if (BASIS) h += zeile('Medienordner', `PRÜFMEDIEN: ${esc(BASIS)} – nicht für die Show`, 'fehlt-t');
    $('#medienTabelle').innerHTML = h;
    if (!$('#medienListe').hidden) medienListe();
  }
  function medienListe() {
    $('#medienListe').innerHTML = CUES.map((c) => {
      const pfad = c.e.datei || (c.art === 'film' ? MEDIEN.film.datei : c.art === 'bild' && c.e.bild === 'bildung' ? MEDIEN.bildung.gruppen[c.e.gruppe - 1].ordner : '');
      const m = c.art === 'film' ? filmMedium() : c.medium;
      const t = m === 'ok' ? `<span class="ok-t">vorhanden${c.dauer ? ' · ' + dauerText(c.dauer) : ''}</span>` : m === 'keins' ? (c.art === 'bild' && c.e.bild === 'bildung' ? `${(bildungListe[c.e.gruppe] || []).length} Dateien` : '<span class="leise">ohne Datei</span>') : m === 'laedt' ? 'lädt' : `<span class="${modus === 'test' ? 'sim-t' : 'fehlt-t'}">${m}${modus === 'test' ? ' → Simulation' : ''}</span>`;
      return `<div><b>${esc(c.id)}</b><span>${esc(pfad || c.e.titel || '')}</span><span>${t}</span></div>`;
    }).join('');
  }

  // ------------------------------------------------------------ Meldungen (nur Regie, nie Leinwand)
  let meldungTimer = 0;
  function meldung(text, art = 'warn', dauer = 5000) {
    const el = $('#meldung');
    el.textContent = text; el.className = art === 'info' ? 'info' : ''; el.hidden = false;
    meldungBis = performance.now() + dauer;
    clearTimeout(meldungTimer);
    meldungTimer = setTimeout(() => { el.hidden = true; }, dauer);
  }

  // ------------------------------------------------------------ Tasten
  // Schutz aus dem bisherigen Soundboard: keine Wirkung in Eingabefeldern (außer Esc), gehaltene Taste wird ignoriert,
  // die Leertaste „klickt“ keinen fokussierten Knopf.
  function taste(e, quelle = 'regie') {
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    const k = e.key || '';
    const imFeld = e.target && e.target.closest && e.target.closest('input, textarea, select, [contenteditable]');
    if (imFeld && k !== 'Escape') return;
    if (k === 'Escape') { e.preventDefault(); if (e.shiftKey) notstopp(); else if (!stopp() && document.body.classList.contains('hilfe')) document.body.classList.remove('hilfe'); return; }
    if (document.body.classList.contains('vorb')) return;      // in der Vorbereitung nur Stopp und Not-Stopp
    if (k === ' ' || k === 'Spacebar') { e.preventDefault(); if (!e.repeat) go(quelle); return; }
    if (e.repeat) return;
    if (k === 'ArrowDown') { e.preventDefault(); markiere(ziel + 1); return; }
    if (k === 'ArrowUp') { e.preventDefault(); markiere(ziel - 1); return; }
    if (k === 'Backspace') { e.preventDefault(); markiereLetzten(); return; }
    if (/^[1-9]$/.test(k)) { markiereSzene(Number(k)); return; }
    if (k.toLowerCase() === 'm') { if (musik) musikAus(); else meldung('Musik läuft nicht. (M startet nie Musik – nur der Startknopf.)', 'info', 3000); return; }
    if (/^[a-l]$/i.test(k)) { markiereBuchstabe(k); return; }
    if (k === 'Enter') e.preventDefault();
  }
  document.addEventListener('keydown', (e) => { tonFreigeben(); taste(e); });
  document.addEventListener('keyup', (e) => {
    if ((e.key === ' ' || e.key === 'Enter') && e.target.closest && e.target.closest('button, summary')) e.preventDefault();
  }, true);
  document.addEventListener('keydown', (e) => {
    if ((e.key === ' ' || e.key === 'Enter') && e.target.closest && e.target.closest('button, summary')) e.preventDefault();
  }, true);
  document.addEventListener('pointerdown', tonFreigeben);
  // Nach einem Mausklick keinen Fokus auf Knöpfen lassen (sonst könnte Enter/Leertaste ihn erneut auslösen)
  document.addEventListener('click', (e) => { if (e.target.closest('button')) setTimeout(() => { if (document.activeElement && document.activeElement.tagName === 'BUTTON') document.activeElement.blur(); }, 0); });

  // ------------------------------------------------------------ Knöpfe
  $('#start').addEventListener('click', () => go('maus'));
  $('#stopp').addEventListener('click', () => stopp());
  $('#notstopp').addEventListener('click', notstopp);
  $('#wdh').addEventListener('click', markiereLetzten);
  $('#weiter').addEventListener('click', () => markiere(ziel + 1));
  $('#musikAus').addEventListener('click', () => musikAus());
  $('#uhr').addEventListener('click', () => { if (!showStart) { showStart = Date.now(); speicher.set('showStart', showStart); kopfStatus(); } });
  $('#knopfHilfe').addEventListener('click', () => document.body.classList.toggle('hilfe'));
  $('#knopfVorb').addEventListener('click', () => {
    const an = document.body.classList.toggle('vorb');
    $('#knopfVorb').textContent = an ? '← Show' : 'Vorbereitung';
    if (document.activeElement) document.activeElement.blur();
    if (!an) aktualisieren(true);
  });
  for (const b of document.querySelectorAll('#modusWahl button')) b.addEventListener('click', () => modusSetzen(b.dataset.modus));
  function modusSetzen(m) {
    if (m === modus) return;
    if (lauf) { meldung('Während etwas läuft, lässt sich der Modus nicht wechseln.', 'warn', 4000); return; }
    modus = m === 'test' ? 'test' : 'show'; sitzung.set('modus', modus);
    if (modus === 'show' && musik && musik.sim) musik = null;
    for (const b of document.querySelectorAll('#modusWahl button')) b.classList.toggle('an', b.dataset.modus === modus);
    sendeZustand(); aktualisieren();
  }
  for (const b of document.querySelectorAll('#leuchtWahl button')) b.addEventListener('click', () => { leuchtkraft = Number(b.dataset.lk); speicher.set('leuchtkraft', leuchtkraft); leuchtAnzeige(); sendeZustand(); });
  const leuchtAnzeige = () => { for (const b of document.querySelectorAll('#leuchtWahl button')) b.classList.toggle('an', Number(b.dataset.lk) === leuchtkraft); };
  for (const b of document.querySelectorAll('#motivWahl button')) b.addEventListener('click', () => {
    soll = { motiv: b.dataset.motiv, gruppe: 0, ki: false }; speicher.set('soll', { motiv: soll.motiv, gruppe: 0 }); sendeZustand(); aktualisieren();
  });
  $('#lwOeffnen').addEventListener('click', leinwandOeffnen);
  $('#lwTestbild').addEventListener('click', () => { if (LW.id) kanal.postMessage({ typ: 'testbild', an: LW.id, dauer: 10000 }); else meldung('Keine Leinwand verbunden.', 'warn', 3000); });
  $('#lwTontest').addEventListener('click', () => { if (LW.id && LW.status && LW.status.freigegeben) kanal.postMessage({ typ: 'tontest', an: LW.id }); else meldung('Leinwand nicht verbunden oder nicht freigegeben.', 'warn', 3000); });
  $('#tontest').addEventListener('click', () => {
    if (lauf) { meldung('Während ein Clip läuft, kein Tontest.', 'warn', 3000); return; }
    tonFreigeben();
    const o = ctx.createOscillator(), g = ctx.createGain(), t = ctx.currentTime + .02;
    o.frequency.value = 440; o.connect(g); g.connect(sprachBus);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(.3, t + .05); g.gain.setValueAtTime(.3, t + .9); g.gain.linearRampToValueAtTime(0, t + 1);
    o.start(t); o.stop(t + 1.05); quellen.add(o); o.addEventListener('ended', () => quellen.delete(o));
  });
  $('#medienDetails').addEventListener('click', () => { const l = $('#medienListe'); l.hidden = !l.hidden; $('#medienDetails').textContent = l.hidden ? 'Alle Dateien zeigen' : 'Liste ausblenden'; if (!l.hidden) medienListe(); });
  $('#neuLaden').addEventListener('click', () => { if (lauf || musik) { meldung('Erst stoppen – während Ton läuft, wird nicht neu geladen.', 'warn', 4000); return; } location.reload(); });
  $('#uhrReset').addEventListener('click', () => { if (confirm('Showzeit zurücksetzen?')) { showStart = null; speicher.del('showStart'); kopfStatus(); } });
  $('#zumAnfang').addEventListener('click', () => {
    if (lauf) { meldung('Erst stoppen.', 'warn', 3000); return; }
    if (!confirm('Zum Anfang springen?\nDer erste Einsatz (B1·1) wird markiert und die Leinwand zeigt wieder das Eröffnungsbild. Es startet nichts.')) return;
    soll = { motiv: 'eroeffnung', gruppe: 0, ki: false }; speicher.set('soll', { motiv: 'eroeffnung', gruppe: 0 }); sendeZustand();
    gestoppt = null; markiere(0);
  });
  $('#markenReset').addEventListener('click', () => {
    if (!confirm('Alle Marken „gespielt“, „simuliert“ und „unterbrochen“ zurücksetzen?\nEs startet nichts.')) return;
    status.clear(); statusSpeichern(); aktualisieren();
  });
  for (const [id, k, max] of [['#volSprache', 'sprache', 150], ['#volFilm', 'film', 100], ['#volMusik', 'musik', 100]]) {
    const r = $(id);
    r.addEventListener('input', () => { vol[k] = klemme(r.value / 100, 0, max / 100); speicher.set('vol', vol); reglerAnzeige(); lautstaerkenSetzen(); if (k === 'film') sendeZustand(); });
  }
  function reglerAnzeige() {
    for (const [id, k] of [['#volSprache', 'sprache'], ['#volFilm', 'film'], ['#volMusik', 'musik']]) { $(id).value = Math.round(vol[k] * 100); $(id + 'W').textContent = Math.round(vol[k] * 100) + ' %'; }
    $('#schrift').value = Math.round(schrift * 100); $('#schriftW').textContent = Math.round(schrift * 100) + ' %';
    if (MEDIEN) $('#duckText').textContent = `${String(MEDIEN.musik.unter_sprache_db).replace('-', '−')} dB`;
  }
  $('#schrift').addEventListener('input', () => { schrift = $('#schrift').value / 100; speicher.set('schrift', schrift); schriftSetzen(); reglerAnzeige(); });
  function schriftSetzen() { $('#ablauf').style.setProperty('--s', schrift); $('#schriftProbe').style.setProperty('--s', schrift); }

  const TASTEN = [['Leertaste', 'Nächsten Einsatz starten (einziger Start)'], ['Esc', 'Stopp: laufender Clip oder Film (nicht „gespielt“)'], ['Umschalt + Esc', 'Not-Stopp: aller Ton aus, Leinwand → Funke'],
    ['↓  ↑', 'Nächsten / vorherigen Einsatz markieren'], ['1 – 7', 'Szene anwählen (markiert, startet nichts)'], ['A, B, C …', 'Einsatz in der Szene markieren'],
    ['Rücktaste', 'Letzten Einsatz wieder markieren (Wiederholen)'], ['M', 'Musik ausblenden (startet nie Musik)']];
  for (const id of ['#tastenliste', '#tastenliste2']) $(id).innerHTML = TASTEN.map(([k, t]) => `<kbd>${k}</kbd><span>${t}</span>`).join('');

  // Schutz vor versehentlichem Neuladen während Ton läuft (im automatischen Selbsttest abgeschaltet, dort wird absichtlich neu geladen)
  if (!PRUEFUNG) addEventListener('beforeunload', (e) => { if (lauf || musik) { e.preventDefault(); e.returnValue = ''; } });
  addEventListener('resize', () => einpassen($('#goText')));
  function statusSpeichern() { speicher.set('status', Object.fromEntries(status)); }

  // ------------------------------------------------------------ Taktgeber
  setInterval(() => {
    if (lauf && (lauf.art === 'sim' || (lauf.art === 'film' && lauf.lokal)) && position() >= lauf.dauer) {
      if (lauf.art === 'film') { lauf.sim = true; filmFertig(true); } else beendet();
    }
    goKarte();
    kopfStatus();
  }, 100);
  setInterval(() => aktualisieren(), 1000);

  // ------------------------------------------------------------ Prüfschnittstelle (nur ?pruefung=1)
  if (PRUEFUNG) {
    window.__regie = {
      bereit: () => geladen && CUES.every((c) => c.medium !== 'laedt') && filmDatei !== 'laedt' && musikStatus !== 'laedt',
      zustand: () => ({
        ziel: CUES[ziel] ? CUES[ziel].id : 'ENDE', letzter: letzterGestartet,
        lauf: lauf ? { id: lauf.c.id, art: lauf.art, sim: !!lauf.sim, bestaetigt: !!lauf.bestaetigt, stoppAngefordert: !!lauf.stoppAngefordert, verloren: !!lauf.verloren } : null,
        gestoppt, status: Object.fromEntries(status), soll: { ...soll }, modus, musik: musik ? { sim: !!musik.sim, pegel: musik.g ? +musik.g.gain.value.toFixed(3) : null } : null, quellen: quellen.size,
        ton: ctx ? ctx.state : 'keiner', leinwand: LW.id, leinwandBereit: !!(leinwandAktiv() && leinwandAktiv().freigegeben),
        medium: Object.fromEntries(CUES.map((c) => [c.id, c.art === 'film' ? filmMedium() : c.medium])), dauer: Object.fromEntries(CUES.map((c) => [c.id, +(c.dauer || 0).toFixed(2)])),
        start: { text: $('#start').textContent.trim(), gesperrt: $('#start').classList.contains('gesperrt'), sim: $('#start').classList.contains('sim'), top: Math.round($('#start').getBoundingClientRect().top) },
        kopf: $('#zstand').textContent, modusText: $('#modus').textContent, meldung: $('#meldung').hidden ? '' : $('#meldung').textContent,
        duck: musikDuck ? +musikDuck.gain.value.toFixed(3) : null, master: master ? +master.gain.value.toFixed(3) : null,
        reihen: [...$('#ablauf').children].filter((d) => d.classList.contains('cue')).map((d) => d.querySelector('.id').textContent),
        medienKopf: $('#statMedien').textContent, schrift: getComputedStyle($('#ablauf .mensch p')).fontSize, bildung: { ...bildungListe },
        sichtbareKnoepfe: [...document.querySelectorAll('#show button')].filter((b) => b.offsetParent).length,
      }),
      tonFreigeben,
    };
  }

  modusSetzen(modus); for (const b of document.querySelectorAll('#modusWahl button')) b.classList.toggle('an', b.dataset.modus === modus);
  leuchtAnzeige(); reglerAnzeige(); schriftSetzen();
  start();
})();
