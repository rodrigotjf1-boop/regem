import type { NivelDoMister } from '../mister-agente.regras';
import { areasDe, SO_DO_PRESIDENTE, type Area } from '../mister-areas';
import { ALIMENTOS } from './area-alimentos';
import { COMPRAS } from './area-compras';
import { CONTABILIDADE } from './area-contabilidade';
import { CUSTOS } from './area-custos';
import { DELIVERY } from './area-delivery';
import { ESTOQUE } from './area-estoque';
import { FINANCEIRO } from './area-financeiro';
import { FISCAL } from './area-fiscal';
import { JURIDICO } from './area-juridico';
import { LICENCAS } from './area-licencas';
import { MANUTENCAO } from './area-manutencao';
import { MARKETING } from './area-marketing';
import { PESSOAS } from './area-pessoas';
import { REPUTACAO } from './area-reputacao';
import { SALAO } from './area-salao';
import { TECNOLOGIA } from './area-tecnologia';
import { VENDAS } from './area-vendas';
import type { LeitorDaArea } from './quadro.comum';

// Um leitor por área, na ordem de `AREAS`. Área nova sem leitor não compila. A peça que assume uma área troca só a linha dela aqui.

const DA_AREA: Record<Area, LeitorDaArea> = {
  Estoque: ESTOQUE,
  Compras: COMPRAS,
  Financeiro: FINANCEIRO,
  'Vendas e cardápio': VENDAS,
  'Delivery e aplicativos': DELIVERY,
  Marketing: MARKETING,
  'Reputação e clientes': REPUTACAO,
  Pessoas: PESSOAS,
  Contabilidade: CONTABILIDADE,
  Fiscal: FISCAL,
  Jurídico: JURIDICO,
  'Licenças e vistorias': LICENCAS,
  'Segurança dos alimentos': ALIMENTOS,
  Manutenção: MANUTENCAO,
  'Custos e taxas': CUSTOS,
  'Tecnologia e dados': TECNOLOGIA,
  'Salão e direitos do cliente': SALAO,
};

export { SO_DO_PRESIDENTE };

/** Os leitores desta pessoa: as 17 do presidente, as 11 do gerente. */
export const leitoresDe = (nivel: NivelDoMister): LeitorDaArea[] => areasDe(nivel).map((a) => DA_AREA[a]);
