import * as fs from 'fs';
import * as path from 'path';
import type { Caso } from './caso';
import { DiasDeFolga, FOLGA_DE_FABRICA, Orgao, Prazo, Responde, SEM_PONTOS, TipoDoCaso, contarCaso } from './fiscalizacao.regras';

const PROTOTIPO = path.join(__dirname, '..', '..', '..', '..', 'mockups', 'regem-quando-o-fiscal-chega.html');

/**
 * SÓ PARA AS SPECS: roda o PRÓPRIO script do protótipo (`mockups/regem-quando-o-fiscal-chega.html`) e devolve o que se pedir dele — os papéis, as
 * datas, a ordem, as frases —, sem copiar número nenhum. Só os trechos que fazem conta e texto: nada ali toca na página.
 */
function trechoDoScript(): (de: string, ate: string) => string {
  const script = /<script>([\s\S]*?)<\/script>/.exec(fs.readFileSync(PROTOTIPO, 'utf8'))?.[1] ?? '';
  return (de, ate) => {
    const [ini, fim] = [script.indexOf(de), script.indexOf(ate)];
    if (ini < 0 || fim < ini) throw new Error('o script do protótipo mudou de forma: a prova por ele precisa ser refeita');
    return script.slice(ini, fim);
  };
}
export function noDesenho<T>(devolve: string): T {
  const trecho = trechoDoScript();
  const contas = trecho("var HOJE = '", '/* ── a planilha de temperatura');
  const eventos = trecho('function faltamMandar()', 'function render() {');
  const topo = trecho('function topoCaso(c)', 'function renderPasta() {');
  const visita = trecho('var PAPEIS = {', '/* ── os prazos ── */');
  // eslint-disable-next-line @typescript-eslint/no-implied-eval
  return new Function(`${contas}\n${eventos}\n${topo}\n${visita}\nreturn ${devolve};`)() as T;
}

/** O mesmo, para a pasta (QF3): a planilha de temperatura, as bebidas, as notas, os três blocos e o texto de cada papel. */
export function daPastaNoDesenho<T>(devolve: string): T {
  const trecho = trechoDoScript();
  const contas = trecho("var HOJE = '", '/* ── os papéis que cada fiscal costuma pedir');
  const pasta = trecho('var ENV = {', 'function topoCaso(c)');
  const texto = trecho('function textoDe(id)', 'function montarDlg(o)');
  // eslint-disable-next-line @typescript-eslint/no-implied-eval
  return new Function(`${contas}\n${pasta}\n${texto}\nreturn ${devolve};`)() as T;
}

export interface VisitaNoDesenho {
  faixa: { tom: string; titulo: string; texto: string };
  /** "A Vigilância costuma pedir:". */
  costuma: string;
  papeis: { nome: string; sub: string; tom: string; rotulo: string }[];
  nota: string;
}
/** A tela "O fiscal está aqui" do desenho, com o fiscal e o momento escolhidos: roda o `renderAqui` numa página de mentira e lê o que ele escreveu nela. */
export function visitaNoDesenho(quem: 'vigi' | 'procon' | 'trab' | 'bomb', momento: 'chegou' | 'olha' | 'foi' = 'chegou'): VisitaNoDesenho {
  const h = noDesenho<{ faixa: string; papeis: string }>(`(function () {
    var pagina = {};
    $ = function (id) { return pagina[id] || (pagina[id] = {}); };
    estado['a-quem'] = '${quem}';
    estado['a-mom'] = '${momento}';
    renderAqui();
    return { faixa: pagina['a-faixa'].innerHTML, papeis: pagina['a-papeis'].innerHTML };
  })()`);
  // Os números de referência do plano ("AE-78") não vão para a tela.
  const semRef = (t: string): string => t.replace(/<span class="ref">[^<]*<\/span>/g, '');
  const limpo = (t: string): string => t.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
  const [, tom, titulo, texto] = /<div class="aviso-faixa (\w+)"><b>([\s\S]*?)<\/b><span>([\s\S]*?)<\/span>/.exec(h.faixa) ?? [];
  const papeis = [...semRef(h.papeis).matchAll(/<li><span class="p-nome">([\s\S]*?)<small>([\s\S]*?)<\/small><\/span><span class="p-lado"><span class="chip (\w+)">([\s\S]*?)<\/span>/g)];
  return {
    faixa: { tom, titulo: limpo(titulo), texto: limpo(texto) }, costuma: limpo(/<p>([\s\S]*?)<\/p>/.exec(h.papeis)![1]),
    papeis: papeis.map((p) => ({ nome: limpo(p[1]), sub: limpo(p[2]), tom: p[3], rotulo: limpo(p[4]) })), nota: limpo(/<p class="dica">([\s\S]*?)<\/p>/.exec(h.papeis)![1]),
  };
}

