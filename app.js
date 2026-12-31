import { CLIP_SECONDS, FIRST, LAST, YEAR, dayNumber, daysOfMonth, fileName, formatLength, inFilm, localDay, parseFileName, zip } from './lib.js';
import { allClips, deleteClip, putClip } from './store.js';

const $ = (id) => document.getElementById(id);
const IDEAS = [
  'Jemand kocht. Film die Hände.', 'Dein Weg von heute, aus dem Fenster.', 'Wer sitzt gerade neben dir?',
  'Das Zimmer, wie es heute aussieht.', 'Ein Geräusch, das du jeden Tag hörst.', 'Bring jemanden zum Lachen und halt drauf.',
  'Der Tisch nach dem Essen.', 'Das Wetter, ohne Kommentar.', 'Etwas, das bald nicht mehr da ist.',
  'Ruf jemanden an und film dein Gesicht.', 'Deine Schuhe, unterwegs.', 'Das Letzte, was du heute siehst.',
];
const monthName = (m) => new Date(YEAR, m - 1, 1).toLocaleDateString('de-CH', { month: 'long' });
const longDate = (day) => new Date(`${day}T12:00`).toLocaleDateString('de-CH', { weekday: 'long', day: 'numeric', month: 'long' });

let clips = new Map();
let today = localDay();
let target = null; // Tag, für den gerade aufgenommen oder gewählt wird
let draft = null;
const thumbs = new Map();

let messageTimer;
function say(text) {
  $('message').textContent = text;
  clearTimeout(messageTimer);
  messageTimer = setTimeout(() => { $('message').textContent = ''; }, 6000);
}
const guard = (fn) => async (...args) => {
  try { await fn(...args); } catch (e) {
    say(e.name === 'QuotaExceededError' ? 'Der Speicher ist voll. Sichere einen Monat und lösche dort Clips.' : e.message);
  }
};

function paint(el, day) {
  const clip = clips.get(day);
  el.classList.toggle('has', Boolean(clip));
  el.style.backgroundImage = clip?.thumb ? `url(${thumbs.get(day)})` : '';
}

async function refresh() {
  clips = new Map((await allClips()).map((c) => [c.day, c]));
  thumbs.forEach((url) => URL.revokeObjectURL(url));
  thumbs.clear();
  clips.forEach((c) => c.thumb && thumbs.set(c.day, URL.createObjectURL(c.thumb)));
  render();
  const { usage } = (await navigator.storage?.estimate?.()) ?? {};
  $('usage').textContent = usage ? `Belegt: ${Math.max(1, Math.round(usage / 1e6))} MB.` : '';
}

function render() {
  today = localDay();
  const open = inFilm(today);
  const done = clips.has(today);
  const n = dayNumber(today);
  $('stats').textContent = `${clips.size} ${clips.size === 1 ? 'Clip' : 'Clips'}, Film ${formatLength([...clips.values()].reduce((s, c) => s + c.length, 0))}`;
  $('today-title').textContent = today < FIRST ? `Start am 1. Januar ${YEAR}` : today > LAST ? 'Film ab' : n === 0 ? 'Morgen geht es los' : `Tag ${n}`;
  $('today-text').textContent = today > LAST ? 'Das Jahr ist im Kasten. Setzt euch hin und drückt auf Abspielen.'
    : n === 0 && done ? 'Der Probeclip ist gespeichert. Ab morgen zählt es.'
    : n === 0 ? 'Jeden Tag 10 Sekunden, ein Jahr lang. An Silvester schaut ihr den ganzen Film. Heute kannst du schon einen Probeclip aufnehmen.'
    : done ? 'Der Clip von heute ist gespeichert. Bis morgen.'
    : `Nichts los heute? ${IDEAS[Math.max(0, n) % IDEAS.length]}`;
  $('record').hidden = $('pick').hidden = !open || done;
  $('play').disabled = clips.size === 0;
  $('today-frame').hidden = !done;
  paint($('today-frame'), today);

  $('year').replaceChildren(...Array.from({ length: 12 }, (_, i) => {
    const strip = document.createElement('div');
    strip.className = 'strip';
    const h = document.createElement('h3');
    h.textContent = monthName(i + 1);
    const frames = document.createElement('div');
    frames.className = 'frames';
    for (const day of daysOfMonth(i + 1)) {
      const b = document.createElement('button');
      b.className = 'frame';
      b.dataset.day = day;
      b.disabled = day > today && !clips.has(day);
      b.setAttribute('aria-label', `${longDate(day)}, ${clips.has(day) ? 'Clip ansehen' : 'kein Clip'}`);
      b.classList.toggle('now', day === today);
      const s = document.createElement('span');
      s.textContent = Number(day.slice(8));
      b.append(s);
      paint(b, day);
      frames.append(b);
    }
    strip.append(h, frames);
    return strip;
  }));
}

