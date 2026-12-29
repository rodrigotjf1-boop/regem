import type { EnvioNaTela, MensagemNaTela } from '../../compras-prontas/envio/envio.telas';
import { NAO_SEI } from '../../compras-prontas/envio/envio.textos';
import { emLista } from '../../compras-prontas/quanto-pedir.textos';
import { ehDia, minuscula } from '../../cozinha/cozinha-contas';
import { maiuscula } from '../../manutencao/manutencao-textos';
import { fazEste } from '../orcamentos/empresas.leitura';
import type { NumeroAchado, PreviaDoOrcamento } from '../orcamentos/orcamentos-envio.service';
import { O_QUE_ATE, quantasDeCadaVez } from '../orcamentos/orcamentos.regras';
import type { telaDoNovo, TelaDoOrcamento } from '../orcamentos/orcamentos.tela';
import type { ItemMostrado } from '../orcamentos/proposta-do-orcamento';
import { escrito, temLetras, TEXTOS_DO_DITADO_DA_MANUTENCAO as T, umDe } from './ditado-da-manutencao';
import { acharPeloNome, empresaDita, type Erro, naoAcheiNaConversa, type Nomeado, ONDE_FICA, osDesteNome, qualDeles, type TextoInteiro, umSo } from './na-conversa';

// O PEDIDO DE ORÇAMENTO NA CONVERSA COM O MISTER (M4; MT-6). Funções puras: o que a pessoa disse, a quais empresas vai, a mensagem mostrada e no que deu.
//
//  • QUEM MANDA É A PESSOA, digitando "enviar" e o número. O que ela viu fica na proposta, e só isso vai: mudou no meio, ela vê e digita de novo.
//  • SÓ VAI A QUEM ESTÁ EM CADASTROS › FORNECEDORES. Endereço, telefone ou e-mail escrito na conversa não vale (V126).
//  • O REGEM NÃO ESCOLHE NEM CONTRATA: mostra as respostas lado a lado.

export const TIPOS_DO_ORCAMENTO = ['manutencao_da_agenda', 'conserto_de_aparelho'] as const;
const NO_CADASTRO = 'Cadastros › Fornecedores';

export interface OrcamentoDito {
  /** Nulo: não disse, e o nome diz. */
  tipo: (typeof TIPOS_DO_ORCAMENTO)[number] | null;
  /** O serviço ou o aparelho, com as palavras da pessoa. */
  qual: string;
  /** Vazio: o que o Regem já escreve. */
  oQue: string;
  /** AAAA-MM-DD, sem conferir. Vazio: a data da agenda. */
  ate: string;
  empresas: string[];
  /** Os da mensagem que já foi mostrada. */
  numeros: number[];
}

const cada = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
export function lerPedidoDeOrcamento(en: Readonly<Record<string, unknown>>): OrcamentoDito {
  const oQue = escrito(en.oQueOrcar, O_QUE_ATE);
  return {
    tipo: umDe(TIPOS_DO_ORCAMENTO, en.tipoDoOrcamento),
    qual: escrito(en.qual, 120),
    oQue: temLetras(oQue) ? oQue : '',
    ate: escrito(en.precisaAte, 12),
    empresas: [...new Set(cada(en.aQuem).flatMap((e) => escrito(e, 60) || []))],
    numeros: [...new Set(cada(en.numeros).map(Number))].filter((n) => Number.isInteger(n) && n > 0 && n < 1_000_000),
  };
}

// ───────────────────────────────────────────── dá para pedir? ─────────────────────────

type Novo = ReturnType<typeof telaDoNovo>;

