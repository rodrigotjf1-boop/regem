import { minutosParados, contaDaExclusividade, type SeguroContraALoja } from './contas-do-contrato';
import type { QuedaLida, Reajuste } from './contratos.banco';
import { avisosDoAluguel, janelaDoAluguel, MESES_COM_TAXA_EXTRA, momentoDoAluguel, NOME_DO_RAMO, podeTerPassado, proximaData } from './contratos.regras';
import { comMaiuscula, diaBr, diaComSemana, emPontos, emPorcento, emReais, falta, mesEscrito, mesNaFrase, noDia, plural, quando, veioAMais, type Tom } from './contratos.textos';
import { NOME_DA_GARANTIA, type Contrato } from './data-que-vale';
import { somarMeses } from '../vencimento-regras/vencimento-regras';

// A GAVETA DE CADA CONTRATO (protótipo `mockups/regem-caixa-e-contratos.html`, as gavetas `GK`): o alto, as partes e o que dá para fazer. O servidor
// monta tudo pronto; a tela e o Mister só mostram. Ninguém aqui diz se a loja tem o direito, nem o que o seguro cobre: quem diz é o advogado e o
// corretor. O que é só do presidente nem chega a esta conta quando quem olha é o gerente (`contratos.banco.ts`). Puro.

export interface LinhaDaParte {
  rotulo: string;
  valor: string;
  nota?: string;
  forte?: boolean;
}
export interface Parte {
  titulo: string;
  texto?: string;
  linhas?: LinhaDaParte[];
  itens?: string[];
  tabela?: { legenda: string; colunas: string[]; linhas: string[][] };
  /** Uma observação em letra menor, no fim da parte. */
  nota?: string;
}
export const ACOES = [
  'conferir', 'data', 'mudar', 'reajuste', 'desfazer_reajuste', 'boleto', 'pasta', 'perguntas', 'conta', 'responder', 'certificado', 'certificado_chegou', 'queda', 'quedas', 'cancelar',
  'lembrar', 'devolver', 'encerrar', 'voltar',
] as const;
export type Acao = (typeof ACOES)[number];
export interface BotaoDaGaveta {
  acao: Acao;
  nome: string;
  principal?: boolean;
}
export interface Gaveta {
  topo: { tom: Tom; frase: string; detalhe: string };
  partes: Parte[];
  acoes: BotaoDaGaveta[];
}

/** O que a gaveta usa além do contrato: cada peça lida só para o tipo que a mostra. */
export interface ParaAGaveta {
  presidente: boolean;
  reajuste: Reajuste | null;
  seguro: (SeguroContraALoja & { estoqueCentavos: number | null }) | null;
  /** As quedas do mês que a gaveta mostra: este mês ou, sem nenhuma, o mês passado. */
  quedas: { mes: string; lista: QuedaLida[] } | null;
  /** Quantas o Regem viu e ninguém anotou ainda. */
  vistas?: number;
  /** O dia do último papel de controle de pragas guardado em Vencimentos. */
  ultimaVisita: string | null;
}

const linha = (rotulo: string, valor: string | null | undefined, mais: Partial<LinhaDaParte> = {}): LinhaDaParte[] => (valor ? [{ rotulo, valor, ...mais }] : []);
const nomesDasGarantias = (c: Contrato): string | null => (c.garantias.length ? c.garantias.map((g, i) => (i ? NOME_DA_GARANTIA[g].toLowerCase() : NOME_DA_GARANTIA[g])).join(' e ') : c.garantiasDitas ? 'Nenhuma' : null);
/** "Uma vez por ano, em janeiro, pelo IGP-M", ou como o papel escreve. */
function reajusteEscrito(c: Contrato): string | null {
  if (!c.dados.indice && !c.dados.mesDoReajuste && c.doPapel.reajuste) return c.doPapel.reajuste;
  const partes = [c.mesDoReajuste ? `em ${mesEscrito(`2000-${String(c.mesDoReajuste).padStart(2, '0')}-01`)}` : '', c.indice ? `pelo ${c.indice}` : ''].filter(Boolean);
  return partes.length ? `Uma vez por ano, ${partes.join(', ')}` : null;
}

