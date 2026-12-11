#!/usr/bin/env node
/**
 * make-documentary.js
 * Turns a scripted story into a vertical (9:16) documentary reel:
 *   narration (TTS) + stock footage that matches each scene + burned-in captions + optional music.
 *
 * Requirements: Node 18+, ffmpeg + ffprobe on PATH (ffmpeg must include libass for captions).
 * No npm packages needed.
 *
 * Env vars:
 *   PEXELS_API_KEY   free key from https://www.pexels.com/api/
 *   OPENAI_API_KEY   for TTS (default provider)
 *   TTS_PROVIDER     "openai" (default), "elevenlabs" (most natural), or "edge" (free; `pip install edge-tts`)
 *   ELEVENLABS_API_KEY  needed for elevenlabs
 *   TTS_VOICE        openai: onyx | ash | nova | ... ; elevenlabs: a voice ID; edge: en-US-AndrewNeural, etc.
 *
 * Usage:
 *   node make-documentary.js                 # uses the sample story below
 *   node make-documentary.js story.json      # your own story
 *   node make-documentary.js story.json out.mp4 music.mp3
 *
 * story.json format:
 *   { "title": "...", "scenes": [ { "narration": "text read aloud", "query": "pexels search words (optional)" } ] }
 */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

// ---------- config ----------
const W = 1080, H = 1920, FPS = 30;
const TTS_PROVIDER = process.env.TTS_PROVIDER || 'openai';
const TTS_VOICE = process.env.TTS_VOICE || (TTS_PROVIDER === 'edge' ? 'en-US-GuyNeural' : 'onyx');
const PEXELS_KEY = process.env.PEXELS_API_KEY;
const OPENAI_KEY = process.env.OPENAI_API_KEY;
const WORK = path.join(process.cwd(), 'work');
const TAIL = 0.35; // seconds of breathing room after each line

const TARGET_SECONDS = [40, 50]; // warn if the finished video falls outside this range

// ~120 words => roughly 45 seconds. Pattern: hook -> tension -> reveal -> payoff -> question.
const SAMPLE_STORY = {
  title: 'The Deep Ocean',
  scenes: [
    { narration: 'We know more about the surface of Mars than about the ocean right beneath our ships.', query: 'mars planet surface' },
    { narration: 'Think about that. Over eighty percent of our own ocean has never been seen by human eyes.', query: 'ocean aerial drone' },
    { narration: 'Go down just two hundred meters, and the sunlight starts to disappear.', query: 'underwater sunlight rays' },
    { narration: 'By one kilometer, it is completely dark. Crushing pressure. Near freezing water.', query: 'deep dark water' },
    { narration: 'And yet, something is alive down there. Creatures that make their own light.', query: 'jellyfish glowing dark' },
    { narration: 'Some use it to hunt. Some use it to hide. Some, to call for a mate across the endless black.', query: 'bioluminescent sea creature' },
    { narration: 'In two thousand nineteen, a submarine reached the deepest point on Earth, and found plastic waiting there.', query: 'submarine ocean dive' },
    { narration: 'Every year, scientists discover thousands of brand new species in the deep.', query: 'marine biologist ocean research' },
    { narration: 'So the next great discovery may not be on another planet. It may be right here, beneath the waves.', query: 'sunset ocean waves cinematic' },
  ],
};

// ---------- helpers ----------
const run = (cmd, args, opts = {}) => {
  const r = spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 1 << 28, ...opts });
  if (r.status !== 0) throw new Error(`${cmd} failed:\n${(r.stderr || '').slice(-1500)}`);
  return r.stdout;
};

const duration = (file) =>
  parseFloat(run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]));

const STOP = new Set('the a an and or of to in on at for with is are was were be been it its this that these those from by as we our you your they their he she his her than then so but not no can may will just more most all any about into over under past here there what when where who how'.split(' '));
function autoQuery(text) {
  const words = text.toLowerCase().replace(/[^a-z\s]/g, '').split(/\s+/).filter((w) => w.length > 3 && !STOP.has(w));
  return [...new Set(words)].sort((a, b) => b.length - a.length).slice(0, 3).join(' ') || 'nature cinematic';
}

