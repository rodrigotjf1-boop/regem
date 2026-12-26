import { diaCurto, diaDaSemanaDe } from '../../common/horario-da-data';
import { diaBr } from '../contas-a-pagar/contas.regras';
import { comMaiuscula, deFora, emReais, nomes } from '../fiscal-conferencia/fiscal-conferencia.textos';
import { EMPRESA_TODA, eVenceNoDia, guiaDoContador, guiaPassou, type LinhaDaAgenda } from './agenda.regras';
import { diaEscrito, mesEscrito, porqueMudou, type DataDaObrigacao } from './datas-das-obrigacoes';
import type { CaixaDiaADia, GuardarParaODecimo } from './dinheiro-da-agenda';
import type { Motivo } from './guia.regras';
import { OBRIGACOES, PERGUNTAS_DA_JANELA, temAvisoObrigatorio, type Tipo } from './obrigacoes';

// AS FRASES DA AGENDA — funções puras. A tela, a conversa com o contador e o Mister mostram o que sai daqui; ninguém monta a frase de novo.

export type Faixa = { tom: 'critico' | 'atencao' | 'info' | 'ouro' | 'ok'; titulo: string; texto: string };

/** O caminho da tela, como no menu. */
export const ONDE_FICA_A_AGENDA = 'Financeiro › Impostos e obrigações';
export const ONDE_FICAM_OS_AJUSTES = `${ONDE_FICA_A_AGENDA} › Ajustes`;

/** "Salários de novembro" e "INSS e IR descontados de novembro": o verbo da frase concorda com o nome. */
const NO_PLURAL: ReadonlySet<Tipo> = new Set<Tipo>(['salario', 'inss_ir']);
export const oVerbo = (tipo: Tipo, passou: boolean): string => (NO_PLURAL.has(tipo) ? (passou ? 'venceram' : 'vencem') : passou ? 'venceu' : 'vence');

/** "DAS de novembro", "Salários de novembro (Loja Centro)": como se fala dela numa mensagem. A empresa só entra quando há mais de uma. */
export function nomeNaMensagem(l: Pick<LinhaDaAgenda, 'tipo' | 'nome' | 'sub' | 'escopo'>): string {
  const nome = l.tipo === 'parcelamento' ? `${l.nome}, ${l.sub.charAt(0).toLowerCase()}${l.sub.slice(1)}` : l.nome;
  return l.escopo === EMPRESA_TODA ? nome : `${nome} (${deFora(l.escopo, 40)})`;
}

/** "Vence sexta, 18/12. O dia 20 cai no domingo, e a data vem antes." */
export function fraseDoVencimento(l: { tipo: Tipo; vence: string; daRegra: DataDaObrigacao }, hoje: string): string {
  const quando = `${comMaiuscula(oVerbo(l.tipo, l.vence < hoje))} ${diaEscrito(l.vence)}`;
  if (l.vence !== l.daRegra.vence) return `${quando}, a data que o contador disse.`;
  const porque = porqueMudou(l.daRegra);
  return porque && l.vence >= hoje ? `${quando}. ${porque}, e a data ${l.daRegra.mudou === 'antecipou' ? 'vem antes' : 'vai para o dia útil seguinte'}.` : `${quando}.`;
}

/** "na quinta, 07/01" */
const noDiaEscrito = (dia: string): string => `${[0, 6].includes(diaDaSemanaDe(dia)) ? 'no' : 'na'} ${diaEscrito(dia)}`;

/** Os textos falam com quem paga. Para o gerente, quem paga é o presidente. */
export const paraQuemLe = (texto: string, presidente: boolean): string => (presidente ? texto : texto.replace(/\bVocê (paga|emite)\b/g, 'O presidente $1').replace(/\bvocê paga\b/g, 'o presidente paga'));

/** Passou do dia e não foi paga: a guia daquele dia não serve mais, e sai outra. O salário e o 13º não têm guia. */
function pedeOutraGuia(l: LinhaDaAgenda, presidente: boolean): string {
  if (!OBRIGACOES[l.tipo].guia || l.guiaVence) return '';
  if (guiaDoContador(l.tipo)) return ' Se não, peça a guia atualizada ao contador.';
  return ` Se não, ${presidente ? 'emita' : 'o presidente emite'} a guia atualizada no site da prefeitura.`;
}

