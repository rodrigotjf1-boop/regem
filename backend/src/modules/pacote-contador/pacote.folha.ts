// AS QUATRO PARTES DE QUEM FAZ A FOLHA: ponto, gorjeta, mudanças da equipe e jornada nova. Funções puras, sobre os fatos que cada leitura
// entrega (`fontes/`). O motivo de um afastamento não chega aqui: não há campo para ele.
import { EM_COLABORADORES } from '../agenda-obrigacoes/agenda-na-tela';
import type { LinhaGuardada } from './pacote.correcao';
import type { Composta, Contexto, DiaIncompleto, DiaNoPonto, Falta, FatosEquipe, FatosGorjeta, FatosJornada, FatosPonto, MudancaDaEquipe, PessoaNoPonto } from './pacote.fatos';
import { linha, secao } from './pacote.fiscal';
import { JORNADA_ATE } from './pacote.prazos';
import { comMaiuscula, comoChamarCada, diaDoMes, diaEscrito, diasJuntos, emReais, horasEscritas, mesEscrito, nomes, nomesDeArquivo, quantos, type OndeFica } from './pacote.textos';

export const EM_PONTO: OndeFica = { texto: 'Pessoas › Gerenciamento de ponto', rota: '/pessoas' };

// ─── Ponto do mês ────────────────────────────────────────────────────────────────────────────────────────────────────────

const O_QUE_FALTA: Readonly<Record<DiaIncompleto['falta'], { frase: string; marca: string }>> = {
  entrada: { frase: 'sem a entrada', marca: 'Sem entrada' },
  saida: { frase: 'sem a saída', marca: 'Sem saída' },
  intervalo: { frase: 'com o intervalo pela metade', marca: 'Intervalo pela metade' },
};
/** "sem a saída em 14 e 21/12", juntando os dias do mesmo problema. */
function doQueFalta(p: PessoaNoPonto): string {
  const tipos = (Object.keys(O_QUE_FALTA) as DiaIncompleto['falta'][]).filter((t) => p.incompletos.some((i) => i.falta === t));
  return nomes(tipos.map((t) => `${O_QUE_FALTA[t].frase} em ${diasJuntos(p.incompletos.filter((i) => i.falta === t).map((i) => i.dia))}`));
}
const O_DIA_VALE: Readonly<Record<DiaNoPonto['vale'], string>> = { trabalhado: 'Dia trabalhado', falta: 'Falta', abonado: 'Dia abonado' };

export function ponto(f: FatosPonto, c: Contexto): Composta {
  const chamar = comoChamarCada(f.pessoas);
  const arquivoDe = nomesDeArquivo(c.lojas);
  const soma = (k: 'extraMin' | 'noiteMin' | 'faltas' | 'atrasos'): number => f.pessoas.reduce((s, p) => s + p[k], 0);
  const comFalta = f.pessoas.filter((p) => p.incompletos.length);
  const porLoja = c.lojas.map((l) => ({ loja: l, pessoas: f.pessoas.filter((p) => p.loja.id === l.id).length })).filter((l) => l.pessoas);
  return {
    id: 'ponto', ligada: true,
    vai: [quantos(f.pessoas.length, 'pessoa', 'pessoas'), 'Horas extras, noturnas, faltas e atrasos'],
    faltas: comFalta.map((p): Falta => ({ chave: `ponto|${p.id}`, lojaId: p.loja.id, onde: EM_PONTO, texto: `${chamar(p.id)}: ${doQueFalta(p)}` })),
    secoes: [
      ...(comFalta.length
        ? [secao('O que falta', comFalta.flatMap((p) => p.incompletos.map((i) =>
            linha(p.nome, { detalhe: `${comMaiuscula(diaDoMes(i.dia))}${i.detalhe ? `. ${i.detalhe}` : ''}`, marca: { tom: 'ouro', texto: O_QUE_FALTA[i.falta].marca } }))))]
        : []),
      secao('O mês', [
        linha('Horas extras', { valor: horasEscritas(soma('extraMin')) }),
        linha('Horas da noite', { valor: horasEscritas(soma('noiteMin')) }),
        linha('Faltas', { valor: String(soma('faltas')) }),
        linha('Atrasos', { valor: String(soma('atrasos')) }),
      ]),
      secao('Para conferir', [], [
        'Vai o espelho de cada pessoa. A foto da batida não vai.',
        ...(f.naSecullum.length
          ? [`${nomes(f.naSecullum.map((l) => l.nome))} ${f.naSecullum.length === 1 ? 'bate' : 'batem'} o ponto na Secullum: as horas são do cálculo dela, e o arquivo oficial sai de lá.`]
          : []),
      ].join(' ')),
    ],
    arquivos: f.pessoas.length
      ? [
          ...porLoja.map((l) => ({ tipo: 'ponto' as const, alvo: l.loja.id, lojaId: l.loja.id, nome: `ponto-${arquivoDe.get(l.loja.id)}.pdf`, detalhe: quantos(l.pessoas, 'pessoa', 'pessoas') })),
          { tipo: 'horas' as const, alvo: null, lojaId: null, nome: 'horas-e-faltas.xlsx', detalhe: 'Uma linha por pessoa' },
        ]
      : [],
    acao: comFalta.length ? { texto: 'Corrigir as batidas', onde: EM_PONTO } : null,
    linhas: f.pessoas.flatMap((p) => p.dias.map((d): LinhaGuardada => ({
      c: `${p.id}|${d.dia}`, l: p.loja.id, p: p.id, o: diaDoMes(d.dia), v: O_DIA_VALE[d.vale], b: d.batidas,
      n: { extra: d.extraMin, noite: d.noiteMin, falta: d.vale === 'falta' ? 1 : 0, atraso: d.atraso ? 1 : 0 },
    }))),
  };
}