/** De onde saiu a data, e quem a conferiu. O trecho do papel vem junto enquanto a data espera alguém. */
function deOndeSaiu(c: Contrato): Parte[] {
  const p = c.papel;
  const f = c.doPapel.fim;
  if (!p) return c.conferidoPor ? [{ titulo: 'De onde saiu', texto: `${c.conferidoPor} escreveu as datas. O papel ainda não está guardado.` }] : [];
  const guardou = `${p.guardadoPor ?? 'Alguém da loja'} guardou o papel em ${diaBr(p.guardadoEm)}.`;
  if (f && c.deOndeAData === 'pessoa' && c.acabaEm !== f.dia)
    return [{ titulo: 'De onde saiu', texto: `${guardou} ${f.outroDia ? 'Eu li' : 'Ele diz'} ${diaBr(f.dia)}${f.onde ? ` (${f.onde.toLowerCase()})` : ''}, e ${c.conferidoPor ?? 'alguém da loja'} corrigiu para ${diaBr(c.acabaEm!)}.` }];
  if (f && !c.conferido)
    return [
      {
        titulo: 'De onde saiu',
        texto:
          `${guardou} Eu li ${f.outroDia ? `duas vezes e não bateu: ${diaBr(f.dia)} e ${diaBr(f.outroDia)}` : diaBr(f.dia)}${f.onde ? `, na ${f.onde.toLowerCase()}` : ''}. ` +
          'A data só vale depois de você conferir com o papel.',
        ...(f.trecho ? { itens: [`O papel diz: "${f.trecho}"`] } : {}),
      },
    ];
  if (!f && c.conferidoPor) return [{ titulo: 'De onde saiu', texto: `${guardou} ${c.conferidoPor} escreveu as datas.` }];
  if (!f) return [{ titulo: 'De onde saiu', texto: `${guardou} Ele ainda está sem a data.` }];
  return [{ titulo: 'De onde saiu', texto: `${c.doPapel.lido ? 'Lido do papel que você guardou.' : guardou} ${c.conferidoPor ? `${c.conferidoPor} conferiu as datas.` : 'As datas foram conferidas em Vencimentos.'}` }];
}

const valorPorMes = (c: Contrato): LinhaDaParte[] => linha('Por mês', c.valorCentavos ? emReais(c.valorCentavos) : null);
const todoDia = (c: Contrato): LinhaDaParte[] => linha('Vence', c.diaDoMes ? `Todo dia ${c.diaDoMes}` : null);

/** O alto da gaveta quando falta alguma coisa para a data valer. */
function topoDaFalta(c: Contrato): Gaveta['topo'] | null {
  const p = proximaData(c, c.hoje);
  if (p.falta === 'conferir') return { tom: 'warn', frase: 'Falta conferir a data', detalhe: 'Veja no papel e confirme. Até lá, eu não aviso antes de vencer.' };
  if (p.falta === 'data') return { tom: 'warn', frase: 'Falta a data', detalhe: 'Sem ela, eu não aviso antes de vencer. Ela está no papel do contrato.' };
  return null;
}
const comecoEFim = (c: Contrato): LinhaDaParte[] => [
  ...linha('Começou em', c.comecaEm ? diaBr(c.comecaEm) : null),
  ...linha(c.acabaEm && c.acabaEm < c.hoje ? 'Acabou em' : 'Acaba em', c.acabaEm ? `${diaBr(c.acabaEm)}${c.conferido ? '' : ' (falta conferir)'}` : null),
];

// ─── O aluguel ─────────────────────────────────────────────────────────────────────────

function parteDoBoleto(r: Reajuste, hoje: string): Parte {
  const aMais = r.veioCentavos - r.certoCentavos;
  return {
    titulo: `O boleto de ${mesNaFrase(r.mes, hoje)}`,
    linhas: [
      { rotulo: 'Era', valor: emReais(r.baseCentavos) },
      { rotulo: 'Pelo contrato', valor: emReais(r.certoCentavos), nota: `${r.indice} de ${emPorcento(r.indiceCentesimos)} em 12 meses, até ${mesNaFrase(r.indiceMes, hoje)}. De onde veio: ${r.fonte}` },
      { rotulo: 'Veio', valor: emReais(r.veioCentavos), forte: true },
      { rotulo: aMais >= 0 ? 'A mais, por mês' : 'A menos, por mês', valor: aMais ? emReais(Math.abs(aMais)) : 'Nada: veio certo', forte: aMais > 0 },
    ],
  };
}

