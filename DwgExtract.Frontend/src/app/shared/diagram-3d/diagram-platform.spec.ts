import { platformByName, recommendedPlatform } from './diagram-platform';

describe('diagram-platform: plataforma por equipo', () => {
  it('bombas y equipos pequeños van en el skid; tanques y recipientes en la torre', () => {
    expect(['bomba', 'bomba1', 'valvula circular', 'toma-muestra'].map(platformByName)).toEqual(['skid', 'skid', 'skid', 'skid']);
    expect(['tanque', 'tanque3', 'vasija', 'clarificador', 'intercambiadorCalor', 'tratador'].map(platformByName)).toEqual(['tower', 'tower', 'tower', 'tower', 'tower', 'tower']);
    expect(platformByName('pozo')).toBeNull();
  });

  it('recomienda la altura de su plataforma; sin pista, las dos', () => {
    expect(recommendedPlatform('bomba1')).toEqual({ height: 2.35, text: 'Recomendado: 2.35 m (skid de bomba)' });
    expect(recommendedPlatform('tanque')).toEqual({ height: 3.6, text: 'Recomendado: 3.6 m (torre de soporte)' });
    expect(recommendedPlatform('pozo').text).toContain('2.35 m (skid');
    expect(recommendedPlatform('pozo').text).toContain('3.6 m (torre');
  });
});
