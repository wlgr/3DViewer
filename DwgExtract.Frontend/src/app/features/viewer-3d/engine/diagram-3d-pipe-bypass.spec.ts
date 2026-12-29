import type { Size3 } from './diagram-3d-layout';
import { BypassObstacle, bypassEquipment, detour } from './diagram-3d-pipe-bypass';
import { polyline } from './diagram-3d-pipe-path';
import type { RoutedPipe } from './diagram-3d-pipe-routing';

const v = (x: number, z: number, y = 0.5): Size3 => ({ x, y, z });
const obstacle = (id: string, minX: number, maxX: number, minZ: number, maxZ: number, bottom = 0, top = 2): BypassObstacle => ({
  id,
  box: { minX, maxX, minZ, maxZ },
  bottom,
  top,
});
const routed = (id: string, ...points: Size3[]): RoutedPipe => ({
  id,
  path: polyline(points),
  color: '#ff0000',
  strokeWidth: 4,
  activeId: null,
  ends: { start: null, end: null },
});
const context = (connected: Record<string, string[]> = {}) => ({
  diameterOf: () => 0.2,
  connectedOf: (id: string) => new Set(connected[id] ?? []),
});
const pointsOf = (pipe: RoutedPipe): Size3[] => [pipe.path[0].from, ...pipe.path.map((s) => s.to)];
/** Ningún punto del recorrido (muestreado) cae dentro de la caja. */
const avoids = (pipe: RoutedPipe, o: BypassObstacle) =>
  pipe.path.every((s) =>
    Array.from({ length: 51 }, (_, i) => i / 50).every((t) => {
      const x = s.from.x + (s.to.x - s.from.x) * t;
      const z = s.from.z + (s.to.z - s.from.z) * t;
      return !(x > o.box.minX && x < o.box.maxX && z > o.box.minZ && z < o.box.maxZ);
    }),
  );

describe('bypassEquipment', () => {
  it('rodea en U, por el costado más cercano, el equipo que la tubería atraviesa sin llegar a él', () => {
    const well = obstacle('W', 4, 6, -0.5, 1.5);
    const { pipes, bypassed } = bypassEquipment([routed('P', v(0, 0), v(10, 0))], [well], context());
    expect(bypassed).toBe(1);
    const points = pointsOf(pipes[0]);
    expect(points[0]).toEqual(v(0, 0));
    expect(points[points.length - 1]).toEqual(v(10, 0));
    // La tubería pasa más cerca del borde minZ: rodea por ahí, separada del modelo
    const lowest = Math.min(...points.map((p) => p.z));
    expect(lowest).toBeLessThan(-0.5 - 0.1);
    expect(Math.max(...points.map((p) => p.z))).toBe(0);
    expect(points.every((p) => p.y === 0.5)).toBe(true);
    expect(avoids(pipes[0], well)).toBe(true);
  });

  it('no rodea el equipo al que llega la tubería', () => {
    const input = [routed('P', v(0, 0), v(10, 0))];
    const { pipes, bypassed } = bypassEquipment(input, [obstacle('W', 4, 6, -1, 1)], context({ P: ['W'] }));
    expect(bypassed).toBe(0);
    expect(pipes[0]).toBe(input[0]);
  });

  it('deja recta la tubería que pasa cerca sin tocar el modelo', () => {
    const input = [routed('P', v(0, 0), v(10, 0))];
    expect(bypassEquipment(input, [obstacle('W', 4, 6, 0.3, 2)], context()).bypassed).toBe(0);
  });

  it('no rodea un equipo elevado: la tubería pasa por debajo', () => {
    const input = [routed('P', v(0, 0), v(10, 0))];
    expect(bypassEquipment(input, [obstacle('W', 4, 6, -1, 1, 1.5, 3)], context()).bypassed).toBe(0);
  });

  it('deja como está el tramo que empieza o termina junto al equipo', () => {
    const input = [routed('P', v(0, 0), v(5, 0))];
    expect(bypassEquipment(input, [obstacle('W', 4, 6, -1, 1)], context()).bypassed).toBe(0);
  });

  it('rodea por el costado en x un tramo que avanza en z', () => {
    const well = obstacle('W', -0.2, 2, 4, 6);
    const pipes = bypassEquipment([routed('P', v(0, 0), v(0, 10))], [well], context()).pipes;
    const points = pointsOf(pipes[0]);
    expect(Math.min(...points.map((p) => p.x))).toBeLessThan(-0.2);
    expect(avoids(pipes[0], well)).toBe(true);
  });
});

describe('detour', () => {
  it('rodea dos equipos seguidos en el orden en que los encuentra', () => {
    const a = obstacle('A', 2, 3, -1, 0.5);
    const b = obstacle('B', 6, 7, -0.5, 1);
    const points = detour(v(0, 0), v(10, 0), [b, a], 0.2, 0.1);
    // A se rodea por arriba (maxZ más cerca) y B por abajo (minZ más cerca)
    expect(points.map((p) => Math.sign(Math.round(p.z * 10)))).toEqual([0, 0, 1, 1, 0, 0, -1, -1, 0, 0]);
    expect(points[points.length - 1]).toEqual(v(10, 0));
  });
});
