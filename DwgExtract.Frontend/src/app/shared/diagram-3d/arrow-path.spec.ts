import { applyArrowTip, findArrowTip, parseArrowSegments, parseImportedPath, simplifyPolyline } from './arrow-path';

const svgElement = (markup: string) =>
  new DOMParser().parseFromString(`<svg xmlns="http://www.w3.org/2000/svg">${markup}</svg>`, 'image/svg+xml').documentElement;

describe('arrow-path: tramos exactos de una flecha', () => {
  it('convierte L y Q en rectas y curvas, conservando el punto de control', () => {
    const { segments, unsupported } = parseArrowSegments('M 104.49 633.47 L 104.49 594.7 Q 104.49 574.7 117.35 574.7 L 130.2 574.7');
    expect(unsupported).toEqual([]);
    expect(segments).toEqual([
      { type: 'line', from: { x: 104.49, y: 633.47 }, to: { x: 104.49, y: 594.7 } },
      { type: 'quad', from: { x: 104.49, y: 594.7 }, control: { x: 104.49, y: 574.7 }, to: { x: 117.35, y: 574.7 } },
      { type: 'line', from: { x: 117.35, y: 574.7 }, to: { x: 130.2, y: 574.7 } },
    ]);
  });

  it('lee varias curvas Q seguidas y un M con varios pares (rectas implícitas)', () => {
    const curves = parseArrowSegments('M 0 0 Q 10 0 10 10 Q 10 20 20 20').segments;
    expect(curves.map((s) => s.type)).toEqual(['quad', 'quad']);
    expect(curves[1]).toEqual({ type: 'quad', from: { x: 10, y: 10 }, control: { x: 10, y: 20 }, to: { x: 20, y: 20 } });

    const implicit = parseArrowSegments('M 0,0 5,0 5,5').segments;
    expect(implicit).toEqual([
      { type: 'line', from: { x: 0, y: 0 }, to: { x: 5, y: 0 } },
      { type: 'line', from: { x: 5, y: 0 }, to: { x: 5, y: 5 } },
    ]);
  });

  it('un comando no soportado se dibuja como recta hasta su último punto y se informa', () => {
    const { segments, unsupported } = parseArrowSegments('M 0 0 C 1 1 2 2 3 3');
    expect(unsupported).toEqual(['C']);
    expect(segments).toEqual([{ type: 'line', from: { x: 0, y: 0 }, to: { x: 3, y: 3 } }]);
  });

  it('no confunde el exponente de un número con un comando y descarta tramos de largo cero', () => {
    const { segments, unsupported } = parseArrowSegments('M 0 0 L 1e1 0 L 10 0');
    expect(unsupported).toEqual([]);
    expect(segments).toEqual([{ type: 'line', from: { x: 0, y: 0 }, to: { x: 10, y: 0 } }]);
  });
});

describe('arrow-path: punta de la flecha', () => {
  it('toma la punta del path cerrado que sigue a la línea', () => {
    const root = svgElement(
      '<path d="M 0 0 L 10 0" fill="none"/><path d="M 15.5 0 L 8 3 L 10 0 L 8 -3 Z" fill="#000000"/>',
    );
    expect(findArrowTip(root.children[0])).toEqual({ x: 15.5, y: 0 });
  });

  it('sin cabeza (o con un path abierto después) no hay punta', () => {
    const root = svgElement('<path d="M 0 0 L 10 0" fill="none"/><path d="M 0 0 L 10 0" fill="none"/>');
    expect(findArrowTip(root.children[0])).toBeNull();
    expect(findArrowTip(root.children[1])).toBeNull();
  });

  it('applyArrowTip deja el destino 1.12 × grosor antes de la punta, en la dirección de la línea', () => {
    const result = applyArrowTip([{ x: 0, y: 0 }, { x: 10, y: 0 }], { x: 20, y: 0 }, 2);
    expect(result[result.length - 1].x).toBeCloseTo(22.24);
    expect(result[result.length - 1].y).toBeCloseTo(0);
  });
});

describe('arrow-path: puntos para el diagramador', () => {
  it('parseImportedPath reconoce rectas con esquinas redondeadas', () => {
    const parsed = parseImportedPath('M 0 0 L 0 10 Q 0 20 10 20 L 20 20');
    expect(parsed.rounded).toBe(true);
    expect(parsed.curved).toBe(false);
    expect(parsed.points[0]).toEqual({ x: 0, y: 0 });
    expect(parsed.points[parsed.points.length - 1]).toEqual({ x: 20, y: 20 });
  });

  it('simplifyPolyline quita los puntos colineales', () => {
    expect(simplifyPolyline([{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 5 }], 0.25)).toEqual([
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 5 },
    ]);
  });
});
