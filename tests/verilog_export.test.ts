import { describe, expect, it } from 'vite-plus/test';
import { exportVerilog, importVerilogToCircuits } from '../src/core/hdl';
import { BIT_0, BIT_1, fromInt, LogicValue, toUnsignedInt } from '../src/core/logic4';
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
    name: 'Verilog2001ExportTest',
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

function assertStrictVerilog2001(code: string) {
  // Strip single-line comments before syntax checks
  const stripped = code.replace(/\/\/.*$/gm, '');
  expect(stripped).not.toMatch(/\b(logic|always_ff|always_comb|always_latch|bit|int)\b/);
  // No undeclared `unused_N` references
  const unusedMatches = [...stripped.matchAll(/\b(unused_\d+)\b/g)].map((m) => m[1]);
  for (const u of unusedMatches) {
    expect(stripped).toMatch(new RegExp(`\\bwire\\b[^;]*\\b${u}\\b`));
  }
}

function stepSeqByPortNames(
  project: ProjectDocument,
  circuitId: string,
  state: SequentialState,
  inputs: Record<string, LogicValue>,
): Record<string, LogicValue> {
  const circ = project.circuits[circuitId];
  const ext: Record<string, LogicValue> = {};
  for (const gate of circ.gates) {
    if (gate.type === 'MODULE_IN' && gate.label in inputs) {
      ext[gate.id] = inputs[gate.label];
    }
  }
  const snap = simulateCircuit(circ, project, state, { externalInputs: ext });
  const outputs: Record<string, LogicValue> = {};
  for (const gate of circ.gates) {
    if (gate.type === 'MODULE_OUT') {
      outputs[gate.label] = snap.pinValues[`${gate.id}:in`];
    }
  }
  return outputs;
}

