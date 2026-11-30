import { describe, expect, it } from 'vitest';
import {
  buildAutoSymbolPins,
  getDefaultPortSideForGate,
  getGatePins,
  resolveCircuitSymbolPins,
} from '../src/core/catalog';
import { CircuitDocument, GateInstance, ProjectDocument } from '../src/core/types';

function makePort(
  id: string,
  type: 'MODULE_IN' | 'MODULE_OUT',
  x: number,
  y: number,
  rotation: 0 | 90 | 180 | 270 = 0,
  label = id,
): GateInstance {
  return {
    id,
    type,
    x,
    y,
    rotation,
    label,
    props: { bitWidth: 1 },
  };
}

describe('Module Symbol Pin Auto-Ordering & Opposite-Side Rules', () => {
  it('derives default symbol side opposite to the terminal pin side for every rotation', () => {
    // MODULE_IN local terminal is on right
    expect(getDefaultPortSideForGate(makePort('in0', 'MODULE_IN', 0, 0, 0))).toBe('left');
    expect(getDefaultPortSideForGate(makePort('in90', 'MODULE_IN', 0, 0, 90))).toBe('top');
    expect(getDefaultPortSideForGate(makePort('in180', 'MODULE_IN', 0, 0, 180))).toBe('right');
    expect(getDefaultPortSideForGate(makePort('in270', 'MODULE_IN', 0, 0, 270))).toBe('bottom');

    // MODULE_OUT local terminal is on left
    expect(getDefaultPortSideForGate(makePort('out0', 'MODULE_OUT', 0, 0, 0))).toBe('right');
    expect(getDefaultPortSideForGate(makePort('out90', 'MODULE_OUT', 0, 0, 90))).toBe('bottom');
    expect(getDefaultPortSideForGate(makePort('out180', 'MODULE_OUT', 0, 0, 180))).toBe('left');
    expect(getDefaultPortSideForGate(makePort('out270', 'MODULE_OUT', 0, 0, 270))).toBe('top');
  });

  it('orders uncustomized circuit ports by Y ascending, then X ascending when Y is equal', () => {
    const circuit: CircuitDocument = {
      id: 'sub1',
      name: 'SubAuto',
      gates: [
        makePort('p_bot', 'MODULE_IN', 80, 220, 0, 'B'),
        makePort('p_top_right', 'MODULE_IN', 260, 60, 90, 'T2'),
        makePort('p_top_left', 'MODULE_IN', 140, 60, 90, 'T1'),
        makePort('p_mid', 'MODULE_OUT', 360, 140, 0, 'Y'),
      ],
      wires: [],
    };

    const auto = buildAutoSymbolPins(circuit);
    expect(auto.map((p) => p.name)).toEqual(['T1', 'T2', 'Y', 'B']);
    expect(auto.map((p) => p.order)).toEqual([0, 1, 2, 3]);
    expect(auto.map((p) => p.side)).toEqual(['top', 'top', 'right', 'left']);

    // resolveCircuitSymbolPins matches buildAutoSymbolPins when symbolConfig is undefined
    expect(resolveCircuitSymbolPins(circuit)).toEqual(auto);
  });

  it('preserves customized symbolConfig pins and appends newly added ports from maxOrder+1 in XY order', () => {
    const circuit: CircuitDocument = {
      id: 'sub2',
      name: 'SubCustom',
      gates: [
        makePort('in_a', 'MODULE_IN', 80, 80, 0, 'A'),
        makePort('in_b', 'MODULE_IN', 80, 160, 0, 'B'),
        makePort('out_y', 'MODULE_OUT', 320, 120, 0, 'Y'),
        // Newly added ports (not in symbolConfig yet)
        makePort('new_lower', 'MODULE_IN', 80, 260, 0, 'NEW_2'),
        makePort('new_upper_right', 'MODULE_IN', 240, 200, 90, 'NEW_1B'),
        makePort('new_upper_left', 'MODULE_IN', 120, 200, 0, 'NEW_1A'),
      ],
      wires: [],
      symbolConfig: {
        width: 200,
        height: 160,
        pins: [
          // User deliberately swapped B before A and moved Y to bottom, plus a deleted port
          { portGateId: 'in_b', name: 'B', dir: 'in', side: 'left', order: 0, bitWidth: 1 },
          { portGateId: 'in_a', name: 'A', dir: 'in', side: 'left', order: 1, bitWidth: 1 },
          { portGateId: 'out_y', name: 'Y', dir: 'out', side: 'bottom', order: 5, bitWidth: 1 },
          {
            portGateId: 'deleted_pin',
            name: 'OLD',
            dir: 'in',
            side: 'right',
            order: 99,
            bitWidth: 1,
          },
        ],
      },
    };

    const resolved = resolveCircuitSymbolPins(circuit);
    // Deleted pin must be pruned; maxOrder among live saved pins is 5 -> new pins start at 6
    expect(resolved.map((p) => ({ name: p.name, side: p.side, order: p.order }))).toEqual([
      { name: 'B', side: 'left', order: 0 },
      { name: 'A', side: 'left', order: 1 },
      { name: 'Y', side: 'bottom', order: 5 },
      { name: 'NEW_1A', side: 'left', order: 6 },
      { name: 'NEW_1B', side: 'top', order: 7 },
      { name: 'NEW_2', side: 'left', order: 8 },
    ]);

    // Verify SUBCIRCUIT getGatePins positions left-side pins in order: B -> A -> NEW_1A -> NEW_2
    const main: CircuitDocument = {
      id: 'main',
      name: 'Main',
      gates: [
        {
          id: 'u1',
          type: 'SUBCIRCUIT',
          x: 200,
          y: 200,
          rotation: 0,
          label: 'U1',
          props: { subcircuitId: 'sub2' },
        },
      ],
      wires: [],
    };
    const project: ProjectDocument = {
      version: 1,
      name: 'SymPinTest',
      activeCircuitId: 'main',
      circuits: { main, sub2: circuit },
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

    const subPins = getGatePins(main.gates[0], project);
    const leftPins = subPins.filter((p) => p.side === 'left').sort((a, b) => a.y - b.y);
    expect(leftPins.map((p) => p.name)).toEqual(['B', 'A', 'NEW_1A', 'NEW_2']);
    expect(subPins.find((p) => p.name === 'NEW_1B')?.side).toBe('top');
    expect(subPins.find((p) => p.name === 'Y')?.side).toBe('bottom');
  });
});
