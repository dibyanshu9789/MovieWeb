'use strict';

const fs = require('fs');

// Key Matroska / EBML Element IDs (hex)
const ID = {
  EBML: 0x1a45dfa3,
  Segment: 0x18538067,
  SeekHead: 0x114d9b74,
  Seek: 0x4dbb,
  SeekID: 0x53ab,
  SeekPosition: 0x53ac,
  Info: 0x1549a966,
  TimestampScale: 0x2ad7b1,
  Duration: 0x4489,
  Title: 0x7ba9,
  MuxingApp: 0x4d80,
  WritingApp: 0x5741,
  Tracks: 0x1654ae6b,
  TrackEntry: 0xae,
  TrackNumber: 0xd7,
  TrackType: 0x83,
  Name: 0x536e,
  Language: 0x22b59c,
  LanguageBCP47: 0x22b59d,
  CodecID: 0x86,
  Video: 0xe0,
  PixelWidth: 0xb0,
  PixelHeight: 0xba,
  Audio: 0xe1,
  SamplingFrequency: 0xb5,
  Channels: 0x9f,
  Chapters: 0x1043a770,
  EditionEntry: 0x45b9,
  ChapterAtom: 0xb6,
  ChapterTimeStart: 0x91,
  ChapterDisplay: 0x80,
  ChapString: 0x85,
};

function readVintId(buf, offset) {
  if (offset >= buf.length) return null;
  const first = buf[offset];
  if (first === 0) return null;
  let len = 1;
  let mask = 0x80;
  while (len <= 4 && (first & mask) === 0) {
    mask >>= 1;
    len++;
  }
  if (len > 4 || offset + len > buf.length) return null;
  let value = 0;
  for (let i = 0; i < len; i++) {
    value = value * 256 + buf[offset + i];
  }
  return { id: value, length: len };
}

function readVintSize(buf, offset) {
  if (offset >= buf.length) return null;
  const first = buf[offset];
  if (first === 0) return null;
  let len = 1;
  let mask = 0x80;
  while (len <= 8 && (first & mask) === 0) {
    mask >>= 1;
    len++;
  }
  if (len > 8 || offset + len > buf.length) return null;

  let value = BigInt(first & (mask - 1));
  let allOnes = (first & (mask - 1)) === (mask - 1);
  for (let i = 1; i < len; i++) {
    const b = buf[offset + i];
    if (b !== 0xff) allOnes = false;
    value = (value << 8n) | BigInt(b);
  }
  return {
    size: allOnes ? null : Number(value),
    length: len,
    unknown: allOnes,
  };
}

function readUInt(buf, offset, size) {
  let val = 0;
  for (let i = 0; i < size; i++) {
    val = val * 256 + buf[offset + i];
  }
  return val;
}

function readFloat(buf, offset, size) {
  if (size === 4 && offset + 4 <= buf.length) return buf.readFloatBE(offset);
  if (size === 8 && offset + 8 <= buf.length) return buf.readDoubleBE(offset);
  return 0;
}

function readString(buf, offset, size) {
  return buf.toString('utf8', offset, offset + size).replace(/\0+$/, '').trim();
}

function iterChildren(buf, start, end, cb) {
  let pos = start;
  const limit = Math.min(end, buf.length);
  while (pos < limit) {
    const idObj = readVintId(buf, pos);
    if (!idObj) break;
    const sizeObj = readVintSize(buf, pos + idObj.length);
    if (!sizeObj) break;
    const dataStart = pos + idObj.length + sizeObj.length;
    const dataSize = sizeObj.unknown ? limit - dataStart : sizeObj.size;
    if (dataStart > limit) break;
    const dataEnd = Math.min(dataStart + dataSize, limit);
    cb(idObj.id, dataStart, dataEnd, dataSize);
    if (sizeObj.unknown || dataEnd <= pos) break;
    pos = dataEnd;
  }
}

function parseInfo(buf, start, end, result) {
  let timestampScale = 1000000;
  let rawDuration = 0;

  iterChildren(buf, start, end, (id, s, e, sz) => {
    if (id === ID.TimestampScale && sz <= 8) {
      timestampScale = readUInt(buf, s, sz) || 1000000;
    } else if (id === ID.Duration) {
      rawDuration = readFloat(buf, s, sz);
    } else if (id === ID.Title) {
      result.mkvTitle = readString(buf, s, sz);
    } else if (id === ID.MuxingApp) {
      result.muxingApp = readString(buf, s, sz);
    } else if (id === ID.WritingApp) {
      result.writingApp = readString(buf, s, sz);
    }
  });

  if (rawDuration > 0) {
    result.durationSeconds = Math.round((rawDuration * timestampScale) / 1e9);
  }
}

function parseTracks(buf, start, end, result) {
  iterChildren(buf, start, end, (id, s, e) => {
    if (id !== ID.TrackEntry) return;
    const track = {
      number: 0,
      type: 'other',
      codec: '',
      language: 'und',
      name: '',
    };

    iterChildren(buf, s, e, (tid, ts, te, tsz) => {
      if (tid === ID.TrackNumber) track.number = readUInt(buf, ts, tsz);
      else if (tid === ID.TrackType) {
        const t = readUInt(buf, ts, tsz);
        track.type = t === 1 ? 'video' : t === 2 ? 'audio' : t === 17 ? 'subtitle' : 'other';
      } else if (tid === ID.CodecID) track.codec = readString(buf, ts, tsz);
      else if (tid === ID.Language) track.language = readString(buf, ts, tsz);
      else if (tid === ID.LanguageBCP47) track.language = readString(buf, ts, tsz);
      else if (tid === ID.Name) track.name = readString(buf, ts, tsz);
      else if (tid === ID.Video) {
        iterChildren(buf, ts, te, (vid, vs, ve, vsz) => {
          if (vid === ID.PixelWidth) track.width = readUInt(buf, vs, vsz);
          else if (vid === ID.PixelHeight) track.height = readUInt(buf, vs, vsz);
        });
      } else if (tid === ID.Audio) {
        iterChildren(buf, ts, te, (aid, as, ae, asz) => {
          if (aid === ID.Channels) track.channels = readUInt(buf, as, asz);
          else if (aid === ID.SamplingFrequency) track.sampleRate = Math.round(readFloat(buf, as, asz));
        });
      }
    });

    result.tracks.push(track);
  });
}