describe('Verilog-2001 (Xilinx ISE 14.7 / XC3S50AN compatible) Export', () => {
  it('exports DEMUX, DECODER, COMPARATOR, SPLITTER (split & merge), and IFACE_BUNDLE and round-trips accurately', () => {
    const circ: CircuitDocument = {
      id: 'c_comb',
      name: 'CombMacros',
      gates: [
        g('in_a', 'MODULE_IN', 'a', { bitWidth: 4 }, 0, 0),
        g('in_b', 'MODULE_IN', 'b', { bitWidth: 4 }, 0, 40),
        g('in_sel', 'MODULE_IN', 'sel', { bitWidth: 2 }, 0, 80),
        g('in_en', 'MODULE_IN', 'en', { bitWidth: 1 }, 0, 120),
        // COMPARATOR
        g('cmp', 'COMPARATOR', 'u_cmp', { bitWidth: 4 }, 160, 0),
        g('out_lt', 'MODULE_OUT', 'y_lt', { bitWidth: 1 }, 400, 0),
        g('out_eq', 'MODULE_OUT', 'y_eq', { bitWidth: 1 }, 400, 40),
        g('out_gt', 'MODULE_OUT', 'y_gt', { bitWidth: 1 }, 400, 80),
        // DECODER (with EN connected)
        g('dec', 'DECODER', 'u_dec', { selectBits: 2 }, 160, 140),
        g('out_d0', 'MODULE_OUT', 'dec0', { bitWidth: 1 }, 400, 140),
        g('out_d2', 'MODULE_OUT', 'dec2', { bitWidth: 1 }, 400, 180),
        // DEMUX (4-bit 1-to-4)
        g('dmx', 'DEMUX', 'u_dmx', { selectBits: 2, bitWidth: 4 }, 160, 260),
        g('out_dm1', 'MODULE_OUT', 'dmx1', { bitWidth: 4 }, 400, 260),
        // SPLITTER split ([1, 2, 1]) + merge (reverse bits: {b0, b1, b2} -> swap LSB/MSB)
        g('sp', 'SPLITTER', 'u_sp', { splitMode: 'split', splitWidths: [1, 2, 1] }, 160, 360),
        g('mg', 'SPLITTER', 'u_mg', { splitMode: 'merge', splitWidths: [1, 2, 1] }, 300, 360),
        g('out_swapped', 'MODULE_OUT', 'swapped', { bitWidth: 4 }, 460, 360),
        // IFACE_BUNDLE pack & unpack round-trip
        g(
          'pk',
          'IFACE_BUNDLE',
          'u_pk',
          {
            bundleMode: 'pack',
            interfaceName: 'bus_if',
            interfaceFields: [
              { name: 'low', bitWidth: 2 },
              { name: 'hi', bitWidth: 2 },
            ],
          },
          160,
          480,
        ),
        g(
          'upk',
          'IFACE_BUNDLE',
          'u_upk',
          {
            bundleMode: 'unpack',
            interfaceName: 'bus_if',
            interfaceFields: [
              { name: 'low', bitWidth: 2 },
              { name: 'hi', bitWidth: 2 },
            ],
          },
          300,
          480,
        ),
        g('out_if_hi', 'MODULE_OUT', 'if_hi', { bitWidth: 2 }, 460, 480),
      ],
      wires: [
        w('w1', 'in_a', 'out', 'cmp', 'a'),
        w('w2', 'in_b', 'out', 'cmp', 'b'),
        w('w3', 'cmp', 'lt', 'out_lt', 'in'),
        w('w4', 'cmp', 'eq', 'out_eq', 'in'),
        w('w5', 'cmp', 'gt', 'out_gt', 'in'),
        w('w6', 'in_sel', 'out', 'dec', 'sel'),
        w('w7', 'in_en', 'out', 'dec', 'en'),
        w('w8', 'dec', 'y0', 'out_d0', 'in'),
        w('w9', 'dec', 'y2', 'out_d2', 'in'),
        w('w10', 'in_a', 'out', 'dmx', 'in'),
        w('w11', 'in_sel', 'out', 'dmx', 'sel'),
        w('w12', 'dmx', 'y1', 'out_dm1', 'in'),
        w('w13', 'in_a', 'out', 'sp', 'bus'),
        // Swap bit[0] and bit[3] while keeping [2:1] in middle
        w('w14', 'sp', 'b2', 'mg', 'b0'),
        w('w15', 'sp', 'b1', 'mg', 'b1'),
        w('w16', 'sp', 'b0', 'mg', 'b2'),
        w('w17', 'mg', 'bus', 'out_swapped', 'in'),
        // Pack sel (low) + sp.b1 (hi) -> unpack hi
        w('w18', 'in_sel', 'out', 'pk', 'f_0'),
        w('w19', 'sp', 'b1', 'pk', 'f_1'),
        w('w20', 'pk', 'bundle', 'upk', 'bundle'),
        w('w21', 'upk', 'f_1', 'out_if_hi', 'in'),
      ],
    };

    const proj = makeProject([circ], 'c_comb');
    const verilog = exportVerilog(proj, 'c_comb');
    assertStrictVerilog2001(verilog);

    expect(verilog).toContain('(a < b)');
    expect(verilog).toContain('(a == b)');
    expect(verilog).toContain('(a > b)');
    expect(verilog).toContain("en && (sel == 2'd2)");
    expect(verilog).toContain("(sel == 2'd1) ? a : 4'd0");
    expect(verilog).toContain('a[2:1]');
    expect(verilog).toContain('a[3]');

    // Re-import and simulate to verify exact functional equivalence including bit ordering!
    const reimported = importVerilogToCircuits(verilog);
    const rtProj = makeProject(reimported.circuits, reimported.topCircuitId);

    const testCases = [
      { a: 0b1010, b: 0b0101, sel: 1, en: 1 },
      { a: 0b0110, b: 0b0110, sel: 2, en: 1 },
      { a: 0b0011, b: 0b1100, sel: 2, en: 0 },
    ];
    for (const tc of testCases) {
      const vec = {
        a: fromInt(tc.a, 4),
        b: fromInt(tc.b, 4),
        sel: fromInt(tc.sel, 2),
        en: fromInt(tc.en, 1),
      };
      const orig = stepSeqByPortNames(proj, 'c_comb', createEmptySequentialState(), vec);
      const rt = stepSeqByPortNames(
        rtProj,
        reimported.topCircuitId,
        createEmptySequentialState(),
        vec,
      );

      expect(toUnsignedInt(rt.y_lt)).toBe(toUnsignedInt(orig.y_lt));
      expect(toUnsignedInt(rt.y_eq)).toBe(toUnsignedInt(orig.y_eq));
      expect(toUnsignedInt(rt.y_gt)).toBe(toUnsignedInt(orig.y_gt));
      expect(toUnsignedInt(rt.dec0)).toBe(toUnsignedInt(orig.dec0));
      expect(toUnsignedInt(rt.dec2)).toBe(toUnsignedInt(orig.dec2));
      expect(toUnsignedInt(rt.dmx1)).toBe(toUnsignedInt(orig.dmx1));
      expect(toUnsignedInt(rt.swapped)).toBe(toUnsignedInt(orig.swapped));
      expect(toUnsignedInt(rt.if_hi)).toBe(toUnsignedInt(orig.if_hi));
    }
  });

  it('exports sequential D_FF, REGISTER, and COUNTER as Verilog-2001 always @(posedge ...) and round-trips multi-cycle behavior', () => {
    const circ: CircuitDocument = {
      id: 'c_seq',
      name: 'SeqBlock',
      gates: [
        g('in_clk', 'MODULE_IN', 'clk', { bitWidth: 1 }, 0, 0),
        g('in_rst', 'MODULE_IN', '~{RST}', { bitWidth: 1 }, 0, 40),
        g('in_en', 'MODULE_IN', 'en', { bitWidth: 1 }, 0, 80),
        g('in_d', 'MODULE_IN', 'd', { bitWidth: 4 }, 0, 120),
        g('reg4', 'REGISTER', 'u_reg', { bitWidth: 4, hasEnable: true }, 200, 40),
        g('cnt4', 'COUNTER', 'u_cnt', { bitWidth: 4 }, 200, 160),
        g('dff1', 'D_FF', 'u_dff', { bitWidth: 1, hasEnable: false }, 200, 280),
        g('out_q', 'MODULE_OUT', 'q_reg', { bitWidth: 4 }, 440, 40),
        g('out_cnt', 'MODULE_OUT', 'q_cnt', { bitWidth: 4 }, 440, 160),
        g('out_ovf', 'MODULE_OUT', 'ovf', { bitWidth: 1 }, 440, 200),
        g('out_dff', 'MODULE_OUT', 'q_dff', { bitWidth: 1 }, 440, 280),
        g('out_dffn', 'MODULE_OUT', 'qn_dff', { bitWidth: 1 }, 440, 320),
      ],
      wires: [
        w('w1', 'in_clk', 'out', 'reg4', 'clk'),
        w('w2', 'in_rst', 'out', 'reg4', 'clr'),
        w('w3', 'in_en', 'out', 'reg4', 'en'),
        w('w4', 'in_d', 'out', 'reg4', 'd'),
        w('w5', 'reg4', 'q', 'out_q', 'in'),
        w('w6', 'in_clk', 'out', 'cnt4', 'clk'),
        w('w7', 'in_rst', 'out', 'cnt4', 'clr'),
        w('w8', 'in_en', 'out', 'cnt4', 'en'),
        w('w9', 'cnt4', 'q', 'out_cnt', 'in'),
        w('w10', 'cnt4', 'ovf', 'out_ovf', 'in'),
        w('w11', 'in_clk', 'out', 'dff1', 'clk'),
        w('w12', 'in_rst', 'out', 'dff1', 'rst'),
        w('w13', 'in_en', 'out', 'dff1', 'd'),
        w('w14', 'dff1', 'q', 'out_dff', 'in'),
        w('w15', 'dff1', 'qn', 'out_dffn', 'in'),
      ],
    };

    const proj = makeProject([circ], 'c_seq');
    const verilog = exportVerilog(proj, 'c_seq');
    assertStrictVerilog2001(verilog);

    // Overbar port ~{RST} normalized to RST_n
    expect(verilog).toContain('input  wire RST_n');
    expect(verilog).toContain('always @(posedge clk or posedge RST_n) begin');
    expect(verilog).toContain("u_cnt_cnt <= u_cnt_cnt + 4'd1;");
    expect(verilog).toContain("assign ovf = (u_cnt_cnt == 4'd15);");
    expect(verilog).toContain('assign qn_dff = ~u_dff_q;');

    // Re-import into LogicFlow and step through clock cycles (reset -> count -> hold -> reset)
    const reimported = importVerilogToCircuits(verilog);
    const rtProj = makeProject(reimported.circuits, reimported.topCircuitId);
    const rtState = createEmptySequentialState();

    const tick = (rst: number, en: number, d: number) => {
      // Falling edge / low phase
      stepSeqByPortNames(rtProj, reimported.topCircuitId, rtState, {
        clk: fromInt(0, 1),
        RST_n: fromInt(rst, 1),
        en: fromInt(en, 1),
        d: fromInt(d, 4),
      });
      // Rising edge
      stepSeqByPortNames(rtProj, reimported.topCircuitId, rtState, {
        clk: fromInt(1, 1),
        RST_n: fromInt(rst, 1),
        en: fromInt(en, 1),
        d: fromInt(d, 4),
      });
      // Read settled outputs after posedge
      return stepSeqByPortNames(rtProj, reimported.topCircuitId, rtState, {
        clk: fromInt(1, 1),
        RST_n: fromInt(rst, 1),
        en: fromInt(en, 1),
        d: fromInt(d, 4),
      });
    };

    // Cycle 0: assert async reset
    let out = tick(1, 1, 0xa);
    expect(toUnsignedInt(out.q_reg)).toBe(0);
    expect(toUnsignedInt(out.q_cnt)).toBe(0);
    expect(out.q_dff.bits[0]).toBe(BIT_0);
    expect(out.qn_dff.bits[0]).toBe(BIT_1);

    // Cycle 1: en=1, d=0xA -> reg=0xA, cnt=1, dff=1
    out = tick(0, 1, 0xa);
    expect(toUnsignedInt(out.q_reg)).toBe(0xa);
    expect(toUnsignedInt(out.q_cnt)).toBe(1);
    expect(out.q_dff.bits[0]).toBe(BIT_1);
    expect(out.qn_dff.bits[0]).toBe(BIT_0);

    // Cycle 2: en=0, d=0x5 -> reg holds 0xA, cnt holds 1, dff=0 (no enable)
    out = tick(0, 0, 0x5);
    expect(toUnsignedInt(out.q_reg)).toBe(0xa);
    expect(toUnsignedInt(out.q_cnt)).toBe(1);
    expect(out.q_dff.bits[0]).toBe(BIT_0);

    // Cycle 3..16: count up to 15 and assert ovf=1
    for (let i = 0; i < 14; i++) out = tick(0, 1, 0x5);
    expect(toUnsignedInt(out.q_cnt)).toBe(15);
    expect(out.ovf.bits[0]).toBe(BIT_1);
  });

  it('exports JK_FF, T_FF, D_LATCH, SR_LATCH, ROM (LUT case), RAM (distributed RAM), and partial-output ADDER cleanly', () => {
    const circ: CircuitDocument = {
      id: 'c_mem',
      name: 'MiscSeqAndMem',
      gates: [
        g('in_clk', 'MODULE_IN', 'clk', { bitWidth: 1 }, 0, 0),
        g('in_j', 'MODULE_IN', 'j', { bitWidth: 1 }, 0, 40),
        g('in_k', 'MODULE_IN', 'k', { bitWidth: 1 }, 0, 80),
        g('in_addr', 'MODULE_IN', 'addr', { bitWidth: 3 }, 0, 120),
        g('in_din', 'MODULE_IN', 'din', { bitWidth: 4 }, 0, 160),
        g('in_we', 'MODULE_IN', 'we', { bitWidth: 1 }, 0, 200),
        g('in_oe', 'MODULE_IN', 'oe', { bitWidth: 1 }, 0, 240),
        g('jk', 'JK_FF', 'u_jk', {}, 200, 0),
        g('tff', 'T_FF', 'u_tff', {}, 200, 100),
        g('dl', 'D_LATCH', 'u_dl', { bitWidth: 4 }, 200, 200),
        g('sr', 'SR_LATCH', 'u_sr', {}, 200, 300),
        g(
          'rom',
          'ROM',
          'u_rom',
          {
            addrBits: 3,
            dataBits: 4,
            memoryData: [0, 0x5, 0xa, 0, 0xf, 0, 0, 0],
          },
          200,
          400,
        ),
        g(
          'ram',
          'RAM',
          'u_ram',
          {
            addrBits: 3,
            dataBits: 4,
            memoryData: [0, 0x3, 0, 0, 0, 0, 0, 0],
          },
          200,
          540,
        ),
        // ADDER with ONLY cout connected (sum unconnected -> must declare helper wire, no undeclared net!)
        g('add_c', 'ADDER', 'u_add_c', { bitWidth: 4, hasCarryIn: false }, 200, 700),
        // ADDER with ONLY s connected (cout unconnected -> direct `assign = a + b;`)
        g('add_s', 'ADDER', 'u_add_s', { bitWidth: 4, hasCarryIn: false }, 200, 800),
        g('out_jk', 'MODULE_OUT', 'q_jk', { bitWidth: 1 }, 460, 0),
        g('out_t', 'MODULE_OUT', 'q_t', { bitWidth: 1 }, 460, 100),
        g('out_dl', 'MODULE_OUT', 'q_dl', { bitWidth: 4 }, 460, 200),
        g('out_sr', 'MODULE_OUT', 'q_sr', { bitWidth: 1 }, 460, 300),
        g('out_rom', 'MODULE_OUT', 'rom_do', { bitWidth: 4 }, 460, 400),
        g('out_ram', 'MODULE_OUT', 'ram_do', { bitWidth: 4 }, 460, 540),
        g('out_co', 'MODULE_OUT', 'only_cout', { bitWidth: 1 }, 460, 700),
        g('out_sum', 'MODULE_OUT', 'only_sum', { bitWidth: 4 }, 460, 800),
      ],
      wires: [
        w('w1', 'in_clk', 'out', 'jk', 'clk'),
        w('w2', 'in_j', 'out', 'jk', 'j'),
        w('w3', 'in_k', 'out', 'jk', 'k'),
        w('w4', 'jk', 'q', 'out_jk', 'in'),
        w('w5', 'in_clk', 'out', 'tff', 'clk'),
        w('w6', 'in_j', 'out', 'tff', 't'),
        w('w7', 'tff', 'q', 'out_t', 'in'),
        w('w8', 'in_din', 'out', 'dl', 'd'),
        w('w9', 'in_we', 'out', 'dl', 'en'),
        w('w10', 'dl', 'q', 'out_dl', 'in'),
        w('w11', 'in_j', 'out', 'sr', 's'),
        w('w12', 'in_k', 'out', 'sr', 'r'),
        w('w13', 'sr', 'q', 'out_sr', 'in'),
        w('w14', 'in_addr', 'out', 'rom', 'addr'),
        w('w15', 'rom', 'dout', 'out_rom', 'in'),
        w('w16', 'in_addr', 'out', 'ram', 'addr'),
        w('w17', 'in_din', 'out', 'ram', 'din'),
        w('w18', 'in_we', 'out', 'ram', 'we'),
        w('w19', 'in_clk', 'out', 'ram', 'clk'),
        w('w20', 'in_oe', 'out', 'ram', 'oe'),
        w('w21', 'ram', 'dout', 'out_ram', 'in'),
        w('w22', 'in_din', 'out', 'add_c', 'a'),
        w('w23', 'in_din', 'out', 'add_c', 'b'),
        w('w24', 'add_c', 'cout', 'out_co', 'in'),
        w('w25', 'in_din', 'out', 'add_s', 'a'),
        w('w26', 'in_din', 'out', 'add_s', 'b'),
        w('w27', 'add_s', 's', 'out_sum', 'in'),
      ],
    };

    const proj = makeProject([circ], 'c_mem');
    const verilog = exportVerilog(proj, 'c_mem');
    assertStrictVerilog2001(verilog);

    // JK_FF & T_FF
    expect(verilog).toContain('if (j && !k)');
    expect(verilog).toContain('else if (j && k)');
    expect(verilog).toContain('u_tff_q <= ~u_tff_q;');
    // Latches
    expect(verilog).toContain('always @(*) begin');
    expect(verilog).toContain('u_dl_q = din;');
    expect(verilog).toContain("u_sr_q = 1'b1;");
    // ROM LUT case (non-zero entries only + default 0)
    expect(verilog).toContain("3'd1: u_rom_data = 4'h5;");
    expect(verilog).toContain("3'd2: u_rom_data = 4'ha;");
    expect(verilog).toContain("3'd4: u_rom_data = 4'hf;");
    expect(verilog).toContain("default: u_rom_data = 4'h0;");
    // ROM with unconnected OE has direct assign (no tri-state)
    expect(verilog).toContain('assign rom_do = u_rom_data;');
    // RAM array + initial + posedge write + tri-state read with OE
    expect(verilog).toContain('reg [3:0] u_ram_mem [0:7];');
    expect(verilog).toContain("u_ram_mem[1] = 4'h3;");
    expect(verilog).toContain('u_ram_mem[addr] <= din;');
    expect(verilog).toContain("assign ram_do = oe ? u_ram_mem[addr] : 4'bzzzz;");
    // Partial-output adders: sum-only uses direct assign; cout-only declares helper wire
    expect(verilog).toContain('assign only_sum = din + din;');
    expect(verilog).toContain('wire [3:0] u_add_c_unused_s;');
    expect(verilog).toContain('assign {only_cout, u_add_c_unused_s} = din + din;');
  });

  it('emits clean portless module header (`module Name;`) and avoids duplicate identifiers', () => {
    const circ: CircuitDocument = {
      id: 'c_portless',
      name: 'BoardTop',
      gates: [
        g('clk0', 'CLOCK', 'clk', {}, 0, 0),
        g('btn0', 'BUTTON', 'btn', {}, 0, 80),
        g('dff0', 'D_FF', 'ff', {}, 200, 40),
        g('led0', 'LED', 'led', {}, 400, 40),
      ],
      wires: [
        w('w1', 'clk0', 'out', 'dff0', 'clk'),
        w('w2', 'btn0', 'out', 'dff0', 'd'),
        w('w3', 'dff0', 'q', 'led0', 'in'),
      ],
    };
    const proj = makeProject([circ], 'c_portless');
    const verilog = exportVerilog(proj, 'c_portless');
    assertStrictVerilog2001(verilog);

    expect(verilog).toContain('module BoardTop;');
    expect(verilog).not.toContain('module BoardTop (');
    expect(verilog).toContain('// CLOCK clk');
    expect(verilog).toContain('// LED led');
  });

  it('exports TRIBUF and TRIINV with active-high and active-low EN to Verilog-2001 and roundtrips identically', () => {
    const circ: CircuitDocument = {
      id: 'c_tri_exp',
      name: 'TriExport',
      gates: [
        g('in_a', 'MODULE_IN', 'a', { bitWidth: 4 }, 0, 0),
        g('in_en', 'MODULE_IN', 'en', { bitWidth: 1 }, 0, 80),
        g('tb_ah', 'TRIBUF', 'u_tb_ah', { bitWidth: 4 }, 200, 0),
        g('tb_al', 'TRIBUF', 'u_tb_al', { bitWidth: 4, enActiveLow: true }, 200, 80),
        g('ti_ah', 'TRIINV', 'u_ti_ah', { bitWidth: 4 }, 200, 160),
        g('ti_al', 'TRIINV', 'u_ti_al', { bitWidth: 4, enActiveLow: true }, 200, 240),
        g('o_tb_ah', 'MODULE_OUT', 'y_tb_ah', { bitWidth: 4 }, 400, 0),
        g('o_tb_al', 'MODULE_OUT', 'y_tb_al', { bitWidth: 4 }, 400, 80),
        g('o_ti_ah', 'MODULE_OUT', 'y_ti_ah', { bitWidth: 4 }, 400, 160),
        g('o_ti_al', 'MODULE_OUT', 'y_ti_al', { bitWidth: 4 }, 400, 240),
      ],
      wires: [
        w('w1', 'in_a', 'out', 'tb_ah', 'in0'),
        w('w2', 'in_en', 'out', 'tb_ah', 'en'),
        w('w3', 'tb_ah', 'out', 'o_tb_ah', 'in'),
        w('w4', 'in_a', 'out', 'tb_al', 'in0'),
        w('w5', 'in_en', 'out', 'tb_al', 'en'),
        w('w6', 'tb_al', 'out', 'o_tb_al', 'in'),
        w('w7', 'in_a', 'out', 'ti_ah', 'in0'),
        w('w8', 'in_en', 'out', 'ti_ah', 'en'),
        w('w9', 'ti_ah', 'out', 'o_ti_ah', 'in'),
        w('w10', 'in_a', 'out', 'ti_al', 'in0'),
        w('w11', 'in_en', 'out', 'ti_al', 'en'),
        w('w12', 'ti_al', 'out', 'o_ti_al', 'in'),
      ],
    };

    const proj = makeProject([circ], 'c_tri_exp');
    const verilog = exportVerilog(proj, 'c_tri_exp');
    assertStrictVerilog2001(verilog);

    expect(verilog).toContain("assign y_tb_ah = en ? a : 4'bzzzz;");
    expect(verilog).toContain("assign y_tb_al = (~(en)) ? a : 4'bzzzz;");
    expect(verilog).toContain("assign y_ti_ah = en ? (~(a)) : 4'bzzzz;");
    expect(verilog).toContain("assign y_ti_al = (~(en)) ? (~(a)) : 4'bzzzz;");

    // Re-import exported Verilog and verify exact 4-state functional equivalence
    const reimp = importVerilogToCircuits(verilog);
    const reProj = makeProject(reimp.circuits, reimp.topCircuitId);
    for (const enVal of [0, 1]) {
      const inputs = { a: fromInt(0x6, 4), en: fromInt(enVal, 1) };
      const origOut = stepSeqByPortNames(proj, 'c_tri_exp', createEmptySequentialState(), inputs);
      const reOut = stepSeqByPortNames(
        reProj,
        reimp.topCircuitId,
        createEmptySequentialState(),
        inputs,
      );
      for (const k of ['y_tb_ah', 'y_tb_al', 'y_ti_ah', 'y_ti_al']) {
        expect(reOut[k].bits).toEqual(origOut[k].bits);
      }
    }
  });
});