/** A guia que virou conta tem a baixa em Contas a pagar; o resto (o salário, o 13º, a guia não lançada), aqui, com o PIN. */
function ondeDarBaixa(l: LinhaDaAgenda, presidente: boolean): string {
  if (l.naConta) return `A guia está em Contas a pagar${eVenceNoDia(l)}. Se já foi paga, a baixa se dá lá.${pedeOutraGuia(l, presidente)}`;
  if (l.parada === 'nas_contas') return 'A guia está segurada em Contas a pagar. Veja lá quem recebe antes de pagar.';
  const baixa = `Se já foi paga, ${presidente ? 'dê baixa com o PIN' : 'o presidente dá baixa com o PIN'}.`;
  if (l.parada === 'segurada') return `A guia que chegou não bate com a agenda: ${presidente ? 'veja o que é e pergunte ao contador' : 'o presidente vê com o contador'}. ${baixa}`;
  const daGuia = guiaPassou(l) ? 'A guia chegou, mas o dia dela passou. '
    : l.parada === 'para_lancar' ? `A guia chegou${eVenceNoDia(l)}: ${presidente ? 'lance com o PIN' : 'o presidente lança com o PIN'}. ` : '';
  return `${daGuia}${baixa}${pedeOutraGuia(l, presidente)}`;
}

export function faixaDaObrigacao(l: LinhaDaAgenda, presidente: boolean, prova: string | null = null): Faixa {
  const declaracao = OBRIGACOES[l.tipo].especie === 'declarar';
  const vence = diaEscrito(l.vence);
  if (l.situacao === 'fechada') return { tom: 'info', titulo: `A janela fechou em ${diaBr(l.vence)}`, texto: 'Se ficou dúvida sobre o que foi escolhido, pergunte ao contador.' };
  if (l.quemFaz === 'janela')
    return { tom: 'info', titulo: `Janela de ${diaBr(l.abre as string)} a ${diaBr(l.vence)}`, texto: 'Quem escolhe é você com o contador. O Regem leva as perguntas.' };
  if (l.situacao === 'entregue') return { tom: 'ok', titulo: `Entregue pelo contador em ${diaBr(l.entregueEm as string)}`, texto: prova ?? 'O recibo está anotado aqui.' };
  if (l.situacao === 'confirmada') return { tom: 'ok', titulo: 'Confirmada no governo', texto: prova ?? 'A consulta oficial mostra o pagamento.' };
  if (l.situacao === 'paga') return { tom: 'ok', titulo: l.pagaEm ? `Paga em ${diaBr(l.pagaEm)}` : 'Paga', texto: prova ?? 'A baixa está em Contas a pagar.' };
  if (l.situacao === 'atrasada')
    return declaracao
      ? { tom: 'critico', titulo: `Venceu ${vence}, e falta o recibo`, texto: 'Se o contador já entregou, junte o recibo. Se não, pergunte a ele hoje.' }
      : { tom: 'critico', titulo: `Venceu ${vence}, e não foi paga`, texto: ondeDarBaixa(l, presidente) };
  if (l.parada === 'nas_contas') return { tom: 'atencao', titulo: 'A guia ficou segurada em Contas a pagar', texto: `Vence ${vence}. Veja lá quem recebe: é de lá que se libera ou se descarta.` };
  if (l.parada === 'segurada')
    return { tom: 'atencao', titulo: 'A guia chegou e ficou segurada', texto: `Vence ${vence}. ${presidente ? 'Veja o que não bate e pergunte ao contador.' : 'O presidente vê com o contador o que não bate.'}` };
  if (l.parada === 'para_lancar')
    return { tom: 'ouro', titulo: 'A guia chegou e bate com a agenda', texto: `Vence ${vence}. ${presidente ? 'Lance com o PIN' : 'O presidente lança com o PIN'}, e ela entra em Contas a pagar.` };
  if (l.situacao === 'semguia')
    return {
      tom: 'atencao', titulo: 'A guia não chegou',
      texto: `Vence ${vence}. O último dia seguro é ${diaEscrito(l.ultimoDiaSeguro as string)}${temAvisoObrigatorio(l.tipo) ? ': o aviso deste dia é obrigatório' : ''}.`,
    };
  if (l.situacao === 'lancada')
    return { tom: 'info', titulo: 'A guia chegou e está em Contas a pagar', texto: `Vence ${vence}. Lançar não paga: quem paga é ${presidente ? 'você' : 'o presidente'}, no banco.` };
  if (l.situacao === 'vencelogo')
    return { tom: 'ouro', titulo: `Vence ${vence}`, texto: declaracao ? 'O contador entrega. Quando ele mandar o recibo, fecha aqui.' : paraQuemLe('Você paga, no banco.', presidente) };
  return { tom: 'info', titulo: `Prevista para ${vence}`, texto: l.estimado ? 'O valor é estimado até a guia ou a folha chegar.' : 'Nada a fazer por enquanto.' };
}

