import { dataNoFusoDaLoja } from '../../common/data';
import { diaBr } from '../contas-a-pagar/contas.regras';
import { CONFIGURACAO, deFora, type OndeFica } from '../fiscal-conferencia/fiscal-conferencia.textos';
import {
  acabou, chipsDaObrigacao, EMPRESA, FILTROS, quandoDaObrigacao, ROTULO_DA_SITUACAO, SITUACOES, type Chip, type Situacao,
} from './agenda.regras';
import { paraQuemLe } from './agenda.textos';
import type { Cadastro, EmpresaDaAgenda, LojaDaAgenda } from './cadastro-da-agenda';
import { destaVez, diaEscrito, mesEscrito } from './datas-das-obrigacoes';
import { nasContas, type GuiaConferida, type Obrigacao } from './obrigacao-da-agenda';
import { FONTES_LIDAS_EM, fontesPorId, OBRIGACOES, QUEM_CURTO, temAvisoObrigatorio, type QuemFazAObrigacao } from './obrigacoes';

// O QUE A TELA RECEBE de cada obrigação: a linha da lista e as partes da gaveta, com os textos prontos. Funções puras. A tela mostra o que
// sai daqui; o que falta é dito com palavras, e o que a pessoa não pode ver nem chega a ela.

export type QuemOlha = { presidente: boolean; veValores: boolean };

/** O dia em que algo aconteceu, no fuso da loja. */
const noDia = (em: string, fuso: string | null): string => diaBr(dataNoFusoDaLoja(new Date(em), fuso));

/** Por que não há valor para mostrar. */
export type SemValor = 'declaracao' | 'oculto' | 'falta';
const semValor = (o: Obrigacao, v: QuemOlha): SemValor | null =>
  OBRIGACOES[o.tipo].especie !== 'pagar' ? 'declaracao' : !v.veValores ? 'oculto' : o.valorCentavos === null ? 'falta' : null;

export type ItemDaAgenda = {
  id: string; nome: string; sub: string; escopo: string; lojaId: string | null;
  situacao: Situacao; rotulo: string; chips: Chip[];
  valorCentavos: number | null; estimado: boolean; semValor: SemValor | null;
  abre: string | null; vence: string; quando: string;
  quemFaz: QuemFazAObrigacao; quemCurto: string;
};
export const naLista = (o: Obrigacao, v: QuemOlha): ItemDaAgenda => ({
  id: o.id, nome: o.nome, sub: o.sub, escopo: o.escopo, lojaId: o.lojaId, situacao: o.situacao, rotulo: ROTULO_DA_SITUACAO[o.situacao], chips: chipsDaObrigacao(o),
  valorCentavos: v.veValores ? o.valorCentavos : null, estimado: v.veValores && o.estimado, semValor: semValor(o, v),
  abre: o.abre, vence: o.vence, quando: quandoDaObrigacao(o, o.hoje),
  quemFaz: o.quemFaz, quemCurto: !v.presidente && o.quemFaz === 'loja' ? 'O presidente paga' : QUEM_CURTO[o.quemFaz],
});

/** As situações explicadas, na ordem da lista ("O que cada situação quer dizer"). */
const O_QUE_QUER_DIZER: Record<Situacao, string> = {
  atrasada: 'Passou do dia e não foi paga, ou a declaração não tem o recibo do contador.',
  semguia: 'Passou o dia em que o contador costuma mandar, e a guia não está aqui.',
  lancada: 'A guia foi conferida e lançada em Contas a pagar com o PIN. Espera o pagamento.',
  vencelogo: 'Vence em até 7 dias. Na declaração, o contador entrega; no salário, você paga.',
  prevista: 'Mais de 7 dias, ou a guia ainda não tinha de ter chegado. O valor pode ser estimado.',
  paga: 'Baixa pelo extrato ou com o PIN.',
  confirmada: 'Paga, e a consulta oficial mostra o pagamento na Receita. O FGTS não tem essa consulta.',
  entregue: 'Declaração com o recibo que o contador mandou.',
  fechada: 'O prazo para escolher acabou. Aparece só no mês em que fechou.',
};
/** O que só o imposto e a declaração podem ser: o gerente não recebe nem o nome. */
const SO_COM_O_PRESIDENTE: readonly Situacao[] = ['confirmada', 'entregue', 'fechada'];
const mostra = (s: Situacao | 'todas', presidente: boolean): boolean => presidente || s === 'todas' || !SO_COM_O_PRESIDENTE.includes(s);

