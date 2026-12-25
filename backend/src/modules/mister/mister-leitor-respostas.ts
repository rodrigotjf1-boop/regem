import { VALE_OLHAR } from '../vencimentos/leitor/consumo';
import { conferirFalado, datasFaladas, lugarFalado, semRespostaFalada } from '../vencimentos/leitor/ficha-falada';
import type { LeitorConsultaService, SerieDeConsumo } from '../vencimentos/leitor/leitor-consulta.service';
import type { TipoDeConsumo } from '../vencimentos/leitor/leitor.regras';
import { dataNaTela, ehReservada, tipoDePapel } from '../vencimentos/vencimentos.regras';
import { semLinksNoTexto, semValoresNoTexto, type NivelDoMister } from './mister-agente.regras';
import { comoCorrigir, papelFalado, tipoDito, type Correcao, type Limpar } from './mister-leitor';
import type { PapelDaCaixa } from './mister-leitor-caixa.service';
import { NAO_DEU_NO_PAPEL as NAO, SITUACAO_DO_PAPEL, SITUACAO_DO_RECUSADO } from './mister-leitor-ferramentas';
import { primeiroNome } from './mister.regras';

// O QUE A IA RECEBE DOS PAPÉIS DA LOJA (leitor de documentos, fase LD3) — só a forma da resposta. Quem lê o banco é o
// `MisterLeitorConsultaService`; a avaliação do Mister monta a loja de teste por estas MESMAS funções (ERR-639). Tudo o que sai daqui são os
// campos conferidos, em formato fechado, com o lugar de cada um no papel: dado, nunca ordem.

const doTexto = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
/** O papel e a correção, como a IA mandou. */
export const papelPedido = (en: Record<string, unknown>): string => doTexto(en.papel, 120);
export const correcaoPedida = (en: Record<string, unknown>): Correcao => ({
  campo: doTexto(en.campo, 60),
  partes: (Array.isArray(en.partes) ? en.partes : [])
    .slice(0, 8)
    .filter((x) => x && typeof x === 'object')
    .map((x: { parte?: unknown; valor?: unknown }) => ({ parte: doTexto(x.parte, 40), valor: doTexto(x.valor, 300) })),
});

/** O que esta pessoa não recebe na conversa: o link, sempre; sem "Ver valores em R$", o dinheiro. */
export const limparPara =
  (verValores: boolean): Limpar =>
  (texto) =>
    verValores ? semLinksNoTexto(texto) : semValoresNoTexto(semLinksNoTexto(texto));

/** O mesmo corte do cartão em tudo o que vai à IA. */
export function limparTudo(v: unknown, limpar: Limpar): unknown {
  if (typeof v === 'string') return limpar(v);
  if (Array.isArray(v)) return v.map((x) => limparTudo(x, limpar));
  return v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, limparTudo(x, limpar)])) : v;
}

/** O papel que ainda não está guardado: em que pé está, o que ele diz e o que a pessoa pode corrigir. */
export function papelQueChegou({ base, p, v, motivo }: Pick<PapelDaCaixa, 'base' | 'p' | 'v' | 'motivo'>, recusado: boolean): Record<string, unknown> {
  const x = p ?? base;
  const soltos = [
    { campo: 'numero', rotulo: 'Número', texto: x.numero },
    { campo: 'orgao', rotulo: 'Quem emitiu', texto: x.orgao },
    { campo: 'data', rotulo: 'Vencimento', texto: x.venceEm && dataNaTela(x.venceEm) },
  ].filter((c) => c.texto);
  return {
    papel: papelFalado(x.tipo),
    loja: x.loja ?? 'ainda não se sabe',
    ...(x.mandadoPor ? { quemMandou: primeiroNome(x.mandadoPor) } : {}),
    situacao: motivo ?? (recusado ? SITUACAO_DO_RECUSADO : SITUACAO_DO_PAPEL[x.fase]),
    ...(x.fase === 'preco' ? { paginas: x.paginas ?? x.aLer } : {}),
    ...(x.fase === 'suspeito' && x.aviso ? { porque: x.aviso.linhas } : {}),
    ...(x.fase === 'lido'
      ? {
          leu: x.ficha ? x.ficha.campos.map((c) => ({ campo: c.chave, rotulo: c.rotulo, texto: c.texto, onde: c.origem === 'papel' ? lugarFalado(c) : 'preenchido à mão' })) : soltos,
          semResposta: (x.ficha?.perguntas ?? []).map((q) => ({ campo: q.chave, ...semRespostaFalada([q])[0], ...(q.leituras.length ? { leituras: q.leituras.map((l) => l.texto) } : {}) })),
          datas: datasFaladas(v.datas),
          conferir: conferirFalado(v.conferir),
          ...(p ? { paraCorrigir: comoCorrigir(p) } : {}),
        }
      : {}),
  };
}