interface DoDesenho {
  hoje: string;
  agora: string;
  casos: {
    id: string; l: string; orgao: string; que: string; num: string; em: string; hora: string; prazo: [number, string] | null; para: Responde; assunto: string; chegou?: string; entregue?: string; protocolo?: string;
    feito?: string;
  }[];
  tarefas: { c: string; fez: string }[];
}
const D = noDesenho<DoDesenho>('{ hoje: HOJE, agora: AGORA, casos: CASOS, tarefas: TAR }');

const ORGAO: Record<string, Orgao> = { Procon: 'procon', 'Vigilância Sanitária': 'vigilancia', 'Fiscal do trabalho': 'trabalho', Bombeiros: 'bombeiros', 'Fiscal da balança': 'balanca' };
const TIPO: Record<string, TipoDoCaso> = { 'Auto de infração': 'auto', Advertência: 'auto', 'Só orientou': 'orientacao' };
const UNIDADE = { horas: 'horas', corridos: 'dias', uteis: 'dias_uteis' } as const;
const LOJA: Record<string, string> = { centro: 'Loja Centro', norte: 'Loja Norte' };

/** O "agora" do desenho: quinta, 08/04/2027, às 10:20. */
export const AGORA = { dia: D.hoje, hora: D.agora };
export const IDS = D.casos.map((c) => c.id);

/** Um papel do desenho, como o servidor o lê. `mudar` troca o que o teste quiser antes da conta. */
export function doDesenho(id: string, mudar: Partial<Caso> = {}, agora = AGORA, feriados: readonly string[] = [], folga: DiasDeFolga = FOLGA_DE_FABRICA): Caso {
  const c = D.casos.find((x) => x.id === id);
  if (!c) throw new Error(`o protótipo não tem o papel ${id}`);
  const daqui = D.tarefas.filter((t) => t.c === id);
  const feitas = daqui.filter((t) => t.fez).map((t) => t.fez).sort();
  const prazo: Prazo | null = c.prazo ? { quantos: c.prazo[0], unidade: UNIDADE[c.prazo[1] as keyof typeof UNIDADE] } : 'sem';
  const lido = {
    id, versao: 1, papel: c.prazo ? 'papel' : 'sem_papel', temPapel: !!c.prazo, papelId: c.prazo ? id : null, mandadoId: null, visitaId: null, lojaId: c.l, loja: LOJA[c.l], orgao: ORGAO[c.orgao], orgaoNome: null,
    tipo: TIPO[c.que] ?? 'informacao', numero: c.num || null, assunto: c.assunto, responde: c.para, recebidoDia: c.em, recebidoHora: c.hora || null, caixaDia: c.chegou ?? null, prazo, multa: null, desconto: null,
    protocolo: c.protocolo ?? null, entregueDia: c.entregue ?? null, entreguePor: c.entregue ? c.para : null, decisao: null, decisaoValor: null, multaPaga: false, encerradoDia: null, rodada: 0,
    pontos: { ...SEM_PONTOS, total: daqui.length, feitos: feitas.length, arrumadoDia: feitas.length === daqui.length ? (feitas[feitas.length - 1] ?? null) : null }, agora, feriados, ...mudar,
  } as Omit<Caso, 'ultimo' | 'seguro' | 'situacao'>;
  return contarCaso(lido, folga, agora, feriados) as Caso;
}
