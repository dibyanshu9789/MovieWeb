'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { URL } = require('url');

const {
  readConfig,
  saveConfig,
  readUserState,
  saveUserState,
  scanLibrary,
  DEFAULT_LIBRARY_DIR,
} = require('./lib/mediaLibrary');
const { subscribeClient, handleRoomAction } = require('./lib/watchParty');
const { isFfmpegAvailable, streamTranscodedMp4, extractSubtitleVtt } = require('./lib/transcoder');

const PUBLIC_DIR = path.join(__dirname, 'public');

const STATIC_MIMES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.vtt': 'text/vtt; charset=utf-8',
};

const ALLOWED_STREAM_MIMES = new Set([
  'audio-fix',
  'h264-compat',
  'video/webm',
  'video/x-matroska',
  'video/mp4',
  'application/octet-stream',
]);

let libraryCache = scanLibrary();

function refreshLibrary() {
  libraryCache = scanLibrary();
  return libraryCache;
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Range',
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, HEAD, OPTIONS',
  });
  res.end(body);
}

function readJsonBody(req, maxBytes = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

function getEpisodeById(episodeId) {
  const normalized = String(episodeId || '').toUpperCase();
  const pool = libraryCache.allItems || libraryCache.episodes || [];
  return pool.find(
    (ep) =>
      ep.id.toUpperCase() === normalized ||
      String(ep.episodeNumber) === normalized ||
      (ep.routePath && ep.routePath.toUpperCase() === normalized)
  );
}

function streamVideoFile(req, res, episode, queryMime, asDownload = false) {
  if (!episode || !episode.available || !episode.filePath) {
    sendJson(res, 404, { error: 'Episode file not found on disk.' });
    return;
  }

  let stat;
  try {
    stat = fs.statSync(episode.filePath);
  } catch (err) {
    sendJson(res, 404, { error: `Unable to access media file: ${err.message}` });
    return;
  }

  const fileSize = stat.size;
  const defaultMime =
    episode.ext === '.mp4' || episode.ext === '.m4v'
      ? 'video/mp4'
      : episode.ext === '.webm'
        ? 'video/webm'
        : 'video/x-matroska';

  const contentType =
    queryMime && ALLOWED_STREAM_MIMES.has(queryMime) ? queryMime : defaultMime;

  const baseHeaders = {
    'Accept-Ranges': 'bytes',
    'Content-Type': contentType,
    'Cache-Control': 'no-cache',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Expose-Headers': 'Content-Range, Accept-Ranges, Content-Length',
  };

  if (asDownload) {
    baseHeaders['Content-Disposition'] = `attachment; filename="${encodeURIComponent(episode.fileName)}"`;
  }

  const rangeHeader = req.headers.range;
  if (rangeHeader) {
    const match = rangeHeader.match(/bytes=(\d*)-(\d*)/);
    if (!match) {
      res.writeHead(416, { 'Content-Range': `bytes */${fileSize}` });
      res.end();
      return;
    }

    let start = match[1] ? parseInt(match[1], 10) : 0;
    let end = match[2] ? parseInt(match[2], 10) : fileSize - 1;

    if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= fileSize) {
      res.writeHead(416, { 'Content-Range': `bytes */${fileSize}` });
      res.end();
      return;
    }
    end = Math.min(end, fileSize - 1);
    const chunkSize = end - start + 1;

    res.writeHead(206, {
      ...baseHeaders,
      'Content-Range': `bytes ${start}-${end}/${fileSize}`,
      'Content-Length': chunkSize,
    });

    if (req.method === 'HEAD') {
      res.end();
      return;
    }

    const stream = fs.createReadStream(episode.filePath, {
      start,
      end,
      highWaterMark: 1024 * 512,
    });
    stream.on('error', () => {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
    res.on('close', () => stream.destroy());
    stream.pipe(res);
    return;
  }

  res.writeHead(200, {
    ...baseHeaders,
    'Content-Length': fileSize,
  });

  if (req.method === 'HEAD') {
    res.end();
    return;
  }

  const stream = fs.createReadStream(episode.filePath, {
    highWaterMark: 1024 * 512,
  });
  stream.on('error', () => {
    if (!res.headersSent) res.writeHead(500);
    res.end();
  });
  res.on('close', () => stream.destroy());
  stream.pipe(res);
}

function serveM3U(req, res, singleEpisodeId = null) {
  const host = req.headers.host || 'localhost:3000';
  const proto = 'http';
  const lines = ['#EXTM3U'];

  const list = singleEpisodeId
    ? [getEpisodeById(singleEpisodeId)].filter(Boolean)
    : libraryCache.episodes;

  if (list.length === 0) {
    sendJson(res, 404, { error: 'No matching episodes found for playlist.' });
    return;
  }

  for (const ep of list) {
    if (!ep.available) continue;
    const dur = ep.durationSeconds > 0 ? ep.durationSeconds : -1;
    lines.push(`#EXTINF:${dur},Panchayat ${ep.code} - ${ep.title} (4K HEVC DDP5.1)`);
    lines.push(`${proto}://${host}/api/stream/${ep.id}`);
  }

  const content = lines.join('\r\n') + '\r\n';
  const fileName = singleEpisodeId ? `Panchayat_${singleEpisodeId}.m3u` : 'Panchayat_Season5_All_8_Episodes.m3u';

  res.writeHead(200, {
    'Content-Type': 'audio/x-mpegurl; charset=utf-8',
    'Content-Disposition': `attachment; filename="${fileName}"`,
    'Content-Length': Buffer.byteLength(content),
  });
  res.end(content);
}

function serveStatic(req, res, pathname) {
  const safeRel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const resolved = path.resolve(PUBLIC_DIR, safeRel);
  if (!resolved.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  fs.stat(resolved, (err, stat) => {
    if (err || !stat.isFile()) {
      // Fallback to index.html for unknown non-api routes
      const fallback = path.join(PUBLIC_DIR, 'index.html');
      fs.readFile(fallback, (fbErr, data) => {
        if (fbErr) {
          res.writeHead(404);
          res.end('Not found');
          return;
        }
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(data);
      });
      return;
    }

    const ext = path.extname(resolved).toLowerCase();
    const mime = STATIC_MIMES[ext] || 'application/octet-stream';
    res.writeHead(200, {
      'Content-Type': mime,
      'Content-Length': stat.size,
      'Cache-Control': 'no-cache',
    });
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    fs.createReadStream(resolved).pipe(res);
  });
}

function getLanUrls(port) {
  const urls = [`http://localhost:${port}`];
  const interfaces = os.networkInterfaces();
  for (const name of Object.keys(interfaces)) {
    for (const info of interfaces[name] || []) {
      if (info.family === 'IPv4' && !info.internal) {
        urls.push(`http://${info.address}:${port}`);
      }
    }
  }
  return urls;
}

const server = http.createServer(async (req, res) => {
  try {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': 'Content-Type, Range',
        'Access-Control-Allow-Methods': 'GET, POST, DELETE, HEAD, OPTIONS',
      });
      res.end();
      return;
    }
    const parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const pathname = decodeURIComponent(parsedUrl.pathname);

    // Health check
    if (req.method === 'GET' && pathname === '/api/health') {
      const cfg = readConfig();
      const port = Number(process.env.PORT || cfg.port || 3000);
      sendJson(res, 200, {
        ok: true,
        series: libraryCache.series.title,
        availableEpisodes: libraryCache.series.availableEpisodes,
        totalEpisodes: libraryCache.series.totalEpisodes,
        mediaAccessible: libraryCache.mediaSource.accessible,
        ffmpegAvailable: isFfmpegAvailable(),
        urls: getLanUrls(port),
      });
      return;
    }

    // Get full library + user state
    if (req.method === 'GET' && pathname === '/api/library') {
      const userState = readUserState();
      sendJson(res, 200, {
        ...libraryCache,
        ffmpegAvailable: isFfmpegAvailable(),
        userState,
      });
      return;
    }

    // Rescan media directory
    if (req.method === 'POST' && pathname === '/api/rescan') {
      const lib = refreshLibrary();
      sendJson(res, 200, {
        ...lib,
        userState: readUserState(),
      });
      return;
    }

    // Update media directory path
    if (req.method === 'POST' && pathname === '/api/settings/media-dir') {
      const body = await readJsonBody(req);
      const nextDir = String(body.mediaDir || '').trim();
      if (!nextDir) {
        sendJson(res, 400, { error: 'Media directory path cannot be empty.' });
        return;
      }
      if (!fs.existsSync(nextDir) || !fs.statSync(nextDir).isDirectory()) {
        sendJson(res, 400, { error: `Directory does not exist: ${nextDir}` });
        return;
      }
      const cfg = readConfig();
      cfg.mediaDir = nextDir;
      if (!Array.isArray(cfg.mediaDirs)) cfg.mediaDirs = [];
      if (!cfg.mediaDirs.includes(nextDir)) cfg.mediaDirs.unshift(nextDir);
      saveConfig(cfg);
      const lib = refreshLibrary();
      sendJson(res, 200, { ok: true, ...lib, userState: readUserState() });
      return;
    }

    // Add extra media folder
    if (req.method === 'POST' && pathname === '/api/settings/add-dir') {
      const body = await readJsonBody(req);
      const addDir = String(body.dir || '').trim();
      if (!addDir || !fs.existsSync(addDir) || !fs.statSync(addDir).isDirectory()) {
        sendJson(res, 400, { error: `Directory does not exist: ${addDir || '(empty)'}` });
        return;
      }
      const cfg = readConfig();
      if (!cfg.mediaDirs.includes(addDir)) cfg.mediaDirs.push(addDir);
      saveConfig(cfg);
      const lib = refreshLibrary();
      sendJson(res, 200, { ok: true, ...lib, userState: readUserState() });
      return;
    }

    // Remove extra media folder
    if (req.method === 'POST' && pathname === '/api/settings/remove-dir') {
      const body = await readJsonBody(req);
      const remDir = String(body.dir || '').trim();
      const cfg = readConfig();
      cfg.mediaDirs = (cfg.mediaDirs || []).filter((d) => d !== remDir);
      saveConfig(cfg);
      const lib = refreshLibrary();
      sendJson(res, 200, { ok: true, ...lib, userState: readUserState() });
      return;
    }

    // Upload a movie/clip file directly into MovieWeb/library
    if (req.method === 'POST' && pathname === '/api/upload') {
      const rawName = parsedUrl.searchParams.get('filename') || `clip-${Date.now()}.mp4`;
      const safeName = path.basename(rawName).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_');
      const ext = path.extname(safeName).toLowerCase();
      if (!['.mp4', '.mkv', '.webm', '.mov', '.m4v', '.avi'].includes(ext)) {
        sendJson(res, 400, { error: 'Unsupported video extension. Use .mp4, .mkv, .webm, .mov, .m4v, or .avi.' });
        return;
      }
      fs.mkdirSync(DEFAULT_LIBRARY_DIR, { recursive: true });
      const destPath = path.join(DEFAULT_LIBRARY_DIR, safeName);
      const writeStream = fs.createWriteStream(destPath);
      req.pipe(writeStream);
      writeStream.on('finish', () => {
        const lib = refreshLibrary();
        sendJson(res, 200, { ok: true, fileName: safeName, ...lib, userState: readUserState() });
      });
      writeStream.on('error', (err) => {
        sendJson(res, 500, { error: err.message });
      });
      return;
    }

    // Update user preferences
    if (req.method === 'POST' && pathname === '/api/preferences') {
      const body = await readJsonBody(req);
      const state = readUserState();
      state.preferences = {
        ...state.preferences,
        ...(body.theme ? { theme: String(body.theme) } : {}),
        ...(typeof body.autoplayNext === 'boolean' ? { autoplayNext: body.autoplayNext } : {}),
        ...(body.preferredMime && ALLOWED_STREAM_MIMES.has(body.preferredMime)
          ? { preferredMime: body.preferredMime }
          : {}),
        ...(body.preferredQuality && ['auto', '2160p', '1080p', '720p', '480p', '360p'].includes(body.preferredQuality)
          ? { preferredQuality: body.preferredQuality }
          : {}),
      };
      saveUserState(state);
      sendJson(res, 200, { ok: true, preferences: state.preferences });
      return;
    }

    // Save playback progress
    if (req.method === 'POST' && pathname === '/api/progress') {
      const body = await readJsonBody(req);
      const episodeId = String(body.episodeId || '').toUpperCase();
      if (!episodeId) {
        sendJson(res, 400, { error: 'episodeId required' });
        return;
      }
      const currentTime = Math.max(0, Number(body.currentTime) || 0);
      const duration = Math.max(0, Number(body.duration) || 0);
      const percent = duration > 0 ? Math.min(100, Math.round((currentTime / duration) * 1000) / 10) : 0;
      const completed = Boolean(body.completed) || percent >= 93;

      const state = readUserState();
      state.progress[episodeId] = {
        currentTime,
        duration,
        percent,
        completed,
        updatedAt: new Date().toISOString(),
      };
      saveUserState(state);
      sendJson(res, 200, { ok: true, progress: state.progress });
      return;
    }

    // Clear watch history
    if (req.method === 'DELETE' && pathname === '/api/progress') {
      const state = readUserState();
      state.progress = {};
      saveUserState(state);
      sendJson(res, 200, { ok: true, progress: {} });
      return;
    }

    // Toggle watchlist
    if (req.method === 'POST' && pathname === '/api/watchlist') {
      const body = await readJsonBody(req);
      const itemId = String(body.itemId || '').toUpperCase();
      if (!itemId) {
        sendJson(res, 400, { error: 'itemId required' });
        return;
      }
      const state = readUserState();
      const idx = state.watchlist.indexOf(itemId);
      let added = false;
      if (idx >= 0) {
        state.watchlist.splice(idx, 1);
      } else {
        state.watchlist.push(itemId);
        added = true;
      }
      saveUserState(state);
      sendJson(res, 200, { ok: true, added, watchlist: state.watchlist });
      return;
    }

    // Add timestamp bookmark
    if (req.method === 'POST' && pathname === '/api/bookmarks') {
      const body = await readJsonBody(req);
      const episodeId = String(body.episodeId || '').toUpperCase();
      const note = String(body.note || '').trim().slice(0, 180);
      const tag = String(body.tag || 'Moment').trim().slice(0, 32);
      const timeSeconds = Math.max(0, Math.floor(Number(body.timeSeconds) || 0));
      if (!episodeId || !note) {
        sendJson(res, 400, { error: 'episodeId and note are required.' });
        return;
      }
      const state = readUserState();
      if (!Array.isArray(state.bookmarks[episodeId])) state.bookmarks[episodeId] = [];
      const bookmark = {
        id: Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
        timeSeconds,
        note,
        tag,
        createdAt: new Date().toISOString(),
      };
      state.bookmarks[episodeId].push(bookmark);
      state.bookmarks[episodeId].sort((a, b) => a.timeSeconds - b.timeSeconds);
      saveUserState(state);
      sendJson(res, 200, { ok: true, bookmarks: state.bookmarks });
      return;
    }

    // Delete timestamp bookmark
    const bookmarkDelMatch = pathname.match(/^\/api\/bookmarks\/([^/]+)\/([^/]+)$/);
    if (req.method === 'DELETE' && bookmarkDelMatch) {
      const epId = bookmarkDelMatch[1].toUpperCase();
      const bmId = bookmarkDelMatch[2];
      const state = readUserState();
      if (Array.isArray(state.bookmarks[epId])) {
        state.bookmarks[epId] = state.bookmarks[epId].filter((b) => b.id !== bmId);
        saveUserState(state);
      }
      sendJson(res, 200, { ok: true, bookmarks: state.bookmarks });
      return;
    }

    // Add review
    if (req.method === 'POST' && pathname === '/api/reviews') {
      const body = await readJsonBody(req);
      const author = String(body.author || 'Anonymous Viewer').trim().slice(0, 40) || 'Anonymous Viewer';
      const episodeCode = String(body.episodeCode || 'SERIES').toUpperCase();
      const rating = Math.min(5, Math.max(1, Number(body.rating) || 5));
      const mood = String(body.mood || 'Lallantop').trim().slice(0, 30);
      const text = String(body.text || '').trim().slice(0, 500);
      if (!text) {
        sendJson(res, 400, { error: 'Review text cannot be empty.' });
        return;
      }
      const state = readUserState();
      const review = {
        id: Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
        author,
        episodeCode,
        rating,
        mood,
        text,
        createdAt: new Date().toISOString(),
      };
      state.reviews.unshift(review);
      saveUserState(state);
      sendJson(res, 200, { ok: true, review, reviews: state.reviews });
      return;
    }

    // Delete review
    const reviewDelMatch = pathname.match(/^\/api\/reviews\/([^/]+)$/);
    if (req.method === 'DELETE' && reviewDelMatch) {
      const reviewId = reviewDelMatch[1];
      const state = readUserState();
      state.reviews = state.reviews.filter((r) => r.id !== reviewId);
      saveUserState(state);
      sendJson(res, 200, { ok: true, reviews: state.reviews });
      return;
    }

    // Watch Party SSE & Actions
    const partyEventsMatch = pathname.match(/^\/api\/party\/([^/]+)\/events$/);
    if (req.method === 'GET' && partyEventsMatch) {
      const roomCode = partyEventsMatch[1];
      const userName = parsedUrl.searchParams.get('name') || 'Viewer';
      const cleanup = subscribeClient(roomCode, userName, res);
      req.on('close', cleanup);
      return;
    }

    const partyActionMatch = pathname.match(/^\/api\/party\/([^/]+)\/action$/);
    if (req.method === 'POST' && partyActionMatch) {
      const body = await readJsonBody(req);
      const result = handleRoomAction(partyActionMatch[1], body);
      sendJson(res, result.ok ? 200 : 400, result);
      return;
    }

    // M3U Playlist endpoints (for VLC / PotPlayer / MPV)
    if (req.method === 'GET' && pathname === '/api/playlist.m3u') {
      serveM3U(req, res, null);
      return;
    }
    const singleM3uMatch = pathname.match(/^\/api\/playlist\/([^/]+)\.m3u$/);
    if (req.method === 'GET' && singleM3uMatch) {
      serveM3U(req, res, singleM3uMatch[1]);
      return;
    }

    // Real-time Audio-Fixed MP4 Stream (4K HEVC Copy + AAC Stereo / H.264 Compat)
    const transcodeMatch = pathname.match(/^\/api\/transcode\/([^/]+)$/);
    if ((req.method === 'GET' || req.method === 'HEAD') && transcodeMatch) {
      const ep = getEpisodeById(transcodeMatch[1]);
      if (!ep || !ep.available || !ep.filePath) {
        sendJson(res, 404, { error: 'Episode file not found on disk.' });
        return;
      }
      const t = Math.max(0, Number(parsedUrl.searchParams.get('t')) || 0);
      const mode = parsedUrl.searchParams.get('mode') === 'h264-compat' ? 'h264-compat' : 'audio-fix';
      const quality = parsedUrl.searchParams.get('quality') || '2160p';
      streamTranscodedMp4(req, res, ep.filePath, t, mode, ep.videoCodec, quality);
      return;
    }

    // Extract & serve embedded MKV subtitles as WebVTT
    const subMatch = pathname.match(/^\/api\/subtitles\/([^/]+)\/(\d+)\.vtt$/);
    if (req.method === 'GET' && subMatch) {
      const ep = getEpisodeById(subMatch[1]);
      if (!ep || !ep.available || !ep.filePath) {
        sendJson(res, 404, { error: 'Episode not found.' });
        return;
      }
      const subIdx = Math.max(0, parseInt(subMatch[2], 10) || 0);
      const vttPath = await extractSubtitleVtt(ep.id, ep.filePath, subIdx);
      const vttContent = fs.readFileSync(vttPath);
      res.writeHead(200, {
        'Content-Type': 'text/vtt; charset=utf-8',
        'Content-Length': vttContent.length,
        'Cache-Control': 'public, max-age=86400',
        'Access-Control-Allow-Origin': '*',
      });
      res.end(vttContent);
      return;
    }

    // Video Streaming (HTTP Range Requests)
    const streamMatch = pathname.match(/^\/api\/stream\/([^/]+)$/);
    if ((req.method === 'GET' || req.method === 'HEAD') && streamMatch) {
      const ep = getEpisodeById(streamMatch[1]);
      const mimeParam = parsedUrl.searchParams.get('mime');
      streamVideoFile(req, res, ep, mimeParam, false);
      return;
    }

    // Video Download
    const downloadMatch = pathname.match(/^\/api\/download\/([^/]+)$/);
    if ((req.method === 'GET' || req.method === 'HEAD') && downloadMatch) {
      const ep = getEpisodeById(downloadMatch[1]);
      streamVideoFile(req, res, ep, null, true);
      return;
    }

    // Static assets
    if (req.method === 'GET' || req.method === 'HEAD') {
      serveStatic(req, res, pathname);
      return;
    }

    sendJson(res, 404, { error: 'Not Found' });
  } catch (err) {
    if (!res.headersSent) {
      sendJson(res, 500, { error: err.message || 'Internal Server Error' });
    }
  }
});

const cfg = readConfig();
const PORT = Number(process.env.PORT || cfg.port || 3000);

server.listen(PORT, () => {
  console.log(`\n  PhuleraStream (MovieWeb) is running!`);
  console.log(`  Local:   http://localhost:${PORT}`);
  for (const u of getLanUrls(PORT).slice(1)) {
    console.log(`  Network: ${u}`);
  }
  console.log(`  Media:   ${libraryCache.mediaSource.activeDir} (${libraryCache.series.availableEpisodes}/${libraryCache.series.totalEpisodes} episodes linked)\n`);
});