// ─── O caixa e o 13º ────────────────────────────────────────────────────────────────────

/** `temFolha`: há salário ou 13º na conta. `semValor`: alguma obrigação do período ainda não tem valor, e ficou fora dela. */
export function faixaDoCaixa(c: CaixaDiaADia, hoje: string, o: { temFolha: boolean; semValor: boolean }): Faixa {
  const ate = c.dias[c.dias.length - 1].dia;
  if (!c.falta)
    return {
      tom: o.semValor ? 'info' : 'ok', titulo: `${o.semValor ? 'Pelo que já tem valor, o' : 'O'} caixa cobre ${o.temFolha ? 'a folha' : 'as contas'} até ${diaCurto(ate)}`,
      texto: `O menor saldo é de ${emReais(c.menor.centavos)}, ${noDiaEscrito(c.menor.dia)}.`,
    };
  const { dia, centavos, folha } = c.falta;
  const volta = c.dias.find((d) => d.dia > dia && d.saldoCentavos >= 0);
  const para = folha ? 'para os salários' : dia === hoje ? 'para o que já venceu e o que vence hoje' : 'para o que vence no dia';
  return {
    tom: 'critico',
    titulo: `${dia === hoje ? 'Hoje' : `${comMaiuscula(mesEscrito(dia))}: ${noDiaEscrito(dia)}`}, faltam ${emReais(centavos)} ${para}`,
    texto: `${volta ? `O saldo volta a ficar positivo ${noDiaEscrito(volta.dia)}.` : `O saldo não volta a ficar positivo até ${diaCurto(ate)}.`} O que pagar primeiro é com você.`,
  };
}

/** "Separando R$ 5.938,04 por mês, de janeiro a novembro, o dinheiro está lá em 30/11/2027, quando vence a 1ª parcela." */
export function fraseDoDecimo(g: GuardarParaODecimo, vencimento: string): string {
  const quando = g.de === g.ate ? `em ${mesEscrito(g.de)}` : `por mês, de ${mesEscrito(g.de)} a ${mesEscrito(g.ate)}`;
  return `Separando ${emReais(g.porMesCentavos)} ${quando}, o dinheiro está lá em ${diaBr(vencimento)}, quando vence a 1ª parcela.`;
}

// ─── A conversa com o contador (AO-3 e AO-4) ─────────────────────────────────────────────────────────

/** O começo da mensagem: "Olá, Fulano! Aqui é da Empresa Tal." Os nomes vêm de cadastro: só texto. */
export const saudacao = (quem: string | null, empresa: string): string => {
  const nome = deFora(quem, 40);
  const casa = deFora(empresa, 60);
  return `Olá${nome ? `, ${nome}` : ''}!${casa ? ` Aqui é da ${casa}.` : ''}`;
};

/** O que perguntar do que se paga. A guia que já está na mão não se pede de novo, nem o total que já foi informado. */
function pedeDoQueSePaga(l: LinhaDaAgenda): string {
  const maisNada = 'Falta mais alguma coisa?';
  if (!OBRIGACOES[l.tipo].guia)
    return l.valorCentavos !== null && !l.estimado ? `O total já está com a gente. ${maisNada}` : l.tipo === 'salario' ? 'Qual é o total da folha?' : 'Qual é o total a pagar?';
  if (l.parada === 'nas_contas') return 'A guia que chegou ficou segurada na nossa conferência de quem recebe. Pode conferir?';
  if (l.situacao === 'atrasada')
    return l.guiaVence ? `A guia que está com a gente vence ${diaEscrito(l.guiaVence)}. ${maisNada}` : 'Já consta o pagamento? Se não, pode mandar a guia atualizada?';
  return l.naConta || l.parada === 'para_lancar' ? `A guia já está com a gente. ${maisNada}` : 'Já saiu a guia?';
}

