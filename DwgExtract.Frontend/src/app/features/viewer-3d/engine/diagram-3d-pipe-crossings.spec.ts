import { PipeCrossing } from '../../../shared/diagram-3d/diagram-pipe-network';
import { resolveCrossings } from './diagram-3d-pipe-crossings';
import { PipeSegment3 } from './diagram-3d-pipe-path';
import { RoutedPipe } from './diagram-3d-pipe-routing';

const H = 0.45;
const pipe = (id: string, from: [number, number], to: [number, number], strokeWidth = 4): RoutedPipe => ({
  id,
  path: [{ type: 'line', from: { x: from[0], y: H, z: from[1] }, to: { x: to[0], y: H, z: to[1] } }],
  color: '#ff0000',
  strokeWidth,
  activeId: null,
  ends: { start: 'free', end: 'free' },
});
const crossing = (x: number, z: number, runIds: [string, string], brokenRunId: string | null = null): PipeCrossing => ({
  id: `x-${x}-${z}`,
  point: { x, y: z },
  runIds,
  brokenRunId,
});
/** pxToMeters = 1 y diámetro = 0.05 × grosor: un tubo de grosor 4 mide 0.2 m. */
const context = (metersPerStroke = 0.05) => ({ pxToMeters: 1, diameterOf: (strokeWidth: number) => strokeWidth * metersPerStroke });
const points = (path: PipeSegment3[]) => [path[0].from, ...path.map((s) => s.to)].map((p) => [+p.x.toFixed(3), +p.y.toFixed(3), +p.z.toFixed(3)]);

describe('diagram-3d-pipe-crossings', () => {
  it('la tubería baja con rampas a 45°, pasa bajo la otra con holgura y vuelve a su altura', () => {
    const result = resolveCrossings([pipe('a', [0, 0], [10, 0]), pipe('b', [5, -5], [5, 5])], [crossing(5, 0, ['a', 'b'])], context());
    // Radios 0.1 + 0.1 + holgura 0.05 = 0.25 por debajo del eje de la otra
    expect(points(result.pipes[0].path)).toEqual([
      [0, H, 0],
      [4.5, H, 0],
      [4.75, 0.2, 0],
      [5.25, 0.2, 0],
      [5.5, H, 0],
      [10, H, 0],
    ]);
    expect(result.pipes[1]).toEqual(pipe('b', [5, -5], [5, 5]));
    expect(result.resolved).toBe(1);
  });

  it('se desvía la línea que el dibujo deja cortada en el cruce', () => {
    const result = resolveCrossings([pipe('a', [0, 0], [10, 0]), pipe('b', [5, -5], [5, 5])], [crossing(5, 0, ['a', 'b'], 'b')], context());
    expect(result.pipes[0].path.length).toBe(1);
    expect(result.pipes[1].path.length).toBe(5);
  });

  it('la línea cortada llega en dos tramos que terminan en el cruce: se desvía igual', () => {
    const broken = pipe('b', [5, -5], [5, 0]);
    broken.path.push({ type: 'line', from: { x: 5, y: H, z: 0 }, to: { x: 5, y: H, z: 5 } });
    const result = resolveCrossings([pipe('a', [0, 0], [10, 0]), broken], [crossing(5, 0, ['a', 'b'], 'b')], context());
    expect(points(result.pipes[1].path)).toEqual([
      [5, H, -5],
      [5, H, -0.5],
      [5, 0.2, -0.25],
      [5, 0.2, 0.25],
      [5, H, 0.5],
      [5, H, 5],
    ]);
  });

  it('la altura de la otra se toma donde pasa por el cruce, no en un tramo alineado lejos de él', () => {
    // La otra sale de una boquilla a 0.6 m sobre la misma recta del cruce, 5 m antes
    const other = pipe('b', [5, -5], [5, 5]);
    other.path.unshift({ type: 'line', from: { x: 5, y: 0.6, z: -6 }, to: { x: 5, y: 0.6, z: -5.5 } }, { type: 'line', from: { x: 5, y: 0.6, z: -5.5 }, to: { x: 5, y: H, z: -5 } });
    const result = resolveCrossings([pipe('a', [0, 0], [10, 0]), other], [crossing(5, 0, ['a', 'b'])], context());
    expect(Math.min(...result.pipes[0].path.map((s) => s.to.y))).toBeCloseTo(0.2, 6);
  });

  it('sin hueco en el dibujo, se desvía la más delgada', () => {
    const result = resolveCrossings([pipe('a', [0, 0], [10, 0], 6), pipe('b', [5, -5], [5, 5], 4)], [crossing(5, 0, ['a', 'b'])], context());
    expect(result.pipes[0].path.length).toBe(1);
    expect(result.pipes[1].path.length).toBe(5);
  });

  it('si por debajo tocaría el suelo, pasa por encima', () => {
    // Tubos de 0.4 m: por debajo quedaría a 0.45 − 0.45 = 0 m de eje
    const result = resolveCrossings([pipe('a', [0, 0], [10, 0]), pipe('b', [5, -5], [5, 5])], [crossing(5, 0, ['a', 'b'])], context(0.1));
    expect(Math.max(...result.pipes[0].path.map((s) => s.to.y))).toBeCloseTo(0.9, 6);
  });

  it('si no cabe en el tramo recto (cerca de su extremo), se desvía la otra', () => {
    const result = resolveCrossings([pipe('a', [0, 0], [1, 0]), pipe('b', [0.3, -5], [0.3, 5])], [crossing(0.3, 0, ['a', 'b'])], context());
    expect(result.pipes[0].path.length).toBe(1);
    expect(result.pipes[1].path.length).toBe(5);
  });

  it('dos cruces seguidos en el mismo tramo comparten un solo desvío', () => {
    const result = resolveCrossings(
      [pipe('a', [0, 0], [10, 0]), pipe('b', [5, -5], [5, 5]), pipe('c', [5.3, -5], [5.3, 5])],
      [crossing(5, 0, ['a', 'b']), crossing(5.3, 0, ['a', 'c'])],
      context(),
    );
    expect(points(result.pipes[0].path)).toEqual([
      [0, H, 0],
      [4.5, H, 0],
      [4.75, 0.2, 0],
      [5.55, 0.2, 0],
      [5.8, H, 0],
      [10, H, 0],
    ]);
    expect(result.resolved).toBe(2);
  });

  it('no van soportes junto al desvío', () => {
    const result = resolveCrossings([pipe('a', [0, 0], [10, 0]), pipe('b', [5, -5], [5, 5])], [crossing(5, 0, ['a', 'b'])], context());
    expect(result.blocked(5, 0)).toBe(true);
    expect(result.blocked(5, 0.2)).toBe(true);
    expect(result.blocked(2, 0)).toBe(false);
  });
});