export const legendaPara = (presidente: boolean) =>
  SITUACOES.filter((s) => mostra(s, presidente)).map((s) => ({ situacao: s, nome: ROTULO_DA_SITUACAO[s], texto: O_QUE_QUER_DIZER[s] }));
/** As situações que filtram, com a contagem do que esta pessoa vê. */
export const filtrosPara = (presidente: boolean, n: Record<Situacao | 'todas', number>) =>
  FILTROS.filter((f) => mostra(f.situacao, presidente)).map((f) => ({ ...f, n: n[f.situacao] }));

/** Os filtros de quem faz e de loja. São do presidente: o gerente vê a loja dele e o que é da equipe. */
export const FILTRO_DE_QUEM: readonly { valor: QuemFazAObrigacao; nome: string }[] = [
  { valor: 'loja', nome: 'Você paga' }, { valor: 'contador', nome: 'O contador entrega' }, { valor: 'janela', nome: 'Você e o contador decidem' },
];
export const filtroDeLoja = (c: Cadastro, lojas: readonly { id: string; nome: string }[]): { valor: string; nome: string }[] =>
  [{ valor: EMPRESA, nome: c.empresas.length > 1 ? 'Das empresas' : 'Empresa toda' }, ...lojas.map((l) => ({ valor: l.id, nome: l.nome }))];

/** As frases da linha do alto. O gerente recebe a que diz o que ele vê, e nenhuma do imposto. */
export function cabecalhoDaAgenda(
  v: QuemOlha,
  o: {
    empresas: readonly EmpresaDaAgenda[]; varias: boolean; lojas: readonly { nome: string }[]; hoje: string; conferidoEm: string | null; conferirComContador: boolean;
    /** O presidente com uma loja escolhida no alto da página, quando há outras: a lista não mostra o que é delas. */
    soUmaLoja: boolean;
  },
): string[] {
  if (!v.presidente)
    return [`Você vê as datas da ${o.lojas.map((l) => deFora(l.nome, 40)).join(' e ') || 'sua loja'} que pedem algo de você: o salário, o 13º e a taxa da prefeitura. Imposto da empresa fica com o presidente e o contador.`];
  const mes = mesEscrito(o.hoje);
  return [
    ...o.empresas.map((e) => (o.varias ? `${e.escopo}: ${e.regime.frase}` : e.regime.frase)),
    `datas lidas nas fontes oficiais em ${diaBr(FONTES_LIDAS_EM)}`,
    ...(o.conferidoEm ? [`${mes} conferido com o contador em ${diaBr(o.conferidoEm)}`] : o.conferirComContador ? [`${mes} ainda não conferido com o contador`] : []),
    'consulta oficial desligada',
    ...(o.soUmaLoja && o.lojas[0] ? [`só o que é da ${deFora(o.lojas[0].nome, 40)} e da empresa dela; para ver outra loja, escolha no alto da página`] : []),
  ];
}

// ─── A gaveta ─────────────────────────────────────────────────────────────────────────────────────

/** O que prova que ela está resolvida, quando é daqui que se sabe. */
export function provaDaObrigacao(o: Obrigacao): string | null {
  const { linha } = o;
  if (o.situacao === 'entregue') return linha?.recibo ? `Recibo ${deFora(linha.recibo, 60)}.` : null;
  if (o.situacao !== 'paga' || !linha?.pagaEm) return null;
  return `Baixa com o PIN${linha.baixa?.nome ? ` por ${deFora(linha.baixa.nome, 40)}` : ''}.`;
}

