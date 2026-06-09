const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const { v4: uuidv4 } = require('uuid');
const multer = require('multer');

const db = require('./db');
const addonRouter = require('./addon');
const { getBaseUrl } = require('./url');

const app = express();
const PORT = process.env.PORT || 7000;

app.set('trust proxy', 1);

// ── Uploads ──────────────────────────────────────────────────────────────────
const UPLOAD_DIR = process.env.UPLOAD_DIR || path.join(__dirname, '..', 'data', 'uploads');
if (!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, UPLOAD_DIR),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname) || '.jpg';
    cb(null, `${uuidv4()}${ext}`);
  }
});
const upload = multer({
  storage,
  limits: { fileSize: 2 * 1024 * 1024 }, // 2MB
  fileFilter: (req, file, cb) => {
    if (file.mimetype.startsWith('image/')) cb(null, true);
    else cb(new Error('Images only'));
  }
});

app.use(cors());
app.use(express.json());
app.use('/uploads', express.static(UPLOAD_DIR));
app.use('/addon', addonRouter);
app.use(express.static(path.join(__dirname, '..', 'public')));

// ── Profile API ───────────────────────────────────────────────────────────────

// List all profiles (no PINs returned)
app.get('/api/profiles', (req, res) => {
  const profiles = db.prepare('SELECT id, name, avatar, avatar_type, created_at, CASE WHEN pin IS NOT NULL THEN 1 ELSE 0 END as has_pin FROM profiles ORDER BY created_at ASC').all();
  res.json(profiles);
});

// Create profile
app.post('/api/profiles', (req, res) => {
  const { name, avatar, avatar_type, pin } = req.body;
  if (!name || !avatar) return res.status(400).json({ error: 'Name and avatar required' });

  const id = uuidv4().replace(/-/g, '').substring(0, 16);
  const hashedPin = pin ? pin.trim() : null; // Keep simple, no bcrypt needed for this use case

  db.prepare('INSERT INTO profiles (id, name, avatar, avatar_type, pin) VALUES (?, ?, ?, ?, ?)')
    .run(id, name.trim(), avatar, avatar_type || 'emoji', hashedPin);

  res.json({ id, name: name.trim(), avatar, avatar_type: avatar_type || 'emoji', has_pin: !!hashedPin });
});

// Upload avatar image
app.post('/api/profiles/upload-avatar', upload.single('avatar'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No file uploaded' });
  const host = getBaseUrl(req);
  res.json({ url: `${host}/uploads/${req.file.filename}` });
});

// Verify PIN
app.post('/api/profiles/:id/verify-pin', (req, res) => {
  const profile = db.prepare('SELECT pin FROM profiles WHERE id = ?').get(req.params.id);
  if (!profile) return res.status(404).json({ error: 'Not found' });
  if (!profile.pin) return res.json({ ok: true });
  res.json({ ok: profile.pin === req.body.pin });
});

// Update profile
app.put('/api/profiles/:id', (req, res) => {
  const { name, avatar, avatar_type, pin, current_pin } = req.body;
  const profile = db.prepare('SELECT * FROM profiles WHERE id = ?').get(req.params.id);
  if (!profile) return res.status(404).json({ error: 'Not found' });

  // Verify current PIN if profile has one
  if (profile.pin && profile.pin !== current_pin) {
    return res.status(403).json({ error: 'Wrong PIN' });
  }

  db.prepare('UPDATE profiles SET name = ?, avatar = ?, avatar_type = ?, pin = ? WHERE id = ?')
    .run(
      name || profile.name,
      avatar || profile.avatar,
      avatar_type || profile.avatar_type,
      pin !== undefined ? (pin || null) : profile.pin,
      req.params.id
    );

  res.json({ ok: true });
});

