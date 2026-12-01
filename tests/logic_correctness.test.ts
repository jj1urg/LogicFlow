import { describe, expect, it } from 'vite-plus/test';
import { resolvePinDisplayState } from '../src/canvas/renderer';
import { buildReplacementGate, getGatePins } from '../src/core/catalog';
import {
  BIT_0,
  BIT_1,
  BIT_X,
  BIT_Z,
  Bit,
  bitAnd,
  bitBuf,
  bitNot,
  bitOr,
  bitTriBuf,
  bitXor,
  dominantState,
  fitValueWidth,
  formatValue,
  fromInt,
  fromLiteral,
  LogicValue,
  makeUniform,
  resolveBit,
  resolveValues,
  toBinString,
  toHexString,
  toUnsignedInt,
} from '../src/core/logic4';
import {
  compileCircuit,
  createEmptySequentialState,
  simulateCircuit,
  simulateCompiledCircuit,
} from '../src/core/simulator';
import { CircuitDocument, GateInstance, ProjectDocument, Wire } from '../src/core/types';

function makeProject(
  circuit: CircuitDocument,
  extraCircuits: CircuitDocument[] = [],
): ProjectDocument {
  const circuits: Record<string, CircuitDocument> = { [circuit.id]: circuit };
  for (const c of extraCircuits) circuits[c.id] = c;
  return {
    version: 1,
    name: 'TestProject',
    activeCircuitId: circuit.id,
    circuits,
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

function wire(id: string, fg: string, fp: string, tg: string, tp: string, netLabel?: string): Wire {
  return {
    id,
    from: { gateId: fg, pinId: fp },
    to: { gateId: tg, pinId: tp },
    points: [],
    netLabel,
    routeMode: 'grid',
  };
}

describe('Exhaustive IEEE 1364 4-State Truth Tables', () => {
  const ALL_BITS: Bit[] = [BIT_0, BIT_1, BIT_X, BIT_Z];

  it('verifies complete 4x4 truth tables for AND, OR, XOR, NOT, BUF, TRIBUF', () => {
    const expectedAnd: Record<Bit, Record<Bit, Bit>> = {
      [BIT_0]: { [BIT_0]: BIT_0, [BIT_1]: BIT_0, [BIT_X]: BIT_0, [BIT_Z]: BIT_0 },
      [BIT_1]: { [BIT_0]: BIT_0, [BIT_1]: BIT_1, [BIT_X]: BIT_X, [BIT_Z]: BIT_X },
      [BIT_X]: { [BIT_0]: BIT_0, [BIT_1]: BIT_X, [BIT_X]: BIT_X, [BIT_Z]: BIT_X },
      [BIT_Z]: { [BIT_0]: BIT_0, [BIT_1]: BIT_X, [BIT_X]: BIT_X, [BIT_Z]: BIT_X },
    };
    const expectedOr: Record<Bit, Record<Bit, Bit>> = {
      [BIT_0]: { [BIT_0]: BIT_0, [BIT_1]: BIT_1, [BIT_X]: BIT_X, [BIT_Z]: BIT_X },
      [BIT_1]: { [BIT_0]: BIT_1, [BIT_1]: BIT_1, [BIT_X]: BIT_1, [BIT_Z]: BIT_1 },
      [BIT_X]: { [BIT_0]: BIT_X, [BIT_1]: BIT_1, [BIT_X]: BIT_X, [BIT_Z]: BIT_X },
      [BIT_Z]: { [BIT_0]: BIT_X, [BIT_1]: BIT_1, [BIT_X]: BIT_X, [BIT_Z]: BIT_X },
    };
    const expectedXor: Record<Bit, Record<Bit, Bit>> = {
      [BIT_0]: { [BIT_0]: BIT_0, [BIT_1]: BIT_1, [BIT_X]: BIT_X, [BIT_Z]: BIT_X },
      [BIT_1]: { [BIT_0]: BIT_1, [BIT_1]: BIT_0, [BIT_X]: BIT_X, [BIT_Z]: BIT_X },
      [BIT_X]: { [BIT_0]: BIT_X, [BIT_1]: BIT_X, [BIT_X]: BIT_X, [BIT_Z]: BIT_X },
      [BIT_Z]: { [BIT_0]: BIT_X, [BIT_1]: BIT_X, [BIT_X]: BIT_X, [BIT_Z]: BIT_X },
    };

    for (const a of ALL_BITS) {
      expect(bitNot(a)).toBe(a === BIT_0 ? BIT_1 : a === BIT_1 ? BIT_0 : BIT_X);
      expect(bitBuf(a)).toBe(a === BIT_0 || a === BIT_1 ? a : BIT_X);
      for (const b of ALL_BITS) {
        expect(bitAnd(a, b)).toBe(expectedAnd[a][b]);
        expect(bitOr(a, b)).toBe(expectedOr[a][b]);
        expect(bitXor(a, b)).toBe(expectedXor[a][b]);
      }
    }

    // TRIBUF(data, en)
    for (const d of ALL_BITS) {
      expect(bitTriBuf(d, BIT_0)).toBe(BIT_Z);
      expect(bitTriBuf(d, BIT_1)).toBe(d === BIT_Z ? BIT_X : d);
      expect(bitTriBuf(d, BIT_X)).toBe(BIT_X);
      expect(bitTriBuf(d, BIT_Z)).toBe(BIT_X);
    }

    // Multi-driver bus resolution
    expect(resolveBit([BIT_0, BIT_Z, BIT_0])).toBe(BIT_0);
    expect(resolveBit([BIT_1, BIT_Z, BIT_1])).toBe(BIT_1);
    expect(resolveBit([BIT_0, BIT_1, BIT_Z])).toBe(BIT_X);
    expect(resolveBit([BIT_Z, BIT_Z])).toBe(BIT_Z);
  });

  it('parses and formats multi-bit 4-state literals accurately', () => {
    const v = fromLiteral('0b10xz', 4);
    expect(v.bits).toEqual([BIT_Z, BIT_X, BIT_0, BIT_1]);
    expect(toBinString(v)).toBe('10XZ');
    expect(toHexString(fromInt(0xa5, 8))).toBe('A5');
    expect(toHexString(makeUniform(BIT_Z, 8))).toBe('ZZ');
  });
});

describe('Combinational Components Correctness', () => {
  it('verifies 4-input AND/OR/NAND/NOR/XOR/XNOR gates across all 16 combinations', () => {
    const gates: GateInstance[] = [
      { id: 'i0', type: 'MODULE_IN', x: 0, y: 0, rotation: 0, label: 'a', props: { bitWidth: 1 } },
      { id: 'i1', type: 'MODULE_IN', x: 0, y: 40, rotation: 0, label: 'b', props: { bitWidth: 1 } },
      { id: 'i2', type: 'MODULE_IN', x: 0, y: 80, rotation: 0, label: 'c', props: { bitWidth: 1 } },
      {
        id: 'i3',
        type: 'MODULE_IN',
        x: 0,
        y: 120,
        rotation: 0,
        label: 'd',
        props: { bitWidth: 1 },
      },
      {
        id: 'g_and',
        type: 'AND',
        x: 200,
        y: 0,
        rotation: 0,
        label: '',
        props: { inputCount: 4, bitWidth: 1 },
      },
      {
        id: 'g_nand',
        type: 'NAND',
        x: 200,
        y: 80,
        rotation: 0,
        label: '',
        props: { inputCount: 4, bitWidth: 1 },
      },
      {
        id: 'g_or',
        type: 'OR',
        x: 200,
        y: 160,
        rotation: 0,
        label: '',
        props: { inputCount: 4, bitWidth: 1 },
      },
      {
        id: 'g_nor',
        type: 'NOR',
        x: 200,
        y: 240,
        rotation: 0,
        label: '',
        props: { inputCount: 4, bitWidth: 1 },
      },
      {
        id: 'g_xor',
        type: 'XOR',
        x: 200,
        y: 320,
        rotation: 0,
        label: '',
        props: { inputCount: 4, bitWidth: 1 },
      },
      {
        id: 'g_xnor',
        type: 'XNOR',
        x: 200,
        y: 400,
        rotation: 0,
        label: '',
        props: { inputCount: 4, bitWidth: 1 },
      },
    ];
    const wires: Wire[] = [];
    for (const gid of ['g_and', 'g_nand', 'g_or', 'g_nor', 'g_xor', 'g_xnor']) {
      for (let k = 0; k < 4; k++) {
        wires.push(wire(`w_${gid}_${k}`, `i${k}`, 'out', gid, `in${k}`));
      }
    }
    const circ: CircuitDocument = { id: 'c_gates', name: 'Gates4', gates, wires };
    const proj = makeProject(circ);

    for (let mask = 0; mask < 16; mask++) {
      const b0 = (mask >> 0) & 1;
      const b1 = (mask >> 1) & 1;
      const b2 = (mask >> 2) & 1;
      const b3 = (mask >> 3) & 1;
      const snap = simulateCircuit(circ, proj, createEmptySequentialState(), {
        externalInputs: {
          i0: fromInt(b0, 1),
          i1: fromInt(b1, 1),
          i2: fromInt(b2, 1),
          i3: fromInt(b3, 1),
        },
      });
      const expAnd = b0 & b1 & b2 & b3;
      const expOr = b0 | b1 | b2 | b3;
      const expXor = b0 ^ b1 ^ b2 ^ b3;
      expect(snap.pinValues['g_and:out'].bits[0]).toBe(expAnd);
      expect(snap.pinValues['g_nand:out'].bits[0]).toBe(expAnd ^ 1);
      expect(snap.pinValues['g_or:out'].bits[0]).toBe(expOr);
      expect(snap.pinValues['g_nor:out'].bits[0]).toBe(expOr ^ 1);
      expect(snap.pinValues['g_xor:out'].bits[0]).toBe(expXor);
      expect(snap.pinValues['g_xnor:out'].bits[0]).toBe(expXor ^ 1);
    }
  });

  it('verifies 4:1 MUX, 1:4 DEMUX, 2-to-4 DECODER, 4-bit ADDER, and 4-bit COMPARATOR', () => {
    const circ: CircuitDocument = {
      id: 'c_comb',
      name: 'Comb',
      gates: [
        {
          id: 'd0',
          type: 'CONST',
          x: 0,
          y: 0,
          rotation: 0,
          label: '',
          props: { bitWidth: 4, value: '0x3' },
        },
        {
          id: 'd1',
          type: 'CONST',
          x: 0,
          y: 40,
          rotation: 0,
          label: '',
          props: { bitWidth: 4, value: '0x7' },
        },
        {
          id: 'd2',
          type: 'CONST',
          x: 0,
          y: 80,
          rotation: 0,
          label: '',
          props: { bitWidth: 4, value: '0xB' },
        },
        {
          id: 'd3',
          type: 'CONST',
          x: 0,
          y: 120,
          rotation: 0,
          label: '',
          props: { bitWidth: 4, value: '0xE' },
        },
        {
          id: 'sel',
          type: 'MODULE_IN',
          x: 0,
          y: 180,
          rotation: 0,
          label: 'sel',
          props: { bitWidth: 2 },
        },
        {
          id: 'mux',
          type: 'MUX',
          x: 200,
          y: 60,
          rotation: 0,
          label: '',
          props: { bitWidth: 4, selectBits: 2 },
        },
        {
          id: 'demux',
          type: 'DEMUX',
          x: 400,
          y: 60,
          rotation: 0,
          label: '',
          props: { bitWidth: 4, selectBits: 2 },
        },
        {
          id: 'dec',
          type: 'DECODER',
          x: 200,
          y: 220,
          rotation: 0,
          label: '',
          props: { selectBits: 2 },
        },
        {
          id: 'a',
          type: 'MODULE_IN',
          x: 0,
          y: 320,
          rotation: 0,
          label: 'a',
          props: { bitWidth: 4 },
        },
        {
          id: 'b',
          type: 'MODULE_IN',
          x: 0,
          y: 380,
          rotation: 0,
          label: 'b',
          props: { bitWidth: 4 },
        },
        {
          id: 'cin',
          type: 'MODULE_IN',
          x: 0,
          y: 440,
          rotation: 0,
          label: 'cin',
          props: { bitWidth: 1 },
        },
        {
          id: 'add',
          type: 'ADDER',
          x: 200,
          y: 360,
          rotation: 0,
          label: '',
          props: { bitWidth: 4 },
        },
        {
          id: 'cmp',
          type: 'COMPARATOR',
          x: 400,
          y: 360,
          rotation: 0,
          label: '',
          props: { bitWidth: 4 },
        },
      ],
      wires: [
        wire('w0', 'd0', 'out', 'mux', 'd0'),
        wire('w1', 'd1', 'out', 'mux', 'd1'),
        wire('w2', 'd2', 'out', 'mux', 'd2'),
        wire('w3', 'd3', 'out', 'mux', 'd3'),
        wire('ws1', 'sel', 'out', 'mux', 'sel'),
        wire('wm', 'mux', 'out', 'demux', 'in'),
        wire('ws2', 'sel', 'out', 'demux', 'sel'),
        wire('ws3', 'sel', 'out', 'dec', 'sel'),
        wire('wa1', 'a', 'out', 'add', 'a'),
        wire('wb1', 'b', 'out', 'add', 'b'),
        wire('wc1', 'cin', 'out', 'add', 'cin'),
        wire('wa2', 'a', 'out', 'cmp', 'a'),
        wire('wb2', 'b', 'out', 'cmp', 'b'),
      ],
    };
    const proj = makeProject(circ);
    const muxExpected = [0x3, 0x7, 0xb, 0xe];

    for (let s = 0; s < 4; s++) {
      const aVal = (s * 4 + 2) & 0xf;
      const bVal = (14 - s * 3) & 0xf;
      const cinVal = s & 1;
      const snap = simulateCircuit(circ, proj, createEmptySequentialState(), {
        externalInputs: {
          sel: fromInt(s, 2),
          a: fromInt(aVal, 4),
          b: fromInt(bVal, 4),
          cin: fromInt(cinVal, 1),
        },
      });
      // MUX
      expect(toUnsignedInt(snap.pinValues['mux:out'])).toBe(muxExpected[s]);
      // DEMUX
      for (let ch = 0; ch < 4; ch++) {
        expect(toUnsignedInt(snap.pinValues[`demux:y${ch}`])).toBe(ch === s ? muxExpected[s] : 0);
      }
      // DECODER
      for (let ch = 0; ch < 4; ch++) {
        expect(snap.pinValues[`dec:y${ch}`].bits[0]).toBe(ch === s ? BIT_1 : BIT_0);
      }
      // ADDER
      const total = aVal + bVal + cinVal;
      expect(toUnsignedInt(snap.pinValues['add:s'])).toBe(total & 0xf);
      expect(snap.pinValues['add:cout'].bits[0]).toBe(total > 15 ? BIT_1 : BIT_0);
      // COMPARATOR
      expect(snap.pinValues['cmp:lt'].bits[0]).toBe(aVal < bVal ? BIT_1 : BIT_0);
      expect(snap.pinValues['cmp:eq'].bits[0]).toBe(aVal === bVal ? BIT_1 : BIT_0);
      expect(snap.pinValues['cmp:gt'].bits[0]).toBe(aVal > bVal ? BIT_1 : BIT_0);
    }
  });
});

describe('Sequential, Memory, Tunnels & Oscillation Handling', () => {
  it('verifies D_FF, JK_FF, T_FF, SR_LATCH, D_LATCH, REGISTER, and RAM read/write/OE-Z', () => {
    const circ: CircuitDocument = {
      id: 'c_seq',
      name: 'Seq',
      gates: [
        {
          id: 'clk',
          type: 'MODULE_IN',
          x: 0,
          y: 0,
          rotation: 0,
          label: 'clk',
          props: { bitWidth: 1 },
        },
        {
          id: 'd',
          type: 'MODULE_IN',
          x: 0,
          y: 40,
          rotation: 0,
          label: 'd',
          props: { bitWidth: 1 },
        },
        {
          id: 'rst',
          type: 'MODULE_IN',
          x: 0,
          y: 80,
          rotation: 0,
          label: 'rst',
          props: { bitWidth: 1 },
        },
        {
          id: 'j',
          type: 'MODULE_IN',
          x: 0,
          y: 120,
          rotation: 0,
          label: 'j',
          props: { bitWidth: 1 },
        },
        {
          id: 'k',
          type: 'MODULE_IN',
          x: 0,
          y: 160,
          rotation: 0,
          label: 'k',
          props: { bitWidth: 1 },
        },
        { id: 'dff', type: 'D_FF', x: 200, y: 20, rotation: 0, label: '', props: { bitWidth: 1 } },
        {
          id: 'jkff',
          type: 'JK_FF',
          x: 200,
          y: 140,
          rotation: 0,
          label: '',
          props: { bitWidth: 1 },
        },
        { id: 'tff', type: 'T_FF', x: 200, y: 260, rotation: 0, label: '', props: { bitWidth: 1 } },
        {
          id: 'sr',
          type: 'SR_LATCH',
          x: 200,
          y: 360,
          rotation: 0,
          label: '',
          props: { bitWidth: 1 },
        },
        {
          id: 'dlat',
          type: 'D_LATCH',
          x: 200,
          y: 460,
          rotation: 0,
          label: '',
          props: { bitWidth: 1 },
        },
        // RAM
        {
          id: 'addr',
          type: 'MODULE_IN',
          x: 400,
          y: 0,
          rotation: 0,
          label: 'addr',
          props: { bitWidth: 4 },
        },
        {
          id: 'din',
          type: 'MODULE_IN',
          x: 400,
          y: 40,
          rotation: 0,
          label: 'din',
          props: { bitWidth: 4 },
        },
        {
          id: 'we',
          type: 'MODULE_IN',
          x: 400,
          y: 80,
          rotation: 0,
          label: 'we',
          props: { bitWidth: 1 },
        },
        {
          id: 'oe',
          type: 'MODULE_IN',
          x: 400,
          y: 120,
          rotation: 0,
          label: 'oe',
          props: { bitWidth: 1 },
        },
        {
          id: 'ram',
          type: 'RAM',
          x: 600,
          y: 60,
          rotation: 0,
          label: '',
          props: { addrBits: 4, dataBits: 4 },
        },
      ],
      wires: [
        wire('w1', 'd', 'out', 'dff', 'd'),
        wire('w2', 'clk', 'out', 'dff', 'clk'),
        wire('w3', 'rst', 'out', 'dff', 'rst'),
        wire('w4', 'j', 'out', 'jkff', 'j'),
        wire('w5', 'k', 'out', 'jkff', 'k'),
        wire('w6', 'clk', 'out', 'jkff', 'clk'),
        wire('w7', 'rst', 'out', 'jkff', 'rst'),
        wire('w8', 'j', 'out', 'tff', 't'),
        wire('w9', 'clk', 'out', 'tff', 'clk'),
        wire('w10', 'rst', 'out', 'tff', 'rst'),
        wire('w11', 'j', 'out', 'sr', 's'),
        wire('w12', 'k', 'out', 'sr', 'r'),
        wire('w13', 'd', 'out', 'dlat', 'd'),
        wire('w14', 'clk', 'out', 'dlat', 'en'),
        wire('w15', 'addr', 'out', 'ram', 'addr'),
        wire('w16', 'din', 'out', 'ram', 'din'),
        wire('w17', 'we', 'out', 'ram', 'we'),
        wire('w18', 'clk', 'out', 'ram', 'clk'),
        wire('w19', 'oe', 'out', 'ram', 'oe'),
      ],
    };
    const proj = makeProject(circ);
    const seq = createEmptySequentialState();

    const step = (inp: Record<string, LogicValue>) =>
      simulateCircuit(circ, proj, seq, { externalInputs: inp });

    // Initial clk=0, d=1, j=1, k=0, write 0xC to addr 0x5
    let s = step({
      clk: fromInt(0, 1),
      d: fromInt(1, 1),
      rst: fromInt(0, 1),
      j: fromInt(1, 1),
      k: fromInt(0, 1),
      addr: fromInt(5, 4),
      din: fromInt(0xc, 4),
      we: fromInt(1, 1),
      oe: fromInt(1, 1),
    });
    expect(s.pinValues['dff:q'].bits[0]).toBe(BIT_0);
    expect(s.pinValues['sr:q'].bits[0]).toBe(BIT_1); // S=1, R=0 -> Q=1

    // Rising edge clk=1 -> D_FF latches 1, JK_FF sets 1, T_FF toggles 0->1, D_LATCH transparent -> 1, RAM[5] <= 0xC
    s = step({
      clk: fromInt(1, 1),
      d: fromInt(1, 1),
      rst: fromInt(0, 1),
      j: fromInt(1, 1),
      k: fromInt(0, 1),
      addr: fromInt(5, 4),
      din: fromInt(0xc, 4),
      we: fromInt(1, 1),
      oe: fromInt(1, 1),
    });
    expect(s.pinValues['dff:q'].bits[0]).toBe(BIT_1);
    expect(s.pinValues['dff:qn'].bits[0]).toBe(BIT_0);
    expect(s.pinValues['jkff:q'].bits[0]).toBe(BIT_1);
    expect(s.pinValues['tff:q'].bits[0]).toBe(BIT_1);
    expect(s.pinValues['dlat:q'].bits[0]).toBe(BIT_1);
    expect(toUnsignedInt(s.pinValues['ram:dout'])).toBe(0xc);

    // Falling edge clk=0, d=0 -> D_FF holds 1, D_LATCH holds 1 (EN=0), JK=11 prepared, SR S=R=1 -> X, RAM OE=0 -> Z!
    s = step({
      clk: fromInt(0, 1),
      d: fromInt(0, 1),
      rst: fromInt(0, 1),
      j: fromInt(1, 1),
      k: fromInt(1, 1),
      addr: fromInt(5, 4),
      din: fromInt(0x0, 4),
      we: fromInt(0, 1),
      oe: fromInt(0, 1),
    });
    expect(s.pinValues['dff:q'].bits[0]).toBe(BIT_1);
    expect(s.pinValues['dlat:q'].bits[0]).toBe(BIT_1);
    expect(s.pinValues['sr:q'].bits[0]).toBe(BIT_X);
    expect(s.pinValues['ram:dout'].bits.every((b) => b === BIT_Z)).toBe(true);

    // Rising edge clk=1 -> JK=11 toggles 1->0, T=1 toggles 1->0, D_FF latches 0, RAM OE=1 still reads 0xC!
    s = step({
      clk: fromInt(1, 1),
      d: fromInt(0, 1),
      rst: fromInt(0, 1),
      j: fromInt(1, 1),
      k: fromInt(1, 1),
      addr: fromInt(5, 4),
      din: fromInt(0x0, 4),
      we: fromInt(0, 1),
      oe: fromInt(1, 1),
    });
    expect(s.pinValues['dff:q'].bits[0]).toBe(BIT_0);
    expect(s.pinValues['jkff:q'].bits[0]).toBe(BIT_0);
    expect(s.pinValues['tff:q'].bits[0]).toBe(BIT_0);
    expect(toUnsignedInt(s.pinValues['ram:dout'])).toBe(0xc);
  });

  it('connects wireless TUNNELs and detects combinational oscillation loops safely as X', () => {
    const circ: CircuitDocument = {
      id: 'c_osc',
      name: 'TunnelAndOsc',
      gates: [
        {
          id: 'c1',
          type: 'CONST',
          x: 0,
          y: 0,
          rotation: 0,
          label: '',
          props: { bitWidth: 1, value: '1' },
        },
        {
          id: 't1',
          type: 'TUNNEL',
          x: 100,
          y: 0,
          rotation: 0,
          label: '',
          props: { bitWidth: 1, netName: 'SIG_A' },
        },
        {
          id: 't2',
          type: 'TUNNEL',
          x: 300,
          y: 0,
          rotation: 0,
          label: '',
          props: { bitWidth: 1, netName: 'SIG_A' },
        },
        { id: 'led', type: 'LED', x: 400, y: 0, rotation: 0, label: '', props: { bitWidth: 1 } },
        // Uninitialized inverter loop converges immediately to X (NOT(Z)=X, NOT(X)=X)
        {
          id: 'ring_not',
          type: 'NOT',
          x: 200,
          y: 160,
          rotation: 0,
          label: '',
          props: { bitWidth: 1 },
        },
        // Active 0<->1 oscillating loop: SR_LATCH (starts Q=0, Qn=1) with S = Qn, R = Q flips every delta cycle!
        {
          id: 'osc_sr',
          type: 'SR_LATCH',
          x: 200,
          y: 280,
          rotation: 0,
          label: '',
          props: { bitWidth: 1 },
        },
      ],
      wires: [
        wire('w1', 'c1', 'out', 't1', 'io'),
        wire('w2', 't2', 'io', 'led', 'in'),
        wire('w_not', 'ring_not', 'out', 'ring_not', 'in0'),
        wire('w_os1', 'osc_sr', 'qn', 'osc_sr', 's'),
        wire('w_os2', 'osc_sr', 'q', 'osc_sr', 'r'),
      ],
    };
    const proj = makeProject(circ);
    const snap = simulateCircuit(circ, proj, createEmptySequentialState());

    expect(snap.pinValues['led:in'].bits[0]).toBe(BIT_1);
    expect(snap.pinValues['ring_not:out'].bits[0]).toBe(BIT_X);
    expect(snap.oscillating).toBe(true);
    expect(snap.pinValues['osc_sr:q'].bits[0]).toBe(BIT_X);
  });

  it('isolates sequential state across multiple instances of the same subcircuit', () => {
    const subCnt: CircuitDocument = {
      id: 'sub_cnt',
      name: 'SubCounter',
      gates: [
        {
          id: 'in_clk',
          type: 'MODULE_IN',
          x: 0,
          y: 0,
          rotation: 0,
          label: 'clk',
          props: { bitWidth: 1 },
        },
        {
          id: 'cnt',
          type: 'COUNTER',
          x: 200,
          y: 0,
          rotation: 0,
          label: '',
          props: { bitWidth: 4 },
        },
        {
          id: 'out_q',
          type: 'MODULE_OUT',
          x: 400,
          y: 0,
          rotation: 0,
          label: 'q',
          props: { bitWidth: 4 },
        },
      ],
      wires: [wire('ws1', 'in_clk', 'out', 'cnt', 'clk'), wire('ws2', 'cnt', 'q', 'out_q', 'in')],
    };
    const top: CircuitDocument = {
      id: 'top_iso',
      name: 'TopIso',
      gates: [
        {
          id: 'clk_a',
          type: 'MODULE_IN',
          x: 0,
          y: 0,
          rotation: 0,
          label: 'clk_a',
          props: { bitWidth: 1 },
        },
        {
          id: 'clk_b',
          type: 'MODULE_IN',
          x: 0,
          y: 120,
          rotation: 0,
          label: 'clk_b',
          props: { bitWidth: 1 },
        },
        {
          id: 'u1',
          type: 'SUBCIRCUIT',
          x: 240,
          y: 0,
          rotation: 0,
          label: 'U1',
          props: { subcircuitId: 'sub_cnt' },
        },
        {
          id: 'u2',
          type: 'SUBCIRCUIT',
          x: 240,
          y: 120,
          rotation: 0,
          label: 'U2',
          props: { subcircuitId: 'sub_cnt' },
        },
      ],
      wires: [
        wire('wt1', 'clk_a', 'out', 'u1', 'in_clk'),
        wire('wt2', 'clk_b', 'out', 'u2', 'in_clk'),
      ],
    };
    const proj = makeProject(top, [subCnt]);
    const seq = createEmptySequentialState();

    // Clock U1 twice, U2 once
    simulateCircuit(top, proj, seq, {
      externalInputs: { clk_a: fromInt(0, 1), clk_b: fromInt(0, 1) },
    });
    simulateCircuit(top, proj, seq, {
      externalInputs: { clk_a: fromInt(1, 1), clk_b: fromInt(0, 1) },
    });
    simulateCircuit(top, proj, seq, {
      externalInputs: { clk_a: fromInt(0, 1), clk_b: fromInt(1, 1) },
    });
    const snap = simulateCircuit(top, proj, seq, {
      externalInputs: { clk_a: fromInt(1, 1), clk_b: fromInt(0, 1) },
    });

    expect(toUnsignedInt(snap.pinValues['u1:out_q'])).toBe(2);
    expect(toUnsignedInt(snap.pinValues['u2:out_q'])).toBe(1);
  });

  it('executes pre-compiled circuits with runtimeInputs without mutating ProjectDocument', () => {
    const circ: CircuitDocument = {
      id: 'c_compiled',
      name: 'CompiledCounter',
      gates: [
        {
          id: 'clk',
          type: 'CLOCK',
          x: 0,
          y: 0,
          rotation: 0,
          label: 'CLK',
          props: { clockHigh: false },
        },
        {
          id: 'en',
          type: 'TOGGLE',
          x: 0,
          y: 60,
          rotation: 0,
          label: 'EN',
          props: { bitWidth: 1, value: '1' },
        },
        {
          id: 'cnt',
          type: 'COUNTER',
          x: 200,
          y: 20,
          rotation: 0,
          label: 'CNT',
          props: { bitWidth: 4 },
        },
      ],
      wires: [wire('wc1', 'clk', 'out', 'cnt', 'clk'), wire('wc2', 'en', 'out', 'cnt', 'en')],
    };
    const proj = makeProject(circ);
    const beforeJson = JSON.stringify(proj);

    // Compile ONCE and run 10 clock ticks via lightweight runtimeInputs overrides!
    const compiled = compileCircuit(circ, proj);
    const seq = createEmptySequentialState();
    let lastSnap = simulateCompiledCircuit(compiled, proj, seq, {
      runtimeInputs: { clk: { clockHigh: false }, en: { value: '1' } },
    });
    for (let i = 0; i < 5; i++) {
      simulateCompiledCircuit(compiled, proj, seq, {
        runtimeInputs: { clk: { clockHigh: true }, en: { value: '1' } },
      });
      lastSnap = simulateCompiledCircuit(compiled, proj, seq, {
        runtimeInputs: { clk: { clockHigh: false }, en: { value: '1' } },
      });
    }

    expect(toUnsignedInt(lastSnap.pinValues['cnt:q'])).toBe(5);
    // ProjectDocument was never mutated or cloned!
    expect(JSON.stringify(proj)).toBe(beforeJson);
  });

  it('holds state in basic-gate cross-coupled NOR SR-latch and supports propagated-X loop reset', () => {
    const circ: CircuitDocument = {
      id: 'c_nor_sr',
      name: 'GateSRLatch',
      gates: [
        {
          id: 'in_s',
          type: 'MODULE_IN',
          x: 0,
          y: 120,
          rotation: 0,
          label: 'S',
          props: { bitWidth: 1 },
        },
        {
          id: 'in_r',
          type: 'MODULE_IN',
          x: 0,
          y: 0,
          rotation: 0,
          label: 'R',
          props: { bitWidth: 1 },
        },
        {
          id: 'nor_q',
          type: 'NOR',
          x: 160,
          y: 0,
          rotation: 0,
          label: 'NOR_Q',
          props: { inputCount: 2, bitWidth: 1 },
        },
        {
          id: 'nor_qn',
          type: 'NOR',
          x: 160,
          y: 120,
          rotation: 0,
          label: 'NOR_QN',
          props: { inputCount: 2, bitWidth: 1 },
        },
      ],
      wires: [
        wire('w_r', 'in_r', 'out', 'nor_q', 'in0'),
        wire('w_s', 'in_s', 'out', 'nor_qn', 'in1'),
        wire('w_fb1', 'nor_qn', 'out', 'nor_q', 'in1'),
        wire('w_fb2', 'nor_q', 'out', 'nor_qn', 'in0'),
      ],
    };
    const proj = makeProject(circ);
    const seq = createEmptySequentialState();

    // 1. Cold start S=0, R=0 -> genuinely bistable (stays X 'unknown', NOT falsely oscillating!)
    const snapInit = simulateCircuit(circ, proj, seq, {
      externalInputs: { in_s: fromInt(0, 1), in_r: fromInt(0, 1) },
    });
    expect(snapInit.oscillating).toBe(false);
    expect(snapInit.pinValues['nor_q:out'].bits[0]).toBe(BIT_X);
    expect(snapInit.pinXCauses?.['nor_q:out']).toBe('unknown');

    // 2. Pulse S=1, R=0 -> latches Q=1, Qn=0
    const snapSet = simulateCircuit(circ, proj, seq, {
      externalInputs: { in_s: fromInt(1, 1), in_r: fromInt(0, 1) },
    });
    expect(snapSet.pinValues['nor_q:out'].bits[0]).toBe(BIT_1);
    expect(snapSet.pinValues['nor_qn:out'].bits[0]).toBe(BIT_0);

    // 3. Release S=0, R=0 (HOLD) -> MUST hold Q=1, Qn=0 (not collapse back to X!)
    const snapHold1 = simulateCircuit(circ, proj, seq, {
      externalInputs: { in_s: fromInt(0, 1), in_r: fromInt(0, 1) },
    });
    expect(snapHold1.oscillating).toBe(false);
    expect(snapHold1.pinValues['nor_q:out'].bits[0]).toBe(BIT_1);
    expect(snapHold1.pinValues['nor_qn:out'].bits[0]).toBe(BIT_0);

    // 4. Pulse S=0, R=1 -> resets Q=0, Qn=1, then HOLD S=0, R=0 -> holds Q=0, Qn=1
    simulateCircuit(circ, proj, seq, {
      externalInputs: { in_s: fromInt(0, 1), in_r: fromInt(1, 1) },
    });
    const snapHold0 = simulateCircuit(circ, proj, seq, {
      externalInputs: { in_s: fromInt(0, 1), in_r: fromInt(0, 1) },
    });
    expect(snapHold0.pinValues['nor_q:out'].bits[0]).toBe(BIT_0);
    expect(snapHold0.pinValues['nor_qn:out'].bits[0]).toBe(BIT_1);

    // 5. Manual resetUnknownLoops breaks symmetry on cold S=0, R=0 latch into a valid complementary state
    const freshSeq = createEmptySequentialState();
    freshSeq.resetUnknownLoops = true;
    const snapReset = simulateCircuit(circ, proj, freshSeq, {
      externalInputs: { in_s: fromInt(0, 1), in_r: fromInt(0, 1) },
    });
    const qBit = snapReset.pinValues['nor_q:out'].bits[0];
    const qnBit = snapReset.pinValues['nor_qn:out'].bits[0];
    expect([BIT_0, BIT_1]).toContain(qBit);
    expect([BIT_0, BIT_1]).toContain(qnBit);
    expect(qBit).not.toBe(qnBit);
    // And holds that initialized state on the next tick!
    const snapAfterReset = simulateCircuit(circ, proj, freshSeq, {
      externalInputs: { in_s: fromInt(0, 1), in_r: fromInt(0, 1) },
    });
    expect(snapAfterReset.pinValues['nor_q:out'].bits[0]).toBe(qBit);
    expect(snapAfterReset.pinValues['nor_qn:out'].bits[0]).toBe(qnBit);
  });

  it('auto-resolves uniquely determined gate loops, flags bare NOT ring oscillators, and keeps real floating X', () => {
    // 1. Uniquely determined loops: y1 = y1 ^ y1 (=0), y2 = y2 & ~y2 (=0), y3 = y3 | ~y3 (=1), y4 = MUX(y4, 1, 1) (=1)
    const detCirc: CircuitDocument = {
      id: 'c_det_loops',
      name: 'DetLoops',
      gates: [
        {
          id: 'xor1',
          type: 'XOR',
          x: 0,
          y: 0,
          rotation: 0,
          label: '',
          props: { inputCount: 2, bitWidth: 1 },
        },
        { id: 'not2', type: 'NOT', x: 0, y: 80, rotation: 0, label: '', props: { bitWidth: 1 } },
        {
          id: 'and2',
          type: 'AND',
          x: 100,
          y: 80,
          rotation: 0,
          label: '',
          props: { inputCount: 2, bitWidth: 1 },
        },
        { id: 'not3', type: 'NOT', x: 0, y: 160, rotation: 0, label: '', props: { bitWidth: 1 } },
        {
          id: 'or3',
          type: 'OR',
          x: 100,
          y: 160,
          rotation: 0,
          label: '',
          props: { inputCount: 2, bitWidth: 1 },
        },
        {
          id: 'c1',
          type: 'CONST',
          x: 0,
          y: 240,
          rotation: 0,
          label: '',
          props: { bitWidth: 1, value: '1' },
        },
        {
          id: 'mux4',
          type: 'MUX',
          x: 100,
          y: 240,
          rotation: 0,
          label: '',
          props: { bitWidth: 1, selectBits: 1 },
        },
        // Real floating input: AND(1, unconnected_Z) -> MUST remain X ('unknown')!
        {
          id: 'and_float',
          type: 'AND',
          x: 100,
          y: 340,
          rotation: 0,
          label: '',
          props: { inputCount: 2, bitWidth: 1 },
        },
      ],
      wires: [
        wire('w_x1', 'xor1', 'out', 'xor1', 'in0'),
        wire('w_x2', 'xor1', 'out', 'xor1', 'in1'),
        wire('w_a1', 'and2', 'out', 'not2', 'in0'),
        wire('w_a2', 'and2', 'out', 'and2', 'in0'),
        wire('w_a3', 'not2', 'out', 'and2', 'in1'),
        wire('w_o1', 'or3', 'out', 'not3', 'in0'),
        wire('w_o2', 'or3', 'out', 'or3', 'in0'),
        wire('w_o3', 'not3', 'out', 'or3', 'in1'),
        wire('w_m0', 'c1', 'out', 'mux4', 'd0'),
        wire('w_m1', 'c1', 'out', 'mux4', 'd1'),
        wire('w_ms', 'mux4', 'out', 'mux4', 'sel'),
        wire('w_fl', 'c1', 'out', 'and_float', 'in0'),
      ],
    };
    const detProj = makeProject(detCirc);
    const detSeq = createEmptySequentialState();
    detSeq.resetUnknownLoops = true;
    const detSnap = simulateCircuit(detCirc, detProj, detSeq);
    expect(detSnap.oscillating).toBe(false);
    expect(detSnap.pinValues['xor1:out'].bits[0]).toBe(BIT_0);
    expect(detSnap.pinValues['and2:out'].bits[0]).toBe(BIT_0);
    expect(detSnap.pinValues['or3:out'].bits[0]).toBe(BIT_1);
    expect(detSnap.pinValues['mux4:out'].bits[0]).toBe(BIT_1);
    expect(detSnap.pinXCauses?.['xor1:out']).toBeUndefined();
    expect(detSnap.pinXCauses?.['and2:out']).toBeUndefined();
    expect(detSnap.pinXCauses?.['or3:out']).toBeUndefined();
    expect(detSnap.pinXCauses?.['mux4:out']).toBeUndefined();
    // Genuine floating input stays X ('unknown') even when resetUnknownLoops is true
    expect(detSnap.pinValues['and_float:out'].bits[0]).toBe(BIT_X);
    expect(detSnap.pinXCauses?.['and_float:out']).toBe('unknown');

    // 2. Bare 3-NOT ring oscillator -> classified as 'oscillation', NOT 'unknown'!
    const ringCirc: CircuitDocument = {
      id: 'c_ring3',
      name: 'Ring3',
      gates: [
        { id: 'n1', type: 'NOT', x: 0, y: 0, rotation: 0, label: '', props: { bitWidth: 1 } },
        { id: 'n2', type: 'NOT', x: 100, y: 0, rotation: 0, label: '', props: { bitWidth: 1 } },
        { id: 'n3', type: 'NOT', x: 200, y: 0, rotation: 0, label: '', props: { bitWidth: 1 } },
      ],
      wires: [
        wire('wr1', 'n1', 'out', 'n2', 'in0'),
        wire('wr2', 'n2', 'out', 'n3', 'in0'),
        wire('wr3', 'n3', 'out', 'n1', 'in0'),
      ],
    };
    const ringProj = makeProject(ringCirc);
    const ringSnap = simulateCircuit(ringCirc, ringProj, createEmptySequentialState());
    expect(ringSnap.oscillating).toBe(true);
    expect(ringSnap.wireXCauses?.['wr1']).toBe('oscillation');
    expect(ringSnap.wireXCauses?.['wr2']).toBe('oscillation');
    expect(ringSnap.wireXCauses?.['wr3']).toBe('oscillation');
  });

  it('zero-pads MSBs on narrower active drivers, preserves all-Z on disabled TRIBUF, and truncates wider buses to lower bits', () => {
    // 1. Unit checks for fitValueWidth & resolveValues
    expect(toBinString(fitValueWidth(fromLiteral('0', 1), 4))).toBe('0000');
    expect(toBinString(fitValueWidth(fromLiteral('1', 1), 4))).toBe('0001');
    expect(toBinString(fitValueWidth(fromLiteral('x', 1), 4))).toBe('XXXX');
    expect(toBinString(fitValueWidth(fromLiteral('x', 1), 8))).toBe('XXXXXXXX');
    expect(toBinString(fitValueWidth(fromLiteral('z', 1), 4))).toBe('ZZZZ');
    expect(toBinString(fitValueWidth(fromLiteral('z', 1), 8))).toBe('ZZZZZZZZ');
    expect(toBinString(fitValueWidth(fromInt(0x2a, 8), 4))).toBe('1010');
    expect(toBinString(fitValueWidth(fromLiteral('0bxxxx0101', 8), 4))).toBe('0101');

    // Multi-driver 1-bit TRIBUFs driving a 4-bit / 8-bit net
    expect(toBinString(resolveValues([fromLiteral('0', 1), fromLiteral('z', 1)], 4))).toBe('0000');
    expect(toBinString(resolveValues([fromLiteral('1', 1), fromLiteral('z', 1)], 4))).toBe('0001');
    expect(toBinString(resolveValues([fromLiteral('z', 1), fromLiteral('z', 1)], 4))).toBe('ZZZZ');
    expect(toBinString(resolveValues([fromLiteral('0', 1), fromLiteral('1', 1)], 4))).toBe('XXXX');
    expect(toBinString(resolveValues([fromLiteral('0', 1), fromLiteral('1', 1)], 8))).toBe(
      'XXXXXXXX',
    );

    // 2. End-to-end: 1-bit TOGGLE & 1-bit TRIBUF wired directly to 4-bit SEVEN_SEG
    const circ: CircuitDocument = {
      id: 'c_seg_width',
      name: 'SegWidthMismatch',
      gates: [
        {
          id: 'sw',
          type: 'TOGGLE',
          x: 0,
          y: 0,
          rotation: 0,
          label: 'SW',
          props: { bitWidth: 1, value: '0' },
        },
        {
          id: 'seg1',
          type: 'SEVEN_SEG',
          x: 200,
          y: 0,
          rotation: 0,
          label: 'SEG1',
          props: { bitWidth: 4, segMode: 'hex' },
        },
        {
          id: 'tri_d',
          type: 'TOGGLE',
          x: 0,
          y: 120,
          rotation: 0,
          label: 'D',
          props: { bitWidth: 1, value: '0' },
        },
        {
          id: 'tri_en',
          type: 'TOGGLE',
          x: 0,
          y: 180,
          rotation: 0,
          label: 'EN',
          props: { bitWidth: 1, value: '1' },
        },
        {
          id: 'tri',
          type: 'TRIBUF',
          x: 120,
          y: 120,
          rotation: 0,
          label: 'TRI',
          props: { bitWidth: 1 },
        },
        {
          id: 'seg2',
          type: 'SEVEN_SEG',
          x: 280,
          y: 120,
          rotation: 0,
          label: 'SEG2',
          props: { bitWidth: 4, segMode: 'hex' },
        },
        {
          id: 'wide_c',
          type: 'CONST',
          x: 0,
          y: 260,
          rotation: 0,
          label: 'W8',
          props: { bitWidth: 8, value: '0x2A' },
        },
        {
          id: 'seg3',
          type: 'SEVEN_SEG',
          x: 200,
          y: 260,
          rotation: 0,
          label: 'SEG3',
          props: { bitWidth: 4, segMode: 'hex' },
        },
        {
          id: 'x_c',
          type: 'CONST',
          x: 0,
          y: 360,
          rotation: 0,
          label: 'X1',
          props: { bitWidth: 1, value: 'X' },
        },
        {
          id: 'seg4',
          type: 'SEVEN_SEG',
          x: 200,
          y: 360,
          rotation: 0,
          label: 'SEG2D',
          props: { bitWidth: 8, segMode: 'hex', segDigits: 2 },
        },
      ],
      wires: [
        wire('w_sw', 'sw', 'out', 'seg1', 'in'),
        wire('w_td', 'tri_d', 'out', 'tri', 'in0'),
        wire('w_te', 'tri_en', 'out', 'tri', 'en'),
        wire('w_to', 'tri', 'out', 'seg2', 'in'),
        wire('w_wide', 'wide_c', 'out', 'seg3', 'in'),
        wire('w_x2d', 'x_c', 'out', 'seg4', 'in'),
      ],
    };
    const proj = makeProject(circ);

    // Case A: SW=0, TRIBUF(EN=1, D=0) -> both 4-bit wires resolve to 0000 (dominant BIT_0, NOT Hi-Z!)
    const snap0 = simulateCircuit(circ, proj, createEmptySequentialState());
    expect(toBinString(snap0.wireValues['w_sw'])).toBe('0000');
    expect(dominantState(snap0.wireValues['w_sw'])).toBe(BIT_0);
    expect(toBinString(snap0.wireValues['w_to'])).toBe('0000');
    expect(dominantState(snap0.wireValues['w_to'])).toBe(BIT_0);
    expect(toBinString(snap0.pinDrivenValues!['tri:out'])).toBe('0');
    expect(toUnsignedInt(fitValueWidth(snap0.pinValues['seg3:in'], 4))).toBe(0xa);
    // 1-bit X into 2-digit (8-bit) SEVEN_SEG extends as all-X so both digits show 'E' (not '0E')
    expect(toBinString(snap0.wireValues['w_x2d'])).toBe('XXXXXXXX');
    expect(dominantState(snap0.wireValues['w_x2d'])).toBe(BIT_X);

    // Case B: SW=1, TRIBUF(EN=1, D=1) -> both 4-bit wires resolve to 0001 (dominant BIT_1)
    const snap1 = simulateCircuit(circ, proj, createEmptySequentialState(), {
      runtimeInputs: { sw: { value: '1' }, tri_d: { value: '1' }, tri_en: { value: '1' } },
    });
    expect(toBinString(snap1.wireValues['w_sw'])).toBe('0001');
    expect(dominantState(snap1.wireValues['w_sw'])).toBe(BIT_1);
    expect(toBinString(snap1.wireValues['w_to'])).toBe('0001');
    expect(dominantState(snap1.wireValues['w_to'])).toBe(BIT_1);
    expect(toBinString(snap1.pinDrivenValues!['tri:out'])).toBe('1');

    // Case C: TRIBUF(EN=0) -> 4-bit wire stays ZZZZ (dominant BIT_Z)
    const snapZ = simulateCircuit(circ, proj, createEmptySequentialState(), {
      runtimeInputs: { tri_d: { value: '0' }, tri_en: { value: '0' } },
    });
    expect(toBinString(snapZ.wireValues['w_to'])).toBe('ZZZZ');
    expect(dominantState(snapZ.wireValues['w_to'])).toBe(BIT_Z);
    expect(toBinString(snapZ.pinDrivenValues!['tri:out'])).toBe('Z');
  });

  it('formats fixed-point values accurately across DEC, SIGNED, HEX (including non-multiple-of-4 fracBits), and BIN', () => {
    // 1. Unsigned & signed decimal fixed-point (Q4.4, Q1.7, Q0.16)
    expect(formatValue(fromLiteral('0b00011000', 8), 'dec', 4)).toBe('1.5');
    expect(formatValue(fromLiteral('0b00100000', 8), 'dec', 4)).toBe('2');
    expect(formatValue(fromLiteral('0b11111100', 8), 'signed', 4)).toBe('-0.25');
    expect(formatValue(fromLiteral('0b10000000', 8), 'signed', 7)).toBe('-1');
    expect(formatValue(fromLiteral('0b01111111', 8), 'signed', 7, 7)).toBe('0.9921875');
    // Rounding cap (maxDecPlaces=6) & carry into integer part
    expect(formatValue(fromInt(1, 16), 'dec', 16, 6)).toBe('0.000015');
    expect(formatValue(fromInt(0xffffff, 24), 'dec', 24, 6)).toBe('1');
    // 4-state X/Z handling in decimal fixed-point
    expect(formatValue(makeUniform(BIT_Z, 8), 'dec', 4)).toBe('Z');
    expect(formatValue(fromLiteral('0b0001x000', 8), 'signed', 4)).toBe('X');

    // 2. Binary fixed-point (exact dot placement including 4-state bits)
    expect(formatValue(fromLiteral('0b10110100', 8), 'bin', 4)).toBe('1011.0100');
    expect(formatValue(fromLiteral('0b1010', 4), 'bin', 4)).toBe('0.1010');
    expect(formatValue(fromLiteral('0b10x101z0', 8), 'bin', 4)).toBe('10X1.01Z0');

    // 3. Hex fixed-point (exact left-to-right LSB-zero-padded fractional nibbles for ANY fracBits!)
    expect(formatValue(fromLiteral('0b00101100', 8), 'hex', 2)).toBe('0x0B.0'); // 11.0
    expect(formatValue(fromLiteral('0b00000001', 8), 'hex', 1)).toBe('0x00.8'); // 0.5 = 8/16
    expect(formatValue(fromLiteral('0b00000101', 8), 'hex', 3)).toBe('0x00.A'); // 0.625 = 10/16
    expect(formatValue(fromLiteral('0b00010101', 8), 'hex', 5)).toBe('0x0.A8'); // 21/32 = 0x0.A8
    expect(formatValue(fromLiteral('0b1000', 4), 'hex', 4)).toBe('0x0.8'); // Q0.4 = 0.5
    expect(formatValue(makeUniform(BIT_Z, 4), 'hex', 2)).toBe('0xZ.Z');
    expect(formatValue(makeUniform(BIT_X, 4), 'hex', 2)).toBe('0xX.X');
  });

  it('simulates Master-Slave Transmission-Gate D-FF without false oscillation across all clock edges and gate orders', () => {
    // Reproduces docs/assets/v0.24-r1.1_D_Transmission_Gate.png:
    // D -> T1(~CLK) -> M_in -> INV1 -> M_out -> T3(CLK) -> S_in -> INV3 -> Q
    //                    ^               |                   ^             |
    //                    +-- T2(CLK) <- INV2                 +-- T4(~CLK) <- INV4
    // CLK -> INV_CLK -> ~CLK
    const makeDffCircuit = (reverseSlaveOrder: boolean): CircuitDocument => {
      const slaveGates: GateInstance[] = [
        {
          id: 'inv3',
          type: 'NOT',
          x: 520,
          y: 120,
          rotation: 0,
          label: 'INV3',
          props: { bitWidth: 1 },
        },
        {
          id: 'inv4',
          type: 'NOT',
          x: 520,
          y: 40,
          rotation: 180,
          label: 'INV4',
          props: { bitWidth: 1 },
        },
        {
          id: 't4',
          type: 'TRIBUF',
          x: 440,
          y: 40,
          rotation: 180,
          label: 'T4',
          props: { bitWidth: 1 },
        },
      ];
      if (reverseSlaveOrder) slaveGates.reverse();

      return {
        id: 'c_tg_dff',
        name: 'TG_DFF',
        gates: [
          {
            id: 'in_d',
            type: 'MODULE_IN',
            x: 0,
            y: 120,
            rotation: 0,
            label: 'D',
            props: { bitWidth: 1 },
          },
          {
            id: 'in_clk',
            type: 'MODULE_IN',
            x: 0,
            y: 220,
            rotation: 0,
            label: 'CLK',
            props: { bitWidth: 1 },
          },
          {
            id: 'inv_clk',
            type: 'NOT',
            x: 80,
            y: 220,
            rotation: 0,
            label: 'INV_CLK',
            props: { bitWidth: 1 },
          },
          {
            id: 't1',
            type: 'TRIBUF',
            x: 140,
            y: 120,
            rotation: 0,
            label: 'T1',
            props: { bitWidth: 1 },
          },
          {
            id: 'inv1',
            type: 'NOT',
            x: 260,
            y: 120,
            rotation: 0,
            label: 'INV1',
            props: { bitWidth: 1 },
          },
          {
            id: 'inv2',
            type: 'NOT',
            x: 260,
            y: 40,
            rotation: 180,
            label: 'INV2',
            props: { bitWidth: 1 },
          },
          {
            id: 't2',
            type: 'TRIBUF',
            x: 180,
            y: 40,
            rotation: 180,
            label: 'T2',
            props: { bitWidth: 1 },
          },
          {
            id: 't3',
            type: 'TRIBUF',
            x: 380,
            y: 120,
            rotation: 0,
            label: 'T3',
            props: { bitWidth: 1 },
          },
          ...slaveGates,
          {
            id: 'out_q',
            type: 'MODULE_OUT',
            x: 640,
            y: 120,
            rotation: 0,
            label: 'Q',
            props: { bitWidth: 1 },
          },
        ],
        wires: [
          // Clock & inverted clock
          wire('w_clk_inv', 'in_clk', 'out', 'inv_clk', 'in0'),
          wire('w_clk_t2', 'in_clk', 'out', 't2', 'en'),
          wire('w_clk_t3', 'in_clk', 'out', 't3', 'en'),
          wire('w_nclk_t1', 'inv_clk', 'out', 't1', 'en'),
          wire('w_nclk_t4', 'inv_clk', 'out', 't4', 'en'),
          // Master stage
          wire('w_d_t1', 'in_d', 'out', 't1', 'in0'),
          wire('w_m_in1', 't1', 'out', 'inv1', 'in0'),
          wire('w_m_in2', 't2', 'out', 'inv1', 'in0'),
          wire('w_m_out1', 'inv1', 'out', 't3', 'in0'),
          wire('w_m_out2', 'inv1', 'out', 'inv2', 'in0'),
          wire('w_m_fb', 'inv2', 'out', 't2', 'in0'),
          // Slave stage
          wire('w_s_in1', 't3', 'out', 'inv3', 'in0'),
          wire('w_s_in2', 't4', 'out', 'inv3', 'in0'),
          wire('w_s_q1', 'inv3', 'out', 'out_q', 'in'),
          wire('w_s_q2', 'inv3', 'out', 'inv4', 'in0'),
          wire('w_s_fb', 'inv4', 'out', 't4', 'in0'),
        ],
      };
    };

    for (const reverseSlaveOrder of [false, true]) {
      const circ = makeDffCircuit(reverseSlaveOrder);
      const proj = makeProject(circ);
      const seq = createEmptySequentialState();
      const step = (d: number, clk: number) =>
        simulateCircuit(circ, proj, seq, {
          externalInputs: { in_d: fromInt(d, 1), in_clk: fromInt(clk, 1) },
        });

      // 1. Cold start D=0, CLK=0: Master tracks D=0, Slave is bistable ('unknown'), NEVER 'oscillation'!
      const s0 = step(0, 0);
      expect(s0.oscillating).toBe(false);
      expect(s0.pinValues['inv1:out'].bits[0]).toBe(BIT_1); // M_out = ~D = 1
      expect(s0.pinValues['out_q:in'].bits[0]).toBe(BIT_X);
      expect(s0.pinXCauses?.['out_q:in']).toBe('unknown');
      expect(s0.pinXCauses?.['t3:out']).toBe('unknown');
      expect(s0.pinDrivenValues?.['t3:out']?.bits[0]).toBe(BIT_Z);

      // 2. Rising edge CLK=1 with D=0 -> latches Q=0 cleanly!
      const s1 = step(0, 1);
      expect(s1.oscillating).toBe(false);
      expect(s1.pinValues['out_q:in'].bits[0]).toBe(BIT_0);
      expect(s1.pinDrivenValues?.['t4:out']?.bits[0]).toBe(BIT_Z);

      // 3. Falling edge CLK=0 with D=1 -> Master samples D=1, Slave HOLDS Q=0 without glitch or oscillation!
      const s2 = step(1, 0);
      expect(s2.oscillating).toBe(false);
      expect(s2.pinValues['inv1:out'].bits[0]).toBe(BIT_0); // M_out = ~1 = 0
      expect(s2.pinValues['out_q:in'].bits[0]).toBe(BIT_0); // Q holds 0!
      expect(s2.pinDrivenValues?.['t3:out']?.bits[0]).toBe(BIT_Z);

      // 4. Rising edge CLK=1 with D=1 -> latches Q=1!
      const s3 = step(1, 1);
      expect(s3.oscillating).toBe(false);
      expect(s3.pinValues['out_q:in'].bits[0]).toBe(BIT_1);

      // 5. While CLK=1, changing D to 0 must NOT alter Q (Master holds previous value)
      const s4 = step(0, 1);
      expect(s4.oscillating).toBe(false);
      expect(s4.pinValues['out_q:in'].bits[0]).toBe(BIT_1);

      // 6. Falling edge CLK=0 with D=0 -> Master samples D=0, Slave HOLDS Q=1 cleanly!
      const s5 = step(0, 0);
      expect(s5.oscillating).toBe(false);
      expect(s5.pinValues['out_q:in'].bits[0]).toBe(BIT_1);
      expect(s5.pinDrivenValues?.['t3:out']?.bits[0]).toBe(BIT_Z);

      // 7. Next rising edge CLK=1 -> captures D=0 into Q=0
      const s6 = step(0, 1);
      expect(s6.oscillating).toBe(false);
      expect(s6.pinValues['out_q:in'].bits[0]).toBe(BIT_0);
    }
  });

  it('distinguishes even bistable rings (any gate order) from odd ring oscillators and always renders disabled TRIBUF pin as Hi-Z blue', () => {
    // 1. Even ring (2 NOT + 1 BUF) in reverse gate order -> bistable ('unknown'), NOT oscillating!
    const evenCirc: CircuitDocument = {
      id: 'c_even_ring',
      name: 'EvenRing',
      gates: [
        { id: 'b1', type: 'BUF', x: 200, y: 0, rotation: 0, label: '', props: { bitWidth: 1 } },
        { id: 'n2', type: 'NOT', x: 100, y: 0, rotation: 0, label: '', props: { bitWidth: 1 } },
        { id: 'n1', type: 'NOT', x: 0, y: 0, rotation: 0, label: '', props: { bitWidth: 1 } },
      ],
      wires: [
        wire('we1', 'n1', 'out', 'n2', 'in0'),
        wire('we2', 'n2', 'out', 'b1', 'in0'),
        wire('we3', 'b1', 'out', 'n1', 'in0'),
      ],
    };
    const evenSnap = simulateCircuit(evenCirc, makeProject(evenCirc), createEmptySequentialState());
    expect(evenSnap.oscillating).toBe(false);
    expect(evenSnap.pinValues['n1:out'].bits[0]).toBe(BIT_X);
    expect(evenSnap.pinXCauses?.['n1:out']).toBe('unknown');

    // 2. Odd 5-NOT ring in reverse gate order + disabled TRIBUF (EN=0) attached to the oscillating net!
    const oddWithTri: CircuitDocument = {
      id: 'c_odd5_tri',
      name: 'Odd5WithTri',
      gates: [
        { id: 'n5', type: 'NOT', x: 400, y: 0, rotation: 0, label: '', props: { bitWidth: 1 } },
        { id: 'n4', type: 'NOT', x: 300, y: 0, rotation: 0, label: '', props: { bitWidth: 1 } },
        { id: 'n3', type: 'NOT', x: 200, y: 0, rotation: 0, label: '', props: { bitWidth: 1 } },
        { id: 'n2', type: 'NOT', x: 100, y: 0, rotation: 0, label: '', props: { bitWidth: 1 } },
        { id: 'n1', type: 'NOT', x: 0, y: 0, rotation: 0, label: '', props: { bitWidth: 1 } },
        {
          id: 'c_data',
          type: 'CONST',
          x: 0,
          y: 120,
          rotation: 0,
          label: '',
          props: { bitWidth: 1, value: '1' },
        },
        {
          id: 'c_en',
          type: 'CONST',
          x: 0,
          y: 180,
          rotation: 0,
          label: '',
          props: { bitWidth: 1, value: '0' },
        },
        {
          id: 'tri_off',
          type: 'TRIBUF',
          x: 100,
          y: 120,
          rotation: 0,
          label: 'T_OFF',
          props: { bitWidth: 1 },
        },
      ],
      wires: [
        wire('wo1', 'n1', 'out', 'n2', 'in0'),
        wire('wo2', 'n2', 'out', 'n3', 'in0'),
        wire('wo3', 'n3', 'out', 'n4', 'in0'),
        wire('wo4', 'n4', 'out', 'n5', 'in0'),
        wire('wo5', 'n5', 'out', 'n1', 'in0'),
        wire('wt_d', 'c_data', 'out', 'tri_off', 'in0'),
        wire('wt_e', 'c_en', 'out', 'tri_off', 'en'),
        wire('wt_o', 'tri_off', 'out', 'n1', 'in0'),
      ],
    };
    const oddProj = makeProject(oddWithTri);
    const oddSnap = simulateCircuit(oddWithTri, oddProj, createEmptySequentialState());
    expect(oddSnap.oscillating).toBe(true);
    expect(oddSnap.wireXCauses?.['wo1']).toBe('oscillation');
    expect(oddSnap.wireXCauses?.['wo5']).toBe('oscillation');
    // Disabled TRIBUF (EN=0) connected to an actively oscillating net MUST still display as Hi-Z (Z, no oscillation override!)
    expect(oddSnap.pinDrivenValues?.['tri_off:out']?.bits[0]).toBe(BIT_Z);
    const triGate = oddWithTri.gates.find((g) => g.id === 'tri_off')!;
    const triOutPin = getGatePins(triGate, oddProj).find((p) => p.id === 'out')!;
    const display = resolvePinDisplayState(triOutPin, 'tri_off:out', oddSnap);
    expect(display.isHiZDriver).toBe(true);
    expect(display.val?.bits[0]).toBe(BIT_Z);
    expect(display.xCause).toBeUndefined();
    expect(display.netCause).toBe('oscillation');
  });

  it('simulates TRIINV and active-low EN (~{EN}) on TRIBUF/TRIINV with exact 4-state truth tables and replacement preservation', () => {
    const circ: CircuitDocument = {
      id: 'c_tri_variants',
      name: 'TriVariants',
      gates: [
        {
          id: 'in_a',
          type: 'MODULE_IN',
          x: 0,
          y: 0,
          rotation: 0,
          label: 'a',
          props: { bitWidth: 4 },
        },
        {
          id: 'in_en',
          type: 'MODULE_IN',
          x: 0,
          y: 80,
          rotation: 0,
          label: 'en',
          props: { bitWidth: 1 },
        },
        {
          id: 'tbuf_al',
          type: 'TRIBUF',
          x: 180,
          y: 0,
          rotation: 0,
          label: 'TBUF_AL',
          props: { bitWidth: 4, enActiveLow: true },
        },
        {
          id: 'tinv_ah',
          type: 'TRIINV',
          x: 180,
          y: 80,
          rotation: 0,
          label: 'TINV_AH',
          props: { bitWidth: 4 },
        },
        {
          id: 'tinv_al',
          type: 'TRIINV',
          x: 180,
          y: 160,
          rotation: 0,
          label: 'TINV_AL',
          props: { bitWidth: 4, enActiveLow: true },
        },
        {
          id: 'out_ba',
          type: 'MODULE_OUT',
          x: 340,
          y: 0,
          rotation: 0,
          label: 'y_ba',
          props: { bitWidth: 4 },
        },
        {
          id: 'out_ih',
          type: 'MODULE_OUT',
          x: 340,
          y: 80,
          rotation: 0,
          label: 'y_ih',
          props: { bitWidth: 4 },
        },
        {
          id: 'out_il',
          type: 'MODULE_OUT',
          x: 340,
          y: 160,
          rotation: 0,
          label: 'y_il',
          props: { bitWidth: 4 },
        },
      ],
      wires: [
        wire('w1', 'in_a', 'out', 'tbuf_al', 'in0'),
        wire('w2', 'in_en', 'out', 'tbuf_al', 'en'),
        wire('w3', 'tbuf_al', 'out', 'out_ba', 'in'),
        wire('w4', 'in_a', 'out', 'tinv_ah', 'in0'),
        wire('w5', 'in_en', 'out', 'tinv_ah', 'en'),
        wire('w6', 'tinv_ah', 'out', 'out_ih', 'in'),
        wire('w7', 'in_a', 'out', 'tinv_al', 'in0'),
        wire('w8', 'in_en', 'out', 'tinv_al', 'en'),
        wire('w9', 'tinv_al', 'out', 'out_il', 'in'),
      ],
    };
    const proj = makeProject(circ);

    // Pin names reflect active-low polarity (~{EN}) vs active-high (EN)
    expect(getGatePins(circ.gates[2], proj).find((p) => p.id === 'en')?.name).toBe('~{EN}');
    expect(getGatePins(circ.gates[3], proj).find((p) => p.id === 'en')?.name).toBe('EN');
    expect(getGatePins(circ.gates[4], proj).find((p) => p.id === 'en')?.name).toBe('~{EN}');

    // Swapping TRIBUF <-> TRIINV preserves enActiveLow and bitWidth
    const swapped = buildReplacementGate(circ.gates[2], 'TRIINV', proj);
    expect(swapped.type).toBe('TRIINV');
    expect(swapped.props.bitWidth).toBe(4);
    expect(swapped.props.enActiveLow).toBe(true);

    // EN = 0: active-low variants drive (0xA and ~0xA = 0x5), active-high TRIINV drives ZZZZ
    const s0 = simulateCircuit(circ, proj, createEmptySequentialState(), {
      externalInputs: { in_a: fromInt(0xa, 4), in_en: fromInt(0, 1) },
    });
    expect(toUnsignedInt(s0.pinValues['out_ba:in'])).toBe(0xa);
    expect(toBinString(s0.pinValues['out_ih:in'])).toBe('ZZZZ');
    expect(toUnsignedInt(s0.pinValues['out_il:in'])).toBe(0x5);

    // EN = 1: active-high TRIINV drives ~0xA = 0x5, active-low variants drive ZZZZ
    const s1 = simulateCircuit(circ, proj, createEmptySequentialState(), {
      externalInputs: { in_a: fromInt(0xa, 4), in_en: fromInt(1, 1) },
    });
    expect(toBinString(s1.pinValues['out_ba:in'])).toBe('ZZZZ');
    expect(toUnsignedInt(s1.pinValues['out_ih:in'])).toBe(0x5);
    expect(toBinString(s1.pinValues['out_il:in'])).toBe('ZZZZ');
    // Disabled active-low TRIINV (EN=1) reports own driven value as ZZZZ
    expect(toBinString(s1.pinDrivenValues!['tinv_al:out'])).toBe('ZZZZ');

    // EN = X or Z: all variants drive XXXX
    for (const badEn of [makeUniform(BIT_X, 1), makeUniform(BIT_Z, 1)]) {
      const sx = simulateCircuit(circ, proj, createEmptySequentialState(), {
        externalInputs: { in_a: fromInt(0xa, 4), in_en: badEn },
      });
      expect(toBinString(sx.pinValues['out_ba:in'])).toBe('XXXX');
      expect(toBinString(sx.pinValues['out_ih:in'])).toBe('XXXX');
      expect(toBinString(sx.pinValues['out_il:in'])).toBe('XXXX');
    }
  });
});
