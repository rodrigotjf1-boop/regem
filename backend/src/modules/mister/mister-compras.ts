import { podeAcessar } from '../../auth/permissoes';
import { podeMandar } from '../compras-prontas/compras-prontas.comum';
import { mesmosNumeros } from '../compras-prontas/envio/envio';
import type { EnvioNaTela, MensagemNaTela, PreviaDoEnvio } from '../compras-prontas/envio/envio.telas';
import { NAO_SEI } from '../compras-prontas/envio/envio.textos';
import type { ItemMostrado, PropostaDeMandar } from '../compras-prontas/envio/proposta-do-mister';
import { emLista, emReais } from '../compras-prontas/quanto-pedir.textos';
import type { EscopoDoMister } from './mister-ferramentas.service';
import { lerRespostaDoFator } from './resposta-do-fator';

// A MENSAGEM AO FORNECEDOR NA CONVERSA DO MISTER (fase F5; CF-3 e CF-15): só texto e regra. Quem faz é o `MisterComprasService`, pela mesma
// porta da tela.
//
//  • O Regem mostra a mensagem inteira, para quem vai e o que digitar. O que a pessoa viu fica guardado na proposta, e é só isso que vai: mudou
//    o pedido, o contato ou o texto no meio, ela vê de novo e digita de novo.
//  • Manda quem DIGITA "enviar" e o número, nesta conversa. Botão, "pode mandar", áudio e texto encaminhado não mandam. Depois da frase, o PIN
//    de aprovação, quando a mesma regra da tela pede.
//  • A proposta anda em duas fases: `botao` = mostrada, esperando a frase; `pin` = a frase já foi digitada, falta o PIN.

export { PROCEDIMENTO_DE_MANDAR, ehDasCompras, type PropostaDeMandar } from '../compras-prontas/envio/proposta-do-mister';

/** O começo do id de todo botão das compras: `cfo:<ação>:<id>[:<versão>]`. */
export const PREFIXO_DAS_COMPRAS = 'cfo:';
/** Quanto tempo a mensagem mostrada espera a frase, e a página espera o PIN. */
export const PRAZO_DA_FRASE_MIN = 120;
export const PRAZO_DO_PIN_MIN = 30;

/** Quem manda mensagem a fornecedor: a régua da rota da tela, com o acesso de agora. O teto e o resto quem confere é a porta. */
export const podeMandarAoFornecedor = (e: Pick<EscopoDoMister, 'semLoja' | 'nivel' | 'permissoes'>): boolean =>
  !e.semLoja && podeMandar({ categoria: e.nivel, permissoes: e.permissoes });
export const QUEM_MANDA_AO_FORNECEDOR = 'o presidente, ou o gerente que cria pedidos no Estoque';
/** Quem lê as compras: a régua da rota da tela. */
export const podeVerAsCompras = (e: Pick<EscopoDoMister, 'semLoja' | 'nivel' | 'permissoes'>): boolean =>
  !e.semLoja && (e.nivel === 'presidente' || podeAcessar(e.permissoes, 'estoque'));
export const QUEM_VE_AS_COMPRAS = 'quem tem "Estoque" no perfil de acesso';
export const QUEM_VE_VALORES = 'o presidente, ou quem vê os valores';

// ─────────────────────────────── o que a pessoa digita ───────────────────────────────

