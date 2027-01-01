import { diasEntre, turnoTocaANoite, type DiaDeTrabalho, type TurnoInfo, type Violacao } from '../../common/regras-escala';
import { somarDias } from '../../common/data';
import type { ItemConferido, pastaDoMotofrete } from '../../common/motofrete';
import { horaMinimaNaData, type PisoNaData } from '../../common/piso-na-data';
import type { TipoDoRelogio } from '../../common/ponto-oficial-leitura';
import { horaCurta, horasPorExtenso, reais } from '../vaga-clt/conferencia-da-vaga';
import { SEMANAS_DO_ALERTA, textoDaRepeticao, type Repeticao } from './repeticao';
import {
  ANTECEDENCIA_MINIMA_DIAS,
  APessoa,
  aPessoa,
  antecedenciaDoTurno,
  botaoDeConvocar,
  detalheDaAntecedenciaOk,
  diaCurto,
  FRASE_PRAZO_NO_DIA_DO_TURNO,
  horaNoTexto,
  motivoNaoDestrava,
  naoPodeSerConvocado,
  O_REGEM_RECUSA_A_ANTECEDENCIA,
  perguntaDoMotivo,
  recusaPelaAntecedencia,
  tudoCertoParaConvocar,
  valorDaNoite,
} from './textos';

// AS CONFERÊNCIAS DA CONVOCAÇÃO (frente 3 da contratação, fase 7; protótipo `regem-contratacao-intermitente.html`, aba
// "Convocação", seção 3 — as linhas A:129–141 e a tabela A:163–171). Função PURA: o serviço lê o turno, a admissão, as
// férias, o piso, as regras da Escala, a repetição e o relógio (`convocacao.service.ts`) e a gaveta, a gravação e a recusa
// saem daqui — a gaveta mostra o que o servidor vai decidir, e a gravação confere DE NOVO na transação, depois de travar
// (V74, V146). Cada linha: `{ codigo, ok, titulo, detalhe, frase }` — `ok` é ✓ (`true`), ✕ (`false`) ou "!" (`'aviso'`); a
// `frase` é a de quando trava, LITERAL da tabela (A:163–171), e vira a mensagem do 400.

export type CodigoDaConferencia =
  | 'antecedencia'
  | 'contrato'
  | 'esocial'
  | 'aso'
  | 'ferias'
  | 'idade'
  | 'piso'
  | 'escala'
  | 'repeticao'
  | 'relogio'
  | 'motofrete';

export interface Conferencia {
  codigo: CodigoDaConferencia;
  ok: true | false | 'aviso';
  titulo: string;
  detalhe: string;
  /** A frase de quando trava (a tabela A:163–171); nula no ✓. */
  frase: string | null;
}

/** Um turno da pessoa perto do turno (das regras da Escala): o da Escala ou o de uma convocação ainda sem resposta. */
export interface TurnoDaPessoa extends DiaDeTrabalho {
  fonte: 'escala' | 'convocacao';
}

