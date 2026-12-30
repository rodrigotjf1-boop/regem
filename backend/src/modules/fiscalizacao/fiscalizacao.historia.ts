import { naLoja, quemFez } from '../dados-da-loja/dados.frases';
import type { Nomes } from './caso';
import type { CasoDoBanco, PontoLido } from './casos.leitura';
import type { EventoLido } from './fiscalizacao.comum';
import { diaCurto, oQueSai, plural, quemResponde, reais } from './fiscalizacao.frases';
import { NOME_DO_ORGAO, type Orgao, type Responde } from './fiscalizacao.regras';
import { dizerPasso, NA_GAVETA } from './pasta.historia';
import type { EventoDaPasta } from './pasta.linha';

// "O QUE ACONTECEU", na gaveta do papel (QF1): a frase de cada passo, na ordem em que foi anotado. Função pura: o banco guarda o tipo e um detalhe de escolha
// fechada, e a frase nasce aqui. O que foi feito fora daqui (o papel guardado e encerrado em Vencimentos, a tarefa concluída em Tarefas) entra pela
// própria data, para a história não ficar com buraco.
//
// Tudo se desfaz, e o passo desfeito continua escrito: a história nunca volta atrás.

export interface LinhaDaHistoria { quando: string; texto: string }
export interface DaHistoria {
  eventos: readonly EventoLido[];
  pontos: readonly PontoLido[];
  /** O que saiu para quem responde (QF3). A história inteira da pasta está na tela dela. */
  pasta?: readonly EventoDaPasta[];
  nomes: Nomes;
  /** Quem está lendo: o que foi ele aparece como "Você". */
  eu: string;
  fuso: string | null;
}

const NOME_DO_CAMPO: Record<string, string> = {
  orgao: 'o órgão', tipo: 'o tipo', responde: 'quem responde', assunto: 'o assunto', recebido: 'quando chegou', caixa: 'o dia da caixa', prazo: 'o prazo', multa: 'a multa', numero: 'o número',
};
/** "o prazo, a multa e o número". */
const comE = (l: readonly string[]): string => (l.length < 2 ? (l[0] ?? '') : `${l.slice(0, -1).join(', ')} e ${l[l.length - 1]}`);

/** O dia dito (o da entrega, o do conserto) manda; quando é outro, diz também em que dia anotaram. */
interface Passo { em: Date; dia: string | null; texto: string }

export function contarAHistoria(c: CasoDoBanco, h: DaHistoria): LinhaDaHistoria[] {
  const hoje = c.agora.dia;
  const passos: Passo[] = [];
  if (c.papel !== 'sem_papel' && !h.eventos.some((e) => e.tipo === 'papel_mandado')) {
    const quem = quemFez(c.entrouPorId, c.entrouPor, h.eu);
    passos.push({ em: c.entrouEm, dia: null, texto: c.veioDaCaixa ? `${quem} mandou o papel ao presidente` : `${quem} guardou o papel em Vencimentos` });
  }
  passos.push(...dosEventos(c, h));
  for (const e of h.pasta ?? []) if (NA_GAVETA.has(e.tipo)) passos.push({ em: e.em, dia: null, texto: dizerPasso(e, quemFez(e.porId, e.porNome, h.eu), hoje) });
  // Encerrado em Vencimentos antes de a Fiscalização existir: não ficou evento nenhum.
  const entrega = h.eventos.filter((e) => e.tipo === 'entregou' || (e.tipo === 'desfez' && e.detalhe.passo === 'protocolo')).pop();
  if (c.encerrado && c.encerradoEm && entrega?.tipo !== 'entregou') {
    passos.push({ em: c.encerradoEm, dia: c.entregueDia, texto: `${c.multaPaga ? 'A multa foi paga' : `A ${oQueSai(c.tipo)} foi entregue${oProtocolo(c.protocolo)}`}${EM_VENCIMENTOS}` });
  }
  for (const p of h.pontos) {
    if (p.pelaTarefa && p.feitoEm) passos.push({ em: p.feitoEm, dia: p.feitoDia, texto: `${quemFez(p.feitoPorId, p.feitoPor, h.eu)} arrumou: ${p.texto}${p.comFoto ? ', com foto' : ''}` });
  }
  const linhas = passos.sort((a, b) => a.em.getTime() - b.em.getTime()).map((p) => {
    const anotado = naLoja(p.em, h.fuso);
    if (p.dia && p.dia !== anotado.dia) return { quando: diaCurto(p.dia, hoje), texto: `${p.texto}. Anotado em ${diaCurto(anotado.dia, hoje)}` };
    return { quando: `${diaCurto(anotado.dia, hoje)}, ${anotado.hora}`, texto: p.texto };
  });
  return c.caixaDia ? [{ quando: diaCurto(c.caixaDia, hoje), texto: 'O aviso entrou na caixa do Ministério do Trabalho' }, ...linhas] : linhas;
}

