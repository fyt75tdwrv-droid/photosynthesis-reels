#!/usr/bin/env node
// make-reels.js: ONE file that makes all the reels.
//   node make-reels.js                  builds every reel
//   node make-reels.js <reel-id>        builds just one reel
//   VOICE=af_bella node make-reels.js   narrator voice
//   SHOUT_PITCH=1.3 node make-reels.js  how high the HUSS shout is (default 1.2)
//   SHOUT_VOICE=am_michael node make-reels.js   use a different voice for the HUSS shout
//
// Each reel: narrator voice for the story, a higher, faster, punchier voice for every
// HUSS HUSS HUSS (like the reference clip), animated scenery, then renders out/<reel-id>.mp4.
// Needs: Node 22+, ffmpeg (with ffprobe), and `pip install kokoro-onnx soundfile` once.
// Run `npx hyperframes tts --list` to see voice names.

const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

// ---- The reels: edit narration, scenes, speed (story) and shoutSpeed (HUSS) here ----
const REELS = [
  {
    "id": "cap2-the-thief",
    "style": "cartoon",
    "title": "Part 2",
    "speed": 1.0,
    "shoutSpeed": 1.8,
    "shoutPitch": 1.15,
    "narration": "Part two. Max was celebrating at the stadium when a kid in black stole his lucky cap. Max screamed... Huss! Huss! Huss! The thief dashed through the city, hopping over cars and knocking over fruit stands. Max chased him, slipping on every banana peel. Then he climbed the tall mountain, laughing the whole way. Max followed, panting, with a sandwich in one hand and no plan. Night fell. Under the bright moon, the thief finally stopped and sat down. Max tiptoed closer... Huss! Huss! Huss! The thief froze. Thick fog covered the hill. Out of the mist, the thief held out the cap and said... I only wanted your help. Inside the cap was a golden map. It led straight to the school. Max grinned... Huss! Huss! Huss! Follow for part three.",
    "scenes": [
      {
        "label": "THE STADIUM",
        "kind": "court",
        "emoji": "🧢",
        "sky": [
          "#ffb26b",
          "#ffe1b0"
        ],
        "cast": [
          {
            "o": 7,
            "skin": 3,
            "talk": true
          },
          {
            "o": 8,
            "skin": 5,
            "slot": 1,
            "talk": false
          }
        ]
      },
      {
        "label": "THE CITY",
        "kind": "street",
        "walk": false,
        "car": true,
        "sky": [
          "#5bbcff",
          "#e3f4ff"
        ],
        "ground": "#9aa3ad",
        "emoji": "🍌",
        "labelColor": "#ffffff",
        "labelStroke": "#1d3b6b",
        "cast": [
          {
            "o": 7,
            "skin": 3,
            "talk": true
          },
          {
            "o": 8,
            "skin": 5,
            "slot": 1,
            "talk": false
          }
        ]
      },
      {
        "label": "MOUNTAIN",
        "kind": "nature",
        "nature": "mountain",
        "emoji": "⛰️",
        "labelColor": "#ffffff",
        "labelStroke": "#1d3b6b",
        "cast": [
          {
            "o": 7,
            "skin": 3,
            "talk": true
          },
          {
            "o": 8,
            "skin": 5,
            "slot": 1,
            "talk": false
          }
        ]
      },
      {
        "label": "MIDNIGHT",
        "kind": "nature",
        "nature": "night",
        "emoji": "🌕",
        "labelColor": "#ffffff",
        "labelStroke": "#0a1030",
        "cast": [
          {
            "o": 7,
            "skin": 3,
            "talk": true
          },
          {
            "o": 8,
            "skin": 5,
            "slot": 1,
            "talk": false
          }
        ]
      },
      {
        "label": "THE FOG",
        "kind": "nature",
        "nature": "mist",
        "emoji": "🌫️",
        "labelColor": "#ffffff",
        "labelStroke": "#3a4a5a",
        "cast": [
          {
            "o": 7,
            "skin": 3,
            "talk": true
          },
          {
            "o": 8,
            "skin": 5,
            "slot": 1,
            "talk": false
          }
        ]
      },
      {
        "label": "THE MAP",
        "kind": "room",
        "sky": [
          "#ffe29a",
          "#fff3d0"
        ],
        "ground": "#d9b98a",
        "emoji": "🗺️",
        "labelColor": "#8a4b1f",
        "labelStroke": "#ffffff",
        "cast": [
          {
            "o": 7,
            "skin": 3,
            "talk": true
          },
          {
            "o": 8,
            "skin": 5,
            "slot": 1,
            "talk": false
          },
          {
            "o": 4,
            "skin": 0,
            "slot": 2,
            "talk": false
          }
        ]
      }
    ]
  }
];