export function dataNaTela(o: Obrigacao) {
  const t = OBRIGACOES[o.tipo];
  const seguro = !acabou(o.situacao) && o.situacao !== 'atrasada' ? o.ultimoDiaSeguro : null;
  return {
    regra: t.regra,
    destaVez: destaVez(o.tipo, o.daRegra, o.feriados),
    contadorDisse: o.linha?.disse === 'outra_data' ? `O contador disse ${diaEscrito(o.vence)}. É a data que vale aqui.` : null,
    ultimoDiaSeguro: seguro && { dia: seguro, texto: `${diaEscrito(seguro)}.${temAvisoObrigatorio(o.tipo) ? ' O aviso deste dia é obrigatório: sai mesmo com os avisos em pausa.' : ''}` },
    confirmar: t.confirmar ? `A confirmar com o contador: ${t.confirmar}.` : null,
  };
}

/** Nulo na janela: não há valor de que falar. */
export function quantoNaTela(o: Obrigacao, v: QuemOlha): { valorCentavos: number | null; estimado: boolean; semValor: SemValor | null; de: string } | null {
  if (OBRIGACOES[o.tipo].especie === 'escolher') return null;
  const falta = semValor(o, v);
  const DE = {
    pago: 'O que foi pago.', conta: 'Da conta a pagar.', guia: 'Da guia.', folha: 'Da folha que o contador mandou.', estimado: `Estimado. ${o.esperado?.de ?? ''}.`,
  };
  const de = falta === 'declaracao' ? 'Sem valor: é uma declaração.'
    : falta === 'oculto' ? 'Oculto: o seu perfil não tem a permissão "Ver valores em R$".'
      : o.valorDe ? DE[o.valorDe]
        : o.situacao === 'paga' ? 'A baixa foi dada sem o valor.'
          : OBRIGACOES[o.tipo].area === 'folha' ? 'Falta o total da folha que o contador manda.' : 'Ainda não há de onde tirar: aparece quando a guia chegar.';
  return { valorCentavos: v.veValores ? o.valorCentavos : null, estimado: v.veValores && o.estimado, semValor: falta, de };
}

/** O total da folha que alguém já informou, para o diálogo abrir com ele. Só o presidente informa. */
export const folhaNaTela = (o: Obrigacao, v: QuemOlha): { liquidaCentavos: number | null; brutaCentavos: number | null; soOTotal: boolean } | null =>
  v.presidente && OBRIGACOES[o.tipo].area === 'folha'
    ? { liquidaCentavos: o.linha?.valorCentavos ?? null, brutaCentavos: o.linha?.brutaCentavos ?? null, soOTotal: o.tipo !== 'salario' } : null;

export type AcaoDaGuia = 'lancar' | 'lancar_com_o_contador' | 'descartar' | 'ver_em_contas';
/** O que o presidente pode fazer com ela agora. A gravação confere pela mesma função. */
export function acoesDaGuia(g: Pick<GuiaConferida, 'agora' | 'resultado'>): AcaoDaGuia[] {
  if (g.agora === 'descartada') return [];
  if (g.agora !== 'chegou') return ['ver_em_contas'];
  return g.resultado.situacao === 'confere' ? ['lancar', 'descartar'] : g.resultado.situacao === 'segurada' ? ['lancar_com_o_contador', 'descartar'] : ['descartar'];
}

/**
 * Antes do PIN, a tela só sabe SE a guia traz o código ou o Pix. Depois dele, recebe os dois para a pessoa colar no banco: Contas a pagar
 * guarda o código, mas não o Pix copia e cola, e o FGTS só se paga por ele.
 */