const EM_VENCIMENTOS = ', pela tela de Vencimentos';
const oProtocolo = (n: unknown): string => (n ? `, com o protocolo ${String(n)}` : ', sem número de protocolo');

function dosEventos(c: CasoDoBanco, h: DaHistoria): Passo[] {
  const l: Passo[] = [];
  let fotos: { quem: string | null; n: number; passo: Passo } | null = null;
  for (const e of h.eventos) {
    const quem = quemFez(e.porId, e.porNome, h.eu);
    // As fotos seguidas da mesma pessoa são uma linha só, com a hora da primeira.
    if (e.tipo === 'foto' && !e.ponto) {
      if (fotos && fotos.quem === e.porId) fotos.n++;
      else l.push((fotos = { quem: e.porId, n: 1, passo: { em: e.em, dia: e.dia, texto: '' } }).passo);
      fotos.passo.texto = `${quem} tirou ${plural(fotos.n, 'foto', 'fotos')}`;
      continue;
    }
    fotos = null;
    const texto = fraseDoEvento(e, quem, c, h.nomes);
    if (texto) l.push({ em: e.em, dia: e.dia, texto });
  }
  return l;
}

function fraseDoEvento(e: EventoLido, quem: string, c: CasoDoBanco, nomes: Nomes): string {
  const d = e.detalhe;
  const saiu = oQueSai(c.tipo);
  const onde = d.onde === 'vencimentos' ? EM_VENCIMENTOS : '';
  switch (e.tipo) {
    case 'visita_comecou': return `${quem} avisou que o fiscal chegou`;
    case 'visita_mudou': return d.saiu === false ? `${quem} corrigiu: o fiscal ainda estava na loja` : `${quem} corrigiu o órgão: ${NOME_DO_ORGAO[d.orgao as Orgao] ?? NOME_DO_ORGAO.outro}`;
    case 'fiscal_anotado': return `${quem} anotou quem é o fiscal`;
    case 'foto': return `${quem} pôs a foto de como ficou: ${e.ponto}`;
    case 'pergunta': return `O fiscal perguntou: "${e.texto}"`;
    case 'saiu': return 'O fiscal foi embora';
    case 'papel_mandado': return `${quem} mandou o papel`;
    case 'orientou': return 'O fiscal só orientou, sem deixar papel';
    case 'engano': return `${quem} disse que foi engano`;
    case 'conferiu': return `${quem} conferiu o papel e guardou com as datas`;
    case 'mudou': return `${quem} mudou ${comE(((d.campos ?? []) as string[]).map((x) => NOME_DO_CAMPO[x] ?? x))}${onde}`;
    case 'ponto_novo': return `${quem} pôs ${plural(Number(d.quantos) || 1, 'coisa', 'coisas')} na lista da loja`;
    case 'ponto_feito': return `${quem} arrumou: ${e.ponto}${d.comFoto ? ', com foto' : ''}`;
    case 'ponto_desfeito': return `${quem} voltou para a lista: ${e.ponto}`;
    case 'ponto_tirado': return `${quem} tirou da lista: ${e.ponto}`;
    case 'entregou':
      if (d.como === 'multa') return `A multa foi paga${onde}`;
      return `${d.quem ? `${quemResponde(d.quem as Responde, nomes)} entregou a ${saiu}` : `A ${saiu} foi entregue`}${oProtocolo(d.protocolo)}${onde}`;
    case 'decidiu':
      if (d.como === 'mais_papeis') return 'O órgão pediu mais papéis, e abriu um prazo novo';
      if (d.como === 'multa') return `A multa ficou${d.valor ? `, de ${reais(Number(d.valor))}` : ''}${d.recurso ? ', e abriu o prazo do recurso' : ''}`;
      return `A ${saiu} foi aceita`;
    case 'desfez': return `${quem} desfez ${d.passo === 'decisao' ? 'a decisão' : 'a entrega'}${onde}`;
  }
}
