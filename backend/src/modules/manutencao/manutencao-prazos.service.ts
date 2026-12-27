import { Injectable, Optional } from '@nestjs/common';
import { type LugarDaLoja, NOME_DA_UF, type Regra, regraDoLugar, type SemRegra } from '../vencimento-regras/vencimento-regras';
import { VencimentoRegrasService } from '../vencimento-regras/vencimento-regras.service';
import { mesmoPrazo, type OrigemDoPrazo, type Prazo, prazoValido, type UnidadeDoPrazo } from './manutencao-contas';
import { recusar } from './manutencao.comum';
import { DO_MANUAL, type ServicoDoCatalogo } from './prazos-sugeridos';

// DE ONDE VEM CADA PRAZO (MT-3). A lista que a tela oferece e a conferência de quem grava saem daqui: a regra da cidade ou do estado, com a
// norma; a referência, dita como referência; o manual e a escolha da loja, que só a pessoa sabe. Quem escreve o texto da origem é sempre o
// servidor: a tela só diz qual das quatro.

/** Um prazo da lista de sugestões, com a origem. */
export interface PrazoOferecido {
  origem: 'cidade' | 'referencia';
  prazo: Prazo;
  texto: string;
  url: string | null;
}
/** O que a regra do lugar diz para um serviço: o prazo, ou por que não há. */
export interface RegraDaLoja {
  prazo: PrazoOferecido | null;
  porque: string | null;
}
export type RegrasDaLoja = (tipo: string) => RegraDaLoja;

/** O prazo gravado: os quatro juntos, ou nenhum. */
export interface PrazoComOrigem {
  prazo: Prazo | null;
  origem: OrigemDoPrazo | null;
  origemTexto: string | null;
  origemUrl: string | null;
}
export const SEM_PRAZO: PrazoComOrigem = { prazo: null, origem: null, origemTexto: null, origemUrl: null };

const PORQUE_SEM_REGRA: Record<SemRegra | 'na_loja' | 'sem_numero', string> = {
  sem_cidade: 'O Regem não sabe a cidade desta loja, e sem ela não acho a regra. A cidade sai de Financeiro › Configuração ou do endereço em Configurações › Loja.',
  cidade_sem_codigo: 'Falta o código da cidade desta loja para achar a regra.',
  sem_regra: 'Não achei regra da cidade nem do estado que diga o prazo.',
  sem_conferencia: 'Não achei regra da cidade nem do estado que diga o prazo.',
  sem_numero: 'A regra daqui não diz de quanto em quanto tempo.',
  na_loja: 'A regra da cidade aparece com o Regem aberto pela internet.',
};

const COM_DO = new Set(['AC', 'AM', 'AP', 'CE', 'DF', 'ES', 'MA', 'PA', 'PI', 'PR', 'RJ', 'RN', 'RS', 'TO']);
const COM_DA = new Set(['BA', 'PB']);
const doEstado = (uf: string): string => `${COM_DO.has(uf) ? 'do' : COM_DA.has(uf) ? 'da' : 'de'} ${NOME_DA_UF[uf] ?? uf}`;
const daCidade = (nome: string): string => `${nome === 'Rio de Janeiro' ? 'do' : 'de'} ${nome}`;

/** "Regra do estado do Rio de Janeiro: Lei estadual 4.192/2003, art. 1º". */
export function regraDita(r: Pick<Regra, 'abrangencia' | 'uf' | 'municipio' | 'norma'>): string {
  const de = r.abrangencia === 'cidade' ? `da cidade ${daCidade(r.municipio ?? '')}` : r.abrangencia === 'estado' ? `do estado ${doEstado(r.uf ?? '')}` : 'nacional';
  return `Regra ${de}: ${r.norma}`;
}

/** A linha que a DMS escreveu como referência continua sendo referência: ela nunca entra aqui com o nome de regra. */
const EH_REFERENCIA = /^\s*refer[êe]ncia/i;

export function regraParaALoja(regras: readonly Regra[], tipo: string, lugar: LugarDaLoja | null, hoje: string): RegraDaLoja {
  const { regra, motivo } = regraDoLugar(
    regras.filter((r) => !EH_REFERENCIA.test(r.norma)),
    tipo,
    lugar,
    hoje,
  );
  if (!regra) return { prazo: null, porque: PORQUE_SEM_REGRA[motivo] };
  const prazo: Prazo = { n: Number(regra.prazoMeses), u: 'mes' };
  if (regra.prazoTipo !== 'meses' || !prazoValido(prazo)) return { prazo: null, porque: PORQUE_SEM_REGRA.sem_numero };
  return { prazo: { origem: 'cidade', prazo, texto: regraDita(regra), url: regra.normaUrl }, porque: null };
}

