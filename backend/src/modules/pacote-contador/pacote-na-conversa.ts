// O PACOTE NA CONVERSA COM O MISTER (fase P5): o que cada pergunta recebe e o que cada pedido mostra antes de ser feito. Funções puras, sobre a mesma
// resposta que a tela recebe; quem lê e quem grava é `pacote-pelo-mister.service.ts`.
//
//  • Ao gerente, só o que a tela mostra a ele: as partes da loja dele, sem valor, sem quem recebe, sem o envio, sem pergunta e sem guia.
//  • Nenhum contato do escritório sai daqui, nem para o presidente: o e-mail e o telefone se veem e se trocam na tela.
//  • O que a pessoa autoriza aparece inteiro na mensagem (V125). O que não cabe é dito e fica na tela.
import { dataNoFuso } from '../../common/data';
import { dizOQueAPessoaTem } from '../saude-trabalho/so-datas';
import type { MesDoGerente, MesDoPresidente, ParteNaTela, Pergunta } from './pacote-mes.service';
import { ROTA_DO_MES } from './pacote.avisos';
import type { MudancaNaTela } from './pacote.mandado';
import { PARTES, ehParte, type ParteId } from './pacote.partes';
import { ehMes } from './pacote.prazos';
import type { ASoma } from './pacote.soma';
import { comMaiuscula, daPessoa, deFora, diaEscrito, mesEscrito, nomes, quantos, soONome } from './pacote.textos';

export type NaConversa = { ok: boolean; dados: Record<string, unknown>; rota?: string };
/** O que a mensagem mostra e o que se guarda para fazer depois do sim. */
export type Pronto = { titulo: string; linhas: string[]; ditado: Ditado; alvo: string };
export type SemPronto = { erro: string; rota?: string };
export type Ditado =
  | { mes: string; versao: string }
  | { mes: string; pergunta: string; versao: number; texto: string }
  | { mes: string; pessoa: string; texto: string }
  | { mes: string };

const NA_TELA = 'Financeiro › Pacote do contador';
const semPonto = (t: string): string => t.replace(/[.\s]+$/, '');
/** Quantas linhas de uma lista cabem na mensagem. */
const NA_MENSAGEM = 6;
const cabem = (L: readonly string[], um: string, varios: string): string[] =>
  L.length > NA_MENSAGEM ? [...L.slice(0, NA_MENSAGEM - 1), `E mais ${quantos(L.length - NA_MENSAGEM + 1, um, varios)}, na tela.`] : [...L];

// ─── A pergunta ───────────────────────────────────────────────────────────────────────

export type PerguntaDoPacote = { mes: string | null; parte: ParteId | null };
/** O que a IA preencheu. O mês que não é mês e a parte que não existe viram o motivo, e não o mês de agora calado (V133). */
export function lerPerguntaDoPacote(en: Record<string, unknown>): PerguntaDoPacote | { erro: string } {
  const [mes, parte] = [texto(en.mesDoPacote), texto(en.parteDoPacote)];
  if (mes && !ehMes(mes)) return { erro: 'O mês vai como AAAA-MM, e vazio é o último que fechou.' };
  if (parte && !ehParte(parte)) return { erro: `A parte é uma destas: ${PARTES.join(', ')}.` };
  return { mes: mes || null, parte: (parte || null) as ParteId | null };
}
const texto = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

const oQueMudou = (m: MudancaNaTela): string => `${semPonto(m.oQue)}${m.antes || m.depois ? `: era ${m.antes ?? 'nada'}, ficou ${m.depois ?? 'nada'}` : ''}${m.efeito ? ` (${semPonto(m.efeito)})` : ''}`;
const SITUACAO: Readonly<Record<MesDoGerente['situacao'], string>> = {
  primeira_vez: 'ainda não começou: falta escolher quem recebe no escritório', falta: 'montado, e falta alguma coisa', pronto: 'montado e completo, ainda não mandado', mandado: 'mandado',
};
const reais = (centavos: number): number => centavos / 100;

function aSomaNaConversa(s: ASoma): Record<string, unknown> {
  return {
    vendaDoMes: { reais: reais(s.venda.centavos), vendas: s.venda.quantos },
    ...(s.notas ? { notasAutorizadas: { reais: reais(s.notas.centavos), notas: s.notas.quantos } } : { notas: 'a emissão de notas não está ligada' }),
    ...(s.semNota ? { vendidoSemNota: { reais: reais(s.semNota.centavos), vendas: s.semNota.quantos } } : {}),
    recebidoRegistrado: { reais: reais(s.formas.centavos), bateComAVenda: s.formas.bate },
  };
}

