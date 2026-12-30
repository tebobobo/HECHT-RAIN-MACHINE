import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  GRID_SIZE,
  LAYERS,
  LayerIndex,
  Dl4Mode,
  ReverbMode,
  KaossProgram,
  DelayParams,
  ReverbParams,
  synthEngine,
} from './audio/synthEngine';

type Grid4D = boolean[][][];

function createEmptyGrid(): Grid4D {
  return Array.from({ length: LAYERS.length }, () =>
    Array.from({ length: GRID_SIZE }, () => Array(GRID_SIZE).fill(false))
  );
}

interface DraggableWindowProps {
  id: string;
  title: string;
  defaultPos: { x: number; y: number };
  zIndex: number;
  onFocus: (id: string) => void;
  children: React.ReactNode;
}

function DraggableWindow({
  id,
  title,
  defaultPos,
  zIndex,
  onFocus,
  children,
}: DraggableWindowProps) {
  const [pos, setPos] = useState(defaultPos);
  const dragOffset = useRef<{ x: number; y: number } | null>(null);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    onFocus(id);
    e.currentTarget.setPointerCapture(e.pointerId);
    dragOffset.current = {
      x: e.clientX - pos.x,
      y: e.clientY - pos.y,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragOffset.current) return;
    setPos({
      x: e.clientX - dragOffset.current.x,
      y: e.clientY - dragOffset.current.y,
    });
  };

  const handlePointerUp = () => {
    dragOffset.current = null;
  };

  return (
    <div
      className="draggable-window"
      style={{ transform: `translate(${pos.x}px, ${pos.y}px)`, zIndex }}
      onPointerDown={() => onFocus(id)}
    >
      <div
        className="window-drag-bar"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
      >
        <span className="window-grip">⋮⋮</span>
        <span className="window-title">{title}</span>
      </div>
      {children}
    </div>
  );
}

interface RotaryKnobProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  displayValue: string;
  variant?: 'default' | 'silver';
  onChange: (val: number) => void;
}

function RotaryKnob({
  label,
  value,
  min,
  max,
  step = 0.01,
  displayValue,
  variant = 'default',
  onChange,
}: RotaryKnobProps) {
  const dragStartY = useRef<number | null>(null);
  const dragStartVal = useRef<number>(value);

  const ratio = Math.min(1, Math.max(0, (value - min) / (max - min)));
  const angle = -135 + ratio * 270;

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStartY.current = e.clientY;
    dragStartVal.current = value;
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragStartY.current === null) return;
    const dy = dragStartY.current - e.clientY;
    const range = max - min;
    const raw = dragStartVal.current + (dy / 120) * range;
    const stepped = Math.round(raw / step) * step;
    const clamped = Math.min(max, Math.max(min, Number(stepped.toFixed(4))));
    onChange(clamped);
  };

  const handlePointerUp = () => {
    dragStartY.current = null;
  };

  return (
    <div className="knob-unit">
      <div
        className={`knob-dial ${variant === 'silver' ? 'silver' : ''}`}
        role="slider"
        aria-label={label}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={value}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        title="Drag atas/bawah untuk memutar knob"
      >
        <div className="knob-cap" style={{ transform: `rotate(${angle}deg)` }}>
          <span className="knob-pointer" />
        </div>
      </div>
      <span className="knob-label">{label}</span>
      {displayValue && <span className="knob-val">{displayValue}</span>}
    </div>
  );
}

interface LedCellProps {
  row: number;
  col: number;
  activeLayer: LayerIndex;
  isActiveInLayer: boolean;
  ghostLayer: LayerIndex | null;
  isPlayhead: boolean;
  rippleLevel: number;
  onToggle: (row: number, col: number) => void;
}

const LedCell = React.memo(function LedCell({
  row,
  col,
  activeLayer,
  isActiveInLayer,
  ghostLayer,
  isPlayhead,
  rippleLevel,
  onToggle,
}: LedCellProps) {
  const classes = ['led-cell'];
  if (isActiveInLayer) {
    classes.push(`active-l${activeLayer}`);
  } else if (ghostLayer !== null) {
    classes.push(`active-l${ghostLayer}`, 'ghost');
  }
  if (rippleLevel === 1 && !isActiveInLayer) {
    classes.push('ripple-1');
  } else if (rippleLevel === 2 && !isActiveInLayer) {
    classes.push('ripple-2');
  }
  if (isPlayhead) {
    classes.push('playhead');
    if (isActiveInLayer) {
      classes.push('triggered');
    }
  }

  return (
    <button
      type="button"
      aria-label={`Row ${row + 1} Column ${col + 1}`}
      className={classes.join(' ')}
      onClick={() => onToggle(row, col)}
    />
  );
});

const KAOSS_MEM_PROGRAMS: { slot: number; prog: KaossProgram; code: string }[] = [
  { slot: 1, prog: 'lead', code: 'L.000' },
  { slot: 2, prog: 'acid', code: 'L.001' },
  { slot: 3, prog: 'pad', code: 'L.002' },
  { slot: 4, prog: 'pluck', code: 'L.003' },
  { slot: 5, prog: 'lead', code: 'S.010' },
  { slot: 6, prog: 'acid', code: 'S.020' },
  { slot: 7, prog: 'pad', code: 'S.030' },
  { slot: 8, prog: 'pluck', code: 'S.040' },
];