/** As sugestões de um serviço nesta loja: a regra vem antes da referência. */
export function prazosOferecidos(c: ServicoDoCatalogo, regras: RegrasDaLoja): PrazoOferecido[] {
  const daRegra = c.regra ? regras(c.regra).prazo : null;
  const r = c.referencia;
  return [...(daRegra ? [daRegra] : []), ...(r ? [{ origem: 'referencia' as const, prazo: r.prazo, texto: r.nome, url: r.url }] : [])];
}

/**
 * O prazo que a pessoa pediu, com o texto da origem. Sem mexer nele, fica o de antes. A regra e a referência só valem com o número que está
 * escrito nelas: outro número é escolha da loja, e a tela manda assim.
 */
export function prazoPedido(
  dto: { origem?: OrigemDoPrazo | null; prazoN?: number; prazoUnidade?: UnidadeDoPrazo },
  c: ServicoDoCatalogo,
  antes: PrazoComOrigem,
  regras: RegrasDaLoja,
  /** O texto de quando a pessoa aceita o prazo menor que o Regem propôs. */
  daProposta: { prazo: Prazo; texto: string } | null = null,
): PrazoComOrigem {
  const { origem, prazoN, prazoUnidade } = dto;
  // Só o que é do prazo: quem chama junta isto ao resto do cadastro, e o resto não pode voltar ao que era.
  const deAntes: PrazoComOrigem = { prazo: antes.prazo, origem: antes.origem, origemTexto: antes.origemTexto, origemUrl: antes.origemUrl };
  if (origem === undefined || origem === null) {
    if (prazoN !== undefined || prazoUnidade !== undefined) recusar('Diga de onde veio este prazo.', 'PRAZO_SEM_ORIGEM');
    return origem === null ? SEM_PRAZO : deAntes;
  }
  if (c.quandoEncher) recusar('O óleo usado não tem prazo marcado: a data sai de quanto cabe e de quanto entra por dia.', 'PRAZO_SEM_LUGAR');
  if (prazoN === undefined || prazoUnidade === undefined) recusar('Diga de quanto em quanto tempo.', 'PRAZO_INCOMPLETO');
  const prazo: Prazo = { n: prazoN, u: prazoUnidade };
  if (!prazoValido(prazo)) recusar('Confira o prazo: até 3 anos em dias, ou até 10 anos em meses.', 'PRAZO_INVALIDO');
  if (origem === antes.origem && mesmoPrazo(prazo, antes.prazo)) return deAntes;
  if (origem === 'manual') return { prazo, origem, origemTexto: DO_MANUAL, origemUrl: null };
  if (origem === 'loja') return { prazo, origem, origemTexto: daProposta && mesmoPrazo(daProposta.prazo, prazo) ? daProposta.texto : c.daLoja, origemUrl: null };
  const da = prazosOferecidos(c, regras).find((p) => p.origem === origem && mesmoPrazo(p.prazo, prazo));
  if (!da) recusar('Este prazo não é o da origem escolhida. Abra de novo e escolha da lista, ou diga que a loja escolheu.', 'ORIGEM_NAO_CONFERE');
  return { prazo, origem, origemTexto: da.texto, origemUrl: da.url };
}

/**
 * A regra da cidade de uma loja. Só na nuvem: a tabela é da distribuição (`vencimento_regra`) e não desce ao servidor da loja — lá, a lista
 * diz isso, e o que já está gravado continua valendo com o texto que tem.
 */
@Injectable()
export class ManutencaoPrazosService {
  constructor(@Optional() private readonly regras?: VencimentoRegrasService) {}

  async daLoja(tenantId: string, lojaId: string, hoje: string): Promise<RegrasDaLoja> {
    if (!this.regras) return () => ({ prazo: null, porque: PORQUE_SEM_REGRA.na_loja });
    const ligadas = await this.regras.ligadas();
    const lugar = (await this.regras.lugaresDasLojas(tenantId, [lojaId], ligadas)).get(lojaId)?.lugar ?? null;
    return (tipo) => regraParaALoja(ligadas, tipo, lugar, hoje);
  }
}
