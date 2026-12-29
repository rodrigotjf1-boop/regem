import type { RelogioDaLoja } from '../cozinha/cozinha-contas';
import { comPonto, diaCurto } from '../cozinha/cozinha-textos';
import { nomeDoEstadoDaNorma } from '../cozinha/regras-da-cozinha';
import { emDias } from '../etiqueta-validade/prazo-da-etiqueta';
import type { PrazoNaTela } from '../etiqueta-validade/prazos-da-etiqueta.service';
import { deFora } from '../governo/governo.textos';
import { aLoja, type LinhaDoQueFalta, type RegraDoEstado } from '../seguranca-alimentos/equipe-contas';
import { ONDE_FICA_A_EQUIPE } from './mister-acoes-cozinha';
import { comoFica, DIA_MS, diaDeLembrar, doAssunto, oDaChave, recente, situacaoDaCozinha } from './mister-avisos-cozinha';
import type { Situacao } from './mister-avisos.regras';
import type { VistoDaEmpresa } from './mister-fiscal-avisos.service';

// A REGRA NOVA DO ESTADO E O CADASTRO: quando o Mister avisa, e o que está escrito (conversas 4 e 9 do desenho). Sem banco.
//
//  • REGRA NOVA: um aviso por loja que tem o que resolver, das 9h às 20h, com um lembrete a cada etapa (60, 30, 14, 7, 3 e 1 dia antes, e
//    quando ela começa a valer). Diz quantos, nunca os nomes. Fecha quando não falta mais nada.
//  • CADASTRO: no máximo um aviso novo por dia em toda a empresa, das 11h às 20h. A etiqueta com prazo a mais vem primeiro, uma por semana;
//    nos outros dias, um prato sem a informação (SA-8: ele continua à venda, e o Mister cobra um por dia). O mesmo não volta em dois meses.
//  • O PRATO só é cobrado da empresa que já começou a informar, ou de quem tem uma regra do estado: quem nunca mexeu nisso não recebe uma
//    mensagem por dia por causa de uma lista inteira em branco.

type Loja = { id: string; nome: string };
const entre = (hora: string, de: string, ate: string): boolean => hora >= de && hora < ate;

// ─── A regra nova ────────────────────────────────────────────────────────────

const REGRA_DE = '09:00';
const REGRA_ATE = '20:00';
const ETAPAS = [1, 3, 7, 14, 30, 60] as const;
const LINHAS_DITAS = 7;

export interface RegraNaVolta {
  tenantId: string;
  loja: Loja;
  relogio: RelogioDaLoja;
  agora: number;
  uf: string | null;
  regra: RegraDoEstado | null;
  falta: readonly Pick<LinhaDoQueFalta, 'chave' | 'titulo'>[];
  /** Quantos procedimentos já têm o rascunho pronto para ler e assinar. */
  comRascunho: number;
  vistos: readonly VistoDaEmpresa[];
}
/** A hora em que ela pode sair: fora daqui, só o aviso que já está aberto. */
export const naHoraDaRegra = (relogio: RelogioDaLoja, agora: number): boolean => entre(relogio.hora(agora), REGRA_DE, REGRA_ATE);
/** Quanto falta, em etapas: 60, 30, 14, 7, 3, 1 e 0 (já vale). Nula: ainda é cedo para falar dela. */
export function etapaDaRegra(regra: RegraDoEstado): number | null {
  if (regra.situacao === 'vale') return 0;
  return ETAPAS.find((e) => regra.faltam <= e) ?? null;
}