// Default ambient green pattern inside the 8x8 Kaossilator Pro+ touchpad
const KAOSS_IDLE_PATTERN = new Set([
  '0-0', '0-1', '0-3', '0-5', '0-7',
  '1-4', '1-7',
  '2-0', '2-5', '2-6',
  '3-0', '3-2', '3-3', '3-7',
  '4-1', '4-6', '4-7',
  '5-3', '5-5',
  '6-0', '6-1', '6-4', '6-6',
  '7-0', '7-2', '7-5', '7-7',
]);

export default function App() {
  const [grid, setGrid] = useState<Grid4D>(createEmptyGrid);
  const [activeLayer, setActiveLayer] = useState<LayerIndex>(0);
  const [muted, setMuted] = useState<boolean[]>([false, false, false, false]);
  const [soloed, setSoloed] = useState<boolean[]>([false, false, false, false]);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentStep, setCurrentStep] = useState<number>(-1);
  const [ripples, setRipples] = useState<Record<string, number>>({});
  const [bpm, setBpm] = useState(120);
  const [statusMsg, setStatusMsg] = useState<string>('');

  const [delay, setDelay] = useState<DelayParams>({
    enabled: false,
    mode: 'vintage',
    time: 0.35,
    feedback: 0.42,
    tweak: 0.35,
    tweez: 0.3,
    mix: 0.38,
  });
  const [dl4Preset, setDl4Preset] = useState<'A' | 'B' | 'C'>('A');
  const dl4TapRef = useRef<number[]>([]);

  const [reverb, setReverb] = useState<ReverbParams>({
    enabled: false,
    freeze: false,
    mode: 'hall',
    decay: 2.8,
    mix: 0.42,
    output: 1.0,
    low: 0,
    high: 6500,
    thing1: 0.35,
  });

  // Kaossilator Pro+ state
  const [kaossSlot, setKaossSlot] = useState<number>(1);
  const [kaossProg, setKaossProg] = useState<KaossProgram>('lead');
  const [kaossInputVol, setKaossInputVol] = useState<number>(0.7);
  const [kaossOutput, setKaossOutput] = useState<number>(1.0);
  const [kaossGateArp, setKaossGateArp] = useState<boolean>(false);
  const [kaossGateSpeed, setKaossGateSpeed] = useState<number>(4); // 16th notes divider
  const [kaossInputMode, setKaossInputMode] = useState<'MIC' | 'LINE'>('LINE');
  const [kaossDisplayMode, setKaossDisplayMode] = useState<'PROG' | 'BPM'>('PROG');
  const [kaossBank, setKaossBank] = useState<'A' | 'B' | 'C' | 'D'>('A');
  const [kaossRec, setKaossRec] = useState<boolean>(false);
  const [kaossPos, setKaossPos] = useState<{ x: number; y: number } | null>(null);
  const [kaossTrail, setKaossTrail] = useState<Record<string, number>>({});
  const kaossGateTimerRef = useRef<number | null>(null);
  const kaossActivePosRef = useRef<{ x: number; y: number } | null>(null);

  const [zOrder, setZOrder] = useState<string[]>(['tenori', 'dl4', 'empress', 'kaoss']);

  const bringToFront = useCallback((id: string) => {
    setZOrder((prev) => (prev[prev.length - 1] === id ? prev : [...prev.filter((i) => i !== id), id]));
  }, []);

  const getZ = (id: string) => zOrder.indexOf(id) + 10;

  const gridRef = useRef(grid);
  const bpmRef = useRef(bpm);
  const mutedRef = useRef(muted);
  const soloedRef = useRef(soloed);
  const nextNoteTimeRef = useRef(0);
  const stepIndexRef = useRef(0);
  const schedulerIdRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const tapTimesRef = useRef<number[]>([]);

  useEffect(() => {
    gridRef.current = grid;
  }, [grid]);

  useEffect(() => {
    bpmRef.current = bpm;
  }, [bpm]);

  useEffect(() => {
    mutedRef.current = muted;
  }, [muted]);

  useEffect(() => {
    soloedRef.current = soloed;
  }, [soloed]);

  useEffect(() => {
    synthEngine.setDelay(delay);
  }, [delay]);

  useEffect(() => {
    synthEngine.setReverb(reverb);
  }, [reverb]);

  const triggerLedRipple = useCallback((triggeredRows: number[], col: number) => {
    if (triggeredRows.length === 0) return;

    const ring1: Record<string, number> = {};
    const ring2: Record<string, number> = {};

    for (const r of triggeredRows) {
      const n1 = [
        [r - 1, col],
        [r + 1, col],
        [r, col - 1],
        [r, col + 1],
      ];
      for (const [nr, nc] of n1) {
        if (nr >= 0 && nr < GRID_SIZE && nc >= 0 && nc < GRID_SIZE) {
          ring1[`${nr}-${nc}`] = 1;
        }
      }
      const n2 = [
        [r - 1, col - 1],
        [r - 1, col + 1],
        [r + 1, col - 1],
        [r + 1, col + 1],
        [r - 2, col],
        [r + 2, col],
        [r, col - 2],
        [r, col + 2],
      ];
      for (const [nr, nc] of n2) {
        if (nr >= 0 && nr < GRID_SIZE && nc >= 0 && nc < GRID_SIZE) {
          ring2[`${nr}-${nc}`] = 2;
        }
      }
    }

    setRipples(ring1);
    window.setTimeout(() => setRipples(ring2), 70);
    window.setTimeout(() => setRipples({}), 160);
  }, []);

  const scheduleStep = useCallback(
    (step: number, time: number) => {
      const currentGrid = gridRef.current;
      const currentMuted = mutedRef.current;
      const currentSoloed = soloedRef.current;
      const anySolo = currentSoloed.some(Boolean);
      const triggeredRows: number[] = [];

      for (let l = 0; l < LAYERS.length; l++) {
        const layerAudible = anySolo ? currentSoloed[l] : !currentMuted[l];
        if (!layerAudible) continue;

        for (let row = 0; row < GRID_SIZE; row++) {
          if (currentGrid[l][row][step]) {
            synthEngine.triggerNote(l as LayerIndex, row, time);
            if (!triggeredRows.includes(row)) triggeredRows.push(row);
          }
        }
      }

      const delayMs = Math.max(0, (time - synthEngine.getCurrentTime()) * 1000);
      window.setTimeout(() => {
        setCurrentStep(step);
        triggerLedRipple(triggeredRows, step);
      }, delayMs);
    },
    [triggerLedRipple]
  );

  const scheduler = useCallback(() => {
    const lookaheadSec = 0.1;
    const currentTime = synthEngine.getCurrentTime();

    while (nextNoteTimeRef.current < currentTime + lookaheadSec) {
      scheduleStep(stepIndexRef.current, nextNoteTimeRef.current);
      const secondsPer16th = 60 / bpmRef.current / 4;
      nextNoteTimeRef.current += secondsPer16th;
      stepIndexRef.current = (stepIndexRef.current + 1) % GRID_SIZE;
    }
  }, [scheduleStep]);

  const startPlayback = useCallback(() => {
    synthEngine.ensureContext();
    stepIndexRef.current = 0;
    nextNoteTimeRef.current = synthEngine.getCurrentTime() + 0.05;
    setIsPlaying(true);
    schedulerIdRef.current = window.setInterval(scheduler, 25);
  }, [scheduler]);

  const stopPlayback = useCallback(() => {
    if (schedulerIdRef.current !== null) {
      clearInterval(schedulerIdRef.current);
      schedulerIdRef.current = null;
    }
    setIsPlaying(false);
    setCurrentStep(-1);
  }, []);

  const togglePlay = useCallback(() => {
    if (isPlaying) {
      stopPlayback();
    } else {
      startPlayback();
    }
  }, [isPlaying, startPlayback, stopPlayback]);

  useEffect(() => {
    return () => {
      if (schedulerIdRef.current !== null) {
        clearInterval(schedulerIdRef.current);
      }
      if (kaossGateTimerRef.current !== null) {
        clearInterval(kaossGateTimerRef.current);
      }
    };
  }, []);

  const handleTapTempo = useCallback(() => {
    const now = performance.now();
    const taps = tapTimesRef.current;
    if (taps.length > 0 && now - taps[taps.length - 1] > 2000) {
      tapTimesRef.current = [now];
      return;
    }
    taps.push(now);
    if (taps.length > 4) {
      taps.shift();
    }
    if (taps.length >= 2) {
      let total = 0;
      for (let i = 1; i < taps.length; i++) {
        total += taps[i] - taps[i - 1];
      }
      const avgMs = total / (taps.length - 1);
      const newBpm = Math.min(200, Math.max(60, Math.round(60000 / avgMs)));
      setBpm(newBpm);
    }
  }, []);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).tagName === 'INPUT') return;
      if (e.code === 'Space') {
        e.preventDefault();
        handleTapTempo();
      } else if (e.code === 'Enter') {
        e.preventDefault();
        togglePlay();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [togglePlay, handleTapTempo]);

  const toggleCell = useCallback(
    (row: number, col: number) => {
      synthEngine.ensureContext();
      setGrid((prev) => {
        const next = prev.map((layerGrid, lIdx) =>
          lIdx === activeLayer
            ? layerGrid.map((rArr, rIdx) =>
                rIdx === row ? rArr.map((val, cIdx) => (cIdx === col ? !val : val)) : rArr
              )
            : layerGrid
        );
        if (next[activeLayer][row][col]) {
          synthEngine.triggerNote(activeLayer, row);
        }
        return next;
      });
    },
    [activeLayer]
  );

  const toggleMute = (idx: number) => {
    setMuted((prev) => prev.map((v, i) => (i === idx ? !v : v)));
  };

  const toggleSolo = (idx: number) => {
    setSoloed((prev) => prev.map((v, i) => (i === idx ? !v : v)));
  };

  const clearLayer = () => {
    setGrid((prev) =>
      prev.map((layerGrid, idx) =>
        idx === activeLayer
          ? Array.from({ length: GRID_SIZE }, () => Array(GRID_SIZE).fill(false))
          : layerGrid
      )
    );
  };

  const clearAll = () => {
    setGrid(createEmptyGrid());
  };

  const exportJSON = () => {
    const payload = {
      app: 'Tenori-On Web',
      version: 1,
      bpm,
      grid,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `tenori-pattern-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setStatusMsg('Pola disimpan ke JSON');
  };

  const importJSON = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      try {
        const data = JSON.parse(String(ev.target?.result));
        if (typeof data.bpm === 'number' && data.bpm >= 60 && data.bpm <= 200) {
          setBpm(data.bpm);
        }
        if (
          Array.isArray(data.grid) &&
          data.grid.length === LAYERS.length &&
          Array.isArray(data.grid[0]) &&
          data.grid[0].length === GRID_SIZE
        ) {
          setGrid(data.grid);
          setStatusMsg('Pola berhasil dimuat');
        } else {
          setStatusMsg('Format JSON tidak sesuai');
        }
      } catch {
        setStatusMsg('Gagal membaca file JSON');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleDl4Preset = (slot: 'A' | 'B' | 'C') => {
    synthEngine.ensureContext();
    if (dl4Preset === slot && delay.enabled) {
      setDelay((d) => ({ ...d, enabled: false }));
      return;
    }
    setDl4Preset(slot);
    if (slot === 'A') {
      setDelay({
        enabled: true,
        mode: 'vintage',
        time: 0.36,
        feedback: 0.42,
        tweak: 0.4,
        tweez: 0.3,
        mix: 0.38,
      });
    } else if (slot === 'B') {
      setDelay({
        enabled: true,
        mode: 'pingpong',
        time: 0.25,
        feedback: 0.55,
        tweak: 0.65,
        tweez: 0.8,
        mix: 0.45,
      });
    } else {
      setDelay({
        enabled: true,
        mode: 'lofi',
        time: 0.48,
        feedback: 0.62,
        tweak: 0.25,
        tweez: 0.7,
        mix: 0.5,
      });
    }
  };

  const handleDl4Tap = () => {
    synthEngine.ensureContext();
    const now = performance.now();
    const taps = dl4TapRef.current;
    if (taps.length > 0 && now - taps[taps.length - 1] > 2000) {
      dl4TapRef.current = [now];
      return;
    }
    taps.push(now);
    if (taps.length > 4) taps.shift();
    if (taps.length >= 2) {
      let total = 0;
      for (let i = 1; i < taps.length; i++) total += taps[i] - taps[i - 1];
      const sec = Math.min(1.5, Math.max(0.05, total / (taps.length - 1) / 1000));
      setDelay((d) => ({ ...d, time: Number(sec.toFixed(2)) }));
    }
  };

  const cycleReverbMode = () => {
    const modes: ReverbMode[] = ['hall', 'plate', 'spring', 'ambient', 'shimmer', 'mod'];
    const nextIdx = (modes.indexOf(reverb.mode) + 1) % modes.length;
    setReverb((r) => ({ ...r, mode: modes[nextIdx] }));
  };

  // Kaossilator Pro+ handlers
  const updateKaossFromPointer = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    const y = Math.min(1, Math.max(0, 1 - (e.clientY - rect.top) / rect.height));
    return { x, y };
  };

  const lightKaossPadCell = (x: number, y: number) => {
    const col = Math.min(7, Math.max(0, Math.floor(x * 8)));
    const row = Math.min(7, Math.max(0, Math.floor((1 - y) * 8)));
    const now = Date.now();
    setKaossTrail((prev) => {
      const next: Record<string, number> = {};
      for (const [k, ts] of Object.entries(prev)) {
        if (now - ts < 500) next[k] = ts;
      }
      next[`${row}-${col}`] = now;
      return next;
    });
  };

  const handleKaossDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    const pos = updateKaossFromPointer(e);
    setKaossPos(pos);
    kaossActivePosRef.current = pos;
    lightKaossPadCell(pos.x, pos.y);
    synthEngine.startKaoss(pos.x, pos.y, kaossProg);

    if (kaossGateArp) {
      const stepMs = (60 / bpm / kaossGateSpeed) * 1000;
      if (kaossGateTimerRef.current) clearInterval(kaossGateTimerRef.current);
      kaossGateTimerRef.current = window.setInterval(() => {
        synthEngine.stopKaoss();
        window.setTimeout(() => {
          const curr = kaossActivePosRef.current;
          if (curr) synthEngine.startKaoss(curr.x, curr.y, kaossProg);
        }, stepMs * 0.45);
      }, stepMs);
    }
  };

  const handleKaossMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!kaossActivePosRef.current) return;
    const pos = updateKaossFromPointer(e);
    setKaossPos(pos);
    kaossActivePosRef.current = pos;
    lightKaossPadCell(pos.x, pos.y);
    synthEngine.moveKaoss(pos.x, pos.y, kaossProg);
  };

  const handleKaossUp = () => {
    if (kaossGateTimerRef.current) {
      clearInterval(kaossGateTimerRef.current);
      kaossGateTimerRef.current = null;
    }
    kaossActivePosRef.current = null;
    setKaossPos(null);
    synthEngine.stopKaoss();
  };

  const activeKaossMem = KAOSS_MEM_PROGRAMS.find((m) => m.slot === kaossSlot) ?? KAOSS_MEM_PROGRAMS[0];
  const kaossLcdText = kaossDisplayMode === 'BPM' ? String(bpm).padStart(3, '0') : activeKaossMem.code;

  return (
    <div className="desk-canvas">
      {/* Tenori-II Window */}
      <DraggableWindow
        id="tenori"
        title="hecht-engineering TENORI-II"
        defaultPos={{ x: 20, y: 20 }}
        zIndex={getZ('tenori')}
        onFocus={bringToFront}
      >
        <div className="app-wrapper">
          <header className="controls-bar">
            <div className="brand">
              <span className="led-indicator" />
              <div className="brand-text">
                <span className="brand-maker">hecht-engineering</span>
                <h1>TENORI-II</h1>
              </div>
            </div>

            <div className="controls-group">
              <button
                className={`btn btn-play ${isPlaying ? 'playing' : ''}`}
                onClick={togglePlay}
              >
                {isPlaying ? '⏹ Stop' : '▶ Play'}
              </button>

              <button className="btn" onClick={clearLayer}>
                Clear Layer
              </button>

              <button className="btn btn-danger" onClick={clearAll}>
                Clear All
              </button>

              <label className="control-item">
                <span>
                  BPM: <strong>{bpm}</strong>
                </span>
                <input
                  type="range"
                  min={60}
                  max={200}
                  value={bpm}
                  onChange={(e) => setBpm(Number(e.target.value))}
                />
              </label>
            </div>
          </header>

          <div className="main-workspace">
            <aside className="side-panel">
              <div className="panel-section">
                <h2>Sound Layers</h2>
                <div className="layer-list">
                  {LAYERS.map((layer, idx) => (
                    <div
                      key={layer.id}
                      className={`layer-row ${activeLayer === layer.id ? 'active' : ''}`}
                    >
                      <button
                        type="button"
                        className="layer-select-btn"
                        onClick={() => setActiveLayer(layer.id)}
                      >
                        <span className={`layer-dot l${layer.id}`} />
                        <span>{layer.name}</span>
                      </button>
                      <div className="layer-actions">
                        <button
                          type="button"
                          className={`mini-btn ${muted[idx] ? 'muted' : ''}`}
                          onClick={() => toggleMute(idx)}
                          title="Mute Layer"
                        >
                          M
                        </button>
                        <button
                          type="button"
                          className={`mini-btn ${soloed[idx] ? 'soloed' : ''}`}
                          onClick={() => toggleSolo(idx)}
                          title="Solo Layer"
                        >
                          S
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="panel-section">
                <h2>Pattern JSON</h2>
                <div className="json-actions">
                  <button type="button" className="btn" onClick={exportJSON}>
                    ⬇ Save JSON
                  </button>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => fileInputRef.current?.click()}
                  >
                    ⬆ Load JSON
                  </button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".json"
                    hidden
                    onChange={importJSON}
                  />
                </div>
                {statusMsg && <p className="status-msg">{statusMsg}</p>}
              </div>

              <div className="panel-section platter-section">
                <h2>Sync Platter</h2>
                <div className="platter-housing">
                  <div
                    className="platter-disc"
                    style={{
                      animationDuration: `${240 / bpm}s`,
                      animationPlayState: isPlaying ? 'running' : 'paused',
                    }}
                  >
                    <div className="platter-line" />
                    <span className="platter-label top-left">96 / 24</span>
                    <span className="platter-label bottom-right">HECHT</span>
                    <div className="platter-hub">
                      <span className="hub-pin p1" />
                      <span className="hub-pin p2" />
                      <span className="hub-pin p3" />
                    </div>
                  </div>
                </div>
              </div>
            </aside>

            <main className="tenori-board">
              <div className="led-grid" role="grid" aria-label="Tenori-on 16x16 Matrix">
                {Array.from({ length: GRID_SIZE }, (_, r) =>
                  Array.from({ length: GRID_SIZE }, (_, c) => {
                    const isActiveInLayer = grid[activeLayer][r][c];
                    let ghostLayer: LayerIndex | null = null;
                    if (!isActiveInLayer) {
                      for (let l = 0; l < LAYERS.length; l++) {
                        if (l !== activeLayer && grid[l][r][c]) {
                          ghostLayer = l as LayerIndex;
                          break;
                        }
                      }
                    }
                    return (
                      <LedCell
                        key={`${r}-${c}`}
                        row={r}
                        col={c}
                        activeLayer={activeLayer}
                        isActiveInLayer={isActiveInLayer}
                        ghostLayer={ghostLayer}
                        isPlayhead={c === currentStep}
                        rippleLevel={ripples[`${r}-${c}`] ?? 0}
                        onToggle={toggleCell}
                      />
                    );
                  })
                )}
              </div>
            </main>
          </div>

          <footer className="footer-hint">
            Klik LED untuk menyalakan/mematikan nada • Tekan <kbd>Space</kbd> untuk Tap Tempo • Tekan{' '}
            <kbd>Enter</kbd> untuk Play/Stop
          </footer>
        </div>
      </DraggableWindow>

      {/* Line 6 DL4 MkII Window */}
      <DraggableWindow
        id="dl4"
        title="LINE 6 DL4 MkII"
        defaultPos={{ x: 940, y: 20 }}
        zIndex={getZ('dl4')}
        onFocus={bringToFront}
      >
        <div className={`pedal pedal-dl4 ${delay.enabled ? 'on' : ''}`}>
          <div className="pedal-header">
            <span className="pedal-brand">LINE 6</span>
            <span className="pedal-model">DL4 MkII</span>
            <span className={`pedal-led ${delay.enabled ? 'active-green' : ''}`} />
          </div>

          <div className="dl4-mode-bar">
            <select
              className="dl4-select"
              value={delay.mode}
              onChange={(e) => setDelay((d) => ({ ...d, mode: e.target.value as Dl4Mode }))}
            >
              <option value="vintage">VINTAGE TAPE</option>
              <option value="analog">ANALOG BBD</option>
              <option value="digital">DIGITAL</option>
              <option value="mod">MODULATED</option>
              <option value="pingpong">PING PONG</option>
              <option value="lofi">LO-FI</option>
            </select>
          </div>

          <div className="pedal-knobs-grid">
            <RotaryKnob
              label="TIME"
              min={0.05}
              max={1.5}
              step={0.01}
              value={delay.time}
              displayValue={`${Math.round(delay.time * 1000)}ms`}
              onChange={(v) => setDelay((d) => ({ ...d, time: v }))}
            />
            <RotaryKnob
              label="REPEATS"
              min={0}
              max={0.9}
              step={0.01}
              value={delay.feedback}
              displayValue={`${Math.round(delay.feedback * 100)}%`}
              onChange={(v) => setDelay((d) => ({ ...d, feedback: v }))}
            />
            <RotaryKnob
              label="TWEAK"
              min={0}
              max={1}
              step={0.01}
              value={delay.tweak}
              displayValue={`${Math.round(delay.tweak * 100)}%`}
              onChange={(v) => setDelay((d) => ({ ...d, tweak: v }))}
            />
            <RotaryKnob
              label="TWEEZ"
              min={0}
              max={1}
              step={0.01}
              value={delay.tweez}
              displayValue={`${Math.round(delay.tweez * 100)}%`}
              onChange={(v) => setDelay((d) => ({ ...d, tweez: v }))}
            />
            <RotaryKnob
              label="MIX"
              min={0}
              max={1}
              step={0.01}
              value={delay.mix}
              displayValue={`${Math.round(delay.mix * 100)}%`}
              onChange={(v) => setDelay((d) => ({ ...d, mix: v }))}
            />
          </div>

          <div className="dl4-switches">
            {(['A', 'B', 'C'] as const).map((slot) => (
              <button
                key={slot}
                type="button"
                className={`dl4-sw ${delay.enabled && dl4Preset === slot ? 'active' : ''}`}
                onClick={() => handleDl4Preset(slot)}
              >
                {slot}
              </button>
            ))}
            <button type="button" className="dl4-sw tap" onClick={handleDl4Tap}>
              TAP
            </button>
          </div>
        </div>
      </DraggableWindow>

      {/* Empress Reverb Window */}
      <DraggableWindow
        id="empress"
        title="EMPRESS REVERB"
        defaultPos={{ x: 940, y: 295 }}
        zIndex={getZ('empress')}
        onFocus={bringToFront}
      >
        <div className={`pedal pedal-empress ${reverb.enabled ? 'on' : ''}`}>
          <div className="pedal-header">
            <span className="pedal-brand">EMPRESS</span>
            <span className="pedal-model">Reverb</span>
            <span className={`pedal-led ${reverb.enabled ? 'active-blue' : ''}`} />
          </div>

          <div className="dl4-mode-bar">
            <select
              className="empress-select"
              value={reverb.mode}
              onChange={(e) => setReverb((r) => ({ ...r, mode: e.target.value as ReverbMode }))}
            >
              <option value="hall">HALL</option>
              <option value="plate">PLATE</option>
              <option value="spring">SPRING</option>
              <option value="ambient">AMBIENT</option>
              <option value="shimmer">SHIMMER</option>
              <option value="mod">MODULATED</option>
            </select>
          </div>

          <div className="pedal-knobs-grid">
            <RotaryKnob
              label="DECAY"
              min={0.5}
              max={6.0}
              step={0.1}
              value={reverb.decay}
              displayValue={`${reverb.decay.toFixed(1)}s`}
              onChange={(v) => setReverb((r) => ({ ...r, decay: v }))}
            />
            <RotaryKnob
              label="MIX"
              min={0}
              max={1}
              step={0.01}
              value={reverb.mix}
              displayValue={`${Math.round(reverb.mix * 100)}%`}
              onChange={(v) => setReverb((r) => ({ ...r, mix: v }))}
            />
            <RotaryKnob
              label="OUTPUT"
              min={0.2}
              max={1.5}
              step={0.05}
              value={reverb.output}
              displayValue={`${Math.round(reverb.output * 100)}%`}
              onChange={(v) => setReverb((r) => ({ ...r, output: v }))}
            />
            <RotaryKnob
              label="LOW"
              min={-12}
              max={6}
              step={1}
              value={reverb.low}
              displayValue={`${reverb.low > 0 ? '+' : ''}${reverb.low}dB`}
              onChange={(v) => setReverb((r) => ({ ...r, low: v }))}
            />
            <RotaryKnob
              label="HIGH"
              min={800}
              max={12000}
              step={100}
              value={reverb.high}
              displayValue={`${(reverb.high / 1000).toFixed(1)}k`}
              onChange={(v) => setReverb((r) => ({ ...r, high: v }))}
            />
            <RotaryKnob
              label="THING 1"
              min={0}
              max={1}
              step={0.01}
              value={reverb.thing1}
              displayValue={`${Math.round(reverb.thing1 * 100)}%`}
              onChange={(v) => setReverb((r) => ({ ...r, thing1: v }))}
            />
          </div>

          <div className="empress-switches">
            <button type="button" className="dl4-sw" onClick={cycleReverbMode}>
              MODE
            </button>
            <button
              type="button"
              className={`dl4-sw ${reverb.freeze ? 'active-freeze' : ''}`}
              onClick={() => {
                synthEngine.ensureContext();
                setReverb((r) => ({ ...r, enabled: true, freeze: !r.freeze }));
              }}
            >
              HOLD
            </button>
            <button
              type="button"
              className={`dl4-sw ${reverb.enabled ? 'active-blue-sw' : ''}`}
              onClick={() => {
                synthEngine.ensureContext();
                setReverb((r) => ({ ...r, enabled: !r.enabled }));
              }}
            >
              {reverb.enabled ? 'ON' : 'BYP'}
            </button>
          </div>
        </div>
      </DraggableWindow>

      {/* KORG KAOSSILATOR PRO+ Window */}
      <DraggableWindow
        id="kaoss"
        title="KORG KAOSSILATOR PRO+"
        defaultPos={{ x: 940, y: 635 }}
        zIndex={getZ('kaoss')}
        onFocus={bringToFront}
      >
        <div className="kp-chassis">
          {/* Top Jack Accents */}
          <div className="kp-jacks">
            <span className="kp-jack gold" />
            <span className="kp-jack gold" />
            <span className="kp-jack gold" />
            <span className="kp-jack gold" />
          </div>

          <div className="kp-body">
            {/* LEFT COLUMN */}
            <div className="kp-col kp-left">
              <RotaryKnob
                label="INPUT VOLUME"
                variant="silver"
                min={0}
                max={1}
                step={0.01}
                value={kaossInputVol}
                displayValue=""
                onChange={setKaossInputVol}
              />
              <RotaryKnob
                label="PROGRAM VOLUME"
                variant="silver"
                min={0}
                max={1.5}
                step={0.05}
                value={kaossOutput}
                displayValue=""
                onChange={(v) => {
                  setKaossOutput(v);
                  synthEngine.setKaossOutput(v);
                }}
              />

              <div className="kp-fader-wrap">
                <span className="kp-micro-label">GATE ARP<br />TIME/SPEED</span>
                <input
                  type="range"
                  className="kp-fader"
                  min={1}
                  max={8}
                  step={1}
                  value={kaossGateSpeed}
                  onChange={(e) => setKaossGateSpeed(Number(e.target.value))}
                  aria-label="Gate Arp Time/Speed"
                />
              </div>

              <button
                type="button"
                className={`kp-btn kp-gate ${kaossGateArp ? 'lit-white' : ''}`}
                onClick={() => setKaossGateArp((g) => !g)}
              >
                GATE ARP
              </button>
            </div>

            {/* CENTER SECTION */}
            <div className="kp-center">
              <div className="kp-brand-row">
                <span className="kp-logo-korg">KORG</span>
                <div className="kp-logo-title">
                  <span className="kp-logo-main">KAOSSILATOR PRO +</span>
                  <span className="kp-logo-sub">DYNAMIC PHRASE SYNTHESIZER / LOOP RECORDER</span>
                </div>
              </div>

              {/* Display & Input Select Strip */}
              <div className="kp-top-strip">
                <div className="kp-input-switch-box">
                  <span className="kp-micro-label">INPUT SELECT<br />MIC &nbsp; LINE</span>
                  <button
                    type="button"
                    className={`kp-toggle ${kaossInputMode === 'LINE' ? 'right' : 'left'}`}
                    onClick={() => setKaossInputMode((m) => (m === 'MIC' ? 'LINE' : 'MIC'))}
                    aria-label="Input Select"
                  >
                    <span className="kp-toggle-lever" />
                  </button>
                </div>

                <div className="kp-peak-box">
                  <span className="kp-micro-label">PEAK</span>
                  <span className={`kp-peak-led ${kaossPos ? 'on' : ''}`} />
                </div>

                <div className="kp-lcd">{kaossLcdText}</div>

                <div className="kp-display-btns">
                  <button
                    type="button"
                    className={`kp-tiny-btn ${kaossDisplayMode === 'PROG' ? 'active' : ''}`}
                    onClick={() => setKaossDisplayMode('PROG')}
                  >
                    PROG
                  </button>
                  <button
                    type="button"
                    className={`kp-tiny-btn ${kaossDisplayMode === 'BPM' ? 'active' : ''}`}
                    onClick={() => setKaossDisplayMode('BPM')}
                  >
                    BPM
                  </button>
                </div>

                <div className="kp-display-btns">
                  <button type="button" className="kp-tiny-btn">WRITE</button>
                  <button type="button" className="kp-tiny-btn">SHIFT</button>
                </div>
              </div>

              {/* 8 Program Memory Buttons */}
              <div className="kp-mem-section">
                <div className="kp-mem-caption">PROGRAM MEMORY</div>
                <div className="kp-mem-row">
                  {KAOSS_MEM_PROGRAMS.map((item) => {
                    const labels = ['CARD', 'LOAD', 'SAVE', 'MIDI', 'PAD LED', 'UTILITY', 'USB', 'EXT.CTRL'];
                    const isSelected = kaossSlot === item.slot;
                    return (
                      <div key={item.slot} className="kp-mem-unit">
                        <span className="kp-mem-sub">{labels[item.slot - 1]}</span>
                        <button
                          type="button"
                          className={`kp-mem-btn ${isSelected ? 'active-green' : ''}`}
                          onClick={() => {
                            setKaossSlot(item.slot);
                            setKaossProg(item.prog);
                          }}
                        >
                          {item.slot}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Iconic Yellow-Framed 8x8 Green LED Matrix Touchpad */}
              <div
                className="kp-pad-frame"
                onPointerDown={handleKaossDown}
                onPointerMove={handleKaossMove}
                onPointerUp={handleKaossUp}
                onPointerCancel={handleKaossUp}
              >
                <div className="kp-pad-grid">
                  {Array.from({ length: 8 }, (_, r) =>
                    Array.from({ length: 8 }, (_, c) => {
                      const key = `${r}-${c}`;
                      const isLitTrail = key in kaossTrail;
                      const isIdleLit = !kaossPos && KAOSS_IDLE_PATTERN.has(key);
                      const intensity = isLitTrail
                        ? 'bright'
                        : isIdleLit
                          ? 'idle'
                          : '';
                      return <div key={key} className={`kp-pad-cell ${intensity}`} />;
                    })
                  )}
                </div>
                {kaossPos && (
                  <span
                    className="kp-pad-cursor"
                    style={{
                      left: `${kaossPos.x * 100}%`,
                      bottom: `${kaossPos.y * 100}%`,
                    }}
                  />
                )}
              </div>

              {/* Loop Recorder Banks A B C D */}
              <div className="kp-bank-section">
                <div className="kp-mem-caption">LOOP RECORDER BANK / LOOP LENGTH/LEVEL</div>
                <div className="kp-bank-row">
                  {(['A', 'B', 'C', 'D'] as const).map((bank) => (
                    <button
                      key={bank}
                      type="button"
                      className={`kp-bank-btn bank-${bank.toLowerCase()} ${kaossBank === bank ? 'selected' : ''}`}
                      onClick={() => setKaossBank(bank)}
                    >
                      {bank}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* RIGHT COLUMN */}
            <div className="kp-col kp-right">
              <RotaryKnob
                label="PROGRAM / BPM"
                variant="silver"
                min={60}
                max={200}
                step={1}
                value={bpm}
                displayValue=""
                onChange={setBpm}
              />

              <button
                type="button"
                className="kp-tap-btn"
                onClick={handleTapTempo}
              >
                TAP<br />TEMPO
              </button>

              <div className="kp-right-btns">
                <div className="kp-btn-wrap">
                  <span className="kp-micro-label">NOTE RANGE</span>
                  <button type="button" className="kp-btn">SCALE</button>
                </div>
                <button type="button" className="kp-btn">KEY</button>
                <div className="kp-btn-wrap">
                  <span className="kp-micro-label">DELETE LOOP</span>
                  <button
                    type="button"
                    className="kp-btn"
                    onClick={() => setKaossTrail({})}
                  >
                    ERASE<br />LOOP
                  </button>
                </div>
                <button
                  type="button"
                  className={`kp-btn kp-rec ${kaossRec ? 'recording' : ''}`}
                  onClick={() => setKaossRec((r) => !r)}
                >
                  REC
                </button>
              </div>
            </div>
          </div>

          <div className="kp-bottom-labels">
            <span>PHONES 🎧 VOLUME</span>
            <span>TRIM 🎤 MIC</span>
          </div>
        </div>
      </DraggableWindow>
    </div>
  );
}