type Comum = Pick<MesDoGerente, 'nome' | 'situacao' | 'faixas' | 'partes' | 'mudou'>;
const oComum = (v: Comum): Record<string, unknown> => ({
  mes: v.nome, situacao: SITUACAO[v.situacao],
  resumo: v.faixas.map((f) => [f.titulo, f.texto].filter(Boolean).join('. ')),
  partes: v.partes.map((p) => ({ parte: p.nome, situacao: p.rotulo, oQueVai: p.vai, ...(p.porque ? { porque: p.porque } : {}) })),
  ...(v.mudou.length ? { mudouDepoisDoEnvio: v.mudou.map(oQueMudou) } : {}),
});

export function oMesDoGerente(v: MesDoGerente): NaConversa {
  return {
    ok: true, rota: ROTA_DO_MES,
    dados: { ...oComum(v), oQueEDaGerencia: 'Só o que está nestas partes, da loja desta pessoa. O envio, quem recebe, os valores, as perguntas e as guias são com o presidente: não diga nada deles.' },
  };
}

export type QueChegou = { guias: number; contracheques: number };
export function oMesDoPresidente(v: MesDoPresidente, hoje: string, chegou: QueChegou): NaConversa {
  const quando = (em: string): string => diaEscrito(dataNoFuso(new Date(em)), hoje);
  const abertas = v.perguntas.filter((p) => !p.respondidaEm);
  return {
    ok: true, rota: ROTA_DO_MES,
    dados: {
      ...oComum(v),
      ...(v.soma ? { soma: aSomaNaConversa(v.soma) } : {}),
      ...(v.envio ? { quemRecebe: v.envio.pessoas.map((p) => ({ nome: p.nome, cuida: p.cuida, recebe: p.frase })), ...(v.envio.impede ? { naoSaiAgora: v.envio.impede.frase } : { linkValeAte: v.envio.valeAte.escrito }) } : {}),
      ...(v.mandado ? {
        mandadoEm: quando(v.mandado.em),
        escritorio: v.mandado.pessoas.map((p) => ({
          nome: p.nome, cuida: p.cuida, recebeu: p.recebeu, abriu: p.abriu ? quando(p.abriu.em) : 'ainda não abriu',
          confirmou: p.confirmouEm ? `${quando(p.confirmouEm)}${p.espera === 'correcao' ? ', e falta confirmar a correção' : ''}` : 'ainda não confirmou', link: p.link.frase,
        })),
      } : {}),
      ...(v.correcao ? { correcaoPorMandar: v.correcao.para.length ? `Vai para ${nomes(v.correcao.para.map((p) => p.nome), 5)}.` : 'Falta alguém do escritório que cuide do que mudou, com o contato conferido.' } : {}),
      ...(abertas.length ? { perguntasSemResposta: abertas.map((p) => ({ quem: p.nome, escreveu: deFora(p.texto, 600) })) } : {}),
      ...(chegou.guias || chegou.contracheques ? {
        chegouDoEscritorio: {
          ...(chegou.guias ? { guiasAConferir: chegou.guias, ondeConferir: 'Financeiro › Impostos e obrigações' } : {}),
          ...(chegou.contracheques ? { contracheques: chegou.contracheques, ondeBaixar: NA_TELA } : {}),
        },
      } : {}),
    },
  };
}

/** O dinheiro vai em reais e em número: é assim que a resposta confere de onde ele veio (ERR-523). */
const aSecao = (s: ParteNaTela['secoes'][number]): Record<string, unknown> => ({
  titulo: s.titulo, ...(s.texto ? { texto: s.texto } : {}),
  ...(s.linhas.length ? {
    linhas: s.linhas.map((l) => ({
      oQue: l.rotulo, ...(l.centavos !== null ? { reais: reais(l.centavos) } : l.valor ? { valor: l.valor } : {}), ...(l.detalhe ? { detalhe: l.detalhe } : {}), ...(l.marca ? { marca: l.marca.texto } : {}),
    })),
  } : {}),
});

/** Uma parte, linha a linha, como a gaveta da tela mostra. */
export const aParteNaConversa = (p: ParteNaTela): NaConversa => ({
  ok: true, rota: ROTA_DO_MES,
  dados: {
    parte: p.nome, de: p.sub, situacao: p.rotulo, resumo: [p.topo.titulo, p.topo.texto].filter(Boolean).join('. '), ...(p.faltas.length ? { falta: p.faltas.map((f) => f.texto) } : {}),
    ...(p.mudou.length ? { mudouDepoisDoEnvio: p.mudou.map(oQueMudou) } : {}), secoes: p.secoes.map(aSecao),
  },
});

// ─── Mandar ───────────────────────────────────────────────────────────────────────

const naTela = (erro: string): SemPronto => ({ erro, rota: ROTA_DO_MES });
const doMes = (v: Pick<MesDoPresidente, 'mes'>): string => mesEscrito(v.mes);

