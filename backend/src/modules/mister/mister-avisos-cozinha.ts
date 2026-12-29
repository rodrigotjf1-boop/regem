import { type AreaDoPerfil, perfilPadrao, type Permissoes, temUmaDe } from '../../auth/permissoes';
import { hojeISO, somarDias } from '../../common/data';
import { diaCurto } from '../cozinha/cozinha-textos';
import { VE_OS_RECOLHIDOS } from '../seguranca-alimentos/alimentos.comum';
import { emDias } from '../etiqueta-validade/prazo-da-etiqueta';
import { RESPONDA_NA_TELA } from './mister-avisos-notas-compra';
import { deFora } from '../governo/governo.textos';
import { comoEsta } from './mister-avisos-fiscal';
import type { Situacao } from './mister-avisos.regras';
import { botaoDaCozinha, prazosMostrados, type ToqueDaCozinha } from './mister-cozinha-toques';
import type { VistoDaEmpresa } from './mister-fiscal-avisos.service';

// OS AVISOS DA COZINHA E DOS ALIMENTOS (fase S5; protótipo `mockups/regem-seguranca-dos-alimentos.html`, "No celular"). Aqui mora o que
// é de todos eles: quem recebe, os botões, o tamanho do texto. O que cada um diz e quando sai fica em `mister-cozinha-avisos-*.ts`.
//
//  • O texto é sempre o do Regem, nunca escrito pela IA, e nenhum dá a comida por boa nem por ruim: quem decide é a pessoa.
//  • Só presidente e gerente recebem, e só quem tem no perfil a tela onde o assunto se resolve, na loja dele.
//  • Quem já sabe não recebe: quem fez a medida, e quem já foi chamado no caso do cliente que passou mal.
//  • Todos nascem ligados e comuns: a empresa desliga ou muda para quem vai em Mister › Avisos e relatórios.
//    O recolhido e o "passei mal" o desenho traz com o cadeado ("Sempre avisa"). Virar obrigatório espera o sim do dono: é pôr os dois
//    tipos em AVISOS_OBRIGATORIOS (`mister-travas.ts`).

export const AVISOS_DA_COZINHA = ['cozinha_medida', 'cozinha_recolhido', 'cozinha_passou_mal', 'cozinha_regra_nova', 'cozinha_cadastro'] as const;
export type TipoDaCozinha = (typeof AVISOS_DA_COZINHA)[number];
export const ehAvisoDaCozinha = (t: unknown): t is TipoDaCozinha => (AVISOS_DA_COZINHA as readonly unknown[]).includes(t);

/** Do que o aviso fala: decide quem recebe, os botões e quando ele fecha. */
export type AssuntoDaCozinha = 'fora' | 'faltou' | 'recolhido' | 'caso' | 'surto' | 'voltar' | 'regra' | 'etiqueta' | 'prato';
type DoAviso = { tipo: string; dados?: any };
export const assuntoDe = (a: { dados?: any }): AssuntoDaCozinha | null => (Object.prototype.hasOwnProperty.call(PEDE, a.dados?.assunto) ? a.dados.assunto : null);

// ─── Quem recebe ─────────────────────────────────────────────────────────────

/** A tela onde cada assunto se resolve: sem ela no perfil, o aviso não vai à pessoa. Basta uma. */
const PEDE: Readonly<Record<AssuntoDaCozinha, readonly AreaDoPerfil[]>> = {
  fora: ['checklist'], faltou: ['checklist'], regra: ['checklist'],
  recolhido: VE_OS_RECOLHIDOS,
  caso: ['pedidos'], surto: ['pedidos'], voltar: ['pedidos'],
  etiqueta: [['estoque', 'editar']],
  prato: ['loja'],
};
export interface QuemReceberia {
  nivel: string;
  /** O perfil salvo da pessoa; sem ele, vale o do nível. */
  permissoes?: Permissoes | null;
}
/** Esta pessoa pode ver este aviso? Conferido na entrega, em "Para você" e a cada toque. A loja, cada um confere por si. */
export function cozinhaPodeIrA(a: DoAviso, quem: QuemReceberia): boolean {
  if (!ehAvisoDaCozinha(a.tipo) || quem.nivel === 'presidente') return true;
  const assunto = assuntoDe(a);
  if (quem.nivel !== 'gerente' || !assunto) return false;
  return temUmaDe(quem.permissoes ?? perfilPadrao(quem.nivel).permissoes, PEDE[assunto]);
}
/** Quem mediu, ou já foi chamado: a mensagem não lhe diz nada de novo. Só na entrega — em "Para você" o aviso aparece. */
export const jaSabeDaCozinha = (a: DoAviso, colaboradorId: string | null | undefined): boolean =>
  ehAvisoDaCozinha(a.tipo) && !!colaboradorId && Array.isArray(a.dados?.jaSabe) && a.dados.jaSabe.includes(colaboradorId);

// ─── O que já foi avisado ────────────────────────────────────────────────────