/** A pergunta que cada situação pede. A pessoa lê e muda antes de mandar. Do que não bate vai o fato, nunca o valor que a loja esperava. */
export function perguntaAoContador(l: LinhaDaAgenda, inicio: string, segurada: readonly Motivo[] = []): string {
  if (l.situacao === 'fechada') return `${inicio} Sobre: ${l.nome}. A janela fechou em ${diaBr(l.vence)}. O que ficou escolhido para a empresa?`;
  if (l.quemFaz === 'janela') return perguntasDaJanela(l.tipo, l, inicio);
  const venceu = `que ${oVerbo(l.tipo, l.situacao === 'atrasada')}`;
  const naoBate = segurada.map((m) => m.aoContador ?? m.texto).filter(Boolean);
  const pede = naoBate.length ? `A guia que chegou não bate com a agenda. ${naoBate.join(' ')} Pode conferir?`
    : l.quemFaz === 'contador' ? (l.situacao === 'atrasada' ? 'Já foi entregue? Pode me mandar o recibo?' : 'Pode me mandar o recibo quando entregar?')
      : pedeDoQueSePaga(l);
  return `${inicio} Sobre: ${l.nome}${l.lojaId ? ` (${deFora(l.escopo, 40)})` : ''}, ${venceu} ${diaEscrito(l.vence)}. ${pede}`;
}

export const perguntasDaJanela = (tipo: Tipo, l: Pick<LinhaDaAgenda, 'nome' | 'abre' | 'vence'>, inicio: string): string =>
  [`${inicio} Sobre: ${l.nome}. A janela vai de ${diaBr(l.abre as string)} a ${diaBr(l.vence)}.`, ...(PERGUNTAS_DA_JANELA[tipo] ?? []).map((p, i) => `${i + 1}. ${p}`)].join('\n');

/** O mês inteiro, data por data, para ele confirmar. Sem nenhum valor: número da loja só sai com o PIN. */
export function mensagemDoMes(mes: string, L: readonly Pick<LinhaDaAgenda, 'nome' | 'escopo' | 'abre' | 'vence'>[], perguntas: readonly string[], inicio: string): string {
  const linhas = L.map((l, i) => `${i + 1}. ${l.nome} (${deFora(l.escopo, 40)}): ${l.abre ? `de ${diaBr(l.abre)} a ${diaBr(l.vence)}` : diaEscrito(l.vence)}`);
  return [
    `${inicio} Esta é a nossa agenda de ${mesEscrito(mes)} de ${mes.slice(0, 4)}. Confere data por data?`, ...linhas,
    ...(perguntas.length ? ['E me confirma, por favor:', ...perguntas.map((p) => `- ${p}`)] : []),
  ].join('\n');
}

// ─── O que aconteceu ────────────────────────────────────────────────────────────────────

/** Cada mudança vira um evento, que não se apaga. O detalhe nunca leva documento, telefone, código de pagamento nem chave Pix. */
export const ACOES_DA_AGENDA = [
  'guia_chegou', 'guia_segurada', 'guia_reconferida', 'guia_voltou', 'guia_mudou', 'guia_descartada', 'guia_lancada', 'guia_na_conferencia',
  'folha', 'baixa', 'baixa_desfeita', 'recibo', 'recibo_desfeito', 'perguntou', 'avisou_o_presidente',
  'contador_confere', 'contador_outra_data', 'contador_nao_tem',
  'comecou', 'mes_mandado', 'mes_conferido', 'contador_mudou', 'ajustes_mudaram', 'respondeu',
] as const;
export type AcaoDaAgenda = (typeof ACOES_DA_AGENDA)[number];
export type EventoDaAgenda = { acao: AcaoDaAgenda; quemId: string | null; quemNome: string | null; detalhe: Record<string, unknown>; em: string; /** O dia em que aconteceu, no fuso da loja. */ dia: string };