export interface EntradaDasConferencias {
  /** O dia da LOJA (`dataDaLoja`, V46). */
  hoje: string;
  /**
   * O dia útil do prazo da resposta (`prazoDaResposta`, pelos feriados da loja). Cair no dia do turno ou depois trava como a
   * antecedência: a pessoa ainda poderia responder com o turno começando. Ausente = não conferido (só nos testes antigos).
   */
  prazoDaResposta?: string | null;
  turno: { data: string; inicio: string; fim: string; pausaInicio: string | null; pausaFim: string | null; setor: string | null };
  pessoa: { nome: string; sexo: string | null };
  admissao: {
    contratoFeito: boolean;
    esocialAceito: boolean;
    asoApto: boolean;
    horaDiaCentavos: number | null;
    horaNoiteCentavos: number | null;
    /** 30 para o entregador de moto; 0 ou ausente para os outros. */
    periculosidadePct?: number | null;
  };
  /** A pessoa tem menos de 18 anos NO DIA DO TURNO (pela data de nascimento; sem ela, o sinal da admissão). */
  menor18: boolean;
  /** Um `dia_especial` de férias da pessoa cobre o dia do turno. */
  ferias: boolean;
  piso: PisoNaData | null;
  /** Os bloqueios das regras da Escala (descanso, intervalo, sobreposição) e os turnos que a conta leu. */
  escala: { bloqueios: Violacao[]; turnos: TurnoDaPessoa[] };
  repeticao: Repeticao;
  /** O relógio de ponto da loja (só com o ponto oficial ligado; `null` = a loja sem relógio — nada a conferir). */
  relogio: { tipo: TipoDoRelogio; existe: boolean; lidoEm: Date | null; semCpf: boolean } | null;
  /** A pasta do entregador de moto no dia do turno; nula ou ausente para os outros turnos (nada a conferir). */
  motofrete?: { pasta: ReturnType<typeof pastaDoMotofrete>; travam: boolean } | null;
}

export interface ResultadoDasConferencias {
  linhas: Conferencia[];
  /** Nenhuma linha ✕ (o "!" da repetição não trava: pede o motivo). */
  pode: boolean;
  /** A repetição pede o motivo (a 3ª semana seguida ou mais). */
  pedeMotivo: boolean;
  /** O estado da gaveta: "Tudo certo para convocar a Ana.", o 400, "O Regem recusa: menos de 3 dias corridos." */
  mensagem: string;
  /** A recusa da antecedência (A:118), só quando ela trava. */
  recusa: string | null;
  /** "Por que o Igor de novo no sábado? (fica gravado)" (A:150), só com `pedeMotivo`. */
  perguntaDoMotivo: string | null;
  /** A:151: o motivo não destrava a regra da Escala — só quando os dois aparecem juntos. */
  notaDoMotivo: string | null;
  /** "Convocar a Ana". */
  botao: string;
  /** A frase da 1ª linha que trava (a mensagem do 400). */
  fraseQueTrava: string | null;
}

/** Os itens da pasta do motofrete no meio da frase. */
const NO_MOTOFRETE: Record<ItemConferido['item'], { nome: string; vencido: string }> = {
  idade: { nome: 'a idade (21 anos ou mais)', vencido: '' },
  cnh: { nome: 'a CNH da moto', vencido: 'a CNH vencida' },
  curso: { nome: 'o curso especializado', vencido: 'o curso vencido' },
  colete: { nome: 'o colete com faixas refletivas', vencido: 'o colete vencido' },
  moto: { nome: 'os itens da moto', vencido: 'os itens da moto vencidos' },
  inspecao: { nome: 'a inspeção da moto', vencido: 'a inspeção da moto vencida' },
};

/**
 * A pasta do motofrete NO DIA DO TURNO (frente 5; Lei 12.009/2009, art. 2º): o que falta e o que estará vencido. Só avisa, ou trava
 * se a loja ligou "Travar a convocação e a oferta de pedido" [proposta — os textos não estão no protótipo].
 */
export function conferenciaDoMotofrete(m: NonNullable<EntradaDasConferencias['motofrete']>): Conferencia {
  if (!m.pasta.impede)
    return {
      codigo: 'motofrete',
      ok: true,
      titulo: 'Pasta do motofrete em dia',
      detalhe: 'No dia do turno, todos os documentos conferidos pela loja estarão valendo (Lei 12.009, art. 2º).',
      frase: null,
    };
  const vencidos = m.pasta.itens.filter((i) => i.situacao === 'vencido').map((i) => NO_MOTOFRETE[i.item].vencido);
  const faltam = m.pasta.itens.filter((i) => i.situacao === 'falta').map((i) => NO_MOTOFRETE[i.item].nome);
  const oQue = [
    vencidos.length ? `No dia do turno estará com ${listaComE(vencidos)}.` : '',
    faltam.length ? `Falta conferir ${listaComE(faltam)}.` : '',
  ]
    .filter(Boolean)
    .join(' ');
  const frase = `${oQue} Confira a pasta em Delivery › Entregadores.`;
  return {
    codigo: 'motofrete',
    ok: m.travam ? false : 'aviso',
    titulo: vencidos.length ? 'Pasta do motofrete vencida' : 'Pasta do motofrete incompleta',
    detalhe: `${frase} Aceitar moto fora da regra é infração (Lei 12.009, art. 7º).`,
    frase: m.travam ? frase : null,
  };
}

