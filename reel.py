#!/usr/bin/env python3
"""
reel.py — single-file generator for a vertical (1080x1920) Albanian "roast the name" reel.

    pip install playwright edge-tts espeakng-loader   (+ playwright install chromium, ffmpeg on PATH)
    python reel.py "Alban"                              -> out/Alban.mp4
    python reel.py "Alban" --voice sq-AL-AnilaNeural    female natural voice
    python reel.py "Alban" --engine espeak              offline robotic voice
    python reel.py "Arben" --preview                    one PNG per scene (fast check)

Natural voice (Microsoft neural, edge-tts) needs internet; falls back to espeak if unreachable.
"""
import argparse, json, subprocess, sys, tempfile
import ctypes, wave, array, asyncio
from pathlib import Path
from playwright.sync_api import sync_playwright
try:
    import espeakng_loader as _e
except ImportError:
    _e = None

# ============================ embedded: name-specific puns ============================
PUNS_JSON = r'''{
  "shaban": {
    "kind": "talk",
    "title": "SHABAN = SHA + BAN",
    "caption": "Po kqyr historinë: Shaban don me thanë \"sha\" plus \"ban\"... [y]shumë flet[/y], [r]pak ban.[/r]",
    "say": "Po kqyr historinë: Shaban don me thanë sha plus ban... shumë flet, pak ban."
  },
  "alban": {
    "title": "ALBAN = SHQIPTAR",
    "caption": "Po kqyr historinë: Alban don me thanë [y]Shqiptar[/y], si flamuri kuq e zi... [r]kuq prej inatit, zi prej borxhit.[/r]",
    "say": "Po kqyr historinë: Alban don me thanë Shqiptar, si flamuri kuq e zi... kuq prej inatit, zi prej borxhit."
  },
  "_default": {
    "title": "{NU} = RED FLAG",
    "caption": "Po kqyr historinë: {N} asht [r]red flag[/r], si flamuri qe valon n'erë... e ti prap e ke ruajt në kontakte.",
    "say": "Po kqyr historinë: {N} asht red flag, si flamuri qe valon n'erë... e ti prap e ke ruajt në kontakte."
  }
}'''

