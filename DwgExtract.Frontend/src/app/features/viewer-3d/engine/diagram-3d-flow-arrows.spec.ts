import { FLOW_ARROW_SPACING, placeFlowArrows } from './diagram-3d-flow-arrows';
import { polyline } from './diagram-3d-pipe-path';

describe('placeFlowArrows', () => {
  const v = (x: number, y: number, z: number) => ({ x, y, z });

  it('pone flechas cada cierto largo en los tramos rectos, apuntando hacia donde va el fluido (también tras un codo)', () => {
    // Recorrido en L: 13 m en x y luego 6 m en z; el fluido va del final al inicio
    const placements = placeFlowArrows([{ path: polyline([v(0, 0.5, 0), v(2 * FLOW_ARROW_SPACING + 1, 0.5, 0), v(13, 0.5, 6)]), forward: false, sure: true, radius: 0.1 }]);
    expect(placements.length).toBe(3);
    expect(placements.slice(0, 2).every((p) => p.direction.x === -1 && p.center.z === 0)).toBe(true);
    expect(placements[2].direction).toEqual({ x: -0, y: -0, z: -1 });
    expect(placements.every((p) => p.sure && p.radius > 0.1)).toBe(true);
  });

  it('no pone flechas en tramos verticales ni en tramos demasiado cortos', () => {
    const placements = placeFlowArrows([{ path: polyline([v(0, 0.5, 0), v(0, 3, 0), v(0.5, 3, 0)]), forward: true, sure: false, radius: 0.1 }]);
    expect(placements).toEqual([]);
  });
});