// ---- Layout builder: writes reels/<id>/index.html from words.json ----
function buildHtml(reel) {
  const id = reel.id;
const dir = path.join("reels", id);
const wordsFile = path.join(dir, "assets", "words.json");
const raw = JSON.parse(
  fs.readFileSync(fs.existsSync(wordsFile) ? wordsFile : path.join(dir, "assets", "transcript.json"), "utf8")
);

function extractWords(t) {
  const list = Array.isArray(t)
    ? t
    : t.words || (t.segments ? t.segments.flatMap((s) => s.words || []) : []);
  return list
    .map((w) => ({
      text: String(w.text ?? w.word ?? "").trim(),
      start: Number(w.start ?? w.startTime ?? 0),
      end: Number(w.end ?? w.endTime ?? 0),
      shout: Boolean(w.shout),
    }))
    .filter((w) => w.text);
}

const words = extractWords(raw);
if (!words.length) throw new Error("No words found in transcript.json (check its format).");

const duration = Math.ceil((words[words.length - 1].end + 0.8) * 10) / 10;

// One caption per word; each stays until the next word starts.
const caps = words.map((w, i) => ({
  text: w.text.replace(/[,.;:]+$/, ""),
  start: w.start,
  end: i + 1 < words.length ? words[i + 1].start : w.end + 0.6,
  shout: w.shout || /huss/i.test(w.text),
}));

// Every spoken HUSS is a shout window: characters open their mouths and jump.
const shouts = [];
words.forEach((w, i) => {
  if (!(w.shout || /huss/i.test(w.text))) return;
  const next = words[i + 1];
  let end = w.end;
  if (next && next.start > w.start) end = Math.min(w.end, next.start - 0.06);
  end = Math.max(end, w.start + 0.1);
  shouts.push({ start: w.start, end });
});

const sceneDefs = (Array.isArray(reel.scenes) && reel.scenes.length ? reel.scenes : [{}]).map((s) => ({
  label: s.label || "",
  kind: s.kind || "plain",
  nature: s.nature || "meadow",
  labelColor: s.labelColor || "",
  labelStroke: s.labelStroke || "",
  car: Boolean(s.car),
  balls: Boolean(s.balls),
  walk: s.kind === "street" && s.walk !== false,
  main: typeof s.main === "number" ? s.main : -1,
  cast: Array.isArray(s.cast) ? s.cast : null,
  dark: Boolean(s.dark),
  sky: s.sky || ["#6ec6ff", "#d6f1ff"],
  ground: s.ground || "#4f5560",
  emoji: s.emoji || "",
}));

// Scene k covers an equal share of the spoken words.
const n = words.length;
const S = sceneDefs.length;
const scenes = sceneDefs.map((s, k) => {
  const startIdx = Math.floor((k * n) / S);
  const endIdx = Math.floor(((k + 1) * n) / S);
  return {
    ...s,
    start: k === 0 ? 0 : words[startIdx].start,
    end: k === S - 1 ? duration : words[endIdx].start,
  };
});

// Mouth windows while the narrator talks: one short open window per spoken word.
const talk = words.map((w, i) => {
  const next = words[i + 1];
  let end = Math.max(w.start + 0.08, w.end - 0.03);
  if (next) end = Math.min(end, Math.max(w.start + 0.08, next.start - 0.03));
  return { start: w.start, end };
});

const data = JSON.stringify({ duration, caps, scenes, shouts, talk, title: reel.title || "", whisper: Boolean(reel.whisper) });

const html = `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=1080, height=1920">
<style>
  html, body { margin: 0; width: 1080px; height: 1920px; overflow: hidden; background: #0b0b2a; }
  body { font-family: "Arial Black", "Helvetica Neue", Arial, sans-serif; position: relative; }
  .scene { position: absolute; left: 0; top: 0; width: 1080px; height: 1920px; opacity: 0; overflow: hidden; }
  .abs { position: absolute; }
  .cloud { position: absolute; width: 240px; height: 80px; border-radius: 60px; background: rgba(255,255,255,.35); }
  .label { position: absolute; left: 40px; right: 40px; top: 190px; text-align: center; font-size: 130px;
           font-weight: 900; letter-spacing: 4px; color: #fff; -webkit-text-stroke: 14px #1b1030; paint-order: stroke fill; }
  .prop { position: absolute; left: 0; width: 1080px; top: 360px; text-align: center; font-size: 280px; line-height: 1; }
  .tag { position: absolute; left: 40px; top: 70px; padding: 14px 28px; border-radius: 40px; background: rgba(0,0,0,.45);
         color: #fff; font-size: 38px; font-weight: 800; }
  .av { position: absolute; width: 300px; height: 560px; }
  .av div { position: absolute; }
  .word { position: absolute; left: 20px; right: 20px; top: 930px; text-align: center; font-size: 150px; line-height: 1;
          font-weight: 900; color: #fff; -webkit-text-stroke: 16px #1b1b1b; paint-order: stroke fill; opacity: 0; }
  .word.hot { color: #ffd23f; }
</style>
</head>
<body data-composition-id="${id}" data-start="0" data-duration="${duration}" data-width="1080" data-height="1920">
  <div id="scenes"></div>
  <div class="tag" id="tag"></div>
  <div id="words"></div>
  <audio id="voice" src="assets/voiceover.wav" data-start="0" data-duration="${duration}" data-track-index="1"></audio>

<script>
  var D = ${data};
  var total = D.duration * 1000;
  function clamp(v) { return Math.min(1, Math.max(0, v)); }
  function at(t) { return clamp(t / D.duration); }
  function loop(el, frames, period, delay) {
    el.animate(frames, { duration: period, delay: delay || 0, iterations: Math.ceil(total / period) + 1, fill: "both", easing: "ease-in-out" });
  }

  // Keyframes that sit at "base" and switch to "hot" during every shout window.
  function shoutTimeline(prop, base, hot, wins) {
    var fr = [], last = 0;
    function push(off, v) { var f = { offset: off }; f[prop] = v; fr.push(f); }
    push(0, base);
    (wins || D.shouts).forEach(function (w) {
      var ramp = 0.03 / D.duration;
      var s = Math.max(last, at(w.start) - ramp);
      var s2 = Math.max(s, at(w.start));
      var e = Math.max(s2, at(w.end));
      var e2 = Math.min(1, e + ramp);
      push(s, base); push(s2, hot); push(e, hot); push(e2, base);
      last = e2;
    });
    push(1, base);
    return fr;
  }
  function shout(el, prop, base, hot) {
    if (!D.shouts.length) return;
    el.animate(shoutTimeline(prop, base, hot), { duration: total, fill: "both", easing: "linear" });
  }
  // Mouth: closed by default (thin line); opens only while this character is talking (talk=true: every
  // spoken word) or while a HUSS is shouted.
  var MOUTH_CLOSED = "scaleY(0.1)", MOUTH_OPEN = "scaleY(1)";
  function mouthAnim(av, talking) {
    var wins = talking ? D.talk : D.shouts;
    av.mouth.style.transform = MOUTH_CLOSED;
    if (!wins.length) return;
    av.mouth.animate(shoutTimeline("transform", MOUTH_CLOSED, MOUTH_OPEN, wins), { duration: total, fill: "both", easing: "linear" });
  }

  document.getElementById("tag").textContent = D.title;
  if (!D.title) document.getElementById("tag").style.display = "none";

  // Outfits: new colors and styles (stripes, jackets, hoodies, jerseys, chef hat, glasses).
  var OUTFITS = [
    { style: "stripe", c1: "#7b2ff7", c2: "#c6ff3d", hair: "#1b1b1b", pants: "#23233a", pack: "#e8a317" },
    { style: "jacket", c1: "#17171f", c2: "#ffcc33", hair: "#8a3b12", pants: "#3a3a4d", sleeve: true },
    { style: "hoodie", c1: "#ff7a1a", c2: "#ffb347", hair: "#2b1d12", pants: "#2b2b3f", sleeve: true, pack: "#1f6f5c" },
    { style: "jersey", c1: "#0fb5a6", c2: "#ffffff", hair: "#111111", pants: "#1d2b3a", num: "13" },
    { style: "stripe", c1: "#ff3d81", c2: "#2b2b3a", hair: "#e9c46a", pants: "#2f2f45", glasses: true },
    { style: "jacket", c1: "#f2f2f7", c2: "#8a2be2", hair: "#1b1b1b", pants: "#3b2f5a", sleeve: true, hat: "chef" },
    { style: "tee", c1: "#3d7bff", c2: "#ffffff", hair: "#6b3b1b", pants: "#222b45", pack: "#d4572a" },
    { style: "hoodie", c1: "#2ecc71", c2: "#145a32", hair: "#d9a441", pants: "#1f2a36", sleeve: true, hat: "cap" },
    { style: "hoodie", c1: "#0a0a10", c2: "#17171f", hair: "#0a0a10", pants: "#0a0a10", sleeve: true }
  ];
  var SKINS = ["#f2c9a0", "#c68a5b", "#8d5a3b", "#ffd9b3", "#e8b48a", "#dcd8ea"];
  // Fixed positions for scenes that list their own cast.
  var SLOTS = [
    { left: 390, scale: 1.2, bottom: 1740, phase: 0 },
    { left: 640, scale: 0.78, bottom: 1560, phase: 120 },
    { left: 30, scale: 0.78, bottom: 1560, phase: 240 },
    { left: 782, scale: 0.88, bottom: 1530, phase: 300 }
  ];

  function box(parent, css) {
    var d = document.createElement("div");
    d.style.cssText = css;
    parent.appendChild(d);
    return d;
  }

  function avatar(o, skin) {
    var a = document.createElement("div");
    a.className = "av";
    // legs (swing when walking); shoes are children so they swing too
    var legL = box(a, "left:55px;top:390px;width:85px;height:170px;border-radius:14px;background:" + o.pants + ";transform-origin:50% 0%;");
    var legR = box(a, "left:160px;top:390px;width:85px;height:170px;border-radius:14px;background:" + o.pants + ";transform-origin:50% 0%;");
    box(legL, "left:0;top:130px;width:85px;height:40px;border-radius:0 0 14px 14px;background:#f5f5f5;");
    box(legR, "left:0;top:130px;width:85px;height:40px;border-radius:0 0 14px 14px;background:#f5f5f5;");
    // arms
    var armBg = o.sleeve ? o.c1 : skin;
    var armL = box(a, "left:-5px;top:200px;width:62px;height:180px;border-radius:18px;background:" + armBg + ";transform-origin:50% 8%;");
    var armR = box(a, "left:243px;top:200px;width:62px;height:180px;border-radius:18px;background:" + armBg + ";transform-origin:50% 8%;");
    box(armL, "left:0;top:130px;width:62px;height:50px;border-radius:0 0 18px 18px;background:" + skin + ";");
    box(armR, "left:0;top:130px;width:62px;height:50px;border-radius:0 0 18px 18px;background:" + skin + ";");
    // backpack (peeks out behind the torso)
    if (o.pack) box(a, "left:26px;top:214px;width:248px;height:172px;border-radius:24px;background:" + o.pack + ";");
    // torso
    var bg = o.c1;
    if (o.style === "stripe") bg = "repeating-linear-gradient(180deg," + o.c1 + " 0px," + o.c1 + " 26px," + o.c2 + " 26px," + o.c2 + " 52px)";
    var t = box(a, "left:45px;top:190px;width:210px;height:210px;border-radius:20px;background:" + bg + ";");
    if (o.style === "jacket") {
      box(t, "left:98px;top:0;width:14px;height:210px;background:rgba(255,255,255,.18);");
      for (var b = 0; b < 4; b++) box(t, "left:96px;top:" + (32 + b * 44) + "px;width:18px;height:18px;border-radius:50%;background:" + o.c2 + ";");
      box(t, "left:60px;top:0;width:90px;height:34px;border-radius:0 0 40px 40px;background:" + o.c2 + ";opacity:.9;");
    }
    if (o.style === "hoodie") {
      box(t, "left:55px;top:0;width:100px;height:46px;border-radius:0 0 50px 50px;background:" + o.c2 + ";");
      box(t, "left:45px;top:120px;width:120px;height:60px;border-radius:12px;background:rgba(0,0,0,.18);");
      box(t, "left:78px;top:46px;width:8px;height:50px;border-radius:4px;background:#fff;");
      box(t, "left:124px;top:46px;width:8px;height:50px;border-radius:4px;background:#fff;");
    }
    if (o.style === "jersey") {
      box(t, "left:0;top:0;width:210px;height:28px;border-radius:20px 20px 0 0;background:" + o.c2 + ";");
      var num = box(t, "left:0;top:58px;width:210px;text-align:center;font-size:96px;font-weight:900;line-height:1;color:" + o.c2 + ";");
      num.textContent = o.num || "7";
    }
    if (o.style === "tee") {
      box(t, "left:0;top:0;width:210px;height:26px;border-radius:20px 20px 0 0;background:rgba(255,255,255,.28);");
    }
    // head
    box(a, "left:70px;top:20px;width:160px;height:165px;border-radius:30px;background:" + skin + ";");
    // hair
    box(a, "left:70px;top:8px;width:160px;height:62px;border-radius:30px 30px 8px 8px;background:" + o.hair + ";");
    box(a, "left:80px;top:-14px;width:36px;height:34px;border-radius:10px 10px 0 0;background:" + o.hair + ";");
    box(a, "left:132px;top:-22px;width:36px;height:42px;border-radius:10px 10px 0 0;background:" + o.hair + ";");
    box(a, "left:184px;top:-10px;width:36px;height:30px;border-radius:10px 10px 0 0;background:" + o.hair + ";");
    // hats
    if (o.hat === "chef") {
      box(a, "left:62px;top:-70px;width:176px;height:96px;border-radius:48px;background:#fff;");
      box(a, "left:78px;top:6px;width:144px;height:34px;border-radius:6px;background:#f3f3f3;");
    }
    if (o.hat === "cap") {
      box(a, "left:66px;top:-8px;width:168px;height:52px;border-radius:30px 30px 6px 6px;background:" + o.c2 + ";");
      box(a, "left:150px;top:30px;width:96px;height:16px;border-radius:8px;background:" + o.c2 + ";");
    }
    // face
    var eyeY = 96;
    box(a, "left:104px;top:" + eyeY + "px;width:16px;height:26px;border-radius:9px;background:#1b1b1b;");
    box(a, "left:180px;top:" + eyeY + "px;width:16px;height:26px;border-radius:9px;background:#1b1b1b;");
    if (o.glasses) {
      box(a, "left:92px;top:" + (eyeY - 10) + "px;width:40px;height:44px;border-radius:50%;border:5px solid #1b1b1b;box-sizing:border-box;");
      box(a, "left:168px;top:" + (eyeY - 10) + "px;width:40px;height:44px;border-radius:50%;border:5px solid #1b1b1b;box-sizing:border-box;");
      box(a, "left:130px;top:" + (eyeY + 6) + "px;width:40px;height:5px;background:#1b1b1b;");
    }
    var browL = box(a, "left:96px;top:" + (eyeY - 22) + "px;width:36px;height:9px;border-radius:5px;background:#1b1b1b;opacity:0;transform:rotate(18deg);");
    var browR = box(a, "left:168px;top:" + (eyeY - 22) + "px;width:36px;height:9px;border-radius:5px;background:#1b1b1b;opacity:0;transform:rotate(-18deg);");
    var mouthBox = box(a, "left:118px;top:134px;width:64px;height:30px;transform-origin:50% 0%;");
    var mouth = box(mouthBox, "left:0;top:0;width:64px;height:30px;border-radius:4px 4px 34px 34px;background:#6b1d1d;transform-origin:50% 0%;");
    return { el: a, armL: armL, armR: armR, legL: legL, legR: legR, mouth: mouth, mouthBox: mouthBox, browL: browL, browR: browR };
  }

  function place(parent, av, left, scale, bottom, phase, talking) {
    av.el.style.left = left + "px";
    av.el.style.top = (bottom - 560) + "px";
    av.el.style.transformOrigin = "50% 100%";
    av.el.style.transform = "scale(" + scale + ")";
    var wrap = box(parent, "position:absolute;left:0;top:0;width:1080px;height:1920px;");
    var pace = box(wrap, "position:absolute;left:0;top:0;width:1080px;height:1920px;");
    var inner = box(pace, "position:absolute;left:0;top:0;width:1080px;height:1920px;");
    inner.appendChild(av.el);
    // Pacing: each character walks back and forth on the spot instead of standing still.
    var vis = left + 150 * (1 - scale), vw = 300 * scale;
    var dx = Math.round(95 - scale * 40);
    var dxL = Math.min(dx, Math.max(0, vis - 8)), dxR = Math.min(dx, Math.max(0, 1080 - (vis + vw) - 8));
    var dir = (Math.round(phase / 40) % 2) ? -1 : 1;
    if (dir < 0) { var tmp = dxL; dxL = dxR; dxR = tmp; }
    pace.animate([{ transform: "translateX(0px)" }, { transform: "translateX(" + dxR + "px)" }, { transform: "translateX(0px)" },
                  { transform: "translateX(" + (-dxL) + "px)" }, { transform: "translateX(0px)" }],
      { duration: 4400, delay: -(phase * 9), iterations: Math.ceil(total / 4400) + 1, fill: "both", easing: "ease-in-out" });
    loop(av.legL, [{ transform: "rotate(-24deg)" }, { transform: "rotate(24deg)" }, { transform: "rotate(-24deg)" }], 640, phase);
    loop(av.legR, [{ transform: "rotate(24deg)" }, { transform: "rotate(-24deg)" }, { transform: "rotate(24deg)" }], 640, phase);
    loop(av.el, [{ transform: "scale(" + scale + ") rotate(-2.5deg)" }, { transform: "scale(" + scale + ") rotate(2.5deg)" }, { transform: "scale(" + scale + ") rotate(-2.5deg)" }], 1280, phase);
    loop(wrap, [{ transform: "translateY(0px)" }, { transform: "translateY(-16px)" }, { transform: "translateY(0px)" }], 320, phase);
    loop(av.armL, [{ transform: "rotate(10deg)" }, { transform: "rotate(-35deg)" }, { transform: "rotate(10deg)" }], 560, phase);
    loop(av.armR, [{ transform: "rotate(-10deg)" }, { transform: "rotate(35deg)" }, { transform: "rotate(-10deg)" }], 560, phase);
    mouthAnim(av, talking);
    // Shouting: jump, wide open mouth, angry eyebrows on every HUSS.
    if (D.whisper) {
      // whispered HUSS: no big jump, lips pucker slightly, eyes narrow
      shout(inner, "transform", "translateY(0px) scale(1)", "translateY(-8px) scale(1.02)");
      shout(av.mouthBox, "transform", "scale(1, 1)", "scale(0.7, 1.5)");
    } else {
      shout(inner, "transform", "translateY(0px) scale(1)", "translateY(-46px) scale(1.07)");
      shout(av.mouthBox, "transform", "scale(1, 1)", "scale(1.5, 2.3)");
      shout(av.browL, "opacity", "0", "1");
      shout(av.browR, "opacity", "0", "1");
    }
  }

  function skyline(sc, k) {
    var cols = ["#3a3f5c", "#4b3f72", "#2d3a55", "#5a3d6b", "#3a4a66"];
    var x = -20, i = 0;
    while (x < 1100) {
      var w = 80 + ((i * 37 + k * 13) % 50);
      var h = 150 + ((i * 71 + k * 29) % 190);
      var b = box(sc, "left:" + x + "px;top:" + (1000 - h) + "px;width:" + w + "px;height:" + h + "px;background-color:" + cols[(i + k) % cols.length] + ";" +
        "background-image:radial-gradient(rgba(255,214,102,.65) 38%, transparent 42%);background-size:26px 34px;background-position:12px 14px;");
      b.className = "abs";
      x += w + 6; i++;
    }
  }

  function road(sc) {
    var curb = box(sc, "left:0;top:1000px;width:1080px;height:920px;background:#f2f2f2;clip-path:polygon(41.5% 0,58.5% 0,92% 100%,8% 100%);");
    curb.className = "abs";
    var r = box(sc, "left:0;top:1000px;width:1080px;height:920px;background:#2b2f3a;clip-path:polygon(42% 0,58% 0,90% 100%,10% 100%);");
    r.className = "abs";
    for (var d = 0; d < 5; d++) {
      var w = 10 + d * 16, h = 36 + d * 30, y = 1040 + d * d * 38 + d * 30;
      var m = box(sc, "left:" + (540 - w / 2) + "px;top:" + y + "px;width:" + w + "px;height:" + h + "px;background:#f2f2f2;opacity:.85;");
      m.className = "abs";
    }
  }

  function room(sc, s) {
    var wall = box(sc, "left:0;top:0;width:1080px;height:1250px;background:linear-gradient(180deg," + s.sky[0] + "," + s.sky[1] + ");");
    wall.className = "abs";
    var floor = box(sc, "left:0;top:1250px;width:1080px;height:670px;background:" + s.ground + ";" +
      "background-image:repeating-linear-gradient(0deg, rgba(0,0,0,.12) 0px, rgba(0,0,0,.12) 4px, transparent 4px, transparent 90px), repeating-linear-gradient(90deg, rgba(0,0,0,.12) 0px, rgba(0,0,0,.12) 4px, transparent 4px, transparent 120px);");
    floor.className = "abs";
  }


  // ---- Nature scenery: mountains, hills, lake, trees, sun/moon, birds, fireflies ----
  var NATURE = {
    meadow:   { sky: ["#4fc3ff", "#e2f6ff"], far: "#9ec5e8", hill1: "#8bdc6e", hill2: "#6cc653", grass: ["#58b94a", "#3f9a3c"], sun: true, trees: "round", flowers: true, birds: true },
    forest:   { sky: ["#78cdea", "#e6f6ee"], far: "#6fae9a", hill1: "#3f9b57", hill2: "#2e8049", grass: ["#3a9145", "#276b34"], sun: true, trees: "pine", rays: true, birds: true },
    lake:     { sky: ["#ff9a62", "#ffe7b8"], far: "#b98aa8", hill1: "#5aa05a", hill2: "#3f8a4c", grass: ["#4c9c52", "#2f7040"], sun: true, sunset: true, trees: "pine", water: true, birds: true },
    mountain: { sky: ["#58bfff", "#e9f7ff"], far: "#8fb2d6", hill1: "#74bd6a", hill2: "#5aa85a", grass: ["#55a84f", "#3b8a3d"], sun: true, peaks: true, trees: "pine", birds: true },
    night:    { sky: ["#070b24", "#22386b"], far: "#1c2a52", hill1: "#16331f", hill2: "#0f2617", grass: ["#12301d", "#0a1c12"], moon: true, stars: true, trees: "pine", dark: true, fireflies: true, glow: true },
    mist:     { sky: ["#b8c7c9", "#e7eeee"], far: "#93a8a8", hill1: "#5f8f76", hill2: "#4a7a64", grass: ["#4a7d62", "#34604b"], trees: "pine", fog: true }
  };

  function rndFor(seed) {
    var h = (seed * 2654435761) | 0;
    return function () {
      h = (Math.imul(h ^ (h >>> 15), 2246822507) + 0x6d2b79f5) | 0;
      return ((h >>> 0) % 100000) / 100000;
    };
  }
  function ab(parent, css) { return box(parent, "position:absolute;" + css); }
  function flow(el, from, to, period, delay) {
    el.animate([{ transform: "translateX(" + from + "px)" }, { transform: "translateX(" + to + "px)" }],
      { duration: period, delay: delay || 0, iterations: Math.ceil(total / period) + 1, fill: "both", easing: "linear" });
  }
  function pulse(el, lo, hi, period, delay) {
    el.animate([{ opacity: lo }, { opacity: hi }, { opacity: lo }],
      { duration: period, delay: delay || 0, iterations: Math.ceil(total / period) + 1, fill: "both", easing: "ease-in-out" });
  }
  function sway(el, deg, period, delay) {
    loop(el, [{ transform: "rotate(" + (-deg) + "deg)" }, { transform: "rotate(" + deg + "deg)" }, { transform: "rotate(" + (-deg) + "deg)" }], period, delay);
  }

  function pine(parent, x, baseY, sc, c1, c2) {
    var w = 120 * sc, h = 240 * sc;
    var t = ab(parent, "left:" + (x - w / 2) + "px;top:" + (baseY - h) + "px;width:" + w + "px;height:" + h + "px;transform-origin:50% 100%;");
    ab(t, "left:" + (w * 0.44) + "px;top:" + (h * 0.82) + "px;width:" + (w * 0.12) + "px;height:" + (h * 0.18) + "px;background:#6b4423;");
    ab(t, "left:0px;top:" + (h * 0.52) + "px;width:" + w + "px;height:" + (h * 0.4) + "px;background:" + c1 + ";clip-path:polygon(50% 0,100% 100%,0 100%);");
    ab(t, "left:" + (w * 0.1) + "px;top:" + (h * 0.28) + "px;width:" + (w * 0.8) + "px;height:" + (h * 0.4) + "px;background:" + c2 + ";clip-path:polygon(50% 0,100% 100%,0 100%);");
    ab(t, "left:" + (w * 0.2) + "px;top:0px;width:" + (w * 0.6) + "px;height:" + (h * 0.4) + "px;background:" + c1 + ";clip-path:polygon(50% 0,100% 100%,0 100%);");
    return t;
  }
  function roundTree(parent, x, baseY, sc, c1, c2) {
    var w = 150 * sc, h = 230 * sc;
    var t = ab(parent, "left:" + (x - w / 2) + "px;top:" + (baseY - h) + "px;width:" + w + "px;height:" + h + "px;transform-origin:50% 100%;");
    ab(t, "left:" + (w * 0.43) + "px;top:" + (h * 0.55) + "px;width:" + (w * 0.14) + "px;height:" + (h * 0.45) + "px;background:#7a4e2a;");
    ab(t, "left:0px;top:" + (h * 0.18) + "px;width:" + w + "px;height:" + (h * 0.52) + "px;border-radius:50%;background:" + c1 + ";");
    ab(t, "left:" + (w * 0.16) + "px;top:0px;width:" + (w * 0.68) + "px;height:" + (h * 0.45) + "px;border-radius:50%;background:" + c2 + ";");
    return t;
  }
  function puffCloud(parent, x, y, sc, alpha) {
    var c = ab(parent, "left:" + x + "px;top:" + y + "px;width:300px;height:110px;transform:scale(" + sc + ");transform-origin:0 0;opacity:" + alpha + ";");
    ab(c, "left:0;top:40px;width:300px;height:70px;border-radius:40px;background:#fff;");
    ab(c, "left:40px;top:6px;width:110px;height:100px;border-radius:50%;background:#fff;");
    ab(c, "left:120px;top:0px;width:130px;height:110px;border-radius:50%;background:#fff;");
    return c;
  }

  function nature(sc, s, k) {
    var th = NATURE[s.nature] || NATURE.meadow;
    var r = rndFor(k * 97 + 13);
    var c1 = th.dark ? "#0d2a1a" : "#2f8f4e", c2 = th.dark ? "#14402a" : "#3aa65c";
    if (th.trees === "round") { c1 = "#3fae4e"; c2 = "#58c75f"; }

    // sky
    ab(sc, "left:0;top:0;width:1080px;height:1300px;background:linear-gradient(180deg," + th.sky[0] + "," + th.sky[1] + ");");
    if (th.stars) {
      for (var i = 0; i < 46; i++) {
        var st = ab(sc, "left:" + (r() * 1060) + "px;top:" + (r() * 760) + "px;width:" + (3 + r() * 5) + "px;height:" + (3 + r() * 5) + "px;border-radius:50%;background:#fff;");
        pulse(st, 0.25, 1, 1400 + r() * 1600, r() * 1500);
      }
    }
    var sx = 120 + ((k * 260) % 700);
    if (th.sun) {
      var col = th.sunset ? "#ffd27a" : "#fff3a0";
      var rays = ab(sc, "left:" + (sx - 340) + "px;top:" + (330 - 340) + "px;width:700px;height:700px;border-radius:50%;" +
        "background:repeating-conic-gradient(rgba(255,255,255,.28) 0deg 7deg, rgba(255,255,255,0) 7deg 20deg);" +
        "-webkit-mask-image:radial-gradient(circle, #000 15%, transparent 68%);mask-image:radial-gradient(circle, #000 15%, transparent 68%);");
      loop(rays, [{ transform: "rotate(0deg)" }, { transform: "rotate(30deg)" }], 12000, 0);
      ab(sc, "left:" + (sx - 95) + "px;top:235px;width:190px;height:190px;border-radius:50%;background:" + col + ";box-shadow:0 0 120px 60px rgba(255,236,150,.55);");
    }
    if (th.moon) {
      ab(sc, "left:" + (sx - 90) + "px;top:240px;width:180px;height:180px;border-radius:50%;background:#f4f1d8;box-shadow:0 0 110px 50px rgba(190,210,255,.35);");
      ab(sc, "left:" + (sx - 40) + "px;top:290px;width:36px;height:36px;border-radius:50%;background:rgba(0,0,0,.08);");
      ab(sc, "left:" + (sx + 20) + "px;top:340px;width:24px;height:24px;border-radius:50%;background:rgba(0,0,0,.08);");
    }
    if (!th.dark && !th.fog) {
      var cl1 = puffCloud(sc, 60 + r() * 200, 560 + r() * 80, 0.9, 0.95); flow(cl1, 0, 120, 9000, 0);
      var cl2 = puffCloud(sc, 600 + r() * 150, 420 + r() * 80, 0.7, 0.9); flow(cl2, 0, -120, 11000, 0);
    }

    // far mountains
    var far = ab(sc, "left:-40px;top:700px;width:1160px;height:420px;background:" + th.far + ";" +
      "clip-path:polygon(0 100%,0 62%,10% 38%,20% 64%,32% 22%,45% 60%,58% 30%,70% 62%,82% 34%,92% 56%,100% 44%,100% 100%);");
    if (th.peaks) {
      ab(sc, "left:80px;top:430px;width:620px;height:640px;background:#8c9fb5;clip-path:polygon(50% 0,100% 100%,0 100%);");
      ab(sc, "left:230px;top:430px;width:320px;height:220px;background:#fff;clip-path:polygon(50% 0,100% 100%,0 100%);");
      ab(sc, "left:420px;top:560px;width:640px;height:520px;background:#7c92ab;clip-path:polygon(50% 0,100% 100%,0 100%);");
      ab(sc, "left:560px;top:560px;width:360px;height:200px;background:#fff;clip-path:polygon(50% 0,100% 100%,0 100%);");
    }

    // hills (and lake)
    ab(sc, "left:-260px;top:930px;width:1600px;height:800px;border-radius:50% 50% 0 0;background:" + th.hill1 + ";");
    if (th.water) {
      var wt = ab(sc, "left:0;top:990px;width:1080px;height:260px;background:linear-gradient(180deg,#58c0e6,#2a79b5);overflow:hidden;");
      for (var q = 0; q < 12; q++) {
        var sh = ab(wt, "left:" + (r() * 1000) + "px;top:" + (10 + r() * 230) + "px;width:" + (60 + r() * 120) + "px;height:6px;border-radius:3px;background:rgba(255,255,255,.55);");
        pulse(sh, 0.1, 0.9, 1200 + r() * 1500, r() * 1200);
        flow(sh, 0, 40 + r() * 40, 3000 + r() * 2000, 0);
      }
      ab(wt, "left:" + (sx - 40) + "px;top:0px;width:80px;height:260px;background:linear-gradient(180deg,rgba(255,226,140,.8),rgba(255,226,140,0));border-radius:40px;");
    }
    ab(sc, "left:-420px;top:1040px;width:1700px;height:800px;border-radius:50% 50% 0 0;background:" + th.hill2 + ";");

    // trees behind the characters
    var n = th.trees === "round" ? 7 : 11;
    for (var t = 0; t < n; t++) {
      var tx = 40 + (t * 1000) / (n - 1) + (r() - 0.5) * 60;
      var by = 1040 + r() * 90, scl = 0.6 + r() * 0.5;
      var tr = th.trees === "round" ? roundTree(sc, tx, by, scl, c1, c2) : pine(sc, tx, by, scl, c1, c2);
      sway(tr, 1.6, 2800 + r() * 1800, r() * 1500);
    }

    // foreground ground
    ab(sc, "left:0;top:1260px;width:1080px;height:660px;background:linear-gradient(180deg," + th.grass[0] + "," + th.grass[1] + ");");
    ab(sc, "left:110px;top:1500px;width:860px;height:460px;border-radius:50%;background:rgba(214,176,116,.5);");
    if (th.flowers) {
      var fc = ["#ff6fa5", "#ffd23f", "#ffffff", "#b37bff"];
      for (var f = 0; f < 34; f++) {
        var fx = r() * 1040, fy = 1290 + r() * 600;
        ab(sc, "left:" + fx + "px;top:" + fy + "px;width:20px;height:20px;border-radius:50%;background:" + fc[f % 4] + ";box-shadow:0 0 0 6px rgba(255,255,255,.25);");
      }
    }
    if (th.rays) {
      for (var rr = 0; rr < 4; rr++) {
        var ray = ab(sc, "left:" + (120 + rr * 230) + "px;top:0px;width:120px;height:1300px;background:linear-gradient(180deg,rgba(255,255,220,.42),rgba(255,255,220,0));transform:rotate(14deg);transform-origin:50% 0;");
        pulse(ray, 0.25, 0.8, 2600 + rr * 500, rr * 400);
      }
    }
    if (th.fog) {
      for (var fg = 0; fg < 4; fg++) {
        var band = ab(sc, "left:-200px;top:" + (900 + fg * 170) + "px;width:1500px;height:170px;border-radius:50%;background:rgba(255,255,255,.5);filter:blur(34px);");
        flow(band, 0, fg % 2 ? -140 : 140, 7000 + fg * 1500, 0);
      }
    }
    if (th.glow) {
      var gl = ab(sc, "left:0;top:1300px;width:1080px;height:620px;background:radial-gradient(ellipse at 50% 100%, rgba(255,150,50,.55), rgba(255,150,50,0) 65%);");
      pulse(gl, 0.6, 1, 700, 0);
    }
    if (th.fireflies) {
      for (var ff = 0; ff < 18; ff++) {
        var fl = ab(sc, "left:" + (r() * 1040) + "px;top:" + (900 + r() * 800) + "px;width:12px;height:12px;border-radius:50%;background:#ffef7a;box-shadow:0 0 18px 8px rgba(255,239,122,.7);");
        pulse(fl, 0.1, 1, 900 + r() * 1400, r() * 1200);
        loop(fl, [{ transform: "translate(0px,0px)" }, { transform: "translate(" + ((r() - 0.5) * 120) + "px," + ((r() - 0.5) * 120) + "px)" }, { transform: "translate(0px,0px)" }], 3000 + r() * 2500, 0);
      }
    }
    if (th.birds) {
      for (var bd = 0; bd < 3; bd++) {
        var bw = ab(sc, "left:0px;top:" + (300 + bd * 90 + r() * 60) + "px;width:70px;height:34px;");
        bw.innerHTML = '<svg width="70" height="34" viewBox="0 0 70 34"><path d="M2 26 Q18 2 35 24 Q52 2 68 26" fill="none" stroke="#1f2933" stroke-width="5" stroke-linecap="round"/></svg>';
        flow(bw, -120, 1200, 8000 + bd * 2200, bd * 1800);
        loop(bw.firstChild, [{ transform: "scaleY(1)" }, { transform: "scaleY(0.45)" }, { transform: "scaleY(1)" }], 420, bd * 90);
      }
    }
  }


  // ---- Stadium court, bakery and street-with-car scenes (like the reference video) ----
  function houses(sc, k) {
    var wall = ["#f4d6a0", "#f7a8a8", "#a8d8f0", "#cfe8a9", "#f6e27a"];
    var roof = ["#c0392b", "#8e5a3c", "#6c5ce7", "#d35400"];
    var x = -30, i = 0;
    while (x < 1100) {
      var w = 150 + ((i * 41 + k * 17) % 50), h = 100 + ((i * 53 + k * 7) % 50);
      var hs = ab(sc, "left:" + x + "px;top:" + (1000 - h) + "px;width:" + w + "px;height:" + h + "px;background:" + wall[(i + k) % wall.length] + ";");
      ab(hs, "left:-10px;top:-" + (h * 0.45) + "px;width:" + (w + 20) + "px;height:" + (h * 0.5) + "px;background:" + roof[(i + k) % roof.length] + ";clip-path:polygon(50% 0,100% 100%,0 100%);");
      ab(hs, "left:" + (w * 0.15) + "px;top:" + (h * 0.3) + "px;width:" + (w * 0.22) + "px;height:" + (h * 0.3) + "px;background:#7ec8ff;border:4px solid #fff;box-sizing:border-box;");
      ab(hs, "left:" + (w * 0.62) + "px;top:" + (h * 0.42) + "px;width:" + (w * 0.2) + "px;height:" + (h * 0.58) + "px;background:#7a4e2a;border-radius:6px 6px 0 0;");
      x += w + 12; i++;
    }
  }

  function addCar(sc, s) {
    var c = ab(sc, "left:0px;top:1575px;width:430px;height:200px;");
    ab(c, "left:0px;top:70px;width:430px;height:80px;border-radius:34px;background:#e63946;");
    ab(c, "left:90px;top:14px;width:230px;height:76px;border-radius:44px 44px 0 0;background:#c1121f;");
    ab(c, "left:106px;top:26px;width:90px;height:54px;border-radius:30px 8px 0 0;background:#bfe6ff;");
    ab(c, "left:206px;top:26px;width:96px;height:54px;border-radius:8px 30px 0 0;background:#bfe6ff;");
    ab(c, "left:396px;top:84px;width:30px;height:22px;border-radius:8px;background:#ffe66d;box-shadow:0 0 30px 12px rgba(255,230,109,.6);");
    ab(c, "left:0px;top:90px;width:16px;height:22px;border-radius:6px;background:#ff7b7b;");
    var wl = [60, 290];
    for (var i = 0; i < 2; i++) {
      var wh = ab(c, "left:" + wl[i] + "px;top:112px;width:84px;height:84px;border-radius:50%;background:#1b1b1b;");
      var rim = ab(wh, "left:20px;top:20px;width:44px;height:44px;border-radius:50%;background:#c9ced6;");
      ab(rim, "left:19px;top:4px;width:6px;height:36px;border-radius:3px;background:#7b8494;");
      loop(wh, [{ transform: "rotate(0deg)" }, { transform: "rotate(360deg)" }], 400, 0);
    }
    var dur = s.end - s.start;
    var t0 = s.start + dur * 0.45, t1 = t0 + Math.min(2.4, dur * 0.45);
    c.animate(
      [{ transform: "translateX(-520px)", offset: 0 },
       { transform: "translateX(-520px)", offset: at(t0) },
       { transform: "translateX(1200px)", offset: Math.max(at(t0), at(t1)) },
       { transform: "translateX(1200px)", offset: 1 }],
      { duration: total, fill: "both", easing: "linear" });
  }

  function court(sc, s, k) {
    ab(sc, "left:0;top:0;width:1080px;height:1100px;background:linear-gradient(180deg," + s.sky[0] + "," + s.sky[1] + ");");
    var c1 = puffCloud(sc, 40, 150, 0.8, 0.95); flow(c1, 0, 100, 9000, 0);
    var c2 = puffCloud(sc, 640, 330, 0.6, 0.9); flow(c2, 0, -90, 11000, 0);
    ab(sc, "left:-300px;top:760px;width:1700px;height:700px;border-radius:50% 50% 0 0;background:#4f8a3a;");
    // scoreboard
    var sb = ab(sc, "left:350px;top:690px;width:380px;height:140px;background:#15181f;border-radius:10px;border:6px solid #2b303b;");
    var t1 = ab(sb, "left:0;top:10px;width:368px;text-align:center;font-size:30px;font-weight:900;color:#fff;letter-spacing:6px;"); t1.textContent = "HOME   GUEST";
    var t2 = ab(sb, "left:0;top:56px;width:368px;text-align:center;font-size:62px;font-weight:900;color:#ffd23f;"); t2.textContent = "12 : 12";
    // crowd stands: three tiers of tiny spectators
    var skinA = "radial-gradient(circle at 50% 32%, #f1c79a 0 27%, transparent 29%)";
    var skinB = "radial-gradient(circle at 50% 32%, #8d5a3b 0 27%, transparent 29%)";
    var shirts = "repeating-linear-gradient(90deg,#e63946 0 26px,#3a86ff 26px 52px,#ffd23f 52px 78px,#2ec4b6 78px 104px,#b37bff 104px 130px,#ffffff 130px 156px,#ff9f1c 156px 182px)";
    for (var t = 0; t < 3; t++) {
      var band = ab(sc, "left:0;top:" + (860 + t * 80) + "px;width:1080px;height:84px;background-image:" + skinA + "," + skinB + "," + shirts + ";background-size:26px 42px,78px 42px,182px 84px;background-position:" + (t * 9) + "px 0," + (t * 13 + 20) + "px 0," + (t * 31) + "px 0;border-bottom:8px solid rgba(40,50,70,.55);");
      loop(band, [{ transform: "translateY(0px)" }, { transform: "translateY(-7px)" }, { transform: "translateY(0px)" }], 520 + t * 90, t * 130);
    }
    // court floor
    ab(sc, "left:0;top:1090px;width:1080px;height:830px;background:linear-gradient(180deg,#2f66b5,#1f4a8c);");
    ab(sc, "left:330px;top:1090px;width:420px;height:300px;background:#e8743b;border:6px solid #fff;box-sizing:border-box;");
    ab(sc, "left:-60px;top:1160px;width:1200px;height:900px;border-radius:50%;border:6px solid rgba(255,255,255,.9);box-sizing:border-box;");
    ab(sc, "left:340px;top:1500px;width:400px;height:400px;border-radius:50%;border:6px solid rgba(255,255,255,.9);box-sizing:border-box;background:rgba(255,210,63,.35);");
    // hoop
    ab(sc, "left:500px;top:930px;width:80px;height:170px;background:#dfe3ea;");
    ab(sc, "left:440px;top:860px;width:200px;height:120px;background:#fff;border:6px solid #9aa3b2;box-sizing:border-box;border-radius:8px;");
    ab(sc, "left:495px;top:905px;width:90px;height:56px;border:6px solid #e63946;box-sizing:border-box;");
    ab(sc, "left:490px;top:968px;width:100px;height:16px;border-radius:50%;background:#ff7a1a;");
    ab(sc, "left:498px;top:978px;width:84px;height:60px;background:repeating-linear-gradient(90deg,rgba(255,255,255,.9) 0 4px,transparent 4px 14px);clip-path:polygon(0 0,100% 0,80% 100%,20% 100%);");
  }

  function bakery(sc, s, k) {
    ab(sc, "left:0;top:0;width:1080px;height:1260px;background-color:#f6e3b4;" +
      "background-image:repeating-linear-gradient(0deg,rgba(150,100,60,.22) 0px,rgba(150,100,60,.22) 4px,transparent 4px,transparent 56px)," +
      "repeating-linear-gradient(90deg,rgba(150,100,60,.18) 0px,rgba(150,100,60,.18) 4px,transparent 4px,transparent 112px);");
    // shelf with bread
    ab(sc, "left:40px;top:640px;width:360px;height:22px;background:#9a6a3f;border-radius:6px;");
    var br = ab(sc, "left:50px;top:560px;width:340px;font-size:84px;line-height:1;letter-spacing:6px;"); br.textContent = "🥖🍞🥐";
    ab(sc, "left:40px;top:860px;width:360px;height:22px;background:#9a6a3f;border-radius:6px;");
    var br2 = ab(sc, "left:50px;top:780px;width:340px;font-size:84px;line-height:1;letter-spacing:6px;"); br2.textContent = "🥯🍞🥖";
    // oven
    var ov = ab(sc, "left:640px;top:700px;width:380px;height:420px;background:#6b7280;border-radius:16px;border:8px solid #4b5563;box-sizing:border-box;");
    for (var i = 0; i < 3; i++) ab(ov, "left:" + (60 + i * 110) + "px;top:24px;width:44px;height:44px;border-radius:50%;background:#d1d5db;border:6px solid #374151;box-sizing:border-box;");
    var win = ab(ov, "left:34px;top:100px;width:300px;height:230px;background:linear-gradient(180deg,#ffb84d,#ff7a1a);border:8px solid #374151;box-sizing:border-box;border-radius:10px;");
    for (var b = 0; b < 3; b++) ab(win, "left:" + (28 + b * 84) + "px;top:120px;width:70px;height:46px;border-radius:50%;background:#c76a1b;");
    pulse(win, 0.8, 1, 900, 0);
    // hanging lamps
    for (var l = 0; l < 3; l++) {
      ab(sc, "left:" + (180 + l * 340) + "px;top:0px;width:6px;height:90px;background:#6b4423;");
      ab(sc, "left:" + (130 + l * 340) + "px;top:80px;width:106px;height:60px;border-radius:60px 60px 0 0;background:#f4a261;box-shadow:0 30px 80px 30px rgba(255,214,102,.4);");
    }
    // counter and tiled floor
    ab(sc, "left:0;top:1250px;width:1080px;height:670px;background-color:#f3deb0;" +
      "background-image:repeating-linear-gradient(0deg,rgba(150,100,60,.25) 0px,rgba(150,100,60,.25) 4px,transparent 4px,transparent 110px),repeating-linear-gradient(90deg,rgba(150,100,60,.25) 0px,rgba(150,100,60,.25) 4px,transparent 4px,transparent 150px);");
    ab(sc, "left:0;top:1120px;width:1080px;height:150px;background:linear-gradient(180deg,#9a6a3f,#7a4e2a);");
    ab(sc, "left:50px;top:1020px;width:980px;height:120px;background:rgba(255,255,255,.28);border:6px solid #fff;box-sizing:border-box;border-radius:10px;");
    var cd = ab(sc, "left:70px;top:1030px;width:940px;font-size:74px;line-height:1;letter-spacing:12px;"); cd.textContent = "🥐🍰🧁🍩🥐🍰🧁🍩";
  }


  // ---- Walking crowd: characters stream toward the camera along both edges of the road ----
  function addWalkers(sc, s, k) {
    var lanes = [
      { x0: 436, x1: 112, y1: 1860 }, { x0: 468, x1: 255, y1: 1860 },
      { x0: 644, x1: 968, y1: 1860 }, { x0: 612, x1: 825, y1: 1860 }
    ];
    var period = 8000, perLane = 3, count = lanes.length * perLane;
    var idx = 0;
    for (var j = 0; j < perLane; j++) {
      for (var i = 0; i < lanes.length; i++) {
        var L = lanes[i];
        var o = OUTFITS[(idx + k * 2) % OUTFITS.length];
        var av = avatar(o, SKINS[(idx + k) % SKINS.length]);
        var y0 = 1014;
        var path = ab(sc, "left:" + (L.x0 - 150) + "px;top:" + (y0 - 560) + "px;width:300px;height:560px;transform-origin:50% 100%;");
        var bob = ab(path, "left:0;top:0;width:300px;height:560px;");
        var jump = ab(bob, "left:0;top:0;width:300px;height:560px;");
        av.el.style.left = "0px"; av.el.style.top = "0px";
        jump.appendChild(av.el);
        // the dribbled basketball
        var ball = ab(av.el, "left:216px;top:430px;font-size:84px;line-height:1;");
        ball.textContent = "🏀";
        var delay = -((idx / count) * period);
        var dx = L.x1 - L.x0, dy = L.y1 - y0;
        path.animate(
          [{ transform: "translate(0px,0px) scale(0.2)", opacity: 0, offset: 0 },
           { transform: "translate(" + (dx * 0.06) + "px," + (dy * 0.06) + "px) scale(0.24)", opacity: 1, offset: 0.06 },
           { transform: "translate(" + (dx * 0.94) + "px," + (dy * 0.94) + "px) scale(0.78)", opacity: 1, offset: 0.94 },
           { transform: "translate(" + dx + "px," + dy + "px) scale(0.82)", opacity: 0, offset: 1 }],
          { duration: period, delay: delay, iterations: Math.ceil(total / period) + 2, fill: "both", easing: "linear" });
        // walk cycle: legs and arms swing in opposite phase, body bobs, ball bounces
        var step = 640, ph = (idx % 3) * 90;
        loop(av.legL, [{ transform: "rotate(26deg)" }, { transform: "rotate(-26deg)" }, { transform: "rotate(26deg)" }], step, ph);
        loop(av.legR, [{ transform: "rotate(-26deg)" }, { transform: "rotate(26deg)" }, { transform: "rotate(-26deg)" }], step, ph);
        loop(av.armL, [{ transform: "rotate(-30deg)" }, { transform: "rotate(30deg)" }, { transform: "rotate(-30deg)" }], step, ph);
        loop(av.armR, [{ transform: "rotate(30deg)" }, { transform: "rotate(-30deg)" }, { transform: "rotate(30deg)" }], step, ph);
        loop(bob, [{ transform: "translateY(0px)" }, { transform: "translateY(-16px)" }, { transform: "translateY(0px)" }], step / 2, ph);
        loop(ball, [{ transform: "translateY(0px)" }, { transform: "translateY(-95px)" }, { transform: "translateY(0px)" }], step / 2, ph);
        mouthAnim(av, false);
        shout(jump, "transform", "translateY(0px) scale(1)", "translateY(-34px) scale(1.06)");
        shout(av.mouthBox, "transform", "scale(1, 1)", "scale(1.5, 2.3)");
        shout(av.browL, "opacity", "0", "1");
        shout(av.browR, "opacity", "0", "1");
        idx++;
      }
    }
  }

  var scenesEl = document.getElementById("scenes");
  D.scenes.forEach(function (s, k) {
    var sc = box(scenesEl, "");
    sc.className = "scene";

    if (s.kind === "room") {
      room(sc, s);
    } else if (s.kind === "nature") {
      nature(sc, s, k);
    } else if (s.kind === "court") {
      court(sc, s, k);
    } else if (s.kind === "bakery") {
      bakery(sc, s, k);
    } else {
      var sky = box(sc, "left:0;top:0;width:1080px;height:1480px;background:linear-gradient(180deg," + s.sky[0] + "," + s.sky[1] + ");");
      sky.className = "abs";
      if (!s.dark) {
        var c1 = box(sc, "left:90px;top:520px;"); c1.className = "cloud";
        var c2 = box(sc, "left:700px;top:300px;"); c2.className = "cloud";
        loop(c1, [{ transform: "translateX(0px)" }, { transform: "translateX(90px)" }], 6000, 0);
        loop(c2, [{ transform: "translateX(0px)" }, { transform: "translateX(-90px)" }], 7000, 0);
      } else {
        var mn = box(sc, "left:760px;top:260px;width:150px;height:150px;border-radius:50%;background:#f4f1d0;box-shadow:0 0 90px 30px rgba(244,241,208,.35);");
        mn.className = "abs";
      }
      var top = s.kind === "street" ? 1000 : 1480;
      var g = box(sc, "left:0;top:" + top + "px;width:1080px;height:" + (1920 - top) + "px;background:" + s.ground + ";");
      g.className = "abs";
      if (s.kind === "street") {
        skyline(sc, k); houses(sc, k);
        if (s.dark) { var dk = box(sc, "left:0;top:560px;width:1080px;height:440px;background:linear-gradient(180deg,rgba(5,7,26,.55),rgba(5,7,26,.82));"); dk.className = "abs"; }
        road(sc);
      }
    }

    if (s.label) {
      var lb = box(sc, ""); lb.className = "label"; lb.textContent = s.label;
      if (s.labelColor) lb.style.color = s.labelColor;
      if (s.labelStroke) lb.style.webkitTextStroke = "14px " + s.labelStroke;
      if (s.labelColor && !s.labelStroke) lb.style.webkitTextStroke = "0px";
    }
    if (s.emoji) {
      var pr = box(sc, ""); pr.className = "prop"; pr.textContent = s.emoji;
      loop(pr, [{ transform: "translateY(0px) rotate(-4deg)" }, { transform: "translateY(-30px) rotate(4deg)" }, { transform: "translateY(0px) rotate(-4deg)" }], 1400, 0);
    }

    var n = OUTFITS.length;
    if (s.walk) {
      addWalkers(sc, s, k);
    } else if (s.cast) {
      // draw back-to-front so the biggest (front) character is on top
      var order = s.cast.map(function (c, i) { return { c: c, i: i, slot: SLOTS[c.slot != null ? c.slot : i] || SLOTS[0] }; });
      order.sort(function (a, b) { return a.slot.bottom - b.slot.bottom; });
      order.forEach(function (e) {
        var sk = SKINS[(e.c.skin != null ? e.c.skin : 0) % SKINS.length];
        place(sc, avatar(OUTFITS[e.c.o % OUTFITS.length], sk), e.slot.left, e.slot.scale, e.slot.bottom, e.slot.phase, !!e.c.talk);
      });
    } else {
      // back row (crowd), sides, then the main character in front (all a bit smaller)
      place(sc, avatar(OUTFITS[(k + 5) % n], SKINS[(k + 3) % SKINS.length]), 250, 0.62, 1480, 200);
      place(sc, avatar(OUTFITS[(k + 6) % n], SKINS[(k + 4) % SKINS.length]), 560, 0.62, 1480, 80);
      place(sc, avatar(OUTFITS[(k + 1) % n], SKINS[(k + 1) % SKINS.length]), 10, 0.88, 1530, 120);
      place(sc, avatar(OUTFITS[(k + 3) % n], SKINS[(k + 2) % SKINS.length]), 782, 0.88, 1530, 300);
      place(sc, avatar(OUTFITS[s.main >= 0 ? s.main % n : k % n], SKINS[k % SKINS.length]), 390, 1.2, 1740, 0, true);
    }
    if (s.kind === "street" && s.car) addCar(sc, s);
    if (s.balls && !s.walk) {
      var bx = [130, 330, 700, 900];
      for (var q = 0; q < bx.length; q++) {
        var ball = box(sc, "position:absolute;left:" + bx[q] + "px;top:" + (q % 2 ? 1560 : 1500) + "px;font-size:84px;line-height:1;");
        ball.textContent = "🏀";
        loop(ball, [{ transform: "translateY(0px)" }, { transform: "translateY(-90px)" }, { transform: "translateY(0px)" }], 520, q * 140);
      }
    }
    var a = at(s.start), b = at(s.end), pop = Math.min(at(s.start + 0.18), b);
    sc.animate(
      [{ opacity: 0, transform: "scale(1)", offset: 0 },
       { opacity: 0, transform: "scale(1.06)", offset: Math.max(0, a - 0.0001) },
       { opacity: 1, transform: "scale(1.06)", offset: a },
       { opacity: 1, transform: "scale(1)", offset: Math.max(a, pop) },
       { opacity: 1, transform: "scale(1)", offset: b },
       { opacity: 0, transform: "scale(1)", offset: Math.min(1, b + 0.0001) },
       { opacity: 0, transform: "scale(1)", offset: 1 }],
      { duration: total, fill: "both" }
    );
  });

  var wordsEl = document.getElementById("words");
  D.caps.forEach(function (c, i) {
    var el = document.createElement("div");
    var hot = c.shout || /huss/i.test(c.text);
    el.className = "word" + (hot ? " hot" : "");
    el.textContent = hot ? c.text.toUpperCase() : c.text;
    wordsEl.appendChild(el);
    var s = at(c.start), e = Math.max(at(c.end), at(c.start)), p = Math.min(at(c.start + 0.1), e);
    var tilt = hot ? ((i % 2 ? 1 : -1) * 4) : 0;
    var big = hot ? 1.28 : 1.12;
    el.animate(
      [{ opacity: 0, transform: "scale(0.6) rotate(" + tilt + "deg)", offset: 0 },
       { opacity: 0, transform: "scale(0.6) rotate(" + tilt + "deg)", offset: Math.max(0, s - 0.0001) },
       { opacity: 1, transform: "scale(" + big + ") rotate(" + tilt + "deg)", offset: s },
       { opacity: 1, transform: "scale(1) rotate(" + tilt + "deg)", offset: Math.max(s, p) },
       { opacity: 1, transform: "scale(1) rotate(" + tilt + "deg)", offset: e },
       { opacity: 0, transform: "scale(1) rotate(" + tilt + "deg)", offset: Math.min(1, e + 0.0001) },
       { opacity: 0, transform: "scale(1) rotate(" + tilt + "deg)", offset: 1 }],
      { duration: total, fill: "both" }
    );
  });
</script>
</body>
</html>
`;

fs.writeFileSync(path.join(dir, "index.html"), html);
console.log(`Built ${path.join(dir, "index.html")} (${duration}s, ${scenes.length} scenes, ${shouts.length} shouts)`);
}

