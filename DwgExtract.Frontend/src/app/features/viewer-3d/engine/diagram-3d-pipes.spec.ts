import { Mesh, SphereGeometry } from 'three';
import { DiagramSegment2D } from '../../../shared/diagram-3d/diagram-svg.models';
import { filletPath, PipeSegment3, toPath3 } from './diagram-3d-pipe-path';
import { buildPipesGroup, pipeDiameter } from './diagram-3d-pipes';

const line = (x1: number, y1: number, x2: number, y2: number): DiagramSegment2D => ({ type: 'line', from: { x: x1, y: y1 }, to: { x: x2, y: y2 } });
const line3 = (from: [number, number, number], to: [number, number, number]): PipeSegment3 => ({
  type: 'line',
  from: { x: from[0], y: from[1], z: from[2] },
  to: { x: to[0], y: to[1], z: to[2] },
});

describe('diagram-3d-pipes: recorrido', () => {
  it('convierte los puntos a metros a la altura indicada (y del SVG queda como z)', () => {
    expect(toPath3([line(0, 0, 100, 40)], 0.05, 0.45)).toEqual([line3([0, 0.45, 0], [5, 0.45, 2])]);
  });

  it('reemplaza una esquina en ángulo recto por un codo con control en la esquina', () => {
    // 0,0 → 5,0 → 5,5 (en metros, en planta); codo de radio 0.3
    const segments = filletPath(toPath3([line(0, 0, 100, 0), line(100, 0, 100, 100)], 0.05, 0.45), 0.3);
    expect(segments.map((s) => s.type)).toEqual(['line', 'quad', 'line']);
    expect(segments[0].to.x).toBeCloseTo(4.7);
    expect(segments[1]).toMatchObject({ control: { x: 5, y: 0.45, z: 0 } });
    expect(segments[1].to.z).toBeCloseTo(0.3);
    expect(segments[2].to).toEqual({ x: 5, y: 0.45, z: 5 });
  });

  it('también pone codo en un quiebre vertical (bajada a una boquilla)', () => {
    const segments = filletPath([line3([0, 0.45, 0], [2, 0.45, 0]), line3([2, 0.45, 0], [2, 0.2, 0])], 0.1);
    expect(segments.map((s) => s.type)).toEqual(['line', 'quad', 'line']);
    expect(segments[1].to.y).toBeCloseTo(0.35);
  });

  it('el codo no supera la mitad de los tramos vecinos', () => {
    const segments = filletPath(toPath3([line(0, 0, 10, 0), line(10, 0, 10, 100)], 0.05, 0), 5);
    // Tramo de entrada de 0.5 m: radio máximo 0.25
    expect(segments[0].to.x).toBeCloseTo(0.25);
  });

  it('tramos alineados no llevan codo y las curvas de maxGraph se conservan', () => {
    expect(filletPath(toPath3([line(0, 0, 10, 0), line(10, 0, 20, 0)], 1, 0), 0.3).map((s) => s.type)).toEqual(['line', 'line']);
    const quad: DiagramSegment2D = { type: 'quad', from: { x: 0, y: 0 }, control: { x: 20, y: 0 }, to: { x: 20, y: 20 } };
    expect(filletPath(toPath3([quad], 0.1, 0), 0.3)).toEqual([{ type: 'quad', from: { x: 0, y: 0, z: 0 }, control: { x: 2, y: 0, z: 0 }, to: { x: 2, y: 0, z: 2 } }]);
  });

  it('el diámetro sale del grosor de la flecha × k, entre 0.1 y 0.6 m', () => {
    expect(pipeDiameter(1.31, 0.05)).toBe(0.1);
    expect(pipeDiameter(4, 0.05)).toBeCloseTo(0.2);
    expect(pipeDiameter(40, 0.05)).toBe(0.6);
  });
});

describe('diagram-3d-pipes: geometría', () => {
  it('crea un tubo por tubería, con el color de acero para las flechas negras', () => {
    const group = buildPipesGroup(
      [
        { id: 'a', path: toPath3([line(0, 0, 100, 0), line(100, 0, 100, 100)], 0.05, 0.45), color: '#000000', strokeWidth: 2, activeId: null },
        { id: 'b', path: toPath3([line(0, 200, 100, 200)], 0.05, 0.45), color: '#ff0000', strokeWidth: 2, activeId: 'x' },
      ],
      0.05,
    );
    expect(group.children.filter((c) => c.name.startsWith('pipe:')).map((c) => c.userData['pipeId'])).toEqual(['a', 'b']);
    // Los soportes de ambos tubos van juntos en una malla de concreto
    expect(group.children.map((c) => c.name)).toContain('supports:concrete');
  });

  it('agrega una pieza de unión, más gruesa que el tubo, en cada unión', () => {
    const group = buildPipesGroup([], 0.05, [{ point: { x: 100, y: 0 }, strokeWidth: 1, color: '#000000' }]);
    const joint = group.children[0] as Mesh<SphereGeometry>;
    expect(joint.name).toBe('joint:0');
    expect(joint.position.x).toBeCloseTo(5);
    expect(joint.geometry.parameters.radius).toBeGreaterThan(0.05);
  });
});
