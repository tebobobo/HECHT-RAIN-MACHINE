import React, { useState, useEffect, useRef, useCallback } from 'react';
import Peer, { type DataConnection } from 'peerjs';
import {
  GRID_SIZE,
  LAYERS,
  LayerIndex,
  Dl4Mode,
  ReverbMode,
  KaossProgram,
  MiniKaossFx,
  JanusClipMode,
  JanusParams,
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
  onMove?: () => void;
  registerRef?: (id: string, el: HTMLDivElement | null) => void;
  children: React.ReactNode;
}

function DraggableWindow({
  id,
  title,
  defaultPos,
  zIndex,
  onFocus,
  onMove,
  registerRef,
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
    onMove?.();
  };

  const handlePointerUp = () => {
    dragOffset.current = null;
    onMove?.();
  };

  return (
    <div
      ref={(el) => registerRef?.(id, el)}
      className="draggable-window"
      data-window={id}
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

type SyncPayload =
  | { type: 'grid'; grid: Grid4D }
  | { type: 'cell'; layer: LayerIndex; row: number; col: number; val: boolean }
  | { type: 'bpm'; bpm: number }
  | { type: 'play'; playing: boolean }
  | { type: 'muted'; muted: boolean[] }
  | { type: 'soloed'; soloed: boolean[] }
  | { type: 'delay'; delay: DelayParams }
  | { type: 'reverb'; reverb: ReverbParams }
  | { type: 'kaoss-start'; x: number; y: number; prog: KaossProgram }
  | { type: 'kaoss-move'; x: number; y: number; prog: KaossProgram }
  | { type: 'kaoss-stop' }
  | { type: 'kaoss-prog'; slot: number; prog: KaossProgram }
  | { type: 'kaoss-output'; output: number }
  | { type: 'kaoss-gate'; enabled: boolean }
  | { type: 'kaoss-speed'; speed: number }
  | { type: 'mini-kaoss'; active: boolean; x: number; y: number; fx: MiniKaossFx; mix?: number; output?: number }
  | { type: 'janus'; janus: JanusParams }
  | { type: 'presence'; member: BandMember }
  | { type: 'roster'; members: BandMember[] }
  | {
      type: 'full-state';
      grid: Grid4D;
      bpm: number;
      playing: boolean;
      muted: boolean[];
      soloed: boolean[];
      delay: DelayParams;
      reverb: ReverbParams;
      kaossSlot: number;
      kaossProg: KaossProgram;
      kaossOutput: number;
      kaossGateArp: boolean;
      kaossGateSpeed: number;
      roster?: BandMember[];
    };

export interface BandMember {
  clientId: string;
  roleId: string;
  name: string;
  color: string;
  isCore: boolean;
}

const BAND_PRESETS: Omit<BandMember, 'clientId'>[] = [
  { roleId: 'core', name: 'Core Laptop (Inti)', color: '#ff4d00', isCore: true },
  { roleId: 'rangga', name: 'Engineer Rangga', color: '#38bdf8', isCore: false },
  { roleId: 'rici', name: 'Engineer Rici', color: '#22c55e', isCore: false },
  { roleId: 'iyem', name: 'Engineer Iyem', color: '#f59e0b', isCore: false },
  { roleId: 'tebo', name: 'Engineer Tebo', color: '#f43f5e', isCore: false },
  { roleId: 'member5', name: 'Engineer 5', color: '#a855f7', isCore: false },
];

const HECHT_PASSCODE = 'HECHT';

type SyncMessage = SyncPayload & {
  sender: string;
  senderName?: string;
  senderColor?: string;
};

const PEER_ICE_CONFIG = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' },
    { urls: 'stun:stun.cloudflare.com:3478' },
  ],
};