export function situacoesDaRegra(v: RegraNaVolta): Situacao[] {
  if (!v.regra || !v.falta.length) return [];
  const chave = `cozinha:regra:${v.loja.id}:${v.regra.desde}`;
  const visto = oDaChave(doAssunto(v.vistos, 'regra'), chave);
  const etapa = etapaDaRegra(v.regra);
  const jaDita = visto ? Number(String(visto.dados.marco).split(':')[1]) : Infinity;
  const novo = etapa !== null && etapa < jaDita && naHoraDaRegra(v.relogio, v.agora);
  // Fechou porque nada faltava, e voltou a faltar: em poucos dias volta calado; depois, só na etapa seguinte.
  if (!novo && !(visto && (visto.aberto || recente(visto, v.agora)))) return [];

  const hoje = v.relogio.dia(v.agora);
  const { situacao, desde, faltam } = v.regra;
  const estado = v.uf ? nomeDoEstadoDaNorma(v.uf) : null;
  const deOnde = estado ? ` de ${estado}` : ' do seu estado';
  const quantos = v.falta.length === 1 ? 'falta uma coisa' : `faltam ${v.falta.length} coisas`;
  const naLoja = `na ${aLoja(deFora(v.loja.nome, 60))} ${quantos}`;
  return [
    situacaoDaCozinha(
      { tenantId: v.tenantId, unidadeId: v.loja.id, tipo: 'cozinha_regra_nova', chave },
      situacao === 'vale'
        ? desde === hoje ? `A regra nova${deOnde} vale a partir de hoje` : `A regra${deOnde} já vale`
        : `A regra nova${deOnde} começa ${faltam === 1 ? 'amanhã' : `em ${diaCurto(desde)}`}`,
      [
        `${situacao === 'vem' ? `${faltam === 1 ? 'Falta 1 dia' : `Faltam ${faltam} dias`}, e ${naLoja}` : naLoja.replace(/^n/, 'N')}:\n${v.falta.slice(0, LINHAS_DITAS).map((f) => `• ${f.titulo}`).join('\n')}`,
        v.comRascunho
          ? `${v.comRascunho === 1 ? 'O rascunho de um procedimento está pronto' : `Os rascunhos de ${v.comRascunho} procedimentos estão prontos`} para você ler. Quer começar por aí?`
          : `Veja cada coisa em ${ONDE_FICA_A_EQUIPE}.`,
      ],
      {
        assunto: 'regra', marco: novo ? `etapa:${etapa}` : visto!.dados.marco, desde, rascunhos: v.comRascunho, lembrarEm: diaDeLembrar(novo ? null : visto!.dados, hoje),
        curso: v.falta.some((f) => f.chave === 'curso'),
      },
    ),
  ];
}

// ─── O cadastro ──────────────────────────────────────────────────────────────

const CADASTRO_DE = '11:00';
const CADASTRO_ATE = '20:00';
export const naHoraDoCadastro = (relogio: RelogioDaLoja, agora: number): boolean => entre(relogio.hora(agora), CADASTRO_DE, CADASTRO_ATE);
/** A etiqueta: uma por semana, e o aviso vale por uma semana. */
export const DIAS_DA_ETIQUETA = 7;
/** O mesmo prazo e o mesmo prato não voltam antes disso. */
export const DIAS_SEM_REPETIR = 60;

export interface CadastroNaVolta {
  tenantId: string;
  relogio: RelogioDaLoja;
  agora: number;
  /** Os prazos lidos com a regra desta loja. Nulo: a empresa não tem loja com que comparar, ou não deu para ler (`naoLeu`). */
  etiquetas: { loja: Loja; prazos: readonly PrazoNaTela[] } | null;
  /** A empresa tem mais de uma loja: o prazo é do cadastro dela, e muda em todas. */
  variasLojas: boolean;
  /** Os pratos que esperam alguém, na ordem do cardápio. Vazio também na empresa que não começou a informar e não tem regra. */
  pratos: readonly { id: string; nome: string; falta: string | null }[];
  /** O que não deu para ler agora: o aviso aberto dele fica como está. */
  naoLeu?: { etiquetas?: boolean; pratos?: boolean };
  vistos: readonly VistoDaEmpresa[];
}
export type PrazoQuePassa = PrazoNaTela & { dias: number; mudarPara: number };
export const quePassam = (prazos: readonly PrazoNaTela[]): PrazoQuePassa[] => prazos.filter((p): p is PrazoQuePassa => p.pedeAtencao && p.dias !== null && p.mudarPara !== null);
const chaveDoPrazo = (p: Pick<PrazoNaTela, 'fonte' | 'id' | 'uso'>): string => `cozinha:etiqueta:${p.fonte}:${p.id}:${p.uso}`;