function doAluguel(c: Contrato, x: ParaAGaveta): Omit<Gaveta, 'acoes'> {
  const fim = c.acabaEm && c.conferido ? c.acabaEm : null;
  const m = fim ? momentoDoAluguel(fim, c.hoje) : null;
  const j = fim ? janelaDoAluguel(fim) : null;
  const topo: Gaveta['topo'] =
    topoDaFalta(c) ??
    (m === 'vencido'
      ? { tom: 'crit', frase: `Venceu ${falta(fim!, c.hoje)}`, detalhe: 'O dono do imóvel pode pedir a saída em 30 dias.' }
      : m === 'longe'
        ? { tom: 'info', frase: `O prazo para garantir a renovação abre em ${diaBr(j!.abre)}`, detalhe: `Fecha em ${diaBr(j!.fecha)}. Depois, o direito de pedir a renovação pode se perder.` }
        : m === 'aberta'
          ? { tom: 'crit', frase: `O prazo da renovação fecha ${falta(j!.fecha, c.hoje)}`, detalhe: `Ele abriu em ${diaBr(j!.abre)}. O direito de renovar pode ter passado ou não: fale com o advogado agora.` }
          : { tom: 'crit', frase: `Acaba ${falta(fim!, c.hoje)}`, detalhe: 'O direito de renovar pode ter passado. Pergunte ao advogado, com o contrato na mão.' });

  const partes: Parte[] = [
    {
      titulo: 'O contrato',
      linhas: [
        ...linha('Com quem', c.comQuem),
        ...comecoEFim(c),
        ...linha('Aluguel', c.valorCentavos ? emReais(c.valorCentavos) : null),
        ...todoDia(c),
        ...linha('Reajuste', reajusteEscrito(c)),
        ...linha('Garantia', nomesDasGarantias(c)),
        ...linha('Multa de saída', c.doPapel.multa ? comMaiuscula(c.doPapel.multa) : null),
      ],
    },
  ];
  if (x.reajuste) partes.push(parteDoBoleto(x.reajuste, c.hoje));

  const atencao: string[] = [];
  if (c.garantias.length > 1) atencao.push(`O contrato tem ${c.garantias.length === 2 ? 'duas' : c.garantias.length} garantias. A lei só aceita uma. Pergunte ao advogado.`);
  if (c.dados.naMatricula === false) atencao.push('O contrato não está anotado na matrícula do imóvel. Se ele for vendido, o novo dono pode pedir a saída em 90 dias.');
  if (c.doPapel.abreMao) atencao.push('O papel diz que a loja abre mão da renovação. Pergunte ao advogado se isso vale.');
  if (atencao.length) partes.push({ titulo: 'O que pede atenção', itens: atencao });

  if (fim && podeTerPassado(fim, c.hoje) && m !== 'vencido')
    partes.push({
      titulo: 'O que a lei diz',
      itens: [
        `O pedido de renovação na Justiça se faz de ${diaBr(j!.abre)} a ${diaBr(j!.fecha)}, de 12 a 6 meses antes do fim.`,
        m === 'aberta' ? 'Se dá para renovar, quem diz é o advogado.' : 'O prazo já fechou, e esse direito pode ter passado. Quem diz é o advogado.',
      ],
    });
  if (m === 'vencido') {
    partes.push({
      titulo: 'O que a lei diz',
      itens: [
        'Sem contrato novo, o aluguel continua, mas sem prazo.',
        `O pedido de renovação na Justiça tinha de ser feito até ${diaBr(j!.fecha)}. Esse direito pode ter passado: pergunte ao advogado.`,
        'Um contrato novo, por escrito e com prazo, devolve a segurança.',
      ],
    });
    partes.push({
      titulo: 'O que pedir no novo',
      itens: ['Cinco anos de prazo. É o que dá o direito de pedir a renovação depois.', 'O reajuste por um índice só, uma vez por ano.', 'A regra para o caso de o imóvel ser vendido, anotada na matrícula.'],
    });
  } else if (fim) {
    partes.push({
      titulo: 'Os meus avisos',
      linhas: avisosDoAluguel(fim, c.hoje).map((a) => ({ rotulo: a.nome, valor: a.dia ? (a.dado ? `${diaBr(a.dia)}, já passou` : comMaiuscula(diaComSemana(a.dia, c.hoje))) : a.dado ? 'Já passou' : 'Toda semana' })),
    });
  }
  return { topo, partes };
}