const listaComE = (itens: string[]): string =>
  itens.length < 2 ? (itens[0] ?? '') : `${itens.slice(0, -1).join(', ')} e ${itens[itens.length - 1]}`;

/** A frase que trava pela regra da Escala (A:169–171) e o título da linha ✕ (A:139). */
const ESCALA: Record<string, { frase: string; titulo: string; curto: string }> = {
  interjornada: {
    frase: 'Menos de 11 h de descanso entre os dias',
    titulo: 'Regras da Escala: menos de 11 h de descanso',
    curto: 'menos de 11 h de descanso',
  },
  intrajornada: {
    frase: 'Mais de 6 h sem intervalo',
    titulo: 'Regras da Escala: mais de 6 h sem intervalo',
    curto: 'mais de 6 h sem intervalo',
  },
  sobreposicao: {
    frase: 'Dois turnos ao mesmo tempo',
    titulo: 'Regras da Escala: dois turnos ao mesmo tempo',
    curto: 'dois turnos ao mesmo tempo',
  },
};

const minutoDe = (h: string) => Number(String(h).slice(0, 2)) * 60 + Number(String(h).slice(3, 5));

/** Início e fim do turno em minutos desde a meia-noite UTC do dia (o fim passa da meia-noite quando é antes do início). */
function limites(data: string, t: TurnoInfo): { ini: number; fim: number } {
  const base = Date.parse(`${data}T00:00:00Z`) / 60000;
  const ini = base + minutoDe(t.horaInicio);
  let fim = base + minutoDe(t.horaFim);
  if (fim <= ini) fim += 24 * 60;
  return { ini, fim };
}

const diaDoMinuto = (min: number): string => {
  const d = new Date(min * 60000);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
};
const horaDoMinuto = (min: number): string => {
  const m = ((min % 1440) + 1440) % 1440;
  return horaCurta(`${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`);
};

/**
 * O detalhe do ✕ do descanso (A:139): "Este turno acaba às 3h de dom., 24/01, e o Igor já está convocado para as 11h do mesmo
 * dia: 8 h de descanso. A Escala pede 11 h." O vizinho é o turno de menos de 11 h de descanso mais curto; da Escala, a frase
 * diz "já está na Escala às"; antes deste turno, a ordem se inverte (fora do protótipo). Nulo = não achou (vale a da Escala).
 */
