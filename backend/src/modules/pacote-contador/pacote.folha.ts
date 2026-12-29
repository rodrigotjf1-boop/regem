// AS QUATRO PARTES DE QUEM FAZ A FOLHA: ponto, gorjeta, mudanças da equipe e jornada nova. Funções puras, sobre os fatos que cada leitura
// entrega (`fontes/`). O motivo de um afastamento não chega aqui: não há campo para ele.
import { EM_COLABORADORES } from '../agenda-obrigacoes/agenda-na-tela';
import type { LinhaGuardada } from './pacote.correcao';
import type {
  Composta, Contexto, DiaIncompleto, DiaNoPonto, Falta, FatosEquipe, FatosGorjeta, FatosJornada, FatosPonto, GorjetaAberta, GorjetaDaLoja, JornadaDaPessoa, LinhaDaGaveta, Loja,
  MudancaDaEquipe, PessoaNoPonto,
} from './pacote.fatos';
import { linha, secao } from './pacote.fiscal';
import { JORNADA_ATE } from './pacote.prazos';
import { comMaiuscula, comoChamarCada, diaBr, diaDoMes, diaEscrito, diasJuntos, emReais, horasEscritas, mesEscrito, nomes, nomesDeArquivo, quantos, type OndeFica } from './pacote.textos';

export const EM_PONTO: OndeFica = { texto: 'Pessoas › Gerenciamento de ponto', rota: '/pessoas' };
export const EM_ESCALAS: OndeFica = { texto: 'Escalas', rota: '/escala' };

// ─── Ponto do mês ────────────────────────────────────────────────────────────────────────────────────────────────────────

const O_QUE_FALTA: Readonly<Record<DiaIncompleto['falta'], { frase: string; marca: string }>> = {
  entrada: { frase: 'sem a entrada', marca: 'Sem entrada' },
  saida: { frase: 'sem a saída', marca: 'Sem saída' },
  intervalo: { frase: 'com o intervalo pela metade', marca: 'Intervalo pela metade' },
  todas: { frase: 'sem nenhuma batida', marca: 'Sem batida' },
};
/** "sem a saída em 14 e 21/12", juntando os dias do mesmo problema. */
export function doQueFalta(p: Pick<PessoaNoPonto, 'semBatida' | 'incompletos'>): string {
  if (p.semBatida) return 'nenhuma batida no mês';
  const tipos = (Object.keys(O_QUE_FALTA) as DiaIncompleto['falta'][]).filter((t) => p.incompletos.some((i) => i.falta === t));
  return nomes(tipos.map((t) => `${O_QUE_FALTA[t].frase} em ${diasJuntos(p.incompletos.filter((i) => i.falta === t).map((i) => i.dia))}`));
}
const O_DIA_VALE: Readonly<Record<DiaNoPonto['vale'], string>> = { trabalhado: 'Dia trabalhado', falta: 'Falta', abonado: 'Dia abonado' };

/** O que falta da loja inteira: ninguém bateu o ponto, ou a leitura da Secullum ainda não está completa. */
function dasLojasNoPonto(f: FatosPonto, c: Contexto): { loja: Loja; chave: string; texto: string }[] {
  return [
    ...f.semPonto.map((loja) => ({ loja, chave: 'loja', texto: `ninguém bateu o ponto em ${mesEscrito(c.mes)}` })),
    ...f.naSecullum.flatMap(({ loja, semLigacao, semLeitura }) => {
      const semHoras = f.pessoas.filter((p) => p.semHoras && p.loja.id === loja.id).length;
      return [
        ...(semLeitura.length ? [{ loja, chave: 'leitura', texto: `o ponto de ${diasJuntos(semLeitura)} ainda não chegou da Secullum` }] : []),
        ...(semHoras ? [{ loja, chave: 'horas', texto: `${quantos(semHoras, 'pessoa ainda sem', 'pessoas ainda sem')} as horas da Secullum` }] : []),
        ...(semLigacao ? [{ loja, chave: 'ligacao', texto: `${quantos(semLigacao, 'pessoa não está ligada', 'pessoas não estão ligadas')} na Secullum` }] : []),
      ];
    }),
  ];
}
/** As lojas do pacote e, no fim, a "Sem loja" de quem está sem a loja no cadastro. */
const lojasDasPessoas = (pessoas: readonly { loja: Loja }[], c: Contexto): Loja[] =>
  [...new Map([...c.lojas, ...pessoas.map((p) => p.loja)].map((l) => [l.id, l])).values()];

