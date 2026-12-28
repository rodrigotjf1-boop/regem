import type { Type } from '@nestjs/common';
import type { ModuleRef } from '@nestjs/core';
import { podeAcessar } from '../../auth/permissoes';
import { NIL_UUID } from '../../auth/unidade-atual.decorator';
import { uuidDeChave } from '../../common/id-deterministico';
import { GorjetaService } from '../prazos-pessoas/gorjeta/gorjeta.service';
import { PrazosPessoasAcoesService } from '../prazos-pessoas/prazos-pessoas-acoes.service';
import { PrazosPessoasFeriasService } from '../prazos-pessoas/prazos-pessoas-ferias.service';
import { PrazosPessoasLicencaService } from '../prazos-pessoas/prazos-pessoas-licenca.service';
import { PrazosPessoasRecadoService } from '../prazos-pessoas/prazos-pessoas-recado.service';
import { PrazosPessoasSaidaService } from '../prazos-pessoas/prazos-pessoas-saida.service';
import { prazosDasPessoasDisponivel } from '../prazos-pessoas/prazos-pessoas.comum';
import { PrazosPessoasService } from '../prazos-pessoas/prazos-pessoas.service';
import { DEFINICOES_DOS_PRAZOS, type AcaoDosPrazos, type PedidoDosPrazos } from './mister-acoes-prazos';
import type { EscopoDoMister } from './mister-ferramentas.service';
import { pessoaDoGoverno } from './mister-governo.comum';
import type { MisterPropostasService } from './mister-propostas.service';

// O que os serviços dos prazos das pessoas no Mister usam em comum (fase D5): achar os serviços das telas e falar com eles como a pessoa.

/** Os serviços das telas que os avisos leem. */
export interface LeituraDosPrazos {
  prazos: PrazosPessoasService;
  gorjeta: GorjetaService;
}
/** Os que a conversa e os botões usam: tudo o que se grava passa por eles. */
export interface ServicosDosPrazos extends LeituraDosPrazos {
  acoes: PrazosPessoasAcoesService;
  ferias: PrazosPessoasFeriasService;
  licenca: PrazosPessoasLicencaService;
  saida: PrazosPessoasSaidaService;
  recado: PrazosPessoasRecadoService;
}

/** Achados na hora: o módulo dos prazos é só da nuvem e não entra no do Mister (ERR-321). */
function achar<T extends object>(moduleRef: ModuleRef | undefined, montar: (de: <S>(classe: Type<S>) => S) => T): T | null {
  if (!prazosDasPessoasDisponivel() || !moduleRef) return null;
  try {
    return montar((classe) => moduleRef.get(classe, { strict: false }));
  } catch {
    return null;
  }
}

/** Nulo: desligado aqui, ou sem o módulo. */
export const paraLerOsPrazos = (moduleRef: ModuleRef | undefined): LeituraDosPrazos | null =>
  achar(moduleRef, (de) => ({ prazos: de(PrazosPessoasService), gorjeta: de(GorjetaService) }));
export const servicosDosPrazos = (moduleRef: ModuleRef | undefined): ServicosDosPrazos | null =>
  achar(moduleRef, (de) => ({
    prazos: de(PrazosPessoasService), gorjeta: de(GorjetaService), acoes: de(PrazosPessoasAcoesService), ferias: de(PrazosPessoasFeriasService),
    licenca: de(PrazosPessoasLicencaService), saida: de(PrazosPessoasSaidaService), recado: de(PrazosPessoasRecadoService),
  }));

/** A pessoa como os serviços das telas a veem: o nível e o acesso de agora, e a origem na trilha. */
export const pessoaDosPrazos = pessoaDoGoverno;
/** O presidente, na empresa inteira; a gerência, na loja dela. Sem loja numa empresa de várias, o serviço da tela recusa. */
export const lojaDeQuemPede = (e: EscopoDoMister): string | null => (e.nivel === 'presidente' ? null : e.semLoja ? NIL_UUID : (e.presa ?? null));
/** A MESMA régua das rotas: o presidente, ou o gerente com o Gerenciamento de ponto. */
export const abreOsPrazos = (e: { nivel: string; permissoes?: EscopoDoMister['permissoes'] | null }): boolean =>
  e.nivel === 'presidente' || (e.nivel === 'gerente' && podeAcessar(e.permissoes ?? null, 'ponto_gerencial'));

/**
 * Uma proposta por pessoa, ação e assunto, na chave que `propor_acao` usa: entre o toque e o pedido por escrito, só o último espera resposta.
 * Nulo: o mesmo pedido já foi confirmado e está sendo feito.
 */
export function gravarPedidoDosPrazos(
  propostas: MisterPropostasService, e: EscopoDoMister, acao: AcaoDosPrazos, pedido: PedidoDosPrazos & { unidadeId: string | null },
): Promise<{ id: string; venceEm: string | Date } | null> {
  const { nivel, prazoMin } = DEFINICOES_DOS_PRAZOS[acao];
  return propostas.gravarDaConversa(
    e.tenantId, pedido.unidadeId, uuidDeChave('mister:acao:', e.tenantId, ':', e.colaboradorId, ':', acao, ':', `${pedido.alvo}:${pedido.unidadeId ?? 'empresa'}`), acao, nivel,
    { ...pedido.parametros, colaboradorId: e.colaboradorId, nivel: e.nivel }, prazoMin,
  );
}