// ─── O seguro ──────────────────────────────────────────────────────────────────────────

/** O que costuma fazer falta depois do acidente. A apólice que não traz uma destas vira pergunta ao corretor, nunca "não está coberto". */
const O_QUE_PROCURO: readonly { chave: string; frase: string }[] = [
  { chave: 'terceiros', frase: 'O cliente que se machuca ou passa mal.' },
  { chave: 'entrega', frase: 'A entrega feita pela loja.' },
  { chave: 'loja_parada', frase: 'A comida perdida e a loja parada quando falta luz.' },
];
export const coberturaDoIncendio = (c: Contrato): number | null => c.doPapel.coberturas.find((x) => x.chave === 'incendio')?.limiteCentavos || c.dados.incendioCentavos || null;
/** As frases do que o papel lido não traz. Sem leitura, vazio: não achar e não ler são coisas diferentes. */
export const oQueNaoAchei = (c: Contrato): string[] => (c.doPapel.coberturas.length ? O_QUE_PROCURO.filter((o) => !c.doPapel.coberturas.some((x) => x.chave === o.chave)).map((o) => o.frase) : []);

const FALTA_NA_CONTA: Record<SeguroContraALoja['falta'][number], string> = {
  estoque: 'quanto vale o estoque de hoje',
  equipamentos: 'quanto valem os equipamentos',
  cobertura: 'até quanto o seguro cobre no incêndio',
};
function doSeguro(c: Contrato, x: ParaAGaveta): Omit<Gaveta, 'acoes'> {
  const p = proximaData(c, c.hoje);
  const passou = !!p.dia && p.dia < c.hoje;
  const topo: Gaveta['topo'] = topoDaFalta(c) ?? {
    tom: passou ? 'crit' : tomPeloPrazo(p.dia!, c.hoje),
    frase: passou ? `Venceu ${falta(p.dia!, c.hoje)}` : `Acaba ${falta(p.dia!, c.hoje)}`,
    detalhe: `${passou ? `Venceu ${noDia(p.dia!, c.hoje)}` : comMaiuscula(noDia(p.dia!, c.hoje))}. O seguro contra incêndio dos bens da empresa é obrigatório.`,
  };
  const partes: Parte[] = [{ titulo: 'O contrato', linhas: [...linha('Com quem', c.comQuem), ...comecoEFim(c), ...valorPorMes(c), ...todoDia(c), ...linha('Última parcela', c.pagaAte ? diaBr(c.pagaAte) : null)] }];
  const tem = c.doPapel.coberturas.length
    ? c.doPapel.coberturas.map((k) => ({ rotulo: k.nome, valor: k.texto }))
    : linha('Incêndio', c.dados.incendioCentavos ? `Até ${emReais(c.dados.incendioCentavos)}` : null);
  if (tem.length) partes.push({ titulo: 'O que ele tem', linhas: tem });
  const naoAchei = oQueNaoAchei(c);
  if (naoAchei.length) partes.push({ titulo: 'O que não achei escrito', itens: naoAchei, nota: 'Não achar não quer dizer que não esteja coberto: pergunte ao corretor.' });
  if (x.seguro) {
    const s = x.seguro;
    const linhas = [
      ...linha('Equipamentos', c.dados.equipamentosCentavos ? emReais(c.dados.equipamentosCentavos) : null),
      ...linha('Estoque', s.estoqueCentavos ? emReais(s.estoqueCentavos) : null),
      ...linha('Somados', s.somadosCentavos ? emReais(s.somadosCentavos) : null, { forte: true }),
      ...linha(s.acimaCentavos !== null && s.acimaCentavos > 0 ? 'Acima do seguro' : 'O seguro cobre', s.acimaCentavos === null ? null : s.acimaCentavos > 0 ? emReais(s.acimaCentavos) : 'Os dois somados'),
    ];
    partes.push({
      titulo: 'O que a loja tem hoje',
      ...(linhas.length ? { linhas } : {}),
      ...(s.falta.length ? { nota: `Para a conta inteira, falta saber ${s.falta.map((f) => FALTA_NA_CONTA[f]).join(', e ')}.` } : {}),
    });
  }
  partes.push({ titulo: 'Se acontecer algo', texto: 'Avise a seguradora no mesmo dia. Ela tem 30 dias para responder e 30 para pagar.' });
  partes.push({ titulo: 'Quem diz o que está coberto', texto: 'É o corretor. Eu só leio o papel e preparo as perguntas.' });
  return { topo, partes };
}