// ---------- text to speech ----------
async function tts(text, outFile) {
  if (TTS_PROVIDER === 'edge') {
    run('edge-tts', ['--voice', TTS_VOICE, '--text', text, '--write-media', outFile]);
    return;
  }
  if (TTS_PROVIDER === 'elevenlabs') {
    // Most natural-sounding option. TTS_VOICE = an ElevenLabs voice ID.
    const key = process.env.ELEVENLABS_API_KEY;
    if (!key) throw new Error('Set ELEVENLABS_API_KEY.');
    const voiceId = process.env.TTS_VOICE || 'JBFqnCBsd6RMkjVDRZzb'; // "George"; swap for any voice ID you like
    const r = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voiceId}?output_format=mp3_44100_128`, {
      method: 'POST',
      headers: { 'xi-api-key': key, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text,
        model_id: 'eleven_multilingual_v2',
        voice_settings: { stability: 0.4, similarity_boost: 0.8, style: 0.45, use_speaker_boost: true },
      }),
    });
    if (!r.ok) throw new Error(`ElevenLabs error ${r.status}: ${await r.text()}`);
    fs.writeFileSync(outFile, Buffer.from(await r.arrayBuffer()));
    return;
  }
  if (!OPENAI_KEY) throw new Error('Set OPENAI_API_KEY (or use TTS_PROVIDER=elevenlabs / edge).');
  const res = await fetch('https://api.openai.com/v1/audio/speech', {
    method: 'POST',
    headers: { Authorization: `Bearer ${OPENAI_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: 'gpt-4o-mini-tts',
      voice: TTS_VOICE,
      input: text,
      instructions:
        'Speak like a gripping human storyteller on a Netflix documentary, not a robot. Warm, intimate, natural. ' +
        'Vary your pitch and pace, slow down on key words, add short natural pauses, build curiosity and a little wonder.',
      response_format: 'mp3',
    }),
  });
  if (!res.ok) throw new Error(`TTS error ${res.status}: ${await res.text()}`);
  fs.writeFileSync(outFile, Buffer.from(await res.arrayBuffer()));
}

// ---------- background footage that matches the scene ----------
const usedVideos = new Set();
async function fetchBackground(query, minSeconds, outFile) {
  if (!PEXELS_KEY) throw new Error('Set PEXELS_API_KEY (free at pexels.com/api).');
  const tryQueries = [query, query.split(' ').slice(0, 2).join(' '), query.split(' ')[0]];
  for (const q of tryQueries) {
    const url = `https://api.pexels.com/videos/search?query=${encodeURIComponent(q)}&orientation=portrait&size=large&per_page=20`;
    const res = await fetch(url, { headers: { Authorization: PEXELS_KEY } });
    if (!res.ok) throw new Error(`Pexels error ${res.status}`);
    const { videos = [] } = await res.json();
    // prefer clips long enough, never reuse a clip in the same video
    const pick = videos.filter((v) => !usedVideos.has(v.id)).sort((a, b) => (b.duration >= minSeconds) - (a.duration >= minSeconds))[0];
    if (!pick) continue;
    usedVideos.add(pick.id);
    // Sharpest source that doesn't need upscaling: smallest file that is >= 1920 tall, else the largest available.
    const mp4s = pick.video_files.filter((f) => f.file_type === 'video/mp4' && f.height >= f.width);
    const big = mp4s.filter((f) => f.height >= H).sort((a, b) => a.height - b.height);
    const file = big[0] || mp4s.sort((a, b) => b.height - a.height)[0];
    const dl = await fetch(file.link);
    fs.writeFileSync(outFile, Buffer.from(await dl.arrayBuffer()));
    console.log(`   bg: "${q}" -> pexels #${pick.id}`);
    return;
  }
  throw new Error(`No footage found for "${query}"`);
}