const CLIENT_ID = Math.random().toString(36).slice(2, 10);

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

  // Mini Kaoss Pad LFO Filter state (controlled by touch OR Left Analog Stick)
  const [mkpFx, setMkpFx] = useState<MiniKaossFx>('lpf');
  const [mkpHold, setMkpHold] = useState<boolean>(false);
  const [mkpMix, setMkpMix] = useState<number>(0.85);
  const [mkpOutput, setMkpOutput] = useState<number>(1.0);
  const [mkpPos, setMkpPos] = useState<{ x: number; y: number } | null>(null);
  const mkpActiveRef = useRef<boolean>(false);
  const padMkpLastSendRef = useRef<number>(0);

  // Walrus Audio JANUS (Tremolo + Fuzz Dual Joystick)
  const [janus, setJanus] = useState<JanusParams>({
    tremEnabled: false,
    fuzzEnabled: false,
    tremX: 0.45,
    tremY: 0.65,
    tremLevel: 1.0,
    fuzzX: 0.55,
    fuzzY: 0.5,
    fuzzLevel: 0.85,
    fuzzBlend: 0.75,
    mode: 'sym',
    bassBoost: false,
  });
  const padJanusTremRef = useRef<boolean>(false);
  const padJanusFuzzRef = useRef<boolean>(false);
  const padJanusLastSendRef = useRef<number>(0);

  useEffect(() => {
    padJanusTremRef.current = janus.tremEnabled;
    padJanusFuzzRef.current = janus.fuzzEnabled;
  }, [janus.tremEnabled, janus.fuzzEnabled]);

  const [zOrder, setZOrder] = useState<string[]>(['tenori', 'dl4', 'empress', 'kaoss', 'minikp', 'janus']);
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const windowElsRef = useRef<Record<string, HTMLDivElement | null>>({});
  const [patchCables, setPatchCables] = useState<
    { id: string; d: string; x1: number; y1: number; x2: number; y2: number; color: string }[]
  >([]);

  const registerWindowRef = useCallback((id: string, el: HTMLDivElement | null) => {
    windowElsRef.current[id] = el;
  }, []);

  const recomputeCables = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const cRect = canvas.getBoundingClientRect();
    const sLeft = canvas.scrollLeft;
    const sTop = canvas.scrollTop;

    const getAnchor = (winId: string, rx: number, ry: number) => {
      const el = windowElsRef.current[winId];
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return {
        x: r.left - cRect.left + sLeft + r.width * rx,
        y: r.top - cRect.top + sTop + r.height * ry,
      };
    };

    // Orthogonal neatly-routed top-mounted pedalboard cables (never crossing pedal faces)
    const getBox = (winId: string) => {
      const el = windowElsRef.current[winId];
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return {
        left: r.left - cRect.left + sLeft,
        right: r.right - cRect.left + sLeft,
        top: r.top - cRect.top + sTop,
        bottom: r.bottom - cRect.top + sTop,
        width: r.width,
        height: r.height,
      };
    };

    const buildRoundedPoly = (pts: [number, number][]) => {
      if (pts.length < 2) return '';
      const r = 10;
      let d = `M ${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(1)}`;
      for (let i = 1; i < pts.length - 1; i++) {
        const [px, py] = pts[i - 1];
        const [cx, cy] = pts[i];
        const [nx, ny] = pts[i + 1];
        const d1 = Math.hypot(cx - px, cy - py);
        const d2 = Math.hypot(nx - cx, ny - cy);
        const cr = Math.min(r, d1 / 2, d2 / 2);
        if (cr < 1.5) {
          d += ` L ${cx.toFixed(1)} ${cy.toFixed(1)}`;
          continue;
        }
        const bx = cx - ((cx - px) / d1) * cr;
        const by = cy - ((cy - py) / d1) * cr;
        const ax = cx + ((nx - cx) / d2) * cr;
        const ay = cy + ((ny - cy) / d2) * cr;
        d += ` L ${bx.toFixed(1)} ${by.toFixed(1)} Q ${cx.toFixed(1)} ${cy.toFixed(1)} ${ax.toFixed(1)} ${ay.toFixed(1)}`;
      }
      const last = pts[pts.length - 1];
      d += ` L ${last[0].toFixed(1)} ${last[1].toFixed(1)}`;
      return d;
    };

    const nextCables: { id: string; d: string; x1: number; y1: number; x2: number; y2: number; color: string }[] = [];

    const addSimpleTopCable = (
      id: string,
      from: [string, number, number],
      to: [string, number, number],
      laneOffset: number,
      color: string
    ) => {
      const p1 = getAnchor(...from);
      const p2 = getAnchor(...to);
      if (!p1 || !p2) return;
      const topY = Math.max(8, Math.min(p1.y, p2.y) + laneOffset);
      const d = buildRoundedPoly([
        [p1.x, p1.y],
        [p1.x, topY],
        [p2.x, topY],
        [p2.x, p2.y],
      ]);
      nextCables.push({ id, d, x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y, color });
    };

    // 1. Tenori -> DL4
    addSimpleTopCable('tenori-dl4', ['tenori', 0.72, 0.015], ['dl4', 0.14, 0.02], -22, '#ef4444');
    // 2. DL4 -> Empress
    addSimpleTopCable('dl4-empress', ['dl4', 0.86, 0.02], ['empress', 0.16, 0.02], -28, '#ef4444');

    // 3. Empress -> Mini KP (routed cleanly around right of Empress & through the gap above Mini KP)
    const empBox = getBox('empress');
    const mkpBox = getBox('minikp');
    const pEmpOut = getAnchor('empress', 0.84, 0.02);
    const pMkpIn = getAnchor('minikp', 0.65, 0.015);
    if (empBox && mkpBox && pEmpOut && pMkpIn) {
      const topY = Math.max(8, empBox.top - 26);
      const rightChannelX = empBox.right + 24;
      const gapY = (empBox.bottom + mkpBox.top) / 2;
      const d = buildRoundedPoly([
        [pEmpOut.x, pEmpOut.y],
        [pEmpOut.x, topY],
        [rightChannelX, topY],
        [rightChannelX, gapY],
        [pMkpIn.x, gapY],
        [pMkpIn.x, pMkpIn.y],
      ]);
      nextCables.push({
        id: 'empress-mkp',
        d,
        x1: pEmpOut.x,
        y1: pEmpOut.y,
        x2: pMkpIn.x,
        y2: pMkpIn.y,
        color: '#22c55e',
      });
    }

    // 4. Mini KP -> Kaossilator Pro+
    addSimpleTopCable('mkp-kaoss', ['minikp', 0.82, 0.015], ['kaoss', 0.16, 0.02], -22, '#ef4444');
    // 5. Kaossilator Pro+ -> Tenori Return
    addSimpleTopCable('kaoss-return', ['kaoss', 0.84, 0.02], ['tenori', 0.84, 0.015], -58, '#dc2626');

    setPatchCables(nextCables);
  }, []);

  const scheduleCableUpdate = useCallback(() => {
    requestAnimationFrame(recomputeCables);
  }, [recomputeCables]);
  const [syncEnabled, setSyncEnabled] = useState<boolean>(Boolean(import.meta.hot));
  const [audioMuted, setAudioMuted] = useState<boolean>(false);
  const [gamepadConnected, setGamepadConnected] = useState<boolean>(false);
  const [gamepadName, setGamepadName] = useState<string>('');
  const [padLastBtn, setPadLastBtn] = useState<string>('');
  const padConnectedRef = useRef<boolean>(false);
  const prevPadBtnsRef = useRef<boolean[]>([]);
  const padKaossActiveRef = useRef<boolean>(false);
  const padLastKaossSendRef = useRef<number>(0);

  // Hecht Band Access Gate & Live Colored Roster
  const [selectedRole, setSelectedRole] = useState<string>('core');
  const [customFifthName, setCustomFifthName] = useState<string>('Engineer 5');
  const [passcodeInput, setPasscodeInput] = useState<string>('');
  const [gateError, setGateError] = useState<string>('');
  const [currentMember, setCurrentMember] = useState<BandMember | null>(null);
  const [onlineRoster, setOnlineRoster] = useState<BandMember[]>([]);
  const [lastActor, setLastActor] = useState<{ name: string; color: string } | null>(null);
  const currentMemberRef = useRef<BandMember | null>(null);
  const onlineRosterRef = useRef<BandMember[]>([]);
  const connMemberMapRef = useRef<Map<DataConnection, BandMember>>(new Map());

  useEffect(() => {
    currentMemberRef.current = currentMember;
  }, [currentMember]);

  useEffect(() => {
    onlineRosterRef.current = onlineRoster;
  }, [onlineRoster]);

  // Online Room Sync (WebRTC PeerJS — works on GitHub Pages across iPhone/iPad/Mac/Win)
  const [roomCode, setRoomCode] = useState<string>('');
  const [joinInput, setJoinInput] = useState<string>('');
  const [roomRole, setRoomRole] = useState<'none' | 'host' | 'guest'>('none');
  const [roomStatus, setRoomStatus] = useState<string>('');
  const [peerCount, setPeerCount] = useState<number>(0);
  const peerRef = useRef<Peer | null>(null);
  const peerConnsRef = useRef<DataConnection[]>([]);
  const roomRoleRef = useRef<'none' | 'host' | 'guest'>('none');
  const joinTimeoutRef = useRef<number | null>(null);

  const sendSync = useCallback(
    (payload: SyncPayload) => {
      const me = currentMemberRef.current;
      const msg: SyncMessage = {
        ...payload,
        sender: CLIENT_ID,
        senderName: me?.name,
        senderColor: me?.color,
      };
      if (syncEnabled && import.meta.hot) {
        import.meta.hot.send('tenori:sync', msg);
      }
      for (const conn of peerConnsRef.current) {
        if (conn.open) {
          conn.send(msg);
        }
      }
    },
    [syncEnabled]
  );

  const updateDelay = useCallback(
    (updater: DelayParams | ((prev: DelayParams) => DelayParams)) => {
      setDelay((prev) => {
        const next = typeof updater === 'function' ? updater(prev) : updater;
        sendSync({ type: 'delay', delay: next });
        return next;
      });
    },
    [sendSync]
  );

  const updateReverb = useCallback(
    (updater: ReverbParams | ((prev: ReverbParams) => ReverbParams)) => {
      setReverb((prev) => {
        const next = typeof updater === 'function' ? updater(prev) : updater;
        sendSync({ type: 'reverb', reverb: next });
        return next;
      });
    },
    [sendSync]
  );

  const updateJanus = useCallback(
    (updater: JanusParams | ((prev: JanusParams) => JanusParams)) => {
      setJanus((prev) => {
        const next = typeof updater === 'function' ? updater(prev) : updater;
        sendSync({ type: 'janus', janus: next });
        return next;
      });
    },
    [sendSync]
  );

  const toggleAudioMute = useCallback(() => {
    setAudioMuted((prev) => {
      const next = !prev;
      synthEngine.setMasterMuted(next);
      return next;
    });
  }, []);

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

  useEffect(() => {
    synthEngine.setJanus(janus);
  }, [janus]);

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
      sendSync({ type: 'play', playing: false });
    } else {
      startPlayback();
      sendSync({ type: 'play', playing: true });
    }
  }, [isPlaying, startPlayback, stopPlayback, sendSync]);

  // Unified handler for incoming sync events (from Local Vite WS or Online PeerJS WebRTC)
  const handleIncomingSync = useCallback(
    (msg: SyncMessage, fromConn?: DataConnection) => {
      if (!msg || msg.sender === CLIENT_ID) return;

      if (msg.senderName && msg.senderColor && msg.type !== 'presence' && msg.type !== 'roster') {
        setLastActor({ name: msg.senderName, color: msg.senderColor });
      }

      // If we are the WebRTC host, relay to all other connected guests
      if (roomRoleRef.current === 'host' && fromConn) {
        for (const conn of peerConnsRef.current) {
          if (conn !== fromConn && conn.open) {
            conn.send(msg);
          }
        }
      }

      switch (msg.type) {
        case 'presence': {
          if (fromConn) {
            connMemberMapRef.current.set(fromConn, msg.member);
          }
          setOnlineRoster((prev) => {
            const exists = prev.some((m) => m.clientId === msg.member.clientId);
            const next = exists
              ? prev.map((m) => (m.clientId === msg.member.clientId ? msg.member : m))
              : [...prev, msg.member];
            if (roomRoleRef.current === 'host') {
              for (const conn of peerConnsRef.current) {
                if (conn.open) {
                  conn.send({ sender: CLIENT_ID, type: 'roster', members: next } as SyncMessage);
                }
              }
            }
            return next;
          });
          break;
        }
        case 'roster':
          setOnlineRoster(msg.members);
          break;
        case 'full-state':
          setGrid(msg.grid);
          setBpm(msg.bpm);
          if (msg.playing) startPlayback();
          else stopPlayback();
          setMuted(msg.muted);
          setSoloed(msg.soloed);
          setDelay(msg.delay);
          setReverb(msg.reverb);
          setKaossSlot(msg.kaossSlot);
          setKaossProg(msg.kaossProg);
          setKaossOutput(msg.kaossOutput);
          synthEngine.setKaossOutput(msg.kaossOutput);
          setKaossGateArp(msg.kaossGateArp);
          setKaossGateSpeed(msg.kaossGateSpeed);
          if (msg.roster) {
            setOnlineRoster(() => {
              const merged = [...msg.roster!];
              const me = currentMemberRef.current;
              if (me && !merged.some((m) => m.clientId === me.clientId)) {
                merged.push(me);
              }
              return merged;
            });
          }
          break;
        case 'grid':
          setGrid(msg.grid);
          break;
        case 'cell':
          setGrid((prev) =>
            prev.map((layerGrid, lIdx) =>
              lIdx === msg.layer
                ? layerGrid.map((rArr, rIdx) =>
                    rIdx === msg.row
                      ? rArr.map((v, cIdx) => (cIdx === msg.col ? msg.val : v))
                      : rArr
                  )
                : layerGrid
            )
          );
          if (msg.val) {
            synthEngine.triggerNote(msg.layer, msg.row);
          }
          break;
        case 'bpm':
          setBpm(msg.bpm);
          break;
        case 'play':
          if (msg.playing) startPlayback();
          else stopPlayback();
          break;
        case 'muted':
          setMuted(msg.muted);
          break;
        case 'soloed':
          setSoloed(msg.soloed);
          break;
        case 'delay':
          setDelay(msg.delay);
          break;
        case 'reverb':
          setReverb(msg.reverb);
          break;
        case 'kaoss-start':
          synthEngine.startKaoss(msg.x, msg.y, msg.prog);
          setKaossPos({ x: msg.x, y: msg.y });
          break;
        case 'kaoss-move':
          synthEngine.moveKaoss(msg.x, msg.y, msg.prog);
          setKaossPos({ x: msg.x, y: msg.y });
          break;
        case 'kaoss-stop':
          synthEngine.stopKaoss();
          setKaossPos(null);
          break;
        case 'kaoss-prog':
          setKaossSlot(msg.slot);
          setKaossProg(msg.prog);
          break;
        case 'kaoss-output':
          setKaossOutput(msg.output);
          synthEngine.setKaossOutput(msg.output);
          break;
        case 'kaoss-gate':
          setKaossGateArp(msg.enabled);
          break;
        case 'kaoss-speed':
          setKaossGateSpeed(msg.speed);
          break;
        case 'mini-kaoss':
          setMkpFx(msg.fx);
          if (typeof msg.mix === 'number') setMkpMix(msg.mix);
          if (typeof msg.output === 'number') setMkpOutput(msg.output);
          setMkpPos(msg.active ? { x: msg.x, y: msg.y } : null);
          synthEngine.setMiniKaoss(
            msg.active,
            msg.x,
            msg.y,
            msg.fx,
            msg.mix ?? mkpMix,
            msg.output ?? mkpOutput
          );
          break;
        case 'janus':
          setJanus(msg.janus);
          break;
      }
    },
    [startPlayback, stopPlayback, mkpMix, mkpOutput]
  );

  const handleIncomingSyncRef = useRef(handleIncomingSync);
  useEffect(() => {
    handleIncomingSyncRef.current = handleIncomingSync;
  }, [handleIncomingSync]);

  const fullStateRef = useRef({
    grid,
    bpm,
    isPlaying,
    muted,
    soloed,
    delay,
    reverb,
    kaossSlot,
    kaossProg,
    kaossOutput,
    kaossGateArp,
    kaossGateSpeed,
  });
  useEffect(() => {
    fullStateRef.current = {
      grid,
      bpm,
      isPlaying,
      muted,
      soloed,
      delay,
      reverb,
      kaossSlot,
      kaossProg,
      kaossOutput,
      kaossGateArp,
      kaossGateSpeed,
    };
  }, [
    grid,
    bpm,
    isPlaying,
    muted,
    soloed,
    delay,
    reverb,
    kaossSlot,
    kaossProg,
    kaossOutput,
    kaossGateArp,
    kaossGateSpeed,
  ]);

  const leaveOnlineRoom = useCallback(() => {
    if (joinTimeoutRef.current !== null) {
      clearTimeout(joinTimeoutRef.current);
      joinTimeoutRef.current = null;
    }
    for (const c of peerConnsRef.current) {
      c.close();
    }
    peerConnsRef.current = [];
    peerRef.current?.destroy();
    peerRef.current = null;
    roomRoleRef.current = 'none';
    setRoomRole('none');
    setRoomCode('');
    setPeerCount(0);
    setRoomStatus('');
  }, []);

  const attachPeerConn = useCallback((conn: DataConnection, isHost: boolean) => {
    const handleOpen = () => {
      if (joinTimeoutRef.current !== null) {
        clearTimeout(joinTimeoutRef.current);
        joinTimeoutRef.current = null;
      }
      if (!peerConnsRef.current.includes(conn)) {
        peerConnsRef.current.push(conn);
      }
      setPeerCount(peerConnsRef.current.length);
      setRoomStatus(isHost ? 'Terhubung' : 'Tersambung ke Core Laptop');

      const me = currentMemberRef.current;
      if (me) {
        conn.send({ sender: CLIENT_ID, type: 'presence', member: me } as SyncMessage);
      }

      if (isHost) {
        const st = fullStateRef.current;
        const initMsg: SyncMessage = {
          sender: CLIENT_ID,
          type: 'full-state',
          grid: st.grid,
          bpm: st.bpm,
          playing: st.isPlaying,
          muted: st.muted,
          soloed: st.soloed,
          delay: st.delay,
          reverb: st.reverb,
          kaossSlot: st.kaossSlot,
          kaossProg: st.kaossProg,
          kaossOutput: st.kaossOutput,
          kaossGateArp: st.kaossGateArp,
          kaossGateSpeed: st.kaossGateSpeed,
          roster: onlineRosterRef.current,
        };
        conn.send(initMsg);
      }
    };

    conn.on('open', handleOpen);
    if (conn.open) {
      handleOpen();
    }

    conn.on('data', (data) => {
      handleIncomingSyncRef.current(data as SyncMessage, conn);
    });

    conn.on('error', () => {
      setRoomStatus('Koneksi terputus / gagal');
    });

    conn.on('close', () => {
      peerConnsRef.current = peerConnsRef.current.filter((c) => c !== conn);
      setPeerCount(peerConnsRef.current.length);
      if (!isHost) {
        setRoomStatus('Terputus dari Host');
      }
      const leftMember = connMemberMapRef.current.get(conn);
      connMemberMapRef.current.delete(conn);
      if (leftMember && roomRoleRef.current === 'host') {
        setOnlineRoster((prev) => {
          const next = prev.filter((m) => m.clientId !== leftMember.clientId);
          for (const c of peerConnsRef.current) {
            if (c.open) {
              c.send({ sender: CLIENT_ID, type: 'roster', members: next } as SyncMessage);
            }
          }
          return next;
        });
      }
    });
  }, []);

  const hostOnlineRoom = useCallback(() => {
    leaveOnlineRoom();
    const code = String(Math.floor(1000 + Math.random() * 9000));
    const peerId = `hecht-tenori-${code}`;
    roomRoleRef.current = 'host';
    setRoomRole('host');
    setRoomCode(code);
    setRoomStatus('Membuka room...');

    const peer = new Peer(peerId, { config: PEER_ICE_CONFIG });
    peerRef.current = peer;

    peer.on('open', () => {
      setRoomStatus('Menunggu iPhone/iPad...');
    });

    peer.on('connection', (conn) => {
      attachPeerConn(conn, true);
    });

    peer.on('error', (err) => {
      setRoomStatus(`Error Host: ${err.type || 'PeerJS'}`);
    });
  }, [leaveOnlineRoom, attachPeerConn]);

  const joinOnlineRoom = useCallback(
    (targetCode: string) => {
      const clean = targetCode.trim().replace(/[^0-9a-zA-Z]/g, '');
      if (!clean) return;
      leaveOnlineRoom();
      roomRoleRef.current = 'guest';
      setRoomRole('guest');
      setRoomCode(clean);
      setRoomStatus(`Menyambung ${clean}...`);

      const peer = new Peer({ config: PEER_ICE_CONFIG });
      peerRef.current = peer;

      joinTimeoutRef.current = window.setTimeout(() => {
        if (peerConnsRef.current.length === 0) {
          setRoomStatus('Timeout — cek kode room & internet');
        }
      }, 12000);

      peer.on('open', () => {
        const conn = peer.connect(`hecht-tenori-${clean}`, { serialization: 'json' });
        attachPeerConn(conn, false);
      });

      peer.on('error', (err) => {
        if (joinTimeoutRef.current !== null) {
          clearTimeout(joinTimeoutRef.current);
          joinTimeoutRef.current = null;
        }
        setRoomStatus(
          err.type === 'peer-unavailable'
            ? `Room ${clean} tidak aktif`
            : `Gagal: ${err.type || 'koneksi'}`
        );
      });
    },
    [leaveOnlineRoom, attachPeerConn]
  );

  // Prefill room code if URL contains ?room=XXXX (auto-joins after Band Gate unlock)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const urlRoom = params.get('room');
    if (urlRoom) {
      setJoinInput(urlRoom);
    }
    return () => {
      leaveOnlineRoom();
    };
  }, [leaveOnlineRoom]);

  // Listen to real-time sync events from local Vite WebSocket (dev --host)
  useEffect(() => {
    if (!syncEnabled || !import.meta.hot) return;
    const handler = (msg: SyncMessage) => {
      handleIncomingSync(msg);
    };
    import.meta.hot.on('tenori:sync', handler);
    return () => {
      import.meta.hot?.off('tenori:sync', handler);
    };
  }, [syncEnabled, handleIncomingSync]);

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
      sendSync({ type: 'bpm', bpm: newBpm });
    }
  }, [sendSync]);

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

  // Keep latest callbacks in a ref for the Gamepad polling loop (Rexus Daxa / XInput)
  const padCallbacksRef = useRef({
    togglePlay,
    handleTapTempo,
    sendSync,
    kaossProg,
    mkpFx,
    mkpHold,
    mkpMix,
    mkpOutput,
    lightKaossPadCell: (_x: number, _y: number) => {},
  });
  useEffect(() => {
    padCallbacksRef.current = {
      togglePlay,
      handleTapTempo,
      sendSync,
      kaossProg,
      mkpFx,
      mkpHold,
      mkpMix,
      mkpOutput,
      lightKaossPadCell: (x: number, y: number) => {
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
      },
    };
  }, [togglePlay, handleTapTempo, sendSync, kaossProg, mkpFx, mkpHold, mkpMix, mkpOutput]);

  // Rexus Daxa / Standard Gamepad API integration
  useEffect(() => {
    const onConnect = (e: GamepadEvent) => {
      padConnectedRef.current = true;
      setGamepadConnected(true);
      setGamepadName(e.gamepad.id);
    };
    const onDisconnect = () => {
      padConnectedRef.current = false;
      setGamepadConnected(false);
      setGamepadName('');
      setPadLastBtn('');
      if (padKaossActiveRef.current) {
        padKaossActiveRef.current = false;
        synthEngine.stopKaoss();
        setKaossPos(null);
        padCallbacksRef.current.sendSync({ type: 'kaoss-stop' });
      }
    };

    window.addEventListener('gamepadconnected', onConnect);
    window.addEventListener('gamepaddisconnected', onDisconnect);

    let rafId = 0;
    const pollGamepad = () => {
      const gamepads = navigator.getGamepads ? navigator.getGamepads() : [];
      const pad = Array.from(gamepads).find((g): g is Gamepad => g !== null);

      if (pad) {
        if (!padConnectedRef.current) {
          padConnectedRef.current = true;
          setGamepadConnected(true);
          setGamepadName(pad.id);
        }

        const btns = pad.buttons.map((b) => b.pressed || b.value > 0.35);
        const prev = prevPadBtnsRef.current;
        const justPressed = (idx: number) => Boolean(btns[idx] && !prev[idx]);
        const cbs = padCallbacksRef.current;

        // Track last pressed button index for quick diagnostics
        for (let i = 0; i < btns.length; i++) {
          if (justPressed(i)) {
            setPadLastBtn(`B${i}`);
            break;
          }
        }

        // Start (9): Play / Stop
        if (justPressed(9)) {
          synthEngine.ensureContext();
          cbs.togglePlay();
        }
        // Select / Back (8): Tap Tempo
        if (justPressed(8)) {
          cbs.handleTapTempo();
        }
        // D-Pad Up/Down (12/13): Switch active layer
        if (justPressed(12)) {
          setActiveLayer((l) => ((l + 3) % 4) as LayerIndex);
        }
        if (justPressed(13)) {
          setActiveLayer((l) => ((l + 1) % 4) as LayerIndex);
        }
        // D-Pad Left/Right (14/15): BPM -2 / +2
        if (justPressed(14)) {
          setBpm((b) => {
            const next = Math.max(60, b - 2);
            cbs.sendSync({ type: 'bpm', bpm: next });
            return next;
          });
        }
        if (justPressed(15)) {
          setBpm((b) => {
            const next = Math.min(200, b + 2);
            cbs.sendSync({ type: 'bpm', bpm: next });
            return next;
          });
        }
        // A/B/X/Y (0/1/2/3): Mute Layer 1-4
        for (let i = 0; i < 4; i++) {
          if (justPressed(i)) {
            setMuted((m) => {
              const next = m.map((v, idx) => (idx === i ? !v : v));
              cbs.sendSync({ type: 'muted', muted: next });
              return next;
            });
          }
        }
        // L1 (4): Toggle DL4 MkII Delay
        if (justPressed(4)) {
          synthEngine.ensureContext();
          setDelay((d) => {
            const next = { ...d, enabled: !d.enabled };
            cbs.sendSync({ type: 'delay', delay: next });
            return next;
          });
        }
        // R1 (5): Toggle Empress Reverb
        if (justPressed(5)) {
          synthEngine.ensureContext();
          setReverb((r) => {
            const next = { ...r, enabled: !r.enabled };
            cbs.sendSync({ type: 'reverb', reverb: next });
            return next;
          });
        }

        // --- L3 (B10): TOGGLE JANUS TREMOLO | R3 (B11): TOGGLE JANUS FUZZ ---
        const ltPressed = Boolean(pad.buttons[6] && (pad.buttons[6].pressed || pad.buttons[6].value > 0.2));
        const rtPressed = Boolean(pad.buttons[7] && (pad.buttons[7].pressed || pad.buttons[7].value > 0.2));
        const lx = pad.axes[0] ?? 0;
        const ly = pad.axes[1] ?? 0;
        const rx = pad.axes[2] ?? 0;
        const ry = pad.axes[3] ?? 0;

        if (justPressed(10)) {
          synthEngine.ensureContext();
          const nextTrem = !padJanusTremRef.current;
          padJanusTremRef.current = nextTrem;
          setJanus((prev) => {
            const next = { ...prev, tremEnabled: nextTrem };
            cbs.sendSync({ type: 'janus', janus: next });
            return next;
          });
          if (nextTrem && mkpActiveRef.current && !cbs.mkpHold) {
            mkpActiveRef.current = false;
            synthEngine.setMiniKaoss(false, 0.5, 0.5, cbs.mkpFx, cbs.mkpMix, cbs.mkpOutput);
            setMkpPos(null);
          }
        }

        if (justPressed(11)) {
          synthEngine.ensureContext();
          const nextFuzz = !padJanusFuzzRef.current;
          padJanusFuzzRef.current = nextFuzz;
          setJanus((prev) => {
            const next = { ...prev, fuzzEnabled: nextFuzz };
            cbs.sendSync({ type: 'janus', janus: next });
            return next;
          });
          if (nextFuzz && padKaossActiveRef.current) {
            padKaossActiveRef.current = false;
            synthEngine.stopKaoss();
            setKaossPos(null);
          }
        }

        const tremActive = padJanusTremRef.current;
        const fuzzActive = padJanusFuzzRef.current;

        if (tremActive || fuzzActive) {
          const tX = Math.min(1, Math.max(0, (lx + 1) / 2));
          const tY = Math.min(1, Math.max(0, (1 - ly) / 2));
          const fX = Math.min(1, Math.max(0, (rx + 1) / 2));
          const fY = Math.min(1, Math.max(0, (1 - ry) / 2));

          setJanus((prev) => {
            const next: JanusParams = {
              ...prev,
              ...(tremActive ? { tremX: tX, tremY: tY } : {}),
              ...(fuzzActive ? { fuzzX: fX, fuzzY: fY } : {}),
            };
            const now = performance.now();
            if (now - padJanusLastSendRef.current > 40) {
              padJanusLastSendRef.current = now;
              cbs.sendSync({ type: 'janus', janus: next });
            }
            return next;
          });
        }

        // --- LEFT ANALOG (axes 0,1) or LT/L2 (6): Mini Kaoss Pad Master FX (when Janus TREM off) ---
        if (!tremActive) {
          const lMag = Math.hypot(lx, ly);
          const mkpShouldPlay = ltPressed || lMag > 0.18;
          const mkpX = Math.min(1, Math.max(0, (lx + 1) / 2));
          const mkpY = Math.min(1, Math.max(0, (1 - ly) / 2));

          if (mkpShouldPlay) {
            synthEngine.ensureContext();
            mkpActiveRef.current = true;
            synthEngine.setMiniKaoss(true, mkpX, mkpY, cbs.mkpFx, cbs.mkpMix, cbs.mkpOutput);
            setMkpPos({ x: mkpX, y: mkpY });
            const now = performance.now();
            if (now - padMkpLastSendRef.current > 35) {
              padMkpLastSendRef.current = now;
              cbs.sendSync({
                type: 'mini-kaoss',
                active: true,
                x: mkpX,
                y: mkpY,
                fx: cbs.mkpFx,
                mix: cbs.mkpMix,
                output: cbs.mkpOutput,
              });
            }
          } else if (mkpActiveRef.current && !cbs.mkpHold) {
            mkpActiveRef.current = false;
            synthEngine.setMiniKaoss(false, 0.5, 0.5, cbs.mkpFx, cbs.mkpMix, cbs.mkpOutput);
            setMkpPos(null);
            cbs.sendSync({
              type: 'mini-kaoss',
              active: false,
              x: 0.5,
              y: 0.5,
              fx: cbs.mkpFx,
              mix: cbs.mkpMix,
              output: cbs.mkpOutput,
            });
          }
        }

        // --- RIGHT ANALOG (axes 2,3) or RT/R2 (7): Korg Kaossilator Pro+ Synth (when Janus FUZZ off) ---
        if (!fuzzActive) {
          const rMag = Math.hypot(rx, ry);
          const shouldPlayKaoss = rtPressed || rMag > 0.18;
          const x = Math.min(1, Math.max(0, (rx + 1) / 2));
          const y = Math.min(1, Math.max(0, (1 - ry) / 2));

          if (shouldPlayKaoss) {
            if (!padKaossActiveRef.current) {
              padKaossActiveRef.current = true;
              synthEngine.ensureContext();
              synthEngine.startKaoss(x, y, cbs.kaossProg);
              setKaossPos({ x, y });
              cbs.lightKaossPadCell(x, y);
              cbs.sendSync({ type: 'kaoss-start', x, y, prog: cbs.kaossProg });
            } else {
              synthEngine.moveKaoss(x, y, cbs.kaossProg);
              setKaossPos({ x, y });
              cbs.lightKaossPadCell(x, y);
              const now = performance.now();
              if (now - padLastKaossSendRef.current > 35) {
                padLastKaossSendRef.current = now;
                cbs.sendSync({ type: 'kaoss-move', x, y, prog: cbs.kaossProg });
              }
            }
          } else if (padKaossActiveRef.current) {
            padKaossActiveRef.current = false;
            synthEngine.stopKaoss();
            setKaossPos(null);
            cbs.sendSync({ type: 'kaoss-stop' });
          }
        }

        prevPadBtnsRef.current = btns;
      }

      rafId = requestAnimationFrame(pollGamepad);
    };

    rafId = requestAnimationFrame(pollGamepad);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('gamepadconnected', onConnect);
      window.removeEventListener('gamepaddisconnected', onDisconnect);
    };
  }, []);

  const toggleCell = useCallback(
    (row: number, col: number) => {
      synthEngine.ensureContext();
      setGrid((prev) => {
        const newVal = !prev[activeLayer][row][col];
        const next = prev.map((layerGrid, lIdx) =>
          lIdx === activeLayer
            ? layerGrid.map((rArr, rIdx) =>
                rIdx === row ? rArr.map((val, cIdx) => (cIdx === col ? newVal : val)) : rArr
              )
            : layerGrid
        );
        if (newVal) {
          synthEngine.triggerNote(activeLayer, row);
        }
        sendSync({ type: 'cell', layer: activeLayer, row, col, val: newVal });
        return next;
      });
    },
    [activeLayer, sendSync]
  );

  const toggleMute = (idx: number) => {
    setMuted((prev) => {
      const next = prev.map((v, i) => (i === idx ? !v : v));
      sendSync({ type: 'muted', muted: next });
      return next;
    });
  };

  const toggleSolo = (idx: number) => {
    setSoloed((prev) => {
      const next = prev.map((v, i) => (i === idx ? !v : v));
      sendSync({ type: 'soloed', soloed: next });
      return next;
    });
  };

  const clearLayer = () => {
    setGrid((prev) => {
      const next = prev.map((layerGrid, idx) =>
        idx === activeLayer
          ? Array.from({ length: GRID_SIZE }, () => Array(GRID_SIZE).fill(false))
          : layerGrid
      );
      sendSync({ type: 'grid', grid: next });
      return next;
    });
  };

  const clearAll = () => {
    const empty = createEmptyGrid();
    setGrid(empty);
    sendSync({ type: 'grid', grid: empty });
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
      updateDelay((d) => ({ ...d, enabled: false }));
      return;
    }
    setDl4Preset(slot);
    if (slot === 'A') {
      updateDelay({
        enabled: true,
        mode: 'vintage',
        time: 0.36,
        feedback: 0.42,
        tweak: 0.4,
        tweez: 0.3,
        mix: 0.38,
      });
    } else if (slot === 'B') {
      updateDelay({
        enabled: true,
        mode: 'pingpong',
        time: 0.25,
        feedback: 0.55,
        tweak: 0.65,
        tweez: 0.8,
        mix: 0.45,
      });
    } else {
      updateDelay({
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
      updateDelay((d) => ({ ...d, time: Number(sec.toFixed(2)) }));
    }
  };

  const cycleReverbMode = () => {
    const modes: ReverbMode[] = ['hall', 'plate', 'spring', 'ambient', 'shimmer', 'mod'];
    const nextIdx = (modes.indexOf(reverb.mode) + 1) % modes.length;
    updateReverb((r) => ({ ...r, mode: modes[nextIdx] }));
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
    sendSync({ type: 'kaoss-start', x: pos.x, y: pos.y, prog: kaossProg });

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
    sendSync({ type: 'kaoss-move', x: pos.x, y: pos.y, prog: kaossProg });
  };

  const handleKaossUp = () => {
    if (kaossGateTimerRef.current) {
      clearInterval(kaossGateTimerRef.current);
      kaossGateTimerRef.current = null;
    }
    kaossActivePosRef.current = null;
    setKaossPos(null);
    synthEngine.stopKaoss();
    sendSync({ type: 'kaoss-stop' });
  };

  const handleMkpDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    synthEngine.ensureContext();
    const pos = updateKaossFromPointer(e);
    mkpActiveRef.current = true;
    setMkpPos(pos);
    synthEngine.setMiniKaoss(true, pos.x, pos.y, mkpFx, mkpMix, mkpOutput);
    sendSync({ type: 'mini-kaoss', active: true, x: pos.x, y: pos.y, fx: mkpFx, mix: mkpMix, output: mkpOutput });
  };

  const handleMkpMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!mkpActiveRef.current) return;
    const pos = updateKaossFromPointer(e);
    setMkpPos(pos);
    synthEngine.setMiniKaoss(true, pos.x, pos.y, mkpFx, mkpMix, mkpOutput);
    sendSync({ type: 'mini-kaoss', active: true, x: pos.x, y: pos.y, fx: mkpFx, mix: mkpMix, output: mkpOutput });
  };

  const handleMkpUp = () => {
    if (mkpHold) return;
    mkpActiveRef.current = false;
    setMkpPos(null);
    synthEngine.setMiniKaoss(false, 0.5, 0.5, mkpFx, mkpMix, mkpOutput);
    sendSync({ type: 'mini-kaoss', active: false, x: 0.5, y: 0.5, fx: mkpFx, mix: mkpMix, output: mkpOutput });
  };

  const handleUnlockBand = (e: React.FormEvent) => {
    e.preventDefault();
    if (passcodeInput.trim().toUpperCase() !== HECHT_PASSCODE) {
      setGateError('Passcode salah! Khusus anggota band HECHT.');
      return;
    }
    const preset = BAND_PRESETS.find((p) => p.roleId === selectedRole) ?? BAND_PRESETS[0];
    const finalName =
      preset.roleId === 'member5' && customFifthName.trim()
        ? customFifthName.trim()
        : preset.name;
    const member: BandMember = {
      clientId: CLIENT_ID,
      roleId: preset.roleId,
      name: finalName,
      color: preset.color,
      isCore: preset.isCore,
    };
    setCurrentMember(member);
    currentMemberRef.current = member;
    setOnlineRoster([member]);
    setGateError('');

    // Broadcast presence if already connected in local Wi-Fi or room
    sendSync({ type: 'presence', member });

    // Auto-host if Core Laptop, or auto-join if ?room= is in URL
    const urlRoom = new URLSearchParams(window.location.search).get('room');
    if (urlRoom) {
      setJoinInput(urlRoom);
      joinOnlineRoom(urlRoom);
    } else if (member.isCore && !import.meta.hot) {
      hostOnlineRoom();
    }
  };

  const activeKaossMem = KAOSS_MEM_PROGRAMS.find((m) => m.slot === kaossSlot) ?? KAOSS_MEM_PROGRAMS[0];
  const kaossLcdText = kaossDisplayMode === 'BPM' ? String(bpm).padStart(3, '0') : activeKaossMem.code;

  useEffect(() => {
    scheduleCableUpdate();
    window.addEventListener('resize', scheduleCableUpdate);
    return () => window.removeEventListener('resize', scheduleCableUpdate);
  }, [scheduleCableUpdate, currentMember]);

  if (!currentMember) {
    return (
      <div className="hecht-gate-backdrop">
        <form className="hecht-gate-card" onSubmit={handleUnlockBand}>
          <div className="hecht-gate-header">
            <span className="led-indicator" />
            <div>
              <div className="brand-maker">hecht-engineering</div>
              <h2>HECHT BAND STUDIO ACCESS</h2>
            </div>
          </div>
          <p className="hecht-gate-sub">
            Halaman khusus 1 Laptop Inti &amp; 5 Personil Band Hecht. Pilih identitas Anda:
          </p>

          <div className="hecht-role-grid">
            {BAND_PRESETS.map((p) => (
              <button
                key={p.roleId}
                type="button"
                className={`hecht-role-btn ${selectedRole === p.roleId ? 'selected' : ''}`}
                style={{ '--member-color': p.color } as React.CSSProperties}
                onClick={() => setSelectedRole(p.roleId)}
              >
                <span className="hecht-role-dot" style={{ background: p.color }} />
                <span>{p.name}</span>
              </button>
            ))}
          </div>

          {selectedRole === 'member5' && (
            <input
              type="text"
              className="hecht-gate-input"
              placeholder="Nama Engineer 5 (opsional)"
              value={customFifthName}
              onChange={(e) => setCustomFifthName(e.target.value)}
              maxLength={24}
            />
          )}

          <input
            type="password"
            className="hecht-gate-input"
            placeholder="Masukkan Passcode Band (HECHT)"
            value={passcodeInput}
            onChange={(e) => setPasscodeInput(e.target.value)}
            autoFocus
          />

          {gateError && <div className="hecht-gate-error">{gateError}</div>}

          <button type="submit" className="btn btn-play hecht-gate-submit">
            MASUK STUDIO →
          </button>
        </form>
      </div>
    );
  }

  return (
    <div ref={canvasRef} className="desk-canvas">
      {/* Dynamic Send/Return Patch Cables SVG Overlay */}
      <svg className="patch-cables-svg" aria-hidden="true">
        {patchCables.map((c) => (
          <g key={c.id}>
            <path d={c.d} className="patch-cable-shadow" />
            <path d={c.d} className="patch-cable-wire" style={{ stroke: c.color }} />
            <path d={c.d} className="patch-cable-highlight" />
            {/* Right-angle pancake mono jack plug 1 */}
            <g transform={`translate(${c.x1}, ${c.y1})`}>
              <rect x={-4} y={-12} width={8} height={9} rx={2} className="pancake-boot" />
              <circle cx={0} cy={0} r={9} className="pancake-metal-rim" />
              <circle cx={0} cy={0} r={6.8} className="pancake-black-cap" />
              <circle cx={0} cy={-4} r={1.3} className="pancake-screw" />
            </g>
            {/* Right-angle pancake mono jack plug 2 */}
            <g transform={`translate(${c.x2}, ${c.y2})`}>
              <rect x={-4} y={-12} width={8} height={9} rx={2} className="pancake-boot" />
              <circle cx={0} cy={0} r={9} className="pancake-metal-rim" />
              <circle cx={0} cy={0} r={6.8} className="pancake-black-cap" />
              <circle cx={0} cy={-4} r={1.3} className="pancake-screw" />
            </g>
          </g>
        ))}
      </svg>

      {/* Tenori-II Window */}
      <DraggableWindow
        id="tenori"
        title="hecht-engineering TENORI-II"
        defaultPos={{ x: 24, y: 76 }}
        zIndex={getZ('tenori')}
        onFocus={bringToFront}
        onMove={scheduleCableUpdate}
        registerRef={registerWindowRef}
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
                  onChange={(e) => {
                    const nextBpm = Number(e.target.value);
                    setBpm(nextBpm);
                    sendSync({ type: 'bpm', bpm: nextBpm });
                  }}
                />
              </label>

              {import.meta.hot && (
                <button
                  type="button"
                  className={`btn btn-sync ${syncEnabled ? 'on' : ''}`}
                  onClick={() => setSyncEnabled((s) => !s)}
                  title="Sinkronkan kontrol antar perangkat (Laptop & iPhone) di Wi-Fi lokal"
                >
                  {syncEnabled ? '● SYNC ON' : '○ SYNC OFF'}
                </button>
              )}

              <button
                type="button"
                className={`btn btn-audio ${audioMuted ? 'muted' : ''}`}
                onClick={toggleAudioMute}
                title="Matikan suara di perangkat ini (berguna jika iPhone hanya jadi controller)"
              >
                {audioMuted ? '🔇 MUTED' : '🔊 AUDIO'}
              </button>

              <span
                className={`pad-badge ${gamepadConnected ? 'connected' : ''}`}
                title={
                  gamepadConnected
                    ? `Controller terhubung: ${gamepadName}`
                    : 'Tekan tombol apa saja di Rexus Daxa untuk menghubungkan'
                }
              >
                🎮 {gamepadConnected ? `PAD ON${padLastBtn ? ` (${padLastBtn})` : ''}` : 'NO PAD'}
              </span>
            </div>
          </header>

          {/* Online Room Sync Bar (WebRTC for GitHub Pages / Internet) */}
          <div className="room-sync-bar">
            {roomRole === 'none' ? (
              <>
                <span className="room-title">🌐 ONLINE SYNC</span>
                <div className="panic-host-wrap">
                  <button
                    type="button"
                    className="btn-panic-host"
                    onClick={hostOnlineRoom}
                    title="Host Room (Core Laptop)"
                    aria-label="Host Room"
                  />
                  <span className="panic-label">host room</span>
                </div>
                <div className="room-join-group">
                  <input
                    type="text"
                    className="room-input"
                    placeholder="Kode Room (4 digit)"
                    value={joinInput}
                    onChange={(e) => setJoinInput(e.target.value)}
                    maxLength={8}
                  />
                  <button
                    type="button"
                    className="btn"
                    onClick={() => joinOnlineRoom(joinInput)}
                  >
                    JOIN
                  </button>
                </div>
              </>
            ) : (
              <>
                <span className="room-live-badge">
                  ● {roomRole === 'host' ? 'HOST' : 'GUEST'} ROOM: <strong>{roomCode}</strong> ({peerCount} device)
                </span>
                <span className="room-status-text">{roomStatus}</span>
                {roomRole === 'host' && (
                  <button
                    type="button"
                    className="btn"
                    onClick={() => {
                      const url = `${window.location.origin}${window.location.pathname}?room=${roomCode}`;
                      void navigator.clipboard?.writeText(url);
                      setRoomStatus('Link disalin!');
                    }}
                  >
                    📋 COPY LINK
                  </button>
                )}
                <button type="button" className="btn btn-danger" onClick={leaveOnlineRoom}>
                  ✕ LEAVE
                </button>
              </>
            )}
          </div>

          {/* Live Color-Coded Band Roster */}
          <div className="band-roster-bar">
            <span className="roster-label">ONLINE:</span>
            <div className="roster-pills">
              {onlineRoster.map((m) => (
                <span
                  key={m.clientId}
                  className={`roster-pill ${m.clientId === CLIENT_ID ? 'is-me' : ''}`}
                  style={{ '--member-color': m.color } as React.CSSProperties}
                >
                  <span className="roster-dot" style={{ background: m.color, boxShadow: `0 0 8px ${m.color}` }} />
                  <span>{m.name}</span>
                </span>
              ))}
            </div>
            {lastActor && (
              <span className="roster-activity" style={{ color: lastActor.color }}>
                ● {lastActor.name} aktif
              </span>
            )}
          </div>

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

      {/* Effects Pedals Row — Placed Below on Scroll */}
      <div className="effects-row">
      {/* Line 6 DL4 MkII Window */}
      <DraggableWindow
        id="dl4"
        title="LINE 6 DL4 MkII"
        defaultPos={{ x: 944, y: 76 }}
        zIndex={getZ('dl4')}
        onFocus={bringToFront}
        onMove={scheduleCableUpdate}
        registerRef={registerWindowRef}
      >
        <div className={`dl4-mk2-chassis ${delay.enabled ? 'on' : ''}`}>
          {/* Top Metallic Green Ledge */}
          <div className="dl4-mk2-top">
            <span className="dl4-mk2-line6">LINE 6</span>
            <span className="dl4-mk2-title">DL4 MkII</span>
          </div>

          {/* Recessed Glossy Black Control Strip */}
          <div className="dl4-mk2-strip">
            {/* Left Model Selector Knob */}
            <div className="dl4-mk2-selector-col">
              <div className="dl4-mk2-selector-ring">
                <button
                  type="button"
                  className="dl4-mk2-selector-knob"
                  onClick={() => {
                    const modes: Dl4Mode[] = ['vintage', 'analog', 'digital', 'mod', 'pingpong', 'lofi'];
                    const next = modes[(modes.indexOf(delay.mode) + 1) % modes.length];
                    updateDelay((d) => ({ ...d, mode: next }));
                  }}
                  title={`Klik untuk ganti mode delay (${delay.mode.toUpperCase()})`}
                >
                  <span
                    className="dl4-mk2-selector-bar"
                    style={{
                      transform: `rotate(${-120 + ['vintage', 'analog', 'digital', 'mod', 'pingpong', 'lofi'].indexOf(delay.mode) * 48}deg)`,
                    }}
                  />
                </button>
              </div>
              <span className="dl4-mk2-mode-caption">{delay.mode.toUpperCase()}</span>
            </div>

            {/* 5 Parameter Knobs with Green Bezel Rings */}
            <div className="dl4-mk2-knobs">
              <RotaryKnob
                label="TIME/SUBDIV"
                min={0.05}
                max={1.5}
                step={0.01}
                value={delay.time}
                displayValue={`${Math.round(delay.time * 1000)}ms`}
                onChange={(v) => updateDelay((d) => ({ ...d, time: v }))}
              />
              <RotaryKnob
                label="REPEATS"
                min={0}
                max={0.9}
                step={0.01}
                value={delay.feedback}
                displayValue={`${Math.round(delay.feedback * 100)}%`}
                onChange={(v) => updateDelay((d) => ({ ...d, feedback: v }))}
              />
              <RotaryKnob
                label="TWEAK"
                min={0}
                max={1}
                step={0.01}
                value={delay.tweak}
                displayValue={`${Math.round(delay.tweak * 100)}%`}
                onChange={(v) => updateDelay((d) => ({ ...d, tweak: v }))}
              />
              <RotaryKnob
                label="TWEEZ"
                min={0}
                max={1}
                step={0.01}
                value={delay.tweez}
                displayValue={`${Math.round(delay.tweez * 100)}%`}
                onChange={(v) => updateDelay((d) => ({ ...d, tweez: v }))}
              />
              <RotaryKnob
                label="MIX"
                min={0}
                max={1}
                step={0.01}
                value={delay.mix}
                displayValue={`${Math.round(delay.mix * 100)}%`}
                onChange={(v) => updateDelay((d) => ({ ...d, mix: v }))}
              />
            </div>
          </div>

          {/* Bottom Sloped Metallic Green Deck with 4 Halo Footswitches */}
          <div className="dl4-mk2-deck">
            {([
              { slot: 'A' as const, sub: '● / DUB' },
              { slot: 'B' as const, sub: '▶ / ■' },
              { slot: 'C' as const, sub: '▶ ONCE' },
            ]).map(({ slot, sub }) => {
              const isActive = delay.enabled && dl4Preset === slot;
              return (
                <div key={slot} className="dl4-mk2-sw-col">
                  <span className="dl4-mk2-sw-label">{slot}</span>
                  <button
                    type="button"
                    className={`dl4-mk2-halo-btn ${isActive ? 'lit-green' : ''}`}
                    onClick={() => handleDl4Preset(slot)}
                    aria-label={`DL4 Preset ${slot}`}
                  >
                    <span className="dl4-mk2-chrome-cap" />
                  </button>
                  <span className="dl4-mk2-sw-sub">{sub}</span>
                </div>
              );
            })}

            <div className="dl4-mk2-sw-col">
              <span className="dl4-mk2-sw-label">TAP</span>
              <button
                type="button"
                className="dl4-mk2-halo-btn lit-red"
                onClick={handleDl4Tap}
                aria-label="DL4 Tap Tempo"
              >
                <span className="dl4-mk2-chrome-cap" />
              </button>
              <span className="dl4-mk2-sw-sub">½ / ←</span>
            </div>
          </div>
        </div>
      </DraggableWindow>

      {/* Empress Reverb Window */}
      <DraggableWindow
        id="empress"
        title="EMPRESS REVERB"
        defaultPos={{ x: 1324, y: 76 }}
        zIndex={getZ('empress')}
        onFocus={bringToFront}
        onMove={scheduleCableUpdate}
        registerRef={registerWindowRef}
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
              onChange={(e) => updateReverb((r) => ({ ...r, mode: e.target.value as ReverbMode }))}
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
              onChange={(v) => updateReverb((r) => ({ ...r, decay: v }))}
            />
            <RotaryKnob
              label="MIX"
              min={0}
              max={1}
              step={0.01}
              value={reverb.mix}
              displayValue={`${Math.round(reverb.mix * 100)}%`}
              onChange={(v) => updateReverb((r) => ({ ...r, mix: v }))}
            />
            <RotaryKnob
              label="OUTPUT"
              min={0.2}
              max={1.5}
              step={0.05}
              value={reverb.output}
              displayValue={`${Math.round(reverb.output * 100)}%`}
              onChange={(v) => updateReverb((r) => ({ ...r, output: v }))}
            />
            <RotaryKnob
              label="LOW"
              min={-12}
              max={6}
              step={1}
              value={reverb.low}
              displayValue={`${reverb.low > 0 ? '+' : ''}${reverb.low}dB`}
              onChange={(v) => updateReverb((r) => ({ ...r, low: v }))}
            />
            <RotaryKnob
              label="HIGH"
              min={800}
              max={12000}
              step={100}
              value={reverb.high}
              displayValue={`${(reverb.high / 1000).toFixed(1)}k`}
              onChange={(v) => updateReverb((r) => ({ ...r, high: v }))}
            />
            <RotaryKnob
              label="THING 1"
              min={0}
              max={1}
              step={0.01}
              value={reverb.thing1}
              displayValue={`${Math.round(reverb.thing1 * 100)}%`}
              onChange={(v) => updateReverb((r) => ({ ...r, thing1: v }))}
            />
          </div>

          <div className="empress-switches">
            <button type="button" className="te-round-sw" onClick={cycleReverbMode}>
              MODE
            </button>
            <button
              type="button"
              className={`te-round-sw ${reverb.freeze ? 'active-freeze' : ''}`}
              onClick={() => {
                synthEngine.ensureContext();
                updateReverb((r) => ({ ...r, enabled: true, freeze: !r.freeze }));
              }}
            >
              HOLD
            </button>
            <button
              type="button"
              className={`te-sq-sw te-byp ${reverb.enabled ? 'active-blue-sw' : ''}`}
              onClick={() => {
                synthEngine.ensureContext();
                updateReverb((r) => ({ ...r, enabled: !r.enabled }));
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
        defaultPos={{ x: 1250, y: 455 }}
        zIndex={getZ('kaoss')}
        onFocus={bringToFront}
        onMove={scheduleCableUpdate}
        registerRef={registerWindowRef}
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
                  sendSync({ type: 'kaoss-output', output: v });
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
                  onChange={(e) => {
                    const next = Number(e.target.value);
                    setKaossGateSpeed(next);
                    sendSync({ type: 'kaoss-speed', speed: next });
                  }}
                  aria-label="Gate Arp Time/Speed"
                />
              </div>

              <button
                type="button"
                className={`kp-btn kp-gate ${kaossGateArp ? 'lit-white' : ''}`}
                onClick={() =>
                  setKaossGateArp((g) => {
                    const next = !g;
                    sendSync({ type: 'kaoss-gate', enabled: next });
                    return next;
                  })
                }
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
                            sendSync({ type: 'kaoss-prog', slot: item.slot, prog: item.prog });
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

      {/* KORG MINI KAOSS PAD Window (LFO Filter Equalizer / TE Vibe, Left Analog Stick FX) */}
      <DraggableWindow
        id="minikp"
        title="KORG MINI KP • LFO FILTER"
        defaultPos={{ x: 970, y: 410 }}
        zIndex={getZ('minikp')}
        onFocus={bringToFront}
        onMove={scheduleCableUpdate}
        registerRef={registerWindowRef}
      >
        <div className="mkp-chassis">
          <div className="mkp-header">
            <div className="mkp-brand-wrap">
              <span className="mkp-brand">KORG</span>
              <span className="mkp-model">LFO FILTER</span>
            </div>
            <span className="mkp-lcd">
              {mkpFx.toUpperCase()} {mkpPos ? `${(0.3 * Math.pow(46, mkpPos.x)).toFixed(1)}Hz` : '---'}
            </span>
          </div>

          <div
            className={`mkp-pad ${mkpPos ? 'active' : ''}`}
            onPointerDown={handleMkpDown}
            onPointerMove={handleMkpMove}
            onPointerUp={handleMkpUp}
            onPointerCancel={handleMkpUp}
          >
            <div className="mkp-eq-bars" aria-hidden="true">
              {Array.from({ length: 12 }, (_, i) => {
                const bandPos = i / 11;
                let heightPct = 18;
                if (mkpPos) {
                  const cutoff = mkpPos.x;
                  const res = mkpPos.y;
                  const dist = Math.abs(bandPos - cutoff);
                  const resPeak = Math.exp(-(dist * dist) / 0.018) * (res * 58);

                  if (mkpFx === 'lpf') {
                    const pass = bandPos <= cutoff ? 62 : Math.max(10, 62 - (bandPos - cutoff) * 165);
                    heightPct = Math.min(96, pass + resPeak);
                  } else if (mkpFx === 'hpf') {
                    const pass = bandPos >= cutoff ? 62 : Math.max(10, 62 - (cutoff - bandPos) * 165);
                    heightPct = Math.min(96, pass + resPeak);
                  } else {
                    const pass = Math.max(10, 74 - dist * 160);
                    heightPct = Math.min(96, pass + resPeak);
                  }
                }
                const isPeakBand = mkpPos ? Math.abs(bandPos - mkpPos.x) < 0.09 : false;
                return (
                  <div key={i} className="mkp-eq-col">
                    <div
                      className={`mkp-eq-bar ${mkpPos ? 'lit' : ''} ${isPeakBand ? 'peak' : ''}`}
                      style={{ height: `${Math.round(heightPct)}%` }}
                    />
                  </div>
                );
              })}
            </div>
            <div className="mkp-eq-scale">
              <span>0.3Hz</span>
              <span>1.5Hz</span>
              <span>LFO</span>
              <span>6Hz</span>
              <span>14Hz</span>
            </div>
            {mkpPos && (
              <span
                className="mkp-cursor"
                style={{
                  left: `${mkpPos.x * 100}%`,
                  bottom: `${mkpPos.y * 100}%`,
                }}
              />
            )}
          </div>

          {/* Live Color-Coded Band Roster */}
          <div className="band-roster-bar">
            <span className="roster-label">ONLINE:</span>
            <div className="roster-pills">
              {onlineRoster.map((m) => (
                <span
                  key={m.clientId}
                  className={`roster-pill ${m.clientId === CLIENT_ID ? 'is-me' : ''}`}
                  style={{ '--member-color': m.color } as React.CSSProperties}
                >
                  <span className="roster-dot" style={{ background: m.color, boxShadow: `0 0 8px ${m.color}` }} />
                  <span>{m.name}</span>
                </span>
              ))}
            </div>
            {lastActor && (
              <span className="roster-activity" style={{ color: lastActor.color }}>
                ● {lastActor.name} aktif
              </span>
            )}
          </div>

          <div className="mkp-fx-row">
            {(['lpf', 'hpf', 'bpf'] as const).map((fx) => (
              <button
                key={fx}
                type="button"
                className={`mkp-btn ${mkpFx === fx ? 'active' : ''}`}
                onClick={() => {
                  setMkpFx(fx);
                  if (mkpPos) {
                    synthEngine.setMiniKaoss(true, mkpPos.x, mkpPos.y, fx, mkpMix, mkpOutput);
                    sendSync({ type: 'mini-kaoss', active: true, x: mkpPos.x, y: mkpPos.y, fx, mix: mkpMix, output: mkpOutput });
                  }
                }}
              >
                {fx.toUpperCase()}
              </button>
            ))}
            <button
              type="button"
              className={`mkp-btn hold ${mkpHold ? 'active' : ''}`}
              onClick={() => {
                setMkpHold((h) => {
                  const next = !h;
                  if (!next) {
                    mkpActiveRef.current = false;
                    setMkpPos(null);
                    synthEngine.setMiniKaoss(false, 0.5, 0.5, mkpFx, mkpMix, mkpOutput);
                    sendSync({ type: 'mini-kaoss', active: false, x: 0.5, y: 0.5, fx: mkpFx, mix: mkpMix, output: mkpOutput });
                  }
                  return next;
                });
              }}
            >
              HOLD
            </button>
          </div>

          <div className="mkp-knobs-row">
            <RotaryKnob
              label="MIX"
              variant="silver"
              min={0}
              max={1}
              step={0.01}
              value={mkpMix}
              displayValue={`${Math.round(mkpMix * 100)}%`}
              onChange={(v) => {
                setMkpMix(v);
                if (mkpPos) {
                  synthEngine.setMiniKaoss(true, mkpPos.x, mkpPos.y, mkpFx, v, mkpOutput);
                  sendSync({ type: 'mini-kaoss', active: true, x: mkpPos.x, y: mkpPos.y, fx: mkpFx, mix: v, output: mkpOutput });
                }
              }}
            />
            <RotaryKnob
              label="OUTPUT"
              variant="silver"
              min={0.2}
              max={1.5}
              step={0.05}
              value={mkpOutput}
              displayValue={`${Math.round(mkpOutput * 100)}%`}
              onChange={(v) => {
                setMkpOutput(v);
                if (mkpPos) {
                  synthEngine.setMiniKaoss(true, mkpPos.x, mkpPos.y, mkpFx, mkpMix, v);
                  sendSync({ type: 'mini-kaoss', active: true, x: mkpPos.x, y: mkpPos.y, fx: mkpFx, mix: mkpMix, output: v });
                }
              }}
            />
          </div>
        </div>
      </DraggableWindow>

      {/* WALRUS AUDIO JANUS Window (Dual Joystick Tremolo + Fuzz, L3=TREM / R3=FUZZ toggle) */}
      <DraggableWindow
        id="janus"
        title="WALRUS AUDIO JANUS • L3 TREM / R3 FUZZ"
        defaultPos={{ x: 1668, y: 76 }}
        zIndex={getZ('janus')}
        onFocus={bringToFront}
        onMove={scheduleCableUpdate}
        registerRef={registerWindowRef}
      >
        <div className="janus-chassis">
          {/* Left/Right Side Jack Nubs */}
          <span className="janus-side-jack dc" title="9V DC" />
          <span className="janus-side-jack in" title="Audio In" />
          <span className="janus-side-jack out" title="Audio Out" />

          <div className="janus-top-row">
            {/* Left Joystick: TREMOLO */}
            <div className="janus-stick-col">
              <div
                className={`janus-joystick ${janus.tremEnabled ? 'lit' : ''}`}
                onPointerDown={(e) => {
                  e.currentTarget.setPointerCapture(e.pointerId);
                  synthEngine.ensureContext();
                  const p = updateKaossFromPointer(e);
                  updateJanus((j) => ({ ...j, tremX: p.x, tremY: p.y }));
                }}
                onPointerMove={(e) => {
                  if (e.buttons !== 1) return;
                  const p = updateKaossFromPointer(e);
                  updateJanus((j) => ({ ...j, tremX: p.x, tremY: p.y }));
                }}
                title="Drag untuk atur Tremolo Rate (X) & Depth (Y)"
              >
                <span className="janus-screw tl" />
                <span className="janus-screw tr" />
                <span className="janus-screw bl" />
                <span className="janus-screw br" />
                <div
                  className="janus-stick-knob"
                  style={{
                    left: `${janus.tremX * 100}%`,
                    bottom: `${janus.tremY * 100}%`,
                  }}
                />
              </div>
              <span className="janus-section-label">TREM</span>
            </div>

            {/* Center Metallic Mini Toggles: MODE & BASS */}
            <div className="janus-center-toggles">
              <div className="janus-toggle-wrap">
                <button
                  type="button"
                  className="janus-metal-toggle"
                  onClick={() => {
                    const modes: JanusClipMode[] = ['sym', 'asym', 'octave'];
                    const next = modes[(modes.indexOf(janus.mode) + 1) % modes.length];
                    updateJanus((j) => ({ ...j, mode: next }));
                  }}
                  title={`Clip Mode: ${janus.mode.toUpperCase()}`}
                >
                  <span className={`janus-bat ${janus.mode}`} />
                </button>
                <span className="janus-micro">MODE</span>
              </div>

              <div className="janus-toggle-wrap">
                <button
                  type="button"
                  className="janus-metal-toggle"
                  onClick={() => updateJanus((j) => ({ ...j, bassBoost: !j.bassBoost }))}
                  title={`Bass Boost: ${janus.bassBoost ? 'ON' : 'OFF'}`}
                >
                  <span className={`janus-bat ${janus.bassBoost ? 'up' : 'down'}`} />
                </button>
                <span className="janus-micro">BASS</span>
              </div>
            </div>

            {/* Right Joystick: FUZZ */}
            <div className="janus-stick-col">
              <div
                className={`janus-joystick ${janus.fuzzEnabled ? 'lit' : ''}`}
                onPointerDown={(e) => {
                  e.currentTarget.setPointerCapture(e.pointerId);
                  synthEngine.ensureContext();
                  const p = updateKaossFromPointer(e);
                  updateJanus((j) => ({ ...j, fuzzX: p.x, fuzzY: p.y }));
                }}
                onPointerMove={(e) => {
                  if (e.buttons !== 1) return;
                  const p = updateKaossFromPointer(e);
                  updateJanus((j) => ({ ...j, fuzzX: p.x, fuzzY: p.y }));
                }}
                title="Drag untuk atur Fuzz Tone (X) & Gain (Y)"
              >
                <span className="janus-screw tl" />
                <span className="janus-screw tr" />
                <span className="janus-screw bl" />
                <span className="janus-screw br" />
                <div
                  className="janus-stick-knob"
                  style={{
                    left: `${janus.fuzzX * 100}%`,
                    bottom: `${janus.fuzzY * 100}%`,
                  }}
                />
              </div>
              <span className="janus-section-label">FUZZ</span>
            </div>
          </div>

          <div className="janus-knobs-row">
            <div className="janus-knob-slot left">
              <RotaryKnob
                label="LEVEL"
                min={0.2}
                max={1.5}
                step={0.05}
                value={janus.tremLevel}
                displayValue=""
                onChange={(v) => updateJanus((j) => ({ ...j, tremLevel: v }))}
              />
            </div>
            <div className="janus-knob-slot mid">
              <RotaryKnob
                label="LEVEL"
                min={0.2}
                max={1.5}
                step={0.05}
                value={janus.fuzzLevel}
                displayValue=""
                onChange={(v) => updateJanus((j) => ({ ...j, fuzzLevel: v }))}
              />
            </div>
            <div className="janus-knob-slot right">
              <RotaryKnob
                label="BLEND"
                min={0}
                max={1}
                step={0.01}
                value={janus.fuzzBlend}
                displayValue=""
                onChange={(v) => updateJanus((j) => ({ ...j, fuzzBlend: v }))}
              />
            </div>
          </div>

          <div className="janus-footer-row">
            <div className="janus-left-foots">
              <span
                className={`janus-tempo-led ${janus.tremEnabled ? 'pulsing' : ''}`}
                style={{ animationDuration: `${(1 / (0.8 + janus.tremX * 13.2)).toFixed(2)}s` }}
                title="Tremolo LFO Rate LED"
              />
              <button
                type="button"
                className="janus-hex-footswitch"
                onClick={() => {
                  synthEngine.ensureContext();
                  updateJanus((j) => ({ ...j, tremEnabled: !j.tremEnabled }));
                }}
                title="Tremolo Bypass / On"
                aria-label="Tremolo Footswitch"
              />
              <span className={`janus-jewel-led ${janus.tremEnabled ? 'on' : ''}`} />
            </div>

            <span className="janus-plain-title">JANUS</span>

            <div className="janus-right-foots">
              <span className={`janus-jewel-led ${janus.fuzzEnabled ? 'on' : ''}`} />
              <button
                type="button"
                className="janus-hex-footswitch"
                onClick={() => {
                  synthEngine.ensureContext();
                  updateJanus((j) => ({ ...j, fuzzEnabled: !j.fuzzEnabled }));
                }}
                title="Fuzz Bypass / On"
                aria-label="Fuzz Footswitch"
              />
            </div>

            <div className="janus-walrus-logo">
              <span>WALRUS</span>
              <span>AUDIO</span>
            </div>
          </div>
        </div>
      </DraggableWindow>
      </div>
    </div>
  );
}