/** O que o PIN vai autorizar: a quem vai, o que cada pessoa abre, o que vai faltando e até quando o link vale. */
export function paraMandar(v: MesDoPresidente, hoje: string): Pronto | SemPronto {
  if (v.mandado) {
    const [em, mais] = [diaEscrito(dataNoFuso(new Date(v.mandado.em)), hoje), v.correcao ? ' O que mudou desde então vai como correção: use pacote_corrigir.' : ''];
    return { erro: `${comMaiuscula(doMes(v))} já foi mandado em ${em}.${mais}` };
  }
  if (!v.envio) return naTela(`Falta escolher quem recebe no escritório. Isso é na tela, em ${NA_TELA}.`);
  if (v.envio.impede) return naTela(v.envio.impede.frase);
  if (v.envio.digite) return naTela(`O primeiro envio da empresa é na tela, em ${NA_TELA}: lá a pessoa confere quem recebe, digita a confirmação e usa o PIN.`);
  const { pessoas, falta, semQuemReceba, esperando, dica, valeAte } = v.envio;
  return {
    titulo: `Mandar o pacote de ${doMes(v)} à contabilidade`, alvo: v.mes, ditado: { mes: v.mes, versao: v.envio.versao },
    linhas: [
      ...pessoas.map((p) => `${p.nome} abre: ${p.frase}.`),
      ...(falta ? [`${falta.titulo}:`, ...cabem(falta.lista.map((f) => `• ${f.nome}. ${semPonto(f.texto)}.`), 'parte', 'partes')] : ['Nada falta.']),
      ...(semQuemReceba.length ? [`Ninguém recebe, e não vai: ${nomes(semQuemReceba.map((p) => p.nome), 5)}.`] : []),
      ...(esperando.length ? [`Ainda sem o contato conferido, e não ${esperando.length === 1 ? 'recebe' : 'recebem'}: ${nomes(esperando.map((p) => soONome(p.nome)), 5)}.`] : []),
      ...(dica ? [dica] : []),
      `O link vale até ${valeAte.escrito}.`,
    ],
  };
}

/** As linhas que mudaram, com o antes e o depois, e a quem elas vão. */
export function paraCorrigir(v: MesDoPresidente): Pronto | SemPronto {
  if (!v.mandado) return { erro: `${comMaiuscula(doMes(v))} ainda não foi mandado: não há o que corrigir. O envio do mês é pacote_mandar.` };
  if (!v.correcao) return { erro: `Nada mudou em ${doMes(v)} depois do envio: não há correção para mandar.` };
  if (!v.correcao.para.length) return naTela(`Falta alguém do escritório que cuide do que mudou, com o contato conferido. Isso é na tela, em ${NA_TELA}.`);
  return {
    titulo: `Mandar a correção de ${doMes(v)}`, alvo: v.mes, ditado: { mes: v.mes, versao: v.correcao.versao },
    linhas: [
      ...cabem(v.mudou.map((m) => `• ${oQueMudou(m)}.`), 'linha', 'linhas'),
      ...v.correcao.para.map((p) => `Vai para ${p.nome}${p.novas ? `, junto com ${p.novas}, que ainda não tinha recebido` : ''}.`),
      'Vai só o que mudou. O pacote do mês continua o mesmo.',
    ],
  };
}

// ─── Responder, cobrar e avisar ─────────────────────────────────────────────────────────────

export type PerguntaDoMes = Pergunta & { mes: string };
/** Quanto do texto cabe na mensagem com os botões, com a pergunta junto. */
const DA_RESPOSTA = 500;
const DA_PERGUNTA = 250;

/** `abertas`: as que ninguém respondeu, dos meses que ainda se comparam. A IA diz de quem é; sem dizer, vale a única. */
export function paraResponder(abertas: readonly PerguntaDoMes[], pedido: { quem: string; texto: string; pergunta?: string }): Pronto | SemPronto {
  if (!abertas.length) return { erro: 'O escritório não tem pergunta esperando resposta.' };
  const dela = pedido.pergunta ? abertas.filter((p) => p.id === pedido.pergunta) : pedido.quem ? abertas.filter((p) => mesmoNome(p.nome, pedido.quem)) : abertas;
  if (!dela.length) return { erro: pedido.pergunta ? 'Esta pergunta já foi respondida.' : `Não há pergunta de ${deFora(pedido.quem, 60)} sem resposta. Quem escreveu: ${nomes([...new Set(abertas.map((p) => p.nome))], 5)}.` };
  if (dela.length > 1 && !pedido.quem) return { erro: `Mais de uma pergunta espera resposta. Pergunte de quem é: ${nomes([...new Set(dela.map((p) => p.nome))], 5)}.` };
  const [p] = dela;
  const t = daPessoa(pedido.texto, DA_RESPOSTA + 1);
  if (!t) return { erro: `Falta o que responder. ${soONome(p.nome)} escreveu: "${deFora(p.texto, 600)}"` };
  if (t.length > DA_RESPOSTA) return naTela(`A resposta não cabe numa mensagem com botões. Escreva em até ${DA_RESPOSTA} letras, ou responda na tela, em ${NA_TELA}.`);
  if (dizOQueAPessoaTem(t)) return { erro: 'A resposta diz o que alguém tem, e isso não vai à contabilidade por aqui. Refaça só com as datas: o dia em que a pessoa saiu e o dia em que volta.' };
  return {
    titulo: `Responder a ${soONome(p.nome)}, na página do pacote de ${mesEscrito(p.mes)}`, alvo: p.id, ditado: { mes: p.mes, pergunta: p.id, versao: p.versao, texto: t },
    linhas: [`${soONome(p.nome)} escreveu: "${deFora(p.texto, DA_PERGUNTA)}"`, `A resposta: "${t}"`],
  };
}