# ============================ embedded: animation renderer ============================
RENDERER_HTML = r'''<!doctype html>
<meta charset="utf-8">
<style>html,body{margin:0;background:#000}canvas{display:block}</style>
<canvas id="c" width="1080" height="1920"></canvas>
<script>
const W = 1080, H = 1920;
const cv = document.getElementById('c'), ctx = cv.getContext('2d');
const FONT = "Montserrat, Poppins, Inter, sans-serif";
const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const easeOut = x => 1 - Math.pow(1 - clamp(x), 3);
const easeBack = x => { x = clamp(x); const c = 1.9; return 1 + (c + 1) * Math.pow(x - 1, 3) + c * Math.pow(x - 1, 2); };
const rr = (x, y, w, h, r) => { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); };

/* ---------- background ---------- */
function bg(t) {
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#0b1230'); g.addColorStop(1, '#111c47');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  const r = ctx.createRadialGradient(540, 760, 40, 540, 760, 820);
  r.addColorStop(0, 'rgba(60,90,200,.28)'); r.addColorStop(1, 'rgba(60,90,200,0)');
  ctx.fillStyle = r; ctx.fillRect(0, 0, W, H);
}

/* ---------- title bar ---------- */
function title(text, t) {
  const k = easeBack(t / 0.35);
  ctx.save(); ctx.translate(540, 190); ctx.scale(k, k);
  ctx.font = `800 62px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  const w = ctx.measureText(text).width + 70;
  ctx.fillStyle = '#ffe814'; rr(-w / 2, -50, w, 100, 10); ctx.fill();
  ctx.fillStyle = '#111'; ctx.fillText(text, 0, 4);
  ctx.restore();
}

/* ---------- caption (word reveal, coloured spans) ---------- */
function caption(markup, progress) {
  const toks = []; let col = '#fff', endsSp = true;
  markup.split(/(\[y\]|\[r\]|\[\/y\]|\[\/r\])/).forEach(p => {
    if (p === '[y]') col = '#ffe814'; else if (p === '[r]') col = '#ff5a52';
    else if (p === '[/y]' || p === '[/r]') col = '#fff';
    else {
      const lead = !/^\s/.test(p) && !endsSp; endsSp = /\s$/.test(p) || p === '';
      p.split(/\s+/).filter(Boolean).forEach((w, k) => toks.push({ w, col, glue: lead && k === 0 && toks.length > 0 }));
    }
  });
  ctx.font = `800 54px ${FONT}`; ctx.textBaseline = 'middle';
  const maxW = 900, sp = ctx.measureText(' ').width, lines = []; let cur = [], cw = 0;
  toks.forEach((o, i) => {
    o.i = i; const ww = ctx.measureText(o.w).width;
    if (o.glue && cur.length) { cw -= sp; }
    else if (cw + ww > maxW && cur.length) { lines.push({ ws: cur, w: cw - sp }); cur = []; cw = 0; }
    cur.push({ ...o, ww }); cw += ww + sp;
  });
  if (cur.length) lines.push({ ws: cur, w: cw - sp });
  const lh = 78, y0 = 1260 - (lines.length - 1) * lh / 2, shown = progress * toks.length;
  ctx.textAlign = 'left';
  lines.forEach((ln, li) => {
    let x = 540 - ln.w / 2;
    ln.ws.forEach(o => {
      if (o.glue) x -= sp;
      const a = clamp(shown - o.i);
      if (a > 0) {
        ctx.globalAlpha = a; ctx.lineWidth = 8; ctx.strokeStyle = 'rgba(0,0,20,.7)'; ctx.lineJoin = 'round';
        ctx.strokeText(o.w, x, y0 + li * lh + (1 - a) * 12);
        ctx.fillStyle = o.col; ctx.fillText(o.w, x, y0 + li * lh + (1 - a) * 12); ctx.globalAlpha = 1;
      }
      x += o.ww + sp;
    });
  });
}

/* ---------- characters ---------- */
function person(x, y, s, o = {}) {
  const jacket = o.jacket || '#2f55b8', dark = o.dark || '#22408f', t = o.t || 0;
  const bob = Math.sin(t * 5 + (o.ph || 0)) * 4 * s;
  ctx.save(); ctx.translate(x, y + (o.noBob ? 0 : bob * 0.4)); ctx.scale(s, s);
  // legs
  ctx.fillStyle = '#2c3042'; rr(-40, -130, 34, 130, 6); ctx.fill(); rr(6, -130, 34, 130, 6); ctx.fill();
  ctx.fillStyle = '#1e2130'; rr(-40, -12, 34, 12, 4); ctx.fill(); rr(6, -12, 34, 12, 4); ctx.fill();
  // arms (behind torso)
  const armCol = jacket;
  const arm = (sx, ang, len = 120) => {
    ctx.save(); ctx.translate(sx, -250); ctx.rotate(ang);
    ctx.fillStyle = armCol; rr(-14, -6, 28, len, 14); ctx.fill();
    ctx.fillStyle = '#f0a67a'; ctx.beginPath(); ctx.arc(0, len, 15, 0, 7); ctx.fill(); ctx.restore();
  };
  const wave = o.arm === 'wave' ? Math.sin(t * 8) * 0.25 : 0;
  arm(-54, 0.12);
  if (o.arm === 'point') arm(54, -2.3 + Math.sin(t * 4) * 0.05);
  else if (o.arm === 'wave') arm(54, -2.6 + wave);
  else if (o.arm === 'laugh') arm(54, -0.9 + Math.sin(t * 14) * 0.15);
  else arm(54, -0.12);
  // torso
  ctx.fillStyle = jacket; rr(-54, -262, 108, 142, 22); ctx.fill();
  ctx.fillStyle = dark; ctx.beginPath(); ctx.moveTo(8, -262); ctx.lineTo(32, -262); ctx.quadraticCurveTo(54, -262, 54, -240);
  ctx.lineTo(54, -142); ctx.quadraticCurveTo(54, -120, 32, -120); ctx.lineTo(8, -120); ctx.closePath(); ctx.fill();
  // neck + head
  ctx.fillStyle = '#d98f66'; rr(-12, -285, 24, 30, 6); ctx.fill();
  ctx.fillStyle = '#f0a67a'; ctx.beginPath(); ctx.ellipse(0, -318, 46, 50, 0, 0, 7); ctx.fill();
  ctx.fillStyle = o.hair || '#2a1b14'; ctx.beginPath(); ctx.ellipse(0, -340, 48, 34, 0, Math.PI, 0); ctx.fill();
  ctx.fillRect(-48, -342, 96, 8);
  // face
  [-17, 17].forEach(ex => {
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(ex, -318, 9, 0, 7); ctx.fill();
    ctx.fillStyle = '#222'; ctx.beginPath(); ctx.arc(ex + (o.look || 0), -317, 4.2, 0, 7); ctx.fill();
  });
  ctx.strokeStyle = '#7a3b22'; ctx.lineWidth = 4; ctx.lineCap = 'round'; ctx.beginPath();
  if (o.mood === 'sad') ctx.arc(0, -282, 12, 1.15 * Math.PI, 1.85 * Math.PI);
  else if (o.mood === 'think') { ctx.moveTo(-10, -292); ctx.lineTo(10, -292); }
  else ctx.arc(0, -296, 12, 0.15 * Math.PI, 0.85 * Math.PI);
  ctx.stroke();
  ctx.restore();
}

function nana(x, y, s, t) {
  ctx.save(); ctx.translate(x, y); ctx.scale(s, s);
  ctx.fillStyle = '#e0a073'; rr(-22, -48, 14, 48, 4); ctx.fill(); rr(8, -48, 14, 48, 4); ctx.fill();
  // dress
  ctx.fillStyle = '#7d3b5b'; ctx.beginPath(); ctx.moveTo(-40, -265); ctx.lineTo(40, -265); ctx.lineTo(78, -50); ctx.lineTo(-78, -50); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#672f4b'; ctx.beginPath(); ctx.moveTo(8, -265); ctx.lineTo(40, -265); ctx.lineTo(78, -50); ctx.lineTo(20, -50); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#f0a67a'; ctx.beginPath(); ctx.arc(-84, -140, 14, 0, 7); ctx.fill(); ctx.beginPath(); ctx.arc(84, -140, 14, 0, 7); ctx.fill();
  ctx.fillStyle = '#e8a37a'; ctx.beginPath(); ctx.ellipse(0, -310, 44, 48, 0, 0, 7); ctx.fill();
  ctx.fillStyle = '#c9c9d2'; ctx.beginPath(); ctx.ellipse(0, -330, 48, 34, 0, Math.PI, 0); ctx.fill();
  ctx.beginPath(); ctx.arc(0, -372, 20, 0, 7); ctx.fill();
  [-16, 16].forEach(ex => { ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(ex, -312, 8, 0, 7); ctx.fill(); ctx.fillStyle = '#222'; ctx.beginPath(); ctx.arc(ex, -310, 3.6, 0, 7); ctx.fill(); });
  ctx.strokeStyle = '#7a3b22'; ctx.lineWidth = 4; ctx.beginPath(); ctx.arc(0, -276, 11, 1.15 * Math.PI, 1.85 * Math.PI); ctx.stroke();
  ctx.restore();
}

function label(text, x, y, bg = '#fff', fg = '#222', size = 22) {
  ctx.font = `800 ${size}px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  const w = ctx.measureText(text).width + 22;
  ctx.fillStyle = bg; rr(x - w / 2, y - size * 0.8, w, size * 1.6, 5); ctx.fill();
  ctx.fillStyle = fg; ctx.fillText(text, x, y + 1);
}

/* ---------- scene visuals ---------- */
const PAL = [['#2f55b8', '#22408f'], ['#c0393b', '#972a2d'], ['#2e9e5b', '#217a44'], ['#7a48b8', '#5d3590'], ['#d0902a', '#a8731f']];

function vPeople(t, d, S) {
  for (let i = 0; i < 5; i++) {
    const k = easeOut((t - i * 0.12) / 0.7), x = 150 + i * 195 - (1 - k) * 800;
    person(x, 1010, 0.82, { jacket: PAL[i][0], dark: PAL[i][1], t, ph: i, hair: i % 2 ? '#3b2a20' : '#1c1411' });
    label(S.name.toUpperCase(), x, 940, '#fff', '#222', 19);
  }
}

function vMillion(t, d, S) {
  const gone = t > d * 0.52, k = easeBack((t - 0.25) / 0.45);
  person(330, 1080, 1.15, { t, arm: 'point', mood: gone ? 'think' : 'smile' });
  if (!gone) {
    const kk = k * (1 - easeOut((t - d * 0.45) / 0.15));
    ctx.save(); ctx.translate(730, 500); ctx.scale(kk, kk);
    ctx.shadowColor = 'rgba(0,0,0,.35)'; ctx.shadowBlur = 30; ctx.fillStyle = '#fff'; rr(-210, -160, 420, 320, 22); ctx.fill(); ctx.shadowBlur = 0;
    ctx.fillStyle = '#1d7a4a'; ctx.font = `800 36px ${FONT}`; ctx.textAlign = 'center'; ctx.fillText('MILIONER', 0, -120);
    ctx.fillStyle = '#f4ecd8'; ctx.fillRect(-100, -20, 200, 100);
    ctx.fillStyle = '#e04a3a'; ctx.beginPath(); ctx.moveTo(-130, -20); ctx.lineTo(0, -110); ctx.lineTo(130, -20); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#3b8bea'; [-70, -30, 10].forEach(x => ctx.fillRect(x, 10, 28, 28));
    ctx.fillStyle = '#2f9a56'; for (let i = 0; i < 3; i++) ctx.fillRect(110 - i * 5, 30 - i * 14, 74, 40);
    ctx.restore();
  } else {
    const a = easeOut((t - d * 0.52) / 0.4);
    nana(780 + (1 - a) * 300, 1075, 1.05, t);
    label('NANA', 790, 560, 'rgba(0,0,0,0)', '#fff', 26);
    const b = easeBack((t - d * 0.62) / 0.35);
    ctx.save(); ctx.translate(790, 640); ctx.scale(b, b); ctx.fillStyle = '#e53a35'; rr(-62, -34, 124, 68, 8); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.font = `800 40px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('-5 €', 0, 3); ctx.restore();
  }
}

function vGym(t, d, S) {
  const n = Math.min(4, 1 + Math.floor(t / d * 4.2));
  // couch
  ctx.fillStyle = '#7d5469'; rr(60, 1020, 420, 70, 14); ctx.fill(); rr(60, 960, 70, 130, 18); ctx.fill();
  ctx.fillStyle = '#6a4659'; rr(60, 1070, 420, 24, 8); ctx.fill();
  person(300, 1030, 1.05, { t, mood: 'think', look: 3 });
  // calendar
  const loc = (t / d * 4.2) % 1, sq = 1 - 0.25 * Math.max(0, 1 - loc * 6);
  ctx.save(); ctx.translate(760, 470); ctx.scale(1, sq);
  ctx.shadowColor = 'rgba(0,0,0,.35)'; ctx.shadowBlur = 24; ctx.fillStyle = '#fff'; rr(-130, -110, 260, 220, 14); ctx.fill(); ctx.shadowBlur = 0;
  ctx.fillStyle = '#e53a35'; ctx.beginPath(); ctx.roundRect(-130, -110, 260, 64, [14, 14, 0, 0]); ctx.fill();
  ctx.fillStyle = '#fff'; ctx.font = `800 30px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('JAVA ' + n, 0, -78);
  ctx.fillStyle = '#222'; ctx.font = `800 52px ${FONT}`; ctx.fillText('E HËNË', 0, 22); ctx.restore();
  if (n > 1) { ctx.fillStyle = '#ffe814'; ctx.font = `800 36px ${FONT}`; ctx.textAlign = 'center'; ctx.fillText('× ' + n, 760, 620); }
  // gym
  ctx.strokeStyle = 'rgba(255,255,255,.3)'; ctx.lineWidth = 3;
  for (let i = 0; i < 5; i++) { ctx.beginPath(); ctx.moveTo(760 + i * 22, 960); ctx.lineTo(820 + i * 22, 900); ctx.stroke(); }
  ctx.fillStyle = '#2a2d3a'; rr(700, 975, 240, 100, 12); ctx.fill();
  ctx.fillStyle = '#7d8190'; ctx.font = `800 40px ${FONT}`; ctx.textAlign = 'center'; ctx.fillText('GYM', 820, 1026);
}

function vChat(t, d, S) {
  const px = 300, py = 340, pw = 480, ph = 720;
  ctx.save(); ctx.shadowColor = 'rgba(0,0,0,.5)'; ctx.shadowBlur = 40; ctx.fillStyle = '#fff'; rr(px, py, pw, ph, 36); ctx.fill(); ctx.restore();
  ctx.fillStyle = '#2f55b8'; ctx.beginPath(); ctx.arc(px + 44, py + 50, 18, 0, 7); ctx.fill();
  ctx.fillStyle = '#222'; ctx.font = `700 28px ${FONT}`; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillText(S.name, px + 74, py + 52);
  ctx.fillStyle = '#e6e6ee'; ctx.fillRect(px, py + 92, pw, 2);
  const f = t / d;
  const bubble = (txt, x, y, blue, a) => {
    ctx.globalAlpha = a; ctx.font = `600 28px ${FONT}`; const w = ctx.measureText(txt).width + 44;
    const bx = blue ? px + pw - 24 - w : px + 24;
    ctx.save(); ctx.shadowColor = 'rgba(0,0,0,.2)'; ctx.shadowBlur = 10; ctx.fillStyle = blue ? '#3b8bea' : '#fff'; rr(bx, y, w, 62, 31); ctx.fill(); ctx.restore();
    ctx.fillStyle = blue ? '#fff' : '#222'; ctx.textAlign = 'left'; ctx.fillText(txt, bx + 22, y + 32); ctx.globalAlpha = 1;
  };
  const dots = (y) => { ctx.fillStyle = '#fff'; ctx.save(); ctx.shadowColor = 'rgba(0,0,0,.2)'; ctx.shadowBlur = 10; rr(px + 24, y, 100, 56, 28); ctx.fill(); ctx.restore();
    for (let i = 0; i < 3; i++) { ctx.fillStyle = `rgba(150,150,160,${0.4 + 0.6 * Math.max(0, Math.sin(t * 9 - i))})`; ctx.beginPath(); ctx.arc(px + 54 + i * 22, y + 28, 8, 0, 7); ctx.fill(); } };
  bubble(S.q, 0, py + 130, true, easeOut(f / 0.06 * 1));
  if (f > 0.22 && f <= 0.42) dots(py + 220);
  if (f > 0.42) { bubble(S.a1, 0, py + 220, false, easeOut((f - 0.42) / 0.05)); ctx.fillStyle = '#aaa'; ctx.font = `500 20px ${FONT}`; ctx.textAlign = 'right'; ctx.fillText('Seen', px + pw - 24, py + 304); }
  if (f > 0.62 && f <= 0.8) dots(py + 340);
  if (f > 0.8) bubble(S.a2, 0, py + 340, false, easeOut((f - 0.8) / 0.05));
}

function drawEagle(c) {
  c.fillStyle = '#000';
  const poly = (pts, mir) => { c.beginPath(); for (let i = 0; i < pts.length; i += 2) { const x = mir ? -pts[i] : pts[i]; i ? c.lineTo(x, pts[i + 1]) : c.moveTo(x, pts[i + 1]); } c.closePath(); c.fill(); };
  const wing = [26, -40, 70, -92, 128, -118, 196, -104, 214, -66, 196, -52, 206, -26, 180, -30, 186, 0, 158, -8, 160, 26, 132, 10, 128, 46, 100, 22, 84, 52, 52, 30];
  const head = [20, -44, 30, -72, 44, -96, 52, -96, 46, -66, 34, -40];
  const beak = [58, -108, 84, -96, 58, -88];
  [false, true].forEach(m => {
    poly(wing, m); poly(head, m); poly(beak, m);
    c.beginPath(); c.arc(m ? -52 : 52, -100, 17, 0, 7); c.fill();
  });
  // body + tail
  c.beginPath(); c.moveTo(-40, -44); c.quadraticCurveTo(0, -60, 40, -44); c.lineTo(44, 24); c.quadraticCurveTo(0, 60, -44, 24); c.closePath(); c.fill();
  poly([-36, 40, -46, 100, -22, 88, -10, 112, 0, 92, 10, 112, 22, 88, 46, 100, 36, 40], false);
  // legs/talons
  poly([-30, 60, -40, 110, -52, 114, -30, 104, -20, 70], false); poly([30, 60, 40, 110, 52, 114, 30, 104, 20, 70], false);
}

let flagCv = null;
function vFlag(t, d, S) {
  if (!flagCv) {
    flagCv = document.createElement('canvas'); flagCv.width = 460; flagCv.height = 360;
    const c = flagCv.getContext('2d'); c.fillStyle = '#e41e20'; c.fillRect(0, 0, 460, 360);
    c.translate(230, 190); c.scale(0.9, 0.9); drawEagle(c);
  }
  const fx = 340, fy = 360;
  // wind lines
  ctx.strokeStyle = 'rgba(255,255,255,.22)'; ctx.lineWidth = 4; ctx.lineCap = 'round';
  [[140, 800, 200], [620, 860, 220], [430, 930, 180], [760, 700, 150]].forEach(([x, y, l], i) => {
    const o = ((t * 260 + i * 140) % 520) - 100; ctx.beginPath(); ctx.moveTo(x + 400 - o, y); ctx.lineTo(x + 400 - o + l, y); ctx.stroke();
  });
  ctx.fillStyle = '#c9ccd8'; rr(fx - 14, fy - 20, 14, 690, 6); ctx.fill();
  ctx.fillStyle = '#ffe814'; ctx.beginPath(); ctx.arc(fx - 7, fy - 24, 13, 0, 7); ctx.fill();
  const sw = 4;
  for (let x = 0; x < 460; x += sw) {
    const amp = 6 + x * 0.045, yy = Math.sin(x * 0.028 - t * 6) * amp;
    ctx.drawImage(flagCv, x, 0, sw, 360, fx + x, fy + yy, sw + 0.6, 360);
  }
}

function vTalk(t, d, S) {
  person(380, 1080, 1.15, { t, arm: 'wave', mood: 'smile' });
  const words = ['bla bla bla', 'plan plan', 'bla bla bla', 'ideja!'];
  for (let i = 0; i < 4; i++) {
    const k = easeBack((t - 0.3 - i * 0.55) / 0.4); if (k <= 0) continue;
    const bx = 560 + (i % 2) * 40, by = 330 + i * 120;
    ctx.save(); ctx.translate(bx + 150, by); ctx.scale(k, k);
    ctx.fillStyle = '#fff'; rr(-150, -42, 300, 84, 42); ctx.fill();
    ctx.fillStyle = '#222'; ctx.font = `800 36px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(words[i], 0, 3); ctx.restore();
  }
  const k2 = easeOut((t - d * 0.55) / 0.4); if (k2 > 0) {
    ctx.save(); ctx.globalAlpha = k2; ctx.fillStyle = '#fff'; ctx.font = `800 30px ${FONT}`; ctx.textAlign = 'left'; ctx.fillText('PUNA: 2%', 600, 880);
    ctx.fillStyle = 'rgba(255,255,255,.2)'; rr(600, 905, 380, 26, 13); ctx.fill(); ctx.fillStyle = '#ffe814'; rr(600, 905, 14, 26, 13); ctx.fill(); ctx.restore();
  }
}

/* ---------- scene registry ---------- */
const KINDS = { people: vPeople, million: vMillion, gym: vGym, chat: vChat, flag: vFlag, talk: vTalk };
let SC = null;
window.setScenes = s => { SC = s; };
window.frame = (i, t) => {
  const S = SC[i], d = S.dur;
  bg(t);
  let ttl = S.title;
  if (Array.isArray(ttl)) ttl = t > d * 0.42 ? ttl[0] + ttl[1] : ttl[0] + ttl[1].slice(0, 1);
  title(ttl, t);
  KINDS[S.kind](t, d, S);
  caption(S.caption, clamp((t - 0.1) / (S.voice * 0.95)));
  // bottom fade-out for scene change flash
  return true;
};
</script>
'''