export function guiaNaTela(g: GuiaConferida, fuso: string | null) {
  const [titulo, texto] = g.agora === 'segurada_nas_contas'
    ? ['Segurada em Contas a pagar', 'A conferência de quem recebe a segurou. É de lá que se libera ou se descarta.']
    : g.agora === 'paga' ? ['Paga', `A baixa está em Contas a pagar${g.pagaEm ? `, com o dia ${diaBr(g.pagaEm)}` : ''}.`]
      : g.agora === 'lancada' ? ['Em Contas a pagar', `Lançada${g.lancada ? ` em ${noDia(g.lancada.em, fuso)}` : ''} com o PIN${g.confirmada ? ', depois que o contador confirmou' : ''}.`]
        : [g.resultado.titulo, g.resultado.texto];
  return {
    id: g.id, versao: g.versao, situacao: g.agora, confere: g.resultado.situacao, titulo, texto, motivos: g.resultado.motivos.map((m) => m.motivo), comparacao: g.resultado.comparacao,
    valorCentavos: g.lida.valorCentavos, vencimento: g.lida.vencimento, quemRecebe: g.lida.quemRecebe, temCodigo: g.lida.linhaDigitavel !== null, temPix: g.lida.pix !== null,
    paraPagar: g.agora === 'lancada' ? { linhaDigitavel: g.lida.linhaDigitavel, pixCopiaECola: g.lida.pix?.copiaECola ?? null } : null,
    origem: g.origem, fotoRef: g.fotoRef, mandada: g.mandada, confirmada: g.confirmada, contaId: g.contaId ?? g.tituloId, acoes: acoesDaGuia(g),
  };
}
export type GuiaNaTela = ReturnType<typeof guiaNaTela>;

function textoDaGuia(o: Obrigacao, v: QuemOlha): string {
  const { guia } = OBRIGACOES[o.tipo];
  if (!guia) return 'Não tem guia: é o pagamento da folha, pelo total que o contador manda.';
  const chegou = o.guias.find((g) => g.agora !== 'chegou' || g.resultado.situacao !== 'nunca');
  if (chegou) return `Chegou${chegou.mandada ? ` em ${noDia(chegou.mandada.em, o.fuso)}` : ''}, e foi conferida com a agenda.`;
  if (acabou(o.situacao)) return 'Paga sem a guia passar por aqui.';
  const ate = diaBr(o.guiaAte as string);
  const passou = (o.guiaAte as string) <= o.hoje;
  if (guia === 'trinta_dias_antes') return `${v.presidente ? 'Emita' : 'O presidente emite'} a guia no site da prefeitura até ${ate}.${passou ? ' Ela ainda não está aqui.' : ''}`;
  return passou ? `O contador costuma mandar até ${ate}. Ainda não chegou.` : `Esperada até ${ate}.`;
}
/** Nula no que não tem o que pagar. O gerente recebe só o texto: a guia e a conferência dela são do presidente. */
export const guiasNaTela = (o: Obrigacao, v: QuemOlha): { texto: string; guias: GuiaNaTela[] } | null =>
  OBRIGACOES[o.tipo].especie !== 'pagar' ? null : { texto: textoDaGuia(o, v), guias: v.presidente ? o.guias.map((g) => guiaNaTela(g, o.fuso)) : [] };

/** A conta da guia, quando não aparece daqui: Contas a pagar mostra as da loja escolhida no alto. `loja` nula: a conta não tem loja aberta. */
export function contaEmOutraLoja(o: Obrigacao, v: { presidente: boolean; cadastro: Cadastro }, unidade: string | null): { loja: string | null } | null {
  const g = v.presidente && unidade !== null ? o.guias.find(nasContas) : undefined;
  return !g || g.naContaLoja === unidade ? null : { loja: v.cadastro.lojas.find((l) => l.id === g.naContaLoja)?.nome ?? null };
}

