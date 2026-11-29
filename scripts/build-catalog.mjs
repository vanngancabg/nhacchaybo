#!/usr/bin/env node
/**
 * Quét thư mục music/ và tự động tạo data/catalog.json + trích xuất ảnh bìa vào data/covers/.
 * Không dùng thư viện ngoài (zero-dependency) để chạy nhanh trên GitHub Actions và máy cá nhân.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const MUSIC_DIR = path.join(ROOT_DIR, 'music');
const DATA_DIR = path.join(ROOT_DIR, 'data');
const COVERS_DIR = path.join(DATA_DIR, 'covers');
const CATALOG_PATH = path.join(DATA_DIR, 'catalog.json');

const AUDIO_EXTENSIONS = new Set([
  '.mp3',
  '.m4a',
  '.aac',
  '.ogg',
  '.opus',
  '.wav',
  '.flac',
  '.webm',
]);

function readSyncSafeInt(buf, offset) {
  return (
    ((buf[offset] & 0x7f) << 21) |
    ((buf[offset + 1] & 0x7f) << 14) |
    ((buf[offset + 2] & 0x7f) << 7) |
    (buf[offset + 3] & 0x7f)
  );
}

function removeUnsync(buf) {
  const out = [];
  for (let i = 0; i < buf.length; i++) {
    out.push(buf[i]);
    if (buf[i] === 0xff && i + 1 < buf.length && buf[i + 1] === 0x00) {
      i++; // skip inserted 0x00
    }
  }
  return Buffer.from(out);
}

function decodeUtf16BE(buf) {
  const swapped = Buffer.allocUnsafe(buf.length - (buf.length % 2));
  for (let i = 0; i + 1 < buf.length; i += 2) {
    swapped[i] = buf[i + 1];
    swapped[i + 1] = buf[i];
  }
  return swapped.toString('utf16le');
}

function decodeId3Text(encoding, payload) {
  if (!payload || payload.length === 0) return '';
  let text = '';
  if (encoding === 0) {
    // ISO-8859-1 (hoặc UTF-8 không khai báo)
    const utf8Attempt = payload.toString('utf8');
    text = utf8Attempt.includes('\ufffd') ? payload.toString('latin1') : utf8Attempt;
  } else if (encoding === 1) {
    if (payload.length >= 2 && payload[0] === 0xff && payload[1] === 0xfe) {
      text = payload.subarray(2).toString('utf16le');
    } else if (payload.length >= 2 && payload[0] === 0xfe && payload[1] === 0xff) {
      text = decodeUtf16BE(payload.subarray(2));
    } else {
      text = payload.toString('utf16le');
    }
  } else if (encoding === 2) {
    text = decodeUtf16BE(payload);
  } else if (encoding === 3) {
    text = payload.toString('utf8');
  } else {
    text = payload.toString('utf8');
  }
  return text.replace(/\0+$/g, '').replace(/\0/g, '').trim();
}

function findNullTerminator(buf, start, isWide) {
  if (isWide) {
    for (let i = start; i + 1 < buf.length; i += 2) {
      if (buf[i] === 0 && buf[i + 1] === 0) return i + 2;
    }
    return buf.length;
  }
  const idx = buf.indexOf(0, start);
  return idx === -1 ? buf.length : idx + 1;
}

function detectImageExt(buf, mimeHint = '') {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'jpg';
  }
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47
  ) {
    return 'png';
  }
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'webp';
  }
  if (mimeHint.includes('png')) return 'png';
  if (mimeHint.includes('webp')) return 'webp';
  if (mimeHint.includes('jpeg') || mimeHint.includes('jpg')) return 'jpg';
  return null;
}

function parseId3v2(filePath) {
  const result = { title: '', artist: '', album: '', coverData: null, coverExt: null };
  let fd;
  try {
    fd = fs.openSync(filePath, 'r');
    const header = Buffer.allocUnsafe(10);
    if (fs.readSync(fd, header, 0, 10, 0) < 10) return result;
    if (header.subarray(0, 3).toString('ascii') !== 'ID3') return result;

    const majorVersion = header[3];
    if (majorVersion < 3 || majorVersion > 4) return result;

    const flags = header[5];
    const tagSize = readSyncSafeInt(header, 6);
    // Giới hạn đọc tối đa 8MB cho phần tag để tránh đọc quá nặng
    const bytesToRead = Math.min(tagSize, 8 * 1024 * 1024);
    let tagBuf = Buffer.allocUnsafe(bytesToRead);
    const readCount = fs.readSync(fd, tagBuf, 0, bytesToRead, 10);
    tagBuf = tagBuf.subarray(0, readCount);

    const globalUnsync = (flags & 0x80) !== 0;
    if (globalUnsync && majorVersion === 3) {
      tagBuf = removeUnsync(tagBuf);
    }

    let offset = 0;
    const hasExtHeader = (flags & 0x40) !== 0;
    if (hasExtHeader && tagBuf.length >= 4) {
      if (majorVersion === 3) {
        const extSize = tagBuf.readUInt32BE(0);
        offset += 4 + extSize;
      } else {
        const extSize = readSyncSafeInt(tagBuf, 0);
        offset += extSize;
      }
    }

    while (offset + 10 <= tagBuf.length) {
      if (tagBuf[offset] === 0) break;
      const frameId = tagBuf.subarray(offset, offset + 4).toString('ascii');
      if (!/^[A-Z0-9]{4}$/.test(frameId)) break;

      const frameSize =
        majorVersion === 4
          ? readSyncSafeInt(tagBuf, offset + 4)
          : tagBuf.readUInt32BE(offset + 4);
      const frameFlags = tagBuf.readUInt16BE(offset + 8);
      offset += 10;

      if (frameSize <= 0 || offset + frameSize > tagBuf.length) break;

      let frameData = tagBuf.subarray(offset, offset + frameSize);
      offset += frameSize;

      if (majorVersion === 4 && (frameFlags & 0x0002) !== 0) {
        frameData = removeUnsync(frameData);
      }

      if (frameId === 'TIT2' && !result.title) {
        result.title = decodeId3Text(frameData[0], frameData.subarray(1));
      } else if (frameId === 'TPE1' && !result.artist) {
        result.artist = decodeId3Text(frameData[0], frameData.subarray(1));
      } else if (frameId === 'TALB' && !result.album) {
        result.album = decodeId3Text(frameData[0], frameData.subarray(1));
      } else if (frameId === 'APIC' && !result.coverData && frameData.length > 4) {
        const enc = frameData[0];
        const mimeEnd = frameData.indexOf(0, 1);
        if (mimeEnd !== -1 && mimeEnd + 2 < frameData.length) {
          const mime = frameData.subarray(1, mimeEnd).toString('ascii').toLowerCase();
          // skip picture type (1 byte)
          const descStart = mimeEnd + 2;
          const isWide = enc === 1 || enc === 2;
          const imgStart = findNullTerminator(frameData, descStart, isWide);
          const imgBuf = frameData.subarray(imgStart);
          const ext = detectImageExt(imgBuf, mime);
          if (ext && imgBuf.length > 100) {
            result.coverData = imgBuf;
            result.coverExt = ext;
          }
        }
      }
    }
  } catch {
    // Bỏ qua lỗi đọc tag, dùng tên file thay thế
  } finally {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd);
      } catch {}
    }
  }
  return result;
}

function parseFilenameFallback(filename) {
  const base = path.basename(filename, path.extname(filename)).normalize('NFC').trim();
  // Bỏ số thứ tự đầu file dạng "01. Tên bài" hoặc "01 - Tên bài" nếu chỉ có 1 phần
  const cleanLeadingNum = base.replace(/^\d{1,3}\s*[._-]\s*/, '');
  const parts = cleanLeadingNum.split(/\s+-\s+/);
  if (parts.length >= 2) {
    return {
      artist: parts[0].trim(),
      title: parts.slice(1).join(' - ').trim(),
    };
  }
  return {
    artist: 'Nhạc cá nhân',
    title: cleanLeadingNum || base,
  };
}

