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

class MusicApp {
  constructor() {
    this.catalog = { playlists: [], tracks: [] };
    this.activeTab = 'library';
    this.selectedPlaylistId = null;
    this.searchQuery = '';
    this.searchFilter = 'all'; // 'all' | 'favorites' | 'offline' | playlistId
    this.isSeeking = false;
    this.downloadAbort = null;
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
    // Bottom nav tabs
    document.querySelectorAll('.nav-item').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.switchTab(btn.dataset.tab);
      });
    });

    // Refresh catalog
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

    // Playlist detail navigation & actions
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

    // Search
    const searchInput = el('search-input');
    const clearBtn = el('btn-clear-search');
    searchInput.addEventListener('input', () => {
      this.searchQuery = searchInput.value;
      clearBtn.classList.toggle('hidden', !this.searchQuery);
      this.renderSearchTracks();
    });

    clearBtn.addEventListener('click', () => {
      searchInput.value = '';
      this.searchQuery = '';
      clearBtn.classList.add('hidden');
      this.renderSearchTracks();
      searchInput.focus();
    });

    // Offline & Settings
    el('btn-download-all').addEventListener('click', () => {
      this.startBatchDownload(this.catalog.tracks);
    });

    el('btn-cancel-download').addEventListener('click', () => {
      if (this.downloadAbort) {
        this.downloadAbort.abort();
      }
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
    if (tab === 'search') {
      this.renderSearchChips();
      this.renderSearchTracks();
    } else if (tab === 'offline') {
      this.renderOfflineView();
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
        ? `${total} bài hát · ${formatBytes(totalBytes)}`
        : 'Chưa có bài hát nào';

    el('hero-summary').textContent =
      total > 0
        ? `${total} bài sẵn sàng · Bấm 1 chạm để chạy ngay`
        : 'Thêm nhạc vào thư mục music/ để bắt đầu';

    el('empty-library-card').classList.toggle('hidden', total > 0);
    this.renderLibrary();
    this.renderSearchChips();
    this.renderSearchTracks();
    this.renderOfflineView();
    this.handlePlayerUpdate(false);
  }

  renderLibrary() {
    const gridWrap = el('playlist-grid-wrap');
    const detailWrap = el('playlist-detail-wrap');

    const stats = this.player.getOfflineStats();
    el('offline-badge-summary').textContent = `${stats.count} bài offline`;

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

  renderSearchChips() {
    const container = el('filter-chips');
    container.innerHTML = '';

    const chips = [
      { id: 'all', label: 'Tất cả' },
      { id: 'favorites', label: '❤️ Yêu thích' },
      { id: 'offline', label: '⬇ Offline' },
      ...this.catalog.playlists.map((p) => ({ id: p.id, label: p.name })),
    ];

    for (const item of chips) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `chip ${this.searchFilter === item.id ? 'active' : ''}`;
      btn.textContent = item.label;
      btn.addEventListener('click', () => {
        this.searchFilter = item.id;
        this.renderSearchChips();
        this.renderSearchTracks();
      });
      container.appendChild(btn);
    }
  }

  renderSearchTracks() {
    const q = normalizeText(this.searchQuery);
    let filtered = this.catalog.tracks;

    if (this.searchFilter === 'favorites') {
      filtered = filtered.filter((t) => this.player.isFavorite(t.id));
    } else if (this.searchFilter === 'offline') {
      filtered = filtered.filter((t) => this.player.isTrackOffline(t));
    } else if (this.searchFilter !== 'all') {
      filtered = filtered.filter((t) => t.playlistId === this.searchFilter);
    }

    if (q) {
      filtered = filtered.filter((t) => {
        const hay = normalizeText(`${t.title} ${t.artist} ${t.playlistName}`);
        return hay.includes(q);
      });
    }

    el('search-result-count').textContent = `${filtered.length} bài hát`;
    const activeChip = this.getPlaylistById(this.searchFilter);
    const label = activeChip ? activeChip.name : 'Tìm kiếm';
    this.renderTrackRows(el('search-track-list'), filtered, label);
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

    // Update progress bars
    const dur = audio.duration;
    const pos = audio.currentTime || 0;
    const pct = Number.isFinite(dur) && dur > 0 ? Math.min(100, (pos / dur) * 100) : 0;

    el('mini-progress-fill').style.width = `${pct}%`;
    if (!this.isSeeking) {
      el('seek-slider').value = String(pct);
      el('time-current').textContent = formatTime(pos);
    }
    el('time-total').textContent = formatTime(dur);

    if (timeOnly) return;

    const mini = el('mini-player');
    if (!current) {
      mini.classList.add('hidden');
      return;
    }
    mini.classList.remove('hidden');

    // Play/Pause icons sync
    const paused = audio.paused;
    document.querySelectorAll('.icon-play').forEach((n) => n.classList.toggle('hidden', !paused));
    document.querySelectorAll('.icon-pause').forEach((n) => n.classList.toggle('hidden', paused));

    // Mini player text & cover
    el('mini-title').textContent = current.title;
    el('mini-artist').textContent = current.artist;
    this.setCoverContent(el('mini-cover'), current, '🎵');

    // Full player text & cover
    el('full-playlist-name').textContent = this.player.sourceLabel;
    el('full-title').textContent = current.title;
    el('full-artist').textContent = current.artist;
    el('lock-now-playing').textContent = `${current.title} — ${current.artist}`;
    this.setCoverContent(el('full-artwork'), current, '🎵');

    // Favorite & Offline pills
    const isFav = this.player.isFavorite(current.id);
    const favBtn = el('btn-full-fav');
    favBtn.textContent = isFav ? '♥' : '♡';
    favBtn.classList.toggle('is-fav', isFav);

    const isOff = this.player.isTrackOffline(current);
    const offBtn = el('btn-full-offline');
    offBtn.textContent = isOff ? '✓ Offline' : '⬇ Lưu Offline';
    offBtn.classList.toggle('is-offline', isOff);

    // Shuffle & Repeat state
    el('btn-shuffle').classList.toggle('active', this.player.shuffle);
    el('btn-repeat').classList.toggle('active', this.player.repeat !== 'off');
    el('repeat-one-badge').classList.toggle('hidden', this.player.repeat !== 'one');

    // Next up preview
    const nextTrack = this.player.getNextTrackPreview();
    el('next-up-text').textContent = this.player.shuffle
      ? 'Tiếp theo: Phát ngẫu nhiên'
      : nextTrack
        ? `Tiếp theo: ${nextTrack.title}`
        : 'Tiếp theo: Hết danh sách';

    // Re-render active list highlights & offline counts
    if (this.activeTab === 'library') {
      this.renderLibrary();
    } else if (this.activeTab === 'search') {
      this.renderSearchTracks();
    } else if (this.activeTab === 'offline') {
      this.renderOfflineView();
    }
  }
}

window.addEventListener('DOMContentLoaded', () => {
  new MusicApp();
});