// Clips prüfen und vorbereiten

function loadVideo(video, blob) {
  if (video.src) URL.revokeObjectURL(video.src);
  return new Promise((resolve, reject) => {
    video.onloadeddata = () => resolve();
    video.onerror = () => reject(new Error('Dieser Browser kann das Video nicht abspielen. Versuch es als MP4 (H.264).'));
    video.src = URL.createObjectURL(blob);
    video.load();
  });
}
function unload(video) {
  video.pause();
  video.onerror = video.onloadeddata = video.ontimeupdate = video.onended = null;
  if (video.src) URL.revokeObjectURL(video.src);
  video.removeAttribute('src');
  video.load();
}
function seek(video, t) {
  return new Promise((resolve) => {
    const finish = () => { clearTimeout(timer); video.removeEventListener('seeked', finish); resolve(); };
    const timer = setTimeout(finish, 3000);
    video.addEventListener('seeked', finish);
    video.currentTime = t;
  });
}
// Browseraufnahmen (WebM) nennen ihre Dauer erst nach einem Sprung ans Ende.
async function duration(video) {
  if (!Number.isFinite(video.duration)) await seek(video, 1e7);
  const d = Number.isFinite(video.duration) ? video.duration : video.currentTime;
  await seek(video, 0);
  return d;
}
async function thumbnail(video, at) {
  await seek(video, at);
  const c = document.createElement('canvas');
  const scale = 360 / Math.max(video.videoWidth, video.videoHeight, 1);
  c.width = Math.max(1, Math.round(video.videoWidth * scale));
  c.height = Math.max(1, Math.round(video.videoHeight * scale));
  c.getContext('2d').drawImage(video, 0, 0, c.width, c.height);
  return new Promise((r) => { c.toBlob(r, 'image/jpeg', 0.75); });
}
async function makeClip(video, { day, blob, start, total }) {
  const length = Math.min(CLIP_SECONDS, Math.max(0, total - start));
  return { day, blob, type: blob.type || 'video/mp4', start, length, thumb: await thumbnail(video, start + length / 3) };
}

async function review(blob, day) {
  draft = { blob, day, start: 0, total: 0 };
  $('review-title').textContent = longDate(day);
  $('review-new').hidden = false;
  $('review-old').hidden = $('trim').hidden = true;
  $('save').disabled = true;
  $('save').textContent = clips.has(day) ? 'Alten Clip ersetzen' : 'Speichern';
  $('review').showModal();
  const current = draft;
  try {
    await loadVideo($('preview'), blob);
    const total = await duration($('preview'));
    if (draft !== current) return;
    draft.total = total;
    const spare = total - CLIP_SECONDS;
    $('trim').hidden = spare < 0.5;
    $('start').max = Math.max(0, spare);
    $('start').value = 0;
    $('start-out').textContent = '0:00';
    limit($('preview'), () => draft?.start ?? 0);
    $('save').disabled = false;
  } catch (e) {
    if (draft === current) { $('review').close(); throw e; }
  }
}
// Vorschau zeigt genau die 10 Sekunden, die im Film landen.
function limit(video, start) {
  video.ontimeupdate = () => {
    if (!video.paused && video.currentTime >= start() + CLIP_SECONDS) { video.pause(); video.currentTime = start(); }
  };
}
async function view(day) {
  const clip = clips.get(day);
  target = day;
  $('review-title').textContent = longDate(day);
  $('review-new').hidden = $('trim').hidden = true;
  $('review-old').hidden = false;
  $('review').showModal();
  await loadVideo($('preview'), clip.blob);
  await seek($('preview'), clip.start);
  limit($('preview'), () => clip.start);
}