export function detalheDoDescanso(
  turno: { data: string; inicio: string; fim: string },
  turnos: readonly TurnoDaPessoa[],
  pessoa: { nome: string; sexo: string | null },
): string | null {
  const este = limites(turno.data, { horaInicio: turno.inicio, horaFim: turno.fim });
  let melhor: { t: TurnoDaPessoa; l: { ini: number; fim: number }; depois: boolean; descanso: number } | null = null;
  for (const t of turnos) {
    if (Math.abs(diasEntre(turno.data, t.data)) > 1) continue;
    const l = limites(t.data, t.turno);
    const depois = l.ini >= este.ini;
    const descanso = depois ? l.ini - este.fim : este.ini - l.fim;
    if (descanso < 0 || descanso >= 11 * 60) continue;
    if (!melhor || descanso < melhor.descanso) melhor = { t, l, depois, descanso };
  }
  if (!melhor) return null;
  const horas = horasPorExtenso(melhor.descanso / 60);
  const convocado = pessoa.sexo === 'F' ? 'convocada' : pessoa.sexo === 'M' ? 'convocado' : null;
  const ondeEsta = (hora: string, dia: string) =>
    melhor!.t.fonte === 'convocacao'
      ? convocado
        ? `já está ${convocado} para as ${hora} ${dia}`
        : `já tem convocação para as ${hora} ${dia}`
      : `já está na Escala às ${hora} ${dia}`;
  if (melhor.depois) {
    const diaDoFim = diaDoMinuto(este.fim);
    const diaDoOutro = diaDoMinuto(melhor.l.ini);
    const dia = diaDoOutro === diaDoFim ? 'do mesmo dia' : `de ${diaCurto(diaDoOutro)}`;
    return (
      `Este turno acaba às ${horaDoMinuto(este.fim)} de ${diaCurto(diaDoFim)}, e ${aPessoa(pessoa.nome, pessoa.sexo)} ` +
      `${ondeEsta(horaDoMinuto(melhor.l.ini), dia)}: ${horas} de descanso. A Escala pede 11 h.`
    );
  }
  const diaDoOutroFim = diaDoMinuto(melhor.l.fim);
  const diaDoInicio = diaDoMinuto(este.ini);
  const dia = diaDoOutroFim === diaDoInicio ? 'do mesmo dia' : `de ${diaCurto(diaDoInicio)}`;
  const turnoAntes = melhor.t.fonte === 'convocacao' ? 'a convocação' : 'o turno da Escala';
  return (
    `${APessoa(pessoa.nome, pessoa.sexo)} sai às ${horaDoMinuto(melhor.l.fim)} de ${diaCurto(diaDoOutroFim)} (${turnoAntes}), ` +
    `e este turno começa às ${horaDoMinuto(este.ini)} ${dia}: ${horas} de descanso. A Escala pede 11 h.`
  );
}

/** O fim do turno como o protótipo diz na idade: "vai até as 3h" (A:134, A:168), ou o começo antes das 5h (fora dele). */
function fraseDaIdade(t: { inicio: string; fim: string }): string {
  const ini = minutoDe(t.inicio);
  let fim = minutoDe(t.fim);
  if (fim <= ini) fim += 1440;
  if (fim > 22 * 60) return `Menor de 18 não trabalha depois das 22h, e este turno vai até as ${horaCurta(t.fim.slice(0, 5))}.`;
  return `Menor de 18 não trabalha entre as 22h e as 5h, e este turno começa às ${horaCurta(t.inicio.slice(0, 5))}.`;
}

function detalheDaIdadeOk(t: { inicio: string; fim: string }, noite: boolean): string {
  if (!noite) return 'Menor de 18 não pega turno que passa das 22h; este turno fica entre as 5h e as 22h.';
  const ini = minutoDe(t.inicio);
  let fim = minutoDe(t.fim);
  if (fim <= ini) fim += 1440;
  if (fim > 22 * 60) return `Menor de 18 não pega turno que passa das 22h, e este vai até as ${horaCurta(t.fim.slice(0, 5))}.`;
  return `Menor de 18 não pega turno que passa das 22h, e este começa às ${horaCurta(t.inicio.slice(0, 5))}.`;
}