function parseChapters(buf, start, end, result) {
  iterChildren(buf, start, end, (id, s, e) => {
    if (id !== ID.EditionEntry) return;
    iterChildren(buf, s, e, (cid, cs, ce) => {
      if (cid !== ID.ChapterAtom) return;
      let startNs = 0;
      let label = '';
      iterChildren(buf, cs, ce, (aid, as, ae, asz) => {
        if (aid === ID.ChapterTimeStart) {
          // Up to 8 bytes big-endian
          let val = 0n;
          for (let i = 0; i < asz; i++) val = (val << 8n) | BigInt(buf[as + i]);
          startNs = Number(val);
        } else if (aid === ID.ChapterDisplay) {
          iterChildren(buf, as, ae, (did, ds, de, dsz) => {
            if (did === ID.ChapString) label = readString(buf, ds, dsz);
          });
        }
      });
      if (label || startNs > 0) {
        result.chapters.push({
          timeSeconds: Math.floor(startNs / 1e9),
          label: label || `Chapter ${result.chapters.length + 1}`,
        });
      }
    });
  });
}

function readChunkSync(fd, position, length) {
  const buf = Buffer.allocUnsafe(length);
  const bytesRead = fs.readSync(fd, buf, 0, length, position);
  return bytesRead === length ? buf : buf.subarray(0, bytesRead);
}

/**
 * Parses Matroska (MKV) metadata quickly using targeted file reads.
 * Never buffers the whole video file.
 */
function parseMkvMetadata(filePath) {
  const result = {
    parsed: false,
    durationSeconds: 0,
    mkvTitle: '',
    muxingApp: '',
    writingApp: '',
    tracks: [],
    chapters: [],
  };

  let fd;
  try {
    const stat = fs.statSync(filePath);
    fd = fs.openSync(filePath, 'r');
    const headSize = Math.min(stat.size, 512 * 1024);
    const headBuf = readChunkSync(fd, 0, headSize);

    let segmentDataOffset = -1;
    let pos = 0;
    while (pos < headBuf.length) {
      const idObj = readVintId(headBuf, pos);
      if (!idObj) break;
      const sizeObj = readVintSize(headBuf, pos + idObj.length);
      if (!sizeObj) break;
      const dataStart = pos + idObj.length + sizeObj.length;
      if (idObj.id === ID.Segment) {
        segmentDataOffset = dataStart;
        break;
      }
      if (sizeObj.unknown) break;
      pos = dataStart + sizeObj.size;
    }

    if (segmentDataOffset < 0) return result;

    const seekPositions = {};
    let foundInfo = false;
    let foundTracks = false;
    let foundChapters = false;

    iterChildren(headBuf, segmentDataOffset, headBuf.length, (id, s, e) => {
      if (id === ID.SeekHead) {
        iterChildren(headBuf, s, e, (sid, ss, se) => {
          if (sid !== ID.Seek) return;
          let targetId = 0;
          let targetPos = -1;
          iterChildren(headBuf, ss, se, (kid, ks, ke, ksz) => {
            if (kid === ID.SeekID) targetId = readUInt(headBuf, ks, ksz);
            else if (kid === ID.SeekPosition) targetPos = readUInt(headBuf, ks, ksz);
          });
          if (targetId && targetPos >= 0) seekPositions[targetId] = targetPos;
        });
      } else if (id === ID.Info && e <= headBuf.length) {
        parseInfo(headBuf, s, e, result);
        foundInfo = true;
      } else if (id === ID.Tracks && e <= headBuf.length) {
        parseTracks(headBuf, s, e, result);
        foundTracks = true;
      } else if (id === ID.Chapters && e <= headBuf.length) {
        parseChapters(headBuf, s, e, result);
        foundChapters = true;
      }
    });

    // If Info / Tracks / Chapters were located via SeekHead beyond initial 512KB, read them directly
    const fetchElement = (elemId, handler) => {
      if (seekPositions[elemId] === undefined) return;
      const absPos = segmentDataOffset + seekPositions[elemId];
      if (absPos < 0 || absPos >= stat.size) return;
      const headerPeek = readChunkSync(fd, absPos, 16);
      const idObj = readVintId(headerPeek, 0);
      if (!idObj || idObj.id !== elemId) return;
      const sizeObj = readVintSize(headerPeek, idObj.length);
      if (!sizeObj || sizeObj.unknown || sizeObj.size > 2 * 1024 * 1024) return;
      const total = idObj.length + sizeObj.length + sizeObj.size;
      const elemBuf = readChunkSync(fd, absPos, total);
      handler(elemBuf, idObj.length + sizeObj.length, total, result);
    };

    if (!foundInfo) fetchElement(ID.Info, parseInfo);
    if (!foundTracks) fetchElement(ID.Tracks, parseTracks);
    if (!foundChapters) fetchElement(ID.Chapters, parseChapters);

    result.parsed = result.durationSeconds > 0 || result.tracks.length > 0;
    return result;
  } catch (err) {
    result.error = err.message;
    return result;
  } finally {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd);
      } catch (_) {}
    }
  }
}

module.exports = { parseMkvMetadata };