/** O tom do alto pelo tempo que falta: vermelho até 30 dias. */
function tomPeloPrazo(dia: string, hoje: string): Tom {
  const n = Math.round((Date.parse(`${dia}T00:00:00Z`) - Date.parse(`${hoje}T00:00:00Z`)) / 86_400_000);
  return n <= 30 ? 'crit' : n <= 180 ? 'info' : 'ok';
}

// ─── A proposta, a marca, os serviços e o emprestado ───────────────────────────────────

function daProposta(c: Contrato): Omit<Gaveta, 'acoes'> {
  const conta = c.dados.conta;
  const menos = c.dados.menosComissaoCentesimos;
  const r = conta && menos !== undefined ? contaDaExclusividade({ ...conta, menosComissaoCentesimos: menos }) : null;
  const p = proximaData(c, c.hoje);
  const topo: Gaveta['topo'] = topoDaFalta(c) ?? {
    tom: 'ouro',
    frase: p.dia! < c.hoje ? `O prazo para responder passou ${falta(p.dia!, c.hoje)}` : `Responda até ${diaComSemana(p.dia!, c.hoje)}`,
    detalhe: !r ? 'Faça a conta de um mês antes de responder.' : r.diferencaCentavos < 0 ? 'Pela conta de hoje, você perde mais do que ganha.' : 'Pela conta de hoje, você ganha mais do que perde. Leia a multa antes.',
  };
  const partes: Parte[] = [
    {
      titulo: 'O que a proposta diz',
      linhas: [
        ...linha('De quem', c.comQuem),
        ...linha('Por quanto tempo', c.dados.meses ? plural(c.dados.meses, 'mês', 'meses') : null),
        ...linha('Em troca', menos !== undefined ? `${emPontos(menos)} a menos de comissão` : null),
        ...linha('Se sair antes', c.dados.seSairAntes),
        ...linha('A mais', c.dados.sobre),
      ],
    },
  ];
  if (r && conta)
    partes.push({
      titulo: 'A conta de um mês',
      linhas: [
        { rotulo: `Vende: ${conta.ondeFica}`, valor: emReais(conta.vendeOndeFicaCentavos) },
        { rotulo: 'Economiza', valor: emReais(r.economizaCentavos), forte: true },
        { rotulo: `Vende: ${conta.ondeSai}`, valor: emReais(conta.vendeOndeSaiCentavos) },
        { rotulo: 'Sobra dessas vendas', valor: emReais(r.perdeCentavos), forte: true, nota: `${emPorcento(conta.sobraCentesimos)} do que vende, depois da comida, da taxa e da entrega` },
        { rotulo: 'Diferença', valor: `${r.diferencaCentavos < 0 ? '-' : ''}${emReais(Math.abs(r.diferencaCentavos))} por mês`, forte: true },
      ],
      nota: `Conta feita ${noDia(conta.em, c.hoje)}.`,
    });
  partes.push({ titulo: 'O que a regra diz', texto: 'No acordo do iFood com o Cade, a exclusividade vai até 2 anos para marca com menos de 30 restaurantes.' });
  partes.push({ titulo: 'Antes de assinar', texto: 'Peça ao advogado para ler a multa e a renovação automática.' });
  return { topo, partes: partes.concat(deOndeSaiu(c)) };
}