// ─── Gorjeta ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

export function gorjeta(f: FatosGorjeta, c: Contexto, onde: OndeFica | null): Composta {
  const doMes = mesEscrito(c.mes);
  return {
    id: 'gorjeta', ligada: true,
    vai: [emReais(f.taxaDeServico), 'A parte de cada pessoa'],
    faltas: f.fechada ? [] : [{ chave: 'gorjeta|fechar', lojaId: null, onde, texto: `${comMaiuscula(doMes)} ainda não foi fechado` }],
    secoes: [
      secao('A conta', [
        linha(`Taxa de serviço de ${doMes}`, { centavos: f.taxaDeServico }),
        linha('A divisão', { marca: f.fechada ? { tom: 'ok', texto: 'Fechada' } : { tom: 'ouro', texto: 'Ainda não fechada' } }),
      ]),
      secao('O que vai', [], 'A parte de cada pessoa e a regra usada. A contabilidade põe no contracheque.'),
    ],
    arquivos: f.pessoas.length ? [{ tipo: 'gorjeta', alvo: null, lojaId: null, nome: 'gorjeta-por-pessoa.xlsx', detalhe: 'A parte de cada um e a regra da divisão' }] : [],
    acao: f.fechada || !onde ? null : { texto: 'Fechar a gorjeta', onde },
    linhas: [
      { c: 'taxa', o: 'Taxa de serviço', v: emReais(f.taxaDeServico), n: { centavos: f.taxaDeServico } },
      ...f.pessoas.map((p): LinhaGuardada => ({ c: p.id, p: p.id, l: p.loja.id, o: 'gorjeta', v: emReais(p.centavos), n: { centavos: p.centavos } })),
    ],
  };
}

// ─── Mudanças da equipe ──────────────────────────────────────────────────────────────────────────────────────────────────

const DO_QUE_FALA: Readonly<Record<MudancaDaEquipe['tipo'], string>> = {
  entrou: 'entrada', saiu: 'saída', experiencia: 'experiência', afastou: 'afastamento', ferias: 'férias',
};