/** O serviço da agenda, ou o aparelho. "A coifa" é os dois: sem o tipo, a pessoa diz qual. Com o tipo, a outra lista não precisa ser lida. */
export function deQueOrcar({ tipo, qual }: Pick<OrcamentoDito, 'tipo' | 'qual'>, servicos: readonly Nomeado[], aparelhos: readonly Nomeado[]): { servicoId: string } | { aparelhoId: string } | Erro {
  if (!qual) return { erro: T.qual };
  if (tipo) {
    const daAgenda = tipo === 'manutencao_da_agenda';
    const lista = daAgenda ? servicos : aparelhos;
    const este = umSo(lista, qual) ?? { erro: naoAcheiNaConversa(qual, lista.map((x) => x.dito)) };
    if ('erro' in este) return este;
    return daAgenda ? { servicoId: este.id } : { aparelhoId: este.id };
  }
  const estes = osDesteNome({ assunto: null, qual }, servicos, aparelhos);
  if ('erro' in estes) return estes;
  const { servico, aparelho } = estes;
  if (servico && aparelho) return { erro: `Há a manutenção da agenda (${servico.dito}) e o aparelho (${aparelho.dito}). Se a pessoa não disse, pergunte se o orçamento é da manutenção ou de um conserto, e mande em tipoDoOrcamento.` };
  return servico ? { servicoId: servico.id } : { aparelhoId: aparelho!.id };
}

/** Por que não se pede orçamento disto, ou por que esta pessoa não pede; nulo = dá. */
export function porQueNaoPedir(n: Pick<Novo, 'de' | 'emUso' | 'naoPede'>): string | null {
  if (!n.emUso) return n.de.que === 'servico' ? `Esta manutenção está fora da agenda. Primeiro ela volta, em ${ONDE_FICA}.` : `Este aparelho está fora de uso. Primeiro ele volta, em ${ONDE_FICA} › Aparelhos.`;
  return n.naoPede && `${n.naoPede} O orçamento que a loja receber pode ser anotado em ${ONDE_FICA}.`;
}

/** Até quando a loja precisa: o dia que a pessoa disse, ou o da agenda. */
export function ateQuando(dito: string, daAgenda: string | null, hoje: string): { ate: string | null } | Erro {
  if (!dito) return { ate: daAgenda };
  if (!ehDia(dito)) return { erro: T.dia };
  return dito < hoje ? { erro: 'Esse dia já passou. Confirme com a pessoa até quando ela precisa do serviço.' } : { ate: dito };
}

/** As que já estão no orçamento aberto, pela linha delas, e as que entram agora, pelo cadastro. */
export interface AQuem {
  daqui: string[];
  novas: string[];
}
export interface EmpresaDita {
  nome: string;
  /** Quem tem este nome no cadastro. */
  achadas: readonly { fornecedorId: string; nome: string }[];
}

/**
 * Para quem vai. Sem nomes: as do orçamento aberto que ainda não receberam; sem um aberto, quem costuma fazer este serviço. Com nomes: só elas, cada uma
 * achada no orçamento ou no cadastro.
 */
export function escolherEmpresas(x: { novo: Pick<Novo, 'quantas' | 'cabem' | 'empresas'>; aberto: TelaDoOrcamento | null; ditas: readonly EmpresaDita[] }): AQuem | Erro {
  const { novo, aberto, ditas } = x;
  if (ditas.length > novo.quantas) return { erro: `${quantasDeCadaVez(novo.quantas)} Quem muda isso é o presidente, em ${ONDE_FICA}, nos ajustes.` };
  if (!ditas.length) return aberto ? asQueFaltam(aberto, novo.quantas) : asDeSempre(novo);

  const daqui = new Set<string>();
  const novas = new Set<string>();
  for (const { nome, achadas } of ditas) {
    const dentro = acharPeloNome(aberto?.empresas ?? [], nome, (e) => [e.nome]);
    const quais = dentro.length ? dentro : achadas;
    if (quais.length > 1) return { erro: qualDeles(quais.map((e) => e.nome)) };
    if (!quais.length) return { erro: `Não achei "${nome}" em ${NO_CADASTRO}, e o pedido só vai a quem está lá. A pessoa cadastra a empresa, com o e-mail ou o WhatsApp dela, e pede de novo.` };
    if (!dentro.length) {
      novas.add(achadas[0].fornecedorId);
      continue;
    }
    const [e] = dentro;
    if (!e.pode.mandar) return { erro: `A mensagem não vai agora a esta empresa. ${empresaDita(e, aberto!.hoje)}${e.fornecedorId ? '' : ` Ela não está em ${NO_CADASTRO}: quem fala com ela é a loja.`}` };
    daqui.add(e.id);
  }
  if (novas.size > novo.cabem) return { erro: `Este orçamento já tem quase todas as empresas que cabem: ${novo.cabem > 0 ? `só mais ${novo.cabem}` : 'nenhuma mais'}. A pessoa escolhe uma delas ou encerra o orçamento, em ${ONDE_FICA}.` };
  return { daqui: [...daqui], novas: [...novas] };
}