/** O que a consulta das fichas devolve. */
export type FichasAchadas = Awaited<ReturnType<LeitorConsultaService['fichas']>>;

/** "Contrato do aluguel · Loja Centro". */
export const nomesDosPapeis = (l: readonly { papel: string; loja: string }[]): string[] => l.map((p) => `${p.papel} · ${p.loja}`);

/** Da conta de consumo, só a mais nova: os outros meses vêm somados, em `consumo`. */
export const osQueRespondem = (g: FichasAchadas, consumo: TipoDeConsumo | null): FichasAchadas['papeis'] => (consumo ? g.papeis.slice(0, 1) : g.papeis);

/** Os papéis guardados que respondem à pergunta. Quando a pessoa não disse qual, só os nomes, para ela escolher. */
export function papeisGuardados(g: FichasAchadas, disse: boolean, consumo: TipoDeConsumo | null): Record<string, unknown> {
  if (!disse) return g.quantos ? { papeisGuardados: [...nomesDosPapeis(g.papeis), ...nomesDosPapeis(g.aindaSemLer).map((n) => `${n} (ainda sem ler)`)], quantosGuardados: g.quantos } : {};
  const papeis = osQueRespondem(g, consumo);
  return {
    ...(papeis.length ? { papeis: papeis.map(({ papelId: _id, ...p }) => p) } : {}),
    ...(g.aindaSemLer.length ? { aindaSemLer: nomesDosPapeis(g.aindaSemLer) } : {}),
    ...(!consumo && g.quantos > g.papeis.length + g.aindaSemLer.length ? { quantosAchados: g.quantos } : {}),
  };
}

/** O consumo por dia de leitura: treze meses de uma loja, ou os três últimos de cada uma. */
export function consumoFalado(series: readonly SerieDeConsumo[]): Record<string, unknown> {
  if (!series.length) return {};
  return {
    consumo: series.map((s) => ({
      loja: s.loja,
      conta: s.nome,
      comparado: s.frase,
      acimaDoNormal: s.acimaDoNormal,
      ...(s.acimaDoNormal ? { oQueOlhar: VALE_OLHAR[s.tipo] } : {}),
      porMes: s.meses.slice(series.length > 1 ? -3 : -13).map((m) => ({ mes: m.nome, dias: m.dias, consumo: m.consumoEmTexto, porDia: m.porDiaEmTexto, valorEmReais: m.valor, contraOAnoAntes: m.mudou === null ? null : `${m.mudou}%` })),
    })),
  };
}

/** Ao gerente que pergunta por um papel que é só do presidente, nem sim nem não: só quem vê. */
export function nadaAchado(nivel: NivelDoMister, papel: string): string {
  const tipo = tipoDito(papel);
  if (nivel === 'presidente' || (tipo && !ehReservada(tipoDePapel(tipo)?.categoria))) return NAO.nada;
  return tipo ? NAO.soDoPresidente : `${NAO.nada} ${NAO.soDoPresidente}`;
}
