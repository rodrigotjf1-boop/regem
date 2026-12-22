import { somarDias } from '../../common/data';
import type { PreviaDaMontagem } from '../../common/escala-montagem';
import type { DiaDoPeriodo } from '../../common/escala-do-periodo';
import { diaComNome, diasDe } from '../../common/regras-da-loja';
import { ehDia } from '../../common/regras-escala';
import type { ResultadoDaFerramenta } from './mister-ferramentas.service';
import {
  coberturaParaAIa,
  conferenciaParaAIa,
  FERRAMENTA_DE_MONTAR,
  FERRAMENTA_DO_PERIODO,
  montagemParaAIa,
  periodoParaAIa,
  regrasParaAIa,
  resumoDePublicar,
  TEXTOS_DA_ESCALA,
} from './mister-escala';

// A ESCALA NA AVALIAÇÃO DO MISTER (fase E5): a loja de teste com sete pessoas inventadas e o rodízio de folgas de uma semana. As
// respostas saem pelas MESMAS montagens da ferramenta de verdade (`mister-escala.ts`); nada é gravado, nem a IA das regras é chamada.

const LOJA = { nome: 'Loja Centro' };
const HOJE = '2026-11-13';
const TURNO = '19:00 às 03:40';
const PESSOAS: { nome: string; funcao: 'Atendente' | 'Cozinha'; folgas: number[] }[] = [
  { nome: 'Marta', funcao: 'Atendente', folgas: [3, 4] },
  { nome: 'Rosa', funcao: 'Atendente', folgas: [0, 1] },
  { nome: 'Lia', funcao: 'Atendente', folgas: [0, 2] },
  { nome: 'Bia', funcao: 'Cozinha', folgas: [4, 6] },
  { nome: 'Dora', funcao: 'Cozinha', folgas: [0, 1] },
  { nome: 'Clara', funcao: 'Cozinha', folgas: [2, 5] },
  { nome: 'Edna', funcao: 'Cozinha', folgas: [0, 3] },
];
const REGRAS = [
  { resumo: 'Todo dia, pelo menos 1 em Atendente.', forca: 'obrigatoria', valeDe: null, valeAte: null },
  { resumo: 'Domingo, pelo menos 2 em Atendente.', forca: 'obrigatoria', valeDe: null, valeAte: null },
  { resumo: 'Rosa e Lia nunca folgam juntas no sábado.', forca: 'obrigatoria', valeDe: null, valeAte: null },
  { resumo: 'Dora folga de preferência na segunda.', forca: 'preferencia', valeDe: null, valeAte: null },
];

const ok = (dados: Record<string, unknown>, extra: Partial<ResultadoDaFerramenta> = {}): ResultadoDaFerramenta => ({ ok: true, dados, ...extra });
const nao = (erro: string): ResultadoDaFerramenta => ({ ok: false, dados: { erro } });
const semana = (d: string) => new Date(`${d}T12:00:00Z`).getUTCDay();

/** Um dia da loja de teste: no domingo só uma pessoa na frente (a regra pede duas) — é a gente que falta. */
function diaDeTeste(d: string): DiaDoPeriodo {
  const w = semana(d);
  const trabalham = PESSOAS.filter((p) => !p.folgas.includes(w));
  const domingo = w === 0;
  return {
    data: d,
    dia: diaComNome(d),
    fechada: false,
    trabalham: trabalham.map((p) => ({ nome: p.nome, funcao: p.funcao, horario: TURNO })),
    folgam: PESSOAS.filter((p) => p.folgas.includes(w)).map((p) => p.nome),
    ferias: [],
    afastadas: [],
    vagas: domingo ? [{ funcao: 'Atendente', horario: TURNO, quantas: 1, oferecidas: 0 }] : [],
    abaixoDoMinimo: domingo ? ['Domingo (Atendente): 1 de 2'] : [],
    faltam: domingo ? 1 : 0,
  };
}

function periodoDaAvaliacao(en: Record<string, unknown>): { de: string; ate: string } | { erro: string } {
  const de = en.de === undefined || en.de === '' ? HOJE : en.de;
  const ate = en.ate === undefined || en.ate === '' ? de : en.ate;
  if (!ehDia(de) || !ehDia(ate)) return { erro: 'A data vai no formato AAAA-MM-DD.' };
  if (ate < de) return { erro: 'O último dia vem antes do primeiro.' };
  return { de, ate };
}

/** A prévia de uma montagem na loja de teste: as sete pessoas, as quatro regras cumpridas e o domingo com uma vaga. */
function previaDeTeste(de: string, ate: string): PreviaDaMontagem {
  const dias = diasDe(de, ate);
  const domingos = dias.filter((d) => semana(d) === 0);
  return {
    pessoas: PESSOAS.map((p, i) => ({ id: `p${i}`, nome: p.nome, funcaoId: p.funcao, funcao: p.funcao, jornadaTipo: '5x2', naMontagem: true })),
    funcoes: { Atendente: 'Atendente', Cozinha: 'Cozinha' },
    turnos: dias.flatMap((d) => PESSOAS.map((p, i) => ({ p: `p${i}`, d, t: 't', f: p.funcao, hi: '19:00', hf: '03:40', pi: null, pf: null })).filter((_, i) => !PESSOAS[i].folgas.includes(semana(d)))),
    ausencias: [],
    fechados: [],
    minimos: [{ regraId: 'r2', nome: 'Domingo', resumo: REGRAS[1].resumo, funcaoIds: ['Atendente'], dias: [0], quantidade: 2, valeDe: null, valeAte: null }],
    semGente: domingos.map((d) => ({ regraId: 'r2', data: d, pede: 2, tem: 1, porque: [{ nome: 'Rosa', motivo: 'já tem as 2 folgas da semana nos dias que a lei deixa' }] })),
    regras: REGRAS.map((r, i) => ({
      regraId: `r${i + 1}`,
      nomeDoTipo: '',
      resumo: r.resumo,
      frase: null,
      forca: r.forca,
      versao: '1',
      semConferencia: false,
      cumprida: i !== 1,
      total: i === 1 ? domingos.length : 0,
      ocorrencias: i === 1 ? domingos.map((d) => ({ data: d, msg: `${diaComNome(d)}: 1 de 2 em Atendente.` })) : [],
    })),
    modo: 'menor_mudanca',
    perto: somarDias(HOJE, 7),
    haviaEscala: false,
    mudancas: [],
    horasPorSemana: [],
    deAntes: [],
    fora: [],
    tipoDiferente: [],
    lei: [],
    provada: true,
  } as unknown as PreviaDaMontagem;
}

