import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { getGateBounds } from '../src/core/catalog';
import { importVerilogToCircuits } from '../src/core/hdl';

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
  });
});