// Delete profile
app.delete('/api/profiles/:id', (req, res) => {
  const { pin } = req.body;
  const profile = db.prepare('SELECT * FROM profiles WHERE id = ?').get(req.params.id);
  if (!profile) return res.status(404).json({ error: 'Not found' });
  if (profile.pin && profile.pin !== pin) return res.status(403).json({ error: 'Wrong PIN' });

  db.prepare('DELETE FROM profiles WHERE id = ?').run(req.params.id);
  db.prepare('DELETE FROM watchlist WHERE profile_id = ?').run(req.params.id);
  db.prepare('DELETE FROM watch_history WHERE profile_id = ?').run(req.params.id);

  res.json({ ok: true });
});

// ── Watchlist API ─────────────────────────────────────────────────────────────

app.get('/api/profiles/:id/watchlist', (req, res) => {
  const items = db.prepare('SELECT * FROM watchlist WHERE profile_id = ? ORDER BY added_at DESC').all(req.params.id);
  res.json(items);
});

app.post('/api/profiles/:id/watchlist', (req, res) => {
  const { item_id, type, name, poster } = req.body;
  if (!item_id || !type) return res.status(400).json({ error: 'item_id and type required' });
  db.prepare('INSERT OR REPLACE INTO watchlist (profile_id, item_id, type, name, poster) VALUES (?, ?, ?, ?, ?)')
    .run(req.params.id, item_id, type, name || null, poster || null);
  res.json({ ok: true });
});

app.delete('/api/profiles/:id/watchlist/:itemId', (req, res) => {
  db.prepare('DELETE FROM watchlist WHERE profile_id = ? AND item_id = ?').run(req.params.id, req.params.itemId);
  res.json({ ok: true });
});

// ── Watch History API ─────────────────────────────────────────────────────────

app.get('/api/profiles/:id/history', (req, res) => {
  const items = db.prepare('SELECT * FROM watch_history WHERE profile_id = ? ORDER BY watched_at DESC').all(req.params.id);
  res.json(items);
});

app.post('/api/profiles/:id/history', (req, res) => {
  const { item_id, type, name, poster, video_id, progress, duration } = req.body;
  if (!item_id || !type) return res.status(400).json({ error: 'item_id and type required' });
  db.prepare(`INSERT OR REPLACE INTO watch_history 
    (profile_id, item_id, type, name, poster, video_id, progress, duration, watched_at) 
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, strftime('%s','now'))`)
    .run(req.params.id, item_id, type, name || null, poster || null, video_id || null, progress || 0, duration || 0);
  res.json({ ok: true });
});

// ── Profile poster (emoji avatars for Stremio catalog) ──────────────────────
app.get('/api/profiles/:id/poster', (req, res) => {
  const profile = db.prepare('SELECT avatar, avatar_type FROM profiles WHERE id = ?').get(req.params.id);
  if (!profile) return res.status(404).send('Not found');
  if (profile.avatar_type === 'image') return res.redirect(profile.avatar);

  const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
  <rect width="512" height="512" rx="64" fill="#1a1a24"/>
  <text x="256" y="280" font-size="220" text-anchor="middle" dominant-baseline="middle">${profile.avatar}</text>
</svg>`;
  res.type('image/svg+xml').send(svg);
});

// ── Addon install manifest (one-click copy from admin) ───────────────────────
app.post('/api/install-manifest', (req, res) => {
  const profiles = db.prepare('SELECT id FROM profiles ORDER BY created_at ASC').all();
  if (!profiles.length) return res.status(400).json({ error: 'No profiles yet' });

  const token = uuidv4().replace(/-/g, '');
  const profileId = req.body.profile_id || profiles[0].id;
  const profile = db.prepare('SELECT id FROM profiles WHERE id = ?').get(profileId);
  if (!profile) return res.status(400).json({ error: 'Profile not found' });

  db.prepare('INSERT INTO sessions (token, active_profile_id) VALUES (?, ?)').run(token, profileId);
  const host = getBaseUrl(req);
  res.json({ url: `${host}/addon/${token}/manifest.json` });
});

// ── Health ────────────────────────────────────────────────────────────────────
app.get('/api/health', (req, res) => {
  const count = db.prepare('SELECT COUNT(*) as c FROM profiles').get();
  res.json({ ok: true, profiles: count.c });
});

app.listen(PORT, () => console.log(`Stremio Profiles running on port ${PORT}`));