export function ponto(f: FatosPonto, c: Contexto): Composta {
  const chamar = comoChamarCada(f.pessoas);
  const lojas = lojasDasPessoas(f.pessoas, c);
  const arquivoDe = nomesDeArquivo(lojas);
  const soma = (k: 'extraMin' | 'noiteMin' | 'faltas' | 'atrasos'): number => f.pessoas.reduce((s, p) => s + p[k], 0);
  const comFalta = f.pessoas.filter((p) => p.semBatida || p.incompletos.length);
  const daLoja = dasLojasNoPonto(f, c);
  const porLoja = lojas.map((l) => ({ loja: l, pessoas: f.pessoas.filter((p) => p.noRegem && p.loja.id === l.id).length })).filter((l) => l.pessoas);
  return {
    id: 'ponto', ligada: true,
    vai: [f.pessoas.length ? quantos(f.pessoas.length, 'pessoa', 'pessoas') : 'Ninguém ainda', 'Horas extras, noturnas, faltas e atrasos'],
    faltas: [
      ...comFalta.map((p): Falta => ({ chave: `ponto|${p.id}`, lojaId: p.loja.id, onde: EM_PONTO, texto: `${chamar(p.id)}: ${doQueFalta(p)}` })),
      ...daLoja.map((x): Falta => ({ chave: `ponto|${x.chave}|${x.loja.id}`, lojaId: x.loja.id, onde: EM_PONTO, texto: `${x.loja.nome}: ${x.texto}` })),
    ],
    secoes: [
      ...(comFalta.length || daLoja.length
        ? [secao('O que falta', [
            ...comFalta.flatMap((p): LinhaDaGaveta[] => (p.semBatida
              ? [linha(p.nome, { detalhe: 'Estava na escala', marca: { tom: 'ouro', texto: 'Nenhuma batida no mês' } })]
              : p.incompletos.map((i) =>
                  linha(p.nome, { detalhe: `${comMaiuscula(diaDoMes(i.dia))}${i.detalhe ? `. ${i.detalhe}` : ''}`, marca: { tom: 'ouro', texto: O_QUE_FALTA[i.falta].marca } })))),
            ...daLoja.map((x) => linha(x.loja.nome, { detalhe: comMaiuscula(x.texto), marca: { tom: 'ouro', texto: 'Falta' } })),
          ])]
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
          ? [`${nomes(f.naSecullum.map((l) => l.loja.nome))} ${f.naSecullum.length === 1 ? 'bate' : 'batem'} o ponto na Secullum: as horas são do cálculo dela, e o arquivo oficial sai de lá.`]
          : []),
      ].join(' ')),
    ],
    arquivos: f.pessoas.length
      ? [
          ...porLoja.map((l) => ({ tipo: 'ponto' as const, alvo: l.loja.id, lojaId: l.loja.id, nome: `ponto-${arquivoDe.get(l.loja.id)}.pdf`, detalhe: quantos(l.pessoas, 'pessoa', 'pessoas') })),
          { tipo: 'horas' as const, alvo: null, lojaId: null, nome: 'horas-e-faltas.xlsx', detalhe: 'Uma linha por pessoa' },
        ]
      : [],
    acao: comFalta.length || daLoja.length ? { texto: comFalta.length ? 'Corrigir as batidas' : 'Abrir o ponto', onde: EM_PONTO } : null,
    linhas: f.pessoas.flatMap((p) => [
      ...(p.semBatida ? [{ c: `${p.id}|mes`, l: p.loja.id, p: p.id, o: mesEscrito(c.mes), v: 'Nenhuma batida no mês' }] : []),
      ...p.dias.map((d): LinhaGuardada => ({
        c: `${p.id}|${d.dia}`, l: p.loja.id, p: p.id, o: diaDoMes(d.dia), v: O_DIA_VALE[d.vale], b: d.batidas,
        n: { extra: d.extraMin, noite: d.noiteMin, falta: d.vale === 'falta' ? 1 : 0, atraso: d.atraso ? 1 : 0 },
      })),
    ]),
  };
}