function daMarca(c: Contrato): Omit<Gaveta, 'acoes'> {
  const fim = c.acabaEm && c.conferido ? c.acabaEm : null;
  const extra = fim ? somarMeses(fim, MESES_COM_TAXA_EXTRA) : null;
  const abriu = fim ? somarMeses(fim, -12) <= c.hoje : false;
  const topo: Gaveta['topo'] =
    topoDaFalta(c) ??
    (fim! < c.hoje
      ? { tom: 'crit', frase: `O registro venceu ${falta(fim!, c.hoje)}`, detalhe: extra! >= c.hoje ? `Ainda dá para renovar pagando a taxa extra, até ${diaBr(extra!)}.` : 'O prazo com a taxa extra também passou. Fale com quem cuida da marca.' }
      : { tom: tomPeloPrazo(fim!, c.hoje), frase: `Renove até ${diaComSemana(fim!, c.hoje)}`, detalhe: abriu ? 'O pedido já pode ser feito. Está no último ano do registro.' : `O pedido pode ser feito a partir de ${diaBr(somarMeses(fim!, -12))}.` });
  return {
    topo,
    partes: [
      {
        titulo: 'O registro',
        linhas: [...linha('Marca', c.nome), ...linha('Onde', c.comQuem), ...linha('Registrada em', c.comecaEm ? diaBr(c.comecaEm) : null), ...linha('Vale até', fim ? diaBr(fim) : null), ...linha('Com taxa extra', extra ? `Até ${diaBr(extra)}` : null)],
      },
      ...(c.dados.lembrarEm ? [{ titulo: 'O lembrete', texto: `Eu lembro você ${noDia(c.dados.lembrarEm, c.hoje)}.` }] : []),
      { titulo: 'Se passar', texto: 'O registro acaba, e outra pessoa pode pedir o nome.' },
      { titulo: 'Quem faz', texto: 'Você ou quem cuida da marca, no site do INPI. Cuidado com boleto de "renovação" que chega pelo correio: quem cobra é só o INPI.' },
      ...deOndeSaiu(c),
    ],
  };
}

function daSeguranca(c: Contrato): Omit<Gaveta, 'acoes'> {
  const p = proximaData(c, c.hoje);
  const vencido = !!c.certificadoAte && c.certificadoAte < c.hoje;
  return {
    topo:
      p.falta === 'certificado'
        ? { tom: 'warn', frase: vencido ? `O certificado venceu ${falta(c.certificadoAte!, c.hoje)}` : 'Falta o certificado', detalhe: 'Só empresa autorizada pela Polícia Federal pode fazer segurança.' }
        : { tom: tomPeloPrazo(p.dia!, c.hoje), frase: comMaiuscula(quando(p, c.hoje)), detalhe: 'Eu lembro de pedir de novo antes de vencer.' },
    partes: [
      { titulo: 'O serviço', linhas: [...linha('Quem faz', c.comQuem), ...linha('Quando', c.dados.sobre), ...comecoEFim(c), ...valorPorMes(c), ...linha('Certificado até', c.certificadoAte ? diaBr(c.certificadoAte) : null)] },
      { titulo: 'O que pedir', texto: 'O certificado de regularidade, que a Polícia Federal emite pela internet. Ele tem validade: eu lembro de pedir de novo.' },
      { titulo: 'Se não tiver', texto: 'Não contrate por fora. Se alguém se machucar, a conta pode vir para a loja. Fale com o advogado.' },
      ...deOndeSaiu(c),
    ],
  };
}

