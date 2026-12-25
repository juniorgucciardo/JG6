import type { InputState, MobileControlMode } from './types';

export interface InputCallbacks {
  onCycleMusic: () => void;
  onCycleCamera: () => void;
  onTogglePause: () => void;
  onAnyGesture: () => void;
}

interface DeviceOrientationEventiOS extends DeviceOrientationEvent {
  requestPermission?: () => Promise<'granted' | 'denied'>;
}

export class InputManager {
  private keys = new Set<string>();
  private touchSteer = 0; // -1..+1 continuous slide steering
  private touchDrift = false;
  private touchTurbo = false;
  private touchWheelie = false;
  private touchActive = false;
  private steerPointerId: number | null = null;
  private driftPointers = new Set<number>();
  private turboPointers = new Set<number>();
  private wheeliePointers = new Set<number>();
  private callbacks: InputCallbacks;

  private mobileControlMode: MobileControlMode = 'botoes';
  private gyroSteer = 0;
  private gyroListening = false;
  private gyroSupported = typeof window !== 'undefined' && 'DeviceOrientationEvent' in window;

  private onKeyDownBound: (e: KeyboardEvent) => void;
  private onKeyUpBound: (e: KeyboardEvent) => void;
  private onBlurBound: () => void;
  private onOrientationBound: (e: DeviceOrientationEvent) => void;
  private resetTouchVisuals: () => void = () => {};

  constructor(callbacks: InputCallbacks) {
    this.callbacks = callbacks;

    this.onKeyDownBound = (e: KeyboardEvent) => {
      this.callbacks.onAnyGesture();
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) {
        e.preventDefault();
      }
      if (!e.repeat) {
        if (e.code === 'KeyM') this.callbacks.onCycleMusic();
        if (e.code === 'KeyC') this.callbacks.onCycleCamera();
        if (e.code === 'KeyP' || e.code === 'Escape') this.callbacks.onTogglePause();
      }
      this.keys.add(e.code);
    };

    this.onKeyUpBound = (e: KeyboardEvent) => {
      this.keys.delete(e.code);
    };

    this.onBlurBound = () => {
      this.keys.clear();
      this.steerPointerId = null;
      this.driftPointers.clear();
      this.turboPointers.clear();
      this.wheeliePointers.clear();
      this.touchSteer = 0;
      this.touchDrift = false;
      this.touchTurbo = false;
      this.touchWheelie = false;
      this.gyroSteer = 0;
      this.resetTouchVisuals();
    };

    this.onOrientationBound = (e: DeviceOrientationEvent) => {
      if (this.mobileControlMode !== 'giroscopio') return;
      const gamma = e.gamma;
      const beta = e.beta;
      if (gamma === null && beta === null) return;

      // Determine screen orientation angle (0 = portrait, 90 / -90 / 270 = landscape)
      let angle = 0;
      if (screen.orientation && typeof screen.orientation.angle === 'number') {
        angle = screen.orientation.angle;
      } else if (typeof (window as unknown as { orientation?: number }).orientation === 'number') {
        angle = (window as unknown as { orientation: number }).orientation;
      }

      let tiltDeg = 0;
      if (angle === 90) {
        tiltDeg = beta ?? 0;
      } else if (angle === -90 || angle === 270) {
        tiltDeg = -(beta ?? 0);
      } else {
        tiltDeg = gamma ?? 0;
      }

      // Apply deadzone and smooth clamp
      const deadzone = 3.5;
      const maxTilt = 26;
      if (Math.abs(tiltDeg) < deadzone) {
        this.gyroSteer = 0;
      } else {
        const sign = tiltDeg >= 0 ? 1 : -1;
        const norm = (Math.abs(tiltDeg) - deadzone) / (maxTilt - deadzone);
        this.gyroSteer = sign * Math.max(0, Math.min(1, norm));
      }
    };

    window.addEventListener('keydown', this.onKeyDownBound, { passive: false });
    window.addEventListener('keyup', this.onKeyUpBound);
    window.addEventListener('blur', this.onBlurBound);

