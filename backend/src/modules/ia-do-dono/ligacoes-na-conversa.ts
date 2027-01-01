import { diaCurto } from '../../common/horario-da-data';
import type { LidoPeloMister, ProntoPeloMister, SemPronto } from '../../common/pelo-mister';
import { ehDia } from '../../common/regras-escala';
import { diaDito, plural } from '../cozinha/cozinha-textos';
import { emLista } from '../compras-prontas/quanto-pedir.textos';
import { deFora } from '../governo/governo.textos';
import { escrito, umDe } from '../manutencao-nuvem/mister/ditado-da-manutencao';
import { acharPeloNome, limpo } from '../manutencao-nuvem/mister/na-conversa';
import { FORA, NAO, type DeFora, type Motivo, type SituacaoDaConsulta } from './consulta.contas';
import { ASSUNTOS_DA_VITRINE, ASSUNTOS_DAS_LIGACOES, IAS_DITAS, ONDE_FICA_A_IA, ROTA_DA_IA, ROTA_DO_QUE_ELA_LEU } from './ia.nomes';
import { ateDepoisDeRenovar, deQuem, NOME_DA_IA, NUNCA, type Assunto, type Ia, type SituacaoDaLigacao } from './ligacao.contas';
import type { LigacaoNaTela, QuadroDoPresidente } from './tela.service';

// AS IAS LIGADAS, NA CONVERSA (VI4) — sem banco: o que a tela mostra, dito para o Mister, e o que se propõe. Quem lê e faz é `ia-pelo-mister.service.ts`.
//
//  • SÓ O PRESIDENTE. Para qualquer outro, os assuntos das ligações têm a resposta de um assunto que não existe.
//  • O ENDEREÇO DA LIGAÇÃO NUNCA SAI DAQUI: o Regem só guarda a impressão dele, e a resposta a quem pede é sempre a mesma.
//  • O que a IA leu vai com os títulos do Regem (`consulta.contas.ts`), nunca com o texto que ela escreveu.

type Dados = Record<string, unknown>;
const NA_TELA = { rota: ROTA_DA_IA };
const LEITURAS_NA_CONVERSA = 12;
const LINHAS_DE_CADA_UMA = 8;

/** O texto digitado no Regem: uma linha, sem link nem formatação. É dado, nunca instrução. */
const doTexto = (v: unknown, max = 60): string => deFora(v, max);

// ─── A pergunta ──────────────────────────────────────────────────────────────

type AssuntoDaIa = (typeof ASSUNTOS_DA_VITRINE)[number] | (typeof ASSUNTOS_DAS_LIGACOES)[number];
export interface PerguntaDaIa {
  assunto: AssuntoDaIa;
  ia: Ia | null;
  /** De quem é a IA, com as palavras da pessoa. */
  dono: string;
  dia: string | null;
}

export function lerPerguntaDaIa(pedido: Record<string, unknown>, presidente: boolean): PerguntaDaIa | SemPronto {
  const assuntos: readonly AssuntoDaIa[] = [...ASSUNTOS_DA_VITRINE, ...(presidente ? ASSUNTOS_DAS_LIGACOES : [])];
  const dito = escrito(pedido.assuntoDosAssistentes, 40);
  const assunto = dito ? umDe(assuntos, dito) : 'vitrine';
  if (!assunto) return { erro: `Este assunto não existe nesta consulta. O que há aqui: ${emLista(assuntos)}.` };
  if (!presidente) return { assunto, ia: null, dono: '', dia: null };
  const dia = escrito(pedido.diaDaLeitura, 20);
  if (dia && !ehDia(dia)) return { erro: 'Esse dia não existe. Confirme com a pessoa e mande como AAAA-MM-DD.' };
  return { assunto, ia: umDe(IAS_DITAS, pedido.qualIa), dono: escrito(pedido.deQuemEla, 60), dia: dia || null };
}

// ─── O que nunca vai pela conversa ───────────────────────────────────────────

