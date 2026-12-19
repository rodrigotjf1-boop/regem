import { CLOUD_ONLY } from '../../common/cloud-only.decorator';
import { CLOUD_ONLY_MODULES } from '../../edge-manifest';
import { ConvocacaoController } from './convocacao.controller';
import { OfertaController } from './oferta.controller';
import { TrabalhadorPublicoController } from './trabalhador-publico.controller';

// CONTRATAÇÃO, FRENTE 3 — o turno oferecido, os avisos, os links da página do trabalhador e a convocação são só da nuvem (mig
// 590 `@cloud-only`); da 589 só as contagens (`turno_oferecido`) descem à loja, para a Escala do servidor da loja mostrar. O
// manifesto do servidor da loja é o contrato (`edge-manifest.ts`): o módulo entra nele, e cada controlador leva o
// `@CloudOnly()` (a defesa em runtime), como na frente 2 (`admissao/frente2-so-na-nuvem.spec.ts`).

describe('contratação, frente 3: só na nuvem', () => {
  it('o módulo da convocação está na lista dos que não vão ao servidor da loja', () => {
    expect(CLOUD_ONLY_MODULES).toEqual(expect.arrayContaining(['ConvocacaoModule']));
  });

  it('todo controlador da frente leva o @CloudOnly()', () => {
    for (const c of [OfertaController, ConvocacaoController, TrabalhadorPublicoController])
      expect([c.name, Reflect.getMetadata(CLOUD_ONLY, c)]).toEqual([c.name, true]);
  });
});