export type LinhaDoPagamento = { titulo: string; valor: string; detalhe: string };
export function pagamentoNaTela(o: Obrigacao, v: QuemOlha): LinhaDoPagamento[] | null {
  const { especie, area, guia } = OBRIGACOES[o.tipo];
  if (especie !== 'pagar') return null;
  const lancada = o.guias.find((g) => g.agora === 'paga' || g.agora === 'lancada');
  const linhas: LinhaDoPagamento[] = [
    !guia ? { titulo: 'Em Contas a pagar', valor: 'Não precisa', detalhe: 'Sai da folha' }
      : lancada ? { titulo: 'Em Contas a pagar', valor: lancada.lancada ? `Lançada em ${noDia(lancada.lancada.em, o.fuso)}` : 'Lançada', detalhe: 'Com o PIN de aprovação' }
        : o.parada === 'nas_contas' ? { titulo: 'Em Contas a pagar', valor: 'Segurada', detalhe: 'A conferência de quem recebe a segurou' }
          : { titulo: 'Em Contas a pagar', valor: 'Ainda não', detalhe: acabou(o.situacao) ? 'Foi paga sem passar por lá' : `Entra quando ${v.presidente ? 'você' : 'o presidente'} lançar a guia com o PIN` },
    o.pagaEm || o.situacao === 'paga'
      ? { titulo: 'Paga', valor: o.pagaEm ? diaBr(o.pagaEm) : 'Sim', detalhe: o.linha?.pagaEm ? `Declarada com o PIN${o.linha.baixa?.nome ? ` por ${deFora(o.linha.baixa.nome, 40)}` : ''}` : 'A baixa está em Contas a pagar' }
      : {
          titulo: 'Paga', valor: 'Ainda não',
          detalhe: o.naConta || o.parada === 'nas_contas' ? 'A baixa se dá em Contas a pagar, pelo extrato ou com o PIN' : v.presidente ? 'A baixa se dá aqui, com o PIN' : 'Quem dá a baixa é o presidente, com o PIN',
        },
  ];
  if (area === 'imposto')
    linhas.push(
      o.tipo === 'fgts'
        ? { titulo: 'No governo', valor: 'O FGTS não tem consulta oficial', detalhe: 'Fica com o extrato ou com o PIN' }
        : { titulo: 'No governo', valor: 'A consulta oficial ainda não está ligada', detalhe: 'Enquanto isso, vale o extrato ou o PIN' },
    );
  return linhas;
}

export type Extra = { titulo: string; textos: string[] };
/** O que só uma obrigação tem para dizer. */
export function extrasNaTela(o: Obrigacao, v: QuemOlha, consignado: boolean): Extra[] {
  if (o.podeVirMaior)
    return [{
      titulo: 'Por que pode vir maior',
      textos: ['Quem estava no regime de caixa em 2026 soma, na conta de dezembro, tudo o que vendeu até 31/12 e ainda não recebeu.', 'O valor certo é o da guia: separe mais do que o de costume até ela chegar.'],
    }];
  if (o.tipo === 'fgts' && consignado) return [{ titulo: 'O consignado vai nesta guia', textos: [OBRIGACOES.consignado.oQueE({ mes: '', numero: 0, ano: 0, pessoas: null, consignado }), OBRIGACOES.consignado.seAtrasar?.texto ?? ''] }];
  if (o.tipo === 'taxa_prefeitura')
    return [{
      titulo: 'Como pagar',
      textos: [
        `Em muita cidade a guia não vem pelo correio: ${v.presidente ? 'emita' : 'o presidente emite'} no site da prefeitura, com o login da empresa. O Regem nunca entra com a senha.`,
        `O papel da ${deFora(o.escopo, 40)} fica em Vencimentos. Aqui fica o dinheiro; lá, o papel.`,
      ],
    }];
  if (o.tipo === 'janela_ibs_cbs')
    return [{
      titulo: 'O que pesa na escolha',
      textos: [
        'No regime regular, bar e restaurante têm alíquota 40% menor na comida e na bebida sem álcool preparada na casa.',
        'A gorjeta repassada e a comissão dos apps saem da base.',
        'Perdeu a janela, fica como está até setembro.',
        'Qual custa menos para a loja, só o contador diz.',
      ],
    }];
  if (o.tipo === 'janela_simples') return [{ titulo: 'O que o Regem não faz', textos: ['Nunca pede a opção nem parcela dívida.'] }];
  return [];
}