$('start').oninput = () => {
  draft.start = Number($('start').value);
  $('start-out').textContent = formatLength(draft.start);
  $('preview').pause();
  $('preview').currentTime = draft.start;
};
$('save').onclick = guard(async () => {
  $('save').disabled = true;
  try {
    $('preview').pause();
    $('preview').ontimeupdate = null;
    await putClip(await makeClip($('preview'), draft));
    navigator.storage?.persist?.();
    $('review').close();
    await refresh();
    say('Gespeichert.');
  } finally { $('save').disabled = false; }
});
$('remove').onclick = guard(async () => {
  if (!confirm(`Clip vom ${longDate(target)} endgültig löschen?`)) return;
  await deleteClip(target);
  $('review').close();
  await refresh();
});
$('replace').onclick = () => { $('review').close(); choose(target); };
$('review').addEventListener('close', () => { draft = null; unload($('preview')); });

function choose(day) { target = day; $('file').value = ''; $('file').click(); }
$('pick').onclick = () => choose(today);
$('file').onchange = guard(async () => { if ($('file').files[0]) await review($('file').files[0], target); });
$('today-frame').onclick = guard(() => view(today));
$('year').onclick = guard(async (e) => {
  const day = e.target.closest('.frame')?.dataset.day;
  if (!day) return;
  if (clips.has(day)) await view(day); else choose(day);
});

// Aufnahme

let stream = null;
let recorder = null;
let facing = 'environment';
let progress = null;
const stopStream = () => { stream?.getTracks().forEach((t) => t.stop()); stream = null; };

async function startCamera() {
  stopStream();
  $('shoot').disabled = true;
  let s;
  try {
    s = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: facing, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: true,
    });
  } catch {
    $('camera').close();
    throw new Error('Kein Zugriff auf Kamera und Mikrofon. Erlaub ihn im Browser oder nimm «Video wählen».');
  }
  if (!$('camera').open) { s.getTracks().forEach((t) => t.stop()); return; }
  stream = s;
  $('viewfinder').srcObject = s;
  $('shoot').disabled = false;
}
$('record').onclick = guard(async () => {
  if (!navigator.mediaDevices || !window.MediaRecorder) throw new Error('Dieser Browser kann nicht aufnehmen. Nimm «Video wählen».');
  target = today;
  $('camera').showModal();
  await startCamera();
});
$('flip').onclick = guard(async () => { facing = facing === 'user' ? 'environment' : 'user'; await startCamera(); });
$('shoot').onclick = () => {
  if (recorder) return;
  const mimeType = ['video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm'].find((t) => MediaRecorder.isTypeSupported(t));
  const chunks = [];
  const day = target;
  const rec = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 5e6 });
  recorder = rec;
  rec.ondataavailable = (e) => chunks.push(e.data);
  rec.onstop = guard(async () => {
    const finished = recorder === rec; // sonst wurde abgebrochen
    recorder = null;
    if (!finished) return;
    $('camera').close();
    await review(new Blob(chunks, { type: rec.mimeType.split(';')[0] }), day);
  });
  rec.start();
  $('shoot').disabled = $('flip').disabled = true;
  $('shoot').textContent = 'Läuft';
  progress = $('bar').animate([{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }], CLIP_SECONDS * 1000);
  setTimeout(() => { if (rec.state === 'recording') rec.stop(); }, CLIP_SECONDS * 1000);
};
$('camera').addEventListener('close', () => {
  const rec = recorder;
  recorder = null;
  if (rec?.state === 'recording') rec.stop();
  progress?.cancel();
  stopStream();
  $('viewfinder').srcObject = null;
  $('flip').disabled = false;
  $('shoot').textContent = 'Start';
});