// ---------- captions (SRT) ----------
const ts = (s) => {
  const ms = Math.round(s * 1000);
  const p = (n, l = 2) => String(n).padStart(l, '0');
  return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`;
};
function buildSrt(scenes) {
  let t = 0, i = 1, out = '';
  for (const s of scenes) {
    const words = s.narration.split(/\s+/);
    const chunks = [];
    for (let k = 0; k < words.length; k += 4) chunks.push(words.slice(k, k + 4).join(' '));
    const total = words.length;
    let cursor = t;
    chunks.forEach((c) => {
      const len = (c.split(' ').length / total) * s.dur;
      out += `${i++}\n${ts(cursor)} --> ${ts(cursor + len)}\n${c.toUpperCase()}\n\n`;
      cursor += len;
    });
    t += s.dur + TAIL;
  }
  return out;
}

// ---------- main ----------
(async () => {
  const [storyArg, outArg, musicArg] = process.argv.slice(2);
  const story = storyArg ? JSON.parse(fs.readFileSync(storyArg, 'utf8')) : SAMPLE_STORY;
  const output = outArg || 'documentary.mp4';
  fs.rmSync(WORK, { recursive: true, force: true });
  fs.mkdirSync(WORK, { recursive: true });

  const clips = [];
  for (let i = 0; i < story.scenes.length; i++) {
    const sc = story.scenes[i];
    const n = String(i + 1).padStart(2, '0');
    console.log(`Scene ${n}: ${sc.narration.slice(0, 60)}...`);

    const voice = path.join(WORK, `voice${n}.mp3`);
    await tts(sc.narration, voice);
    sc.dur = duration(voice);

    const bg = path.join(WORK, `bg${n}.mp4`);
    await fetchBackground(sc.query || autoQuery(sc.narration), sc.dur + TAIL, bg);

    // loop/trim footage to voice length, crop to 9:16, gentle darken for readable captions, slow push-in
    const clip = path.join(WORK, `clip${n}.mp4`);
    const total = (sc.dur + TAIL).toFixed(3);
    const frames = Math.ceil((sc.dur + TAIL) * FPS);
    run('ffmpeg', [
      '-y', '-stream_loop', '-1', '-i', bg, '-i', voice,
      '-filter_complex',
      // scale once with lanczos (sharp), then drift the crop window slowly for subtle camera motion (no blurry zoompan)
      `[0:v]fps=${FPS},scale=${Math.round(W * 1.08)}:${Math.round(H * 1.08)}:force_original_aspect_ratio=increase:flags=lanczos,` +
        `crop=${W}:${H}:x='(iw-ow)*t/${total}':y='(ih-oh)/2',` +
        `eq=contrast=1.06:saturation=1.12:brightness=-0.05,unsharp=5:5:0.6,` +
        `fade=t=in:d=0.25,fade=t=out:st=${(total - 0.25).toFixed(2)}:d=0.25,setsar=1[v];` +
        `[1:a]apad,afade=t=out:st=${(total - 0.2).toFixed(2)}:d=0.2[a]`,
      '-map', '[v]', '-map', '[a]', '-t', total, '-frames:v', String(frames),
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-ar', '44100', '-ac', '2', clip,
    ]);
    clips.push(clip);
  }

  // concat scenes
  const list = path.join(WORK, 'list.txt');
  fs.writeFileSync(list, clips.map((c) => `file '${path.basename(c)}'`).join('\n'));
  const joined = path.join(WORK, 'joined.mp4');
  run('ffmpeg', ['-y', '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', joined]);

  // captions
  fs.writeFileSync(path.join(WORK, 'captions.srt'), buildSrt(story.scenes));
  const style = "FontName=Arial,FontSize=15,Bold=1,PrimaryColour=&H00FFFFFF,OutlineColour=&H00000000,BorderStyle=1,Outline=3,Shadow=0,Alignment=2,MarginV=380";
  const vf = `subtitles=captions.srt:force_style='${style}'`;

  // final render (+ optional ducked music)
  const args = ['-y', '-i', 'joined.mp4'];
  if (musicArg) {
    args.push('-stream_loop', '-1', '-i', path.resolve(musicArg),
      '-filter_complex', `[0:v]${vf}[v];[1:a]volume=0.12[m];[0:a][m]amix=inputs=2:duration=first:dropout_transition=2[a]`,
      '-map', '[v]', '-map', '[a]');
  } else {
    args.push('-vf', vf);
  }
  args.push('-c:v', 'libx264', '-preset', 'slow', '-crf', '16', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', path.resolve(output));
  run('ffmpeg', args, { cwd: WORK });

  const finalLen = duration(output);
  console.log(`\nDone: ${output} (${finalLen.toFixed(1)}s)`);
  if (finalLen < TARGET_SECONDS[0] || finalLen > TARGET_SECONDS[1]) {
    const words = story.scenes.reduce((n, s) => n + s.narration.split(/\s+/).length, 0);
    console.log(`Note: target is ${TARGET_SECONDS[0]}-${TARGET_SECONDS[1]}s. Your script has ${words} words; aim for ~110-125.`);
  }
})().catch((e) => {
  console.error('\nError:', e.message);
  process.exit(1);
});
