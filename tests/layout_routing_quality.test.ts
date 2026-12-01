import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { getGateBounds } from '../src/core/catalog';
import { importVerilogToCircuits } from '../src/core/hdl';
import { createBatchWireRouter, findWireJunctions, routeWire } from '../src/core/routing';
import { CircuitDocument, Wire } from '../src/core/types';

describe('HDL Auto-Layout & Wire Routing Quality (cic_decimator.sv)', () => {
  it('avoids top/bottom edge mass-detours and keeps wires concise without crossing gate bodies', () => {
    const src = readFileSync(
      join(process.cwd(), 'docs', 'test_hdl', 'fm_hdl', 'cic_decimator.sv'),
      'utf-8',
    );
    const res = importVerilogToCircuits(src);
    const top = res.circuits.find((c) => c.id === res.topCircuitId)!;

    const boxes = top.gates.map((g) => ({ id: g.id, ...getGateBounds(g) }));
    const minGateY = Math.min(...boxes.map((b) => b.y));
    const maxGateY = Math.max(...boxes.map((b) => b.y + b.height));
    const minGateX = Math.min(...boxes.map((b) => b.x));
    const maxGateX = Math.max(...boxes.map((b) => b.x + b.width));

    // 1. No two gates may overlap
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const A = boxes[i];
        const B = boxes[j];
        expect(
          A.x < B.x + B.width &&
            A.x + A.width > B.x &&
            A.y < B.y + B.height &&
            A.y + A.height > B.y,
        ).toBe(false);
      }
    }

    let topDetour = 0;
    let botDetour = 0;
    let totalLen = 0;
    let totalManhattan = 0;
    let severeDetour = 0;
    let gateBodyCrossings = 0;

    for (const w of top.wires) {
      const p0 = w.points[0];
      const p1 = w.points[w.points.length - 1];
      const manhattan = Math.abs(p1.x - p0.x) + Math.abs(p1.y - p0.y);
      let len = 0;
      let wMinY = Infinity;
      let wMaxY = -Infinity;
      for (let i = 0; i < w.points.length; i++) {
        wMinY = Math.min(wMinY, w.points[i].y);
        wMaxY = Math.max(wMaxY, w.points[i].y);
        if (i > 0) {
          const a = w.points[i - 1];
          const b = w.points[i];
          len += Math.abs(b.x - a.x) + Math.abs(b.y - a.y);

          // Check interior segment against unrelated gate bodies (shrunk by 2px so pin-edge touches don't false-positive)
          const segMinX = Math.min(a.x, b.x);
          const segMaxX = Math.max(a.x, b.x);
          const segMinY = Math.min(a.y, b.y);
          const segMaxY = Math.max(a.y, b.y);
          for (const box of boxes) {
            if (box.id === w.from?.gateId || box.id === w.to?.gateId) continue;
            if (
              segMaxX > box.x + 2 &&
              segMinX < box.x + box.width - 2 &&
              segMaxY > box.y + 2 &&
              segMinY < box.y + box.height - 2
            ) {
              gateBodyCrossings++;
              break;
            }
          }
        }
      }
      totalLen += len;
      totalManhattan += manhattan;
      if (wMinY < minGateY - 10) topDetour++;
      if (wMaxY > maxGateY + 10) botDetour++;
      if (len > manhattan * 1.6 + 120) severeDetour++;
    }

    const avgDetourRatio = totalLen / Math.max(1, totalManhattan);

    expect(gateBodyCrossings).toBe(0);
    expect(topDetour + botDetour).toBeLessThanOrEqual(Math.ceil(top.wires.length * 0.15));
    expect(severeDetour).toBeLessThanOrEqual(5);
    expect(avgDetourRatio).toBeLessThan(1.3);
    expect(maxGateX - minGateX).toBeLessThan(9000);
    expect(maxGateY - minGateY).toBeLessThan(1600);

    // Sign-extension on 16-bit signed input_data synthesizes directly into a single BIT_EXT(sign) block
    const signExtBlocks = top.gates.filter(
      (g) =>
        g.type === 'BIT_EXT' &&
        (g.props.extMode ?? 'sign') === 'sign' &&
        g.props.inBitWidth === 16 &&
        g.props.outBitWidth === 44,
    );
    expect(signExtBlocks.length).toBe(1);
    // Comb stages synthesize into dedicated SUBTRACTOR blocks, and active-low reset_n uses native resetActiveLow
    expect(top.gates.filter((g) => g.type === 'SUBTRACTOR').length).toBeGreaterThanOrEqual(4);
    expect(top.gates.some((g) => g.type === 'REGISTER' && g.props.resetActiveLow === true)).toBe(
      true,
    );
  });

  it('compacts contiguous unused bit outputs on split-mode SPLITTERs for sparse bit extractions', () => {
    const sv = `
      module sparse_bits (
        input  logic [7:0] bus_in,
        output logic       b2_out,
        output logic       b6_out
      );
        assign b2_out = bus_in[2];
        assign b6_out = bus_in[6];
      endmodule
    `;
    const res = importVerilogToCircuits(sv);
    const top = res.circuits.find((c) => c.id === res.topCircuitId)!;
    const spl = top.gates.find(
      (g) => g.type === 'SPLITTER' && (g.props.splitMode ?? 'split') === 'split',
    )!;
    expect(spl).toBeDefined();
    // Unused bits [1:0]=2, used [2]=1, unused [5:3]=3, used [6]=1, unused [7]=1
    expect(spl.props.splitWidths).toEqual([2, 1, 3, 1, 1]);
  });

  it('shares a single clean vertical trunk for same-net fanout (batch & interactive) while keeping different nets separate', () => {
    // 1. Batch router: 1 driver fanning out to 6 nearby vertical sinks (e.g. sign-extension / CLK fanout)
    const emptyCirc: CircuitDocument = { id: 'c_fan', name: 'Fanout', gates: [], wires: [] };
    const router = createBatchWireRouter(emptyCirc);
    const fanWires: Wire[] = [];
    const verticalXs = new Set<number>();
    for (let k = 0; k < 6; k++) {
      const pts = router.route(
        { x: 100, y: 100 },
        { x: 260, y: 120 + k * 40 },
        { startSide: 'right', endSide: 'left', routeMode: 'grid', netKey: 'sign_bit' },
      );
      fanWires.push({
        id: `fw_${k}`,
        from: { gateId: 'src', pinId: 'out' },
        to: { gateId: `dst_${k}`, pinId: 'in' },
        points: pts,
        routeMode: 'grid',
        netLabel: 'sign_bit',
      });
      for (let i = 0; i < pts.length - 1; i++) {
        if (Math.abs(pts[i].x - pts[i + 1].x) < 0.5 && Math.abs(pts[i].y - pts[i + 1].y) >= 20) {
          verticalXs.add(Math.round(pts[i].x));
        }
      }
    }
    // All 6 fanout wires must share ONE vertical trunk instead of stacking 6 parallel vertical tracks!
    expect(verticalXs.size).toBe(1);

    // T-junction solder dots must be placed where intermediate wires branch off the shared vertical trunk
    const junctions = findWireJunctions(fanWires);
    expect(junctions.length).toBeGreaterThanOrEqual(4);

    // 2. Interactive routeWire: same `from` pin shares trunk, while a different net stays separated
    const circ: CircuitDocument = { id: 'c_int', name: 'Interactive', gates: [], wires: [] };
    const fromA = { gateId: 'gA', pinId: 'out' };
    const w1 = routeWire(
      { x: 100, y: 100 },
      { x: 260, y: 140 },
      { startSide: 'right', endSide: 'left', circuit: circ, routeMode: 'grid', from: fromA },
    );
    circ.wires.push({
      id: 'w1',
      from: fromA,
      to: { gateId: 'd1', pinId: 'in' },
      points: w1,
      routeMode: 'grid',
    });

    const w2 = routeWire(
      { x: 100, y: 100 },
      { x: 260, y: 200 },
      { startSide: 'right', endSide: 'left', circuit: circ, routeMode: 'grid', from: fromA },
    );
    circ.wires.push({
      id: 'w2',
      from: fromA,
      to: { gateId: 'd2', pinId: 'in' },
      points: w2,
      routeMode: 'grid',
    });

    const getVertXs = (pts: { x: number; y: number }[]) =>
      pts
        .slice(0, -1)
        .filter((p, i) => Math.abs(p.x - pts[i + 1].x) < 0.5 && Math.abs(p.y - pts[i + 1].y) >= 20)
        .map((p) => Math.round(p.x));

    // w2 must reuse w1's vertical trunk X
    expect(getVertXs(w2)).toEqual(getVertXs(w1));

    // A different net (fromB) in the same corridor must NOT overlap w1/w2's vertical trunk
    const fromB = { gateId: 'gB', pinId: 'out' };
    const wOther = routeWire(
      { x: 100, y: 120 },
      { x: 260, y: 220 },
      { startSide: 'right', endSide: 'left', circuit: circ, routeMode: 'grid', from: fromB },
    );
    const trunkX = getVertXs(w1)[0];
    expect(getVertXs(wOther)).not.toContain(trunkX);
  });
});
