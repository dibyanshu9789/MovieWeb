'use strict';

const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const SUBS_CACHE_DIR = path.resolve(__dirname, '..', 'data', 'subs');

function getFfmpegPath() {
  try {
    const staticPath = require('ffmpeg-static');
    if (staticPath && fs.existsSync(staticPath)) return staticPath;
  } catch {
    // Fallback to system ffmpeg
  }
  return 'ffmpeg';
}

function isFfmpegAvailable() {
  const bin = getFfmpegPath();
  return bin !== 'ffmpeg' ? fs.existsSync(bin) : true;
}

const QUALITY_PROFILES = {
  '2160p': { copyVideo: true, audioBitrate: '192k', label: '2160p 4K' },
  '1080p': { height: 1080, crf: '21', audioBitrate: '160k', label: '1080p HD' },
  '720p': { height: 720, crf: '23', audioBitrate: '128k', label: '720p HD' },
  '480p': { height: 480, crf: '25', audioBitrate: '128k', label: '480p SD' },
  '360p': { height: 360, crf: '27', audioBitrate: '96k', label: '360p Saver' },
};

/**
 * Streams a video file with Stereo AAC audio and adaptive quality tier
 * ('2160p' copies original video; '1080p'/'720p'/'480p'/'360p' scales cleanly with H.264).
 */
function streamTranscodedMp4(req, res, filePath, startSeconds = 0, mode = 'audio-fix', videoCodecHint = '', quality = '2160p') {
  const ffmpegBin = getFfmpegPath();
  const offset = Math.max(0, Number(startSeconds) || 0);

  let resolvedQuality = QUALITY_PROFILES[quality] ? quality : '2160p';
  if (mode === 'h264-compat' && resolvedQuality === '2160p') {
    resolvedQuality = '1080p';
  }
  const profile = QUALITY_PROFILES[resolvedQuality];

  const args = [];
  if (offset > 0) {
    args.push('-ss', String(offset));
  }
  args.push('-i', filePath, '-map', '0:v:0', '-map', '0:a:0?');

  if (profile.copyVideo && mode !== 'h264-compat') {
    // Copy video directly (zero CPU video encoding), fix audio to Stereo AAC
    args.push('-c:v', 'copy');
    if (/hevc|h265/i.test(videoCodecHint)) {
      args.push('-tag:v', 'hvc1');
    }
  } else {
    const targetH = profile.height || 1080;
    args.push(
      '-c:v', 'libx264',
      '-preset', 'veryfast',
      '-crf', profile.crf || '22',
      '-vf', `scale=-2:'min(${targetH},ih)'`,
      '-pix_fmt', 'yuv420p'
    );
  }

  args.push(
    '-c:a', 'aac',
    '-ac', '2',
    '-b:a', profile.audioBitrate || '192k',
    '-movflags', 'frag_keyframe+empty_moov+default_base_moof',
    '-f', 'mp4',
    'pipe:1'
  );

  res.writeHead(200, {
    'Content-Type': 'video/mp4',
    'Cache-Control': 'no-store',
    'X-Stream-Mode': mode,
    'X-Stream-Quality': resolvedQuality,
    'Access-Control-Allow-Origin': '*',
  });

  if (req.method === 'HEAD') {
    res.end();
    return;
  }

  const proc = spawn(ffmpegBin, args, { stdio: ['ignore', 'pipe', 'pipe'] });

  let stderrTail = '';
  proc.stderr.on('data', (chunk) => {
    stderrTail = (stderrTail + chunk.toString()).slice(-1000);
  });

  proc.stdout.pipe(res);

  const cleanup = () => {
    if (!proc.killed) {
      try {
        proc.kill('SIGKILL');
      } catch {
        // ignore
      }
    }
  };

  req.on('close', cleanup);
  res.on('close', cleanup);

  proc.on('error', (err) => {
    cleanup();
    if (!res.headersSent) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: `FFmpeg launch failed: ${err.message}` }));
    } else {
      res.end();
    }
  });

  proc.on('close', () => {
    if (!res.writableEnded) res.end();
  });
}

/**
 * Extracts a subtitle stream from an MKV file into cached WebVTT (.vtt).
 */
function extractSubtitleVtt(episodeId, filePath, subIndex = 0) {
  return new Promise((resolve, reject) => {
    fs.mkdirSync(SUBS_CACHE_DIR, { recursive: true });
    const safeId = String(episodeId).replace(/[^A-Za-z0-9_-]/g, '');
    const outPath = path.join(SUBS_CACHE_DIR, `${safeId}_sub${subIndex}.vtt`);

    if (fs.existsSync(outPath) && fs.statSync(outPath).size > 20) {
      resolve(outPath);
      return;
    }

    const ffmpegBin = getFfmpegPath();
    const args = ['-y', '-i', filePath, '-map', `0:s:${subIndex}`, '-f', 'webvtt', outPath];
    const proc = spawn(ffmpegBin, args, { stdio: ['ignore', 'ignore', 'pipe'] });

    let errText = '';
    proc.stderr.on('data', (c) => {
      errText = (errText + c.toString()).slice(-800);
    });

    proc.on('close', (code) => {
      if (code === 0 && fs.existsSync(outPath)) {
        resolve(outPath);
      } else {
        reject(new Error(`Subtitle extraction failed (code ${code}): ${errText}`));
      }
    });

    proc.on('error', reject);
  });
}

function probeMediaSync(filePath) {
  const result = {
    parsed: false,
    durationSeconds: 0,
    tracks: [],
    chapters: [],
  };
  try {
    const ffmpegBin = getFfmpegPath();
    const out = spawnSync(ffmpegBin, ['-hide_banner', '-i', filePath], {
      encoding: 'utf8',
      timeout: 3000,
    });
    const text = (out.stderr || '') + (out.stdout || '');
    const durMatch = text.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
    if (durMatch) {
      result.durationSeconds = Math.round(
        parseInt(durMatch[1], 10) * 3600 +
        parseInt(durMatch[2], 10) * 60 +
        parseFloat(durMatch[3])
      );
    }
    const vMatch = text.match(/Stream\s+#\d+:\d+.*Video:\s*([^,\s]+).*?(\d{3,4})x(\d{3,4})/);
    if (vMatch) {
      result.tracks.push({
        number: 1,
        type: 'video',
        codec: vMatch[1].toUpperCase(),
        width: parseInt(vMatch[2], 10),
        height: parseInt(vMatch[3], 10),
      });
    }
    const aMatch = text.match(/Stream\s+#\d+:\d+(?:\(([^)]+)\))?.*Audio:\s*([^,\s]+)/);
    if (aMatch) {
      result.tracks.push({
        number: 2,
        type: 'audio',
        language: aMatch[1] || 'und',
        codec: aMatch[2].toUpperCase(),
        channels: /5\.1|6 channels/i.test(text) ? 6 : 2,
      });
    }
    result.parsed = result.durationSeconds > 0 || result.tracks.length > 0;
  } catch {
    // ignore
  }
  return result;
}

module.exports = {
  getFfmpegPath,
  isFfmpegAvailable,
  streamTranscodedMp4,
  extractSubtitleVtt,
  probeMediaSync,
};