// ─── Gorjeta ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

const FALTA_NA_GORJETA: Readonly<Record<GorjetaAberta['falta'], { frase: (doMes: string) => string; marca: string; acao: string }>> = {
  regra: { frase: () => 'falta dizer como a gorjeta se divide', marca: 'Falta a regra', acao: 'Dizer a regra da gorjeta' },
  fechar: { frase: (doMes) => `${doMes} ainda não foi fechado`, marca: 'Ainda não fechada', acao: 'Fechar a gorjeta' },
};
const comoFechou = (l: GorjetaDaLoja): string => `${l.regra}. Fechada em ${diaBr(l.dia)}${l.por ? `, por ${l.por}` : ''}`;

export function gorjeta(f: FatosGorjeta, c: Contexto, onde: OndeFica | null): Composta {
  const doMes = mesEscrito(c.mes);
  // Na empresa de uma loja só, o nome dela não diz nada.
  const varias = c.lojas.length > 1;
  const daLoja = (loja: Loja, frase: string): string => (varias ? `${loja.nome}: ${frase}` : comMaiuscula(frase));
  const fica = f.porLoja.reduce((s, l) => s + l.fica, 0);
  const falta = f.abertas.find((a) => a.falta === 'fechar') ?? f.abertas[0];
  return {
    id: 'gorjeta', ligada: true,
    vai: f.taxaDeServico || f.porLoja.length ? [emReais(f.taxaDeServico), 'A parte de cada pessoa'] : ['Sem taxa de serviço', `Nenhuma conta de ${doMes} teve`],
    faltas: f.abertas.map((a): Falta => ({ chave: `gorjeta|${a.falta}|${a.loja.id}`, lojaId: a.loja.id, onde, texto: daLoja(a.loja, FALTA_NA_GORJETA[a.falta].frase(doMes)) })),
    secoes: [
      secao('A conta', [
        linha(`Taxa de serviço de ${doMes}`, { centavos: f.taxaDeServico }),
        ...(fica ? [linha('Fica na loja, para os encargos', { centavos: fica })] : []),
        ...(f.porLoja.length || f.abertas.length
          ? [linha('A divisão', {
              marca: f.fechada ? { tom: 'ok', texto: 'Fechada' } : { tom: 'ouro', texto: 'Ainda não fechada' }, detalhe: !varias && f.porLoja.length ? comoFechou(f.porLoja[0]) : null,
            })]
          : []),
      ]),
      ...(varias && f.porLoja.length
        ? [secao('Para a equipe de cada loja', [
            ...f.porLoja.map((l) => linha(l.loja.nome, { centavos: l.dividido, detalhe: comoFechou(l) })),
            ...f.abertas.map((a) => linha(a.loja.nome, { marca: { tom: 'ouro', texto: FALTA_NA_GORJETA[a.falta].marca } })),
          ])]
        : []),
      secao('O que vai', [], [
        'A parte de cada pessoa e a regra usada. A contabilidade põe no contracheque.',
        ...(f.semLoja ? [`${emReais(f.semLoja)} entraram em contas sem a loja gravada, e não estão na parte de ninguém.`] : []),
      ].join(' ')),
    ],
    arquivos: f.pessoas.length ? [{ tipo: 'gorjeta', alvo: null, lojaId: null, nome: 'gorjeta-por-pessoa.xlsx', detalhe: 'A parte de cada um e a regra da divisão' }] : [],
    acao: falta && onde ? { texto: FALTA_NA_GORJETA[falta.falta].acao, onde } : null,
    linhas: [
      { c: 'taxa', o: 'Taxa de serviço', v: emReais(f.taxaDeServico), n: { centavos: f.taxaDeServico } },
      ...f.pessoas.map((p): LinhaGuardada => ({ c: p.id, p: p.id, l: p.loja.id, o: 'gorjeta', v: emReais(p.centavos), n: { centavos: p.centavos } })),
    ],
  };
}

