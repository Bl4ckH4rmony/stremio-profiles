const express = require('express');
const { v4: uuidv4 } = require('uuid');
const router = express.Router();
const db = require('./db');

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function resolvePoster(profile, host) {
  if (profile.avatar_type === 'image') return profile.avatar;
  return `${host}/api/profiles/${profile.id}/poster`;
}

function getLegacyManifest(profile) {
  return {
    id: `org.stremio.profiles.${profile.id}`,
    version: '1.0.0',
    name: `${profile.avatar} ${profile.name}`,
    description: `Stremio profile for ${profile.name}. Includes personal watchlist and watch history.`,
    resources: ['catalog'],
    types: ['movie', 'series'],
    catalogs: [
      {
        type: 'movie',
        id: `profile-watchlist-movie-${profile.id}`,
        name: `${profile.avatar} ${profile.name} — Watchlist`,
        extra: [{ name: 'search', isRequired: false }]
      },
      {
        type: 'series',
        id: `profile-watchlist-series-${profile.id}`,
        name: `${profile.avatar} ${profile.name} — Watchlist`,
        extra: [{ name: 'search', isRequired: false }]
      },
      {
        type: 'movie',
        id: `profile-history-movie-${profile.id}`,
        name: `${profile.avatar} ${profile.name} — History`,
        extra: [{ name: 'search', isRequired: false }]
      },
      {
        type: 'series',
        id: `profile-history-series-${profile.id}`,
        name: `${profile.avatar} ${profile.name} — History`,
        extra: [{ name: 'search', isRequired: false }]
      }
    ],
    behaviorHints: { configurable: true, configurationRequired: false }
  };
}

function getSessionManifest(session, host) {
  const activeProfile = session.active_profile_id
    ? db.prepare('SELECT * FROM profiles WHERE id = ?').get(session.active_profile_id)
    : null;

  const prefix = activeProfile ? `${activeProfile.avatar} ${activeProfile.name} — ` : 'Select a profile — ';
  const suffix = activeProfile ? '' : ' (tap Profiles first)';

  return {
    id: 'org.stremio.profiles',
    version: '1.0.0',
    name: 'Stremio Profiles',
    description: 'Multi-profile manager — pick a profile, then browse their watchlist and history.',
    resources: ['catalog', 'meta'],
    types: ['channel', 'movie', 'series'],
    catalogs: [
      { type: 'channel', id: 'profiles', name: 'Profiles' },
      {
        type: 'movie',
        id: 'watchlist',
        name: `${prefix}Watchlist${suffix}`,
        extra: [{ name: 'search', isRequired: false }]
      },
      {
        type: 'series',
        id: 'watchlist',
        name: `${prefix}Watchlist${suffix}`,
        extra: [{ name: 'search', isRequired: false }]
      },
      {
        type: 'movie',
        id: 'history',
        name: `${prefix}History${suffix}`,
        extra: [{ name: 'search', isRequired: false }]
      },
      {
        type: 'series',
        id: 'history',
        name: `${prefix}History${suffix}`,
        extra: [{ name: 'search', isRequired: false }]
      }
    ],
    behaviorHints: { configurable: true, configurationRequired: true }
  };
}

function getSession(token) {
  return db.prepare('SELECT * FROM sessions WHERE token = ?').get(token);
}

function getProfile(token) {
  return db.prepare('SELECT * FROM profiles WHERE id = ?').get(token);
}

function resolveTokenMode(token) {
  const session = getSession(token);
  if (session) return { mode: 'session', session };
  const profile = getProfile(token);
  if (profile) return { mode: 'legacy', profile };
  return { mode: 'unknown' };
}

function getProfilesCatalog(host) {
  const profiles = db.prepare('SELECT * FROM profiles ORDER BY created_at ASC').all();
  return profiles.map(p => ({
    id: `profile:${p.id}`,
    type: 'channel',
    name: p.name,
    poster: resolvePoster(p, host),
    posterShape: 'square'
  }));
}

function getWatchlistMetas(profileId, type, search) {
  const stmt = search
    ? db.prepare('SELECT * FROM watchlist WHERE profile_id = ? AND type = ? AND lower(name) LIKE ? ORDER BY added_at DESC')
    : db.prepare('SELECT * FROM watchlist WHERE profile_id = ? AND type = ? ORDER BY added_at DESC');
  const rows = search ? stmt.all(profileId, type, search) : stmt.all(profileId, type);
  return rows.map(r => ({
    id: r.item_id,
    type: r.type,
    name: r.name || r.item_id,
    poster: r.poster || null
  }));
}

