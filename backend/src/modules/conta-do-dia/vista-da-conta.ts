import { dataNoFusoDaLoja } from '../../common/data';
import { fusoValido } from '../../common/dia-util';
import { horaDaBatida, resumoDasHoras, horasDasBatidas } from '../../common/horas-das-batidas';
import { cpfMascarado } from '../admissao/mascaras';
import { diaComAno, diaCurto, diaEHoraNaLoja, horaNoFusoDaLoja, primeiroNomeDe } from '../convocacao/textos';
import { reais } from '../vaga-clt/conferencia-da-vaga';
import { instantesDoTurno } from './batidas-do-regem';
import type { ChaveDoPagamento } from './chave-pix';
import { estaPaga, turnoDa, type ContaLida, type EventoLido, type LancamentoLido } from './conta-lida';
import { linhasDoRecibo, type ContaDoRecibo, type LinhasDoRecibo } from './linhas-do-recibo';
import { valeDaConta } from './vale-da-conta';
import {
  avisoDoMister,
  chaveNoFormulario,
  custoDaConta,
  esperandoNaFrase,
  EVENTO_MUDOU_DEPOIS_DE_PAGA,
  eventoDuvida,
  eventoResposta,
  horaNoturna,
  horarioDaConta,
  NOTA_DA_DUVIDA,
  NOTA_DAS_PARCELAS,
  notaDoDiaDoPagamento,
  parcelasDaGaveta,
  parcelasDaMulta,
  ROTULO_DA_MARCACAO,
  rodapeDaConta,
  seloDaConta,
  textoDaConferida,
  textoDaConfirmacao,
  textoDaMulta,
  textoDoPagamento,
  textosDaFalta,
  valeNaConta,
  type InssDaGaveta,
} from './textos-da-conta';

// A CONTA ABERTA NA GAVETA (frente 3 da contratação, fase 8; protótipo, aba "Conta do dia", C:70–204). Função PURA: recebe o que o
// serviço leu e monta as partes na ordem da tela, com os textos prontos (a tela não calcula nem monta frase — V74). O CPF, a
// chave Pix e o telefone nunca saem inteiros.

export interface DadosDaVista {
  c: ContaLida;
  /** "Burger da Praça · Centro" e o CNPJ da empresa (o recibo). */
  loja: string;
  cnpj: string | null;
  /** O INSS e o líquido que valem agora: a prévia (não paga) ou os congelados (paga). */
  inssCentavos: number;
  liquidoCentavos: number;
  inss: InssDaGaveta | null;
  lancamento: LancamentoLido | null;
  eventos: EventoLido[];
  vale: { valorCentavos: number; descricao: string | null; creditadoEm: Date } | null;
  chave: ChaveDoPagamento | null;
  feriados: ReadonlySet<string>;
  avisoDoMister: 'gerente' | 'outro' | null;
  semContatoDesde: Date | null;
  podeAbrirPonto: boolean;
}

const maiuscula = (s: string): string => s.charAt(0).toLocaleUpperCase('pt-BR') + s.slice(1);

/** O que o recibo (a gaveta, o PDF e a página) lê da conta. */
export function contaDoRecibo(c: ContaLida, p: { loja: string; cnpj: string | null; inssCentavos: number; liquidoCentavos: number }): ContaDoRecibo {
  const v = valeDaConta(c);
  return {
    vale: c.tipo === 'turno' ? { valeCentavos: v.valeCentavos, percentual: v.percentual, descontoCentavos: v.descontoCentavos } : null,
    tipo: c.tipo,
    loja: p.loja,
    cnpj: p.cnpj,
    nome: c.nome,
    sexo: c.sexo,
    cpfMascarado: cpfMascarado(c.cpf),
    funcao: c.funcao ?? 'Colaborador',
    data: c.data,
    inicio: c.inicio,
    fim: c.fim,
    pausaInicio: c.pausaInicio,
    pausaFim: c.pausaFim,
    numeros: c.numeros,
    multaCentavos: c.multaCentavos,
    inssCentavos: p.inssCentavos,
    liquidoCentavos: p.liquidoCentavos,
    fuso: c.fuso,
  };
}

export interface DuvidaDaConta {
  id: string;
  texto: string;
  em: string;
  resposta: { texto: string; por: string | null; em: string } | null;
}

/**
 * As dúvidas com a resposta de cada uma: a 1ª "duvida_respondida" depois dela e antes da seguinte (a que vem em seguida é o
 * resultado do envio da resposta, e não outra resposta).
 */