// ---- Audio: narrator voice + a different, faster voice for every HUSS HUSS HUSS ----
let NARRATOR = process.env.VOICE || "am_michael";
// The shout uses the narrator voice pitched UP and sped up by default (the reference clip's shout
// is high, around 240 Hz, and very fast). Set SHOUT_VOICE to use a different voice for it.
const SHOUT_VOICE = process.env.SHOUT_VOICE || NARRATOR;
const FALLBACK_VOICES = ["am_adam", "bm_george", "af_heart"];
const SHOUT_PITCH = Number(process.env.SHOUT_PITCH || 1.0);
const SHOUT_SPEED = Number(process.env.SHOUT_SPEED || 0);

function run(cmd, args, cwd) {
  execFileSync(cmd, args, { cwd, stdio: "inherit" });
}
function probe(file, entry, cwd, stream) {
  const args = ["-v", "error"];
  if (stream) args.push("-select_streams", "a:0");
  args.push("-show_entries", entry, "-of", "csv=p=0", file);
  return parseFloat(execFileSync("ffprobe", args, { cwd }).toString().trim());
}

// Splits the narration into runs: normal words, then a run of HUSS words, and so on.
function splitSegments(narration) {
  const segs = [];
  for (const tok of narration.split(/\s+/).filter(Boolean)) {
    const shout = /huss/i.test(tok);
    const last = segs[segs.length - 1];
    if (last && last.shout === shout) last.words.push(tok);
    else segs.push({ shout, words: [tok] });
  }
  return segs;
}