function asQueFaltam(aberto: TelaDoOrcamento, quantas: number): AQuem | Erro {
  const faltam = aberto.empresas.filter((e) => e.pode.mandar).slice(0, quantas);
  if (faltam.length) return { daqui: faltam.map((e) => e.id), novas: [] };
  return { erro: 'As empresas deste orçamento já receberam o pedido ou já responderam. Diga como está cada uma e pergunte se a pessoa quer pedir a mais alguma, com o nome.' };
}
/** Quem limpa o duto não conserta o forno: quem já veio por outro serviço só entra se a pessoa disser. */
function asDeSempre({ empresas, quantas, cabem }: Pick<Novo, 'quantas' | 'cabem' | 'empresas'>): AQuem | Erro {
  const doCadastro = empresas.filter((e) => e.fornecedorId !== null);
  const novas = doCadastro.filter(fazEste).slice(0, Math.min(quantas, cabem)).map((e) => e.fornecedorId!);
  if (novas.length) return { daqui: [], novas };
  const semCadastro = empresas.filter((e) => e.fornecedorId === null).map((e) => `${e.nome} (${minuscula(e.nota)})`);
  return {
    erro: [
      `Pergunte a quais empresas pedir, ${quantas === 1 ? 'uma de cada vez' : `até ${quantas}`}, e chame de novo com os nomes: o pedido só vai a quem está em ${NO_CADASTRO}.`,
      doCadastro.length && `Já fizeram outro serviço aqui: ${emLista(doCadastro.map((e) => e.nome))}.`,
      semCadastro.length && `A loja conhece, mas não cadastrou: ${emLista(semCadastro)}.`,
    ]
      .filter(Boolean)
      .join(' '),
  };
}
/** Um orçamento só não se compara com nada. Nulo = já vai a quantas a loja pede de cada vez. */
export const paraComparar = (vao: number, quantas: number): string | null =>
  vao < quantas ? `Vai só a quem costuma fazer este serviço. Pergunte se a pessoa quer comparar com mais ${quantas - vao === 1 ? 'uma empresa' : `${quantas - vao} empresas`}, com o nome delas.` : null;
/** O que a IA diz junto da mensagem mostrada. `novas`: as que entram agora; `ditas`: as que a pessoa disse pelo nome. */
export function oQueDizerJunto(x: { novas: number; ditas: number; temAberto: boolean; quantas: number }): string | null {
  if (!x.novas) return null;
  if (x.temAberto) return 'Já há um orçamento aberto disto: as empresas novas orçam a mesma coisa, para o mesmo dia, para dar para comparar.';
  return x.ditas ? null : paraComparar(x.novas, x.quantas);
}

// ───────────────────────────────────────────── os números ditos ────────────────────────

