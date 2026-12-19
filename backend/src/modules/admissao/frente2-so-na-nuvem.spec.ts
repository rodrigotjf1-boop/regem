import { CLOUD_ONLY } from '../../common/cloud-only.decorator';
import { CLOUD_ONLY_MODULES } from '../../edge-manifest';
import { AdmissaoController } from './admissao.controller';
import { AdmissaoPublicoController } from './admissao-publico.controller';
import { ContratoController } from '../contrato/contrato.controller';
import { EsocialConsoleController } from '../esocial/esocial-console.controller';
import { EsocialAjustesController, EsocialDaAdmissaoController } from '../esocial/esocial.controller';

// CONTRATAÇÃO, FRENTE 2 — tudo da admissão, do contrato e do eSocial é só da nuvem (migs 583, 584 e 585 `@cloud-only`; da
// 582 só a marca "menor de 18" e a "admissão pendente" descem à loja, pela `colaborador_regra_trabalho`). O manifesto do
// servidor da loja é o contrato (`edge-manifest.ts`): módulo novo entra nele, e cada controlador leva o `@CloudOnly()`
// (a defesa em runtime). Sem esta conferência, o módulo nasceu fora da lista e ninguém viu.

describe('contratação, frente 2: só na nuvem', () => {
  it('os três módulos estão na lista dos que não vão ao servidor da loja', () => {
    expect(CLOUD_ONLY_MODULES).toEqual(expect.arrayContaining(['AdmissaoModule', 'ContratoModule', 'EsocialModule']));
  });

  it('todo controlador da frente leva o @CloudOnly()', () => {
    for (const c of [
      AdmissaoController,
      AdmissaoPublicoController,
      ContratoController,
      EsocialDaAdmissaoController,
      EsocialAjustesController,
      EsocialConsoleController,
    ])
      expect([c.name, Reflect.getMetadata(CLOUD_ONLY, c)]).toEqual([c.name, true]);
  });
});