const TRIM = "silenceremove=start_periods=1:start_threshold=-50dB,areverse,silenceremove=start_periods=1:start_threshold=-50dB,areverse";

function atempoChain(f) {
  const parts = [];
  while (f > 2) { parts.push("atempo=2"); f /= 2; }
  while (f < 0.5) { parts.push("atempo=0.5"); f /= 0.5; }
  parts.push("atempo=" + f.toFixed(3));
  return parts.join(",");
}

function makeSegmentAudio(seg, i, reel, dir) {
  const raw = "assets/seg" + i + "_raw.wav";
  const out = "assets/seg" + i + ".wav";
  fs.writeFileSync(path.join(dir, "seg.txt"), seg.words.join(" ") + "\n");
  const speed = seg.shout ? Number(SHOUT_SPEED || reel.shoutSpeed || (reel.whisper ? 1.15 : 1.0)) : Number(reel.speed || 1.1);
  let pitch = seg.shout ? Number(process.env.SHOUT_PITCH || reel.shoutPitch || SHOUT_PITCH) : 1;
  let voice = seg.shout ? SHOUT_VOICE : NARRATOR;

  // Try the wanted voice; if this Kokoro build does not know it, fall back (and remember what worked).
  const tryList = [voice, ...(seg.shout ? [NARRATOR] : []), ...FALLBACK_VOICES].filter((v, k, a) => v && a.indexOf(v) === k);
  let ok = false;
  for (const v of tryList) {
    try {
      run("npx", ["hyperframes", "tts", "seg.txt", "--voice", v, "--output", raw], dir);
      if (v !== voice) console.log("Voice '" + voice + "' did not work; using '" + v + "' instead.");
      if (!seg.shout && v !== NARRATOR) NARRATOR = v;
      voice = v; ok = true; break;
    } catch (e) {
      console.log("Voice '" + v + "' failed.");
    }
  }
  if (!ok) throw new Error("No voice worked. Try: VOICE=af_heart node make-reels.js");

  let filter = TRIM;
  if (pitch !== 1) {
    const sr = probe(raw, "stream=sample_rate", dir, true);
    filter = "asetrate=" + Math.round(sr * pitch) + ",aresample=" + Math.round(sr) + "," + filter;
  }
  filter += "," + atempoChain(speed / pitch);
  if (seg.shout && reel.whisper) {
    // whispered, breathy HUSS: soft, airy, with a pause before it and a little echo
    filter += ",highpass=f=140,equalizer=f=4500:t=q:w=1:g=4,volume=1.0,aecho=0.8:0.8:45:0.12,alimiter=limit=0.95,adelay=250|250";
  } else if (seg.shout) {
    // breathy, slightly whispered HUSS: a short dramatic pause before it, extra air (high-frequency boost)
    filter += ",highpass=f=110,equalizer=f=6500:t=q:w=1:g=7,equalizer=f=2800:t=q:w=1:g=3,volume=1.3,alimiter=limit=0.95,adelay=180|180";
  } else {
    // warm, deep, close-miked "cinematic" narration: low-end warmth, gentle compression, tiny room
    filter += ",equalizer=f=140:t=q:w=1:g=2,acompressor=threshold=-18dB:ratio=2:attack=10:release=200";
  }
  filter += ",apad=pad_dur=0.06";
  run("ffmpeg", ["-v", "error", "-y", "-i", raw, "-af", filter, "-ar", "24000", "-ac", "1", "-c:a", "pcm_s16le", out], dir);
  return out;
}

