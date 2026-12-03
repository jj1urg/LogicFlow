import { getGateBounds, getGatePins, getPinWorldPos } from '../core/catalog';
import { getSegmentOrientation } from '../core/routing';
import { CircuitDocument, GateInstance, PinDef, Point, ProjectDocument, Wire } from '../core/types';

export interface Viewport {
  x: number;
  y: number;
  zoom: number;
}

export interface PanSample {
  x: number;
  y: number;
  t: number;
}

export interface WheelPanSample {
  /** Viewport translation delta applied on this wheel event (i.e. -deltaX, -deltaY) */
  dx: number;
  dy: number;
  t: number;
}

/**
 * Estimate trackpad pan release velocity (px/ms) when `wheel` events stop arriving.
 *
 * - On environments without native wheel momentum (Linux, Windows Precision Touchpad, or
 *   when browser momentum cuts off abruptly), events stop while speed is still high and
 *   this returns a smooth glide velocity for software inertia.
 * - On environments with native OS momentum (macOS), decaying events continue until tail
 *   speed drops near zero, returning { x: 0, y: 0 } so native momentum is never doubled.
 * - Discrete single-notch mouse wheel ticks (< 3 samples) always return { x: 0, y: 0 }.
 */
export function computeWheelPanVelocity(
  samples: WheelPanSample[],
  now: number,
  maxSpeedPxPerMs = 2.8,
  minSpeedPxPerMs = 0.22,
): Point {
  if (samples.length < 3) return { x: 0, y: 0 };
  const last = samples[samples.length - 1];
  if (now - last.t > 120) return { x: 0, y: 0 };

  let startIdx = samples.length - 1;
  while (startIdx > 0 && last.t - samples[startIdx - 1].t <= 65) {
    startIdx--;
  }
  const windowCount = samples.length - startIdx;
  if (windowCount < 3) return { x: 0, y: 0 };

  const refTime = startIdx > 0 ? samples[startIdx - 1].t : samples[startIdx].t;
  const spanMs = last.t - refTime;
  if (spanMs < 14) return { x: 0, y: 0 };

  let sumDx = 0;
  let sumDy = 0;
  const sumStart = startIdx > 0 ? startIdx : startIdx + 1;
  for (let i = sumStart; i < samples.length; i++) {
    sumDx += samples[i].dx;
    sumDy += samples[i].dy;
  }

  let vx = sumDx / spanMs;
  let vy = sumDy / spanMs;
  const avgSpeed = Math.hypot(vx, vy);
  if (avgSpeed < minSpeedPxPerMs) return { x: 0, y: 0 };

  // Guard against double-inertia when native OS momentum already decayed near zero
  const tailPrev = samples[samples.length - 2];
  const tailDt = Math.max(8, last.t - tailPrev.t);
  const tailSpeed = Math.hypot(last.dx, last.dy) / tailDt;
  if (tailSpeed < minSpeedPxPerMs * 0.85) return { x: 0, y: 0 };

  if (avgSpeed > maxSpeedPxPerMs) {
    const s = maxSpeedPxPerMs / avgSpeed;
    vx *= s;
    vy *= s;
  }
  return { x: vx, y: vy };
}

/**
 * Estimate throw velocity (px/ms) from recent touch pan samples over a short trailing window.
 * Returns zero if the finger paused (> 80ms) before lift or moved slower than the threshold.
 */
export function computeTouchPanVelocity(
  samples: PanSample[],
  now: number,
  maxSpeedPxPerMs = 3.2,
  minSpeedPxPerMs = 0.08,
): Point {
  if (samples.length < 2) return { x: 0, y: 0 };
  const last = samples[samples.length - 1];
  if (now - last.t > 80) return { x: 0, y: 0 };
  let first = samples[0];
  for (let i = samples.length - 2; i >= 0; i--) {
    first = samples[i];
    if (last.t - first.t >= 30) break;
  }
  const dt = last.t - first.t;
  if (dt < 4) return { x: 0, y: 0 };
  let vx = (last.x - first.x) / dt;
  let vy = (last.y - first.y) / dt;
  const speed = Math.hypot(vx, vy);
  if (speed < minSpeedPxPerMs) return { x: 0, y: 0 };
  if (speed > maxSpeedPxPerMs) {
    const scale = maxSpeedPxPerMs / speed;
    vx *= scale;
    vy *= scale;
  }
  return { x: vx, y: vy };
}

/**
 * Advance frame-rate-independent exponential pan deceleration by `dtMs` milliseconds.
 * Uses the exact analytical integral so 60Hz and 120Hz displays glide identically.
 */