function getHistoryMetas(profileId, type, search) {
  const stmt = search
    ? db.prepare('SELECT * FROM watch_history WHERE profile_id = ? AND type = ? AND lower(name) LIKE ? ORDER BY watched_at DESC')
    : db.prepare('SELECT * FROM watch_history WHERE profile_id = ? AND type = ? ORDER BY watched_at DESC');
  const rows = search ? stmt.all(profileId, type, search) : stmt.all(profileId, type);
  return rows.map(r => ({
    id: r.item_id,
    type: r.type,
    name: r.name || r.item_id,
    poster: r.poster || null
  }));
}

function handleLegacyCatalog(profileId, type, id, search) {
  let rows = [];
  if (id.startsWith('profile-watchlist')) {
    const stmt = search
      ? db.prepare('SELECT * FROM watchlist WHERE profile_id = ? AND type = ? AND lower(name) LIKE ? ORDER BY added_at DESC')
      : db.prepare('SELECT * FROM watchlist WHERE profile_id = ? AND type = ? ORDER BY added_at DESC');
    rows = search ? stmt.all(profileId, type, search) : stmt.all(profileId, type);
  } else if (id.startsWith('profile-history')) {
    const stmt = search
      ? db.prepare('SELECT * FROM watch_history WHERE profile_id = ? AND type = ? AND lower(name) LIKE ? ORDER BY watched_at DESC')
      : db.prepare('SELECT * FROM watch_history WHERE profile_id = ? AND type = ? ORDER BY watched_at DESC');
    rows = search ? stmt.all(profileId, type, search) : stmt.all(profileId, type);
  }
  return rows.map(r => ({
    id: r.item_id,
    type: r.type,
    name: r.name || r.item_id,
    poster: r.poster || null
  }));
}

// ── Configure page ────────────────────────────────────────────────────────────

router.get('/configure', (req, res) => {
  const host = `${req.protocol}://${req.get('host')}`;
  const profiles = db.prepare('SELECT id, name, avatar, avatar_type FROM profiles ORDER BY created_at ASC').all();

  const profileCards = profiles.map(p => {
    const avatar = p.avatar_type === 'image'
      ? `<img src="${p.avatar}" alt="">`
      : `<span>${p.avatar}</span>`;
    return `<button type="button" class="profile-card" data-id="${p.id}" onclick="selectProfile('${p.id}', this)">
      <div class="avatar">${avatar}</div>
      <div class="name">${escapeHtml(p.name)}</div>
    </button>`;
  }).join('');

  res.type('html').send(`<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Install Stremio Profiles</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    background: #0f0f13; color: #e8e8f0;
    font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
    min-height: 100vh; padding: 32px 20px 48px;
    display: flex; flex-direction: column; align-items: center;
  }
  h1 { font-size: 1.5rem; margin-bottom: 8px; }
  h1 span { color: #7c5cfc; }
  p { color: #7a7a9a; font-size: 0.9rem; margin-bottom: 28px; text-align: center; max-width: 400px; }
  .profiles { display: flex; flex-wrap: wrap; gap: 16px; justify-content: center; margin-bottom: 28px; }
  .profile-card {
    background: #1a1a24; border: 2px solid #2e2e3e; border-radius: 14px;
    padding: 16px; width: 110px; cursor: pointer; transition: all 0.2s;
    display: flex; flex-direction: column; align-items: center; gap: 8px;
  }
  .profile-card:hover, .profile-card.selected { border-color: #7c5cfc; background: rgba(124,92,252,0.1); }
  .avatar {
    width: 64px; height: 64px; border-radius: 12px; background: #22222f;
    display: flex; align-items: center; justify-content: center; font-size: 2rem; overflow: hidden;
  }
  .avatar img { width: 100%; height: 100%; object-fit: cover; }
  .name { font-size: 0.85rem; font-weight: 600; text-align: center; }
  .install-btn {
    background: linear-gradient(135deg, #7c5cfc, #5c3dd8); color: #fff;
    border: none; border-radius: 12px; padding: 14px 32px; font-size: 1rem;
    font-weight: 600; cursor: pointer; text-decoration: none; display: inline-block;
    opacity: 0.5; pointer-events: none; transition: opacity 0.2s;
  }
  .install-btn.ready { opacity: 1; pointer-events: all; }
  .install-btn:hover { opacity: 0.85; }
  .hint { color: #7a7a9a; font-size: 0.78rem; margin-top: 16px; text-align: center; max-width: 360px; }
  .empty { color: #7a7a9a; text-align: center; padding: 40px 20px; }
</style>
</head>
<body>
  <h1>Stremio <span>Profiles</span></h1>
  <p>Choose who is watching, then install the addon in Stremio. You can switch profiles anytime from the Profiles catalog.</p>
  ${profiles.length === 0
    ? '<div class="empty">No profiles yet. Create one in the web admin first.</div>'
    : `<div class="profiles">${profileCards}</div>
       <a id="installBtn" class="install-btn" href="#">Install in Stremio</a>
       <div class="hint">Opens Stremio to install the addon. Switch profiles later from the Profiles row in Discover.</div>`
  }
<script>
  let selectedId = null;
  let sessionToken = null;

  function selectProfile(id, el) {
    selectedId = id;
    document.querySelectorAll('.profile-card').forEach(c => c.classList.remove('selected'));
    el.classList.add('selected');
    createSession();
  }

  async function createSession() {
    const res = await fetch('/addon/configure/session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ profile_id: selectedId })
    });
    const data = await res.json();
    sessionToken = data.token;
    const manifestUrl = '${host}/addon/' + sessionToken + '/manifest.json';
    const btn = document.getElementById('installBtn');
    btn.href = 'stremio://' + manifestUrl.replace(/^https?:\\/\\//, '');
    btn.classList.add('ready');
  }
</script>
</body>
</html>`);
});

