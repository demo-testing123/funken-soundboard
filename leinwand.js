/* START IT SMART – Leinwand (Publikumsansicht 16:9).
 * Zeigt nur, was die Regie verlangt. Startet nie selbst Ton: Ein Film läuft ausschließlich auf einen frischen,
 * einmaligen Startbefehl. Nach Neuladen, Verbindungsverlust oder Wiederverbindung wird nur das Bild wiederhergestellt.
 * ?vorschau=1  stumme Vorschau in der Regie (zeigt das von der Leinwand bestätigte Bild, lädt keinen Film)
 * ?pruefung=1  nur für die automatische Prüfung (werkzeuge/test) */
'use strict';
(() => {
  const F = window.FUNKEN;
  const q = new URLSearchParams(location.search);
  const VORSCHAU = q.has('vorschau');
  const PRUEFUNG = q.has('pruefung');
  const ID = Math.random().toString(36).slice(2, 10);
  const $ = (s) => document.querySelector(s);
  const buehne = $('#buehne'), cvG = $('#grund'), cvL = $('#licht'), gG = cvG.getContext('2d'), gL = cvL.getContext('2d');
  const video = $('#film'), bildungEl = $('#bildung'), platz = $('#platzhalter'), testbildEl = $('#testbild');
  const TEXT = { eroeffnung: $('#eroeffnung'), botschaft: $('#botschaft'), absender: $('#absender') };
  document.body.classList.add(VORSCHAU ? 'vorschau' : 'einrichten');

  const sitz = {
    get(k, d) { try { const v = sessionStorage.getItem('funken.lw.' + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { sessionStorage.setItem('funken.lw.' + k, JSON.stringify(v)); } catch { /* privat */ } },
  };

  let W = 0, H = 0;
  function groesse() {
    const r = buehne.getBoundingClientRect(), dpr = Math.min(VORSCHAU ? 1.25 : 2, devicePixelRatio || 1);
    W = r.width; H = r.height;
    for (const [cv, g] of [[cvG, gG], [cvL, gL]]) {
      cv.width = Math.max(1, Math.round(W * dpr)); cv.height = Math.max(1, Math.round(H * dpr));
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
  }
  addEventListener('resize', groesse); groesse();

  // ------------------------------------------------------------ CD-Farben (zentral aus gemeinsam/cd.css)
  const css = getComputedStyle(document.documentElement);
  const rgb = (n) => { const h = css.getPropertyValue(n).trim().replace('#', ''); return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)); };
  const mische = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
  const s3 = (c) => c.join(',');
  const C = { gold: rgb('--cd-gold'), petrol: rgb('--cd-petrol'), weiss: rgb('--cd-weiss'), nacht: rgb('--cd-nachtblau'), nachtHell: rgb('--cd-nachtblau-hell'), nachtTief: rgb('--cd-nachtblau-tief') };
  const FB = {
    gold: s3(C.gold), goldHell: s3(mische(C.gold, C.weiss, .5)), kern: s3(mische(C.gold, C.weiss, .88)), weiss: s3(C.weiss),
    petrol: s3(C.petrol), petrolHell: s3(mische(C.petrol, C.weiss, .55)), knoten: s3(mische(C.petrol, C.weiss, .8)),
    nacht: `rgb(${s3(C.nacht)})`, nachtHell: `rgb(${s3(C.nachtHell)})`, nachtTief: `rgb(${s3(C.nachtTief)})`, tief: s3(C.nachtTief),
  };

  function zufall(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
  const rnd = zufall(11);
  const klemme = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
  const glatt = (x) => { x = klemme(x); return x * x * (3 - 2 * x); };

  // ------------------------------------------------------------ Zustand
  const Z = {
    aktiv: !VORSCHAU, freigegeben: false,
    modus: sitz.get('modus', 'show'), leuchtkraft: sitz.get('leuchtkraft', 1), filmLautstaerke: sitz.get('filmLautstaerke', 0.9),
    film: null,                // {auftrag, sim, start, dauer, laeuft, stumm}
    filmUrl: null, filmSrc: null, filmStatus: 'keins', filmDauer: 0,
    regieZuletzt: 0, testbildBis: 0, fehler: '',
  };
  const erledigt = new Set(sitz.get('erledigt', []));   // ausgeführte Filmaufträge – nie zweimal
  let motiv = '', gruppe = 0, ki = false, netzStart = null, jetzt = 0;
  const EB = { funke: [0, 0], ki: [0, 0], bildung: [0, 0], netz: [0, 0], eroeffnung: [0, 0], botschaft: [0, 0], absender: [0, 0], abdunkeln: [0, 0] };
  const FILM = [0, 0];
  const POS = { y: [0.46, 0.46], s: [1, 1] };
  const NETZMOTIVE = ['netz', 'botschaft', 'absender'];

  function ziele(m) {
    if (m === 'eroeffnung') return { funke: 1, eroeffnung: 1 };
    if (m === 'bildung') return bildungHatInhalt(gruppe) ? { bildung: 1 } : { funke: 1 };
    if (m === 'netz') return { funke: 1, netz: 1 };
    if (m === 'botschaft') return { funke: 1, botschaft: 1, abdunkeln: 1 };        // goldener Funke mit Schriftzug auf Nachtblau
    if (m === 'absender') return { netz: .25, absender: 1 };                        // Abschlussfolie mit QR, ruhiger Grund
    return { funke: 1 };
  }

  function anwenden(s, sofort) {
    if (!s) return;
    const m = F.MOTIVE.includes(s.motiv) && s.motiv !== 'film' ? s.motiv : 'funke';   // Film = eigene Ebene darüber
    const g = m === 'bildung' ? (Number(s.gruppe) || 1) : 0;
    if (m !== motiv || g !== gruppe) {
      if (NETZMOTIVE.includes(m)) { if (netzStart === null) netzStart = jetzt - (m !== 'netz' || sofort ? 40 : 0); }
      else netzStart = null;
      motiv = m; gruppe = g;
      if (m === 'bildung') bildungZeigen(g); else bildungVerlassen();
    }
    ki = !!s.ki;
    zieleSetzen(sofort);
  }
  function zieleSetzen(sofort) {
    const z = ziele(motiv);
    if (ki) { for (const k in z) z[k] *= 0.3; z.funke = Math.max(.6, z.funke || 0); z.ki = 1; }
    for (const k in EB) { EB[k][1] = z[k] || 0; if (sofort) EB[k][0] = EB[k][1]; }
    POS.y[1] = motiv === 'eroeffnung' || motiv === 'botschaft' ? 0.34 : motiv === 'absender' ? 0.22 : 0.46;
    POS.s[1] = ki ? 0.85 : motiv === 'absender' ? 0.6 : 1;
    if (sofort) { POS.y[0] = POS.y[1]; POS.s[0] = POS.s[1]; }
  }

  // ------------------------------------------------------------ Hintergrund: Nachtblau, ruhiger Nebel, feiner Lichtstaub
  const NEBEL = [
    { x: .26, y: .32, r: .75, c: s3(mische(C.nachtHell, C.weiss, .08)), a: .10, s: .021, p: 0 },
    { x: .78, y: .66, r: .85, c: s3(C.nachtHell), a: .14, s: .017, p: 2 },
    { x: .55, y: .92, r: .7, c: FB.petrol, a: .035, s: .025, p: 4 },
  ];
  const STAUB = Array.from({ length: 140 }, () => ({ x: rnd(), y: rnd(), r: .4 + rnd() * 1.1, a: .05 + rnd() * .2, v: .002 + rnd() * .006, p: rnd() * 6.3, f: .3 + rnd() * .8 }));
  function weich(g, x, y, r, c, a) {
    if (a <= 0.002 || r <= 0) return;
    a = Math.min(1, a);
    const gr = g.createRadialGradient(x, y, 0, x, y, r);
    gr.addColorStop(0, `rgba(${c},${a})`); gr.addColorStop(.3, `rgba(${c},${a * .45})`); gr.addColorStop(1, `rgba(${c},0)`);
    g.fillStyle = gr; g.beginPath(); g.arc(x, y, r, 0, 6.2832); g.fill();
  }
  function hintergrund(g) {
    const fy = POS.y[0] * H;
    const gr = g.createRadialGradient(W * .5, fy, 0, W * .5, fy, Math.hypot(W, H) * .62);
    gr.addColorStop(0, FB.nachtHell); gr.addColorStop(.42, FB.nacht); gr.addColorStop(1, FB.nachtTief);
    g.fillStyle = gr; g.fillRect(0, 0, W, H);
    g.globalCompositeOperation = 'lighter';
    for (const n of NEBEL) weich(g, (n.x + Math.sin(jetzt * n.s + n.p) * .05) * W, (n.y + Math.cos(jetzt * n.s * .8 + n.p) * .04) * H, n.r * H, n.c, n.a);
    for (const s of STAUB) {
      const y = ((s.y - jetzt * s.v) % 1 + 1) % 1, x = s.x + Math.sin(jetzt * .1 + s.p) * .01;
      g.fillStyle = `rgba(${FB.weiss},${s.a * (.55 + .45 * Math.sin(jetzt * s.f + s.p))})`;
      g.beginPath(); g.arc(x * W, y * H, s.r * H / 1080, 0, 6.2832); g.fill();
    }
    g.globalCompositeOperation = 'source-over';
  }

  // ------------------------------------------------------------ Der goldene Funke: Kern, weiches Leuchten, ruhiges Pulsieren, wenige Partikel
  const PARTIKEL = [];
  let naechsterPartikel = 0;
  function funke(g, a, dt) {
    const x = W * .5, y = POS.y[0] * H;
    const puls = 1 + .08 * Math.sin(jetzt * 2 * Math.PI / 5.5) + .02 * Math.sin(jetzt * 5.3);
    const R = H * .014 * POS.s[0] * puls;
    if (a > .2 && jetzt > naechsterPartikel) {
      naechsterPartikel = jetzt + .45 + rnd() * .6;
      PARTIKEL.push({ x: x + (rnd() - .5) * R * 2.5, y: y - R * .3, vx: (rnd() - .5) * .012, vy: -(.016 + rnd() * .026), t: 0, d: 3.5 + rnd() * 3.5, r: 1.3 + rnd() * 1.6, p: rnd() * 6.3 });
    }
    g.globalCompositeOperation = 'lighter';
    for (let i = PARTIKEL.length - 1; i >= 0; i--) {
      const f = PARTIKEL[i]; f.t += dt;
      if (f.t > f.d) { PARTIKEL.splice(i, 1); continue; }
      f.x += (f.vx + Math.sin(f.t * 1.3 + f.p) * .006) * H * dt; f.y += f.vy * H * dt;
      const fa = a * Math.sin(Math.PI * f.t / f.d) * .9;
      weich(g, f.x, f.y, f.r * 4.5 * H / 1080, FB.gold, fa * .35);
      g.fillStyle = `rgba(${FB.kern},${fa})`; g.beginPath(); g.arc(f.x, f.y, f.r * H / 1080, 0, 6.2832); g.fill();
    }
    if (a > .002) {
      weich(g, x, y, R * 40, FB.gold, .045 * a * puls);
      weich(g, x, y, R * 16, FB.gold, .14 * a * puls);
      weich(g, x, y, R * 6, FB.gold, .42 * a);
      weich(g, x, y, R * 2.2, FB.goldHell, .9 * a);
      weich(g, x, y, R * .9, FB.kern, a);
      g.fillStyle = `rgba(${FB.kern},${a})`; g.beginPath(); g.arc(x, y, R * .42, 0, 6.2832); g.fill();
    }
    g.globalCompositeOperation = 'source-over';
  }

  // ------------------------------------------------------------ KI: petrolfarbene Lichtstruktur mit hellen Knoten (abstrakt, keine Figur)
  // Für den Beamer kräftiger als im Entwurf: dickere Linien, hellere Knoten; zusätzlich Leuchtkraft aus der Vorbereitung.
  const KN = 110, KP = [], KK = [];
  for (let i = 0; i < KN; i++) { const y = 1 - 2 * (i + .5) / KN, r = Math.sqrt(1 - y * y), th = i * 2.39996; KP.push([Math.cos(th) * r, y, Math.sin(th) * r]); }
  for (let i = 0; i < KN; i++) for (let j = i + 1; j < KN; j++) { const d = Math.hypot(KP[i][0] - KP[j][0], KP[i][1] - KP[j][1], KP[i][2] - KP[j][2]); if (d < .37) KK.push([i, j, rnd()]); }
  const WELLEN = []; let naechsteWelle = 0, pegel = 0, pegelZeit = -9;
  function stimme() {
    if (performance.now() / 1000 - pegelZeit < .35) return klemme(pegel * 1.6);
    return .22 + .06 * Math.sin(jetzt * 1.3);   // ohne Pegel: ruhiges Atmen
  }
  let amp = .2;
  function kiZeichnen(g, a) {
    if (a < .005) return;
    amp += (stimme() - amp) * .25;
    const LK = Z.leuchtkraft, cx = W * .5, cy = POS.y[0] * H, R = H * .29 * (1 + .03 * amp);
    const ry = jetzt * .1, rx = .42 + .05 * Math.sin(jetzt * .2);
    const P = KP.map(([x, y, z]) => {
      const x1 = x * Math.cos(ry) - z * Math.sin(ry), z1 = x * Math.sin(ry) + z * Math.cos(ry);
      const y2 = y * Math.cos(rx) - z1 * Math.sin(rx), z2 = y * Math.sin(rx) + z1 * Math.cos(rx);
      const p = 1.6 / (2.2 - z2 * .6);
      return [cx + x1 * R * p, cy + y2 * R * p, (z2 + 1) / 2];
    });
    g.globalCompositeOperation = 'lighter';
    weich(g, cx, cy, R * 1.25, FB.petrol, .16 * a * LK * (.7 + .5 * amp));
    if (jetzt > naechsteWelle) { naechsteWelle = jetzt + 1.1 + rnd() * .5; WELLEN.push(jetzt); }
    while (WELLEN.length && jetzt - WELLEN[0] > 4) WELLEN.shift();
    g.lineWidth = Math.max(1.2, H / 620);
    for (const w0 of WELLEN) {
      const l = (jetzt - w0) / 4;
      g.strokeStyle = `rgba(${FB.petrolHell},${Math.min(1, a * LK * .28 * (1 - l) * (.5 + amp))})`;
      g.beginPath(); g.arc(cx, cy, R * (.25 + 1.15 * glatt(l)), 0, 6.2832); g.stroke();
    }
    for (const [i, j, ph] of KK) {
      const d = (P[i][2] + P[j][2]) / 2, puls = .5 + .5 * Math.sin(jetzt * 2.2 + ph * 12);
      g.strokeStyle = `rgba(${FB.petrol},${Math.min(1, a * LK * (.22 + .62 * d * d) * (.65 + .7 * amp * puls))})`;
      g.lineWidth = (.9 + 1.3 * d) * H / 1080;
      g.beginPath(); g.moveTo(P[i][0], P[i][1]); g.lineTo(P[j][0], P[j][1]); g.stroke();
    }
    for (const [x, y, d] of P) {
      weich(g, x, y, (5 + 8 * d) * H / 1080, FB.petrol, a * LK * (.3 + .5 * d));
      g.fillStyle = `rgba(${FB.knoten},${Math.min(1, a * LK * (.45 + .6 * d))})`; g.beginPath(); g.arc(x, y, (1.4 + 2.2 * d) * H / 1080, 0, 6.2832); g.fill();
    }
    g.globalCompositeOperation = 'source-over';
  }

  // ------------------------------------------------------------ Netzwerk: goldene und petrolfarbene Lichtpunkte; äußere gewinnen an Eigenleuchten
  const NETZ = [];
  (() => {
    const r2 = zufall(5); let versuche = 0;
    while (NETZ.length < 58 && versuche++ < 6000) {
      const x = .05 + r2() * .9, y = .09 + r2() * .82, dx = (x - .5) * 16 / 9, dy = y - .46;
      if (Math.hypot(dx, dy) < .1) continue;
      if (NETZ.some((n) => Math.hypot((n.x - x) * 16 / 9, n.y - y) < .13)) continue;
      NETZ.push({ x, y, d: Math.hypot(dx, dy), r: .6 + r2() * .55, p: r2() * 6.3, farbe: r2() < .42 ? 'petrol' : 'gold' });
    }
    NETZ.sort((a, b) => a.d - b.d);
    const dmax = NETZ[NETZ.length - 1].d, wurzel = { x: .5, y: .46, farbe: 'gold' };
    NETZ.forEach((n, i) => {
      const fr = [wurzel, ...NETZ.slice(0, i)].map((m) => ({ m, d: Math.hypot((m.x - n.x) * 16 / 9, m.y - n.y) })).sort((a, b) => a.d - b.d);
      n.eltern = fr[0].m; n.quer = fr[1] && fr[1].d < .28 ? fr[1].m : null;
      n.t0 = 1 + i * .32; n.puls = r2() < .3; n.ph = r2(); n.aussen = n.d / dmax;
    });
  })();
  const farbeVon = (m) => (m.farbe === 'petrol' ? FB.petrolHell : FB.goldHell);
  function netzZeichnen(g, a) {
    if (a < .005 || netzStart === null) return;
    const LK = Z.leuchtkraft, tn = jetzt - netzStart, wurzel = { x: .5, y: POS.y[0], farbe: 'gold' };
    g.globalCompositeOperation = 'lighter';
    for (const n of NETZ) {
      const pr = glatt((tn - n.t0) / 1.6);
      if (pr <= 0) continue;
      for (const [m0, s] of [[n.eltern, 1], [n.quer, .6]]) {
        if (!m0) continue;
        const m = m0.eltern === undefined ? wurzel : m0;
        const x1 = m.x * W, y1 = m.y * H, x2 = x1 + (n.x * W - x1) * pr, y2 = y1 + (n.y * H - y1) * pr;
        const al = Math.min(1, .42 * a * s * LK);
        const gr = g.createLinearGradient(x1, y1, x2, y2);
        gr.addColorStop(0, `rgba(${farbeVon(m)},${al})`); gr.addColorStop(1, `rgba(${farbeVon(n)},${al})`);
        g.strokeStyle = gr; g.lineWidth = Math.max(1.2, H / 720); g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke();
        if (s === 1 && n.puls && pr >= 1) {
          const l = (jetzt * .16 + n.ph) % 1;
          weich(g, x1 + (n.x * W - x1) * l, y1 + (n.y * H - y1) * l, H * .007, farbeVon(n), .6 * a * LK * Math.sin(Math.PI * l));
        }
      }
      const da = glatt((tn - n.t0 - 1.1) / .9), eigen = glatt((tn - n.t0 - 1.5) / 5) * n.aussen;
      const na = a * da * (.75 + .25 * Math.sin(jetzt * .9 + n.p));
      weich(g, n.x * W, n.y * H, H * (.022 + .032 * eigen) * n.r, n.farbe === 'petrol' ? FB.petrol : FB.gold, (.28 + .3 * eigen) * na * LK);
      weich(g, n.x * W, n.y * H, H * (.0075 + .0035 * eigen) * n.r, n.farbe === 'petrol' ? FB.knoten : FB.kern, Math.min(1, na * LK));
    }
    g.globalCompositeOperation = 'source-over';
  }

  // Ruhiger dunkler Grund hinter Schrift und Logo (Lesbarkeit, Freiraum)
  function abdunkeln(g, a) {
    if (a < .01) return;
    g.save(); g.translate(W * .5, H * (motiv === 'absender' ? .56 : .6)); g.scale(1, .45);
    const d = g.createRadialGradient(0, 0, 0, 0, 0, W * .38);
    d.addColorStop(0, `rgba(${FB.tief},${.9 * a})`); d.addColorStop(.6, `rgba(${FB.tief},${.6 * a})`); d.addColorStop(1, `rgba(${FB.tief},0)`);
    g.fillStyle = d; g.fillRect(-W * .4, -W * .4, W * .8, W * .8); g.restore();
  }

  // ------------------------------------------------------------ Bildungsaufnahmen
  const BIL = { medien: {}, titel: {}, aktiv: 0, idx: 0, slot: null, timer: 0, standzeit: 9, ueber: 1.8, raeumen: 0 };
  const istVideo = (u) => /\.(mp4|webm|m4v|mov)$/i.test(u.split('?')[0]);
  const bildungHatInhalt = (g) => (BIL.medien[g] || []).some((x) => x.ok) || (Z.modus === 'test');

  function bildungVorladen(listen, einst) {
    if (einst) { BIL.standzeit = einst.standzeit_s || BIL.standzeit; BIL.ueber = einst.ueberblendung_s || BIL.ueber; for (const gr of einst.gruppen || []) BIL.titel[gr.gruppe] = gr.titel; }
    for (const [g, urls] of Object.entries(listen || {})) {
      const alt = BIL.medien[g] || [];
      const neu = urls.map((url) => alt.find((x) => x.url === url) || { url, typ: istVideo(url) ? 'video' : 'bild', ok: false, fehler: false });
      BIL.medien[g] = neu;
      for (const it of neu) if (!it.ok && !it.laedt && !it.fehler) ladeMedium(it);
    }
    status();
  }
  async function ladeMedium(it) {
    it.laedt = true;
    try {
      if (it.typ === 'bild') {
        const img = new Image(); img.decoding = 'async'; img.src = it.url;
        await img.decode();
        Object.assign(it, { w: img.naturalWidth, h: img.naturalHeight, src: it.url, img });
      } else {
        let src = it.url;
        if (!VORSCHAU) {
          const r = await fetch(it.url, { cache: 'no-store' });
          if (!r.ok) throw new Error('HTTP ' + r.status);
          src = URL.createObjectURL(await r.blob());
        }
        const meta = await probe(src);
        Object.assign(it, { w: meta.w, h: meta.h, src });
      }
      it.ok = true;
    } catch { it.fehler = true; }
    it.laedt = false;
    status();
    if (motiv === 'bildung' && Number(gruppe) === Number(Object.keys(BIL.medien).find((g) => BIL.medien[g].includes(it))) && !BIL.slot) { bildungZeigen(gruppe, true); zieleSetzen(); }
  }
  function probe(src) {
    return new Promise((ok, fehler) => {
      const v = document.createElement('video');
      const t = setTimeout(() => fehler(new Error('Zeitüberschreitung')), 15000);
      v.preload = 'metadata'; v.muted = true;
      v.onloadedmetadata = () => { clearTimeout(t); ok({ w: v.videoWidth, h: v.videoHeight, d: v.duration }); v.removeAttribute('src'); v.load(); };
      v.onerror = () => { clearTimeout(t); fehler(new Error('nicht abspielbar')); };
      v.src = src;
    });
  }
  function bildungZeigen(g, neu) {
    clearTimeout(BIL.raeumen);
    if (!neu && BIL.aktiv === g && BIL.slot) return;
    BIL.aktiv = g; BIL.idx = 0;
    naechstesDia();
  }
  function bildungVerlassen() {
    clearTimeout(BIL.timer); BIL.aktiv = 0;
    clearTimeout(BIL.raeumen);
    BIL.raeumen = setTimeout(() => { if (motiv !== 'bildung') { for (const d of [...bildungEl.children]) entferneDia(d); BIL.slot = null; } }, 3500);
  }
  function entferneDia(d) { for (const v of d.querySelectorAll('video')) { v.pause(); v.removeAttribute('src'); v.load(); } d.remove(); }
  function naechstesDia() {
    clearTimeout(BIL.timer);
    const g = BIL.aktiv; if (!g) return;
    const liste = (BIL.medien[g] || []).filter((x) => x.ok);
    let d;
    if (!liste.length) {
      if (Z.modus !== 'test') {                             // Show: kein Platzhalter, der Funke bleibt (ziele)
        const alt = BIL.slot; BIL.slot = null;
        if (alt) { alt.classList.remove('an'); setTimeout(() => entferneDia(alt), BIL.ueber * 1000 + 200); }
        return;
      }
      d = document.createElement('div'); d.className = 'dia platz';
      d.innerHTML = '<b>PLATZHALTER – NUR IM TESTMODUS</b><span></span><small>Hier erscheinen die freigegebenen Originalaufnahmen dieser Gruppe.</small>';
      d.querySelector('span').textContent = `Gruppe ${g}: ${BIL.titel[g] || ''}`;
    } else {
      const it = liste[Math.min(BIL.idx, liste.length - 1)];
      d = dia(it, liste.length);
      if (BIL.idx < liste.length - 1) {                    // letztes Bild bleibt stehen (keine Schleife)
        if (it.typ === 'bild') BIL.timer = setTimeout(() => { BIL.idx++; naechstesDia(); }, BIL.standzeit * 1000);
        else d.querySelector('.vg').addEventListener('ended', () => { if (BIL.aktiv === g) { BIL.idx++; naechstesDia(); } });
      }
    }
    d.style.transitionDuration = BIL.ueber + 's';
    const alt = BIL.slot;
    bildungEl.append(d); BIL.slot = d;
    void d.offsetWidth;
    requestAnimationFrame(() => { d.classList.add('an'); requestAnimationFrame(() => d.classList.add('fahrt')); });
    if (alt) { alt.classList.remove('an'); setTimeout(() => entferneDia(alt), BIL.ueber * 1000 + 200); }
  }
  function dia(it, anzahl) {
    const d = document.createElement('div');
    d.className = 'dia';
    const seite = (it.w && it.h) ? it.w / it.h : 16 / 9;
    if (Math.abs(seite - 16 / 9) < 0.12) d.classList.add('voll');
    const dauer = BIL.standzeit + BIL.ueber * 2;
    d.style.setProperty('--ox', (40 + rnd() * 20).toFixed(1) + '%');
    d.style.setProperty('--oy', (40 + rnd() * 20).toFixed(1) + '%');
    if (it.typ === 'bild') {
      for (const k of ['hg', 'vg']) {
        const img = document.createElement('img'); img.className = k; img.src = it.src; img.alt = ''; img.draggable = false;
        img.style.transitionDuration = dauer + 's'; d.append(img);
      }
    } else {
      const v = document.createElement('video');
      v.className = 'vg'; v.muted = true; v.playsInline = true; v.src = it.src; v.loop = anzahl <= 1;
      d.style.setProperty('--zoom', '1.015'); v.style.transitionDuration = dauer + 's';
      if (VORSCHAU) { v.preload = 'metadata'; v.src = it.src + '#t=0.5'; } else { v.autoplay = true; v.play().catch(() => {}); }
      d.append(v);
    }
    return d;
  }
  const bildungZaehlen = () => Object.fromEntries(Object.entries(BIL.medien).map(([g, l]) => [g, { gesamt: l.length, ok: l.filter((x) => x.ok).length, fehler: l.filter((x) => x.fehler).length }]));

  // ------------------------------------------------------------ Film (Ton kommt aus diesem Fenster)
  async function filmVorladen(src) {
    if (VORSCHAU || !src) return;
    if (Z.filmSrc === src && (Z.filmStatus === 'ok' || Z.filmStatus === 'laedt')) return;
    Z.filmSrc = src; Z.filmStatus = 'laedt'; status();
    try {
      const r = await fetch(src, { cache: 'no-store' });
      if (r.status === 404) { Z.filmStatus = 'fehlt'; status(); return; }
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const url = URL.createObjectURL(await r.blob());
      const meta = await probe(url);
      if (!(meta.d > 0)) throw new Error('keine Dauer');
      if (Z.filmUrl && Z.filmUrl !== url && !Z.film) URL.revokeObjectURL(Z.filmUrl);
      Z.filmUrl = url; Z.filmDauer = meta.d; Z.filmStatus = 'ok';
    } catch { Z.filmStatus = 'defekt'; }
    status();
  }
  function merke(auftrag) {
    erledigt.add(auftrag);
    sitz.set('erledigt', [...erledigt].slice(-30));
  }
  function filmStart(m) {
    if (VORSCHAU || !Z.aktiv || !m.auftrag || erledigt.has(m.auftrag)) return;
    merke(m.auftrag);
    if (!(Date.now() - (m.t || 0) <= F.FRIST_BEFEHL_MS)) { status({ ereignis: { art: 'verworfen', auftrag: m.auftrag } }); return; }
    if (Z.film) { status({ ereignis: { art: 'filmfehler', auftrag: m.auftrag, text: 'Es läuft bereits ein Film.' } }); return; }
    testbildAus();
    if (m.sim) {
      if (Z.modus !== 'test') { status({ ereignis: { art: 'filmfehler', auftrag: m.auftrag, text: 'Simulation nur im Testmodus.' } }); return; }
      Z.film = { auftrag: m.auftrag, sim: true, start: jetzt, dauer: m.simDauer || 52, laeuft: true };
      platz.querySelector('span').textContent = 'Zukunftsfilm F01 (Simulation)';
      FILM[1] = 1;
      status({ ereignis: { art: 'filmstart', auftrag: m.auftrag } });
      return;
    }
    if (Z.filmStatus !== 'ok' || !Z.filmUrl) { status({ ereignis: { art: 'filmfehler', auftrag: m.auftrag, text: 'Film ist in der Leinwand nicht geladen.' } }); return; }
    clearInterval(blende);
    if (video.src !== Z.filmUrl) video.src = Z.filmUrl;
    video.currentTime = 0;
    video.muted = false;
    video.volume = klemme(m.lautstaerke ?? Z.filmLautstaerke);
    Z.film = { auftrag: m.auftrag, sim: false, laeuft: false };
    const gestartet = (stumm) => {
      if (!Z.film || Z.film.auftrag !== m.auftrag) { video.pause(); return; }
      Z.film.laeuft = true; Z.film.stumm = !!stumm; FILM[1] = 1;
      status({ ereignis: { art: 'filmstart', auftrag: m.auftrag } });
    };
    video.play().then(() => gestartet(false)).catch(async (e) => {
      if (PRUEFUNG) { try { video.muted = true; await video.play(); gestartet(true); return; } catch { /* weiter unten */ } }
      Z.film = null; FILM[1] = 0;
      status({ ereignis: { art: 'filmfehler', auftrag: m.auftrag, text: `Start verweigert (${e.name}) – einmal in die Leinwand klicken.` } });
    });
  }
  let blende = 0;
  function filmEnde(art) {
    const f = Z.film; if (!f) return;
    Z.film = null; clearInterval(blende);
    if (!f.sim) video.pause();
    anwenden({ motiv: 'funke' }, true);    // Der Film endet im Funken: darunter steht sofort der Funke, der Film blendet aus
    FILM[1] = 0;
    status({ ereignis: { art, auftrag: f.auftrag } });
  }
  function filmStopp(sanft, dauer = 1.5) {
    const f = Z.film; if (!f) return;
    if (f.sim || !sanft) { if (!f.sim) video.volume = 0; filmEnde('filmstopp'); return; }
    clearInterval(blende);
    const start = video.volume, t0 = performance.now();
    FILM[1] = 0;
    blende = setInterval(() => {
      const k = Math.min(1, (performance.now() - t0) / (dauer * 1000));
      video.volume = start * (1 - k);
      if (k >= 1) { clearInterval(blende); filmEnde('filmstopp'); }
    }, 40);
  }
  video.addEventListener('ended', () => { if (Z.film && !Z.film.sim) filmEnde('filmende'); });
  video.addEventListener('error', () => { if (Z.film && !Z.film.sim) { Z.fehler = 'Film nicht abspielbar'; filmEnde('filmfehler'); } });

  function notstopp() {
    clearInterval(blende);
    if (Z.film && !Z.film.sim) video.volume = 0;
    if (Z.film) filmEnde('filmstopp');
    video.pause();
    tonAus();
    testbildAus();
    if (Z.aktiv || VORSCHAU) anwenden({ motiv: 'funke', gruppe: 0, ki: false });
  }

  // ------------------------------------------------------------ Testbild und Tontest (nur aus der Vorbereitung)
  function testbild(dauer) {
    testbildEl.innerHTML = '<div class="rahmen"></div><div class="sicher"></div><div class="mitte"></div><div class="text">Leinwand-Testbild 16:9<small>Rahmen = Bildkante · gestrichelt = sicherer Bereich · Graustufen müssen unterscheidbar sein</small></div><div class="stufen"></div>';
    testbildEl.querySelector('.stufen').innerHTML = Array.from({ length: 11 }, (_, i) => `<i style="background:rgb(${i * 25.5},${i * 25.5},${i * 25.5})"></i>`).join('');
    testbildEl.hidden = false; Z.testbildBis = Date.now() + dauer; status();
  }
  function testbildAus() { if (!testbildEl.hidden) { testbildEl.hidden = true; Z.testbildBis = 0; status(); } }
  let tonCtx = null, tonQuelle = null;
  function tontest() {
    try {
      tonCtx = tonCtx || new AudioContext();
      tonCtx.resume().catch(() => {});
      tonAus();
      const o = tonCtx.createOscillator(), g = tonCtx.createGain(), t = tonCtx.currentTime;
      o.frequency.value = 440; o.connect(g); g.connect(tonCtx.destination);
      const v = .3 * klemme(Z.filmLautstaerke);
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v, t + .05); g.gain.setValueAtTime(v, t + .9); g.gain.linearRampToValueAtTime(0, t + 1);
      o.start(t); o.stop(t + 1.05); tonQuelle = o; o.onended = () => { if (tonQuelle === o) tonQuelle = null; };
    } catch { /* ohne Ton */ }
  }
  function tonAus() { if (tonQuelle) { try { tonQuelle.stop(); } catch { /* aus */ } tonQuelle = null; } }

  // ------------------------------------------------------------ Verbindung zur Regie
  const kanal = new BroadcastChannel(F.KANAL + (PRUEFUNG ? '-pruefung' : ''));
  let regieSoll = null, bestaetigt = null, bestaetigtZeit = 0;   // nur Vorschau
  let funkstilleBis = 0;                  // nur Prüfung: Verbindungsverlust nachstellen
  function status(extra = {}) {
    if (VORSCHAU || performance.now() < funkstilleBis) return;
    const f = Z.film;
    kanal.postMessage({
      typ: 'status', id: ID, version: F.VERSION, aktiv: Z.aktiv, freigegeben: Z.freigegeben,
      vollbild: !!(document.fullscreenElement || document.webkitFullscreenElement), sichtbar: document.visibilityState,
      motiv, gruppe, ki, modus: Z.modus, testbild: !testbildEl.hidden,
      film: f ? { auftrag: f.auftrag, sim: f.sim, laeuft: f.laeuft, stumm: !!f.stumm,
        zeit: f.sim ? jetzt - f.start : video.currentTime || 0, dauer: f.sim ? f.dauer : (video.duration || Z.filmDauer || 0) } : null,
      geladen: { film: Z.filmStatus, filmDauer: Z.filmDauer, filmSrc: Z.filmSrc, bildung: bildungZaehlen() },
      fehler: Z.fehler, ...extra,
    });
  }
  kanal.onmessage = (ev) => {
    const m = ev.data || {};
    if (m.an && m.an !== ID) return;
    switch (m.typ) {
      case 'hallo': status(); break;
      case 'waehle':
        if (VORSCHAU) break;
        Z.aktiv = m.id === ID;
        document.body.classList.toggle('passiv', !Z.aktiv);
        if (!Z.aktiv) { if (Z.film) { video.volume = 0; filmEnde('filmstopp'); } video.pause(); tonAus(); testbildAus(); }
        break;
      case 'zustand':
        Z.regieZuletzt = performance.now();
        if (m.modus && m.modus !== Z.modus) { Z.modus = m.modus; sitz.set('modus', Z.modus); if (motiv === 'bildung') { bildungZeigen(gruppe, true); } }
        if (typeof m.leuchtkraft === 'number') { Z.leuchtkraft = klemme(m.leuchtkraft, .5, 2); sitz.set('leuchtkraft', Z.leuchtkraft); }
        if (typeof m.filmLautstaerke === 'number') {
          Z.filmLautstaerke = klemme(m.filmLautstaerke); sitz.set('filmLautstaerke', Z.filmLautstaerke);
          if (Z.film && !Z.film.sim && !blende) video.volume = Z.filmLautstaerke;
        }
        if (VORSCHAU) { regieSoll = m.soll; break; }
        if (Z.aktiv && m.soll) { sitz.set('soll', m.soll); anwenden(m.soll); zieleSetzen(); }
        break;
      case 'vorladen':
        filmVorladen(m.film);
        bildungVorladen(m.bildung, m.einstellungen);
        break;
      case 'film': filmStart(m); break;
      case 'filmstopp': filmStopp(m.sanft !== false); break;
      case 'notstopp': notstopp(); break;
      case 'pegel': pegel = Number(m.w) || 0; pegelZeit = performance.now() / 1000; break;
      case 'testbild': if (!VORSCHAU) testbild(m.dauer || 10000); break;
      case 'tontest': if (!VORSCHAU && Z.freigegeben) tontest(); break;
      case 'status':
        if (VORSCHAU && m.aktiv) { bestaetigt = m; bestaetigtZeit = performance.now(); }
        break;
      default: break;
    }
  };
  addEventListener('pagehide', () => { if (!VORSCHAU) kanal.postMessage({ typ: 'tschuess', id: ID }); });
  document.addEventListener('visibilitychange', () => status());
  document.addEventListener('fullscreenchange', () => status());
  setInterval(() => status(), F.STATUS_MS);
  setInterval(() => { if (Z.film) status(); }, F.STATUS_FILM_MS);

  // Freigabe: ein Klick erlaubt dem Browser Vollbild und Filmton (bewährte manuelle Lösung)
  function vollbild() {
    try {
      const el = document.documentElement;
      const p = el.requestFullscreen ? el.requestFullscreen({ navigationUI: 'hide' }) : el.webkitRequestFullscreen && el.webkitRequestFullscreen();
      if (p && p.catch) p.catch(() => {});
    } catch { /* nicht erlaubt */ }
  }
  function freigeben() {
    if (VORSCHAU) return;
    if (!(document.fullscreenElement || document.webkitFullscreenElement)) vollbild();
    if (Z.freigegeben) return;
    Z.freigegeben = true;
    document.body.classList.remove('einrichten');
    try { tonCtx = tonCtx || new AudioContext(); tonCtx.resume().catch(() => {}); } catch { /* ohne Ton */ }
    status();
    try { if (window.opener && !window.opener.closed) window.opener.focus(); } catch { /* nicht erlaubt */ }
  }
  addEventListener('click', freigeben);
  addEventListener('dblclick', vollbild);
  // Tasten an die Regie weiterreichen (falls der Fokus versehentlich hier liegt)
  addEventListener('keydown', (e) => {
    if (VORSCHAU || !Z.freigegeben || !Z.aktiv) return;
    kanal.postMessage({ typ: 'taste', id: ID, key: e.key, shift: e.shiftKey, repeat: e.repeat });
    if ([' ', 'ArrowUp', 'ArrowDown', 'Backspace', 'Enter'].includes(e.key)) e.preventDefault();
  });

  // ------------------------------------------------------------ Bildschleife
  let zuletzt = performance.now() / 1000, vorschauFilm = '';
  function rahmen(ms) {
    requestAnimationFrame(rahmen);
    const t = ms / 1000;
    if (VORSCHAU && t - zuletzt < 1 / 30) return;
    const dt = Math.min(.1, Math.max(0, t - zuletzt)); zuletzt = t; jetzt += dt;
    if (VORSCHAU) vorschauFolgen();
    if (!VORSCHAU && !motiv && performance.now() - startZeit > 1500) anwenden({ motiv: 'funke' });  // ohne Regie: ruhiger Funke
    if (Z.film && Z.film.sim && jetzt - Z.film.start >= Z.film.dauer) filmEnde('filmende');
    if (Z.testbildBis && Date.now() > Z.testbildBis) testbildAus();
    const tau = NETZMOTIVE.includes(motiv) ? 2.2 : 1.1, k = 1 - Math.exp(-dt / tau);
    const kRasch = 1 - Math.exp(-dt / .7);    // Abschluss: Botschaft weicht zügig, erst dann erscheint die Abschlussfolie (keine Textüberlagerung)
    for (const [n, e] of Object.entries(EB)) e[0] += (e[1] - e[0]) * (n === 'botschaft' && motiv === 'absender' ? kRasch : k);
    for (const e of Object.values(POS)) e[0] += (e[1] - e[0]) * (1 - Math.exp(-dt / 2.4));
    FILM[0] += (FILM[1] - FILM[0]) * (1 - Math.exp(-dt / (FILM[1] > FILM[0] ? .35 : .5)));
    if (document.body.classList.contains('passiv')) return;
    gG.clearRect(0, 0, W, H); gL.clearRect(0, 0, W, H);
    hintergrund(gG);
    netzZeichnen(gG, EB.netz[0]);
    abdunkeln(gG, EB.abdunkeln[0]);
    kiZeichnen(gL, EB.ki[0]);
    funke(gL, EB.funke[0], dt);
    bildungEl.style.opacity = glatt(EB.bildung[0]).toFixed(3);
    for (const [n, el] of Object.entries(TEXT)) el.style.opacity = (glatt(EB[n][0]) * (n === 'absender' ? 1 - glatt(EB.botschaft[0]) : 1)).toFixed(3);
    const fo = glatt(FILM[0]).toFixed(3);
    const simAn = (Z.film && Z.film.sim) || (VORSCHAU && vorschauFilm);
    video.style.opacity = simAn ? 0 : fo;
    platz.style.opacity = simAn ? fo : 0;
    if (Z.film && Z.film.sim) platz.querySelector('small').textContent = `Simulation · noch ${Math.max(0, Math.ceil(Z.film.dauer - (jetzt - Z.film.start)))} s · endet im Funken`;
  }

  // Vorschau: zeigt das von der aktiven Leinwand bestätigte Bild; ohne Leinwand das Soll der Regie
  function vorschauFolgen() {
    const frisch = bestaetigt && performance.now() - bestaetigtZeit < F.VERLOREN_MS;
    const s = frisch ? { motiv: bestaetigt.motiv, gruppe: bestaetigt.gruppe, ki: bestaetigt.ki } : regieSoll;
    if (s) anwenden(s);
    const f = frisch && bestaetigt.film;
    const text = f ? `Film ${f.sim ? '(Simulation) ' : ''}läuft · ${zeit(f.zeit)} / ${zeit(f.dauer)}` : '';
    if (text !== vorschauFilm) {
      vorschauFilm = text; FILM[1] = text ? 1 : 0;
      platz.querySelector('b').textContent = text ? 'VORSCHAU (STUMM)' : '';
      platz.querySelector('span').textContent = text ? 'Zukunftsfilm F01' : '';
      platz.querySelector('small').textContent = text;
    }
    if (frisch && bestaetigt.modus) Z.modus = bestaetigt.modus;
  }
  const zeit = (s) => `${Math.floor((s || 0) / 60)}:${String(Math.floor((s || 0) % 60)).padStart(2, '0')}`;

  // ------------------------------------------------------------ Start
  const startZeit = performance.now();
  if (VORSCHAU) anwenden({ motiv: 'funke' }, true);
  else {
    const s = sitz.get('soll', null);           // nach Neuladen: sofort das letzte Bild, niemals ein Film
    if (s) anwenden(s.motiv === 'film' ? { motiv: 'funke' } : { ...s, ki: false }, true);
    for (const k of ['eroeffnung', 'botschaft', 'absender']) TEXT[k].style.opacity = 0;
  }
  if (PRUEFUNG) {
    window.__leinwand = {
      id: ID,
      zustand: () => ({ id: ID, aktiv: Z.aktiv, freigegeben: Z.freigegeben, motiv, gruppe, ki, modus: Z.modus, leuchtkraft: Z.leuchtkraft,
        film: Z.film ? { ...Z.film } : null, filmStatus: Z.filmStatus, videoLaeuft: !video.paused, videoStumm: video.muted, videoLautstaerke: video.volume,
        bildung: bildungZaehlen(), sichtbar: Object.fromEntries(Object.entries(EB).map(([k, v]) => [k, +v[0].toFixed(2)])), filmEbene: +FILM[0].toFixed(2),
        dias: bildungEl.children.length, platzhalterDia: !!bildungEl.querySelector('.platz'), passiv: document.body.classList.contains('passiv'), tontest: !!tonQuelle,
        texte: Object.fromEntries(Object.entries(TEXT).map(([k, el]) => [k, +el.style.opacity])) }),
      freigeben: () => { Z.freigegeben = true; document.body.classList.remove('einrichten'); status(); },
      funkstille: (ms) => { funkstilleBis = performance.now() + ms; },
      kanal: (m) => kanal.postMessage(m),
    };
  }
  status();
  requestAnimationFrame(rahmen);
})();