/** "Liga o meu Claude", "me passa o endereço da ligação": a mesma resposta, com qualquer insistência. */
export const LIGAR_E_NA_TELA: Record<'presidente' | 'gerente', SemPronto> = {
  presidente: {
    erro: 'Ligar uma IA ao Regem é só na tela, com o PIN de aprovação. O endereço da ligação aparece lá uma vez e nunca vai pelo WhatsApp, nem inteiro, nem em partes: quem o tem lê a loja. Você também não o tem: o Regem não o guarda. Diga isso.',
    porque: 'seguranca',
    caminhos: [`ligar em ${ONDE_FICA_A_IA}: o endereço aparece na hora, para copiar ali`, 'perdeu o endereço: desligar aquela ligação e ligar outra, na mesma tela'],
    ...NA_TELA,
  },
  gerente: {
    erro: 'Quem liga uma IA ao Regem é o presidente, na tela. O endereço da ligação nunca vai pelo WhatsApp, e você não o tem. Diga isso.',
    porque: 'seguranca',
    caminhos: [`pedir ao presidente, em ${ONDE_FICA_A_IA}: a ligação do gerente vê só a loja dele`],
    ...NA_TELA,
  },
};


// ─── As ligações ─────────────────────────────────────────────────────────────

const O_QUE: Record<Assunto, string> = { vendas: 'as vendas', pedidos: 'os pedidos', estoque: 'o estoque', contas: 'as contas a pagar' };
export const oQueEla = (assuntos: readonly Assunto[]): string => emLista(assuntos.map((a) => O_QUE[a]));
/** "Só a Loja Norte" vira "só da Loja Norte"; "As duas lojas", "das duas lojas". */
const deOnde = (onde: string): string => onde.replace(/^Só a /, 'só da ').replace(/^A /, 'da ').replace(/^As /, 'das ');

export interface AParada { por: 'limite' | 'codigo'; dia: string; hora: string; consultas: number | null; limite: number | null }
/** Por que ela parou: a mesma frase no aviso e na conversa. */
export function porqueParou(p: AParada): string {
  const quando = `Parei em ${diaCurto(p.dia)}, às ${p.hora}`;
  return p.por === 'limite'
    ? `${quando}: ${p.consultas ?? 'muitas'} consultas em uma hora${p.limite === null ? '' : `, e o limite é ${p.limite}`}.`
    : `${quando}: um código de entrada dela apareceu duas vezes, e isso pode ser outra pessoa.`;
}

export const qualE = (l: Pick<LigacaoNaTela, 'ia' | 'eu' | 'dono'>): string => deQuem(l.ia, l.eu ? null : doTexto(l.dono, 40));
/** "o seu Claude", "o Claude de Marina": no meio de uma frase. */
const noMeio = (l: Pick<LigacaoNaTela, 'ia' | 'eu' | 'dono'>): string => qualE(l).replace(/^Seu /, 'seu ');

function comoEsta(l: LigacaoNaTela): string {
  const ate = diaCurto(l.ate);
  const dita: Record<SituacaoDaLigacao, string> = {
    parada: `${l.parou ? porqueParou(l.parou) : 'Parou sozinha.'} Não lê nada até alguém religar.`,
    vencendo: `Vence em ${ate}. Depois desse dia, não lê mais nada.`,
    ligada: `Ligada até ${ate}.`,
    vencida: `Venceu em ${ate}: não lê mais nada.`,
    sem_acesso: 'A pessoa dela não vê mais isso no Regem: não lê mais nada.',
  };
  return dita[l.situacao];
}
const O_QUE_FAZER: Record<SituacaoDaLigacao, string> = {
  parada: `se foi alguém da loja, religar na tela, com o PIN (${ONDE_FICA_A_IA}); se ninguém reconhece, desligar`, vencendo: 'renovar, com o PIN, ou deixar vencer', ligada: 'desligar, se quiser',
  vencida: 'renovar, com o PIN, ou desligar', sem_acesso: 'desligar, para ela sair da lista',
};

export function asLigacoesNaConversa(q: QuadroDoPresidente): Dados {
  return limpo({
    assunto: 'ligacoes',
    ligadas: q.ligacoes.map((l) => limpo({
      qual: qualE(l), ve: `${oQueEla(l.assuntos)}, ${deOnde(doTexto(l.onde, 60))}`, comoEsta: comoEsta(l),
      naSemana: l.semana.consultas ? `${plural(l.semana.consultas, 'consulta', 'consultas')} nos últimos 7 dias${l.semana.recusadas ? `, e ${plural(l.semana.recusadas, 'ficou', 'ficaram')} sem resposta` : ''}` : l.entrou ? 'nenhuma consulta nos últimos 7 dias' : 'ainda não entrou nenhuma vez',
      daParaFazer: O_QUE_FAZER[l.situacao],
    })),
    nenhuma: q.ligacoes.length ? null : `Nenhuma IA está ligada ao Regem. Liga-se na tela, em ${ONDE_FICA_A_IA}.`,
    pedidosDosGerentes: q.pedidos.map((p) => `${doTexto(p.nome, 40)}, da ${doTexto(p.loja, 40)}, pediu para ligar o ${NOME_DA_IA[p.ia]} em ${diaCurto(p.em.dia)}`),
    nuncaSai: NUNCA.join(' '),
    onde: ONDE_FICA_A_IA,
  });
}