# ============================ voice (TTS) ============================
_lib = None
_buf = array.array("h")
CB = ctypes.CFUNCTYPE(ctypes.c_int, ctypes.POINTER(ctypes.c_short), ctypes.c_int, ctypes.c_void_p)

def _cb(wav, n, ev):
    if wav and n > 0:
        _buf.extend(wav[:n])
    return 0
_cbref = CB(_cb)

def _init():
    global _lib, _rate
    if _lib: return
    _lib = ctypes.CDLL(_e.get_library_path())
    _rate = _lib.espeak_Initialize(2, 0, _e.get_data_path().encode(), 0)
    _lib.espeak_SetSynthCallback(_cbref)
    _lib.espeak_SetVoiceByName(b"sq")

def synth(text, path, speed=150, pitch=45):
    """Write text to a 16-bit mono wav. Returns duration in seconds."""
    _init()
    _lib.espeak_SetParameter(1, speed, 0)   # rate wpm
    _lib.espeak_SetParameter(3, pitch, 0)   # pitch
    del _buf[:]
    t = text.encode("utf-8")
    _lib.espeak_Synth(t, len(t) + 1, 0, 0, 0, 1, None, None)   # espeakCHARS_UTF8=1
    _lib.espeak_Synchronize()
    with wave.open(path, "wb") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(_rate)
        w.writeframes(_buf.tobytes())
    return len(_buf) / _rate

