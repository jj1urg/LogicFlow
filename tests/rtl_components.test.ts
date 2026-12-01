import { describe, expect, it } from 'vite-plus/test';
import { exportVerilog, importVerilogToCircuits } from '../src/core/hdl';
import {
  BIT_0,
  BIT_1,
  BIT_X,
  fromInt,
  fromLiteral,
  LogicValue,
  toUnsignedInt,
} from '../src/core/logic4';
import {
  createEmptySequentialState,
  SequentialState,
  simulateCircuit,
} from '../src/core/simulator';
import { CircuitDocument, GateInstance, ProjectDocument, Wire } from '../src/core/types';

function makeProject(circuits: CircuitDocument[], activeId: string): ProjectDocument {
  const map: Record<string, CircuitDocument> = {};
  for (const c of circuits) map[c.id] = c;
  return {
    version: 1,
    name: 'RtlComponentsTest',
    activeCircuitId: activeId,
    circuits: map,
    settings: {
      gridSize: 20,
      routeMode: 'grid',
      simMode: 'realtime',
      clockHz: 2,
      clockRunning: false,
      globalSubcircuitDisplay: 'instance',
      showNetLabels: true,
      showPinNames: true,
    },
  };
}

function w(id: string, fg: string, fp: string, tg: string, tp: string): Wire {
  return {
    id,
    from: { gateId: fg, pinId: fp },
    to: { gateId: tg, pinId: tp },
    points: [],
    routeMode: 'grid',
  };
}

function g(
  id: string,
  type: GateInstance['type'],
  label: string,
  props: GateInstance['props'] = {},
  x = 0,
  y = 0,
): GateInstance {
  return { id, type, x, y, rotation: 0, label, props };
}

function evalPorts(
  project: ProjectDocument,
  circuitId: string,
  inputs: Record<string, LogicValue>,
  state: SequentialState = createEmptySequentialState(),
): Record<string, LogicValue> {
  const circ = project.circuits[circuitId];
  const ext: Record<string, LogicValue> = {};
  for (const gate of circ.gates) {
    if (gate.type === 'MODULE_IN' && gate.label in inputs) {
      ext[gate.id] = inputs[gate.label];
    }
  }
  const snap = simulateCircuit(circ, project, state, { externalInputs: ext });
  const out: Record<string, LogicValue> = {};
  for (const gate of circ.gates) {
    if (gate.type === 'MODULE_OUT') {
      out[gate.label] = snap.pinValues[`${gate.id}:in`];
    }
  }
  return out;
}