function daInternet(c: Contrato, x: ParaAGaveta): Omit<Gaveta, 'acoes'> {
  const p = proximaData(c, c.hoje);
  const passou = !!p.dia && p.dia < c.hoje;
  const topo: Gaveta['topo'] = topoDaFalta(c) ?? {
    tom: passou ? 'ok' : 'info',
    frase: comMaiuscula(quando(p, c.hoje)),
    detalhe: passou ? 'Trocar de operadora já não tem multa.' : 'Ela não pode renovar sozinha.',
  };
  const partes: Parte[] = [{ titulo: 'O contrato', linhas: [...linha('Com quem', c.comQuem), ...linha('Plano', c.dados.sobre), ...valorPorMes(c), ...(x.presidente ? todoDia(c) : [])] }];
  const q = x.quedas;
  const vi = (mais: string) => `O Regem viu a loja sem internet ${mais}${x.vistas === 1 ? '1 vez' : `${x.vistas} vezes`}. Em "Anotar uma queda", ${x.vistas === 1 ? 'ela já vem com a hora' : 'elas já vêm com a hora'}.`;
  if (q?.lista.length)
    partes.push({
      titulo: `As quedas de ${mesNaFrase(q.mes, c.hoje)}`,
      ...(x.vistas ? { texto: vi('mais ') } : {}),
      tabela: { legenda: `As quedas da internet em ${mesNaFrase(q.mes, c.hoje)}`, colunas: ['Dia', 'Das', 'Até'], linhas: q.lista.map((l) => [comMaiuscula(diaComSemana(l.dia, c.hoje)), l.das, l.ate]) },
      nota: `${tempoEscrito(minutosParados(q.lista))} sem internet. A operadora tem de descontar o tempo parado.`,
    });
  else if (x.vistas) partes.push({ titulo: 'As quedas', texto: `Nenhuma anotada. ${vi('')} A operadora tem de descontar o tempo parado.` });
  else partes.push({ titulo: 'As quedas', texto: 'Nenhuma anotada. Quando a internet cair, anote a hora: a operadora tem de descontar o tempo parado.' });
  partes.push({
    titulo: 'O que dá para fazer',
    itens: ['Pedir o desconto das quedas.', p.dia ? (passou ? 'Trocar de operadora sem multa.' : `Depois de ${diaBr(p.dia)}, trocar de operadora sem multa.`) : 'Ver no contrato até quando vai a fidelidade.'],
  });
  return { topo, partes: partes.concat(x.presidente ? deOndeSaiu(c) : []) };
}
/** "1 h 25 min", "40 min". */
export const tempoEscrito = (minutos: number): string => [Math.floor(minutos / 60) ? `${Math.floor(minutos / 60)} h` : '', minutos % 60 ? `${minutos % 60} min` : ''].filter(Boolean).join(' ') || '0 min';

function doServico(c: Contrato, x: ParaAGaveta): Omit<Gaveta, 'acoes'> {
  const p = proximaData(c, c.hoje);
  const topo: Gaveta['topo'] =
    topoDaFalta(c) ??
    (p.dia! < c.hoje
      ? { tom: 'crit', frase: `Venceu ${falta(p.dia!, c.hoje)}`, detalhe: 'Veja se vale renovar, ou se a loja já trocou de empresa.' }
      : tomPeloPrazo(p.dia!, c.hoje) === 'ok'
        ? { tom: 'ok', frase: 'Em dia', detalhe: `Vale até ${diaComSemana(p.dia!, c.hoje)}.` }
        : { tom: tomPeloPrazo(p.dia!, c.hoje), frase: `Acaba ${falta(p.dia!, c.hoje)}`, detalhe: `${comMaiuscula(noDia(p.dia!, c.hoje))}. Veja se vale renovar.` });
  return {
    topo,
    partes: [
      { titulo: 'O contrato', linhas: [...linha('O que é', c.ramo ? NOME_DO_RAMO[c.ramo] : null), ...linha('Com quem', c.comQuem), ...linha('Combinado', c.dados.sobre), ...comecoEFim(c), ...valorPorMes(c), ...(x.presidente ? todoDia(c) : [])] },
      ...(c.ramo === 'pragas' ? [{ titulo: 'O papel de cada visita', texto: `Fica em Vencimentos.${x.ultimaVisita ? ` O último foi guardado em ${diaBr(x.ultimaVisita)}.` : ''}` }] : []),
      ...(x.presidente ? deOndeSaiu(c) : []),
    ],
  };
}

function doEmprestado(c: Contrato, x: ParaAGaveta): Omit<Gaveta, 'acoes'> {
  const p = proximaData(c, c.hoje);
  const topo: Gaveta['topo'] =
    topoDaFalta(c) ??
    (p.dia
      ? { tom: p.dia < c.hoje ? 'crit' : tomPeloPrazo(p.dia, c.hoje), frase: comMaiuscula(quando(p, c.hoje)), detalhe: p.dia < c.hoje ? 'Quem atrasa pode ter de pagar aluguel dele.' : 'Combine a retirada antes.' }
      : { tom: 'ok', frase: 'Sem data para devolver', detalhe: 'Mas quem emprestou pode pedir de volta.' });
  return {
    topo,
    partes: [
      { titulo: 'O que foi combinado', linhas: [...linha('De quem é', c.comQuem), ...linha('Está em', [c.loja, c.dados.onde].filter(Boolean).join(', ')), ...linha('Para quê', c.dados.sobre), ...linha('Chegou em', c.comecaEm ? diaBr(c.comecaEm) : null)] },
      { titulo: 'O que é da loja', itens: ['Cuidar dele como se fosse seu. Se estragar por descuido, a loja paga.', 'Devolver quando pedirem. Se atrasar, a loja paga aluguel dele.'] },
      ...(x.presidente && c.papel?.temArquivo ? [{ titulo: 'A foto de quando chegou', texto: `Está guardada em Vencimentos, de ${diaBr(c.papel.guardadoEm)}.` }] : []),
    ],
  };
}