export function eventoNaTela(e: EventoDaAgenda, o: { eu: string; veValores: boolean }): { em: string; texto: string } {
  const d = e.detalhe;
  const dia = (v: unknown): string => (typeof v === 'string' ? diaBr(v) : '');
  const valor = (v: unknown): string => (o.veValores && typeof v === 'number' ? `, ${emReais(v)}` : '');
  const FRASE: Record<AcaoDaAgenda, () => string> = {
    guia_chegou: () => `a guia chegou${valor(d.valorCentavos)}${d.vencimento ? `, com vencimento em ${dia(d.vencimento)}` : ''}, e bate com a agenda`,
    guia_segurada: () => `a guia chegou${valor(d.valorCentavos)}, e ficou segurada`,
    guia_reconferida: () => (d.soAFoto ? 'a foto da guia foi guardada' : `a guia foi corrigida, e ${d.confere ? 'bate com a agenda' : 'segue segurada'}`),
    guia_voltou: () => `a guia descartada chegou de novo${valor(d.valorCentavos)}, e ${d.confere ? 'bate com a agenda' : 'ficou segurada'}`,
    guia_mudou: () => 'a guia era de outra obrigação, e saiu daqui',
    guia_descartada: () => 'a guia foi descartada',
    guia_lancada: () => `${d.jaEstava ? 'a guia já estava em Contas a pagar, e foi ligada a esta obrigação' : 'a guia foi lançada em Contas a pagar'} com o PIN${d.contadorConfirmou ? ', com a confirmação do contador' : ''}`,
    guia_na_conferencia: () => 'a guia foi para Contas a pagar e ficou segurada lá, na conferência de quem recebe',
    folha: () => (d.liquidaCentavos ?? d.brutaCentavos ? `o total da folha chegou${valor(d.liquidaCentavos ?? d.brutaCentavos)}` : 'o total da folha foi tirado'),
    baixa: () => `paga em ${dia(d.pagoEm)}${valor(d.valorCentavos)}, declarado com o PIN`,
    baixa_desfeita: () => 'a baixa foi desfeita, e a obrigação voltou para a agenda',
    recibo: () => `o contador entregou em ${dia(d.entregueEm)}, e o recibo foi anotado`,
    recibo_desfeito: () => 'o recibo foi tirado, e a obrigação voltou para a agenda',
    perguntou: () => (d.mandada ? 'a pergunta foi mandada ao contador, pelo WhatsApp da loja' : 'a pergunta ao contador foi aberta no WhatsApp'),
    avisou_o_presidente: () => 'o gerente pediu que o presidente olhe',
    contador_confere: () => 'o contador confirmou a data',
    contador_outra_data: () => `o contador disse outra data: ${dia(d.data)}`,
    contador_nao_tem: () => 'o contador disse que a empresa não tem esta obrigação',
    comecou: () => 'a agenda começou',
    mes_mandado: () => `a agenda de ${mesEscrito(String(d.mes ?? ''))} foi para o contador conferir`,
    mes_conferido: () => `a agenda de ${mesEscrito(String(d.mes ?? ''))} foi conferida com o contador`,
    contador_mudou: () => (d.primeira ? 'o contato do contador foi confirmado com o PIN' : 'o contato do contador mudou, com o PIN'),
    ajustes_mudaram: () => (d.contador ? 'os dados do contador foram acertados' : 'os ajustes da agenda mudaram'),
    respondeu: () => {
      if (d.pergunta === 'regime') return d.contadorConfirmou ? 'o contador confirmou o regime da empresa' : 'a confirmação do regime da empresa foi tirada';
      const sobre = { destda: 'a DeSTDA', parcelamento: 'o parcelamento', consignado: 'o empréstimo consignado', parte_variavel: 'a parte variável do 13º' }[String(d.pergunta)] ?? 'a empresa';
      return `a resposta sobre ${sobre}${d.pergunta === 'parte_variavel' ? ` da ${deFora(d.escopo as string, 40)}` : ''} ficou "${d.resposta === 'sim' ? 'sim' : 'não'}"${d.contadorConfirmou ? ', confirmada pelo contador' : ''}`;
    },
  };
  const quem = e.quemId === o.eu ? 'você' : e.quemNome ? deFora(e.quemNome, 40) : null;
  return { em: e.em, texto: `${diaBr(e.dia)}: ${FRASE[e.acao]()}${quem ? ` (${quem})` : ''}.` };
}

/** "Loja Centro e Loja Norte" */
export const lojasEscritas = (L: readonly string[]): string => nomes(L.map((n) => deFora(n, 40)));