describe('RTL Combinational & Wiring Components (SUBTRACTOR, MULTIPLIER, SHIFTER, BIT_EXT, REDUCE, PRIORITY_ENCODER, Signed COMPARATOR)', () => {
  it('simulates all 6 new combinational/wiring gates and signed COMPARATOR accurately including 4-state semantics', () => {
    const circ: CircuitDocument = {
      id: 'c_rtl',
      name: 'RtlCombAll',
      gates: [
        g('in_a', 'MODULE_IN', 'a', { bitWidth: 4 }, 0, 0),
        g('in_b', 'MODULE_IN', 'b', { bitWidth: 4 }, 0, 60),
        g('in_s', 'MODULE_IN', 'sh', { bitWidth: 2 }, 0, 120),
        g('in_p0', 'MODULE_IN', 'p0', { bitWidth: 1 }, 0, 180),
        g('in_p1', 'MODULE_IN', 'p1', { bitWidth: 1 }, 0, 220),
        g('in_p2', 'MODULE_IN', 'p2', { bitWidth: 1 }, 0, 260),
        g('in_p3', 'MODULE_IN', 'p3', { bitWidth: 1 }, 0, 300),

        g('sub', 'SUBTRACTOR', 'u_sub', { bitWidth: 4, hasBorrowIn: false }, 200, 0),
        g(
          'mul_u',
          'MULTIPLIER',
          'u_mulu',
          { bitWidth: 4, outBitWidth: 8, signed: false },
          200,
          100,
        ),
        g('mul_s', 'MULTIPLIER', 'u_muls', { bitWidth: 4, outBitWidth: 8, signed: true }, 200, 200),
        g('shf_a', 'SHIFTER', 'u_ashr', { bitWidth: 4, shiftMode: 'ashr' }, 200, 300),
        g('shf_l', 'SHIFTER', 'u_shl', { bitWidth: 4, shiftMode: 'shl' }, 200, 400),
        g(
          'sext',
          'BIT_EXT',
          'u_sext',
          { inBitWidth: 4, outBitWidth: 8, extMode: 'sign' },
          200,
          500,
        ),
        g(
          'zext',
          'BIT_EXT',
          'u_zext',
          { inBitWidth: 4, outBitWidth: 8, extMode: 'zero' },
          200,
          580,
        ),
        g('red_or', 'REDUCE', 'u_redor', { bitWidth: 4, reduceOp: 'or' }, 200, 660),
        g('red_and', 'REDUCE', 'u_redand', { bitWidth: 4, reduceOp: 'and' }, 200, 740),
        g('cmp_s', 'COMPARATOR', 'u_cmps', { bitWidth: 4, signed: true }, 200, 820),
        g('penc', 'PRIORITY_ENCODER', 'u_penc', { selectBits: 2 }, 200, 940),

        g('out_sub', 'MODULE_OUT', 'y_sub', { bitWidth: 4 }, 460, 0),
        g('out_bout', 'MODULE_OUT', 'y_bout', { bitWidth: 1 }, 460, 40),
        g('out_mulu', 'MODULE_OUT', 'y_mulu', { bitWidth: 8 }, 460, 100),
        g('out_muls', 'MODULE_OUT', 'y_muls', { bitWidth: 8 }, 460, 200),
        g('out_ashr', 'MODULE_OUT', 'y_ashr', { bitWidth: 4 }, 460, 300),
        g('out_shl', 'MODULE_OUT', 'y_shl', { bitWidth: 4 }, 460, 400),
        g('out_sext', 'MODULE_OUT', 'y_sext', { bitWidth: 8 }, 460, 500),
        g('out_zext', 'MODULE_OUT', 'y_zext', { bitWidth: 8 }, 460, 580),
        g('out_redor', 'MODULE_OUT', 'y_redor', { bitWidth: 1 }, 460, 660),
        g('out_redand', 'MODULE_OUT', 'y_redand', { bitWidth: 1 }, 460, 740),
        g('out_slt', 'MODULE_OUT', 'y_slt', { bitWidth: 1 }, 460, 820),
        g('out_penc', 'MODULE_OUT', 'y_penc', { bitWidth: 2 }, 460, 920),
        g('out_pval', 'MODULE_OUT', 'y_pval', { bitWidth: 1 }, 460, 980),
      ],
      wires: [
        w('w1', 'in_a', 'out', 'sub', 'a'),
        w('w2', 'in_b', 'out', 'sub', 'b'),
        w('w3', 'sub', 'd', 'out_sub', 'in'),
        w('w4', 'sub', 'bout', 'out_bout', 'in'),
        w('w5', 'in_a', 'out', 'mul_u', 'a'),
        w('w6', 'in_b', 'out', 'mul_u', 'b'),
        w('w7', 'mul_u', 'p', 'out_mulu', 'in'),
        w('w8', 'in_a', 'out', 'mul_s', 'a'),
        w('w9', 'in_b', 'out', 'mul_s', 'b'),
        w('w10', 'mul_s', 'p', 'out_muls', 'in'),
        w('w11', 'in_a', 'out', 'shf_a', 'in'),
        w('w12', 'in_s', 'out', 'shf_a', 'shamt'),
        w('w13', 'shf_a', 'out', 'out_ashr', 'in'),
        w('w14', 'in_a', 'out', 'shf_l', 'in'),
        w('w15', 'in_s', 'out', 'shf_l', 'shamt'),
        w('w16', 'shf_l', 'out', 'out_shl', 'in'),
        w('w17', 'in_a', 'out', 'sext', 'in'),
        w('w18', 'sext', 'out', 'out_sext', 'in'),
        w('w19', 'in_a', 'out', 'zext', 'in'),
        w('w20', 'zext', 'out', 'out_zext', 'in'),
        w('w21', 'in_a', 'out', 'red_or', 'in0'),
        w('w22', 'red_or', 'out', 'out_redor', 'in'),
        w('w23', 'in_a', 'out', 'red_and', 'in0'),
        w('w24', 'red_and', 'out', 'out_redand', 'in'),
        w('w25', 'in_a', 'out', 'cmp_s', 'a'),
        w('w26', 'in_b', 'out', 'cmp_s', 'b'),
        w('w27', 'cmp_s', 'lt', 'out_slt', 'in'),
        w('w28', 'in_p0', 'out', 'penc', 'd0'),
        w('w29', 'in_p1', 'out', 'penc', 'd1'),
        w('w30', 'in_p2', 'out', 'penc', 'd2'),
        w('w31', 'in_p3', 'out', 'penc', 'd3'),
        w('w32', 'penc', 'y', 'out_penc', 'in'),
        w('w33', 'penc', 'valid', 'out_pval', 'in'),
      ],
    };

    const proj = makeProject([circ], 'c_rtl');

    // Test with a = -3 (0b1101 = 13), b = 2 (0b0010), sh = 1, p = 0110 (d2 & d1 high -> d2 wins)
    const out1 = evalPorts(proj, 'c_rtl', {
      a: fromInt(0b1101, 4),
      b: fromInt(2, 4),
      sh: fromInt(1, 2),
      p0: fromInt(0, 1),
      p1: fromInt(1, 1),
      p2: fromInt(1, 1),
      p3: fromInt(0, 1),
    });

    expect(toUnsignedInt(out1.y_sub)).toBe(11); // 13 - 2 = 11
    expect(out1.y_bout.bits[0]).toBe(BIT_0);
    expect(toUnsignedInt(out1.y_mulu)).toBe(26); // 13 * 2 = 26
    expect(toUnsignedInt(out1.y_muls)).toBe(250); // -3 * 2 = -6 = 0xFA = 250
    expect(toUnsignedInt(out1.y_ashr)).toBe(0b1110); // arithmetic right shift of 1101 by 1 -> 1110
    expect(toUnsignedInt(out1.y_shl)).toBe(0b1010); // 1101 << 1 -> 1010
    expect(toUnsignedInt(out1.y_sext)).toBe(0xfd); // sign-extend 0xD -> 0xFD
    expect(toUnsignedInt(out1.y_zext)).toBe(0x0d); // zero-extend 0xD -> 0x0D
    expect(out1.y_redor.bits[0]).toBe(BIT_1);
    expect(out1.y_redand.bits[0]).toBe(BIT_0);
    expect(out1.y_slt.bits[0]).toBe(BIT_1); // signed: -3 < +2 is true!
    expect(toUnsignedInt(out1.y_penc)).toBe(2);
    expect(out1.y_pval.bits[0]).toBe(BIT_1);

    // 4-state reduction dominance: a = 4'b010x -> |a = 1, &a = 0
    const outX = evalPorts(proj, 'c_rtl', {
      a: fromLiteral('0b010x', 4),
      b: fromInt(3, 4),
      sh: fromInt(1, 2),
      p0: fromInt(0, 1),
      p1: fromInt(0, 1),
      p2: fromInt(0, 1),
      p3: fromInt(0, 1),
    });
    expect(outX.y_redor.bits[0]).toBe(BIT_1);
    expect(outX.y_redand.bits[0]).toBe(BIT_0);
    expect(outX.y_sub.bits.every((b) => b === BIT_X)).toBe(true);
    expect(outX.y_pval.bits[0]).toBe(BIT_0);

    // Export to pure Verilog-2001 and round-trip re-import + verify functional equivalence!
    const verilog = exportVerilog(proj, 'c_rtl');
    expect(verilog).not.toMatch(/\b(logic|always_ff|always_comb)\b/);
    expect(verilog).toContain('$signed(a) * $signed(b)');
    expect(verilog).toContain('$signed(a) >>> sh');
    expect(verilog).toContain('{{4{a[3]}}, a}');
    expect(verilog).toContain("{4'd0, a}");
    expect(verilog).toContain('|a;');
    expect(verilog).toContain('$signed(a) < $signed(b)');

    const reimported = importVerilogToCircuits(verilog);
    const rtProj = makeProject(reimported.circuits, reimported.topCircuitId);
    const rtOut = evalPorts(rtProj, reimported.topCircuitId, {
      a: fromInt(0b1101, 4),
      b: fromInt(2, 4),
      sh: fromInt(1, 2),
      p0: fromInt(0, 1),
      p1: fromInt(1, 1),
      p2: fromInt(1, 1),
      p3: fromInt(0, 1),
    });
    expect(toUnsignedInt(rtOut.y_sub)).toBe(11);
    expect(toUnsignedInt(rtOut.y_mulu)).toBe(26);
    expect(toUnsignedInt(rtOut.y_muls)).toBe(250);
    expect(toUnsignedInt(rtOut.y_ashr)).toBe(0b1110);
    expect(toUnsignedInt(rtOut.y_shl)).toBe(0b1010);
    expect(toUnsignedInt(rtOut.y_sext)).toBe(0xfd);
    expect(toUnsignedInt(rtOut.y_zext)).toBe(0x0d);
    expect(rtOut.y_redor.bits[0]).toBe(BIT_1);
    expect(rtOut.y_redand.bits[0]).toBe(BIT_0);
    expect(rtOut.y_slt.bits[0]).toBe(BIT_1);
    expect(toUnsignedInt(rtOut.y_penc)).toBe(2);
    expect(rtOut.y_pval.bits[0]).toBe(BIT_1);
  });
});

