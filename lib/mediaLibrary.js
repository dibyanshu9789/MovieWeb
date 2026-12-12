'use strict';

const fs = require('fs');
const path = require('path');
const { parseMkvMetadata } = require('./mkvParser');
const { probeMediaSync } = require('./transcoder');
const { SERIES_META, EPISODE_CATALOG } = require('../data/catalog');

const ROOT_DIR = path.resolve(__dirname, '..');
const CONFIG_PATH = path.join(ROOT_DIR, 'config.json');
const STATE_PATH = path.join(ROOT_DIR, 'data', 'userState.json');
const DEFAULT_LIBRARY_DIR = path.join(ROOT_DIR, 'library');

const VIDEO_EXTENSIONS = new Set(['.mkv', '.mp4', '.webm', '.mov', '.m4v', '.avi']);

const DEFAULT_STATE = {
  progress: {},
  watchlist: [],
  bookmarks: {},
  reviews: [],
  preferences: {
    theme: 'cinema-dark',
    autoplayNext: true,
    preferredMime: 'audio-fix',
  },
};

const mediaMetaCache = new Map();

function slugify(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'untitled';
}

function cleanDisplayTitle(fileNameOrFolder) {
  const base = fileNameOrFolder.replace(/\.[^.]+$/, '');
  return base
    .replace(/\.(4K|2160p|1080p|720p|480p|SDR|HDR10?|AMZN|NF|WEB-DL|WEBRip|BluRay|HEVC|x265|x264|H\.?264|DDP5\.1|DD\+5\.1|AAC|Hindi|English).*$/i, '')
    .replace(/[._-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim() || base;
}

function formatBytes(bytes) {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const val = bytes / Math.pow(1024, i);
  return `${val.toFixed(i >= 3 ? 2 : 1)} ${units[i]}`;
}

function formatDuration(seconds) {
  if (!seconds || seconds <= 0) return '00:00';
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  const secs = Math.floor(seconds % 60);
  const pad = (n) => String(n).padStart(2, '0');
  return hrs > 0 ? `${hrs}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
}

function readConfig() {
  try {
    const raw = fs.readFileSync(CONFIG_PATH, 'utf8');
    const cfg = JSON.parse(raw);
    const dirs = Array.isArray(cfg.mediaDirs) ? [...cfg.mediaDirs] : [];
    if (cfg.mediaDir && !dirs.includes(cfg.mediaDir)) dirs.unshift(cfg.mediaDir);
    if (!dirs.includes(DEFAULT_LIBRARY_DIR)) dirs.push(DEFAULT_LIBRARY_DIR);
    return {
      port: cfg.port || 3000,
      mediaDir: cfg.mediaDir || dirs[0],
      mediaDirs: [...new Set(dirs.filter(Boolean))],
      seriesTitle: cfg.seriesTitle || 'Panchayat',
      seasonNumber: cfg.seasonNumber || 5,
      releaseYear: cfg.releaseYear || 2026,
    };
  } catch {
    return {
      port: 3000,
      mediaDir: 'C:\\Users\\dibya\\OneDrive\\Desktop\\Panchayat',
      mediaDirs: ['C:\\Users\\dibya\\OneDrive\\Desktop\\Panchayat', DEFAULT_LIBRARY_DIR],
      seriesTitle: 'Panchayat',
      seasonNumber: 5,
      releaseYear: 2026,
    };
  }
}

function saveConfig(nextConfig) {
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(nextConfig, null, 2), 'utf8');
}

function readUserState() {
  try {
    const raw = fs.readFileSync(STATE_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    return {
      ...DEFAULT_STATE,
      ...parsed,
      preferences: { ...DEFAULT_STATE.preferences, ...(parsed.preferences || {}) },
    };
  } catch {
    return JSON.parse(JSON.stringify(DEFAULT_STATE));
  }
}

function saveUserState(state) {
  fs.mkdirSync(path.dirname(STATE_PATH), { recursive: true });
  fs.writeFileSync(STATE_PATH, JSON.stringify(state, null, 2), 'utf8');
}

function parseFilenameTags(fileName) {
  const sMatch = fileName.match(/S(\d{1,2})E(\d{1,2})/i);
  const eMatch = !sMatch ? fileName.match(/(?:EP?|Episode)[._\s-]*(\d{1,2})/i) : null;

  const seasonNumber = sMatch ? parseInt(sMatch[1], 10) : null;
  const episodeNumber = sMatch
    ? parseInt(sMatch[2], 10)
    : eMatch
      ? parseInt(eMatch[1], 10)
      : null;

  const tags = [];
  if (/2160p|4K/i.test(fileName)) tags.push('4K 2160p');
  else if (/1080p/i.test(fileName)) tags.push('1080p FHD');
  else if (/720p/i.test(fileName)) tags.push('720p HD');
  if (/SDR/i.test(fileName)) tags.push('SDR');
  if (/HDR/i.test(fileName)) tags.push('HDR10');
  if (/AMZN/i.test(fileName)) tags.push('AMZN WEB-DL');
  if (/DDP\s*5\.1|DD\+5\.1/i.test(fileName)) tags.push('DDP 5.1');
  if (/HEVC|x265/i.test(fileName)) tags.push('HEVC x265');
  else if (/x264|H\.?264|AVC/i.test(fileName)) tags.push('H.264');
  if (/Hindi/i.test(fileName)) tags.push('Hindi');

  return { seasonNumber, episodeNumber, tags, isEpisodic: Boolean(sMatch || eMatch) };
}

function getCachedMediaMetadata(filePath, stat) {
  const cacheKey = `${filePath}:${stat.size}:${stat.mtimeMs}`;
  if (mediaMetaCache.has(cacheKey)) return mediaMetaCache.get(cacheKey);

  const ext = path.extname(filePath).toLowerCase();
  let meta = ext === '.mkv' || ext === '.webm'
    ? parseMkvMetadata(filePath)
    : probeMediaSync(filePath);

  if (!meta.parsed && (ext === '.mkv' || ext === '.webm')) {
    meta = probeMediaSync(filePath);
  }
  mediaMetaCache.set(cacheKey, meta);
  return meta;
}

function needsTranscodeAudio(ext, audioTracks) {
  if (ext === '.mkv' || ext === '.avi') return true;
  return (audioTracks || []).some((a) => /EAC3|AC3|DTS|TRUEHD/i.test(a.codec || ''));
}

function buildGenericItemRecord(fileInfo, overrides = {}) {
  const { fileName, fullPath, ext, sizeBytes, sizeFormatted, modifiedAt, parsedTags, mkv } = fileInfo;
  const durationSeconds = mkv?.durationSeconds || 0;
  const videoTrack = mkv?.tracks?.find((t) => t.type === 'video') || null;
  const audioTracks = mkv?.tracks?.filter((t) => t.type === 'audio') || [];
  const subtitleTracks = mkv?.tracks?.filter((t) => t.type === 'subtitle') || [];

  const id = overrides.id;
  const encodedId = encodeURIComponent(id);
  const resText = videoTrack?.width ? `${videoTrack.width}×${videoTrack.height}` : (parsedTags.tags.includes('4K 2160p') ? '3840×2160' : 'HD Video');
  const codecText = videoTrack?.codec || (parsedTags.tags.includes('HEVC x265') ? 'HEVC' : ext.replace('.', '').toUpperCase());

  return {
    id,
    code: overrides.code || 'CLIP',
    titleId: overrides.titleId,
    titleName: overrides.titleName,
    seasonNumber: overrides.seasonNumber || 1,
    episodeNumber: overrides.episodeNumber || 1,
    title: overrides.title || cleanDisplayTitle(fileName),
    hindiTitle: overrides.hindiTitle || '',
    mood: overrides.mood || 'Local Video • Ready to Stream',
    rating: overrides.rating || 8.8,
    motif: overrides.motif || 'twilight-stars',
    palette: overrides.palette || ['#38bdf8', '#1e293b', '#090b0e'],
    previewQuote: overrides.previewQuote || `“Streaming directly from ${path.basename(path.dirname(fullPath))}.”`,
    synopsis: overrides.synopsis || `Local video file: ${fileName}`,
    highlights: overrides.highlights || parsedTags.tags,
    routePath: overrides.routePath,
    available: true,
    fileName,
    filePath: fullPath,
    ext,
    sizeBytes,
    sizeFormatted,
    modifiedAt,
    durationSeconds,
    durationFormatted: durationSeconds ? formatDuration(durationSeconds) : 'Live Stream',
    tags: parsedTags.tags.length ? parsedTags.tags : [ext.replace('.', '').toUpperCase()],
    resolution: resText,
    videoCodec: codecText,
    audioTracks,
    subtitleTracks,
    chapters: mkv?.chapters || [],
    needsAudioFix: needsTranscodeAudio(ext, audioTracks),
    streamUrl: `/api/stream/${encodedId}`,
    transcodeUrl: `/api/transcode/${encodedId}`,
    downloadUrl: `/api/download/${encodedId}`,
    m3uUrl: `/api/playlist/${encodedId}.m3u`,
  };
}

function inspectVideoFile(fullPath, fileName) {
  const stat = fs.statSync(fullPath);
  const ext = path.extname(fileName).toLowerCase();
  const parsedTags = parseFilenameTags(fileName);
  const mkv = getCachedMediaMetadata(fullPath, stat);
  return {
    fileName,
    fullPath,
    ext,
    sizeBytes: stat.size,
    sizeFormatted: formatBytes(stat.size),
    modifiedAt: stat.mtime.toISOString(),
    parsedTags,
    mkv,
  };
}

function scanLibrary() {
  const config = readConfig();
  const envMediaDir = process.env.MOVIEWEB_MEDIA_DIR;
  const rawDirs = envMediaDir ? [envMediaDir, DEFAULT_LIBRARY_DIR] : config.mediaDirs;
  const uniqueDirs = [...new Set(rawDirs.filter(Boolean))];

  // Ensure default MovieWeb/library exists
  try {
    fs.mkdirSync(DEFAULT_LIBRARY_DIR, { recursive: true });
  } catch {
    // ignore
  }

  const directoryStatuses = [];
  const allTitles = [];
  const allPlayableItems = [];
  const usedIds = new Set();

  const claimId = (candidate) => {
    let id = candidate;
    let i = 2;
    while (usedIds.has(id.toUpperCase())) {
      id = `${candidate}-${i++}`;
    }
    usedIds.add(id.toUpperCase());
    return id;
  };

  let panchayatHandled = false;

  const processFolder = (dirPath, isRoot = true) => {
    let accessible = false;
    let error = null;
    try {
      accessible = fs.existsSync(dirPath) && fs.statSync(dirPath).isDirectory();
      if (!accessible) error = `Folder not found: ${dirPath}`;
    } catch (err) {
      error = err.message;
    }

    if (isRoot) {
      directoryStatuses.push({ path: dirPath, accessible, error });
    }
    if (!accessible) return;

    const entries = fs.readdirSync(dirPath, { withFileTypes: true });
    const videoFiles = [];
    const subDirs = [];

    for (const entry of entries) {
      if (entry.isDirectory()) {
        subDirs.push(path.join(dirPath, entry.name));
      } else if (entry.isFile()) {
        const ext = path.extname(entry.name).toLowerCase();
        if (VIDEO_EXTENSIONS.has(ext)) {
          videoFiles.push(inspectVideoFile(path.join(dirPath, entry.name), entry.name));
        }
      }
    }

    const folderBase = path.basename(dirPath);
    const isPanchayatDir =
      /panchayat/i.test(folderBase) ||
      videoFiles.some((f) => /panchayat\.s05/i.test(f.fileName));

    if (isPanchayatDir && !panchayatHandled) {
      panchayatHandled = true;
      const byEp = new Map();
      for (const vf of videoFiles) {
        const epNum = vf.parsedTags.episodeNumber || byEp.size + 1;
        byEp.set(epNum, vf);
      }

      let sBytes = 0;
      let sDur = 0;
      const epList = EPISODE_CATALOG.map((cat) => {
        const file = byEp.get(cat.episodeNumber) || null;
        const dur = file?.mkv?.durationSeconds || 0;
        if (file) sBytes += file.sizeBytes;
        if (dur) sDur += dur;

        const videoTrack = file?.mkv?.tracks?.find((t) => t.type === 'video') || null;
        const audioTracks = file?.mkv?.tracks?.filter((t) => t.type === 'audio') || [];
        const subtitleTracks = file?.mkv?.tracks?.filter((t) => t.type === 'subtitle') || [];
        const id = claimId(cat.code);
        const routePath = `/panchayat/season5/episode${cat.episodeNumber}`;

        return {
          ...cat,
          id,
          titleId: 'panchayat',
          titleName: 'Panchayat',
          seasonNumber: 5,
          routePath,
          available: Boolean(file),
          fileName: file ? file.fileName : null,
          filePath: file ? file.fullPath : null,
          ext: file ? file.ext : '.mkv',
          sizeBytes: file ? file.sizeBytes : 0,
          sizeFormatted: file ? file.sizeFormatted : 'Offline',
          modifiedAt: file ? file.modifiedAt : null,
          durationSeconds: dur,
          durationFormatted: dur ? formatDuration(dur) : '~38:00',
          tags: file ? file.parsedTags.tags : ['4K 2160p', 'HEVC x265', 'DDP 5.1'],
          resolution: videoTrack?.width ? `${videoTrack.width}×${videoTrack.height}` : '3840×2160',
          videoCodec: videoTrack?.codec || 'V_MPEGH/ISO/HEVC',
          audioTracks,
          subtitleTracks,
          chapters: file?.mkv?.chapters || [],
          needsAudioFix: true,
          streamUrl: `/api/stream/${id}`,
          transcodeUrl: `/api/transcode/${id}`,
          downloadUrl: `/api/download/${id}`,
          m3uUrl: `/api/playlist/${id}.m3u`,
        };
      });

      const titleObj = {
        ...SERIES_META,
        id: 'panchayat',
        slug: 'panchayat',
        type: 'series',
        routePath: '/panchayat/season5',
        sourceDir: dirPath,
        palette: ['#f5a623', '#064e3b', '#090b0e'],
        motif: 'twilight-stars',
        totalEpisodes: epList.length,
        availableEpisodes: epList.filter((e) => e.available).length,
        totalSizeBytes: sBytes,
        totalSizeFormatted: formatBytes(sBytes),
        totalDurationSeconds: sDur,
        totalDurationFormatted: formatDuration(sDur),
        episodes: epList,
      };
      allTitles.push(titleObj);
      allPlayableItems.push(...epList);
    } else if (videoFiles.length > 0) {
      // Separate episodic series files vs standalone movies/clips
      const episodic = videoFiles.filter((f) => f.parsedTags.isEpisodic);
      const standalone = videoFiles.filter((f) => !f.parsedTags.isEpisodic);

      if (episodic.length > 0) {
        const seriesTitle = cleanDisplayTitle(folderBase === 'library' ? episodic[0].fileName.split(/S\d+E\d+/i)[0] : folderBase);
        const seriesSlug = slugify(seriesTitle);
        const seasonNum = episodic[0].parsedTags.seasonNumber || 1;
        episodic.sort((a, b) => (a.parsedTags.episodeNumber || 0) - (b.parsedTags.episodeNumber || 0));

        let tBytes = 0;
        let tDur = 0;
        const eps = episodic.map((vf, idx) => {
          const epNum = vf.parsedTags.episodeNumber || idx + 1;
          const sNum = vf.parsedTags.seasonNumber || seasonNum;
          const code = `S${String(sNum).padStart(2, '0')}E${String(epNum).padStart(2, '0')}`;
          const id = claimId(`${seriesSlug}-${code.toLowerCase()}`);
          tBytes += vf.sizeBytes;
          tDur += vf.mkv?.durationSeconds || 0;

          return buildGenericItemRecord(vf, {
            id,
            code,
            titleId: seriesSlug,
            titleName: seriesTitle,
            seasonNumber: sNum,
            episodeNumber: epNum,
            title: `Episode ${epNum} — ${cleanDisplayTitle(vf.fileName)}`,
            routePath: `/${seriesSlug}/season${sNum}/episode${epNum}`,
            palette: ['#10b981', '#064e3b', '#090b0e'],
          });
        });

        allTitles.push({
          id: seriesSlug,
          slug: seriesSlug,
          type: 'series',
          title: seriesTitle,
          hindiTitle: 'LOCAL SERIES',
          seasonNumber: seasonNum,
          seasonTitle: `Season ${seasonNum}`,
          releaseYear: new Date().getFullYear(),
          genres: ['Local Library', 'Series'],
          language: 'Multi',
          rating: 9.0,
          tagline: `${eps.length} episode(s) streaming from ${folderBase}`,
          synopsis: `Auto-discovered series from ${dirPath}.`,
          routePath: `/${seriesSlug}/season${seasonNum}`,
          sourceDir: dirPath,
          palette: ['#10b981', '#064e3b', '#090b0e'],
          motif: 'night-lantern',
          cast: [],
          totalEpisodes: eps.length,
          availableEpisodes: eps.length,
          totalSizeBytes: tBytes,
          totalSizeFormatted: formatBytes(tBytes),
          totalDurationSeconds: tDur,
          totalDurationFormatted: formatDuration(tDur),
          episodes: eps,
        });
        allPlayableItems.push(...eps);
      }

      for (const vf of standalone) {
        const movieTitle = cleanDisplayTitle(vf.fileName);
        const movieSlug = slugify(movieTitle);
        const id = claimId(`movie-${movieSlug}`);
        const routePath = `/movies/${movieSlug}`;
        const item = buildGenericItemRecord(vf, {
          id,
          code: 'MOVIE',
          titleId: movieSlug,
          titleName: movieTitle,
          seasonNumber: 1,
          episodeNumber: 1,
          title: movieTitle,
          routePath,
          mood: 'Movie / Clip • Ready to Stream',
          palette: ['#38bdf8', '#0c4a6e', '#090b0e'],
          motif: 'festival-sparks',
        });

        allTitles.push({
          id: movieSlug,
          slug: movieSlug,
          type: 'movie',
          title: movieTitle,
          hindiTitle: 'MOVIE / CLIP',
          seasonNumber: 1,
          releaseYear: new Date(vf.modifiedAt).getFullYear(),
          genres: ['Movie / Clip', ...item.tags.slice(0, 2)],
          language: 'Local Media',
          rating: 8.8,
          tagline: `${item.resolution} • ${item.durationFormatted} • ${item.sizeFormatted}`,
          synopsis: `Local video clip "${vf.fileName}" ready for instant browser streaming.`,
          routePath,
          sourceDir: dirPath,
          palette: ['#38bdf8', '#0c4a6e', '#090b0e'],
          motif: 'festival-sparks',
          cast: [],
          totalEpisodes: 1,
          availableEpisodes: 1,
          totalSizeBytes: vf.sizeBytes,
          totalSizeFormatted: vf.sizeFormatted,
          totalDurationSeconds: item.durationSeconds,
          totalDurationFormatted: item.durationFormatted,
          episodes: [item],
        });
        allPlayableItems.push(item);
      }
    }

    // Recurse 1 level into subfolders
    if (isRoot) {
      for (const sub of subDirs) {
        processFolder(sub, false);
      }
    }
  };

  for (const dir of uniqueDirs) {
    processFolder(dir, true);
  }

  const primarySeries = allTitles.find((t) => t.id === 'panchayat') || allTitles[0] || {
    ...SERIES_META,
    totalEpisodes: 0,
    availableEpisodes: 0,
    totalSizeBytes: 0,
    totalSizeFormatted: '0 B',
    totalDurationSeconds: 0,
    totalDurationFormatted: '00:00',
    episodes: [],
  };

  const totalBytesAll = allPlayableItems.reduce((acc, e) => acc + (e.sizeBytes || 0), 0);
  const totalDurAll = allPlayableItems.reduce((acc, e) => acc + (e.durationSeconds || 0), 0);

  return {
    series: primarySeries,
    titles: allTitles,
    episodes: primarySeries.episodes || [],
    allItems: allPlayableItems,
    libraryStats: {
      totalTitles: allTitles.length,
      totalItems: allPlayableItems.length,
      totalSizeBytes: totalBytesAll,
      totalSizeFormatted: formatBytes(totalBytesAll),
      totalDurationSeconds: totalDurAll,
      totalDurationFormatted: formatDuration(totalDurAll),
      libraryDropDir: DEFAULT_LIBRARY_DIR,
    },
    mediaSource: {
      configuredDir: config.mediaDir,
      configuredDirs: uniqueDirs,
      activeDir: primarySeries.sourceDir || uniqueDirs[0],
      accessible: directoryStatuses.some((d) => d.accessible),
      directories: directoryStatuses,
      error: directoryStatuses.every((d) => !d.accessible) ? 'No configured media folders are accessible.' : null,
    },
  };
}

module.exports = {
  readConfig,
  saveConfig,
  readUserState,
  saveUserState,
  scanLibrary,
  formatBytes,
  formatDuration,
  DEFAULT_LIBRARY_DIR,
};
