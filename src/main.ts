import { MotoFugaGame } from './game';
import { GENRE_LABELS } from './audio';
import { WHEELIE_BALANCE } from './balance';
import { getNextTrack, getOrderedTracks } from './tracks';
import { getTrackRecord, saveRaceRecord } from './records';
import {
  BIKES,
  CAMERA_LABELS,
  CHARACTERS,
  type BikeId,
  type CameraMode,
  type GameScreen,
  type GameSnapshot,
  type MobileControlMode,
  type MusicGenre,
  type RiderId,
} from './types';

function formatTime(sec: number): string {
  const safe = Math.max(0, Number.isFinite(sec) ? sec : 0);
  const m = Math.floor(safe / 60);
  const s = Math.floor(safe % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

async function copyTextFallback(text: string): Promise<boolean> {
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // fall through to legacy execCommand fallback
    }
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    ta.style.pointerEvents = 'none';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

async function bootstrap(): Promise<void> {
  if (document.fonts && document.fonts.ready) {
    await document.fonts.ready;
  }

  const orderedTracks = getOrderedTracks();

  const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
  const hud = document.getElementById('hud')!;
  const touchControls = document.getElementById('touch-controls')!;
  const screenTitle = document.getElementById('screen-title')!;
  const screenPause = document.getElementById('screen-pause')!;
  const screenFinish = document.getElementById('screen-finish')!;
  const fxVignette = document.getElementById('fx-vignette')!;

  const btnStart = document.getElementById('btn-start') as HTMLButtonElement;
  const btnResume = document.getElementById('btn-resume') as HTMLButtonElement;
  const btnPauseRestart = document.getElementById('btn-pause-restart') as HTMLButtonElement;
  const btnFinishPrimary = document.getElementById('btn-finish-primary') as HTMLButtonElement;
  const btnFinishPrimaryLabel = document.getElementById('btn-finish-primary-label')!;
  const btnFinishPrimarySub = document.getElementById('btn-finish-primary-sub')!;
  const btnRestart = document.getElementById('btn-restart') as HTMLButtonElement;
  const btnFinishMenu = document.getElementById('btn-finish-menu') as HTMLButtonElement;
  const btnShare = document.getElementById('btn-share') as HTMLButtonElement;
  const shareFeedback = document.getElementById('share-feedback')!;
  const btnCameraCycle = document.getElementById('btn-camera-cycle') as HTMLButtonElement;
  const btnMusicCycle = document.getElementById('btn-music-cycle') as HTMLButtonElement;
  const btnMute = document.getElementById('btn-mute') as HTMLButtonElement;
  const btnPause = document.getElementById('btn-pause') as HTMLButtonElement;

  const hudPos = document.getElementById('hud-pos')!;
  const hudLap = document.getElementById('hud-lap')!;
  const hudPct = document.getElementById('hud-pct')!;
  const hudProgress = document.getElementById('hud-progress')!;
  const hudSpeed = document.getElementById('hud-speed')!;
  const hudNitroCard = document.getElementById('hud-nitro-card')!;
  const hudNitroLabel = document.getElementById('hud-nitro-label')!;
  const hudTurboPct = document.getElementById('hud-turbo-pct')!;
  const hudTurboFill = document.getElementById('hud-turbo-fill')!;
  const hudWantedCard = document.getElementById('hud-wanted-card')!;
  const hudWantedFill = document.getElementById('hud-wanted-fill')!;
  const hudWantedStars = Array.from(document.querySelectorAll<HTMLElement>('#hud-wanted-stars .wanted-star'));
  const hudCamLabel = document.getElementById('hud-cam-label')!;
  const hudMusicLabel = document.getElementById('hud-music-label')!;
  const calloutBanner = document.getElementById('callout-banner')!;
  const airHint = document.getElementById('air-hint')!;
  const countdownOverlay = document.getElementById('countdown-overlay')!;
  const countdownNum = document.getElementById('countdown-num')!;
  const controlsHint = document.getElementById('controls-hint')!;
  const wheelieMeter = document.getElementById('wheelie-meter');
  const wheelieFill = document.getElementById('wheelie-fill');
  const wheelieMarker = document.getElementById('wheelie-marker');
  const wheelieBonus = document.getElementById('wheelie-bonus');
  const wheelieBtn = document.getElementById('t-wheelie');

  const trackListEl = document.getElementById('track-list')!;
  const riderListEl = document.getElementById('rider-list')!;
  const bikeListEl = document.getElementById('bike-list')!;
  const statSpeedLabel = document.getElementById('stat-speed-label')!;
  const statSpeedBar = document.getElementById('stat-speed-bar')!;
  const statHandlingLabel = document.getElementById('stat-handling-label')!;
  const statHandlingBar = document.getElementById('stat-handling-bar')!;

  const finishHeadline = document.getElementById('finish-headline')!;
  const finishSub = document.getElementById('finish-sub')!;
  const statTime = document.getElementById('stat-time')!;
  const statTopSpeed = document.getElementById('stat-topspeed')!;
  const statNearMiss = document.getElementById('stat-nearmiss')!;
  const finishRecordRow = document.getElementById('finish-record-row')!;
  const finishRecordBadge = document.getElementById('finish-record-badge')!;
  const finishRecordBest = document.getElementById('finish-record-best')!;

  const isTouch = window.matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
  let selectedTrackId: string = orderedTracks[0].id;
  let selectedRider: RiderId = 'lucas';
  let selectedBike: BikeId = 'scooter';
  let selectedMobileMode: MobileControlMode = 'botoes';
  let nextTrackIdForFinish: string | null = null;
  let lastFinishSummary: { timeStr: string; pos: number; trackName: string } | null = null;
  let shareFeedbackTimer = 0;

  try {
    const saved = localStorage.getItem('motofuga_mobile_ctrl');
    if (saved === 'botoes' || saved === 'giroscopio') {
      selectedMobileMode = saved;
    }
  } catch {
    // ignore storage errors
  }

  let calloutTimer = 0;
  let crashFlashTimer = 0;

  const showShareFeedback = (msg: string) => {
    shareFeedback.textContent = msg;
    shareFeedback.classList.add('show');
    window.clearTimeout(shareFeedbackTimer);
    shareFeedbackTimer = window.setTimeout(() => {
      shareFeedback.classList.remove('show');
    }, 2200);
  };

  const updateControlsHint = () => {
    const wheelieTouchHint = WHEELIE_BALANCE.enabled ? ' &nbsp;•&nbsp; <strong>GRAU</strong> Empinar' : '';
    const wheelieDesktopHint = WHEELIE_BALANCE.enabled ? ' &nbsp;•&nbsp; <strong>E</strong> Grau' : '';
    if (isTouch) {
      if (selectedMobileMode === 'giroscopio') {
        controlsHint.innerHTML =
          `<strong>INCLINE O CELULAR</strong> Virar &nbsp;•&nbsp; <strong>FREIO / DRIFT</strong> Frear (reto) ou Drift (curva) &nbsp;•&nbsp; <strong>NITRO</strong> Toque curto (25%) ou segure/2x (Tudo)${wheelieTouchHint}`;
      } else {
        controlsHint.innerHTML =
          `<strong>DESLIZE ◀ ▶</strong> Virar &nbsp;•&nbsp; <strong>FREIO / DRIFT</strong> Frear (reto) ou Drift (curva) &nbsp;•&nbsp; <strong>NITRO</strong> Toque curto (25%) ou segure/2x (Tudo)${wheelieTouchHint}`;
      }
    } else {
      controlsHint.innerHTML =
        `<strong>W/S ou ↑/↓</strong> Acelerar / Frear / Ar &nbsp;•&nbsp; <strong>A/D ou ←/→</strong> Virar &nbsp;•&nbsp; <strong>SHIFT</strong> Freio / Drift &nbsp;•&nbsp; <strong>ESPAÇO</strong> Nitro (Toque 25% / Segure ou 2x Tudo)${wheelieDesktopHint} &nbsp;•&nbsp; <strong>C</strong> Câmera &nbsp;•&nbsp; <strong>M</strong> Música`;
    }
  };

  const playableCharacters = CHARACTERS.filter((c) => c.playable);

  const updateStatsDisplay = () => {
    const r = playableCharacters.find((item) => item.id === selectedRider) ?? playableCharacters[0];
    const b = BIKES.find((item) => item.id === selectedBike) ?? BIKES[0];
    const speedBonus = Math.round((r.topSpeedMod - 1.0) * 30);
    const handlingBonus = Math.round((r.handlingMod - 1.0) * 25);
    const speedVal = Math.max(1, Math.min(10, b.baseSpeedStat + speedBonus));
    const handVal = Math.max(1, Math.min(10, b.baseHandlingStat + handlingBonus));
    statSpeedLabel.textContent = `${speedVal}/10`;
    statSpeedBar.style.width = `${speedVal * 10}%`;
    statHandlingLabel.textContent = `${handVal}/10`;
    statHandlingBar.style.width = `${handVal * 10}%`;
  };

  const updateGenreButtons = (genre: MusicGenre) => {
    hudMusicLabel.textContent = GENRE_LABELS[genre];
    document.querySelectorAll<HTMLButtonElement>('.genre-btn').forEach((b) => {
      b.classList.toggle('selected', b.dataset.genre === genre);
    });
  };

  const updateMobileControlButtons = (mode: MobileControlMode) => {
    selectedMobileMode = mode;
    document.querySelectorAll<HTMLButtonElement>('.ctrl-btn').forEach((b) => {
      b.classList.toggle('selected', b.dataset.ctrl === mode);
    });
    touchControls.classList.toggle('gyro-mode', mode === 'giroscopio');
    hud.classList.toggle('gyro-mode', mode === 'giroscopio');
    updateControlsHint();
    try {
      localStorage.setItem('motofuga_mobile_ctrl', mode);
    } catch {
      // ignore storage errors
    }
  };

  const updateCameraLabel = (mode: CameraMode) => {
    hudCamLabel.textContent = CAMERA_LABELS[mode];
  };

  let syncTrackSelectionUI = () => {};

  const game = new MotoFugaGame(canvas, {
    onReady: () => {
      btnStart.disabled = false;
      btnStart.textContent = 'CORRER';
      btnStart.setAttribute('data-gate', 'ready');
    },
    onScreenChange: (screen: GameScreen) => {
      screenTitle.classList.toggle('hidden', screen !== 'title');
      screenPause.classList.toggle('hidden', screen !== 'paused');
      screenFinish.classList.toggle('hidden', screen !== 'gameover');
      hud.classList.toggle('visible', screen === 'playing' || screen === 'paused');
      const showTouch = screen === 'playing' && game.input.isCoarsePointer();
      const showWheelieUi = screen === 'playing' && WHEELIE_BALANCE.enabled;
      const isGyro = game.input.getMobileControlMode() === 'giroscopio';
      touchControls.classList.toggle('active', showTouch);
      touchControls.classList.toggle('wheelie-on', showWheelieUi);
      hud.classList.toggle('touch-on', showTouch);
      hud.classList.toggle('wheelie-on', showWheelieUi);
      touchControls.classList.toggle('gyro-mode', isGyro);
      hud.classList.toggle('gyro-mode', isGyro);
      if (!showWheelieUi) {
        wheelieMeter?.classList.remove('show', 'warning');
        wheelieBtn?.classList.remove('warning');
      }

      if (screen === 'title') {
        calloutBanner.classList.remove('show');
        fxVignette.style.opacity = '0';
        shareFeedback.classList.remove('show');
        selectedTrackId = game.getSnapshot().trackId;
        syncTrackSelectionUI();
      } else if (screen === 'playing') {
        calloutBanner.classList.remove('show');
        fxVignette.style.opacity = '0';
        shareFeedback.classList.remove('show');
      }

      if (screen === 'gameover') {
        const snap = game.getSnapshot();
        const timeStr = formatTime(snap.raceTime);
        lastFinishSummary = {
          timeStr,
          pos: snap.position,
          trackName: snap.trackName,
        };

        finishHeadline.textContent = `${snap.position}º LUGAR!`;
        finishSub.textContent =
          snap.position === 1
            ? snap.trackId === 'zona_rural'
              ? 'Vitória absoluta! Você dominou as estradas da Zona Rural!'
              : snap.trackId === 'freeway'
              ? 'Vitória absoluta! Você dominou a Freeway do fim da madrugada ao amanhecer!'
              : snap.trackId === 'circuito_completo'
              ? 'Vitória absoluta! Você dominou o Circuito Completo!'
              : 'Vitória absoluta! Você dominou a fuga costeira ao entardecer!'
            : snap.position <= 3
            ? 'Pódio garantido! Use mais derrapagens e rampas para buscar o 1º lugar.'
            : 'Os rivais escaparam desta vez. Colete mais nitros e corte o trânsito!';
        statTime.textContent = timeStr;
        statTopSpeed.textContent = `${snap.topSpeedKmh} KM/H`;
        statNearMiss.textContent = String(snap.nearMisses);

        // Save local record & update compact record badge
        const recordResult = saveRaceRecord(snap.trackId, snap.raceTime, snap.position, snap.score);
        if (recordResult) {
          finishRecordRow.classList.remove('hidden');
          if (recordResult.isNewBestTime && recordResult.isNewBestPos) {
            finishRecordBadge.textContent = '★ NOVO RECORDE';
            finishRecordBadge.classList.remove('hidden');
            finishRecordBest.textContent = `Melhor: ${recordResult.current.bestPos}º • ${formatTime(recordResult.current.bestTimeSec)}`;
          } else if (recordResult.isNewBestTime) {
            finishRecordBadge.textContent = '★ NOVO RECORDE DE TEMPO';
            finishRecordBadge.classList.remove('hidden');
            finishRecordBest.textContent = `Melhor posição: ${recordResult.current.bestPos}º`;
          } else if (recordResult.isNewBestPos) {
            finishRecordBadge.textContent = '★ NOVA MELHOR POSIÇÃO';
            finishRecordBadge.classList.remove('hidden');
            finishRecordBest.textContent = `Melhor tempo: ${formatTime(recordResult.current.bestTimeSec)}`;
          } else {
            finishRecordBadge.classList.add('hidden');
            finishRecordBest.textContent = `Melhor na pista: ${recordResult.current.bestPos}º • ${formatTime(recordResult.current.bestTimeSec)}`;
          }
        } else {
          const existing = getTrackRecord(snap.trackId);
          if (existing) {
            finishRecordRow.classList.remove('hidden');
            finishRecordBadge.classList.add('hidden');
            finishRecordBest.textContent = `Melhor na pista: ${existing.bestPos}º • ${formatTime(existing.bestTimeSec)}`;
          } else {
            finishRecordRow.classList.add('hidden');
          }
        }

        // Progression primary button: Next track or Return to Menu after final track
        const nextTrack = getNextTrack(snap.trackId);
        if (nextTrack) {
          nextTrackIdForFinish = nextTrack.id;
          btnFinishPrimaryLabel.textContent = 'PRÓXIMA PISTA';
          btnFinishPrimarySub.textContent = nextTrack.name;
          btnFinishPrimarySub.classList.remove('hidden');
        } else {
          nextTrackIdForFinish = null;
          btnFinishPrimaryLabel.textContent = 'VOLTAR AO MENU';
          btnFinishPrimarySub.textContent = '';
          btnFinishPrimarySub.classList.add('hidden');
        }
        shareFeedback.classList.remove('show');
      }
    },
    onHudUpdate: (snap: GameSnapshot) => {
      hudPos.textContent = `${snap.position}º`;
      hudLap.textContent = `${snap.lap}/${snap.totalLaps}`;
      hudPct.textContent = `${snap.progressPct}%`;
      hudProgress.style.width = `${snap.progressPct}%`;
      hudSpeed.textContent = String(snap.speedKmh);

      // Nitro bar (top-left)
      hudTurboPct.textContent = `${snap.turbo}%`;
      hudTurboFill.style.width = `${snap.turbo}%`;
      const isRed = snap.nitroMode === 'red';
      const isBlue = snap.nitroMode === 'blue';
      const superReady = !snap.turboActive && snap.turbo > 50;
      hudNitroCard.classList.toggle('active-red', isRed);
      hudNitroCard.classList.toggle('active-blue', isBlue);
      hudNitroCard.classList.toggle('super-ready', superReady);
      hudTurboFill.classList.toggle('active-red', isRed);
      hudTurboFill.classList.toggle('active-blue', isBlue);
      hudTurboFill.classList.toggle('super-ready', superReady);
      hudNitroLabel.textContent = isBlue ? 'SUPER NITRO' : isRed ? 'NITRO ATIVO' : 'NITRO';

      // Wanted bar (top-left)
      hudWantedFill.style.width = `${snap.wanted}%`;
      hudWantedCard.classList.toggle('chasing', snap.policeActive);
      hudWantedCard.classList.toggle('off-radar', Boolean(snap.offRadar));
      for (let i = 0; i < hudWantedStars.length; i++) {
        hudWantedStars[i].classList.toggle('lit', i < snap.wantedLevel);
      }

      // Keep touch-on synced if pointer becomes touch mid-race
      const showTouch = snap.screen === 'playing' && game.input.isCoarsePointer();
      const showWheelieUi = snap.screen === 'playing' && snap.wheelieEnabled;
      touchControls.classList.toggle('active', showTouch);
      touchControls.classList.toggle('wheelie-on', showWheelieUi);
      hud.classList.toggle('touch-on', showTouch);
      hud.classList.toggle('wheelie-on', showWheelieUi);

      // Compact Wheelie Balance Meter (shown ONLY while wheelieActive === true during active race)
      if (wheelieMeter) {
        const showMeter = showWheelieUi && snap.wheelieActive;
        wheelieMeter.classList.toggle('show', showMeter);
        wheelieMeter.classList.toggle('warning', showMeter && snap.wheelieWarning);
        wheelieBtn?.classList.toggle('warning', showMeter && snap.wheelieWarning);
        if (showMeter) {
          const pct = Math.max(0, Math.min(100, Math.round(snap.wheelieAngle * 100)));
          if (wheelieFill) wheelieFill.style.width = `${pct}%`;
          if (wheelieMarker) wheelieMarker.style.left = `${pct}%`;
          if (wheelieBonus) {
            wheelieBonus.textContent = snap.wheeliePendingNitro > 0 ? `+${snap.wheeliePendingNitro}%` : 'EQ.';
          }
        }
      }

      airHint.classList.toggle('show', snap.airborne && !game.input.isCoarsePointer());

      if (window.game) {
        window.game.state = snap;
      }
    },
    onCallout: (text: string, style: 'cyan' | 'gold' | 'warn' | 'danger' = 'cyan') => {
      calloutBanner.textContent = text;
      calloutBanner.classList.remove('warn', 'gold', 'danger');
      if (style === 'warn') calloutBanner.classList.add('warn');
      if (style === 'gold') calloutBanner.classList.add('gold');
      if (style === 'danger') calloutBanner.classList.add('danger');
      calloutBanner.classList.add('show');
      window.clearTimeout(calloutTimer);
      calloutTimer = window.setTimeout(() => {
        calloutBanner.classList.remove('show', 'danger');
      }, style === 'danger' ? 2050 : 1450);
    },
    onCrashFlash: (severity: 'crash' | 'takedown' = 'crash') => {
      window.clearTimeout(crashFlashTimer);
      fxVignette.classList.remove('takedown');
      if (severity === 'takedown') {
        // Force reflow so rapid takedown pulse restarts cleanly
        void fxVignette.offsetWidth;
        fxVignette.classList.add('takedown');
        fxVignette.style.opacity = '1';
        crashFlashTimer = window.setTimeout(() => {
          fxVignette.style.opacity = '0';
          crashFlashTimer = window.setTimeout(() => {
            fxVignette.classList.remove('takedown');
          }, 260);
        }, 720);
      } else {
        fxVignette.style.opacity = '1';
        crashFlashTimer = window.setTimeout(() => {
          fxVignette.style.opacity = '0';
        }, 300);
      }
    },
    onMusicChange: (genre: MusicGenre) => {
      updateGenreButtons(genre);
    },
    onCameraChange: (mode: CameraMode) => {
      updateCameraLabel(mode);
    },
    onCountdown: (label: string | null, isGo?: boolean) => {
      if (!label) {
        countdownOverlay.classList.remove('show', 'go');
        return;
      }
      countdownNum.textContent = label;
      countdownOverlay.classList.toggle('go', Boolean(isGo));
      countdownOverlay.classList.add('show');
    },
  });

  const trackCounterEl = document.getElementById('track-counter');
  const btnTrackPrev = document.getElementById('btn-track-prev') as HTMLButtonElement | null;
  const btnTrackNext = document.getElementById('btn-track-next') as HTMLButtonElement | null;

  syncTrackSelectionUI = () => {
    const idx = Math.max(
      0,
      orderedTracks.findIndex((item) => item.id === selectedTrackId)
    );
    const activeTrack = orderedTracks[idx] ?? orderedTracks[0];
    if (trackCounterEl) {
      trackCounterEl.textContent = `${idx + 1} / ${orderedTracks.length}`;
    }
    const record = getTrackRecord(activeTrack.id);
    const recordHtml = record
      ? `<span class="track-record-tag">★ Melhor: ${record.bestPos}º • ${formatTime(record.bestTimeSec)}</span>`
      : '';
    trackListEl.innerHTML = '';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'choice-btn track-btn selected';
    btn.dataset.track = activeTrack.id;
    btn.setAttribute('aria-label', `${activeTrack.name} · ${activeTrack.summary}`);
    btn.innerHTML = `
      <span class="choice-meta">
        <span class="choice-name">${activeTrack.name}</span>
        <span class="choice-sub">· ${activeTrack.summary}</span>
        ${recordHtml}
      </span>
    `;
    btn.addEventListener('click', () => cycleTrack(1));
    trackListEl.appendChild(btn);
  };

  const cycleTrack = (delta: number) => {
    const curIdx = Math.max(
      0,
      orderedTracks.findIndex((item) => item.id === selectedTrackId)
    );
    const nextIdx = (curIdx + delta + orderedTracks.length) % orderedTracks.length;
    const nextTrack = orderedTracks[nextIdx];
    selectedTrackId = nextTrack.id;
    game.setTrack(nextTrack.id);
    syncTrackSelectionUI();
  };

  btnTrackPrev?.addEventListener('click', () => cycleTrack(-1));
  btnTrackNext?.addEventListener('click', () => cycleTrack(1));

  // Render Track, Rider & Bike selection cards with subtle personality icons
  const renderGarageCards = () => {
    syncTrackSelectionUI();

    riderListEl.innerHTML = '';
    for (const r of playableCharacters) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `choice-btn${r.id === selectedRider ? ' selected' : ''}`;
      btn.dataset.rider = r.id;
      btn.innerHTML = `
        <span class="choice-avatar" style="background:rgba(255,255,255,0.08)">
          <img class="choice-icon" src="${r.iconUrl ?? ''}" alt="${r.name}" decoding="async">
        </span>
        <span class="choice-meta">
          <span class="choice-name">${r.name}</span>
          <span class="choice-sub">${r.tagline}</span>
        </span>
      `;
      btn.addEventListener('click', () => {
        selectedRider = r.id as RiderId;
        game.setRider(r.id as RiderId);
        riderListEl.querySelectorAll('.choice-btn').forEach((el) => {
          el.classList.toggle('selected', (el as HTMLElement).dataset.rider === r.id);
        });
        updateStatsDisplay();
      });
      riderListEl.appendChild(btn);
    }

    bikeListEl.innerHTML = '';
    for (const b of BIKES) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `choice-btn${b.id === selectedBike ? ' selected' : ''}`;
      btn.dataset.bike = b.id;
      btn.innerHTML = `
        <span class="choice-avatar" style="background:rgba(255,255,255,0.08)">
          <img class="choice-icon" src="${b.iconUrl}" alt="${b.name}" decoding="async">
        </span>
        <span class="choice-meta">
          <span class="choice-name">${b.name}</span>
          <span class="choice-sub">${b.subtitle}</span>
        </span>
      `;
      btn.addEventListener('click', () => {
        selectedBike = b.id;
        game.setBike(b.id);
        bikeListEl.querySelectorAll('.choice-btn').forEach((el) => {
          el.classList.toggle('selected', (el as HTMLElement).dataset.bike === b.id);
        });
        updateStatsDisplay();
      });
      bikeListEl.appendChild(btn);
    }
    updateStatsDisplay();
  };

  renderGarageCards();
  updateMobileControlButtons(selectedMobileMode);
  game.setMobileControlMode(selectedMobileMode);
  updateCameraLabel(game.getSnapshot().cameraMode);

  // Expose typed window.game handle for deterministic playtesting
  window.game = {
    state: game.getSnapshot(),
    sim: (seconds: number) => game.sim(seconds),
    pause: () => game.pause(),
    resume: () => game.resume(),
    startRace: () => game.startRace(),
    setMusicGenre: (g: MusicGenre) => game.setMusicGenre(g),
    cycleCamera: () => game.cycleCamera(),
    setCameraMode: (m: CameraMode) => game.setCameraMode(m),
    setMobileControlMode: (m: MobileControlMode) => {
      updateMobileControlButtons(m);
      game.setMobileControlMode(m);
    },
    setRider: (id: RiderId) => {
      selectedRider = id;
      game.setRider(id);
      renderGarageCards();
    },
    setBike: (id: BikeId) => {
      selectedBike = id;
      game.setBike(id);
      renderGarageCards();
    },
    setTrack: (trackId: string) => {
      selectedTrackId = trackId;
      game.setTrack(trackId);
      renderGarageCards();
    },
    returnToMenu: () => {
      game.returnToMenu();
    },
    loadTrackAndStart: (trackId: string) => {
      selectedTrackId = trackId;
      game.loadTrackAndStart(trackId);
      syncTrackSelectionUI();
    },
  };

  // Wire UI Buttons
  btnStart.addEventListener('click', async () => {
    if (btnStart.disabled) return;
    if (selectedMobileMode === 'giroscopio') {
      await game.input.requestGyroPermission();
    }
    game.startRace();
  });

  btnResume.addEventListener('click', () => game.resume());
  btnPauseRestart.addEventListener('click', () => game.startRace());
  btnRestart.addEventListener('click', () => game.startRace());

  btnFinishPrimary.addEventListener('click', () => {
    if (nextTrackIdForFinish) {
      selectedTrackId = nextTrackIdForFinish;
      game.loadTrackAndStart(nextTrackIdForFinish);
      syncTrackSelectionUI();
    } else {
      game.returnToMenu();
    }
  });

  btnFinishMenu.addEventListener('click', () => {
    game.returnToMenu();
  });

  btnShare.addEventListener('click', async () => {
    const snap = game.getSnapshot();
    const summary = lastFinishSummary ?? {
      timeStr: formatTime(snap.raceTime),
      pos: snap.position,
      trackName: snap.trackName,
    };
    const shareUrl = /^https?:\/\//i.test(window.location.href) ? window.location.href : '';
    const shareTextWithUrl = shareUrl
      ? `Fiz ${summary.timeStr} e cheguei em ${summary.pos}º na ${summary.trackName}! Tenta bater: ${shareUrl}`
      : `Fiz ${summary.timeStr} e cheguei em ${summary.pos}º na ${summary.trackName}! Tenta bater!`;

    if (typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: 'Asfalto Quente: Moto Fuga',
          text: shareUrl
            ? `Fiz ${summary.timeStr} e cheguei em ${summary.pos}º na ${summary.trackName}! Tenta bater:`
            : shareTextWithUrl,
          ...(shareUrl ? { url: shareUrl } : {}),
        });
        return;
      } catch (err) {
        if (err && typeof err === 'object' && 'name' in err && (err as { name: string }).name === 'AbortError') {
          return;
        }
        // Fallback to clipboard if native share is unavailable/blocked
      }
    }

    const copied = await copyTextFallback(shareTextWithUrl);
    showShareFeedback(copied ? 'Resultado copiado!' : 'Não foi possível copiar o resultado.');
  });

  btnPause.addEventListener('click', () => {
    if (game.getSnapshot().screen === 'playing') game.pause();
    else if (game.getSnapshot().screen === 'paused') game.resume();
  });

  btnCameraCycle.addEventListener('click', () => {
    game.cycleCamera();
  });

  btnMusicCycle.addEventListener('click', () => {
    game.audio.unlock();
    const g = game.audio.cycleGenre();
    updateGenreButtons(g);
  });

  btnMute.addEventListener('click', () => {
    game.audio.unlock();
    const muted = game.audio.toggleMute();
    btnMute.textContent = muted ? 'MUDO' : 'SOM';
  });

  document.querySelectorAll<HTMLButtonElement>('.genre-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      game.audio.unlock();
      const g = (btn.dataset.genre as MusicGenre) || 'eletronica';
      game.setMusicGenre(g);
    });
  });

  document.querySelectorAll<HTMLButtonElement>('.ctrl-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const m = (btn.dataset.ctrl as MobileControlMode) || 'botoes';
      if (m === 'giroscopio') {
        await game.input.requestGyroPermission();
      }
      updateMobileControlButtons(m);
      game.setMobileControlMode(m);
    });
  });

  await game.init();
}

bootstrap().catch((err) => {
  console.error('Erro ao iniciar Asfalto Quente: Moto Fuga:', err);
});