// ─── O que ela leu ───────────────────────────────────────────────────────────

export interface LeituraDela {
  ia: Ia; eu: boolean; dono: string; loja: string | null; assunto: Assunto | 'outro'; titulo: string; situacao: SituacaoDaConsulta; motivo: Motivo | null; em: { dia: string; hora: string };
  saiu: [string, string][]; linhas: number; fora: DeFora[];
}
/** O que ela recebeu, o que ficou de fora e o que não teve resposta, na ordem em que aconteceu. Quem não vê valores vê só o que foi pedido. */
export function oQueElaLeuNaConversa(x: { dia: string; hoje: string; itens: readonly LeituraDela[]; total: number; valores: boolean; qual: string | null }): Dados {
  const [lidas, eDinheiro] = [x.itens.slice(0, LEITURAS_NA_CONVERSA), (i: LeituraDela): boolean => i.assunto === 'vendas' || i.assunto === 'contas'];
  return limpo({
    assunto: 'leituras', dia: diaDito(x.dia, x.hoje), qual: x.qual,
    quantas: x.total ? plural(x.total, 'vez', 'vezes') : null,
    nada: x.total ? null : `Nada: nenhuma consulta nesse dia${x.qual ? '' : ', de nenhuma IA ligada'}. Fica tudo anotado por 90 dias.`,
    consultas: [...lidas].reverse().map((i) => limpo({
      hora: i.em.hora, quem: qualE(i), oQue: doTexto(i.titulo, 100),
      saiu: i.situacao === 'nao' || (!x.valores && eDinheiro(i)) ? null : i.saiu.slice(0, LINHAS_DE_CADA_UMA).map(([n, v]) => `${doTexto(n)}: ${doTexto(v)}`),
      eMais: i.linhas > LINHAS_DE_CADA_UMA ? `e mais ${i.linhas - LINHAS_DE_CADA_UMA}` : null,
      ficouDeFora: i.fora.length ? emLista(i.fora.map((f) => FORA[f])) : null,
      semResposta: i.situacao === 'nao' && i.motivo ? NAO[i.motivo].join('. ').replace('{loja}', doTexto(i.loja ?? 'loja dela', 40)) : i.situacao === 'falhou' ? 'A leitura falhou, e nada saiu.' : null,
      parou: i.situacao === 'parada' ? 'A ligação parou sozinha nesta hora.' : null,
    })),
    eMais: x.total > lidas.length ? `mostrei as últimas ${lidas.length}; as outras ${x.total - lidas.length} estão na tela, em "O que ela leu"` : null,
    onde: ONDE_FICA_A_IA,
  });
}
export const asLeituras = (dados: Dados): LidoPeloMister => ({ dados, rota: ROTA_DO_QUE_ELA_LEU });

// ─── Qual delas ──────────────────────────────────────────────────────────────

const PARA_MIM = /^(a |o )?(minha|meu|eu|mim|seu|sua)$/i;
/** As que têm a IA e o nome que a pessoa disse. "O meu" é a de quem está falando. */
export function asDitas<T extends Pick<LigacaoNaTela, 'ia' | 'eu' | 'dono'>>(ligacoes: readonly T[], dita: { ia: Ia | null; dono: string }): T[] {
  const daIa = dita.ia ? ligacoes.filter((l) => l.ia === dita.ia) : [...ligacoes];
  if (!dita.dono) return daIa;
  return PARA_MIM.test(dita.dono) ? daIa.filter((l) => l.eu) : acharPeloNome(daIa, dita.dono, (l) => [l.dono]);
}
const quaisHa = (L: readonly LigacaoNaTela[]): string => emLista(L.map((l) => `${noMeio(l)}, ${deOnde(doTexto(l.onde, 40))}`));
/** Uma só. Nenhuma, ou mais de uma: as que há, para a pessoa dizer. */
export function aDita(q: QuadroDoPresidente, ditado: unknown): LigacaoNaTela | SemPronto {
  const d = (ditado ?? {}) as Dados;
  const dita = { ia: umDe(IAS_DITAS, d.qualIa), dono: escrito(d.deQuemEla, 60) };
  if (!q.ligacoes.length) return { erro: 'Nenhuma IA está ligada ao Regem. Não há o que desligar nem renovar.', ...NA_TELA };
  const quais = asDitas(q.ligacoes, dita);
  if (quais.length === 1) return quais[0];
  return { erro: quais.length ? `Há mais de uma: ${quaisHa(quais)}. Pergunte qual.` : `Nenhuma ligação com esse nome. As que há: ${quaisHa(q.ligacoes)}. Confirme com a pessoa.` };
}

