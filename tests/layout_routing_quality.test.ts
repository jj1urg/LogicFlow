import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { getGateBounds } from '../src/core/catalog';
import { importVerilogToCircuits } from '../src/core/hdl';
import { createBatchWireRouter, findWireJunctions, routeWire } from '../src/core/routing';
import { CircuitDocument, ProjectDocument, Wire } from '../src/core/types';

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

    // Sugiyama Y-alignment keeps the entire main integrator+comb pipeline on ONE straight horizontal row,
    // while bypass delay registers sit cleanly separated on their own parallel delay row!
    const mainPipeRegs = top.gates.filter(
      (g) => g.type === 'REGISTER' && /^(?:integ_reg|comb_reg)__\d+$/.test(g.label),
    );
    const delayRegs = top.gates.filter(
      (g) => g.type === 'REGISTER' && /^comb_delay_reg__\d+__0$/.test(g.label),
    );
    expect(mainPipeRegs.length).toBe(8);
    expect(delayRegs.length).toBe(4);
    const mainPipeYs = new Set(mainPipeRegs.map((g) => g.y));
    expect(mainPipeYs.size).toBe(1);
    const mainY = mainPipeRegs[0].y;
    for (const dr of delayRegs) {
      expect(Math.abs(dr.y - mainY)).toBeGreaterThanOrEqual(80);
    }
  });

  it('routes global clk/rst nets in adc_test.v cleanly via span-local rails without extreme sky-detours', () => {
    const src = readFileSync(join(process.cwd(), 'docs/test_hdl/fm_ip/adc_test.v'), 'utf-8');
    const res = importVerilogToCircuits(src);
    const top = res.circuits.find((c) => c.id === res.topCircuitId)!;
    const proj: ProjectDocument = {
      id: 'p_adc',
      name: 'adc_test',
      activeCircuitId: top.id,
      circuits: Object.fromEntries(res.circuits.map((c) => [c.id, c])),
      settings: { gridSize: 20, routeMode: 'grid', showPinNames: true, showSignalValues: true },
    };

    // Zero overlapping bounding boxes across all gates/subcircuits
    const boxes = top.gates.map((g) => ({ id: g.id, ...getGateBounds(g, proj) }));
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

    // Global clk_out1 and reset_rtl_0_0n wires must stay concise (no 5x..13x sky detours!)
    const globalWires = top.wires.filter(
      (w) => w.netLabel === 'clk_out1' || w.netLabel === 'reset_rtl_0_0n',
    );
    expect(globalWires.length).toBeGreaterThanOrEqual(20);
    let ratioSum = 0;
    let maxRatio = 0;
    for (const w of globalWires) {
      let len = 0;
      for (let i = 0; i < w.points.length - 1; i++) {
        len +=
          Math.abs(w.points[i + 1].x - w.points[i].x) + Math.abs(w.points[i + 1].y - w.points[i].y);
      }
      const man = Math.max(
        20,
        Math.abs(w.points[w.points.length - 1].x - w.points[0].x) +
          Math.abs(w.points[w.points.length - 1].y - w.points[0].y),
      );
      const r = len / man;
      ratioSum += r;
      maxRatio = Math.max(maxRatio, r);
    }
    expect(maxRatio).toBeLessThan(1.5);
    expect(ratioSum / globalWires.length).toBeLessThan(1.15);

    // BIT_EXT (SEXT/ZEXT) bounding box gives ample space so title, pin labels, and width never collide
    const extGate = top.gates.find((g) => g.type === 'BIT_EXT');
    expect(extGate).toBeDefined();
    const extBounds = getGateBounds(extGate!, proj);
    expect(extBounds.width).toBeGreaterThanOrEqual(112);
    expect(extBounds.height).toBeGreaterThanOrEqual(68);

    // Parallel I/Q datapaths (SEXT -> cic -> fir) must align straight horizontally without stair-stepping
    const cic0 = top.gates.find((g) => g.label.includes('cic_compiler_0'))!;
    const cic1 = top.gates.find((g) => g.label.includes('cic_compiler_1'))!;
    const fir0 = top.gates.find((g) => g.label.includes('fir_compiler_0'))!;
    const fir1 = top.gates.find((g) => g.label.includes('fir_compiler_1'))!;
    const sextBeforeCic = top.gates
      .filter((g) => g.type === 'BIT_EXT' && g.x < cic0.x && g.x > 1300)
      .sort((a, b) => a.y - b.y);
    expect(sextBeforeCic.length).toBe(2);
    expect(cic0.y).toBe(sextBeforeCic[0].y);
    expect(fir0.y).toBe(cic0.y);
    expect(fir1.y).toBe(cic1.y);
    expect(Math.abs(cic1.y - sextBeforeCic[1].y)).toBeLessThanOrEqual(20);
    expect(cic0.y).toBeLessThan(cic1.y);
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

  it('minimizes bends for perpendicular pins, free-end previews, and straight crossings', () => {
    const circ: CircuitDocument = { id: 'c_bend', name: 'MinBend', gates: [], wires: [] };

    // 1. Perpendicular pins (right -> top) should produce a clean 1-bend L-route (3 points), not a 3-bend Z-route
    const lRoute = routeWire(
      { x: 100, y: 100 },
      { x: 300, y: 220 },
      { startSide: 'right', endSide: 'top', circuit: circ, routeMode: 'grid' },
    );
    expect(lRoute.length).toBe(3);

    // 2. Preview to empty grid cell (endSide = undefined) should also take a clean 1-bend L-route
    const previewL = routeWire(
      { x: 100, y: 100 },
      { x: 280, y: 200 },
      { startSide: 'right', endSide: undefined, circuit: circ, routeMode: 'grid' },
    );
    expect(previewL.length).toBe(3);

    // 3. Crossing a single perpendicular foreign wire should stay straight (0 bends) rather than dog-legging
    circ.wires.push({
      id: 'blocker_v',
      from: { gateId: 'otherA', pinId: 'out' },
      to: { gateId: 'otherB', pinId: 'in' },
      points: [
        { x: 200, y: 40 },
        { x: 200, y: 200 },
      ],
      routeMode: 'grid',
    });
    const straightCross = routeWire(
      { x: 100, y: 120 },
      { x: 300, y: 120 },
      {
        startSide: 'right',
        endSide: 'left',
        circuit: circ,
        routeMode: 'grid',
        from: { gateId: 'g1', pinId: 'out' },
        to: { gateId: 'g2', pinId: 'in' },
      },
    );
    expect(straightCross.length).toBe(2);
  });

  it('gently prefers 1-grid side-by-side parallel routing for different nets without causing detours', () => {
    const circ: CircuitDocument = { id: 'c_par', name: 'Parallel', gates: [], wires: [] };
    // Existing net A has a vertical wire at x = 200 (y = 100..260)
    circ.wires.push({
      id: 'netA',
      from: { gateId: 'a1', pinId: 'out' },
      to: { gateId: 'a2', pinId: 'in' },
      points: [
        { x: 100, y: 100 },
        { x: 200, y: 100 },
        { x: 200, y: 260 },
        { x: 300, y: 260 },
      ],
      routeMode: 'grid',
    });

    // Net B in the same corridor: all vertical tracks have 2 bends; it should pack neatly 1 grid cell (20px) beside x=200
    const netB = routeWire(
      { x: 100, y: 120 },
      { x: 320, y: 280 },
      {
        startSide: 'right',
        endSide: 'left',
        circuit: circ,
        routeMode: 'grid',
        from: { gateId: 'b1', pinId: 'out' },
        to: { gateId: 'b2', pinId: 'in' },
      },
    );
    const netBVertXs = netB
      .slice(0, -1)
      .filter((p, i) => Math.abs(p.x - netB[i + 1].x) < 0.5 && Math.abs(p.y - netB[i + 1].y) >= 20)
      .map((p) => Math.round(p.x));
    expect(netBVertXs.length).toBe(1);
    expect(Math.abs(netBVertXs[0] - 200)).toBe(20);

    // A distant straight horizontal wire (net C) must NOT detour just to hug net A's horizontal segment
    const netC = routeWire(
      { x: 100, y: 20 },
      { x: 360, y: 20 },
      {
        startSide: 'right',
        endSide: 'left',
        circuit: circ,
        routeMode: 'grid',
        from: { gateId: 'c1', pinId: 'out' },
        to: { gateId: 'c2', pinId: 'in' },
      },
    );
    expect(netC.length).toBe(2);
    expect(netC.every((p) => Math.abs(p.y - 20) < 0.5)).toBe(true);
  });

  it('matches same-net trunk sharing across T-junction chains for both preview and commit', () => {
    const circ: CircuitDocument = { id: 'c_tchain', name: 'TJunctionChain', gates: [], wires: [] };
    const pinA = { gateId: 'gA', pinId: 'out' };
    const pinB = { gateId: 'gB', pinId: 'in' };
    const pinC = { gateId: 'gC', pinId: 'in' };
    const pinD = { gateId: 'gD', pinId: 'in' };

    // w1 connects pinA -> pinB with a vertical trunk at x = 180
    const w1Pts = routeWire(
      { x: 100, y: 100 },
      { x: 260, y: 220 },
      {
        startSide: 'right',
        endSide: 'left',
        circuit: circ,
        routeMode: 'grid',
        from: pinA,
        to: pinB,
      },
    );
    circ.wires.push({ id: 'w1', from: pinA, to: pinB, points: w1Pts, routeMode: 'grid' });
    const trunkX = Math.round(
      w1Pts.find(
        (p, i) =>
          i < w1Pts.length - 1 &&
          Math.abs(p.x - w1Pts[i + 1].x) < 0.5 &&
          Math.abs(p.y - w1Pts[i + 1].y) >= 20,
      )!.x,
    );

    // w2 connects pinC -> T-junction on w1's vertical trunk (no `to` PinRef, only coordinate T-junction)
    circ.wires.push({
      id: 'w2',
      from: pinC,
      points: [
        { x: 260, y: 140 },
        { x: trunkX, y: 140 },
      ],
      routeMode: 'grid',
    });

    // Preview/commit wire starting from pinC to pinD should recognize w1 via T-junction and share w1's trunk
    const w3Pts = routeWire(
      { x: 100, y: 100 },
      { x: 260, y: 180 },
      {
        startSide: 'right',
        endSide: 'left',
        circuit: circ,
        routeMode: 'grid',
        from: pinC,
        to: pinD,
      },
    );
    const w3VertXs = w3Pts
      .slice(0, -1)
      .filter(
        (p, i) => Math.abs(p.x - w3Pts[i + 1].x) < 0.5 && Math.abs(p.y - w3Pts[i + 1].y) >= 20,
      )
      .map((p) => Math.round(p.x));
    expect(w3VertXs).toEqual([trunkX]);
  });
});