export function equipe(f: FatosEquipe, c: Contexto): Composta {
  const chamar = comoChamarCada([...new Map(f.mudancas.map((m) => [m.pessoaId, { id: m.pessoaId, nome: m.nome }])).values()]);
  const comFalta = f.mudancas.filter((m) => m.falta);
  return {
    id: 'equipe', ligada: true,
    vai: f.mudancas.length
      ? [quantos(f.mudancas.length, 'mudança', 'mudanças'), 'Quem entrou, saiu e se afastou']
      : ['Nenhuma mudança', `Ninguém entrou, saiu ou se afastou em ${mesEscrito(c.mes)}`],
    faltas: comFalta.map((m): Falta => ({ chave: `equipe|${m.chave}`, lojaId: m.loja.id, onde: m.onde, texto: `${chamar(m.pessoaId)}: ${m.falta}` })),
    secoes: [
      ...(f.mudancas.length
        ? [secao(`Em ${mesEscrito(c.mes)}`, f.mudancas.map((m) => linha(`${m.nome}, ${m.loja.nome}`, {
            detalhe: m.falta ? `Falta ${m.falta}` : m.detalhe,
            ...(m.falta ? { marca: { tom: 'ouro' as const, texto: m.texto } } : { valor: m.texto }),
          })))]
        : []),
      secao('O que nunca vai', [], 'O motivo do afastamento e a foto do atestado. É dado de saúde. Quem precisa do atestado pede à pessoa.'),
    ],
    arquivos: f.mudancas.length
      ? [{ tipo: 'equipe', alvo: null, lojaId: null, nome: 'mudancas-da-equipe.xlsx', detalhe: `${quantos(f.mudancas.length, 'mudança', 'mudanças')}, com as datas` }]
      : [],
    acao: comFalta[0]?.onde ? { texto: 'Completar as mudanças', onde: comFalta[0].onde } : null,
    linhas: f.mudancas.map((m): LinhaGuardada => ({
      c: m.chave, p: m.pessoaId, l: m.loja.id, o: DO_QUE_FALA[m.tipo], v: [m.texto, m.falta ? `Falta ${m.falta}` : m.detalhe].filter(Boolean).join('. '),
    })),
  };
}

// ─── Jornada nova ────────────────────────────────────────────────────────────────────────────────────────────────────────

const PELO_NOME = 3;
export function jornada(f: FatosJornada, c: Contexto): Composta {
  const chamar = comoChamarCada(f.pessoas);
  const semJornada = f.pessoas.filter((p) => p.horasPorSemana === null);
  const falta = (chave: string, lojaId: string | null, texto: string): Falta => ({ chave, lojaId, onde: EM_COLABORADORES, texto });
  // Poucas pessoas, uma falta para cada; muitas, uma por loja: a lista não vira um cadastro inteiro.
  const faltas = semJornada.length <= PELO_NOME
    ? semJornada.map((p) => falta(`jornada|${p.id}`, p.loja.id, `${chamar(p.id)}: a jornada não está no cadastro`))
    : c.lojas.flatMap((l) => {
        const n = semJornada.filter((p) => p.loja.id === l.id).length;
        return n ? [falta(`jornada|loja|${l.id}`, l.id, `${l.nome}: ${quantos(n, 'pessoa sem a jornada no cadastro', 'pessoas sem a jornada no cadastro')}`)] : [];
      });
  return {
    id: 'jornada', ligada: true,
    vai: [quantos(f.pessoas.length, 'pessoa', 'pessoas'), 'Horas por semana e as duas folgas'],
    faltas,
    secoes: [
      secao('O que vai', [
        linha('Pessoas', { valor: String(f.pessoas.length) }),
        linha('De cada uma', { valor: 'As horas por semana, os horários e as duas folgas' }),
        linha('Até quando', { valor: diaEscrito(JORNADA_ATE, c.hoje), detalhe: 'O prazo do eSocial' }),
      ]),
      secao('Quem manda ao governo', [], 'A contabilidade. Só fica de fora quem já estava lá com até 42 horas e em 12x36, ou em outra jornada especial.'),
    ],
    arquivos: f.pessoas.length ? [{ tipo: 'jornada', alvo: null, lojaId: null, nome: 'jornada-nova.xlsx', detalhe: quantos(f.pessoas.length, 'pessoa', 'pessoas') }] : [],
    acao: semJornada.length ? { texto: 'Completar as jornadas', onde: EM_COLABORADORES } : null,
    linhas: f.pessoas.map((p): LinhaGuardada => ({
      c: p.id, p: p.id, l: p.loja.id, o: 'jornada',
      v: p.horasPorSemana === null ? 'Sem a jornada no cadastro' : [`${p.horasPorSemana.toLocaleString('pt-BR')} horas por semana`, p.horario, p.folgas].filter(Boolean).join(', '),
    })),
  };
}
