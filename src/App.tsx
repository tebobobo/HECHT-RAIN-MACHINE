import React, { useState, useEffect, useRef, useCallback } from 'react';
import { GRID_SIZE, LAYERS, LayerIndex, synthEngine } from './audio/synthEngine';

type Grid4D = boolean[][][];

function createEmptyGrid(): Grid4D {
  return Array.from({ length: LAYERS.length }, () =>
    Array.from({ length: GRID_SIZE }, () => Array(GRID_SIZE).fill(false))
  );
}

interface LedCellProps {
  row: number;
  col: number;
  activeLayer: LayerIndex;
  isActiveInLayer: boolean;
  ghostLayer: LayerIndex | null;
  isPlayhead: boolean;
  onToggle: (row: number, col: number) => void;
}

const LedCell = React.memo(function LedCell({
  row,
  col,
  activeLayer,
  isActiveInLayer,
  ghostLayer,
  isPlayhead,
  onToggle,
}: LedCellProps) {
  const classes = ['led-cell'];
  if (isActiveInLayer) {
    classes.push(`active-l${activeLayer}`);
  } else if (ghostLayer !== null) {
    classes.push(`active-l${ghostLayer}`, 'ghost');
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

export default function App() {
  const [grid, setGrid] = useState<Grid4D>(createEmptyGrid);
  const [activeLayer, setActiveLayer] = useState<LayerIndex>(0);
  const [muted, setMuted] = useState<boolean[]>([false, false, false, false]);
  const [soloed, setSoloed] = useState<boolean[]>([false, false, false, false]);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentStep, setCurrentStep] = useState<number>(-1);
  const [bpm, setBpm] = useState(120);
  const [statusMsg, setStatusMsg] = useState<string>('');

  const gridRef = useRef(grid);
  const bpmRef = useRef(bpm);
  const mutedRef = useRef(muted);
  const soloedRef = useRef(soloed);
  const nextNoteTimeRef = useRef(0);
  const stepIndexRef = useRef(0);
  const schedulerIdRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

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

  const scheduleStep = useCallback((step: number, time: number) => {
    const currentGrid = gridRef.current;
    const currentMuted = mutedRef.current;
    const currentSoloed = soloedRef.current;
    const anySolo = currentSoloed.some(Boolean);

    for (let l = 0; l < LAYERS.length; l++) {
      const layerAudible = anySolo ? currentSoloed[l] : !currentMuted[l];
      if (!layerAudible) continue;

      for (let row = 0; row < GRID_SIZE; row++) {
        if (currentGrid[l][row][step]) {
          synthEngine.triggerNote(l as LayerIndex, row, time);
        }
      }
    }

    const delayMs = Math.max(0, (time - synthEngine.getCurrentTime()) * 1000);
    window.setTimeout(() => {
      setCurrentStep(step);
    }, delayMs);
  }, []);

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
    };
  }, []);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Space' && (e.target as HTMLElement).tagName !== 'INPUT') {
        e.preventDefault();
        togglePlay();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [togglePlay]);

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

  return (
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
            <span>BPM: <strong>{bpm}</strong></span>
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
                    onToggle={toggleCell}
                  />
                );
              })
            )}
          </div>
        </main>
      </div>

      <footer className="footer-hint">
        Klik LED untuk menyalakan/mematikan nada • Tekan <kbd>Space</kbd> untuk Play/Stop
      </footer>
    </div>
  );
}