function normalizeTranscript(t) {
  const list = Array.isArray(t) ? t : t.words || (t.segments ? t.segments.flatMap((s) => s.words || []) : []);
  return list
    .map((w) => ({ text: String(w.text ?? w.word ?? "").trim(), start: Number(w.start ?? w.startTime ?? 0), end: Number(w.end ?? w.endTime ?? 0) }))
    .filter((w) => w.text);
}

// Word timings: HUSS words come from the known segment lengths; other words use the transcript
// when it matches, otherwise they are spread across the segment by word length.
function buildWords(segs, times, transcript) {
  const words = [];
  segs.forEach((seg, i) => {
    const { start, end } = times[i];
    const n = seg.words.length;
    if (seg.shout) {
      const d = (end - start) / n;
      seg.words.forEach((w, j) => words.push({ text: w, start: start + j * d, end: start + (j + 1) * d - 0.01, shout: true }));
      return;
    }
    const inside = transcript ? transcript.filter((t) => { const m = (t.start + t.end) / 2; return m >= start - 0.05 && m <= end + 0.05; }) : [];
    if (inside.length === n) {
      seg.words.forEach((w, j) => words.push({ text: w, start: inside[j].start, end: inside[j].end, shout: false }));
    } else {
      const total = seg.words.reduce((a, w) => a + w.length + 1, 0);
      const span = Math.max(0.1, end - start - 0.04);
      let t = start;
      seg.words.forEach((w) => {
        const d = (span * (w.length + 1)) / total;
        words.push({ text: w, start: t, end: t + d * 0.95, shout: false });
        t += d;
      });
    }
  });
  return words;
}