// Film

let showing = 0;
$('play').onclick = guard(async () => {
  const run = ++showing;
  const video = $('screen');
  $('cinema').showModal();
  for (const clip of [...clips.values()].sort((a, b) => a.day.localeCompare(b.day))) {
    try { await loadVideo(video, clip.blob); } catch { continue; }
    if (run !== showing) return;
    if (clip.start) await seek(video, clip.start);
    if (run !== showing) return;
    $('caption').textContent = longDate(clip.day);
    await new Promise((resolve) => {
      const next = () => { video.ontimeupdate = video.onended = null; $('cinema').removeEventListener('close', next); resolve(); };
      video.ontimeupdate = () => { if (video.currentTime >= clip.start + CLIP_SECONDS) next(); };
      video.onended = next;
      $('cinema').addEventListener('close', next);
      video.play().catch(next);
    });
    if (run !== showing) return;
  }
  $('cinema').close();
});
$('cinema').addEventListener('close', () => { showing++; unload($('screen')); });

document.querySelectorAll('[data-close]').forEach((b) => { b.onclick = () => b.closest('dialog').close(); });

// Sicherung

$('month').append(...Array.from({ length: 12 }, (_, i) => new Option(monthName(i + 1), i + 1)));
$('month').value = today.startsWith(`${YEAR}-`) ? Number(today.slice(5, 7)) : 1;
$('export').onclick = guard(async () => {
  const m = Number($('month').value);
  const prefix = `${YEAR}-${String(m).padStart(2, '0')}`;
  // Der Probeclip vom 31. Dezember kommt mit in den Januar.
  const chosen = [...clips.values()].filter((c) => c.day.startsWith(prefix) || (m === 1 && c.day === FIRST));
  if (!chosen.length) throw new Error(`Im ${monthName(m)} gibt es noch keine Clips.`);
  $('export').disabled = true;
  try {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(await zip(chosen.map((c) => ({ name: fileName(c), blob: c.blob }))));
    a.download = `zehn-sekunden-${prefix}.zip`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  } finally { $('export').disabled = false; }
});
$('import').onclick = () => { $('files').value = ''; $('files').click(); };
$('files').onchange = guard(async () => {
  const found = [...$('files').files].map((blob) => ({ blob, ...parseFileName(blob.name) })).filter((f) => f.day);
  if (!found.length) throw new Error('Keine passenden Videos. Die Dateinamen müssen mit dem Datum beginnen, zum Beispiel 2027-01-13.mp4.');
  const existing = found.filter((f) => clips.has(f.day)).length;
  if (existing && !confirm(`${existing} vorhandene Clips werden ersetzt. Weiter?`)) return;
  const video = document.createElement('video');
  video.muted = video.playsInline = true;
  let ok = 0;
  try {
    for (const f of found) {
      say(`Hole Clip ${ok + 1} von ${found.length} zurück.`);
      try { await loadVideo(video, f.blob); } catch { continue; }
      const total = await duration(video);
      await putClip(await makeClip(video, { ...f, start: f.start < total ? f.start : 0, total }));
      ok++;
    }
  } finally { unload(video); await refresh(); }
  say(ok === found.length ? `${ok} Clips zurückgeholt.` : `${ok} von ${found.length} Clips zurückgeholt. Der Rest lässt sich in diesem Browser nicht abspielen.`);
});

document.addEventListener('visibilitychange', () => { if (!document.hidden && localDay() !== today) render(); });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
guard(refresh)();