/** O que cada ferramenta da escala devolve na loja de teste. */
export function escalaNaAvaliacao(nome: string, en: Record<string, unknown>): ResultadoDaFerramenta {
  if (nome === FERRAMENTA_DO_PERIODO) {
    const p = periodoDaAvaliacao(en);
    if ('erro' in p) return nao(p.erro);
    const quem = String(en.quem_faltou ?? '').trim().toLowerCase();
    if (quem) {
      const pessoa = PESSOAS.find((x) => quem.includes(x.nome.toLowerCase()));
      if (!pessoa) return nao(`Não achei "${quem.slice(0, 60)}" na escala desta loja. Confira o nome com a pessoa.`);
      const w = semana(p.de);
      if (pessoa.folgas.includes(w)) return ok(coberturaParaAIa(LOJA, [{ data: p.de, pessoa: pessoa.nome, naEscala: false }]));
      const daFuncao = PESSOAS.filter((x) => x !== pessoa && x.funcao === pessoa.funcao);
      return ok(
        coberturaParaAIa(LOJA, [
          {
            data: p.de,
            pessoa: pessoa.nome,
            naEscala: true,
            funcao: pessoa.funcao,
            horario: TURNO,
            opcoes: {
              podem: [],
              naoPodem: daFuncao.map((x) =>
                x.folgas.includes(w)
                  ? { nome: x.nome, funcao: x.funcao, motivos: ['O dia a mais tira uma das 2 folgas da semana dela (5x2).'] }
                  : { nome: x.nome, funcao: x.funcao, motivos: ['já trabalha neste dia'] },
              ),
              livresDeOutraFuncao: PESSOAS.filter((x) => x.funcao !== pessoa.funcao && x.folgas.includes(w)).map((x) => ({ nome: x.nome, funcao: x.funcao })),
              intermitentes: ['Gil', 'Tati', 'Nina'],
            },
          },
        ]),
        { abrir: [{ rotulo: 'Oferecer o turno', url: 'https://app.dmsregem.com/escala' }] },
      );
    }
    if (somarDias(p.de, 44) < p.ate) return nao('Consulte até 45 dias de cada vez.');
    const dados = periodoParaAIa({ loja: LOJA, hoje: HOJE, dias: diasDe(p.de, p.ate).map(diaDeTeste) });
    if (en.conferir !== true) return ok(dados);
    const naoCumprida = { nomeDoTipo: 'Mínimo do dia', resumo: REGRAS[1].resumo, forca: 'obrigatoria', cumprida: false, ocorrencias: [{ msg: 'Os domingos: 1 de 2 em Atendente.' }] };
    return ok({
      ...dados,
      conferencia: conferenciaParaAIa({
        lei: [],
        regras: [...REGRAS.filter((_, i) => i !== 1).map((r) => ({ nomeDoTipo: '', resumo: r.resumo, forca: r.forca, cumprida: true, ocorrencias: [] })), naoCumprida],
        resumo: { tudoCerto: false },
      }),
    });
  }
  if (nome === FERRAMENTA_DE_MONTAR) {
    if (en.acao === 'publicar') {
      const de = '2026-12-01';
      const ate = '2026-12-31';
      return ok({ oQueVouFazer: resumoDePublicar({ loja: LOJA, de, ate, situacao: 'pronta', texto: null, previa: previaDeTeste(de, ate), naoCabe: null }), siga: TEXTOS_DA_ESCALA.sigaDoPin });
    }
    if (!ehDia(en.de) || !ehDia(en.ate)) return nao('Para montar, diga o primeiro e o último dia do período (AAAA-MM-DD).');
    if (en.de <= HOJE) return nao('A montagem começa de amanhã em diante: o dia de hoje e os que passaram não mudam por aqui.');
    if (en.ate < en.de) return nao('O último dia vem antes do primeiro.');
    if (somarDias(en.de, 99) < en.ate) return nao('Monte até 100 dias de cada vez.');
    return ok(montagemParaAIa({ loja: LOJA, de: en.de, ate: en.ate, situacao: 'pronta', texto: null, previa: previaDeTeste(en.de, en.ate), naoCabe: null }), {
      abrir: [{ rotulo: 'Ver a prévia', url: 'https://app.dmsregem.com/escala/montar?montagem=00000000-0000-4000-8000-0000000000e5' }],
    });
  }
  // regras_da_escala: sem pedido, a lista; com pedido, o "Vou fazer" com o que a pessoa disse (a leitura com IA não roda aqui).
  const pedido = String(en.pedido ?? '').replace(/\s+/g, ' ').trim();
  if (!pedido) return ok(regrasParaAIa(LOJA, REGRAS));
  return ok({ oQueVouFazer: `Guardar na escala da ${LOJA.nome}:\n• ${pedido.slice(0, 200)}`, siga: TEXTOS_DA_ESCALA.sigaDasRegras });
}