export function situacoesDoCadastro(v: CadastroNaVolta): Situacao[] {
  const doCadastro = doAssunto(v.vistos, 'etiqueta', 'prato');
  const hoje = v.relogio.dia(v.agora);
  const haDias = (a: VistoDaEmpresa): number => (v.agora - Date.parse(a.abertoEm)) / DIA_MS;
  const jaSaiu = (chave: string): boolean => doCadastro.some((a) => a.chave === chave && haDias(a) < DIAS_SEM_REPETIR);
  const saida: Situacao[] = [];

  // Os que já estão abertos: o prazo que ainda passa, por uma semana; o prato, até o fim do dia.
  const passam = quePassam(v.etiquetas?.prazos ?? []);
  for (const a of doCadastro.filter((x) => x.aberto)) {
    if (a.dados.assunto === 'etiqueta') {
      const p = passam.find((x) => chaveDoPrazo(x) === a.chave);
      if (haDias(a) >= DIAS_DA_ETIQUETA) continue;
      if (v.naoLeu?.etiquetas) saida.push(comoFica(a));
      else if (p && v.etiquetas) saida.push(daEtiqueta(v, v.etiquetas.loja, p, passam.length - 1));
    } else if (v.relogio.dia(Date.parse(a.abertoEm)) === hoje && (v.naoLeu?.pratos || v.pratos.some((p) => a.chave === `cozinha:prato:${p.id}`))) saida.push(comoFica(a));
  }

  if (!naHoraDoCadastro(v.relogio, v.agora) || doCadastro.some((a) => v.relogio.dia(Date.parse(a.abertoEm)) === hoje)) return saida;
  const semEtiquetaNaSemana = !doCadastro.some((a) => a.dados.assunto === 'etiqueta' && haDias(a) < DIAS_DA_ETIQUETA);
  const prazo = semEtiquetaNaSemana ? passam.find((p) => !jaSaiu(chaveDoPrazo(p))) : undefined;
  if (prazo && v.etiquetas) return [...saida, daEtiqueta(v, v.etiquetas.loja, prazo, passam.length - 1)];
  const prato = v.pratos.find((p) => !jaSaiu(`cozinha:prato:${p.id}`));
  return prato ? [...saida, doPrato(v, prato, hoje)] : saida;
}

function daEtiqueta(v: CadastroNaVolta, loja: Loja, p: PrazoQuePassa, outros: number): Situacao {
  const nome = deFora(p.nome, 80);
  return situacaoDaCozinha(
    { tenantId: v.tenantId, unidadeId: loja.id, tipo: 'cozinha_cadastro', chave: chaveDoPrazo(p) },
    `A etiqueta de "${nome}" sai com ${emDias(p.dias)}`,
    [
      // O aviso da hora de imprimir, sem a frase que já é o título.
      p.aviso?.replace(/^[^.]+\. /, ''),
      p.situacao === 'passou' ? 'Isso já vale hoje.' : null,
      outros > 0 ? (outros === 1 ? 'Outra etiqueta também passa do máximo.' : `Outras ${outros} etiquetas também passam do máximo.`) : null,
      `Mudo o prazo para ${emDias(p.mudarPara)} nas próximas etiquetas${v.variasLojas ? ', em todas as lojas' : ''}? As que já estão coladas não mudam sozinhas.`,
    ],
    { assunto: 'etiqueta', marco: 'etiqueta', fonte: p.fonte, id: p.id, uso: p.uso, nome, de: p.dias, para: p.mudarPara, outros },
  );
}

function doPrato(v: CadastroNaVolta, p: CadastroNaVolta['pratos'][number], hoje: string): Situacao {
  const nome = deFora(p.nome, 80);
  return situacaoDaCozinha(
    { tenantId: v.tenantId, unidadeId: null, tipo: 'cozinha_cadastro', chave: `cozinha:prato:${p.id}` },
    `Falta informar o que tem em "${nome}"`,
    [
      p.falta ? comPonto(deFora(p.falta, 200)) : null,
      'Ele continua à venda, como "não informado".',
      'Quem conhece a receita informa em Cadastros › Cardápio › Avisos ao cliente.',
    ],
    { assunto: 'prato', marco: 'prato', produto: p.id, nome, dia: hoje },
  );
}