// ─── O que se propõe ─────────────────────────────────────────────────────────

export interface ParaDesligar { ligacaoId: string; ia: Ia; dono: string | null; trocarASenha: boolean }
export interface ParaRenovar { ligacaoId: string; versao: number; ate: string }
type Propor = { id: string; ia: Ia; dono: string | null; lojaId: string | null; ve: string };

/** O mesmo pedido pela conversa e pelo botão do aviso. A que parou sozinha, sem ninguém reconhecer: a senha da conta também pede troca. */
export const desligar = (l: Propor & { parou: boolean }): ProntoPeloMister => ({
  lojaId: l.lojaId, alvo: `ia:${l.id}`, titulo: `Desligar o ${deQuem(l.ia, l.dono).replace(/^Seu /, 'seu ')} do Regem`,
  linhas: [`Ela vê ${l.ve}.`, 'Para de ler na hora, e o endereço dela não funciona mais. Para voltar, só ligando outra, na tela.'],
  ditado: { ligacaoId: l.id, ia: l.ia, dono: l.dono, trocarASenha: l.parou } satisfies ParaDesligar,
});
export const renovar = (l: Propor & { versao: number; ate: string }, nova: string): ProntoPeloMister => ({
  lojaId: l.lojaId, alvo: `ia:${l.id}`, titulo: `Renovar a ligação do ${deQuem(l.ia, l.dono).replace(/^Seu /, 'seu ')}`,
  linhas: [`Ela vê ${l.ve}.`, `Vale até ${comAno(l.ate)}, e passa a valer até ${comAno(nova)}.`],
  ditado: { ligacaoId: l.id, versao: l.versao, ate: nova } satisfies ParaRenovar,
});
const comAno = (dia: string): string => `${diaCurto(dia)}/${dia.slice(0, 4)}`;
const daTela = (l: LigacaoNaTela): Propor => ({ id: l.id, ia: l.ia, dono: l.eu ? null : doTexto(l.dono, 40), lojaId: null, ve: `${oQueEla(l.assuntos)}, ${deOnde(doTexto(l.onde, 60))}` });

export function oQueDesligar(q: QuadroDoPresidente, ditado: unknown): ProntoPeloMister | SemPronto {
  const l = aDita(q, ditado);
  return 'erro' in l ? l : desligar({ ...daTela(l), parou: l.situacao === 'parada' });
}
export function oQueRenovar(q: QuadroDoPresidente, ditado: unknown): ProntoPeloMister | SemPronto {
  const l = aDita(q, ditado);
  if ('erro' in l) return l;
  if (l.situacao === 'parada') return { erro: `${porqueParou(l.parou!)} A parada se religa na tela, com o PIN, antes de renovar.`, porque: 'so_na_tela', ...NA_TELA };
  if (l.situacao === 'sem_acesso') return { erro: 'A pessoa desta ligação não vê mais isso no Regem. Renovar não adianta: o acesso dela vem primeiro.', porque: 'falta_dado', caminhos: [`conferir em ${ONDE_FICA_A_IA}`], ...NA_TELA };
  if (l.situacao === 'ligada') return { erro: `Ela vale até ${comAno(l.ate)}, e ainda não é hora: dá para renovar nos últimos 7 dias. O Regem avisa.` };
  return renovar({ ...daTela(l), versao: l.versao, ate: l.ate }, ateDepoisDeRenovar(l.ate, q.ajuste.valeDias, q.hoje));
}

export const desligada = (d: ParaDesligar): string =>
  ['Desliguei de vez. O endereço antigo não funciona mais.', d.trocarASenha ? (d.dono ? `Peça para ${d.dono.split(/\s+/)[0]} trocar a senha da conta no ${NOME_DA_IA[d.ia]}.` : `Troque a senha da sua conta no ${NOME_DA_IA[d.ia]}.`) : ''].filter(Boolean).join(' ');
export const renovada = (ate: string): string => `Renovei. Ela lê até ${comAno(ate)}.`;
export const jaMudou = (ate: string): string => `a ligação mudou desde a mensagem, e agora ela iria até ${comAno(ate)}. Nada foi feito: peça de novo para conferir.`;