export function stepInertiaVelocity(
  vx: number,
  vy: number,
  dtMs: number,
  tauMs = 280,
  stopSpeedPxPerMs = 0.015,
): { dx: number; dy: number; vx: number; vy: number; active: boolean } {
  const dt = Math.max(0, Math.min(64, dtMs));
  const decay = Math.exp(-dt / tauMs);
  const dx = vx * tauMs * (1 - decay);
  const dy = vy * tauMs * (1 - decay);
  const nextVx = vx * decay;
  const nextVy = vy * decay;
  const active = Math.hypot(nextVx, nextVy) >= stopSpeedPxPerMs;
  return {
    dx,
    dy,
    vx: active ? nextVx : 0,
    vy: active ? nextVy : 0,
    active,
  };
}

export function screenToWorld(screen: Point, vp: Viewport): Point {
  return {
    x: (screen.x - vp.x) / vp.zoom,
    y: (screen.y - vp.y) / vp.zoom,
  };
}

export function worldToScreen(world: Point, vp: Viewport): Point {
  return {
    x: world.x * vp.zoom + vp.x,
    y: world.y * vp.zoom + vp.y,
  };
}

export function distToSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) return Math.hypot(p.x - a.x, p.y - a.y);
  let t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  const projX = a.x + t * dx;
  const projY = a.y + t * dy;
  return Math.hypot(p.x - projX, p.y - projY);
}

export function projectPointToSegment(p: Point, a: Point, b: Point): Point {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) return { x: a.x, y: a.y };
  let t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  return { x: a.x + t * dx, y: a.y + t * dy };
}

export interface PinHit {
  gate: GateInstance;
  pin: PinDef;
  pos: Point;
  dist: number;
}

export function hitTestPin(
  worldPt: Point,
  circuit: CircuitDocument,
  project: ProjectDocument,
  radius = 11,
): PinHit | null {
  let best: PinHit | null = null;
  for (let i = circuit.gates.length - 1; i >= 0; i--) {
    const gate = circuit.gates[i];
    const pins = getGatePins(gate, project);
    for (const pin of pins) {
      const pos = getPinWorldPos(gate, pin);
      const dist = Math.hypot(worldPt.x - pos.x, worldPt.y - pos.y);
      if (dist <= radius && (!best || dist < best.dist)) {
        best = { gate, pin, pos, dist };
      }
    }
  }
  return best;
}

export function hitTestGate(
  worldPt: Point,
  circuit: CircuitDocument,
  project: ProjectDocument,
): GateInstance | null {
  for (let i = circuit.gates.length - 1; i >= 0; i--) {
    const gate = circuit.gates[i];
    const b = getGateBounds(gate, project);
    if (
      worldPt.x >= b.x &&
      worldPt.x <= b.x + b.width &&
      worldPt.y >= b.y &&
      worldPt.y <= b.y + b.height
    ) {
      return gate;
    }
  }
  return null;
}

export interface WireHit {
  wire: Wire;
  segIndex: number;
  dist: number;
  orientation: 'h' | 'v' | 'diag';
}

export function hitTestWire(
  worldPt: Point,
  circuit: CircuitDocument,
  threshold = 7,
): WireHit | null {
  let best: WireHit | null = null;
  for (let i = circuit.wires.length - 1; i >= 0; i--) {
    const wire = circuit.wires[i];
    for (let s = 0; s < wire.points.length - 1; s++) {
      const a = wire.points[s];
      const b = wire.points[s + 1];
      const d = distToSegment(worldPt, a, b);
      if (d <= threshold && (!best || d < best.dist)) {
        best = { wire, segIndex: s, dist: d, orientation: getSegmentOrientation(a, b) };
      }
    }
  }
  return best;
}

export interface WireHandleHit {
  kind: 'vertex' | 'segment';
  wire: Wire;
  index: number; // pointIndex for 'vertex', segIndex for 'segment'
  pos: Point;
  orientation?: 'h' | 'v' | 'diag';
  dist: number;
}

/** Hit-test draggable corner vertices and segment midpoint handles on selected wires */
export function hitTestWireHandle(
  worldPt: Point,
  circuit: CircuitDocument,
  selectedWireIds: Set<string>,
  radius = 9,
): WireHandleHit | null {
  if (selectedWireIds.size === 0) return null;
  let best: WireHandleHit | null = null;

  for (const wire of circuit.wires) {
    if (!selectedWireIds.has(wire.id)) continue;
    // 1. Interior corner vertices (highest priority)
    for (let i = 1; i < wire.points.length - 1; i++) {
      const pt = wire.points[i];
      const dist = Math.hypot(worldPt.x - pt.x, worldPt.y - pt.y);
      if (dist <= radius && (!best || dist < best.dist)) {
        best = { kind: 'vertex', wire, index: i, pos: pt, dist };
      }
    }
    if (best?.kind === 'vertex') continue;

    // 2. Segment midpoint handles
    for (let s = 0; s < wire.points.length - 1; s++) {
      const a = wire.points[s];
      const b = wire.points[s + 1];
      if (Math.hypot(b.x - a.x, b.y - a.y) < 16) continue;
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const dist = Math.hypot(worldPt.x - mid.x, worldPt.y - mid.y);
      if (dist <= radius && (!best || dist < best.dist)) {
        best = {
          kind: 'segment',
          wire,
          index: s,
          pos: mid,
          orientation: getSegmentOrientation(a, b),
          dist,
        };
      }
    }
  }
  return best;
}