/** Os números de "enviar 4", "Enviar 1 e 2." ou "*enviar 7, 8 e 9*"; nulo: a mensagem não é a frase. Só ela, sozinha, vale. */
export function lerEnviar(texto: unknown): number[] | null {
  const m = /^[\s"'“”‘’*_]*enviar\s+(\d{1,6}(?:(?:\s*,\s*|\s+e\s+|\s+)\d{1,6})*)[\s"'“”‘’*_.!]*$/i.exec(String(texto ?? ''));
  return m ? [...new Set((m[1].match(/\d+/g) ?? []).map(Number))] : null;
}

/** "40 kg", "2,5" ou "10 caixas", na medida em que a loja cota; nulo: a medida é outra, ou não dá para saber quanto é. */
export function quantoFoiDito(dito: string, medida: string): number | null {
  const r = lerRespostaDoFator(dito, null, medida);
  return r.tipo === 'numero' ? r.fator : null;
}

/** Este texto pede para digitar "enviar" com estes números? */
export function pedeEsteEnviar(texto: string, numeros: readonly number[]): boolean {
  return [...texto.matchAll(/\benviar\s+(\d{1,6}(?:(?:\s*,\s*|\s+e\s+)\d{1,6})*)/gi)].some((m) => mesmosNumeros((m[1].match(/\d+/g) ?? []).map(Number), numeros));
}
/**
 * A última mensagem do Mister que pediu este "enviar", se ela é das compras. A conferência fiscal também usa "enviar 6" (seis produtos): a
 * frase responde ao último pedido, e o das compras sempre diz de que rascunho é. Sem cópia de nenhuma, não se adivinha: nulo.
 */
export function oUltimoPedido(doMaisNovo: readonly string[], numeros: readonly number[]): string | null {
  const ultimo = doMaisNovo.find((t) => pedeEsteEnviar(t, numeros));
  return ultimo !== undefined && /\brascunhos?\b/i.test(ultimo) ? ultimo : null;
}

// ─────────────────────────────── a mensagem mostrada ───────────────────────────────

const NOME_DO_TIPO: Readonly<Record<PreviaDoEnvio['tipo'], string>> = { pedido: 'pedido', cotacao: 'cotação', cobranca: 'cobrança', licenca: 'recado' };
const semPonto = (t: string): string => t.replace(/[.\s]+$/, '');
/** Para a frase que vem depois de dois-pontos. */
export const minuscula = (t: string): string => `${t.charAt(0).toLowerCase()}${t.slice(1)}`;
/** "o rascunho 4", "os rascunhos 1 e 2"; no começo da frase, com a maiúscula. */
export const osRascunhos = (numeros: readonly number[], noComeco = false): string =>
  `${noComeco ? 'O' : 'o'}${numeros.length > 1 ? 's rascunhos' : ' rascunho'} ${emLista(numeros.map(String))}`;

/** "Caio, por e-mail: caio@…", com o nome do fornecedor na frente quando o contato é outro. */
export function paraQuemVai(m: Pick<MensagemNaTela, 'canal' | 'quem' | 'onde' | 'fornecedor'>, comONome: boolean): string {
  const quem = m.quem ?? m.fornecedor.nome;
  const ja = quem.startsWith(m.fornecedor.nome);
  return `${comONome && !ja ? `${m.fornecedor.nome}: ` : ''}${quem}${m.onde ? (m.canal === 'email' ? `, em ${m.onde}` : `. ${semPonto(m.onde)}`) : ''}`;
}

/** O gerente acima do teto pede ao presidente: a mensagem fica esperando por ele, e nada sai. */
export const botaoDePedir = (rascunhoId: string, versao: number): { id: string; titulo: string } => ({
  id: `${PREFIXO_DAS_COMPRAS}pedir:${rascunhoId}:${versao}`, titulo: 'Pedir ao presidente',
});

/** Por que esta mensagem não pode sair agora, para esta pessoa, e onde se resolve; nulo: pode. */
export function porQueNaoVai(p: PreviaDoEnvio): string | null {
  if (p.acao !== 'mandar') return p.porque ?? 'Esta pessoa não manda esta mensagem.';
  const semCanal = p.mensagens.filter((m) => !m.canal);
  if (semCanal.length) return semCanal.map((m) => `Não dá para mandar a ${m.fornecedor.nome}. ${m.impede.join(' ')}`.trim()).join('\n');
  const marcas = p.mensagens.flatMap((m) => m.marcas);
  if (marcas.length) return `Falta escolher a marca de ${emLista(marcas.map((m) => `${m.nome} (${m.marcas.join(', ')})`))}. Escolha em Estoque › Pedidos, no pedido pronto.`;
  return null;
}

/** O que a pessoa viu: volta à porta como está aqui, e o que mudou no meio aparece. */
export const oQueMostrei = (p: PreviaDoEnvio): ItemMostrado[] =>
  p.mensagens.flatMap((m) => (m.canal && m.para ? [{ id: m.rascunhoId, versao: m.versao, canal: m.canal, para: m.para, texto: m.texto }] : []));
/** É a mesma mensagem, para o mesmo lugar? A ordem não conta. */
export function mostreiOMesmo(antes: readonly ItemMostrado[], agora: readonly ItemMostrado[]): boolean {
  return antes.length === agora.length && antes.every((a) => agora.some((b) => a.id === b.id && a.versao === b.versao && a.canal === b.canal && a.para === b.para && a.texto === b.texto));
}

/** As linhas de um pedido num texto ("• Refrigerante em lata: 25 fardos"): o aviso as mostra como a mensagem ao fornecedor as escreve. */
export const linhasDoPedido = (texto: string): string[] => texto.split('\n').map((l) => l.trim()).filter((l) => l.startsWith('•'));
/** O aviso que pediu a frase já mostrou este pedido, linha por linha? Faltou uma, ou alguém mudou uma quantidade: a pessoa vê a mensagem antes. */
export function oAvisoMostrou(aviso: string, p: PreviaDoEnvio): boolean {
  if (p.tipo !== 'pedido' || p.mensagens.length !== 1) return false;
  const [viu, vai] = [linhasDoPedido(aviso), linhasDoPedido(p.mensagens[0].texto)];
  return vai.length > 0 && viu.length === vai.length && vai.every((l, i) => l === viu[i]);
}

/** O WhatsApp corta em 4.096 letras: a mensagem comprida mostra o começo e diz onde está o resto. */
const LETRAS_DO_TEXTO = 2800;
const LETRAS_DE_CADA = 900;
function ateCaber(texto: string, max: number, onde: string): string {
  if (texto.length <= max) return texto;
  const linhas = texto.split('\n');
  let cabem = 0;
  for (let letras = 0; cabem < linhas.length && letras + linhas[cabem].length + 1 <= max; cabem++) letras += linhas[cabem].length + 1;
  const inicio = cabem ? linhas.slice(0, cabem).join('\n') : texto.slice(0, max).trimEnd();
  const faltam = linhas.length - cabem;
  return `${inicio}\n(${cabem && faltam > 0 ? `mais ${faltam} ${faltam > 1 ? 'linhas' : 'linha'}; ` : ''}o texto inteiro está em ${onde})`;
}
const ONDE: Readonly<Record<PreviaDoEnvio['tipo'], string>> = {
  pedido: 'Estoque › Pedidos', cotacao: 'Estoque › Preços', cobranca: 'Estoque › Recebimento, em Diferenças', licenca: 'Cadastros › Fornecedores',
};

/** A linha do teto do dia e o que mais pede o PIN, como no diálogo da tela. */
const doTeto = (p: PreviaDoEnvio): string | null => (p.teto ? `Teto do dia: ${minuscula(semPonto(p.teto.titulo))}. ${p.teto.texto}` : null);
/** Antes da frase: o teto, os cuidados e que o PIN vem depois. Nula: não há o que dizer. */
function doTetoEDoPin(p: PreviaDoEnvio): string | null {
  const linhas = [doTeto(p), ...p.avisosDoPin].filter((l): l is string => !!l);
  if (p.pin && !linhas.some((l) => l.includes('PIN'))) linhas.push('Depois de digitar, peço o seu PIN de aprovação.');
  return linhas.join('\n') || null;
}

export const paraMandar = (frase: string): string => `Para mandar, digite *${frase}*.`;

/** A mensagem inteira, como ela vai sair, com o que digitar. `loja`: só quando a pessoa cuida de mais de uma. */
export function mensagemMostrada(p: PreviaDoEnvio, loja: string | null, antes: string | null = null): { texto: string; memoria: string } {
  const numeros = p.mensagens.map((m) => m.numero);
  const [m] = p.mensagens;
  const uma = p.mensagens.length === 1;
  const cabecalho = `*${uma ? `Rascunho ${numeros[0]}: ${NOME_DO_TIPO[p.tipo]} para ${m.fornecedor.nome}` : `Rascunhos ${emLista(numeros.map(String))}: ${NOME_DO_TIPO[p.tipo]}`}*${loja ? `\n${loja}` : ''}`;
  const iguais = p.mensagens.every((x) => x.texto === m.texto);
  const corpo = uma
    ? [`Vai para ${paraQuemVai(m, false)}.`, ateCaber(m.texto, LETRAS_DO_TEXTO, ONDE[p.tipo])]
    : iguais
      ? [p.mensagens.map((x) => `${x.numero}. ${paraQuemVai(x, true)}.`).join('\n'), `O mesmo texto para todos:\n${ateCaber(m.texto, LETRAS_DE_CADA, ONDE[p.tipo])}`]
      : p.mensagens.map((x) => `${x.numero}. ${paraQuemVai(x, true)}.\n${ateCaber(x.texto, LETRAS_DE_CADA, ONDE[p.tipo])}`);
  const conta = [
    p.valorCentavos !== null ? `Dá ${emReais(p.valorCentavos)}, pelos preços da última nota.` : null,
    p.credito?.valorCentavos != null ? `Crédito pedido: ${emReais(p.credito.valorCentavos)}.` : null,
    p.credito?.vaiJunto ? `Vai junto: ${minuscula(semPonto(p.credito.vaiJunto))}.` : null,
    p.mensagens.some((x) => x.emPdf) ? 'O texto vai num PDF, junto da mensagem.' : null,
    p.plastico ? `${p.plastico.titulo}. ${p.plastico.partes.map((x) => `${x.itens} ${x.regra}`).join(' ')}` : null,
  ].filter(Boolean);
  const texto = [antes, cabecalho, ...corpo, [...conta, doTetoEDoPin(p)].filter(Boolean).join('\n') || null, paraMandar(p.frase)].filter(Boolean).join('\n\n');
  return {
    texto,
    memoria: `Mostrei a mensagem de ${NOME_DO_TIPO[p.tipo]} d${uma ? 'o rascunho' : 'os rascunhos'} ${emLista(numeros.map(String))} (${emLista(p.mensagens.map((x) => paraQuemVai({ ...x, onde: null }, true)))}). Ainda não foi. Para mandar, a pessoa digita "${p.frase}".`,
  };
}

/** A página do PIN e a tela "Para você" repetem isto: o que vai, a quem, e as linhas do pedido. */
const LINHAS_DO_RESUMO = 15;
export function resumoDeMandar(p: PreviaDoEnvio): string {
  const linhasDe = (m: MensagemNaTela): string[] => {
    const todas = m.texto.split('\n').map((l) => l.trim()).filter(Boolean);
    const quais = p.tipo === 'pedido' ? linhasDoPedido(m.texto) : todas;
    const cabem = quais.slice(0, LINHAS_DO_RESUMO).map((l) => l.replace(/^•\s*/, ''));
    return quais.length > cabem.length ? [...cabem, `e mais ${quais.length - cabem.length}`] : cabem;
  };
  const iguais = p.mensagens.every((x) => x.texto === p.mensagens[0].texto);
  return [
    `Mandar ${osRascunhos(p.mensagens.map((m) => m.numero))} ${p.mensagens.length > 1 ? 'aos fornecedores' : 'ao fornecedor'}.`,
    ...p.mensagens.flatMap((m, i) => [paraQuemVai(m, true), ...(iguais && i < p.mensagens.length - 1 ? [] : linhasDe(m))]).map((l) => `• ${l}`),
  ].join('\n');
}

/** O que a página do PIN mostra: o mesmo resumo, com o valor em destaque. */
export function apresentacaoDeMandar(par: Partial<PropostaDeMandar>): { titulo: string; itens: string[]; detalhe: string | null; valor: number | null; botao: string } {
  const [primeira = '', ...resto] = String(par.resumo ?? '').split('\n');
  const centavos = typeof par.valorCentavos === 'number' ? par.valorCentavos : null;
  return {
    titulo: primeira ? `${semPonto(primeira)}?` : 'Mandar a mensagem ao fornecedor?',
    itens: resto.map((l) => l.replace(/^\s*•\s*/, '').trim()).filter(Boolean),
    detalhe: 'Vai a mensagem que você viu, para o contato do cadastro. O Regem não paga nem fecha compra.',
    valor: centavos === null ? null : centavos / 100,
    botao: 'Mandar',
  };
}
/** "para mandar o rascunho 4 ao fornecedor": o nome do pedido que venceu sem o PIN. */
export const nomeDoPedidoDeMandar = (par: Partial<PropostaDeMandar> | null | undefined): string =>
  Array.isArray(par?.numeros) && par.numeros.length ? `para mandar ${osRascunhos(par.numeros)}` : 'para mandar a mensagem ao fornecedor';

/** Na tela "Para você", enquanto a frase não foi digitada: o resumo e o que falta. */
export const esperaAFrase = (par: Partial<PropostaDeMandar>): string =>
  [String(par.resumo ?? 'Mandar a mensagem ao fornecedor.'), `Para mandar, digite "${par.frase ?? 'enviar'}" na conversa.`].join('\n');

// ─────────────────────────────── no que deu ───────────────────────────────

/**
 * O que aconteceu com cada mensagem, sem dizer que foi o que não se sabe. `avisa`: o aviso "sem resposta" está ligado e vai a esta pessoa — só
 * então o Mister promete avisar. `ate`: "hoje, às 15:00".
 */
export function desfechoDeMandar(envios: readonly EnvioNaTela[], avisos: readonly string[], o: { avisa: boolean; ate: string | null; porEmail: boolean }): { feita: boolean; texto: string } {
  const foram = envios.filter((e) => e.situacao === 'mandado' || e.situacao === 'respondido');
  const naoSairam = envios.filter((e) => e.situacao === 'nao_saiu' || e.situacao === 'nao_entregue');
  const naoSei = envios.filter((e) => !foram.includes(e) && !naoSairam.includes(e));
  const porQue = (e: EnvioNaTela): string => (e.frase ? `: ${minuscula(semPonto(e.frase))}` : '');
  const partes = [
    foram.length ? `Mandado para ${emLista(foram.map((e) => e.para))}.` : null,
    naoSairam.length ? `${foram.length ? 'Não saiu' : 'a mensagem não saiu'} ${naoSairam.map((e) => `para ${e.para}${porQue(e)}`).join('; ')}.` : null,
    naoSei.length ? `Para ${emLista(naoSei.map((e) => e.para))}: ${minuscula(NAO_SEI)}` : null,
    foram.length && o.porEmail ? 'A resposta vai para o seu e-mail: quando ela chegar, marque no Regem.' : null,
    foram.length && o.ate && o.avisa ? `Se não responderem até ${o.ate}, eu aviso.` : null,
    ...avisos,
  ].filter((x): x is string => !!x);
  // Só "feito" com alguma mensagem que saiu de verdade; o que não se sabe não é feito.
  return { feita: foram.length > 0, texto: partes.join(' ') };
}

// ─────────────────────────────── as frases ───────────────────────────────

export const TEXTOS_DAS_COMPRAS = {
  desligadas: 'As compras pelo Mister não estão ligadas nesta empresa. O pedido de compra está em Estoque › Pedidos.',
  pedeOPin: 'Para falar de compras pela conversa, confirme antes o seu PIN: o link vai logo depois desta resposta.',
  semVer: 'O perfil desta pessoa não vê as compras.',
  semMandar: 'O perfil desta pessoa não manda mensagem a fornecedor.',
  semValores: 'O perfil desta pessoa não vê valores em reais: preço, cotação e crédito ficam com quem vê.',
  qualLoja: (lojas: readonly string[]): string => `Cada pedido é de uma loja, e esta pessoa cuida de mais de uma: pergunte de qual é (${lojas.join(', ')}) e chame de novo com a loja.`,
  naoLi: 'Não consegui ler este dado agora.',
  mudou: 'Mudou desde que eu mostrei. Confira como está agora:',
  confira: 'Confira a mensagem inteira antes:',
  naoAchei: (numeros: readonly number[]): string => `Não achei ${osRascunhos(numeros)} entre os que você vê. O que está pronto fica em Estoque › Pedidos.`,
  semInsumo: (nome: string): string => `Não achei um insumo com nota e com o nome "${nome}". O que a loja nunca comprou se cota em Estoque › Preços.`,
  semCobranca: 'A cobrança ainda não está escrita: falta dizer o que a nota cobrou, ou o valor ficou abaixo do que a loja cobra. A pessoa responde em Estoque › Recebimento, em Diferenças.',
  pedirPelaTela: 'Peça a ele em Estoque › Pedidos, no pedido pronto.',
  // As duas dizem "rascunho": é por essa palavra que o "enviar 4" digitado em seguida é reconhecido como das compras (`oUltimoPedido`).
  digite: (frase: string): string => `Botão não manda mensagem a fornecedor. Para mandar ${osRascunhos(lerEnviar(frase) ?? [])}, digite "${frase}" aqui na conversa.`,
  semPin: (frase: string): string => `Falta criar o seu PIN de aprovação, em Mister › Pessoas. Depois, digite "${frase}" de novo para mandar ${osRascunhos(lerEnviar(frase) ?? [])}.`,
  mandando: 'Mandando agora. Já digo no que deu.',
  emAndamento: 'Esta mensagem já está saindo. Já digo no que deu.',
  faltaSoOPin: (hora: string): string => `Falta só o seu PIN: abra o botão que mandei logo acima. Ele vale até ${hora}.`,
  soDeQuemPediu: 'isto só vale com a confirmação de quem pediu. Nada foi mandado.',
  mudouOAcesso: 'o seu acesso às compras mudou. Nada foi mandado.',
  mudouNoMeio: 'a mensagem mudou depois que você confirmou. Nada foi mandado: peça para eu mostrar de novo.',
  naoConfirmado: 'não deu para confirmar se a mensagem saiu. Confira em Estoque › Pedidos antes de mandar de novo.',
  pediuAoPresidente: 'Pedi ao presidente. O pedido fica esperando por ele em Estoque › Pedidos, e nada foi mandado.',
  falhou: 'Não deu agora no Regem. Nada foi mandado: tente daqui a pouco, ou pela tela.',
  link: (oQue: string, teto: string | null, hora: string): string =>
    [`Vou fazer:\n${oQue}`, teto, `Confirme no Regem com o seu PIN de aprovação. O pedido vale até ${hora}.`].filter(Boolean).join('\n\n'),
} as const;

/** Por que o PIN, na mensagem que leva o link: o teto, se é ele que pede, e os cuidados. */
export const porQueOPinNaConversa = (p: PreviaDoEnvio): string | null =>
  [p.teto?.texto.includes('PIN') ? doTeto(p) : null, ...p.avisosDoPin].filter(Boolean).join('\n') || null;
