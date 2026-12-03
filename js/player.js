import { API_BASE_URL } from './config.js';

export const OFFLINE_CACHE_NAME = 'music-offline-v1';
export const PRELOAD_CACHE_NAME = 'music-preload-v1';

const STATE_KEY = 'music_player_state_v1';
const FAVORITES_KEY = 'music_player_favorites_v1';

export function encodeAssetPath(relPath) {
  if (!relPath) return '';
  if (/^https?:\/\//i.test(relPath)) return relPath;
  if (relPath.startsWith('icons/') || relPath.startsWith('./')) {
    return relPath.startsWith('./') ? relPath : `./${relPath}`;
  }
  return `${API_BASE_URL}/stream?key=${encodeURIComponent(relPath)}`;
}

export function getTrackAudioUrl(track) {
  if (!track) return '';
  return track.streamUrl || encodeAssetPath(track.path);
}

export function formatTime(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export function formatBytes(bytes) {
  if (!bytes || bytes <= 0) return '0 MB';
  const mb = bytes / (1024 * 1024);
  if (mb < 1) return `${(bytes / 1024).toFixed(0)} KB`;
  if (mb < 1024) return `${mb.toFixed(1)} MB`;
  return `${(mb / 1024).toFixed(2)} GB`;
}

export class MusicPlayer {
  constructor(audioEl, { onUpdate, onToast } = {}) {
    this.audio = audioEl;
    this.onUpdate = onUpdate || (() => {});
    this.onToast = onToast || (() => {});

    this.catalog = { playlists: [], tracks: [] };
    this.queue = [];
    this.currentIndex = -1;
    this.sourceLabel = 'Thư viện';
    this.shuffle = false;
    this.repeat = 'all'; // 'all' | 'one' | 'off'
    this.favorites = new Set(this.loadFavorites());
    this.offlineUrls = new Set();

    this.sleepTimeoutId = null;
    this.sleepEndTimestamp = null;
    this.sleepEndOfTrack = false;
    this.consecutiveErrors = 0;
    this.wantPlaying = false;
    this.recoveringFromStall = false;
    this.stallTimer = null;

    this.restoreSettings();
    this.bindAudioEvents();
    this.bindMediaSession();
  }

  loadFavorites() {
    try {
      const raw = localStorage.getItem(FAVORITES_KEY);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  }

  saveFavorites() {
    try {
      localStorage.setItem(FAVORITES_KEY, JSON.stringify([...this.favorites]));
    } catch {}
  }

  restoreSettings() {
    try {
      const raw = localStorage.getItem(STATE_KEY);
      if (!raw) return;
      const saved = JSON.parse(raw);
      if (typeof saved.shuffle === 'boolean') this.shuffle = saved.shuffle;
      if (['all', 'one', 'off'].includes(saved.repeat)) this.repeat = saved.repeat;
    } catch {}
  }

  saveSettings(extra = {}) {
    try {
      const current = this.getCurrentTrack();
      const payload = {
        shuffle: this.shuffle,
        repeat: this.repeat,
        lastTrackId: current ? current.id : null,
        lastPosition: Number.isFinite(this.audio.currentTime) ? this.audio.currentTime : 0,
        sourceLabel: this.sourceLabel,
        ...extra,
      };
      localStorage.setItem(STATE_KEY, JSON.stringify(payload));
    } catch {}
  }

  getSavedState() {
    try {
      const raw = localStorage.getItem(STATE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  setCatalog(catalog) {
    this.catalog = catalog;
  }

  async refreshOfflineIndex() {
    if (!('caches' in window)) return;
    try {
      const cache = await caches.open(OFFLINE_CACHE_NAME);
      const keys = await cache.keys();
      this.offlineUrls = new Set(keys.map((req) => req.url));
    } catch {
      this.offlineUrls = new Set();
    }
  }

  getTrackAbsoluteUrl(track) {
    if (!track) return '';
    return new URL(getTrackAudioUrl(track), window.location.href).href;
  }

  isTrackOffline(track) {
    if (!track || track.isOnline) return false;
    return this.offlineUrls.has(this.getTrackAbsoluteUrl(track));
  }

  isFavorite(trackId) {
    return this.favorites.has(trackId);
  }

  toggleFavorite(trackId) {
    if (!trackId) return false;
    if (this.favorites.has(trackId)) {
      this.favorites.delete(trackId);
    } else {
      this.favorites.add(trackId);
    }
    this.saveFavorites();
    this.onUpdate();
    return this.favorites.has(trackId);
  }

  getCurrentTrack() {
    if (this.currentIndex < 0 || this.currentIndex >= this.queue.length) return null;
    return this.queue[this.currentIndex];
  }

  getNextIndex() {
    if (this.queue.length === 0) return -1;
    if (this.shuffle && this.queue.length > 1) {
      let nextIdx = Math.floor(Math.random() * this.queue.length);
      if (nextIdx === this.currentIndex) {
        nextIdx = (this.currentIndex + 1) % this.queue.length;
      }
      return nextIdx;
    }
    const next = this.currentIndex + 1;
    if (next < this.queue.length) return next;
    return this.repeat === 'all' ? 0 : -1;
  }

  getNextTrackPreview() {
    if (this.queue.length === 0) return null;
    if (this.repeat === 'one') return this.getCurrentTrack();
    if (this.shuffle && this.queue.length > 1) return null;
    const next = this.currentIndex + 1;
    if (next < this.queue.length) return this.queue[next];
    if (this.repeat === 'all') return this.queue[0];
    return null;
  }

  playQueue(tracks, startIndex = 0, { sourceLabel = 'Thư viện', shuffle = null } = {}) {
    if (!tracks || tracks.length === 0) {
      this.onToast('Danh sách này chưa có bài hát nào.');
      return;
    }
    if (typeof shuffle === 'boolean') {
      this.shuffle = shuffle;
    }
    this.queue = [...tracks];
    this.sourceLabel = sourceLabel;
    this.consecutiveErrors = 0;

    let idx = startIndex;
    if (this.shuffle && startIndex === 0 && tracks.length > 1 && shuffle === true) {
      idx = Math.floor(Math.random() * tracks.length);
    }
    this.loadAndPlay(idx);
  }

  loadTrackOnly(tracks, trackIndex, sourceLabel, startPosition = 0) {
    if (!tracks || trackIndex < 0 || trackIndex >= tracks.length) return;
    this.queue = [...tracks];
    this.currentIndex = trackIndex;
    this.sourceLabel = sourceLabel || 'Thư viện';
    const track = this.getCurrentTrack();
    this.audio.src = getTrackAudioUrl(track);
    if (startPosition > 0) {
      const applySeek = () => {
        if (Number.isFinite(this.audio.duration) && startPosition < this.audio.duration) {
          this.audio.currentTime = startPosition;
        }
        this.audio.removeEventListener('loadedmetadata', applySeek);
      };
      this.audio.addEventListener('loadedmetadata', applySeek);
    }
    this.updateMediaSessionMetadata(track);
    this.onUpdate();
  }

  async loadAndPlay(index) {
    if (index < 0 || index >= this.queue.length) return;
    this.currentIndex = index;
    const track = this.queue[index];
    const url = getTrackAudioUrl(track);

    this.wantPlaying = true;
    this.recoveringFromStall = false;
    clearTimeout(this.stallTimer);

    this.audio.src = url;
    this.updateMediaSessionMetadata(track);
    this.saveSettings({ lastPosition: 0 });
    this.onUpdate();

    try {
      await this.audio.play();
      this.consecutiveErrors = 0;
    } catch (err) {
      if (err && err.name === 'NotAllowedError') {
        this.wantPlaying = false;
        this.onToast('Bấm nút Phát để tiếp tục nghe nhạc.');
      }
    }
  }

  async togglePlay() {
    if (!this.getCurrentTrack()) {
      if (this.catalog.tracks.length > 0) {
        this.playQueue(this.catalog.tracks, 0, { sourceLabel: 'Tất cả bài hát' });
      }
      return;
    }
    if (this.audio.paused) {
      if (this.audio.error) {
        this.loadAndPlay(this.currentIndex);
        return;
      }
      this.wantPlaying = true;
      this.recoveringFromStall = false;
      try {
        await this.audio.play();
      } catch {
        this.wantPlaying = false;
        this.onToast('Không thể phát bài hát này.');
      }
    } else {
      this.wantPlaying = false;
      this.recoveringFromStall = false;
      clearTimeout(this.stallTimer);
      this.audio.pause();
    }
  }

  next(userInitiated = true) {
    if (this.queue.length === 0) return;
    if (!userInitiated && this.repeat === 'one') {
      this.wantPlaying = true;
      this.audio.currentTime = 0;
      this.audio.play().catch(() => {});
      return;
    }
    const nextIdx = this.getNextIndex();
    if (nextIdx === -1) {
      this.wantPlaying = false;
      this.audio.pause();
      this.onUpdate();
      return;
    }
    this.loadAndPlay(nextIdx);
  }

  prev() {
    if (this.queue.length === 0) return;
    if (this.audio.currentTime > 4) {
      this.audio.currentTime = 0;
      return;
    }
    let prevIdx = this.currentIndex - 1;
    if (prevIdx < 0) {
      prevIdx = this.queue.length - 1;
    }
    this.loadAndPlay(prevIdx);
  }

  toggleShuffle() {
    this.shuffle = !this.shuffle;
    this.saveSettings();
    this.onUpdate();
    this.onToast(this.shuffle ? 'Đã bật phát ngẫu nhiên' : 'Đã tắt phát ngẫu nhiên');
  }

  cycleRepeat() {
    const order = ['all', 'one', 'off'];
    const idx = order.indexOf(this.repeat);
    this.repeat = order[(idx + 1) % order.length];
    this.saveSettings();
    this.onUpdate();
    const labels = {
      all: 'Lặp lại toàn bộ danh sách',
      one: 'Lặp lại 1 bài',
      off: 'Không lặp lại',
    };
    this.onToast(labels[this.repeat]);
  }

  seekToPercent(pct) {
    if (!Number.isFinite(this.audio.duration) || this.audio.duration <= 0) return;
    this.audio.currentTime = (pct / 100) * this.audio.duration;
    this.updateMediaPositionState();
  }

  setSleepTimer(mode) {
    if (this.sleepTimeoutId) {
      clearTimeout(this.sleepTimeoutId);
      this.sleepTimeoutId = null;
    }
    this.sleepEndTimestamp = null;
    this.sleepEndOfTrack = false;

    if (mode === '0' || mode === 0) {
      this.onUpdate();
      this.onToast('Đã tắt hẹn giờ');
      return;
    }
    if (mode === 'end-of-track') {
      this.sleepEndOfTrack = true;
      this.onUpdate();
      this.onToast('Nhạc sẽ tự dừng sau khi hết bài này');
      return;
    }
    const mins = parseInt(mode, 10);
    if (Number.isFinite(mins) && mins > 0) {
      this.sleepEndTimestamp = Date.now() + mins * 60 * 1000;
      this.sleepTimeoutId = setTimeout(() => {
        this.wantPlaying = false;
        this.audio.pause();
        this.sleepEndTimestamp = null;
        this.sleepTimeoutId = null;
        this.onUpdate();
        this.onToast('Đã hết giờ hẹn, nhạc đã tạm dừng.');
      }, mins * 60 * 1000);
      this.onUpdate();
      this.onToast(`Đã hẹn tắt nhạc sau ${mins} phút`);
    }
  }

  getSleepTimerLabel() {
    if (this.sleepEndOfTrack) return 'Sẽ dừng khi hết bài này';
    if (this.sleepEndTimestamp) {
      const remainMs = Math.max(0, this.sleepEndTimestamp - Date.now());
      const remainMin = Math.ceil(remainMs / 60000);
      return `Tắt sau khoảng ${remainMin} phút`;
    }
    return 'Đang tắt';
  }

  async fetchCacheableAudio(url, signal) {
    const res = await fetch(url, { mode: 'cors', cache: 'no-store', signal });
    if (!res || !res.ok) {
      throw new Error(`HTTP ${res ? res.status : 'unknown'}`);
    }
    if (res.status === 206) {
      const headers = new Headers(res.headers);
      headers.delete('Content-Range');
      return new Response(res.body, {
        status: 200,
        statusText: 'OK',
        headers,
      });
    }
    return res;
  }

  async preloadUpcomingTracks() {
    if (!('caches' in window) || this.queue.length <= 1) return;
    try {
      const preloadCache = await caches.open(PRELOAD_CACHE_NAME);
      const candidates = [];
      const next1 = (this.currentIndex + 1) % this.queue.length;
      candidates.push(this.queue[next1]);
      if (this.queue.length > 2) {
        const next2 = (this.currentIndex + 2) % this.queue.length;
        candidates.push(this.queue[next2]);
      }

      const keepUrls = new Set();
      for (const track of candidates) {
        if (track.isOnline) continue;
        const absUrl = this.getTrackAbsoluteUrl(track);
        keepUrls.add(absUrl);
        if (this.offlineUrls.has(absUrl)) continue;
        const already = await preloadCache.match(absUrl);
        if (!already) {
          this.fetchCacheableAudio(getTrackAudioUrl(track))
            .then((res) => preloadCache.put(absUrl, res))
            .catch(() => {});
        }
      }

      // Giữ bộ nhớ đệm preload gọn nhẹ (tối đa vài bài kế tiếp)
      const existing = await preloadCache.keys();
      for (const req of existing) {
        if (!keepUrls.has(req.url)) {
          preloadCache.delete(req);
        }
      }
    } catch {}
  }

  async toggleTrackOffline(track) {
    if (!track) return;
    if (track.isOnline) {
      this.onToast('Nhạc Online phát trực tiếp qua mạng (không lưu Offline).');
      return;
    }
    if (!('caches' in window)) return;
    const cache = await caches.open(OFFLINE_CACHE_NAME);
    const absUrl = this.getTrackAbsoluteUrl(track);

    if (this.offlineUrls.has(absUrl)) {
      await cache.delete(absUrl);
      this.offlineUrls.delete(absUrl);
      this.onToast(`Đã xóa "${track.title}" khỏi Offline`);
    } else {
      try {
        const res = await this.fetchCacheableAudio(encodeAssetPath(track.path));
        await cache.put(absUrl, res);
        this.offlineUrls.add(absUrl);
        this.onToast(`Đã lưu "${track.title}" để nghe Offline`);
      } catch {
        this.onToast('Không tải được bài hát. Kiểm tra kết nối mạng.');
      }
    }
    this.onUpdate();
  }

  async downloadTracksOffline(tracks, onProgress, abortSignal) {
    if (!('caches' in window)) {
      this.onToast('Trình duyệt này không hỗ trợ lưu Offline.');
      return { saved: 0, failed: 0, total: 0 };
    }
    const cache = await caches.open(OFFLINE_CACHE_NAME);
    let done = 0;
    let saved = 0;
    let failed = 0;
    const total = tracks.length;

    for (const track of tracks) {
      if (abortSignal?.aborted) break;
      if (track.isOnline) {
        done++;
        if (onProgress) onProgress(done, total, track);
        continue;
      }
      const absUrl = this.getTrackAbsoluteUrl(track);
      if (this.offlineUrls.has(absUrl)) {
        saved++;
      } else {
        try {
          const res = await this.fetchCacheableAudio(encodeAssetPath(track.path), abortSignal);
          await cache.put(absUrl, res);
          this.offlineUrls.add(absUrl);
          saved++;
        } catch (err) {
          if (err?.name === 'AbortError') break;
          failed++;
        }
      }
      done++;
      if (onProgress) onProgress(done, total, track);
    }

    this.onUpdate();
    return { saved, failed, total };
  }

  async clearAllOffline() {
    if (!('caches' in window)) return;
    await caches.delete(OFFLINE_CACHE_NAME);
    this.offlineUrls.clear();
    this.onUpdate();
    this.onToast('Đã xóa toàn bộ nhạc Offline trên máy');
  }

  getOfflineStats() {
    let count = 0;
    let bytes = 0;
    for (const track of this.catalog.tracks) {
      if (this.isTrackOffline(track)) {
        count++;
        bytes += track.size || 0;
      }
    }
    return { count, bytes };
  }

  bindAudioEvents() {
    let lastSavedSecond = 0;

    this.audio.addEventListener('play', () => {
      this.recoveringFromStall = false;
      clearTimeout(this.stallTimer);
      if ('mediaSession' in navigator) {
        navigator.mediaSession.playbackState = 'playing';
      }
      this.updateMediaPositionState();
      this.onUpdate();
    });

    this.audio.addEventListener('playing', () => {
      this.recoveringFromStall = false;
      this.consecutiveErrors = 0;
      clearTimeout(this.stallTimer);
      this.preloadUpcomingTracks();
    });

    this.audio.addEventListener('waiting', () => {
      if (!this.wantPlaying) return;
      this.recoveringFromStall = true;
      clearTimeout(this.stallTimer);
      this.stallTimer = setTimeout(() => {
        if (this.wantPlaying && this.audio.paused && this.audio.readyState >= 2) {
          this.audio.play().catch(() => {});
        }
      }, 3500);
    });

    this.audio.addEventListener('stalled', () => {
      if (!this.wantPlaying) return;
      this.recoveringFromStall = true;
      clearTimeout(this.stallTimer);
      this.stallTimer = setTimeout(() => {
        if (this.wantPlaying && this.audio.paused && this.audio.readyState >= 2) {
          this.audio.play().catch(() => {});
        }
      }, 3500);
    });

    this.audio.addEventListener('canplay', () => {
      if (this.wantPlaying && this.recoveringFromStall && this.audio.paused) {
        this.audio.play().catch(() => {});
      }
    });

    this.audio.addEventListener('pause', () => {
      if ('mediaSession' in navigator) {
        navigator.mediaSession.playbackState = 'paused';
      }
      this.saveSettings();
      this.onUpdate();
    });

    this.audio.addEventListener('timeupdate', () => {
      const sec = Math.floor(this.audio.currentTime || 0);
      if (Math.abs(sec - lastSavedSecond) >= 5) {
        lastSavedSecond = sec;
        this.saveSettings();
      }
      this.onUpdate(true);
    });

    this.audio.addEventListener('loadedmetadata', () => {
      this.updateMediaPositionState();
      this.onUpdate();
    });

    this.audio.addEventListener('ended', () => {
      if (this.sleepEndOfTrack) {
        this.wantPlaying = false;
        this.sleepEndOfTrack = false;
        this.onUpdate();
        this.onToast('Đã hết bài — nhạc đã tự dừng theo hẹn giờ.');
        return;
      }
      this.next(false);
    });

    this.audio.addEventListener('error', () => {
      this.consecutiveErrors++;
      if (this.consecutiveErrors < Math.min(this.queue.length, 5)) {
        this.onToast('Lỗi phát bài này, đang chuyển bài tiếp theo...');
        setTimeout(() => this.next(false), 700);
      } else {
        this.onToast('Không tải được nhạc. Hãy kiểm tra mạng hoặc dùng nhạc Offline.');
      }
    });
  }

  updateMediaSessionMetadata(track) {
    if (!('mediaSession' in navigator) || !track) return;
    const artworkSrc = track.cover ? encodeAssetPath(track.cover) : './icons/icon-512.png';
    const absArt = new URL(artworkSrc, window.location.href).href;

    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: track.title,
        artist: track.artist || 'Nhạc cá nhân',
        album: track.playlistName || track.album || 'Nhạc Của Chúng Mình',
        artwork: [
          { src: absArt, sizes: '512x512', type: 'image/png' },
        ],
      });
    } catch {}
  }

  updateMediaPositionState() {
    if (!('mediaSession' in navigator) || !navigator.mediaSession.setPositionState) return;
    const duration = this.audio.duration;
    if (!Number.isFinite(duration) || duration <= 0) return;
    try {
      navigator.mediaSession.setPositionState({
        duration,
        playbackRate: this.audio.playbackRate || 1,
        position: Math.min(this.audio.currentTime || 0, duration),
      });
    } catch {}
  }

  bindMediaSession() {
    if (!('mediaSession' in navigator)) return;
    const safeHandler = (action, fn) => {
      try {
        navigator.mediaSession.setActionHandler(action, fn);
      } catch {}
    };

    safeHandler('play', () => this.togglePlay());
    safeHandler('pause', () => this.togglePlay());
    safeHandler('previoustrack', () => this.prev());
    safeHandler('nexttrack', () => this.next(true));
    safeHandler('seekto', (details) => {
      if (details && Number.isFinite(details.seekTime)) {
        this.audio.currentTime = details.seekTime;
        this.updateMediaPositionState();
      }
    });
    safeHandler('seekbackward', (details) => {
      const skip = details?.seekOffset || 10;
      this.audio.currentTime = Math.max(0, (this.audio.currentTime || 0) - skip);
      this.updateMediaPositionState();
    });
    safeHandler('seekforward', (details) => {
      const skip = details?.seekOffset || 10;
      const max = Number.isFinite(this.audio.duration) ? this.audio.duration : Infinity;
      this.audio.currentTime = Math.min(max, (this.audio.currentTime || 0) + skip);
      this.updateMediaPositionState();
    });
  }
}