export function gatesInRect(
  r: { x1: number; y1: number; x2: number; y2: number },
  circuit: CircuitDocument,
  project: ProjectDocument,
): GateInstance[] {
  const minX = Math.min(r.x1, r.x2);
  const maxX = Math.max(r.x1, r.x2);
  const minY = Math.min(r.y1, r.y2);
  const maxY = Math.max(r.y1, r.y2);
  return circuit.gates.filter((g) => {
    const b = getGateBounds(g, project);
    return b.x + b.width >= minX && b.x <= maxX && b.y + b.height >= minY && b.y <= maxY;
  });
}

export interface FloatingWireEnd {
  wire: Wire;
  end: 'start' | 'end';
  pos: Point;
}

export interface FloatingWireEndHit extends FloatingWireEnd {
  dist: number;
}

/**
 * Find all truly floating wire endpoints: ends with no bound pin (`!from` / `!to`) that
 * do NOT touch any gate pin and do NOT touch any other wire's body/endpoints (T-junction).
 */
export function getFloatingWireEndpoints(
  circuit: CircuitDocument,
  project: ProjectDocument,
): FloatingWireEnd[] {
  const EPS = 3.5;
  // Collect all gate pin world positions once
  const pinPositions: Point[] = [];
  for (const gate of circuit.gates) {
    const pins = getGatePins(gate, project);
    for (const pin of pins) {
      pinPositions.push(getPinWorldPos(gate, pin));
    }
  }

  const isTouchingPin = (pt: Point): boolean => {
    for (const pp of pinPositions) {
      if (Math.hypot(pt.x - pp.x, pt.y - pp.y) <= EPS) return true;
    }
    return false;
  };

  const isTouchingOtherWire = (pt: Point, selfWireId: string): boolean => {
    for (const other of circuit.wires) {
      if (other.id === selfWireId || other.points.length < 2) continue;
      for (let s = 0; s < other.points.length - 1; s++) {
        if (distToSegment(pt, other.points[s], other.points[s + 1]) <= EPS) {
          return true;
        }
      }
    }
    return false;
  };

  const floating: FloatingWireEnd[] = [];
  for (const wire of circuit.wires) {
    if (wire.points.length < 2) continue;
    if (!wire.from) {
      const p0 = wire.points[0];
      if (!isTouchingPin(p0) && !isTouchingOtherWire(p0, wire.id)) {
        floating.push({ wire, end: 'start', pos: p0 });
      }
    }
    if (!wire.to) {
      const pLast = wire.points[wire.points.length - 1];
      if (!isTouchingPin(pLast) && !isTouchingOtherWire(pLast, wire.id)) {
        floating.push({ wire, end: 'end', pos: pLast });
      }
    }
  }
  return floating;
}

/** Hit-test floating wire endpoints so users can click & grow wires directly from them */
export function hitTestFloatingWireEnd(
  worldPt: Point,
  circuit: CircuitDocument,
  project: ProjectDocument,
  radius = 11,
  ignoreWireId?: string,
): FloatingWireEndHit | null {
  const ends = getFloatingWireEndpoints(circuit, project);
  let best: FloatingWireEndHit | null = null;
  for (const item of ends) {
    if (ignoreWireId && item.wire.id === ignoreWireId) continue;
    const dist = Math.hypot(worldPt.x - item.pos.x, worldPt.y - item.pos.y);
    if (dist <= radius && (!best || dist < best.dist)) {
      best = { ...item, dist };
    }
  }
  return best;
}

export function wiresInRect(
  r: { x1: number; y1: number; x2: number; y2: number },
  circuit: CircuitDocument,
): Wire[] {
  const minX = Math.min(r.x1, r.x2);
  const maxX = Math.max(r.x1, r.x2);
  const minY = Math.min(r.y1, r.y2);
  const maxY = Math.max(r.y1, r.y2);
  return circuit.wires.filter((w) =>
    w.points.some((p) => p.x >= minX && p.x <= maxX && p.y >= minY && p.y <= maxY),
  );
}