// ─── O que dá para fazer ───────────────────────────────────────────────────────────────

function acoesDe(c: Contrato, x: ParaAGaveta): BotaoDaGaveta[] {
  if (c.encerradoEm) return x.presidente ? [{ acao: 'voltar', nome: 'Voltou a valer' }] : [];
  const b: BotaoDaGaveta[] = [];
  const por = (acao: Acao, nome: string): void => void b.push({ acao, nome });
  const f = proximaData(c, c.hoje).falta;
  if (x.presidente && f === 'conferir') por('conferir', 'Conferir a data');
  if (x.presidente && f === 'data') por('data', 'Pôr a data');
  switch (c.tipo) {
    case 'aluguel':
      por('pasta', 'Montar a pasta');
      if (veioAMais(x.reajuste, c.hoje)) por('boleto', 'Escrever sobre o boleto');
      por('reajuste', x.reajuste ? 'Conferir outro boleto' : 'Conferir o boleto');
      if (x.reajuste) por('desfazer_reajuste', `Tirar a conta de ${mesEscrito(x.reajuste.mes)}`);
      break;
    case 'seguro':
      por('perguntas', 'Ver as perguntas ao corretor');
      por('pasta', 'Mandar ao advogado');
      break;
    case 'proposta':
      if (c.dados.conta) por('responder', 'Responder');
      por('conta', c.dados.conta ? 'Refazer a conta' : 'Fazer a conta de um mês');
      por('pasta', 'Mandar ao advogado');
      break;
    case 'marca':
      por('lembrar', c.dados.lembrarEm ? 'Mudar o lembrete' : 'Lembrar num dia');
      break;
    case 'emprestado':
      por('devolver', 'Devolver');
      break;
    default:
      if (c.ramo === 'seguranca') {
        por('certificado', 'Pedir o certificado');
        por('certificado_chegou', 'O certificado chegou');
      } else if (c.ramo === 'internet') {
        if (x.quedas?.lista.length) por('quedas', 'Pedir o desconto');
        por('queda', 'Anotar uma queda');
        if (x.presidente) por('cancelar', 'Escrever a carta de saída');
      }
  }
  if (x.presidente) {
    if (c.acabaEm && c.conferido) por('data', 'Corrigir uma data');
    por('mudar', 'Mudar os dados');
    por('encerrar', 'Acabou para a loja');
  }
  if (b[0]) b[0].principal = true;
  return b;
}

/** A gaveta inteira, como a pessoa a vê. */
export function gavetaDoContrato(c: Contrato, x: ParaAGaveta): Gaveta {
  const g =
    c.tipo === 'aluguel' ? doAluguel(c, x)
    : c.tipo === 'seguro' ? doSeguro(c, x)
    : c.tipo === 'proposta' ? daProposta(c)
    : c.tipo === 'marca' ? daMarca(c)
    : c.tipo === 'emprestado' ? doEmprestado(c, x)
    : c.ramo === 'seguranca' ? daSeguranca(c)
    : c.ramo === 'internet' ? daInternet(c, x)
    : doServico(c, x);
  const partes = (c.tipo === 'aluguel' || c.tipo === 'seguro' ? g.partes.concat(deOndeSaiu(c)) : g.partes).filter((p) => p.texto || p.nota || p.linhas?.length || p.itens?.length || p.tabela);
  return {
    topo: c.encerradoEm ? { tom: 'info', frase: 'Acabou para a loja', detalhe: 'Este contrato não avisa mais, nem entra no caixa.' } : g.topo,
    partes,
    acoes: acoesDe(c, x),
  };
}
