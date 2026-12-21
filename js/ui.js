// Minimal DOM layer: text only, no panels. Talks to the Director through a handful of methods.
import { REDUCED_MOTION } from './config.js';
const $ = id => document.getElementById(id);

export class UI {
  constructor() {
    this.el = { caption: $('caption'), capTitle: $('capTitle'), capCopy: $('capCopy'), flower: $('flower'), flowerTitleEl: $('flowerTitle'), flowerCopy: $('flowerCopy'), lookCloser: $('lookCloser'), sit: $('sitBtn'), menu: $('menu'), ret: $('returnBtn'), hint: $('hint'), toast: $('toast'), tour: $('tourBtn'), mode: $('modeBtn'), sound: $('soundBtn') };
    this.flowerTitle = ''; this.capTimer = 0; this.toastTimer = 0; this.nearHero = null; this.handlers = {};
    this.el.sit.addEventListener('click', () => this.handlers.interact && this.handlers.interact());
    this.el.lookCloser.addEventListener('click', () => this.handlers.interact && this.handlers.interact());
    $('closeFlower').addEventListener('click', () => this.handlers.closeFlower && this.handlers.closeFlower());
    $('releasePetals').addEventListener('click', () => this.handlers.petals && this.handlers.petals());
    this.el.ret.addEventListener('click', () => this.handlers.leaveSky && this.handlers.leaveSky());
    this.el.tour.addEventListener('click', () => this.handlers.tour && this.handlers.tour());
    this.el.mode.addEventListener('click', () => this.handlers.mode && this.handlers.mode());
    this.el.sound.addEventListener('click', () => this.handlers.sound && this.handlers.sound());
    document.querySelectorAll('[data-time]').forEach(b => b.addEventListener('click', () => this.handlers.time && this.handlers.time(b.dataset.time)));
    this.tourOn = false;
  }
  on(name, fn) { this.handlers[name] = fn; }
  // caption(null) hides; caption([title, copy], ms?, sky?)
  caption(c, ms = 0, sky = false) {
    clearTimeout(this.capTimer); const e = this.el;
    if (!c) { e.caption.classList.remove('on'); return; }
    const fill = () => { e.capTitle.textContent = c[0] || ''; e.capTitle.style.display = c[0] ? '' : 'none'; e.capCopy.textContent = c[1] || ''; e.caption.classList.toggle('sky', !!sky); e.caption.classList.add('on'); };
    if (e.caption.classList.contains('on')) { e.caption.classList.remove('on'); setTimeout(fill, REDUCED_MOTION ? 0 : 700); } else fill();
    if (ms) this.capTimer = setTimeout(() => e.caption.classList.remove('on'), ms);
  }
  setInteract(h) {
    if (h === this.nearHero) return; this.nearHero = h; this.el.lookCloser.hidden = !h;
  }
  setSeat(on) { if (this.el.sit.hidden === !on) return; this.el.sit.hidden = !on; }
  setSeated(on) { this.seated = on; this.el.ret.textContent = on ? 'Stand up' : 'Return to the garden'; this.el.ret.hidden = !on && !document.body.classList.contains('sky-mode'); this.el.menu.style.visibility = on ? 'hidden' : ''; }
  showFlower(h) { const e = this.el; this.flowerTitle = h.title; e.flowerTitleEl.textContent = h.title; e.flowerCopy.textContent = h.copy; e.flower.hidden = false; requestAnimationFrame(() => e.flower.classList.add('on')); this.caption(null); }
  hideFlower() { this.flowerTitle = ''; this.el.flower.classList.remove('on'); setTimeout(() => { if (!this.flowerTitle) this.el.flower.hidden = true; }, 1200); }
  setTourActive(on) { this.tourOn = on; this.el.tour.textContent = on ? 'End tour' : 'Tour'; }
  toast(msg, ms = 4200) { const t = this.el.toast; t.textContent = msg; t.classList.add('on'); clearTimeout(this.toastTimer); this.toastTimer = setTimeout(() => t.classList.remove('on'), ms); }
  setTime(name) { document.querySelectorAll('[data-time]').forEach(b => b.setAttribute('aria-pressed', b.dataset.time === name ? 'true' : 'false')); }
  setSky(on) { document.body.classList.toggle('sky-mode', on); this.el.ret.hidden = !on; this.el.menu.style.visibility = on ? 'hidden' : ''; }
  // ---- the nightly 11:11 PM IST shower
  initEvent(api) {
    const btn = $('eventBtn'), sheet = $('eventSheet'); this.ev = { btn, sheet, text: $('eventText'), local: $('evLocal'), count: $('evCount'), open: false, api };
    btn.hidden = false;
    const toggle = on => { this.ev.open = on; btn.setAttribute('aria-expanded', on); if (on) { sheet.hidden = false; requestAnimationFrame(() => sheet.classList.add('on')); } else { sheet.classList.remove('on'); setTimeout(() => { if (!this.ev.open) sheet.hidden = true; }, 900); } };
    btn.addEventListener('click', () => toggle(!this.ev.open)); $('evClose').addEventListener('click', () => toggle(false));
    $('evPreview').addEventListener('click', () => { toggle(false); api.preview(); });
  }
  updateEvent(info, previewing) {
    const e = this.ev; if (!e) return; const fmt = s => { s = Math.max(0, Math.floor(s)); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60; return (h ? h + 'h ' : '') + String(m).padStart(h ? 2 : 1, '0') + 'm ' + String(x).padStart(2, '0') + 's'; };
    const local = new Date(info.start).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }), day = new Date(info.start).toLocaleDateString([], { weekday: 'long' });
    if (previewing) { e.text.textContent = 'A preview of the 11:11 sky'; e.btn.classList.add('live'); }
    else if (info.active) { e.text.textContent = 'The sky is open · ' + fmt(info.secondsLeft) + ' left'; e.btn.classList.add('live'); }
    else { e.text.textContent = 'Meteor shower · 11:11 PM IST · in ' + fmt(info.secondsToStart); e.btn.classList.remove('live'); }
    e.local.textContent = 'Where you are: ' + day + ', ' + local;
    e.count.textContent = info.active ? 'It is falling now.' : 'Starts in ' + fmt(info.secondsToStart);
  }
  setMode(m) { this.el.mode.textContent = m === 'orbit' ? 'Walk' : 'Orbit'; }
  setSound(m) { this.el.sound.textContent = m === 'off' ? 'Sound off' : m === 'garden' ? 'Sound on' : 'With soft pad'; }
  hintOnce() { const h = this.el.hint; h.classList.add('on'); setTimeout(() => h.classList.remove('on'), 9000); }
}
