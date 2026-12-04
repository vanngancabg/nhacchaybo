import { API_BASE_URL } from './config.js';
import {
  MusicPlayer,
  encodeAssetPath,
  formatTime,
  formatBytes,
} from './player.js';

const el = (id) => document.getElementById(id);

function normalizeText(str) {
  return (str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .trim();
}

const PLAYLIST_EMOJIS = ['🏃', '💖', '🎧', '🌙', '🔥', '🎶'];
const CATALOG_CACHE_KEY = 'music_r2_catalog_cache_v2';
const UPLOAD_PIN_KEY = 'music_upload_pin_v1';
const RADIO_API_BASE = 'https://de1.api.radio-browser.info/json/stations/search';

class MusicApp {
  constructor() {
    this.catalog = { playlists: [], tracks: [] };
    this.activeTab = 'library';
    this.selectedPlaylistId = null;
    this.librarySearchQuery = '';

    this.radioStations = [];
    this.radioTag = 'remix';
    this.radioLoadedOnce = false;
    this.radioLoading = false;

    this.isSeeking = false;
    this.downloadAbort = null;
    this.isUploading = false;
    this.deferredInstallPrompt = null;
    this.toastTimer = null;
    this.unlockTimer = null;

    this.player = new MusicPlayer(el('audio-el'), {
      onUpdate: (timeOnly) => this.handlePlayerUpdate(timeOnly),
      onToast: (msg) => this.showToast(msg),
    });

    this.bindUI();
    this.init();
  }

  async init() {
    this.registerServiceWorker();
    this.restoreSavedPin();
    await this.player.refreshOfflineIndex();
    await this.loadCatalog(false);
    this.restoreLastTrack();
  }

  registerServiceWorker() {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      this.deferredInstallPrompt = e;
      el('btn-install-pwa').classList.remove('hidden');
    });
  }

  restoreSavedPin() {
    try {
      const savedPin = localStorage.getItem(UPLOAD_PIN_KEY);
      if (savedPin) {
        el('upload-pin-input').value = savedPin;
      }
    } catch {}
  }

  async loadCatalog(forceRefresh = false) {
    const btnRefresh = el('btn-refresh');
    if (forceRefresh) btnRefresh.classList.add('spinning');

    try {
      const url = `${API_BASE_URL}/catalog`;
      const res = await fetch(url, { cache: 'no-store' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.json();
      const nextCatalog = {
        playlists: Array.isArray(data.playlists) ? data.playlists : [],
        tracks: Array.isArray(data.tracks) ? data.tracks : [],
      };
      try {
        localStorage.setItem(CATALOG_CACHE_KEY, JSON.stringify(nextCatalog));
      } catch {}

      this.catalog = nextCatalog;
      this.player.setCatalog(this.catalog);
      await this.player.refreshOfflineIndex();
      this.renderAll();
      if (forceRefresh) {
        this.showToast(`Đã làm mới: ${this.catalog.tracks.length} bài hát`);
      }
    } catch {
      let restored = false;
      try {
        const cachedRaw = localStorage.getItem(CATALOG_CACHE_KEY);
        if (cachedRaw) {
          const cached = JSON.parse(cachedRaw);
          if (Array.isArray(cached?.playlists)) {
            this.catalog = cached;
            this.player.setCatalog(this.catalog);
            await this.player.refreshOfflineIndex();
            this.renderAll();
            restored = true;
          }
        }
      } catch {}
      if (!restored) {
        this.showToast('Không tải được danh sách nhạc từ Cloudflare R2.');
      }
    } finally {
      btnRefresh.classList.remove('spinning');
    }
  }

  restoreLastTrack() {
    const saved = this.player.getSavedState();
    if (!saved?.lastTrackId || this.catalog.tracks.length === 0) return;
    const idx = this.catalog.tracks.findIndex((t) => t.id === saved.lastTrackId);
    if (idx !== -1) {
      this.player.loadTrackOnly(
        this.catalog.tracks,
        idx,
        saved.sourceLabel || 'Thư viện',
        saved.lastPosition || 0
      );
    }
  }

  showToast(message) {
    const toast = el('toast');
    toast.textContent = message;
    toast.classList.add('show');
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => toast.classList.remove('show'), 2600);
  }

  bindUI() {
    // Bottom nav (3 tabs)
    document.querySelectorAll('.nav-item').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.switchTab(btn.dataset.tab);
      });
    });

    // Refresh
    el('btn-refresh').addEventListener('click', () => this.loadCatalog(true));

    // Hero buttons
    el('btn-run-shuffle').addEventListener('click', () => {
      this.player.playQueue(this.catalog.tracks, 0, {
        sourceLabel: 'Phát ngẫu nhiên (Tất cả)',
        shuffle: true,
      });
    });

    el('btn-play-favorites').addEventListener('click', () => {
      const favTracks = this.catalog.tracks.filter((t) => this.player.isFavorite(t.id));
      if (favTracks.length === 0) {
        this.showToast('Hãy bấm ❤️ ở bài hát bất kỳ để thêm vào Yêu thích.');
        return;
      }
      this.player.playQueue(favTracks, 0, {
        sourceLabel: 'Bài hát Yêu thích',
        shuffle: false,
      });
    });

    // Library quick filter
    const libInput = el('library-search-input');
    const clearLibBtn = el('btn-clear-lib-search');
    libInput.addEventListener('input', () => {
      this.librarySearchQuery = libInput.value;
      clearLibBtn.classList.toggle('hidden', !this.librarySearchQuery);
      this.renderLibrary();
    });
    clearLibBtn.addEventListener('click', () => {
      libInput.value = '';
      this.librarySearchQuery = '';
      clearLibBtn.classList.add('hidden');
      this.renderLibrary();
    });

    // Playlist detail
    el('btn-back-library').addEventListener('click', () => {
      this.selectedPlaylistId = null;
      this.renderLibrary();
    });

    el('btn-detail-play-all').addEventListener('click', () => {
      const tracks = this.getPlaylistTracks(this.selectedPlaylistId);
      const pl = this.getPlaylistById(this.selectedPlaylistId);
      this.player.playQueue(tracks, 0, {
        sourceLabel: pl ? pl.name : 'Playlist',
        shuffle: false,
      });
    });

    el('btn-detail-shuffle').addEventListener('click', () => {
      const tracks = this.getPlaylistTracks(this.selectedPlaylistId);
      const pl = this.getPlaylistById(this.selectedPlaylistId);
      this.player.playQueue(tracks, 0, {
        sourceLabel: pl ? pl.name : 'Playlist',
        shuffle: true,
      });
    });

    el('btn-detail-offline').addEventListener('click', () => {
      const tracks = this.getPlaylistTracks(this.selectedPlaylistId);
      this.startBatchDownload(tracks);
    });

    // Tab 2: Discover (Zing MP3 / NCT / YouTube + Radio DJ 24/7)
    const discoverInput = el('discover-search-input');
    const clearDiscoverBtn = el('btn-clear-discover');
    discoverInput.addEventListener('input', () => {
      clearDiscoverBtn.classList.toggle('hidden', !discoverInput.value);
    });
    clearDiscoverBtn.addEventListener('click', () => {
      discoverInput.value = '';
      clearDiscoverBtn.classList.add('hidden');
      discoverInput.focus();
    });

    document.querySelectorAll('#discover-chips .chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        discoverInput.value = chip.dataset.query || '';
        clearDiscoverBtn.classList.toggle('hidden', !discoverInput.value);
      });
    });

    el('btn-open-zing').addEventListener('click', () => this.openExternalSearch('zing'));
    el('btn-open-nct').addEventListener('click', () => this.openExternalSearch('nct'));
    el('btn-open-yt').addEventListener('click', () => this.openExternalSearch('yt'));

    document.querySelectorAll('#radio-tags .chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        const tag = chip.dataset.tag;
        document.querySelectorAll('#radio-tags .chip').forEach((c) => {
          c.classList.toggle('active', c.dataset.tag === tag);
        });
        this.radioTag = tag;
        this.fetchRadioStations(tag);
      });
    });

    // Tab 3: Upload to R2
    el('upload-folder-select').addEventListener('change', (e) => {
      const isNew = e.target.value === '__new__';
      el('upload-new-folder').classList.toggle('hidden', !isNew);
      if (isNew) el('upload-new-folder').focus();
    });

    el('upload-file-input').addEventListener('change', (e) => {
      const files = [...(e.target.files || [])];
      if (files.length === 0) {
        el('upload-file-summary').textContent = 'Chưa chọn file nào';
        el('upload-single-meta').classList.add('hidden');
        return;
      }
      const totalSize = files.reduce((s, f) => s + f.size, 0);
      el('upload-file-summary').textContent = `Đã chọn ${files.length} bài (${formatBytes(totalSize)})`;
      el('upload-single-meta').classList.toggle('hidden', files.length !== 1);
    });

    el('upload-form').addEventListener('submit', (e) => {
      e.preventDefault();
      this.handleUploadSubmit();
    });

    // Tab 3: Offline & Timer
    el('btn-download-all').addEventListener('click', () => {
      this.startBatchDownload(this.catalog.tracks);
    });

    el('btn-cancel-download').addEventListener('click', () => {
      if (this.downloadAbort) this.downloadAbort.abort();
    });

    el('btn-clear-offline').addEventListener('click', async () => {
      if (this.player.offlineUrls.size === 0) {
        this.showToast('Chưa có bài hát Offline nào trên máy.');
        return;
      }
      await this.player.clearAllOffline();
      this.renderAll();
    });

    document.querySelectorAll('.timer-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.player.setSleepTimer(btn.dataset.minutes);
        this.renderSleepTimerUI();
      });
    });

    el('btn-install-pwa').addEventListener('click', async () => {
      if (!this.deferredInstallPrompt) return;
      this.deferredInstallPrompt.prompt();
      await this.deferredInstallPrompt.userChoice;
      this.deferredInstallPrompt = null;
      el('btn-install-pwa').classList.add('hidden');
    });

    // Mini & Full Player controls
    el('btn-open-full').addEventListener('click', () => this.openFullPlayer(true));
    el('btn-close-full').addEventListener('click', () => this.openFullPlayer(false));
    el('btn-mini-play').addEventListener('click', () => this.player.togglePlay());
    el('btn-mini-next').addEventListener('click', () => this.player.next(true));

    el('btn-full-play').addEventListener('click', () => this.player.togglePlay());
    el('btn-prev').addEventListener('click', () => this.player.prev());
    el('btn-next').addEventListener('click', () => this.player.next(true));
    el('btn-shuffle').addEventListener('click', () => this.player.toggleShuffle());
    el('btn-repeat').addEventListener('click', () => this.player.cycleRepeat());

    el('btn-full-fav').addEventListener('click', () => {
      const current = this.player.getCurrentTrack();
      if (!current) return;
      const isFav = this.player.toggleFavorite(current.id);
      this.showToast(isFav ? 'Đã thêm vào Yêu thích' : 'Đã bỏ khỏi Yêu thích');
    });

    el('btn-full-offline').addEventListener('click', () => {
      const current = this.player.getCurrentTrack();
      if (current) this.player.toggleTrackOffline(current);
    });

    // Seek bar
    const seek = el('seek-slider');
    seek.addEventListener('input', () => {
      this.isSeeking = true;
      const dur = this.player.audio.duration;
      if (Number.isFinite(dur) && dur > 0) {
        el('time-current').textContent = formatTime((Number(seek.value) / 100) * dur);
      }
    });
    seek.addEventListener('change', () => {
      this.player.seekToPercent(Number(seek.value));
      this.isSeeking = false;
    });

    // Workout Touch Lock
    el('btn-touch-lock').addEventListener('click', () => {
      el('touch-lock-overlay').classList.remove('hidden');
    });

    const unlockBtn = el('btn-unlock-hold');
    const startHold = () => {
      unlockBtn.classList.add('holding');
      clearTimeout(this.unlockTimer);
      this.unlockTimer = setTimeout(() => {
        el('touch-lock-overlay').classList.add('hidden');
        unlockBtn.classList.remove('holding');
      }, 950);
    };
    const cancelHold = () => {
      unlockBtn.classList.remove('holding');
      clearTimeout(this.unlockTimer);
    };
    unlockBtn.addEventListener('pointerdown', startHold);
    unlockBtn.addEventListener('pointerup', cancelHold);
    unlockBtn.addEventListener('pointerleave', cancelHold);
    unlockBtn.addEventListener('pointercancel', cancelHold);
  }

  switchTab(tab) {
    this.activeTab = tab;
    document.querySelectorAll('.nav-item').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tab === tab);
    });
    document.querySelectorAll('.view').forEach((view) => {
      view.classList.toggle('active', view.id === `view-${tab}`);
    });
    if (tab === 'discover' && !this.radioLoadedOnce) {
      this.radioLoadedOnce = true;
      this.fetchRadioStations(this.radioTag);
    } else if (tab === 'offline') {
      this.renderOfflineView();
    }
  }

  openExternalSearch(platform) {
    let q = el('discover-search-input').value.trim();
    if (!q) q = 'nhạc trẻ remix chạy bộ';
    if (el('discover-add-remix').checked && !/remix|nonstop|vinahouse|mix/i.test(q)) {
      q = `${q} remix`;
    }
    const encoded = encodeURIComponent(q);
    const urls = {
      zing: `https://zingmp3.vn/tim-kiem/tat-ca?q=${encoded}`,
      nct: `https://www.nhaccuatui.com/tim-kiem?q=${encoded}`,
      yt: `https://www.youtube.com/results?search_query=${encoded}`,
    };
    const targetUrl = urls[platform];
    if (targetUrl) {
      window.open(targetUrl, '_blank', 'noopener,noreferrer');
    }
  }

  async fetchRadioStations(tag) {
    if (this.radioLoading) return;
    this.radioLoading = true;
    const statusEl = el('radio-status');
    statusEl.textContent = 'Đang tải danh sách kênh Radio DJ...';

    try {
      const url = `${RADIO_API_BASE}?tag=${encodeURIComponent(tag)}&codec=MP3&hidebroken=true&limit=25&order=clickcount&reverse=true`;
      const res = await fetch(url);
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const rawList = await res.json();

      const seen = new Set();
      this.radioStations = (Array.isArray(rawList) ? rawList : [])
        .filter((s) => {
          if (!s || s.hls !== 0 || s.ssl_error !== 0) return false;
          const streamUrl = (s.url_resolved || s.url || '').trim();
          if (!streamUrl.startsWith('https://')) return false;
          // Bỏ qua các domain redirect hay lỗi Range/404 khi phát trực tiếp
          if (streamUrl.includes('rautemusik.fm') || seen.has(streamUrl)) return false;
          seen.add(streamUrl);
          return true;
        })
        .slice(0, 15)
        .map((s) => ({
          id: `radio-${s.stationuuid}`,
          title: (s.name || 'Radio DJ').trim().replace(/^[-_#\s]+/, ''),
          artist: `${s.countrycode || 'INT'} · ${s.bitrate || 128}kbps MP3`,
          album: 'Radio DJ 24/7',
          playlistId: 'radio',
          playlistName: 'Radio DJ 24/7',
          path: '',
          streamUrl: (s.url_resolved || s.url).trim(),
          cover: s.favicon && s.favicon.startsWith('https://') ? s.favicon : null,
          duration: 0,
          size: 0,
          isOnline: true,
          isLive: true,
        }));

      statusEl.textContent =
        this.radioStations.length > 0
          ? `${this.radioStations.length} kênh Radio 24/7 sẵn sàng phát nền`
          : 'Không tìm thấy kênh Radio nào cho chủ đề này.';
      this.renderRadioStations();
    } catch {
      statusEl.textContent = 'Không tải được danh sách Radio. Kiểm tra lại mạng.';
    } finally {
      this.radioLoading = false;
    }
  }

  renderRadioStations() {
    const container = el('radio-station-list');
    container.innerHTML = '';
    const current = this.player.getCurrentTrack();

    if (this.radioStations.length === 0) return;

    this.radioStations.forEach((station, idx) => {
      const row = document.createElement('div');
      const isPlaying = current && current.id === station.id;
      row.className = `track-row ${isPlaying ? 'is-playing' : ''}`;
      row.addEventListener('click', () => {
        this.player.playQueue(this.radioStations, idx, {
          sourceLabel: 'Radio DJ 24/7',
          shuffle: false,
        });
      });

      const cover = document.createElement('div');
      cover.className = 'track-cover';
      if (station.cover) {
        const img = document.createElement('img');
        img.src = station.cover;
        img.alt = station.title;
        img.loading = 'lazy';
        img.onerror = () => {
          cover.textContent = isPlaying ? '🔊' : '📻';
        };
        cover.appendChild(img);
      } else {
        cover.textContent = isPlaying ? '🔊' : '📻';
      }

      const body = document.createElement('div');
      body.className = 'track-body';
      const title = document.createElement('div');
      title.className = 'track-title';
      title.textContent = station.title;

      const sub = document.createElement('div');
      sub.className = 'track-sub';
      sub.textContent = station.artist;
      body.append(title, sub);

      const badge = document.createElement('span');
      badge.className = 'online-badge-pill';
      badge.textContent = isPlaying ? 'LIVE' : 'Radio';

      row.append(cover, body, badge);
      container.appendChild(row);
    });
  }

  async handleUploadSubmit() {
    if (this.isUploading) return;

    const fileInput = el('upload-file-input');
    const files = [...(fileInput.files || [])];
    if (files.length === 0) {
      this.showToast('Vui lòng chọn ít nhất 1 file nhạc.');
      return;
    }

    const selectVal = el('upload-folder-select').value;
    let folder = selectVal;
    if (selectVal === '__new__') {
      folder = el('upload-new-folder').value.trim();
      if (!folder) {
        this.showToast('Vui lòng nhập tên thư mục Playlist mới.');
        return;
      }
    }

    const pin = el('upload-pin-input').value.trim();
    if (!pin) {
      this.showToast('Vui lòng nhập mã PIN bảo mật.');
      return;
    }

    try {
      if (el('upload-remember-pin').checked) {
        localStorage.setItem(UPLOAD_PIN_KEY, pin);
      } else {
        localStorage.removeItem(UPLOAD_PIN_KEY);
      }
    } catch {}

    this.isUploading = true;
    const submitBtn = el('btn-upload-submit');
    submitBtn.disabled = true;
    const wrap = el('upload-progress-wrap');
    const textEl = el('upload-progress-text');
    const barEl = el('upload-progress-bar');
    wrap.classList.remove('hidden');
    barEl.style.width = '0%';

    const customTitle = files.length === 1 ? el('upload-title-input').value.trim() : '';
    const customArtist = files.length === 1 ? el('upload-artist-input').value.trim() : '';

    let uploadedCount = 0;
    let failedMsg = '';

    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      textEl.textContent = `Đang tải lên (${i + 1}/${files.length}): ${file.name}`;
      const form = new FormData();
      form.append('folder', folder);
      form.append('file', file);
      if (customTitle) form.append('title', customTitle);
      if (customArtist) form.append('artist', customArtist);

      try {
        const res = await fetch(`${API_BASE_URL}/upload`, {
          method: 'POST',
          headers: { 'X-Upload-Pin': pin },
          body: form,
        });
        const result = await res.json().catch(() => ({}));
        if (!res.ok) {
          failedMsg = result.error || `Lỗi tải file (${res.status})`;
          if (res.status === 401) break;
        } else {
          uploadedCount++;
        }
      } catch {
        failedMsg = 'Mất kết nối khi đang tải lên.';
        break;
      }
      barEl.style.width = `${Math.round(((i + 1) / files.length) * 100)}%`;
    }

    this.isUploading = false;
    submitBtn.disabled = false;
    wrap.classList.add('hidden');

    if (uploadedCount > 0) {
      fileInput.value = '';
      el('upload-file-summary').textContent = 'Chưa chọn file nào';
      el('upload-title-input').value = '';
      el('upload-artist-input').value = '';
      el('upload-single-meta').classList.add('hidden');
      if (selectVal === '__new__') {
        el('upload-new-folder').value = '';
        el('upload-new-folder').classList.add('hidden');
      }
      await this.loadCatalog(true);
      this.showToast(`Đã tải lên ${uploadedCount}/${files.length} bài vào kho R2!`);
    } else if (failedMsg) {
      this.showToast(failedMsg);
    }
  }

  openFullPlayer(open) {
    const full = el('full-player');
    full.classList.toggle('open', open);
    full.setAttribute('aria-hidden', String(!open));
    if (!open) {
      el('touch-lock-overlay').classList.add('hidden');
    }
  }

  getPlaylistById(id) {
    return this.catalog.playlists.find((p) => p.id === id) || null;
  }

  getPlaylistTracks(playlistId) {
    return this.catalog.tracks.filter((t) => t.playlistId === playlistId);
  }

  async startBatchDownload(tracks) {
    if (!tracks || tracks.length === 0) {
      this.showToast('Không có bài hát nào để tải.');
      return;
    }
    if (this.downloadAbort) {
      this.showToast('Đang có tiến trình tải khác...');
      return;
    }

    this.switchTab('offline');
    const wrap = el('download-progress-wrap');
    const textEl = el('download-progress-text');
    const barEl = el('download-progress-bar');

    this.downloadAbort = new AbortController();
    wrap.classList.remove('hidden');
    barEl.style.width = '0%';
    textEl.textContent = `Đang chuẩn bị tải ${tracks.length} bài...`;

    const result = await this.player.downloadTracksOffline(
      tracks,
      (done, total, track) => {
        const pct = Math.round((done / total) * 100);
        barEl.style.width = `${pct}%`;
        textEl.textContent = `Đã lưu ${done}/${total}: ${track.title}`;
      },
      this.downloadAbort.signal
    );

    const aborted = this.downloadAbort.signal.aborted;
    this.downloadAbort = null;
    wrap.classList.add('hidden');

    if (aborted) {
      this.showToast(`Đã dừng tải (${result.saved}/${result.total} bài)`);
    } else if (result.failed > 0 && result.saved === 0) {
      this.showToast('Không tải được bài nào. Kiểm tra lại kết nối mạng.');
    } else if (result.failed > 0) {
      this.showToast(`Đã lưu ${result.saved}/${result.total} bài (${result.failed} bài lỗi).`);
    } else {
      this.showToast(`Hoàn tất! Đã lưu ${result.saved} bài nghe Offline.`);
    }
    this.renderAll();
  }

  renderAll() {
    const total = this.catalog.tracks.length;
    const totalBytes = this.catalog.tracks.reduce((sum, t) => sum + (t.size || 0), 0);
    el('header-subtitle').textContent =
      total > 0
        ? `${total} bài cá nhân · ${formatBytes(totalBytes)}`
        : 'Kho cá nhân chưa có bài · Có thể nghe Online';

    el('hero-summary').textContent =
      total > 0
        ? `${total} bài sẵn sàng · Bấm 1 chạm để chạy ngay`
        : 'Thêm nhạc ở tab Offline & Thêm hoặc nghe Online';

    el('empty-library-card').classList.toggle('hidden', total > 0);
    this.renderUploadFolderOptions();
    this.renderLibrary();
    this.renderOfflineView();
    this.handlePlayerUpdate(false);
  }

  renderUploadFolderOptions() {
    const select = el('upload-folder-select');
    const prev = select.value;
    select.innerHTML = '';

    const folders = this.catalog.playlists
      .map((p) => p.folder || p.name)
      .filter((name) => name && name !== 'music');

    const defaults = ['01 - Chạy bộ', '02 - Nhạc của Vợ', '03 - Nhạc của Chồng', '04 - Thư giãn'];
    const merged = [...new Set([...folders, ...defaults])];

    for (const folder of merged) {
      const opt = document.createElement('option');
      opt.value = folder;
      opt.textContent = folder;
      select.appendChild(opt);
    }

    const newOpt = document.createElement('option');
    newOpt.value = '__new__';
    newOpt.textContent = '+ Tạo thư mục Playlist mới...';
    select.appendChild(newOpt);

    if (prev && [...select.options].some((o) => o.value === prev)) {
      select.value = prev;
    }
  }

  renderLibrary() {
    const gridWrap = el('playlist-grid-wrap');
    const detailWrap = el('playlist-detail-wrap');
    const searchResultsWrap = el('library-search-results');

    const stats = this.player.getOfflineStats();
    el('offline-badge-summary').textContent = `${stats.count} bài offline`;

    const q = normalizeText(this.librarySearchQuery);
    if (q) {
      const matched = this.catalog.tracks.filter((t) =>
        normalizeText(`${t.title} ${t.artist} ${t.playlistName}`).includes(q)
      );
      searchResultsWrap.classList.remove('hidden');
      gridWrap.classList.add('hidden');
      detailWrap.classList.add('hidden');
      el('library-search-count').textContent = `${matched.length} bài`;
      this.renderTrackRows(el('library-search-list'), matched, 'Tìm trong kho');
      return;
    }
    searchResultsWrap.classList.add('hidden');

    if (this.selectedPlaylistId) {
      const pl = this.getPlaylistById(this.selectedPlaylistId);
      if (!pl) {
        this.selectedPlaylistId = null;
      } else {
        gridWrap.classList.add('hidden');
        detailWrap.classList.remove('hidden');
        const tracks = this.getPlaylistTracks(pl.id);
        el('detail-title').textContent = pl.name;
        el('detail-meta').textContent = `${tracks.length} bài · ${formatBytes(pl.totalBytes)}`;

        const allSaved =
          tracks.length > 0 && tracks.every((t) => this.player.isTrackOffline(t));
        const offBtn = el('btn-detail-offline');
        offBtn.textContent = allSaved ? '✓ Đã lưu Offline' : '⬇ Tải Offline';
        offBtn.classList.toggle('is-saved', allSaved);

        this.renderTrackRows(el('detail-track-list'), tracks, pl.name);
        return;
      }
    }

    gridWrap.classList.remove('hidden');
    detailWrap.classList.add('hidden');

    const grid = el('playlist-grid');
    grid.innerHTML = '';

    this.catalog.playlists.forEach((pl, idx) => {
      const tracks = this.getPlaylistTracks(pl.id);
      const firstCover = tracks.find((t) => t.cover)?.cover;
      const offlineCount = tracks.filter((t) => this.player.isTrackOffline(t)).length;

      const card = document.createElement('div');
      card.className = 'playlist-card';
      card.addEventListener('click', () => {
        this.selectedPlaylistId = pl.id;
        this.renderLibrary();
      });

      const art = document.createElement('div');
      art.className = 'playlist-art';
      if (firstCover) {
        const img = document.createElement('img');
        img.src = encodeAssetPath(firstCover);
        img.alt = pl.name;
        img.loading = 'lazy';
        art.appendChild(img);
      } else {
        art.textContent = PLAYLIST_EMOJIS[idx % PLAYLIST_EMOJIS.length];
      }

      const info = document.createElement('div');
      info.className = 'playlist-info';
      const name = document.createElement('div');
      name.className = 'playlist-name';
      name.textContent = pl.name;

      const meta = document.createElement('div');
      meta.className = 'playlist-meta';
      const offlineSuffix =
        offlineCount > 0 ? ` · ✓ ${offlineCount} offline` : '';
      meta.textContent = `${pl.trackCount} bài · ${formatBytes(pl.totalBytes)}${offlineSuffix}`;

      info.append(name, meta);

      const quickPlay = document.createElement('button');
      quickPlay.className = 'playlist-quick-btn';
      quickPlay.type = 'button';
      quickPlay.setAttribute('aria-label', `Phát ${pl.name}`);
      quickPlay.textContent = '▶';
      quickPlay.addEventListener('click', (e) => {
        e.stopPropagation();
        this.player.playQueue(tracks, 0, {
          sourceLabel: pl.name,
          shuffle: false,
        });
      });

      card.append(art, info, quickPlay);
      grid.appendChild(card);
    });
  }

  renderTrackRows(container, tracks, sourceLabel) {
    container.innerHTML = '';
    const current = this.player.getCurrentTrack();

    if (tracks.length === 0) {
      const p = document.createElement('p');
      p.className = 'muted-text';
      p.style.padding = '12px 4px';
      p.textContent = 'Không có bài hát nào phù hợp.';
      container.appendChild(p);
      return;
    }

    tracks.forEach((track, idx) => {
      const row = document.createElement('div');
      const isPlaying = current && current.id === track.id;
      row.className = `track-row ${isPlaying ? 'is-playing' : ''}`;
      row.addEventListener('click', () => {
        this.player.playQueue(tracks, idx, { sourceLabel, shuffle: false });
      });

      const cover = document.createElement('div');
      cover.className = 'track-cover';
      if (track.cover) {
        const img = document.createElement('img');
        img.src = encodeAssetPath(track.cover);
        img.alt = track.title;
        img.loading = 'lazy';
        cover.appendChild(img);
      } else {
        cover.textContent = isPlaying ? '🔊' : '🎵';
      }

      const body = document.createElement('div');
      body.className = 'track-body';
      const title = document.createElement('div');
      title.className = 'track-title';
      title.textContent = track.title;

      const sub = document.createElement('div');
      sub.className = 'track-sub';
      sub.textContent = `${track.artist} · ${track.playlistName}`;
      body.append(title, sub);

      const actions = document.createElement('div');
      actions.className = 'track-actions';

      const isOff = this.player.isTrackOffline(track);
      const offBtn = document.createElement('button');
      offBtn.type = 'button';
      offBtn.className = `row-icon-btn ${isOff ? 'is-offline' : ''}`;
      offBtn.title = isOff ? 'Đã lưu Offline' : 'Lưu Offline';
      offBtn.textContent = isOff ? '✓' : '⬇';
      offBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.player.toggleTrackOffline(track);
      });

      const isFav = this.player.isFavorite(track.id);
      const favBtn = document.createElement('button');
      favBtn.type = 'button';
      favBtn.className = `row-icon-btn ${isFav ? 'is-fav' : ''}`;
      favBtn.title = 'Yêu thích';
      favBtn.textContent = isFav ? '♥' : '♡';
      favBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.player.toggleFavorite(track.id);
      });

      actions.append(offBtn, favBtn);
      row.append(cover, body, actions);
      container.appendChild(row);
    });
  }

  renderOfflineView() {
    const stats = this.player.getOfflineStats();
    el('offline-count-big').textContent = `${stats.count} bài`;
    el('offline-size-big').textContent = formatBytes(stats.bytes);
    this.renderSleepTimerUI();
  }

  renderSleepTimerUI() {
    el('sleep-timer-status').textContent = this.player.getSleepTimerLabel();
  }

  setCoverContent(container, track, fallbackEmoji = '🎵') {
    if (track?.cover) {
      const existingImg = container.querySelector('img');
      const targetSrc = encodeAssetPath(track.cover);
      if (!existingImg || existingImg.getAttribute('src') !== targetSrc) {
        container.innerHTML = '';
        const img = document.createElement('img');
        img.src = targetSrc;
        img.alt = track.title;
        container.appendChild(img);
      }
    } else {
      container.textContent = fallbackEmoji;
    }
  }

  handlePlayerUpdate(timeOnly = false) {
    const current = this.player.getCurrentTrack();
    const audio = this.player.audio;

    const dur = audio.duration;
    const pos = audio.currentTime || 0;
    const pct = Number.isFinite(dur) && dur > 0 ? Math.min(100, (pos / dur) * 100) : 0;

    el('mini-progress-fill').style.width = `${pct}%`;
    if (!this.isSeeking) {
      el('seek-slider').value = String(pct);
      el('time-current').textContent = formatTime(pos);
    }
    el('time-total').textContent = current?.isLive ? 'LIVE' : formatTime(dur);

    if (timeOnly) return;

    const mini = el('mini-player');
    if (!current) {
      mini.classList.add('hidden');
      return;
    }
    mini.classList.remove('hidden');

    const paused = audio.paused;
    document.querySelectorAll('.icon-play').forEach((n) => n.classList.toggle('hidden', !paused));
    document.querySelectorAll('.icon-pause').forEach((n) => n.classList.toggle('hidden', paused));

    el('mini-title').textContent = current.title;
    el('mini-artist').textContent = current.artist;
    this.setCoverContent(el('mini-cover'), current, current.isOnline ? '📻' : '🎵');

    el('full-playlist-name').textContent = this.player.sourceLabel;
    el('full-title').textContent = current.title;
    el('full-artist').textContent = current.artist;
    el('lock-now-playing').textContent = `${current.title} — ${current.artist}`;
    this.setCoverContent(el('full-artwork'), current, current.isOnline ? '📻' : '🎵');

    const favBtn = el('btn-full-fav');
    favBtn.classList.toggle('hidden', !!current.isOnline);
    if (!current.isOnline) {
      const isFav = this.player.isFavorite(current.id);
      favBtn.textContent = isFav ? '♥' : '♡';
      favBtn.classList.toggle('is-fav', isFav);
    }

    const offBtn = el('btn-full-offline');
    if (current.isOnline) {
      offBtn.textContent = current.isLive ? '📻 LIVE' : '🌐 Online';
      offBtn.classList.remove('is-offline');
    } else {
      const isOff = this.player.isTrackOffline(current);
      offBtn.textContent = isOff ? '✓ Offline' : '⬇ Lưu Offline';
      offBtn.classList.toggle('is-offline', isOff);
    }

    el('btn-shuffle').classList.toggle('active', this.player.shuffle);
    el('btn-repeat').classList.toggle('active', this.player.repeat !== 'off');
    el('repeat-one-badge').classList.toggle('hidden', this.player.repeat !== 'one');

    const nextTrack = this.player.getNextTrackPreview();
    el('next-up-text').textContent = this.player.shuffle
      ? 'Tiếp theo: Phát ngẫu nhiên'
      : nextTrack
        ? `Tiếp theo: ${nextTrack.title}`
        : 'Tiếp theo: Hết danh sách';

    if (this.activeTab === 'library') {
      this.renderLibrary();
    } else if (this.activeTab === 'discover') {
      this.renderRadioStations();
    } else if (this.activeTab === 'offline') {
      this.renderOfflineView();
    }
  }
}

window.addEventListener('DOMContentLoaded', () => {
  new MusicApp();
});
