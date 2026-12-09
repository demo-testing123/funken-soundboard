/* Gemeinsame Absprachen zwischen Regie und Leinwand.
 * Verbindung: BroadcastChannel (nur gleiche Herkunft, also derselbe lokale Server). Stammt aus dem früheren Beamerfenster.
 *
 * Regie → Leinwand
 *   hallo                       Leinwände melden sich sofort mit ihrem Status
 *   waehle   {id}               genau eine Leinwand ist aktiv, alle anderen bleiben dunkel
 *   zustand  {soll, modus, leuchtkraft, filmLautstaerke}
 *                                Bild, das zu sehen sein soll (alle 2 s wiederholt). Startet NIE einen Film.
 *   vorladen {film, bildung}    Film und Bildungsaufnahmen in den Speicher laden
 *   film     {an, auftrag, t, src, lautstaerke, sim}
 *                                Film starten. Wird nur ausgeführt, wenn er höchstens FRIST_BEFEHL alt ist,
 *                                und jeder Auftrag nur einmal (auch nicht nach Neuladen).
 *   filmstopp {sanft}           laufenden Film beenden (sanft = 1,5 s Ausblenden)
 *   notstopp                    an ALLE Leinwände: Film sofort aus, ruhiger Funke
 *   pegel    {w}                Sprechpegel 0…1 für das KI-Licht
 *   testbild {an} / tontest {an} nur aus der Vorbereitung
 * Leinwand → Regie
 *   status   {id, freigegeben, vollbild, motiv, …, film, geladen, ereignis}
 *   taste    {id, key, shift, repeat}   Tasten werden an die Regie weitergereicht
 *   tschuess {id}
 */
'use strict';
window.FUNKEN = Object.freeze({
  KANAL: 'funken-regie',
  VERSION: '1.0',
  STATUS_MS: 2000,          // Leinwand meldet sich regelmäßig
  STATUS_FILM_MS: 250,      // … während des Films häufiger
  VERLOREN_MS: 5000,        // ohne Meldung gilt die Leinwand als getrennt
  BESTAETIGUNG_MS: 3000,    // Filmstart muss in dieser Zeit bestätigt sein
  FRIST_BEFEHL_MS: 2500,    // ältere Startbefehle verwirft die Leinwand
  MOTIVE: ['eroeffnung', 'funke', 'bildung', 'netz', 'botschaft', 'absender', 'film'],
});
