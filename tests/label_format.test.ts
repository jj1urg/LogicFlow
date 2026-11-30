import { describe, expect, it } from 'vitest';
import { exportVerilog } from '../src/core/hdl';
import {
  hasOverbarMarkup,
  overbarToIdentString,
  parseOverbarLabel,
  stripOverbarMarkup,
} from '../src/core/labelFormat';
import { CircuitDocument, ProjectDocument } from '../src/core/types';

describe('Overbar Label Markup (~{SIGNAL})', () => {
  it('parses plain labels, full overbars, partial overbars, and multiple segments', () => {
    expect(parseOverbarLabel('')).toEqual([]);
    expect(parseOverbarLabel('CLK')).toEqual([{ text: 'CLK', overbar: false }]);
    expect(parseOverbarLabel('~{RST}')).toEqual([{ text: 'RST', overbar: true }]);
    expect(parseOverbarLabel('WR_~{EN}')).toEqual([
      { text: 'WR_', overbar: false },
      { text: 'EN', overbar: true },
    ]);
    expect(parseOverbarLabel('~{CS}/~{WE}')).toEqual([
      { text: 'CS', overbar: true },
      { text: '/', overbar: false },
      { text: 'WE', overbar: true },
    ]);
    expect(parseOverbarLabel('~{DATA}[8]')).toEqual([
      { text: 'DATA', overbar: true },
      { text: '[8]', overbar: false },
    ]);
    expect(parseOverbarLabel('~{リセット}')).toEqual([{ text: 'リセット', overbar: true }]);
  });

  it('handles edge cases (empty braces, unclosed braces, nested braces) safely', () => {
    expect(parseOverbarLabel('~{}')).toEqual([]);
    expect(parseOverbarLabel('A~{}B')).toEqual([{ text: 'AB', overbar: false }]);
    expect(parseOverbarLabel('~{UNCLOSED')).toEqual([{ text: '~{UNCLOSED', overbar: false }]);
    expect(parseOverbarLabel('PRE_~{UNCLOSED')).toEqual([
      { text: 'PRE_~{UNCLOSED', overbar: false },
    ]);
    expect(parseOverbarLabel('~{A{0}}')).toEqual([{ text: 'A{0}', overbar: true }]);

    expect(hasOverbarMarkup('CLK')).toBe(false);
    expect(hasOverbarMarkup('~{UNCLOSED')).toBe(false);
    expect(hasOverbarMarkup('~{}')).toBe(false);
    expect(hasOverbarMarkup('~{RST}')).toBe(true);
    expect(hasOverbarMarkup('WR_~{EN}')).toBe(true);

    expect(stripOverbarMarkup('~{RST}')).toBe('RST');
    expect(stripOverbarMarkup('WR_~{EN}[4]')).toBe('WR_EN[4]');
  });

  it('converts overbar labels cleanly into active-low identifiers for Verilog export', () => {
    expect(overbarToIdentString('CLK')).toBe('CLK');
    expect(overbarToIdentString('~{RST}')).toBe('RST_n');
    expect(overbarToIdentString('WR_~{EN}')).toBe('WR_EN_n');
    expect(overbarToIdentString('~{CS}_~{WE}')).toBe('CS_n_WE_n');

    const circuit: CircuitDocument = {
      id: 'c_overbar',
      name: 'ActiveLowDemo',
      gates: [
        {
          id: 'p_in',
          type: 'MODULE_IN',
          x: 100,
          y: 100,
          rotation: 0,
          label: '~{RST}',
          props: { bitWidth: 1 },
        },
        {
          id: 'p_out',
          type: 'MODULE_OUT',
          x: 260,
          y: 100,
          rotation: 0,
          label: 'WR_~{EN}',
          props: { bitWidth: 1 },
        },
      ],
      wires: [
        {
          id: 'w1',
          from: { gateId: 'p_in', pinId: 'out' },
          to: { gateId: 'p_out', pinId: 'in' },
          points: [
            { x: 140, y: 100 },
            { x: 220, y: 100 },
          ],
          routeMode: 'grid',
          netLabel: '~{RST}',
        },
      ],
    };
    const project: ProjectDocument = {
      version: 1,
      name: 'OverbarTest',
      activeCircuitId: circuit.id,
      circuits: { [circuit.id]: circuit },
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

    const verilog = exportVerilog(project, circuit.id);
    expect(verilog).toContain('input  wire RST_n');
    expect(verilog).toContain('output wire WR_EN_n');
    expect(verilog).not.toContain('~{');
  });
});
