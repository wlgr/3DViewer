import { DiagramPosition3d, GROUND_POSITION_3D } from './diagram-svg.models';
import { baseRejection, createsCycle, describePosition3d, lowerRejection, Position3dNode, position3dAttributes, rotation3dAttributes, validatePositions3d } from './diagram-position-3d';

function node(id: string, position3d: DiagramPosition3d = GROUND_POSITION_3D, isEquipment = true): Position3dNode {
  return { id, label: id.toUpperCase(), isEquipment, position3d };
}

const onTop = (baseId: string | null, elevation = 0): DiagramPosition3d => ({ mode: 'on-top', baseId, elevation });

describe('diagram-position-3d: base válida', () => {
  it('detecta ciclos directos e indirectos', () => {
    const nodes = new Map([node('a', onTop('b')), node('b', onTop('c')), node('c')].map((n) => [n.id, n]));
    expect(createsCycle('c', 'a', nodes)).toBe(true);
    expect(createsCycle('c', 'b', nodes)).toBe(true);
    expect(createsCycle('d', 'a', nodes)).toBe(false);
  });

  it('no se cuelga con un ciclo ya existente que no lo incluye', () => {
    const nodes = new Map([node('a', onTop('b')), node('b', onTop('a'))].map((n) => [n.id, n]));
    expect(createsCycle('c', 'a', nodes)).toBe(false);
  });

  it('rechaza el mismo equipo, bases que no son equipos o que no existen, y ciclos', () => {
    const nodes = new Map([node('a', onTop('b')), node('b'), node('caja', GROUND_POSITION_3D, false)].map((n) => [n.id, n]));
    expect(baseRejection('a', 'a', nodes)).toContain('sí mismo');
    expect(baseRejection('a', 'caja', nodes)).toContain('Solo se puede');
    expect(baseRejection('a', 'x', nodes)).toContain('ya no está');
    expect(baseRejection('b', 'a', nodes)).toContain('"A"');
    expect(baseRejection('a', 'b', nodes)).toBeNull();
  });
});

describe('diagram-position-3d: validación del diagrama', () => {
  it('avisa base faltante, base borrada, ciclo y elevado sin altura', () => {
    const issues = validatePositions3d([
      node('a', onTop(null)),
      node('b', onTop('borrado')),
      node('c', onTop('d')),
      node('d', onTop('c')),
      node('e', { mode: 'elevated', baseId: null, elevation: 0 }),
      node('f', onTop('g', 0.5)),
      node('g', { mode: 'elevated', baseId: null, elevation: 2 }),
    ]);
    expect(issues.map((issue) => issue.id)).toEqual(['a', 'b', 'c', 'd', 'e']);
  });
});

describe('diagram-position-3d: atributos y descripción', () => {
  it('escribe solo lo necesario y nada para "En el suelo"', () => {
    expect(position3dAttributes(GROUND_POSITION_3D)).toEqual({});
    expect(position3dAttributes(undefined)).toEqual({});
    expect(position3dAttributes(onTop('b', 0.5))).toEqual({ posicion3d: 'on-top', posicion3dBaseId: 'b', elevacion3d: '0.5' });
    expect(position3dAttributes(onTop('b'))).toEqual({ posicion3d: 'on-top', posicion3dBaseId: 'b' });
    expect(position3dAttributes({ mode: 'elevated', baseId: null, elevation: 2.5 })).toEqual({ posicion3d: 'elevated', elevacion3d: '2.5' });
    // Sobre plataforma con un equipo en el nivel inferior del skid: se guarda para volver a armarlo al importar
    expect(position3dAttributes({ mode: 'elevated', baseId: 'p1', elevation: 2.35 })).toEqual({ posicion3d: 'elevated', posicion3dBaseId: 'p1', elevacion3d: '2.35' });
  });

  it('describe la posición con el nombre de la base', () => {
    const labelOf = (id: string) => (id === 'b' ? '48-TK-144' : null);
    expect(describePosition3d(undefined, labelOf)).toBe('En el suelo');
    expect(describePosition3d(onTop('b', 0.5), labelOf)).toBe('Sobre 48-TK-144 (+0.5 m)');
    expect(describePosition3d(onTop('x'), labelOf)).toBe('Sobre otro equipo (sin base)');
    expect(describePosition3d({ mode: 'elevated', baseId: null, elevation: 2.5 }, labelOf)).toBe('Sobre plataforma a 2.5 m');
  });
});

describe('diagram-position-3d: giro manual', () => {
  it('guarda el ángulo y nada para el giro automático', () => {
    expect(rotation3dAttributes(90)).toEqual({ rotacion3d: '90' });
    expect(rotation3dAttributes(0)).toEqual({ rotacion3d: '0' });
    expect(rotation3dAttributes(undefined)).toEqual({});
  });
});

describe('diagram-position-3d: skid compartido (nivel inferior)', () => {
  const platform = (baseId: string | null): DiagramPosition3d => ({ mode: 'elevated', baseId, elevation: 2.35 });

  it('el equipo de abajo tiene que ser otro equipo, en el suelo y sin otra plataforma encima', () => {
    const nodes = new Map(
      [node('arriba', platform('abajo')), node('abajo'), node('otro', platform(null)), node('apilado', onTop('abajo')), node('caja', GROUND_POSITION_3D, false)].map((n) => [n.id, n]),
    );
    expect(lowerRejection('arriba', 'arriba', nodes)).toContain('sí mismo');
    expect(lowerRejection('arriba', 'no-existe', nodes)).toContain('ya no está');
    expect(lowerRejection('arriba', 'caja', nodes)).toContain('solo puede ir un equipo');
    expect(lowerRejection('arriba', 'apilado', nodes)).toContain('no está en el suelo');
    expect(lowerRejection('otro', 'abajo', nodes)).toContain('ya está bajo la plataforma de "ARRIBA"');
    expect(lowerRejection('arriba', 'abajo', nodes)).toBeNull();
  });

  it('la validación avisa un nivel inferior inválido y lo describe', () => {
    const issues = validatePositions3d([node('a', platform('b')), node('b', platform(null)), node('c', platform('d')), node('d')]);
    expect(issues.map((issue) => issue.id)).toEqual(['a']);
    expect(describePosition3d(platform('d'), (id) => (id === 'd' ? '48-P-142A' : null))).toBe('Sobre plataforma a 2.35 m, sobre 48-P-142A');
  });
});