function formatPlaylistName(folderName) {
  const normalized = folderName.normalize('NFC').trim();
  let stripped = normalized.replace(/^\d+\s*[-_.]\s*/, '').trim();
  if (!stripped) stripped = normalized;
  if (!stripped.includes(' ') && /[-_]/.test(stripped)) {
    stripped = stripped.replace(/[-_]+/g, ' ').trim();
  }
  return stripped;
}

function slugifyId(text) {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'playlist';
}

function toPosixRelative(absPath) {
  return path.relative(ROOT_DIR, absPath).split(path.sep).join('/').normalize('NFC');
}

function main() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(COVERS_DIR, { recursive: true });

  const usedCovers = new Set();
  const playlists = [];
  const tracks = [];

  if (!fs.existsSync(MUSIC_DIR)) {
    fs.mkdirSync(MUSIC_DIR, { recursive: true });
  }

  const rootEntries = fs.readdirSync(MUSIC_DIR, { withFileTypes: true });
  const folders = rootEntries
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
    .sort((a, b) => a.name.localeCompare(b.name, 'vi', { numeric: true }));

  const rootAudioFiles = rootEntries
    .filter(
      (entry) =>
        entry.isFile() && AUDIO_EXTENSIONS.has(path.extname(entry.name).toLowerCase())
    )
    .sort((a, b) => a.name.localeCompare(b.name, 'vi', { numeric: true }));

  function processFolder(folderAbsPath, playlistId, playlistName, folderRawName) {
    const files = fs
      .readdirSync(folderAbsPath, { withFileTypes: true })
      .filter(
        (entry) =>
          entry.isFile() && AUDIO_EXTENSIONS.has(path.extname(entry.name).toLowerCase())
      )
      .sort((a, b) => a.name.localeCompare(b.name, 'vi', { numeric: true }));

    let totalBytes = 0;
    const trackIds = [];

    for (const fileEntry of files) {
      const absFile = path.join(folderAbsPath, fileEntry.name);
      const stat = fs.statSync(absFile);
      totalBytes += stat.size;

      const relPath = toPosixRelative(absFile);
      const ext = path.extname(fileEntry.name).toLowerCase();
      const id = crypto.createHash('sha1').update(relPath).digest('hex').slice(0, 12);

      const fallback = parseFilenameFallback(fileEntry.name);
      const id3 = ext === '.mp3' ? parseId3v2(absFile) : { title: '', artist: '', album: '', coverData: null, coverExt: null };

      let coverPath = null;
      if (id3.coverData && id3.coverExt) {
        const coverHash = crypto.createHash('sha1').update(id3.coverData).digest('hex').slice(0, 12);
        const coverFilename = `${coverHash}.${id3.coverExt}`;
        const coverAbs = path.join(COVERS_DIR, coverFilename);
        if (!fs.existsSync(coverAbs)) {
          fs.writeFileSync(coverAbs, id3.coverData);
        }
        coverPath = `data/covers/${coverFilename}`;
        usedCovers.add(coverFilename);
      }

      const track = {
        id,
        title: id3.title || fallback.title,
        artist: id3.artist || fallback.artist,
        album: id3.album || playlistName,
        playlistId,
        playlistName,
        path: relPath,
        size: stat.size,
        cover: coverPath,
      };

      tracks.push(track);
      trackIds.push(id);
    }

    playlists.push({
      id: playlistId,
      name: playlistName,
      folder: folderRawName,
      trackCount: trackIds.length,
      totalBytes,
    });
  }

  for (const folder of folders) {
    const playlistName = formatPlaylistName(folder.name);
    const playlistId = slugifyId(folder.name);
    processFolder(
      path.join(MUSIC_DIR, folder.name),
      playlistId,
      playlistName,
      folder.name.normalize('NFC')
    );
  }

  if (rootAudioFiles.length > 0) {
    processFolder(MUSIC_DIR, 'khac', 'Chưa phân loại', 'music');
  }

  // Dọn dẹp ảnh bìa cũ không còn bài nào dùng
  if (fs.existsSync(COVERS_DIR)) {
    for (const file of fs.readdirSync(COVERS_DIR)) {
      if (!usedCovers.has(file)) {
        fs.unlinkSync(path.join(COVERS_DIR, file));
      }
    }
  }

  const catalog = {
    version: 1,
    generatedAt: new Date().toISOString(),
    totalTracks: tracks.length,
    totalBytes: tracks.reduce((sum, t) => sum + t.size, 0),
    playlists,
    tracks,
  };

  fs.writeFileSync(CATALOG_PATH, JSON.stringify(catalog, null, 2) + '\n', 'utf8');
  console.log(`Đã cập nhật catalog.json: ${tracks.length} bài hát trong ${playlists.length} playlist.`);
}

main();