function makeReel(reel) {
  const dir = path.join("reels", reel.id);
  fs.mkdirSync(path.join(dir, "assets"), { recursive: true });
  fs.mkdirSync("out", { recursive: true });
  fs.writeFileSync(path.join(dir, "script.txt"), reel.narration + "\n");
  console.log("\n=== " + reel.id + " ===");

  const segs = splitSegments(reel.narration);
  const files = segs.map((seg, i) => makeSegmentAudio(seg, i, reel, dir));

  let t = 0;
  const times = files.map((f) => {
    const d = probe(f, "format=duration", dir);
    const span = { start: t, end: t + d };
    t += d;
    return span;
  });

  fs.writeFileSync(path.join(dir, "assets", "concat.txt"), files.map((f) => "file '" + path.basename(f) + "'").join("\n") + "\n");
  run("ffmpeg", ["-v", "error", "-y", "-f", "concat", "-safe", "0", "-i", "concat.txt", "-c", "copy", "voiceover.wav"], path.join(dir, "assets"));

  let transcript = null;
  try {
    run("npx", ["hyperframes", "transcribe", "assets/voiceover.wav", "--output", "assets/transcript.json"], dir);
    transcript = normalizeTranscript(JSON.parse(fs.readFileSync(path.join(dir, "assets", "transcript.json"), "utf8")));
  } catch (e) {
    console.log("Transcribe step failed; spreading words across each voice segment instead.");
  }

  fs.writeFileSync(path.join(dir, "assets", "words.json"), JSON.stringify(buildWords(segs, times, transcript)));
  buildHtml(reel);
  run("npx", ["hyperframes", "render", "--output", path.join("..", "..", "out", reel.id + ".mp4")], dir);
}

const only = process.argv[2];
const todo = only ? REELS.filter((r) => r.id === only) : REELS;
if (!todo.length) {
  console.error("No reel with id: " + only + ". Available: " + REELS.map((r) => r.id).join(", "));
  process.exit(1);
}

const failed = [];
for (const reel of todo) {
  try {
    makeReel(reel);
  } catch (err) {
    console.error("FAILED: " + reel.id + ": " + err.message);
    failed.push(reel.id);
  }
}
console.log(failed.length ? "\nDone with errors. Failed: " + failed.join(", ") : "\nDone. Reels are in ./out");
process.exit(failed.length ? 1 : 0);