def synth_edge(text, path, voice="sq-AL-IlirNeural", rate="+0%"):
    """Natural neural voice. voice: sq-AL-IlirNeural (male) or sq-AL-AnilaNeural (female)."""
    import edge_tts
    mp3 = path + ".mp3"
    asyncio.run(edge_tts.Communicate(text, voice, rate=rate).save(mp3))
    subprocess.run(["ffmpeg", "-y", "-v", "error", "-i", mp3, "-ar", "24000", "-ac", "1", path], check=True)
    with wave.open(path) as w:
        return w.getnframes() / w.getframerate()



# ============================ generator ============================
ROOT = Path(".")
FPS, W, H = 30, 1080, 1920
PAD_START, PAD_END = 0.25, 0.55          # silence around each scene's voice


# ------------------------------------------------------------------ script ----
def definite(name):
    """Albanian definite form: Alban -> Albani, Drita -> Drita."""
    return name if name[-1].lower() in "aeiouyë" else name + "i"


def build_scenes(name):
    N, Nd, NU = name, definite(name), name.upper()
    plural = N + "at"
    puns = json.loads(PUNS_JSON)
    pun = puns.get(N.lower()) or puns["_default"]
    fill = lambda s: s.replace("{N}", N).replace("{Nd}", Nd).replace("{NU}", NU)

    scenes = [
        dict(kind="people",
             title=f"KREJT {NU}AT...",
             caption=f"Krejt {plural} kanë [y]ni gjë të përbashkët[/y]. E po ta vërtetoj.",
             say=f"Krejt {plural} kanë ni gjë të përbashkët. E po ta vërtetoj."),
        dict(kind="million",
             title=["MILIONER... ME ", "BORXH"],
             caption=f"{Nd} gjithmonë e ka ni plan me u bo milioner... e hala ja ka [y]borxh[/y] nanës pesë euro, [r]nga viti 2019.[/r]",
             say=f"{Nd} gjithmonë e ka ni plan me u bo milioner... e hala ja ka borxh nanës pesë euro, nga viti dy mijë e nëntëmbëdhjetë."),
        dict(kind="gym",
             title='"NESËR E FILLOJ"',
             caption=f'Qdo {N} ka thanë "nesër e filloj dietën"... nesër kurrë s\'vjen, e [r]burekun e ha sot.[/r]',
             say=f"Qdo {N} ka thanë, nesër e filloj dietën... nesër kurrë s'vjen, e burekun e ha sot."),
        dict(kind="chat",
             title='"PO VIJ 5 MINUTA"',
             caption=f'E kur e pyet {Nd} "ku je?", thotë "po vij 5 minuta". [r]Ende po e kërkon çorapin.[/r]',
             say=f"E kur e pyet {Nd}, ku je?, thotë, po vij pesë minuta. Ende po e kërkon çorapin.",
             name=N, q="Ku je?", a1="Po vij 5 min.", a2="Edhe 5 min."),
        dict(kind=pun.get("kind", "flag"), title=fill(pun["title"]), caption=fill(pun["caption"]), say=fill(pun["say"])),
    ]
    for s in scenes:
        s["name"] = N
        s.setdefault("q", "Ku je?"); s.setdefault("a1", "Po vij 5 min."); s.setdefault("a2", "Edhe 5 min.")
    return scenes