export function duvidasDaConta(eventos: EventoLido[], fuso: string | null): DuvidaDaConta[] {
  const out: DuvidaDaConta[] = [];
  for (const e of eventos) {
    if (e.tipo === 'duvida') out.push({ id: e.id, texto: e.detalhe, em: diaEHoraNaLoja(e.em, fuso), resposta: null });
    else if (e.tipo === 'duvida_respondida' && e.quemNome) {
      const ultima = out[out.length - 1];
      if (ultima && !ultima.resposta) ultima.resposta = { texto: e.detalhe, por: e.quemNome, em: diaEHoraNaLoja(e.em, fuso) };
    }
  }
  return out;
}

/** A linha do histórico: a dúvida e a resposta guardam o texto inteiro no `detalhe`; a frase se monta aqui. */
function textoDoEvento(e: EventoLido, c: ContaLida): string {
  if (e.tipo === 'duvida') return eventoDuvida(c.nome, c.sexo);
  if (e.tipo === 'duvida_respondida' && e.quemNome) return eventoResposta(e.quemNome, e.detalhe);
  return e.detalhe;
}

export function montarVista(d: DadosDaVista) {
  const { c } = d;
  const fuso = c.fuso;
  const paga = estaPaga(c.situacao);
  const turno = turnoDa(c);
  const multa = c.tipo === 'multa';
  const l = paga ? d.lancamento : null;
  const pagoDia = l ? dataNoFusoDaLoja(l.pagoEm, fuso) : null;
  const pagoHora = l
    ? new Intl.DateTimeFormat('en-GB', { timeZone: fusoValido(fuso), hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(l.pagoEm)
    : null;
  const temValores = multa || c.numeros !== null;
  const recibo: LinhasDoRecibo | null = temValores
    ? linhasDoRecibo(
        contaDoRecibo(c, { loja: d.loja, cnpj: d.cnpj, inssCentavos: d.inssCentavos, liquidoCentavos: d.liquidoCentavos }),
        l ? { pagoEm: l.pagoEm, chavePixMascarada: l.chavePixMascarada } : null,
        c.situacao === 'recibo_confirmado' ? c.reciboConfirmadoEm : null,
      )
    : null;
  const horas = c.numeros ? horasDasBatidas(c.marcacoes, turno) : null;
  const podeAbrirPonto = d.podeAbrirPonto && c.fonte === 'regem';
  const falta = c.situacao === 'marcacao_faltando' && c.falta ? c.falta : null;
  const notas = [
    d.lancamento && paga && pagoDia ? notaDoDiaDoPagamento(pagoDia, d.feriados) : null,
    c.duvidaAbertaEm ? NOTA_DA_DUVIDA : null,
  ].filter(Boolean);
  return {
    convocacaoId: c.convocacaoId,
    tipo: c.tipo,
    situacao: c.situacao,
    rotulo: seloDaConta({ situacao: c.situacao, duvidaAberta: c.duvidaAbertaEm !== null, nome: c.nome, sexo: c.sexo }),
    versao: c.versao ?? '',
    // O relógio da loja: o "quando a loja pagou" nasce na hora de lá, que é a que o servidor confere (`quando-pagou.ts`).
    fuso: fusoValido(fuso),
    // De onde vieram as marcações: a errada se corrige lá (Pessoas › Gerenciamento de ponto, ou a Secullum — V65).
    fonte: c.fonte,
    pessoa: { nome: c.nome, sexo: c.sexo, primeiroNome: primeiroNomeDe(c.nome) },
    turno: {
      dia: diaComAno(c.data),
      funcao: `${c.funcao ?? 'Colaborador'} · intermitente`,
      convocacao: `${horarioDaConta(c)}${c.aceitaEm ? ` · aceita em ${diaCurto(dataNoFusoDaLoja(c.aceitaEm, fuso))}` : ''}`,
    },
    marcacoes: c.marcacoes.map((m) => ({
      hora: horaDaBatida(m.local.slice(11, 16)),
      rotulo: ROTULO_DA_MARCACAO[m.tipo] ?? m.tipo,
      dia: m.local.slice(0, 10) === c.data ? null : diaCurto(m.local.slice(0, 10)),
    })),
    faltaNaLista: falta && (falta.tipo === 'entrada' || falta.tipo === 'saida') ? { rotulo: falta.tipo === 'saida' ? 'saída' : 'entrada' } : null,
    resumoDasHoras: horas?.completa ? resumoDasHoras(horas) : null,
    falta: falta
      ? {
          ...textosDaFalta(falta, c.fonte ?? 'regem'),
          avisoDoMister: avisoDoMister(d.avisoDoMister),
          ondeIncluir: c.fonte ?? ('regem' as const),
          podeAbrirPonto,
        }
      : null,
    avisos:
      c.situacao === 'esperando_ponto'
        ? [
            {
              codigo: c.motivoEspera ?? 'turno_por_vir',
              texto: `${maiuscula(
                esperandoNaFrase({ motivoEspera: c.motivoEspera, nome: c.nome, sexo: c.sexo, aceitaEm: c.aceitaEm, semContatoDesde: d.semContatoDesde, fuso }),
              )}.`,
            },
          ]
        : c.avisos.map((a) => ({ codigo: a.codigo, texto: a.texto })),
    horaNoturna: c.numeros ? horaNoturna(c.numeros, c.fonte ?? 'regem') : null,
    parcelas: multa
      ? parcelasDaMulta(c.multaCentavos ?? 0, c.multaBaseCentavos)
      : c.numeros
        ? parcelasDaGaveta(c.numeros, d.inssCentavos, d.liquidoCentavos, valeDaConta(c))
        : [],
    notaDasParcelas: c.numeros ? NOTA_DAS_PARCELAS : null,
    inss: c.numeros ? d.inss : null,
    vale: multa
      ? null
      : valeNaConta({
          vtQuer: c.vtQuer,
          vale: d.vale,
          nome: c.nome,
          sexo: c.sexo,
          inicioDoTurno: instantesDoTurno(turno, fuso).inicio,
          fim: c.fim,
          fuso,
          desconto: valeDaConta(c),
        }),
    custo: c.numeros ? custoDaConta(c.numeros) : null,
    conferida: c.conferidaEm
      ? textoDaConferida({ porNome: c.conferidaPorNome, em: c.conferidaEm, fuso, liquidoCentavos: d.liquidoCentavos, paga })
      : null,
    formulario:
      c.situacao === 'conferida'
        ? {
            para: c.nome,
            chavePix: d.chave?.mascara ? chaveNoFormulario(d.chave.mascara, c.nome, c.sexo) : null,
            chaveAviso: d.chave?.recusa ?? d.chave?.aviso ?? null,
            valorCentavos: d.liquidoCentavos,
            valorTexto: `${reais(d.liquidoCentavos)}, o líquido`,
          }
        : null,
    pagamento: l
      ? {
          ...textoDoPagamento({
            valorCentavos: l.valorCentavos,
            pagoEm: l.pagoEm,
            lancadoEm: l.lancadoEm,
            envio: l.reciboEnvio,
            enviadoEm: l.reciboEnviadoEm,
            nome: c.nome,
            sexo: c.sexo,
            fuso,
          }),
          lancamentoId: l.id,
          pagoEm: `${pagoDia}T${pagoHora}`,
          comprovante: { mime: l.comprovante.mime, bytes: l.comprovante.bytes },
        }
      : null,
    confirmacao: c.situacao === 'recibo_confirmado' && c.reciboConfirmadoEm ? textoDaConfirmacao(c.nome, c.sexo, c.reciboConfirmadoEm, fuso) : null,
    duvidas: duvidasDaConta(d.eventos, fuso),
    recibo: recibo ? { previa: !paga, linhas: recibo } : null,
    mudouDepoisDePaga: c.mudouDepoisDePagaEm ? EVENTO_MUDOU_DEPOIS_DE_PAGA : null,
    multa: multa ? { texto: textoDaMulta({ multaCentavos: c.multaCentavos ?? 0, data: c.data, pagarAte: c.pagarAte, paga }) } : null,
    historico: d.eventos.map((e) => {
      const dia = dataNoFusoDaLoja(e.em, fuso);
      return { em: `${dia.slice(8, 10)}/${dia.slice(5, 7)} ${horaNoFusoDaLoja(e.em, fuso)}`, texto: textoDoEvento(e, c) };
    }),
    notaDoHistorico: notas.length ? notas.join(' ') : null,
    rodape: rodapeDaConta({ situacao: c.situacao, falta: c.falta, podeAbrirPonto, data: c.data, confirmadaEm: c.reciboConfirmadoEm, fuso }),
  };
}
export type ContaVista = ReturnType<typeof montarVista>;