/** De onde vem a data, e o que o contador disse dela. */
export function deOndeNaTela(o: Obrigacao, v: QuemOlha, taxa: LojaDaAgenda['taxa'] | null, conferirComContador: boolean) {
  const { linha } = o;
  const por = linha?.contador ? `Anotado por ${deFora(linha.contador.nome, 40) || 'quem conferiu'}` : '';
  const DISSE = { confere: 'Conferida', outra_data: `Ele corrigiu para ${diaBr(o.vence)}`, nao_tem: 'Ele disse que a empresa não tem esta obrigação' };
  return {
    texto: o.tipo !== 'taxa_prefeitura' ? null
      : taxa?.papel === o.daRegra.vence ? 'Do papel da loja, em Vencimentos.'
        : taxa?.datas.includes(o.daRegra.vence) ? 'Da regra da cidade, em Vencimentos.' : 'Da guia ou do pagamento gravado aqui: o papel e a regra da cidade não dizem mais a data deste ano.',
    fontes: fontesPorId(OBRIGACOES[o.tipo].fontes),
    contador: linha?.disse
      ? { texto: `${DISSE[linha.disse]}${linha.contador ? ` em ${noDia(linha.contador.em, o.fuso)}` : ''}`, detalhe: por }
      : {
          texto: 'Ainda não',
          detalhe: !conferirComContador ? 'A conferência do mês está desligada nos ajustes' : `${v.presidente ? 'Mande' : 'O presidente manda'} o mês para ele conferir data por data`,
        },
  };
}

export const seAtrasarNaTela = (o: Obrigacao) => {
  const { seAtrasar } = OBRIGACOES[o.tipo];
  return seAtrasar ? { texto: seAtrasar.texto, fontes: fontesPorId(seAtrasar.fontes) } : null;
};

export const oQueENaTela = (o: Obrigacao, v: QuemOlha): { oQueE: string; quem: string } => ({ oQueE: paraQuemLe(o.oQueE, v.presidente), quem: paraQuemLe(OBRIGACOES[o.tipo].quem, v.presidente) });

// ─── O que falta ──────────────────────────────────────────────────────────────────────────────────

/** Uma falta, com o lugar da tela onde se resolve. `obrigacaoId`: resolve-se nela mesma. O contador, nos ajustes da agenda. */
export type Falta = { oQue: 'regime' | 'cnpj' | 'taxa' | 'equipe' | 'contador' | 'folha' | 'extrato'; texto: string; onde: OndeFica | null; obrigacaoId?: string };
export const EM_VENCIMENTOS: OndeFica = { texto: 'Vencimentos', rota: '/vencimentos' };
export const EM_COLABORADORES: OndeFica = { texto: 'Cadastros › Colaboradores', rota: '/cadastros' };
export const EM_BANCO: OndeFica = { texto: 'Financeiro › Banco e repasses', rota: '/financeiro/banco' };

/** O que falta para a agenda estar inteira. `empresas` vem vazia para o gerente: para ele, só a taxa da loja dele. */
export function oQueFalta(o: { empresas: readonly EmpresaDaAgenda[]; varias: boolean; lojas: readonly LojaDaAgenda[]; temContador: boolean }): Falta[] {
  const L: Falta[] = [];
  for (const e of o.empresas) {
    const dela = o.varias ? `${e.escopo}: ` : '';
    const { codigo, cobre, frase, pede } = e.regime;
    if (pede) L.push({ oQue: 'regime', texto: `${dela}${frase}. ${pede}`, onde: codigo === 'falta' || codigo === 'misturado' ? CONFIGURACAO : null });
    if (cobre && !e.cnpj) L.push({ oQue: 'cnpj', texto: `${dela}falta o CNPJ na configuração fiscal. Sem ele, toda guia que chegar fica segurada.`.replace(/^f/, 'F'), onde: CONFIGURACAO });
    if (!e.empregados) L.push({ oQue: 'equipe', texto: `${dela}ninguém está de carteira assinada no cadastro. Sem a equipe, o salário, o FGTS e o eSocial não aparecem.`.replace(/^n/, 'N'), onde: EM_COLABORADORES });
  }
  for (const l of o.lojas)
    if (l.taxa.falta) L.push({ oQue: 'taxa', texto: `Falta a data da taxa da prefeitura da ${deFora(l.nome, 40)}. ${l.taxa.falta} Guarde o papel em Vencimentos, e ela aparece aqui.`, onde: EM_VENCIMENTOS });
  if (o.empresas.length && !o.temContador) L.push({ oQue: 'contador', texto: 'Falta o contato do contador. Diga nos ajustes da agenda, e as perguntas saem prontas para ele.', onde: null });
  return L;
}
