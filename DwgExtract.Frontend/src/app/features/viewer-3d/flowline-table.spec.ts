import { nextFlowlineSort, sortFlowlineRows } from './flowline-table';

const row = (segment: string, flowline: string, well: string) => ({ segment, flowline, well });

describe('sortFlowlineRows', () => {
  const rows = [row('20-2.10', 'LF-LY-10', 'LY-10'), row('20-2.2', 'LF-LY-9', 'LY-9'), row('20-2.2', 'LF-LY-100', 'LY-100'), row('20-2.2', 'LF-CY-3', 'CY-3')];

  it('ordena por la columna elegida con orden natural (9 antes que 10) y desempata por las demás', () => {
    expect(sortFlowlineRows(rows, { column: 'segment', direction: 'asc' }).map((r) => r.well)).toEqual(['CY-3', 'LY-9', 'LY-100', 'LY-10']);
    expect(sortFlowlineRows(rows, { column: 'well', direction: 'asc' }).map((r) => r.well)).toEqual(['CY-3', 'LY-9', 'LY-10', 'LY-100']);
    expect(sortFlowlineRows(rows, { column: 'flowline', direction: 'desc' }).map((r) => r.flowline)).toEqual(['LF-LY-100', 'LF-LY-10', 'LF-LY-9', 'LF-CY-3']);
  });

  it('en descendente los empates siguen en ascendente y no cambia la lista original', () => {
    const copy = [...rows];
    expect(sortFlowlineRows(rows, { column: 'segment', direction: 'desc' }).map((r) => r.well)).toEqual(['LY-10', 'CY-3', 'LY-9', 'LY-100']);
    expect(rows).toEqual(copy);
  });
});

describe('nextFlowlineSort', () => {
  it('la misma columna invierte el sentido; otra empieza en ascendente', () => {
    expect(nextFlowlineSort({ column: 'segment', direction: 'asc' }, 'segment')).toEqual({ column: 'segment', direction: 'desc' });
    expect(nextFlowlineSort({ column: 'segment', direction: 'desc' }, 'well')).toEqual({ column: 'well', direction: 'asc' });
  });
});