/** As conferências da convocação, na ordem da gaveta (A:129–141), e o estado dela. */
export function conferirConvocacao(e: EntradaDasConferencias): ResultadoDasConferencias {
  const linhas: Conferencia[] = [];
  const t = e.turno;
  const nome = e.pessoa.nome;
  const sexo = e.pessoa.sexo;

  // 1) A antecedência (A:129–130, A:163): pelo dia da LOJA, o dia de hoje não conta. E o prazo da resposta (1 dia útil) não
  //    pode chegar ao dia do turno (os feriados seguidos da loja): a mesma linha trava, com a frase própria.
  const ant = antecedenciaDoTurno(e.hoje, t.data);
  const dias = diasEntre(e.hoje, t.data);
  const textoDias = dias === 1 ? '1 dia corrido' : `${dias} dias corridos`;
  const prazoNoTurno = dias >= ANTECEDENCIA_MINIMA_DIAS && !!e.prazoDaResposta && e.prazoDaResposta >= t.data;
  if (dias < ANTECEDENCIA_MINIMA_DIAS)
    linhas.push({
      codigo: 'antecedencia',
      ok: false,
      titulo: `Antecedência: ${Math.max(dias, 0) === dias ? textoDias : 'o turno já passou'}`,
      detalhe: `A convocação precisa de pelo menos ${ANTECEDENCIA_MINIMA_DIAS}.`,
      frase: ant.frase,
    });
  else if (prazoNoTurno)
    linhas.push({
      codigo: 'antecedencia',
      ok: false,
      titulo: `Antecedência: ${textoDias}`,
      detalhe: FRASE_PRAZO_NO_DIA_DO_TURNO,
      frase: FRASE_PRAZO_NO_DIA_DO_TURNO,
    });
  else
    linhas.push({ codigo: 'antecedencia', ok: true, titulo: `Antecedência: ${textoDias}`, detalhe: detalheDaAntecedenciaOk(e.hoje, t.data), frase: null });

  // 2) O contrato intermitente assinado (A:132, A:164).
  const h = e.admissao.horaDiaCentavos;
  if (e.admissao.contratoFeito)
    linhas.push({
      codigo: 'contrato',
      ok: true,
      titulo: 'Contrato intermitente assinado',
      detalhe: h
        ? `A hora é de ${horaNoTexto(reais(h), e.admissao.periculosidadePct)}; das 22h às 5h, a hora tem 52 min 30 s e vale ${valorDaNoite(h, e.admissao.horaNoiteCentavos)}. ` +
          'Com o valor da hora de dia e de noite.'
        : 'Com o valor da hora de dia e de noite.',
      frase: null,
    });
  else {
    const frase = 'Sem contrato intermitente assinado. Mande o contrato pela admissão.';
    linhas.push({ codigo: 'contrato', ok: false, titulo: 'Sem contrato intermitente assinado', detalhe: frase, frase });
  }

  // 3) O registro no eSocial (A:133, A:165): o S-2200 aceito em produção.
  if (e.admissao.esocialAceito)
    linhas.push({
      codigo: 'esocial',
      ok: true,
      titulo: 'Registro no eSocial com o recibo',
      detalhe: 'A admissão foi aceita pelo eSocial, o sistema do governo que recebe admissões e folhas.',
      frase: null,
    });
  else {
    const frase = 'Falta o recibo do registro no eSocial. A primeira convocação espera por ele.';
    linhas.push({ codigo: 'esocial', ok: false, titulo: 'Falta o recibo do registro no eSocial', detalhe: frase, frase });
  }

  // 4) O ASO "apto" (A:134, A:166).
  if (e.admissao.asoApto)
    linhas.push({
      codigo: 'aso',
      ok: true,
      titulo: 'ASO "apto" registrado',
      detalhe: 'O ASO é o atestado de saúde ocupacional, o resultado do exame admissional.',
      frase: null,
    });
  else {
    const frase = "Sem o ASO 'apto' registrado, o primeiro turno não sai.";
    linhas.push({ codigo: 'aso', ok: false, titulo: 'Sem o ASO "apto" registrado', detalhe: frase, frase });
  }

  // 5) Fora do mês de férias (A:135, A:167): as férias marcadas na Escala (o `dia_especial` da pessoa) — o que o Regem confere.
  if (!e.ferias)
    linhas.push({
      codigo: 'ferias',
      ok: true,
      titulo: 'Fora do mês de férias',
      detalhe:
        'A cada 12 meses de contrato, um mês sem convocação (CLT, art. 452-A §9º). O Regem confere pelas férias marcadas na Escala.',
      frase: null,
    });
  else {
    const frase = 'Está no mês de férias do contrato: sem convocação nesse mês.';
    linhas.push({ codigo: 'ferias', ok: false, titulo: 'No mês de férias', detalhe: frase, frase });
  }

  // 6) A idade (A:136, A:168): o menor de 18 não pega turno que toca as 22h às 5h (CLT, art. 404).
  const noite = turnoTocaANoite({ horaInicio: t.inicio, horaFim: t.fim });
  if (e.menor18 && noite) {
    const frase = fraseDaIdade(t);
    linhas.push({ codigo: 'idade', ok: false, titulo: 'Menor de 18 anos', detalhe: frase, frase });
  } else if (e.menor18)
    linhas.push({ codigo: 'idade', ok: true, titulo: 'Menor de 18, turno de dia', detalhe: detalheDaIdadeOk(t, false), frase: null });
  else linhas.push({ codigo: 'idade', ok: true, titulo: '18 anos ou mais', detalhe: detalheDaIdadeOk(t, noite), frase: null });

  // 7) A hora acima do piso (A:136–137, A:169): o maior piso da função na data e o mínimo-hora, pelo divisor da data.
  const m = horaMinimaNaData(e.piso, t.data);
  const fracaoDoPiso = `(÷${m.divisor})`;
  if (h && h >= m.minima) {
    const detalhe = m.pisoHora
      ? `${reais(h)} contra ${reais(m.pisoHora)}, o maior piso da função na data (${e.piso?.fonte ? `${e.piso.fonte}, ` : ''}pelo divisor ` +
        `${m.divisor}). O mínimo-hora é ${reais(m.minimoHora)}.`
      : `${reais(h)} contra ${reais(m.minimoHora)}, o mínimo-hora na data (pelo divisor ${m.divisor}). A função não tem piso ` +
        'cadastrado.';
    linhas.push({ codigo: 'piso', ok: true, titulo: `A hora acima do piso ${fracaoDoPiso}`, detalhe, frase: null });
  } else {
    // Quem manda é o maior dos dois: sem piso, ou com o piso do ano anterior abaixo do mínimo de janeiro, a frase diz o mínimo.
    const peloMinimo = !m.pisoHora || m.pisoHora < m.minimoHora;
    const frase = peloMinimo
      ? `A hora do contrato ficou abaixo do salário mínimo por hora na data ${fracaoDoPiso}, ${reais(m.minimoHora)}. A hora precisa subir antes de convocar.`
      : `A hora do contrato ficou abaixo do maior piso da função na data ${fracaoDoPiso}. A hora precisa subir antes de convocar.`;
    const titulo = peloMinimo ? `A hora abaixo do salário mínimo ${fracaoDoPiso}` : `A hora abaixo do piso ${fracaoDoPiso}`;
    linhas.push({ codigo: 'piso', ok: false, titulo, detalhe: frase, frase });
  }

  // 8) As regras da Escala (A:138–139, A:170): descanso de 11 h, intervalo, nenhum turno ao mesmo tempo.
  const bloqueio = e.escala.bloqueios.find((v) => ESCALA[v.regra]) ?? null;
  if (!bloqueio)
    linhas.push({
      codigo: 'escala',
      ok: true,
      titulo: 'Regras da Escala',
      detalhe: '11 h de descanso entre os dias, intervalo antes de 6 h seguidas e nenhum turno ao mesmo tempo.',
      frase: null,
    });
  else {
    const r = ESCALA[bloqueio.regra];
    const detalhe =
      (bloqueio.regra === 'interjornada' ? detalheDoDescanso(t, e.escala.turnos, e.pessoa) : null) ?? `${bloqueio.msg}`;
    linhas.push({ codigo: 'escala', ok: false, titulo: r.titulo, detalhe, frase: r.frase });
  }

  // 9) A repetição (A:140–141, A:171): não trava; da 3ª semana seguida em diante pede o motivo.
  const rep = textoDaRepeticao(e.repeticao, t.data, t.setor);
  const pedeMotivo = e.repeticao.n >= SEMANAS_DO_ALERTA;
  linhas.push({
    codigo: 'repeticao',
    ok: pedeMotivo ? 'aviso' : true,
    titulo: pedeMotivo ? 'A mesma pessoa nos mesmos dias' : 'Sem repetição',
    detalhe: rep,
    frase: pedeMotivo ? 'Não trava: pede o motivo e oferece a vaga CLT.' : null,
  });

  // 10) O relógio de ponto (só com o ponto oficial ligado na loja) [confirmar os textos — não estão no protótipo]. O tipo do
  //     relógio que não foi lido chega com `tipo` nulo e `lidoEm` nulo: "não deu para conferir" (V37), nunca "sem relógio".
  if (e.relogio) {
    const quem = aPessoa(nome, sexo);
    if (e.relogio.semCpf)
      linhas.push({
        codigo: 'relogio',
        ok: 'aviso',
        titulo: 'Cadastro no relógio de ponto',
        detalhe: `A ficha não tem o CPF: o Regem não conferiu se ${quem} está no relógio de ponto da loja.`,
        frase: null,
      });
    else if (e.relogio.lidoEm === null)
      linhas.push({
        codigo: 'relogio',
        ok: 'aviso',
        titulo: 'Cadastro no relógio de ponto',
        detalhe: `Não deu para conferir o relógio de ponto agora. Confira se ${quem} está no relógio antes do turno.`,
        frase: null,
      });
    else if (e.relogio.existe)
      linhas.push({
        codigo: 'relogio',
        ok: true,
        titulo: 'Cadastro no relógio de ponto',
        detalhe: `${APessoa(nome, sexo)} já está no relógio de ponto da loja.`,
        frase: null,
      });
    else {
      const frase = `Falta cadastrar ${quem} no relógio de ponto da loja: sem isso, o ponto do turno não fecha.`;
      linhas.push({ codigo: 'relogio', ok: false, titulo: 'Sem cadastro no relógio de ponto', detalhe: frase, frase });
    }
  }

  // 11) A pasta do motofrete, só no turno do entregador de moto.
  if (e.motofrete) linhas.push(conferenciaDoMotofrete(e.motofrete));

  const trava = linhas.find((l) => l.ok === false) ?? null;
  const pode = !trava;
  let mensagem: string;
  let recusa: string | null = null;
  if (trava?.codigo === 'antecedencia' && dias < ANTECEDENCIA_MINIMA_DIAS) {
    mensagem = O_REGEM_RECUSA_A_ANTECEDENCIA;
    recusa = recusaPelaAntecedencia(e.hoje, t.data);
  } else if (trava?.codigo === 'escala' && bloqueio) mensagem = naoPodeSerConvocado(nome, sexo, ESCALA[bloqueio.regra].curto);
  else if (trava) mensagem = trava.frase ?? trava.detalhe;
  else if (pedeMotivo) mensagem = 'Para convocar, registre o motivo, ou ofereça a vaga CLT.';
  else mensagem = tudoCertoParaConvocar(nome, sexo);

  return {
    linhas,
    pode,
    pedeMotivo,
    mensagem,
    recusa,
    perguntaDoMotivo: pedeMotivo ? perguntaDoMotivo(nome, sexo, t.data) : null,
    notaDoMotivo: pedeMotivo && bloqueio ? motivoNaoDestrava(nome, sexo, bloqueio.regra) : null,
    botao: botaoDeConvocar(nome, sexo),
    fraseQueTrava: trava?.frase ?? null,
  };
}

/** O último dia para convocar o turno (3 dias corridos antes). */
export function ultimoDiaParaConvocar(data: string): string {
  return somarDias(data, -ANTECEDENCIA_MINIMA_DIAS);
}
