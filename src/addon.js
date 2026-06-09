const express = require('express');
const router = express.Router();
const db = require('./db');

function getManifest(profile, host) {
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

// Manifest
router.get('/:profileId/manifest.json', (req, res) => {
  const profile = db.prepare('SELECT * FROM profiles WHERE id = ?').get(req.params.profileId);
  if (!profile) return res.status(404).json({ error: 'Profile not found' });
  const host = `${req.protocol}://${req.get('host')}`;
  res.json(getManifest(profile, host));
});

// Catalog
router.get('/:profileId/catalog/:type/:id/:extra?.json', (req, res) => {
  const { profileId, type, id } = req.params;
  const profile = db.prepare('SELECT * FROM profiles WHERE id = ?').get(profileId);
  if (!profile) return res.json({ metas: [] });

  const extra = req.params.extra ? JSON.parse(decodeURIComponent(req.params.extra)) : {};
  const search = extra.search ? `%${extra.search.toLowerCase()}%` : null;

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

  const metas = rows.map(r => ({
    id: r.item_id,
    type: r.type,
    name: r.name || r.item_id,
    poster: r.poster || null
  }));

  res.json({ metas });
});

module.exports = router;
module.exports.getManifest = getManifest;