export type Destes = { que: 'deste'; orcamentoId: string; lojaId: string; empresas: string[] } | { que: 'nao_achei' | 'das_compras' | 'misturados' | 'de_varios'; numeros: number[] };
/** De quem são estes números, na ordem em que a pessoa disse. O número é um só para todas as mensagens da empresa. */
export function deQuemSao(numeros: readonly number[], achados: readonly NumeroAchado[]): Destes {
  const de = new Map(achados.map((a) => [a.numero, a.daqui]));
  const nada = numeros.filter((n) => !de.has(n));
  const daqui = numeros.flatMap((n) => de.get(n) ?? []);
  if (nada.length || !daqui.length) return { que: nada.length ? 'nao_achei' : 'das_compras', numeros: nada.length ? nada : [...numeros] };
  if (daqui.length < numeros.length) return { que: 'misturados', numeros: [...numeros] };
  const [{ orcamentoId, lojaId }] = daqui;
  return daqui.some((d) => d.orcamentoId !== orcamentoId) ? { que: 'de_varios', numeros: [...numeros] } : { que: 'deste', orcamentoId, lojaId, empresas: daqui.map((d) => d.empresaId) };
}
export function porQueNaoEstes({ que, numeros }: Exclude<Destes, { que: 'deste' }>): string {
  const estes = `${numeros.length > 1 ? 'os números' : 'o número'} ${emLista(numeros.map(String))}`;
  switch (que) {
    case 'nao_achei':
      return `Não achei ${estes} entre as mensagens que esta pessoa vê.`;
    case 'das_compras':
      return `${maiuscula(estes)} ${numeros.length > 1 ? 'são de mensagens' : 'é de uma mensagem'} das compras, e não de um orçamento da manutenção.`;
    case 'misturados':
      return 'Uma parte destes números é das compras, e a outra é de um orçamento da manutenção. São mensagens diferentes: uma de cada vez.';
    case 'de_varios':
      return 'Estes números são de orçamentos diferentes. Mostre um orçamento de cada vez.';
  }
}

// ───────────────────────────────────────────── a mensagem mostrada ───────────────────────

export interface OrcamentoMostrado {
  orcamentoId: string;
  lojaId: string;
  /** "Coifa e duto". */
  nome: string;
  previa: PreviaDoOrcamento;
}

const semPonto = (t: string): string => t.replace(/[.\s]+$/, '');
const pedidos = (numeros: readonly number[]): string => `${numeros.length > 1 ? 'pedidos' : 'pedido'} de orçamento ${emLista(numeros.map(String))}`;
/** "o pedido de orçamento 9", "os pedidos de orçamento 7, 8 e 9". */
export const osPedidos = (numeros: readonly number[]): string => `${numeros.length > 1 ? 'os' : 'o'} ${pedidos(numeros)}`;
const osNumerosDe = (p: PreviaDoOrcamento): number[] => p.mensagens.map((m) => m.numero);

/** "Duto Limpo: Caio, por e-mail, em …"; sem o nome do contato, "Exaustec, por e-mail, em …". */
function paraQuemVai({ fornecedor: { nome }, quem, onde, canal }: Pick<MensagemNaTela, 'fornecedor' | 'quem' | 'onde' | 'canal'>): string {
  const ela = quem ?? nome;
  return `${ela.startsWith(nome) ? '' : `${nome}: `}${ela}${!onde ? '' : canal === 'email' ? `, em ${onde}` : `. ${semPonto(onde)}`}`;
}

/** Por que não dá para mandar agora, e o que resolve; nulo = dá. */
export function porQueNaoVai({ mensagens }: Pick<PreviaDoOrcamento, 'mensagens'>): string | null {
  const sem = mensagens.filter((m) => !m.canal);
  return sem.length ? sem.map((m) => `Não dá para mandar a ${m.fornecedor.nome}. ${m.impede.join(' ')}`.trim()).join(' ') : null;
}

/**
 * A mensagem inteira, como a empresa vai ler, para quem vai, os cuidados e, por último, o que digitar. `loja`: só quando a pessoa cuida de mais de uma.
 * A lembrança também diz "pedido de orçamento": é por ela que o "enviar 9" digitado depois volta para cá.
 */
export function mensagemDoOrcamento({ nome, previa }: OrcamentoMostrado, loja: string | null, antes: string | null = null): TextoInteiro {
  const { frase, mensagens, pin, avisosDoPin } = previa;
  const [{ texto }] = mensagens;
  const varias = mensagens.length > 1;
  const cuidados = [
    mensagens.some((m) => m.emPdf) && 'O texto vai num PDF, junto da mensagem.',
    ...avisosDoPin,
    pin && !avisosDoPin.some((a) => a.includes('PIN')) && 'Depois de digitar, peço o seu PIN de aprovação.',
  ];
  return {
    texto: [
      antes,
      `*${maiuscula(pedidos(osNumerosDe(previa)))}: ${nome}*${loja ? `\n${loja}` : ''}`,
      varias ? mensagens.map((m) => `${m.numero}. ${paraQuemVai(m)}.`).join('\n') : `Vai para ${paraQuemVai(mensagens[0])}.`,
      varias ? `O mesmo texto para todas:\n${texto}` : texto,
      cuidados.filter(Boolean).join('\n'),
      `Para mandar, digite *${frase}*.`,
    ]
      .filter(Boolean)
      .join('\n\n'),
    memoria: `Mostrei ${osPedidos(osNumerosDe(previa))} (${nome}), para ${emLista(mensagens.map((m) => m.fornecedor.nome))}. Ainda não foi. Para mandar, a pessoa digita "${frase}".`,
  };
}