/** Por quantos dias o aviso que fechou e voltou reabre calado, em vez de sair outra mensagem (`reabrirCalados`). */
export const DIAS_PARA_REABRIR = 4;
export const DIA_MS = 86_400_000;
const maisNovo = (a: VistoDaEmpresa, b: VistoDaEmpresa): number => b.abertoEm.localeCompare(a.abertoEm);

export const doAssunto = (vistos: readonly VistoDaEmpresa[], ...quais: AssuntoDaCozinha[]): VistoDaEmpresa[] => vistos.filter((a) => quais.includes(assuntoDe(a)!));
/** O aberto desta chave; sem ele, o último que fechou. O marco parte dele. */
export const oDaChave = (vistos: readonly VistoDaEmpresa[], chave: string): VistoDaEmpresa | undefined => {
  const dela = vistos.filter((a) => a.chave === chave).sort(maisNovo);
  return dela.find((a) => a.aberto) ?? dela[0];
};
/** Abriu há pouco: se fechou e voltou, reabre calado. */
export const recente = (a: VistoDaEmpresa, agora: number): boolean => agora - Date.parse(a.abertoEm) < DIAS_PARA_REABRIR * DIA_MS;
/** O aviso que esta chave continua sendo: o aberto, ou o que fechou há pouco. Sem ele, é novidade. */
export function oMesmo(vistos: readonly VistoDaEmpresa[], chave: string, agora: number): VistoDaEmpresa | undefined {
  const visto = oDaChave(vistos, chave);
  return visto && (visto.aberto || recente(visto, agora)) ? visto : undefined;
}
/** Continua como estava: o que não deu para ler agora, e o que não tem nada de novo a dizer. */
export function comoFica(a: VistoDaEmpresa): Situacao {
  const s = comoEsta(a.tenantId, a);
  delete s.dados!.fechou;
  return s;
}
export const osAbertos = (vistos: readonly VistoDaEmpresa[]): Situacao[] => vistos.filter((a) => a.aberto).map(comoFica);

// ─── O texto ─────────────────────────────────────────────────────────────────

/** A mensagem com botão é cortada calada em 1.024 letras: sobram estas para o título e o detalhe, com o emoji e o "Lembrete". */
export const CABEM = 990;
type Linha = string | null | undefined | false;
/**
 * O detalhe que cabe. Passando do tamanho, saem primeiro as linhas do meio, de baixo para cima: ficam a primeira, que diz o que houve,
 * e a última, que diz o que a pessoa faz.
 */
export function detalheQueCabe(titulo: string, linhas: readonly Linha[]): string {
  const ficam = linhas.filter((l): l is string => !!l);
  const passa = (): boolean => titulo.length + ficam.join('\n').length > CABEM;
  while (ficam.length > 2 && passa()) ficam.splice(ficam.length - 2, 1);
  const sobra = titulo.length + ficam.join('\n').length - CABEM;
  if (sobra > 0) ficam[0] = `${ficam[0].slice(0, Math.max(40, ficam[0].length - sobra - 1)).trimEnd()}…`;
  return ficam.join('\n');
}
/** `loja`: o nome que vai na frente do título, na empresa com mais de uma ("Loja Centro · A geladeira…", como nos outros avisos). */
export function situacaoDaCozinha(
  { loja, ...p }: { tenantId: string; unidadeId: string | null; tipo: TipoDaCozinha; chave: string; loja?: string | null }, oQueHouve: string, linhas: readonly Linha[],
  dados: { assunto: AssuntoDaCozinha; marco: string } & Record<string, unknown>,
): Situacao {
  const titulo = loja ? `${deFora(loja, 60)} · ${oQueHouve}` : oQueHouve;
  return { ...p, titulo, detalhe: detalheQueCabe(titulo, linhas), dados: { ...dados, semResolvido: true } };
}

/** Em Mister › Para você: o que acontece se ninguém responder. */
export function seNinguemResponderNaCozinha(a: DoAviso): string {
  const d = a.dados ?? {};
  switch (assuntoDe(a)) {
    case 'fora': return 'continua aberto até uma medida voltar à faixa';
    case 'faltou': return 'a hora fica em branco na planilha';
    case 'recolhido': return 'o que sobrou continua esperando a conferência do lote';
    case 'caso':
    case 'surto': return 'o caso continua aberto em Atendimento, e nada dele é apagado';
    case 'voltar': return 'o cliente continua esperando a resposta';
    case 'regra': return typeof d.desde === 'string' ? `a regra vale a partir de ${diaCurto(d.desde)} do mesmo jeito` : 'a regra vale do mesmo jeito';
    case 'etiqueta': return Number(d.de) > 0 ? `a etiqueta continua saindo com ${emDias(Number(d.de))}` : 'a etiqueta continua como está';
    case 'prato': return 'o prato continua à venda, como "não informado"';
    default: return 'continua aberto até se resolver';
  }
}
/** Em Mister › Para você, o dia até quando responder faz diferença. Só a regra que ainda vai valer tem um. */
export const prazoNaCozinha = (a: DoAviso, hoje: string = hojeISO()): string | null =>
  assuntoDe(a) === 'regra' && typeof a.dados.desde === 'string' && a.dados.desde > hoje ? a.dados.desde : null;