router.post('/configure/session', (req, res) => {
  const token = uuidv4().replace(/-/g, '');
  const profileId = req.body.profile_id || null;
  if (profileId) {
    const profile = db.prepare('SELECT id FROM profiles WHERE id = ?').get(profileId);
    if (!profile) return res.status(400).json({ error: 'Profile not found' });
  }
  db.prepare('INSERT INTO sessions (token, active_profile_id) VALUES (?, ?)').run(token, profileId);
  res.json({ token });
});

// ── Manifest ──────────────────────────────────────────────────────────────────

router.get('/:token/manifest.json', (req, res) => {
  const { token } = req.params;
  const resolved = resolveTokenMode(token);

  if (resolved.mode === 'session') {
    return res.json(getSessionManifest(resolved.session, `${req.protocol}://${req.get('host')}`));
  }
  if (resolved.mode === 'legacy') {
    return res.json(getLegacyManifest(resolved.profile));
  }
  return res.status(404).json({ error: 'Not found' });
});

// ── Catalog ───────────────────────────────────────────────────────────────────

router.get('/:token/catalog/:type/:id/:extra?.json', (req, res) => {
  const { token, type, id } = req.params;
  const host = `${req.protocol}://${req.get('host')}`;
  const extra = req.params.extra ? JSON.parse(decodeURIComponent(req.params.extra)) : {};
  const search = extra.search ? `%${extra.search.toLowerCase()}%` : null;

  const resolved = resolveTokenMode(token);
  if (resolved.mode === 'unknown') return res.json({ metas: [] });

  if (resolved.mode === 'legacy') {
    const metas = handleLegacyCatalog(token, type, id, search);
    return res.json({ metas });
  }

  // Session mode
  if (id === 'profiles' && type === 'channel') {
    return res.json({ metas: getProfilesCatalog(host) });
  }

  const profileId = resolved.session.active_profile_id;
  if (!profileId) return res.json({ metas: [] });

  if (id === 'watchlist') {
    return res.json({ metas: getWatchlistMetas(profileId, type, search) });
  }
  if (id === 'history') {
    return res.json({ metas: getHistoryMetas(profileId, type, search) });
  }

  res.json({ metas: [] });
});

// ── Meta (profile switch) ─────────────────────────────────────────────────────

router.get('/:token/meta/:type/:id.json', (req, res) => {
  const { token, type, id } = req.params;
  const host = `${req.protocol}://${req.get('host')}`;

  const session = getSession(token);
  if (!session) return res.json({ meta: {} });

  if (type !== 'channel' || !id.startsWith('profile:')) {
    return res.json({ meta: {} });
  }

  const profileId = id.slice('profile:'.length);
  const profile = db.prepare('SELECT * FROM profiles WHERE id = ?').get(profileId);
  if (!profile) return res.json({ meta: {} });

  db.prepare('UPDATE sessions SET active_profile_id = ? WHERE token = ?').run(profileId, token);

  const label = profile.avatar_type === 'emoji' ? `${profile.avatar} ${profile.name}` : profile.name;

  res.json({
    meta: {
      id,
      type: 'channel',
      name: label,
      description: `Active profile switched to ${profile.name}. Go back to Discover to see their watchlist and history.`,
      poster: resolvePoster(profile, host),
      posterShape: 'square'
    }
  });
});

module.exports = router;
module.exports.resolvePoster = resolvePoster;
module.exports.getLegacyManifest = getLegacyManifest;