const O_QUE_SE_PEDE = /^(?:Serviço|Precisamos até): /;
/** O que a página do PIN e a tela "Para você" repetem: o que vai, a quem e o que se pede. */
export function resumoDeMandar({ nome, previa }: OrcamentoMostrado): string {
  const linhas = [...previa.mensagens.map(paraQuemVai), ...previa.mensagens[0].texto.split('\n').filter((l) => O_QUE_SE_PEDE.test(l))];
  return [`Mandar ${osPedidos(osNumerosDe(previa))}: ${nome}.`, ...linhas.map((l) => `• ${l}`)].join('\n');
}

/** O que a pessoa viu: volta à porta como está aqui, e o que mudou no meio aparece. */
export const oQueMostrei = ({ mensagens }: Pick<PreviaDoOrcamento, 'mensagens'>): ItemMostrado[] =>
  mensagens.flatMap((m) => (m.canal && m.para ? [{ id: m.rascunhoId, versao: m.versao, canal: m.canal, para: m.para, texto: m.texto }] : []));
/** É a mesma mensagem, para o mesmo lugar? A ordem não conta. */
export const mostreiOMesmo = (antes: readonly ItemMostrado[], agora: readonly ItemMostrado[]): boolean =>
  antes.length === agora.length && antes.every((a) => agora.some((b) => a.id === b.id && a.versao === b.versao && a.canal === b.canal && a.para === b.para && a.texto === b.texto));

/** Com o envio pelo Regem desligado, o texto vai inteiro numa mensagem só dele. */
export const textoParaCopiar = (nome: string, texto: string): TextoInteiro => ({ texto, memoria: `(mandei o texto do pedido de orçamento de ${nome}, para a pessoa copiar)` });

// ───────────────────────────────────────────── no que deu ────────────────────────────

/** O que aconteceu com cada mensagem, sem dizer que foi o que não se sabe. "Feito" só com alguma que saiu de verdade. */
export function desfechoDeMandar(envios: readonly EnvioNaTela[], avisos: readonly string[], porEmail: boolean): { feita: boolean; texto: string } {
  const foram = envios.filter((e) => e.situacao === 'mandado' || e.situacao === 'respondido');
  const naoSairam = envios.filter((e) => e.situacao === 'nao_saiu' || e.situacao === 'nao_entregue');
  const naoSei = envios.filter((e) => !foram.includes(e) && !naoSairam.includes(e));
  const quem = (l: readonly EnvioNaTela[]): string => l.map((e) => e.para).join('; ');
  const comOMotivo = (e: EnvioNaTela): string => `para ${e.para}${e.frase ? `: ${minuscula(semPonto(e.frase))}` : ''}`;
  const partes = [
    foram.length && `Mandado para ${quem(foram)}.`,
    naoSairam.length && `${foram.length ? 'Não saiu' : 'a mensagem não saiu'} ${naoSairam.map(comOMotivo).join('; ')}.`,
    naoSei.length && `Para ${quem(naoSei)}: ${minuscula(NAO_SEI)}`,
    foram.length && `Os orçamentos ficam lado a lado em ${ONDE_FICA}, e quem escolhe é você.`,
    foram.length && porEmail && 'A resposta vai para o seu e-mail: quando ela chegar, anote lá o preço e o dia.',
    ...avisos,
  ];
  return { feita: foram.length > 0, texto: partes.filter(Boolean).join(' ') };
}