/** Quem toca no botão de um aviso que já fechou. Não se diz "resolvido": o Regem só sabe que saiu da lista. */
export function saiuDosAvisosDaCozinha(a: DoAviso): string {
  switch (assuntoDe(a)) {
    case 'fora': return 'Este equipamento já voltou à faixa, ou saiu da lista. As medidas estão em Checklist & registros › Cozinha.';
    case 'faltou': return 'Esta hora já passou, ou alguém mediu. As medidas estão em Checklist & registros › Cozinha.';
    case 'recolhido': return 'Este produto já teve o lote conferido, ou saiu da lista. Está em Estoque › Validades › Recolhidos.';
    case 'caso':
    case 'surto':
    case 'voltar': return 'Este caso já fechou, ou alguém já respondeu ao cliente. Está em Atendimento.';
    case 'regra': return 'Não falta mais nada do que este aviso dizia. Está em Checklist & registros › Equipe e procedimentos.';
    case 'etiqueta': return 'Este prazo já mudou, ou o aviso passou do tempo. Está em Estoque › Etiquetas, em "Conferir os prazos".';
    case 'prato': return 'Este prato já foi informado, ou o aviso é de outro dia. Está em Cadastros › Cardápio › Avisos ao cliente.';
    default: return 'Este aviso já saiu da lista.';
  }
}

// ─── Os botões ───────────────────────────────────────────────────────────────

type Botao = { id: string; titulo: string };
const TITULO_MAX = 20;
/** "Pedir para Marina": o primeiro nome; o que não couber sai sem ele. */
const pedirPara = (nome: unknown): string => {
  const t = `Pedir para ${String(nome ?? '').trim().split(/\s+/)[0]}`;
  return t.length > 'Pedir para '.length && t.length <= TITULO_MAX ? t : 'Pedir a conferência';
};
/** "Me lembre na quinta": daqui a dois dias. */
const LEMBRAR_EM_DIAS = 2;
/** O dia do "Me lembre": o que a mensagem disse, enquanto não passou; depois dele, de novo daqui a dois dias. */
export const diaDeLembrar = (dados: { lembrarEm?: unknown } | null | undefined, hoje: string): string =>
  typeof dados?.lembrarEm === 'string' && dados.lembrarEm > hoje ? dados.lembrarEm : somarDias(hoje, LEMBRAR_EM_DIAS);
const DIAS_DITOS = ['no domingo', 'na segunda', 'na terça', 'na quarta', 'na quinta', 'na sexta', 'no sábado'];
/** "na quinta", "no sábado": o dia da semana de uma data próxima. */
export const naSemana = (dia: string): string => DIAS_DITOS[new Date(`${dia}T12:00:00Z`).getUTCDay()];

/** Até três botões, com títulos de até 20 letras. `colaboradorId`: o pedido não é oferecido à própria pessoa que ele chamaria. */
export function botoesDoAvisoDaCozinha(a: { id: string } & DoAviso, colaboradorId?: string | null, hoje: string = hojeISO()): Botao[] {
  const d = a.dados ?? {};
  const b = (toque: ToqueDaCozinha, titulo: string, mostrou?: string): Botao => botaoDaCozinha(toque, a.id, titulo, mostrou);
  switch (assuntoDe(a)) {
    case 'recolhido':
      return [...(d.quemConfere?.id && d.quemConfere.id !== colaboradorId ? [b('pedir', pedirPara(d.quemConfere.nome), d.quemConfere.id)] : []), b('pratos', 'Ver os pratos')];
    case 'caso':
    case 'surto': return [b('juntei', 'Ver o que juntei'), ...(d.tirar ? [b('tirar', 'Tirar de venda')] : [])];
    case 'voltar': return [b('juntei', 'Ver o que juntei')];
    case 'regra':
      return [
        b(d.rascunhos ? 'rascunhos' : 'abrir', d.rascunhos ? 'Ver os rascunhos' : 'Ver o que falta'),
        b('lembrar', `Me lembre ${naSemana(diaDeLembrar(d, hoje))}`),
      ];
    case 'etiqueta': return [b('mudar', `Mudar para ${emDias(Number(d.para))}`.slice(0, TITULO_MAX), prazosMostrados(d.de, d.para)), ...(d.outros ? [b('outros', 'Ver os outros')] : [])];
    case 'prato': return [b('abrir', 'Abrir no Regem')];
    default: return [];
  }
}
/**
 * Pela conexão por QR Code o botão vira um número, e "1" chegaria sem dizer de que aviso é: o aviso vai sem botão, com o lugar de
 * responder.
 */
export function cozinhaPelaConexao<B extends { id: string }>(a: { tipo: string }, m: { texto: string; botoes: B[] }, semJanela: boolean): { texto: string; botoes: B[] } {
  if (!semJanela || !ehAvisoDaCozinha(a.tipo) || !m.botoes.length) return m;
  return { texto: `${m.texto}\n\n${RESPONDA_NA_TELA}`, botoes: [] };
}