# ------------------------------------------------------------------- audio ----
def make_voice(scene, wav_raw, wav_fx, engine="edge", voice="sq-AL-IlirNeural"):
    if engine == "edge":
        scene["voice"] = synth_edge(scene["say"], str(wav_raw), voice=voice)
    else:
        scene["voice"] = synth(scene["say"], str(wav_raw), speed=158, pitch=38)
    # warm it up a little: band-limit, light compression, normalise
    subprocess.run(["ffmpeg", "-y", "-v", "error", "-i", str(wav_raw), "-af",
                    "highpass=f=80,acompressor=threshold=-18dB:ratio=2.5,"
                    "loudnorm=I=-15:TP=-1.5,aresample=44100", "-ac", "1", str(wav_fx)], check=True)
    scene["dur"] = PAD_START + scene["voice"] + PAD_END


# ------------------------------------------------------------------- video ----
def render_scene(page, idx, scene, out):
    n = round(scene["dur"] * FPS)
    tmp = out.with_name(out.stem + ".part.mp4")
    ff = subprocess.Popen(
        ["ffmpeg", "-y", "-v", "error", "-f", "image2pipe", "-framerate", str(FPS), "-i", "-",
         "-c:v", "libx264", "-crf", "18", "-preset", "veryfast", "-pix_fmt", "yuv420p", str(tmp)],
        stdin=subprocess.PIPE)
    for f in range(n):
        t = f / FPS
        page.evaluate("([i,t]) => window.frame(i,t)", [idx, max(0.0, t - PAD_START)])
        ff.stdin.write(page.screenshot(type="jpeg", quality=92))
    ff.stdin.close()
    if ff.wait() != 0:
        sys.exit("ffmpeg failed on scene %d" % idx)
    tmp.rename(out)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("name")
    ap.add_argument("--preview", action="store_true", help="only write one PNG per scene")
    ap.add_argument("--out", default="out")
    ap.add_argument("--engine", choices=["edge", "espeak"], default="edge",
                    help="edge = natural Microsoft neural voice (needs internet); espeak = offline robotic")
    ap.add_argument("--voice", default="sq-AL-IlirNeural",
                    help="edge voice: sq-AL-IlirNeural (male) or sq-AL-AnilaNeural (female)")
    a = ap.parse_args()

    name = a.name.strip().capitalize()
    work = Path(tempfile.mkdtemp(prefix="reel_"))
    out = Path(a.out); out.mkdir(exist_ok=True)

    scenes = build_scenes(name)
    engine = a.engine
    for i, s in enumerate(scenes):
        try:
            make_voice(s, work / f"v{i}_raw.wav", work / f"v{i}.wav", engine, a.voice)
        except Exception as e:
            if engine != "edge":
                raise
            print(f"! natural voice unavailable ({type(e).__name__}); falling back to robotic espeak")
            engine = "espeak"
            make_voice(s, work / f"v{i}_raw.wav", work / f"v{i}.wav", engine, a.voice)
        print(f"scene {i+1}: {s['dur']:.1f}s  {s['say']}")

    with sync_playwright() as p:
        br = p.chromium.launch()
        page = br.new_page(viewport={"width": W, "height": H})
        page.set_content(RENDERER_HTML)
        page.evaluate("s => window.setScenes(s)", scenes)
        page.evaluate("document.fonts.ready")

        if a.preview:
            for i, s in enumerate(scenes):
                page.evaluate("([i,t]) => window.frame(i,t)", [i, s["dur"] * 0.8])
                page.screenshot(path=str(out / f"preview_{i+1}.png"))
            br.close(); return

        parts = []
        for i, s in enumerate(scenes):
            f = work / f"s{i}.mp4"; render_scene(page, i, s, f); parts.append(f)
            print("rendered scene", i + 1)
        br.close()

    # video: concat copy
    lst = work / "list.txt"; lst.write_text("".join(f"file '{p}'\n" for p in parts))
    vid = work / "video.mp4"
    subprocess.run(["ffmpeg", "-y", "-v", "error", "-f", "concat", "-safe", "0", "-i", str(lst), "-c", "copy", str(vid)], check=True)

    # audio: each voice padded to its scene length, then joined
    padded = []
    for i, s in enumerate(scenes):
        pw = work / f"p{i}.wav"
        subprocess.run(["ffmpeg", "-y", "-v", "error", "-i", str(work / f"v{i}.wav"), "-af",
                        f"adelay={int(PAD_START*1000)},apad=whole_dur={s['dur']:.3f}", "-ar", "44100", "-ac", "1", str(pw)], check=True)
        padded.append(pw)
    alst = work / "alist.txt"; alst.write_text("".join(f"file '{p}'\n" for p in padded))
    aud = work / "audio.wav"
    subprocess.run(["ffmpeg", "-y", "-v", "error", "-f", "concat", "-safe", "0", "-i", str(alst), "-c", "copy", str(aud)], check=True)

    final = out / f"{name}.mp4"
    subprocess.run(["ffmpeg", "-y", "-v", "error", "-i", str(vid), "-i", str(aud), "-map", "0:v", "-map", "1:a",
                    "-c:v", "copy", "-c:a", "aac", "-b:a", "160k", "-shortest", "-movflags", "+faststart", str(final)], check=True)
    print("done ->", final)


if __name__ == "__main__":
    main()