    this.setupTouchControls();
  }

  public isCoarsePointer(): boolean {
    return (
      this.touchActive ||
      window.matchMedia('(pointer: coarse)').matches ||
      'ontouchstart' in window
    );
  }

  public getMobileControlMode(): MobileControlMode {
    return this.mobileControlMode;
  }

  public setMobileControlMode(mode: MobileControlMode): void {
    this.mobileControlMode = mode;
    if (mode === 'giroscopio') {
      this.steerPointerId = null;
      this.touchSteer = 0;
      this.resetTouchVisuals();
      this.attachGyroListener();
    } else {
      this.gyroSteer = 0;
    }
  }

  public async requestGyroPermission(): Promise<boolean> {
    if (!this.gyroSupported) return false;
    const ctor = window.DeviceOrientationEvent as unknown as DeviceOrientationEventiOS | undefined;
    if (ctor && typeof ctor.requestPermission === 'function') {
      try {
        const res = await ctor.requestPermission();
        if (res === 'granted') {
          this.attachGyroListener();
          return true;
        }
        return false;
      } catch {
        return false;
      }
    }
    this.attachGyroListener();
    return true;
  }

  private attachGyroListener(): void {
    if (this.gyroListening || !this.gyroSupported) return;
    window.addEventListener('deviceorientation', this.onOrientationBound);
    this.gyroListening = true;
  }

  private setupTouchControls(): void {
    const steerPad = document.getElementById('steer-pad');
    const steerThumb = document.getElementById('steer-thumb');
    const steerLeftHalf = steerPad?.querySelector<HTMLElement>('.steer-pad-left') ?? null;
    const steerRightHalf = steerPad?.querySelector<HTMLElement>('.steer-pad-right') ?? null;
    const driftBtn = document.getElementById('t-drift');
    const turboBtn = document.getElementById('t-turbo');
    const wheelieBtn = document.getElementById('t-wheelie');

    const updateSteerVisual = (value: number, active: boolean) => {
      if (!steerPad) return;
      steerPad.classList.toggle('pressed', active);
      steerPad.setAttribute('aria-valuenow', String(Math.round(value * 100)));
      if (steerLeftHalf) steerLeftHalf.classList.toggle('active', active && value < -0.05);
      if (steerRightHalf) steerRightHalf.classList.toggle('active', active && value > 0.05);
      if (steerThumb) {
        const pct = 50 + value * 38;
        steerThumb.style.left = `${pct}%`;
        steerThumb.classList.toggle('active', active);
      }
    };

    const computePadSteer = (clientX: number): number => {
      if (!steerPad) return 0;
      const rect = steerPad.getBoundingClientRect();
      if (rect.width <= 0) return 0;
      const rel = (clientX - rect.left) / rect.width;
      const centered = Math.max(-1, Math.min(1, (rel - 0.5) * 2));
      const deadzone = 0.08;
      const fullLock = 0.72;
      const absC = Math.abs(centered);
      if (absC <= deadzone) return 0;
      const norm = Math.min(1, (absC - deadzone) / (fullLock - deadzone));
      // Slightly snappy curve so quick taps on either half turn crisply while sliding stays smooth
      const curved = Math.pow(norm, 0.82);
      return centered >= 0 ? curved : -curved;
    };

    if (steerPad) {
      const onSteerDown = (e: PointerEvent) => {
        e.preventDefault();
        e.stopPropagation();
        this.touchActive = true;
        this.callbacks.onAnyGesture();
        this.steerPointerId = e.pointerId;
        try {
          steerPad.setPointerCapture(e.pointerId);
        } catch {
          // ignore synthetic pointer capture errors
        }
        this.touchSteer = computePadSteer(e.clientX);
        updateSteerVisual(this.touchSteer, true);
      };

      const onSteerMove = (e: PointerEvent) => {
        if (e.pointerId !== this.steerPointerId) return;
        e.preventDefault();
        this.touchSteer = computePadSteer(e.clientX);
        updateSteerVisual(this.touchSteer, true);
      };

      const onSteerEnd = (e: PointerEvent) => {
        if (e.pointerId !== this.steerPointerId) return;
        e.preventDefault();
        this.steerPointerId = null;
        this.touchSteer = 0;
        updateSteerVisual(0, false);
        try {
          if (steerPad.hasPointerCapture(e.pointerId)) {
            steerPad.releasePointerCapture(e.pointerId);
          }
        } catch {
          // ignore
        }
      };

      steerPad.addEventListener('pointerdown', onSteerDown, { passive: false });
      steerPad.addEventListener('pointermove', onSteerMove, { passive: false });
      steerPad.addEventListener('pointerup', onSteerEnd, { passive: false });
      steerPad.addEventListener('pointercancel', onSteerEnd, { passive: false });
      steerPad.addEventListener('lostpointercapture', onSteerEnd);
    }

    const bindMultiTouchBtn = (
      el: HTMLElement | null,
      pointerSet: Set<number>,
      setter: (v: boolean) => void
    ) => {
      if (!el) return;
      const down = (e: PointerEvent) => {
        e.preventDefault();
        e.stopPropagation();
        this.touchActive = true;
        this.callbacks.onAnyGesture();
        pointerSet.add(e.pointerId);
        try {
          el.setPointerCapture(e.pointerId);
        } catch {
          // ignore synthetic pointer capture errors
        }
        setter(true);
        el.classList.add('pressed');
      };
      const up = (e: PointerEvent) => {
        if (!pointerSet.has(e.pointerId)) return;
        e.preventDefault();
        pointerSet.delete(e.pointerId);
        const stillDown = pointerSet.size > 0;
        setter(stillDown);
        el.classList.toggle('pressed', stillDown);
        try {
          if (el.hasPointerCapture(e.pointerId)) {
            el.releasePointerCapture(e.pointerId);
          }
        } catch {
          // ignore
        }
      };
      el.addEventListener('pointerdown', down, { passive: false });
      el.addEventListener('pointerup', up, { passive: false });
      el.addEventListener('pointercancel', up, { passive: false });
      el.addEventListener('lostpointercapture', up);
    };

    bindMultiTouchBtn(driftBtn, this.driftPointers, (v) => {
      this.touchDrift = v;
    });
    bindMultiTouchBtn(turboBtn, this.turboPointers, (v) => {
      this.touchTurbo = v;
    });
    bindMultiTouchBtn(wheelieBtn, this.wheeliePointers, (v) => {
      this.touchWheelie = v;
    });

    this.resetTouchVisuals = () => {
      updateSteerVisual(0, false);
      driftBtn?.classList.remove('pressed');
      turboBtn?.classList.remove('pressed');
      wheelieBtn?.classList.remove('pressed');
    };
  }

  public sample(): InputState {
    let throttle = 0;
    let brake = 0;
    let steer = 0;
    let drift = false;
    let turbo = false;
    let wheelie = false;
    let airPitch = 0;

    // Keyboard
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) {
      throttle = 1;
      airPitch -= 1; // Lean forward / nose down slightly to match landing slope
    }
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) {
      brake = 1;
      airPitch += 1; // Pull back / nose up
    }
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) steer -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) steer += 1;
    if (this.keys.has('ShiftLeft') || this.keys.has('ShiftRight')) {
      drift = true;
    }
    if (this.keys.has('Space') || this.keys.has('KeyX')) {
      turbo = true;
    }
    if (this.keys.has('KeyE')) {
      wheelie = true;
    }

    // Touch / Gyroscope controls (auto-accelerate on mobile so steering is effortless)
    if (this.isCoarsePointer()) {
      if (throttle === 0 && brake === 0) throttle = 1;
      if (this.mobileControlMode === 'giroscopio') {
        steer += this.gyroSteer;
      } else {
        steer += this.touchSteer;
      }
      if (this.touchDrift) drift = true;
      if (this.touchTurbo) turbo = true;
      if (this.touchWheelie) wheelie = true;
    }

    // Hardware Gamepad API support
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    for (const gp of pads) {
      if (!gp) continue;
      const ax0 = gp.axes[0] ?? 0;
      if (Math.abs(ax0) > 0.15) steer = Math.max(-1, Math.min(1, steer + ax0));
      const ay1 = gp.axes[1] ?? 0;
      if (Math.abs(ay1) > 0.2) airPitch = Math.max(-1, Math.min(1, airPitch + ay1));
      const rt = gp.buttons[7]?.value ?? 0;
      const lt = gp.buttons[6]?.value ?? 0;
      if (rt > 0.1 || gp.buttons[0]?.pressed) throttle = Math.max(throttle, Math.max(rt, 1));
      if (lt > 0.1 || gp.buttons[2]?.pressed) brake = Math.max(brake, Math.max(lt, 1));
      if (gp.buttons[1]?.pressed || gp.buttons[4]?.pressed) drift = true;
      if (gp.buttons[3]?.pressed || gp.buttons[5]?.pressed) turbo = true;
      break;
    }

    return {
      throttle: Math.max(0, Math.min(1, throttle)),
      brake: Math.max(0, Math.min(1, brake)),
      steer: Math.max(-1, Math.min(1, steer)),
      drift,
      turbo,
      wheelie,
      airPitch: Math.max(-1, Math.min(1, airPitch)),
    };
  }

  public dispose(): void {
    window.removeEventListener('keydown', this.onKeyDownBound);
    window.removeEventListener('keyup', this.onKeyUpBound);
    window.removeEventListener('blur', this.onBlurBound);
    if (this.gyroListening) {
      window.removeEventListener('deviceorientation', this.onOrientationBound);
      this.gyroListening = false;
    }
  }
}
