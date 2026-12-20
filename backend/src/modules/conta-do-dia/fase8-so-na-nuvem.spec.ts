import { CLOUD_ONLY } from '../../common/cloud-only.decorator';
import { CLOUD_ONLY_MODULES } from '../../edge-manifest';
import { ContaDoDiaController } from './conta-do-dia.controller';
import { ContaDoTrabalhadorController } from './conta-do-trabalhador.controller';

// CONTRATAÇÃO, FRENTE 3, FASE 8 — a conta do dia, o pagamento lançado, o recibo e o vale do turno são só da nuvem (mig 591
// `@cloud-only`), como a convocação (`convocacao/frente3-so-na-nuvem.spec.ts`): o módulo no manifesto do servidor da loja e o
// `@CloudOnly()` em cada controlador.

describe('contratação, fase 8: só na nuvem', () => {
  it('o módulo da conta do dia está na lista dos que não vão ao servidor da loja', () => {
    expect(CLOUD_ONLY_MODULES).toEqual(expect.arrayContaining(['ContaDoDiaModule']));
  });

  it('os dois controladores levam o @CloudOnly()', () => {
    for (const c of [ContaDoDiaController, ContaDoTrabalhadorController]) expect([c.name, Reflect.getMetadata(CLOUD_ONLY, c)]).toEqual([c.name, true]);
  });
});
