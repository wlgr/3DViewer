import type { FlowlineTableRow } from './dwg-process-nodes';

/** Tipo de equipo 3D (figura del catálogo) del que pueden salir líneas de flujo. */
export interface FlowlineOriginType {
  /** Id de la figura 3D (p. ej. "pozo"). */
  figure: string;
  /** Equipos de ese tipo conectados a alguna tubería. */
  count: number;
}

/**
 * Lo que la tabla general de líneas de flujo necesita del visor: los tipos de equipo que hay en la red y las filas
 * (segmento, línea de flujo, equipo) de todo el dibujo para los tipos elegidos.
 */
export interface FlowlineTableSource {
  types: readonly FlowlineOriginType[];
  /** Tipos elegidos al abrir: los de los pozos. */
  defaults: readonly string[];
  /** Tipos que son pozos: si solo se eligen de estos, la columna del equipo se titula "Pozo". */
  wellFigures: readonly string[];
  rows(figures: readonly string[]): FlowlineTableRow[];
}

export type FlowlineColumn = 'segment' | 'flowline' | 'well';
export interface FlowlineSort {
  column: FlowlineColumn;
  direction: 'asc' | 'desc';
}

const collator = new Intl.Collator('es', { numeric: true, sensitivity: 'base' });
/** Columnas con que se desempata, en orden. */
const TIE_BREAK: readonly FlowlineColumn[] = ['segment', 'well', 'flowline'];

/**
 * Filas ordenadas por una columna (orden natural: "LY-9" antes que "LY-10"); los empates se resuelven por las demás
 * columnas, siempre en ascendente, para que el orden sea estable al cambiar de sentido.
 */
export function sortFlowlineRows<T extends Pick<FlowlineTableRow, FlowlineColumn>>(rows: readonly T[], sort: FlowlineSort): T[] {
  const sign = sort.direction === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    const main = collator.compare(a[sort.column], b[sort.column]) * sign;
    if (main !== 0) return main;
    for (const column of TIE_BREAK) {
      const tie = column === sort.column ? 0 : collator.compare(a[column], b[column]);
      if (tie !== 0) return tie;
    }
    return 0;
  });
}

/** Al pulsar un encabezado: la misma columna invierte el sentido; otra columna empieza en ascendente. */
export function nextFlowlineSort(current: FlowlineSort, column: FlowlineColumn): FlowlineSort {
  return current.column === column ? { column, direction: current.direction === 'asc' ? 'desc' : 'asc' } : { column, direction: 'asc' };
}