const semAcento = (t: string): string => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
/** "Rita", "a Rita" e "Rita Moraes" são a mesma pessoa. */
const mesmoNome = (nome: string, dito: string): boolean => {
  const [n, d] = [semAcento(nome).split(/\s+/), semAcento(dito).split(/\s+/).filter((x) => !['a', 'o', 'da', 'do'].includes(x))];
  return d.length > 0 && d.every((x) => n.includes(x));
};

/** O recibo que falta, com o e-mail da tela à vista. */
export function paraCobrar(v: MesDoPresidente, pedido: { quem: string; pessoa?: string }): Pronto | SemPronto {
  if (!v.mandado) return { erro: `${comMaiuscula(doMes(v))} ainda não foi mandado: não há recibo para cobrar.` };
  const devem = v.mandado.pessoas.filter((p) => p.cobrar);
  const dela = pedido.pessoa ? devem.filter((p) => p.id === pedido.pessoa) : pedido.quem ? devem.filter((p) => mesmoNome(p.nome, pedido.quem)) : devem;
  if (!dela.length) {
    const quem = v.mandado.pessoas.find((p) => (pedido.pessoa ? p.id === pedido.pessoa : mesmoNome(p.nome, pedido.quem)));
    if (quem?.espera) return naTela(`O link de ${soONome(quem.nome)} não abre mais, e cobrar não adianta: mande outro na tela, em ${NA_TELA}.`);
    return { erro: quem ? `${soONome(quem.nome)} já confirmou.` : `Ninguém do escritório está devendo o recibo de ${doMes(v)}${pedido.quem ? ' com esse nome' : ''}.` };
  }
  if (dela.length > 1) return { erro: `Mais de uma pessoa ainda não confirmou. Pergunte de quem é: ${nomes(dela.map((p) => p.nome), 5)}.` };
  const [p] = dela;
  if (!p.cobrar!.pode) return { erro: p.cobrar!.porque! };
  return {
    titulo: `Cobrar o recibo de ${soONome(p.nome)}, por e-mail`, alvo: `${v.mes}:${p.id}`, ditado: { mes: v.mes, pessoa: p.id, texto: p.cobrar!.texto },
    linhas: [`"${p.cobrar!.texto}"`],
  };
}

/** "Me avise quando fechar". `montadoEm`: o Regem já leu este mês. */
export function paraAvisar(v: MesDoPresidente): Pronto | SemPronto {
  if (v.mandado) return { erro: `${comMaiuscula(doMes(v))} já foi mandado.` };
  if (!v.envio) return naTela(`O pacote ainda não começou: falta escolher quem recebe no escritório, em ${NA_TELA}.`);
  if (!v.envio.falta) return { erro: `Nada falta em ${doMes(v)}: o pacote já pode ir.` };
  return { titulo: `Avisar você quando nada mais faltar em ${doMes(v)}`, alvo: v.mes, ditado: { mes: v.mes }, linhas: [`${v.envio.falta.titulo.replace(/^Vai faltando (\d+)/, (_, n) => `Hoje ${n === '1' ? 'falta' : 'faltam'} ${n}`)}.`, 'Eu não mando sozinho: quando fechar, você decide.'] };
}

// ─── O que se diz depois ─────────────────────────────────────────────────────────────────

/** Depois do PIN: o que saiu, quem abre o quê e até quando. `valeAte`: o dia. */
export const mandadoNaConversa = (saiu: string, pessoas: readonly { nome: string; frase: string }[], valeAte: string | null, hoje: string): string =>
  [saiu, ...pessoas.map((p) => `${soONome(p.nome)} abre ${p.frase}.`), ...(valeAte ? [`O link vale até ${diaEscrito(valeAte, hoje)}.`] : [])].join(' ');