describe('Sequential Extensions (resetActiveLow, syncReset, resetValue) & SHIFT_REG', () => {
  it('supports active-low async reset, sync reset, non-zero resetValue, and SIPO/PISO SHIFT_REG with Verilog-2001 round-trip', () => {
    const circ: CircuitDocument = {
      id: 'c_seq_ext',
      name: 'SeqExt',
      gates: [
        g('in_clk', 'MODULE_IN', 'clk', { bitWidth: 1 }, 0, 0),
        g('in_rstn', 'MODULE_IN', 'rst_n', { bitWidth: 1 }, 0, 40),
        g('in_srst', 'MODULE_IN', 'srst', { bitWidth: 1 }, 0, 80),
        g('in_si', 'MODULE_IN', 'si', { bitWidth: 1 }, 0, 120),
        g('in_ld', 'MODULE_IN', 'ld', { bitWidth: 1 }, 0, 160),
        g('in_d', 'MODULE_IN', 'd', { bitWidth: 4 }, 0, 200),

        // Async active-low register with non-zero reset value 0x5
        g(
          'reg_al',
          'REGISTER',
          'u_reg_al',
          { bitWidth: 4, hasEnable: false, resetActiveLow: true, resetValue: '0x5' },
          220,
          0,
        ),
        // Sync active-high register with non-zero reset value 0x9
        g(
          'reg_sync',
          'REGISTER',
          'u_reg_sync',
          { bitWidth: 4, hasEnable: false, syncReset: true, resetValue: '0x9' },
          220,
          120,
        ),
        // 4-bit right-shift register with parallel load and active-low async clear
        g(
          'sreg',
          'SHIFT_REG',
          'u_sreg',
          { bitWidth: 4, shiftDir: 'right', resetActiveLow: true },
          220,
          260,
        ),

        g('out_al', 'MODULE_OUT', 'q_al', { bitWidth: 4 }, 460, 0),
        g('out_sync', 'MODULE_OUT', 'q_sync', { bitWidth: 4 }, 460, 120),
        g('out_sq', 'MODULE_OUT', 'q_sreg', { bitWidth: 4 }, 460, 240),
        g('out_so', 'MODULE_OUT', 'so', { bitWidth: 1 }, 460, 300),
      ],
      wires: [
        w('w1', 'in_clk', 'out', 'reg_al', 'clk'),
        w('w2', 'in_rstn', 'out', 'reg_al', 'clr'),
        w('w3', 'in_d', 'out', 'reg_al', 'd'),
        w('w4', 'reg_al', 'q', 'out_al', 'in'),
        w('w5', 'in_clk', 'out', 'reg_sync', 'clk'),
        w('w6', 'in_srst', 'out', 'reg_sync', 'clr'),
        w('w7', 'in_d', 'out', 'reg_sync', 'd'),
        w('w8', 'reg_sync', 'q', 'out_sync', 'in'),
        w('w9', 'in_clk', 'out', 'sreg', 'clk'),
        w('w10', 'in_rstn', 'out', 'sreg', 'clr'),
        w('w11', 'in_si', 'out', 'sreg', 'sin'),
        w('w12', 'in_ld', 'out', 'sreg', 'load'),
        w('w13', 'in_d', 'out', 'sreg', 'd'),
        w('w14', 'sreg', 'q', 'out_sq', 'in'),
        w('w15', 'sreg', 'sout', 'out_so', 'in'),
      ],
    };

    const proj = makeProject([circ], 'c_seq_ext');
    const st = createEmptySequentialState();

    // 1. Initial power-on resetValue before any clock edge (rst_n=1 inactive, srst=0 inactive)
    let out = evalPorts(
      proj,
      'c_seq_ext',
      {
        clk: fromInt(0, 1),
        rst_n: fromInt(1, 1),
        srst: fromInt(0, 1),
        si: fromInt(1, 1),
        ld: fromInt(0, 1),
        d: fromInt(0xc, 4),
      },
      st,
    );
    expect(toUnsignedInt(out.q_al)).toBe(0x5);
    expect(toUnsignedInt(out.q_sync)).toBe(0x9);

    // 2. Clock edge: capture d=0xC, shift si=1 into MSB of sreg -> 0b1000
    evalPorts(
      proj,
      'c_seq_ext',
      {
        clk: fromInt(1, 1),
        rst_n: fromInt(1, 1),
        srst: fromInt(0, 1),
        si: fromInt(1, 1),
        ld: fromInt(0, 1),
        d: fromInt(0xc, 4),
      },
      st,
    );
    out = evalPorts(
      proj,
      'c_seq_ext',
      {
        clk: fromInt(1, 1),
        rst_n: fromInt(1, 1),
        srst: fromInt(0, 1),
        si: fromInt(1, 1),
        ld: fromInt(0, 1),
        d: fromInt(0xc, 4),
      },
      st,
    );
    expect(toUnsignedInt(out.q_al)).toBe(0xc);
    expect(toUnsignedInt(out.q_sync)).toBe(0xc);
    expect(toUnsignedInt(out.q_sreg)).toBe(0b1000);
    expect(out.so.bits[0]).toBe(BIT_0);

    // 3. Assert rst_n=0 (async!) and srst=1 (sync!) WITHOUT a rising clock edge:
    //    q_al & q_sreg must reset immediately, while q_sync MUST still hold 0xC until next posedge!
    out = evalPorts(
      proj,
      'c_seq_ext',
      {
        clk: fromInt(0, 1),
        rst_n: fromInt(0, 1),
        srst: fromInt(1, 1),
        si: fromInt(0, 1),
        ld: fromInt(0, 1),
        d: fromInt(0x3, 4),
      },
      st,
    );
    expect(toUnsignedInt(out.q_al)).toBe(0x5);
    expect(toUnsignedInt(out.q_sreg)).toBe(0);
    expect(toUnsignedInt(out.q_sync)).toBe(0xc);

    // 4. Rising edge with srst=1 -> now q_sync resets to 0x9!
    evalPorts(
      proj,
      'c_seq_ext',
      {
        clk: fromInt(1, 1),
        rst_n: fromInt(1, 1),
        srst: fromInt(1, 1),
        si: fromInt(0, 1),
        ld: fromInt(1, 1),
        d: fromInt(0b1011, 4),
      },
      st,
    );
    out = evalPorts(
      proj,
      'c_seq_ext',
      {
        clk: fromInt(1, 1),
        rst_n: fromInt(1, 1),
        srst: fromInt(1, 1),
        si: fromInt(0, 1),
        ld: fromInt(1, 1),
        d: fromInt(0b1011, 4),
      },
      st,
    );
    expect(toUnsignedInt(out.q_sync)).toBe(0x9);
    // Parallel load loaded 0b1011 into sreg -> LSB sout = 1
    expect(toUnsignedInt(out.q_sreg)).toBe(0b1011);
    expect(out.so.bits[0]).toBe(BIT_1);

    // 5. Verify exported Verilog-2001 syntax for active-low async, sync reset, non-zero resetValue, and SHIFT_REG
    const verilog = exportVerilog(proj, 'c_seq_ext');
    expect(verilog).toContain('always @(posedge clk or negedge rst_n) begin');
    expect(verilog).toContain('if (!rst_n)');
    expect(verilog).toContain("u_reg_al_q <= 4'b0101;");
    expect(verilog).toContain('always @(posedge clk) begin');
    expect(verilog).toContain('if (srst)');
    expect(verilog).toContain("u_reg_sync_q <= 4'b1001;");
    expect(verilog).toContain('{si, u_sreg_sreg[3:1]}');

    // 6. Re-import exported Verilog and verify native resetActiveLow / syncReset / resetValue round-trip!
    const reimported = importVerilogToCircuits(verilog);
    const top = reimported.circuits.find((c) => c.id === reimported.topCircuitId)!;
    const regAl = top.gates.find((x) => x.type === 'REGISTER' && x.label === 'u_reg_al_q')!;
    const regSync = top.gates.find((x) => x.type === 'REGISTER' && x.label === 'u_reg_sync_q')!;
    expect(regAl).toBeDefined();
    expect(regAl.props.resetActiveLow).toBe(true);
    expect(regAl.props.syncReset).toBeUndefined();
    expect(toUnsignedInt(fromLiteral(regAl.props.resetValue ?? '0', 4))).toBe(0x5);
    expect(regSync).toBeDefined();
    expect(regSync.props.syncReset).toBe(true);
    expect(toUnsignedInt(fromLiteral(regSync.props.resetValue ?? '0', 4))).toBe(0x9);
  });

  it('imports wide (>8-bit) unary reductions, multiplication, and variable shifts cleanly without X fallback', () => {
    const sv = `
      module dsp_ops (
        input  logic [15:0] wide_in,
        input  logic signed [7:0] a,
        input  logic signed [7:0] b,
        input  logic [2:0]  sh,
        output logic        any_one,
        output logic signed [15:0] prod,
        output logic signed [7:0]  shifted
      );
        assign any_one = |wide_in;
        assign prod    = a * b;
        assign shifted = a >>> sh;
      endmodule
    `;
    const res = importVerilogToCircuits(sv);
    expect(res.warnings).toEqual([]);
    const top = res.circuits.find((c) => c.id === res.topCircuitId)!;
    expect(top.gates.some((x) => x.type === 'REDUCE' && x.props.bitWidth === 16)).toBe(true);
    expect(top.gates.some((x) => x.type === 'MULTIPLIER' && x.props.signed === true)).toBe(true);
    expect(top.gates.some((x) => x.type === 'SHIFTER' && x.props.shiftMode === 'ashr')).toBe(true);

    const proj = makeProject(res.circuits, res.topCircuitId);
    // Bit 12 set (previously missed when clamped to 8 bits!), a = -12, b = 5 -> prod = -60, -12 >>> 2 = -3
    const out = evalPorts(proj, res.topCircuitId, {
      wide_in: fromInt(1 << 12, 16),
      a: fromInt(256 - 12, 8),
      b: fromInt(5, 8),
      sh: fromInt(2, 3),
    });
    expect(out.any_one.bits[0]).toBe(BIT_1);
    expect(toUnsignedInt(out.prod)).toBe((65536 - 60) & 0xffff);
    expect(toUnsignedInt(out.shifted)).toBe((256 - 3) & 0xff);
  });
});