// ─── Mudanças da equipe ──────────────────────────────────────────────────────────────────────────────────────────────────

/** O aviso da tela sobre o que não vai. Fica na tela: arquivo nenhum fala de atestado. */
export const O_QUE_NUNCA_VAI = 'O que nunca vai';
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
      secao(O_QUE_NUNCA_VAI, [], 'O motivo do afastamento e a foto do atestado. É dado de saúde. Quem precisa do atestado pede à pessoa.'),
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
export const SEM_AS_HORAS: Readonly<Record<NonNullable<JornadaDaPessoa['falta']>, { uma: string; varias: [string, string]; linha: string; onde: OndeFica }>> = {
  jornada: { uma: 'a jornada não está no cadastro', varias: ['pessoa sem a jornada no cadastro', 'pessoas sem a jornada no cadastro'], linha: 'Sem a jornada no cadastro', onde: EM_COLABORADORES },
  horario: { uma: 'o horário não está na Escala', varias: ['pessoa sem o horário na Escala', 'pessoas sem o horário na Escala'], linha: 'Sem o horário na Escala', onde: EM_ESCALAS },
};
const TIPOS_DE_FALTA = Object.keys(SEM_AS_HORAS) as NonNullable<JornadaDaPessoa['falta']>[];

export function jornada(f: FatosJornada, c: Contexto): Composta {
  const chamar = comoChamarCada(f.pessoas);
  const semJornada = f.pessoas.flatMap((p) => (p.falta ? [{ ...p, falta: p.falta }] : []));
  // Poucas pessoas, uma falta para cada; muitas, uma por loja: a lista não vira um cadastro inteiro.
  const faltas = semJornada.length <= PELO_NOME
    ? semJornada.map((p): Falta => ({ chave: `jornada|${p.id}`, lojaId: p.loja.id, onde: SEM_AS_HORAS[p.falta].onde, texto: `${chamar(p.id)}: ${SEM_AS_HORAS[p.falta].uma}` }))
    : lojasDasPessoas(semJornada, c).flatMap((l) => TIPOS_DE_FALTA.flatMap((qual): Falta[] => {
        const n = semJornada.filter((p) => p.loja.id === l.id && p.falta === qual).length;
        return n ? [{ chave: `jornada|${qual}|${l.id}`, lojaId: l.id, onde: SEM_AS_HORAS[qual].onde, texto: `${l.nome}: ${quantos(n, ...SEM_AS_HORAS[qual].varias)}` }] : [];
      }));
  return {
    id: 'jornada', ligada: true,
    vai: [f.pessoas.length ? quantos(f.pessoas.length, 'pessoa', 'pessoas') : 'Ninguém', 'Horas por semana e as duas folgas'],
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
    acao: semJornada.length ? { texto: 'Completar as jornadas', onde: SEM_AS_HORAS[semJornada[0].falta].onde } : null,
    linhas: f.pessoas.map((p): LinhaGuardada => ({
      c: p.id, p: p.id, l: p.loja.id, o: 'jornada',
      v: p.falta ? SEM_AS_HORAS[p.falta].linha : [`${(p.horasPorSemana ?? 0).toLocaleString('pt-BR')} horas por semana`, p.horario, p.folgas && `folga: ${p.folgas}`].filter(Boolean).join(', '),
    })),
  };
}
