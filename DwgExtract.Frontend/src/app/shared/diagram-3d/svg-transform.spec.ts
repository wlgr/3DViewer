import { applyMatrix, elementMatrix, parseTransform } from './svg-transform';

describe('svg-transform', () => {
  it('sin transform es la identidad', () => {
    expect(applyMatrix(parseTransform(null), { x: 3, y: 4 })).toEqual({ x: 3, y: 4 });
  });

  it('translate y scale encadenados se aplican de derecha a izquierda', () => {
    // translate(10,0) scale(2): primero escala, luego traslada
    expect(applyMatrix(parseTransform('translate(10, 0) scale(2)'), { x: 1, y: 1 })).toEqual({ x: 12, y: 2 });
  });

  it('rotate alrededor de un punto', () => {
    const p = applyMatrix(parseTransform('rotate(90, 10, 10)'), { x: 20, y: 10 });
    expect(p.x).toBeCloseTo(10);
    expect(p.y).toBeCloseTo(20);
  });

  it('matrix se usa tal cual', () => {
    expect(applyMatrix(parseTransform('matrix(1 0 0 1 5 -5)'), { x: 0, y: 0 })).toEqual({ x: 5, y: -5 });
  });

  it('acumula las transformaciones de los grupos que contienen al elemento', () => {
    const doc = new DOMParser().parseFromString(
      '<svg xmlns="http://www.w3.org/2000/svg"><g transform="translate(100,0)"><g transform="translate(0.5,0.5)"><path id="p" d="M 0 0"/></g></g></svg>',
      'image/svg+xml',
    );
    const path = doc.getElementsByTagName('path')[0];
    expect(applyMatrix(elementMatrix(path), { x: 1, y: 1 })).toEqual({ x: 101.5, y: 1.5 });
  });
});
