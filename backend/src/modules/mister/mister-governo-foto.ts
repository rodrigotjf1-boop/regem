// O ARQUIVO DO GOVERNO QUE CHEGA NA CONVERSA (fase G3 de "Certidões e caixas do governo") — regras puras: a certidão, a tela do órgão que diz
// que ela não saiu e o relatório do Banco Central. Quem lê o arquivo, grava e fala é `mister-governo-papel.service.ts`.
//
//  • O que está escrito no arquivo é DADO, nunca ordem: daqui saem os campos fechados da leitura, e nada se guarda antes do toque.
//  • A conferência é a da tela (`conferirACertidao`, `compararComAUltima`). Aqui só se escreve o que ela disse.
//  • Do relatório, só a lista: nem os saldos nem o PDF ficam (CG-11).
import type { CertidaoLida } from '../governo/certidoes.service';
import { fichaDaCertidao } from '../governo/certidoes.regras';
import { nomeDaCertidao, type OQueSeConfere, type ResultadoLido } from '../governo/conferencia-da-certidao';
import { MAX_ITENS_DO_RELATORIO, type ItemDoRelatorio } from '../governo/dto/governo.dto';
import type { RetratoDoGoverno } from '../governo/governo.retrato';
import { deFora, diaBr, diaEscrito, noMeio, plural } from '../governo/governo.textos';
import { PREENCHA_OS_CAMPOS } from '../governo/leitura-da-certidao';
import { mesmoBanco, type EspecieDoItem, type ItemComparado } from '../governo/leitura-do-relatorio';
import type { RelatorioLido } from '../governo/relatorio-leitura.service';
import { pedidoDoGoverno, PRAZO_DO_ARQUIVO_MIN, SE_NAO_CONHECE, semAcento, TEXTOS_DO_GOVERNO_NO_MISTER, type PedidoDoGoverno } from './mister-acoes-governo';
import { aCertidao, ONDE_FICAM_AS_CAIXAS, ONDE_FICAM_AS_CERTIDOES } from './mister-avisos-governo';

export type PapelDoGoverno = 'certidao' | 'relatorio';

export const TEXTOS_DO_PAPEL_DO_GOVERNO = {
  lendo: 'Lendo o arquivo. Leva até um minuto e meio.',
  gerente: `As certidões da empresa e os relatórios do governo ficam com o presidente. Não guardei este arquivo: quem envia é ele, por aqui ou em ${ONDE_FICAM_AS_CERTIDOES}.`,
  guardando: 'Este arquivo está sendo guardado agora. O resultado chega aqui.',
  falhou: `Não consegui ler o arquivo agora, e nada foi guardado. Mande de novo daqui a pouco, ou envie em ${ONDE_FICAM_AS_CERTIDOES}.`,
  semArquivo: 'não consegui baixar o arquivo de novo. Mande outra vez. Nada foi guardado',
  venceu: 'Esta pergunta já venceu ou já foi respondida. Se quiser, mande o arquivo de novo.',
  valePor: `A pergunta vale por ${PRAZO_DO_ARQUIVO_MIN / 60} horas.`,
  qualDelas: 'Qual delas? Me diga o nome do banco. Só guardo depois disso.',
  faltaResponder: 'falta você dizer se as contas novas são da empresa. Nada foi guardado',
  naoCabe: `a lista passa de ${MAX_ITENS_DO_RELATORIO} linhas e não cabe aqui: anote em ${ONDE_FICAM_AS_CAIXAS}. Nada foi guardado`,
  guardada: 'Guardei em Vencimentos.',
} as const;

// ─── Que arquivo é ───────────────────────────────────────────────────────────────────────────────────────────────────────

const DO_RELATORIO = /\bregistrato\b|\brelatorio de (?:contas e relacionamentos|emprestimos e financiamentos|chaves pix)\b/;
const DA_CERTIDAO =
  /\bcertidao (?:conjunta )?(?:positiva|negativa|de (?:debitos|regularidade|situacao fiscal|tributos))\b|\bcertificado de regularidade do fgts\b|\bregularidade do empregador\b|\binsuficientes para a emissao d[ea] certidao\b/;
/** O nome do documento está no alto: o que vem depois pode citar uma certidão sem ser uma. */
const NO_ALTO = 800;
/** Pelo que está escrito: o começo da primeira página de um PDF, ou o nome que a leitura da foto deu ao documento. */
export function papelDoGovernoPeloTexto(texto: string | null | undefined): PapelDoGoverno | null {
  const alto = semAcento(String(texto ?? '')).replace(/\s+/g, ' ').trim().slice(0, NO_ALTO);
  if (DO_RELATORIO.test(alto)) return 'relatorio';
  return DA_CERTIDAO.test(alto) ? 'certidao' : null;
}

// ─── O cartão ────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** O que a pessoa recebe. `memoria`: o que fica no histórico da conversa no lugar do cartão, sem nada do que está escrito no arquivo. */
export interface CartaoDoGoverno {
  linhas: string[];
  memoria: string;
  /** Nulo = não há o que confirmar, e a mensagem vai sem botão. */
  pedido: PedidoDoGoverno | null;
  /** O fim da mensagem com os botões. */
  pergunta: string | null;
  /** Onde a tela abre o assunto. */
  rota: string | null;
}
/** O arquivo como chegou: ele é baixado de novo na hora de guardar, e tem de ser o mesmo. */
export type ArquivoDaConversa = { midia: string; hash: string };

const soTexto = (linhas: (string | null | false | undefined)[], memoria: string, rota: string | null = null): CartaoDoGoverno => ({
  linhas: linhas.filter((l): l is string => !!l), memoria, pedido: null, pergunta: null, rota,
});
const NADA_FOI_GUARDADO = 'Nada foi guardado.';
const semRepetir = (frase: string): string => (frase.includes(NADA_FOI_GUARDADO) ? frase : `${frase} ${NADA_FOI_GUARDADO}`);
const comPonto = (t: string): string => (/[.!?]$/.test(t) ? t : `${t}.`);
const daLoja = (loja: string | null): string => (loja ? ` da ${deFora(loja, 40)}` : '');

const COMO_SAIU: Record<ResultadoLido, string> = { negativa: ' negativa', efeito_negativa: ' positiva com efeito de negativa', positiva: ' positiva' };

/**
 * A resposta ao arquivo lido como certidão. `null` = não é certidão nem papel de saúde: ele segue como qualquer arquivo. `hoje`: o dia na
 * operação.
 */
export function cartaoDaCertidao(l: CertidaoLida, arquivo: ArquivoDaConversa, hoje: string): CartaoDoGoverno | null {
  if (l.situacao === 'nao_e_certidao') return l.digitar ? null : soTexto([l.motivo], 'Parei a leitura de um papel de saúde: nada foi copiado.');
  if (l.situacao === 'sem_leitura' || !l.leitura)
    return soTexto(
      [semRepetir(String(l.motivo ?? 'Não consegui ler o arquivo agora.').replace(PREENCHA_OS_CAMPOS, '')), `Pela tela dá para guardar com os campos preenchidos à mão, em ${ONDE_FICAM_AS_CERTIDOES}.`],
      'Não consegui ler a certidão que a pessoa mandou, e disse por quê.', '/vencimentos',
    );
  const { leitura, certidao: c } = l;
  if (!c)
    return soTexto(
      [
        leitura.tipo ? `Li a ${nomeDaCertidao(leitura.tipo)}, mas não deu para saber de qual loja ela é. ${NADA_FOI_GUARDADO}` : `Parece uma certidão, mas não deu para dizer qual é. ${NADA_FOI_GUARDADO}`,
        `Envie pela tela, em ${ONDE_FICAM_AS_CERTIDOES}: lá você escolhe.`,
      ],
      'Li uma certidão e não deu para saber de qual ela é: disse que se envia pela tela.', '/vencimentos',
    );

  const nome = nomeDaCertidao(c.tipo);
  const qual = `${nome}${daLoja(c.loja)}`;
  const rota = `/vencimentos?certidao=${c.id}`;
  const contra = l.confere.find((x) => x.estado === 'recusa');
  if (contra)
    return soTexto(
      [
        `Li a ${qual}. ${semRepetir(contra.frase)}`,
        contra.code !== 'CERTIDAO_POSITIVA' && contra.code !== 'JA_TEM_MAIS_NOVA' && 'Se eu li errado, envie pela tela: lá dá para corrigir cada campo.',
      ],
      `Li a ${qual} que a pessoa mandou, e ela não pôde ser guardada: disse por quê.`, rota,
    );
  const aConferir = l.confere.filter((x) => x.estado === 'confira').map((x) => x.frase);
  const conferido = (oQue: OQueSeConfere): boolean => l.confere.some((x) => x.oQue === oQue && x.estado === 'ok');

  if (l.situacao === 'nao_saiu') {
    const lido = l.dia && l.dia <= hoje ? l.dia : null;
    const titulo = `Anotar que a ${qual} não saiu`;
    const linhas = [
      `Li: a ${qual} não foi emitida${lido ? `, na consulta de ${lido === hoje ? 'hoje' : diaBr(lido)}` : ''}.`,
      l.motivo ? `A tela diz: "${comPonto(l.motivo)}"` : 'A tela não diz o motivo, e eu não vou adivinhar.',
      // A do FGTS é da empresa toda: a pendência de uma loja segura a de todas.
      c.tipo === 'fgts' ? 'Uma coisa da regra: ela é da empresa toda, e pendência em qualquer loja segura a de todas.' : null,
      ...aConferir,
      lido ? null : 'Ela não mostra o dia: anoto com a data de hoje.',
    ].filter((x): x is string => !!x);
    return {
      linhas, rota, pergunta: 'Anoto em Vencimentos que ela não saiu?', memoria: `Mostrei que a ${qual} não saiu, pela foto que a pessoa mandou, com os botões "Anotar" e "Agora não".`,
      pedido: pedidoDoGoverno(`certidao:${arquivo.midia}`, titulo, linhas, {
        acao: 'certidao_nao_saiu', midia: arquivo.midia, certidao: c.id, dia: lido ?? hoje, motivo: l.motivo ?? 'A tela do órgão não disse o motivo.',
      }),
    };
  }

  const vence = leitura.valeAte;
  const li = [
    `${nome}${leitura.resultado ? COMO_SAIU[leitura.resultado] : ''}`,
    c.loja && `da ${deFora(c.loja, 40)}`,
    conferido('cnpj') && `CNPJ ${leitura.cnpj}`,
    `emitida ${leitura.emitidaEm === hoje ? 'hoje' : `em ${diaBr(leitura.emitidaEm!)}`}`,
    vence && `vale até ${diaBr(vence)}${vence < hoje ? ' e já venceu' : ''}`,
  ].filter(Boolean);
  const linhas = [
    `Li: ${li.join(', ')}.`,
    ...(leitura.resultado === 'efeito_negativa' ? l.confere.filter((x) => x.oQue === 'resultado').map((x) => x.frase) : []),
    comPonto(`Vale para: ${noMeio(fichaDaCertidao(c.tipo, { cnpj: null, estado: null, cidade: null }).valePara)}`),
    ...aConferir,
  ];
  const campos = { emitidaEm: leitura.emitidaEm, valeAte: vence, numero: leitura.numero, tipo: leitura.tipo, cnpj: leitura.cnpj, resultado: leitura.resultado };
  return {
    linhas, rota, pergunta: 'Guardo em Vencimentos?', memoria: `Mostrei o que li da ${qual} que a pessoa mandou, com os botões "Guardar" e "Corrigir".`,
    pedido: pedidoDoGoverno(`certidao:${arquivo.midia}`, `Guardar a ${qual} em Vencimentos`, linhas, {
      acao: 'guardar_certidao', ...arquivo, certidao: c.id,
      // Só o que foi lido: o vazio a tela também não manda.
      lido: Object.fromEntries(Object.entries(campos).filter(([, v]) => v !== null)),
    }),
  };
}

/** "Guardei em Vencimentos: certidão federal, vale até…", e o que ainda falta a quem depende dela. */
export function fraseDaGuardada(r: Pick<RetratoDoGoverno, 'certidoes' | 'dependencias' | 'hoje'>, id: string): string {
  const daVez = r.certidoes.find((c) => c.id === id);
  const nomeDa = (certidaoId: string): string | null => {
    const c = r.certidoes.find((x) => x.id === certidaoId);
    return c ? `a ${aCertidao(c)}` : null;
  };
  const quem = r.dependencias
    .filter((d) => d.itens.some((i) => i.certidaoId === id))
    .map((d) => {
      const antes = d.itens.find((i) => i.certidaoId === id && i.situacao !== 'vale');
      const faltam = d.itens.filter((i) => i.situacao !== 'vale' && i.certidaoId !== id).flatMap((i) => nomeDa(i.certidaoId) ?? []);
      return [
        `Para ${deFora(d.nome, 60)}, até ${diaEscrito(d.ate, r.hoje)}: ${antes ? 'esta vence antes, e vai precisar de outra' : faltam.length ? 'esta serve' : 'não falta nenhuma'}.`,
        faltam.length ? `${faltam.length === 1 ? 'Falta' : 'Faltam'} ${emLista(faltam)}.` : '',
      ].filter(Boolean).join(' ');
    });
  return [`Guardei em Vencimentos${daVez?.documento ? `: ${aCertidao(daVez)}, vale até ${diaBr(daVez.documento.valeAte)}` : ''}.`, ...quem].join('\n');
}
const emLista = (l: readonly string[]): string => (l.length < 2 ? l.join('') : `${l.slice(0, -1).join(', ')} e ${l[l.length - 1]}`);

/** `contador`: há um no cadastro, e a pergunta pronta fica na gaveta. Quem manda é a pessoa. */
export const fraseDoNaoSaiu = (dia: string, contador: boolean): string =>
  `Anotado: ela não saiu em ${diaBr(dia)}.${contador ? ` A pergunta pronta para o contador está na gaveta dela, em ${ONDE_FICAM_AS_CERTIDOES}: quem manda é você.` : ''}`;

// ─── O relatório do Banco Central ────────────────────────────────────────────────────────────────────────────────────────

const itemEscrito = (i: ItemComparado, hoje: string): string =>
  `• ${deFora(i.banco, 80)}: ${deFora(i.tipo, 80)}${i.especie === 'divida' ? ' (dívida)' : ''}${i.desde ? `, desde ${i.desde === hoje ? 'hoje' : diaBr(i.desde)}` : ''}`;
const SO_A_LISTA = 'Guardo só a lista: o banco, o tipo e desde quando. Os saldos e o PDF não ficam.';

/** O que a proposta da lista guarda: a parte que o arquivo trouxe, cada item com o que a pessoa disse dele (nulo = ainda não disse). */
export type ListaDoRelatorio = { midia: string; itens: ItemComparado[]; traz: EspecieDoItem[] };
const daLista = (l: ListaDoRelatorio, linhas: string[]): PedidoDoGoverno =>
  pedidoDoGoverno(`bc:${l.midia}`, 'Guardar a lista do relatório do Banco Central', linhas, {
    acao: 'guardar_lista_do_bc', midia: l.midia, itens: l.itens, traz: l.traz, novas: l.itens.filter((i) => i.conhecida === null).length,
  });

export function cartaoDoRelatorio(r: RelatorioLido, arquivo: Pick<ArquivoDaConversa, 'midia'>, hoje: string): CartaoDoGoverno {
  if (r.situacao !== 'lido') return soTexto([semRepetir(r.motivo)], 'Não guardei o relatório que a pessoa mandou, e disse por quê.');
  const itens = r.itens.filter((i) => r.traz.includes(i.especie));
  const novas = itens.filter((i) => i.conhecida === null);
  const jaEstranhas = itens.filter((i) => i.conhecida === false);
  const veio = [
    r.traz.includes('conta') && (r.contas ? `${plural(r.contas, 'conta', 'contas')} em ${plural(r.bancos, 'banco', 'bancos')}` : 'nenhuma conta aberta'),
    r.traz.includes('divida') && (r.dividas ? plural(r.dividas, 'dívida', 'dívidas') : 'nenhuma dívida'),
  ].filter(Boolean).join(' e ');
  const linhas = [
    `Li o relatório: ${veio}.`,
    ...(novas.length
      ? [r.temAnterior ? 'Não estava na última lista:' : 'É a primeira lista que eu leio:', ...novas.map((i) => itemEscrito(i, hoje))]
      : r.temAnterior ? ['Nada de novo em relação à última lista.'] : []),
    ...(jaEstranhas.length ? ['Você já disse que não conhece:', ...jaEstranhas.map((i) => itemEscrito(i, hoje))] : []),
    r.continua && `${r.continua === 'conta' ? 'As contas' : 'As dívidas'} continuam como na última lista: este arquivo só traz ${r.continua === 'conta' ? 'as dívidas' : 'as contas'}.`,
    r.encerradas > 0 && `Deixei de fora ${plural(r.encerradas, 'conta ou dívida encerrada', 'contas ou dívidas encerradas')}.`,
    r.semLer > 0 && `${plural(r.semLer, 'linha não deu', 'linhas não deram')} para ler: confira no PDF.`,
    !r.cnpjConferido && 'Não deu para conferir o CNPJ do relatório: veja se é o da empresa.',
    SO_A_LISTA,
  ].filter((x): x is string => !!x);
  return {
    linhas, rota: null, pergunta: !novas.length ? 'Guardo a lista?' : novas.length === 1 ? 'É da empresa?' : 'São todas da empresa?',
    memoria: `Mostrei a lista do relatório do Banco Central que a pessoa mandou, com os botões${novas.length ? ' para ela dizer se é da empresa' : ''}.`,
    pedido: daLista({ midia: arquivo.midia, itens, traz: r.traz }, linhas),
  };
}

/** A resposta de um toque para todas as que ainda não tinham uma. */
export const responderAsNovas = (itens: readonly ItemComparado[], conhecida: boolean): ItemComparado[] => itens.map((i) => (i.conhecida === null ? { ...i, conhecida } : i));

/**
 * As que a pessoa disse, pelo nome, que não conhece: a lista com a resposta dela, para confirmar. As outras ficam como da empresa. Do banco
 * que já estava na lista, vale a conta nova.
 */
export function aListaComAResposta(l: ListaDoRelatorio, desconhecidas: readonly string[], hoje: string): PedidoDoGoverno | { erro: string } {
  const doBanco = (nome: string) => l.itens.filter((i) => mesmoBanco(i.banco, nome));
  const naoAchei = desconhecidas.filter((n) => !doBanco(n).length);
  if (naoAchei.length) return { erro: TEXTOS_DO_GOVERNO_NO_MISTER.naoAcheiOBanco(emLista(naoAchei.map((n) => `"${n}"`))) };
  const marcadas = new Set(desconhecidas.flatMap((n) => {
    const dele = doBanco(n);
    const novas = dele.filter((i) => i.conhecida === null);
    return novas.length ? novas : dele;
  }));
  const itens = l.itens.map((i) => ({ ...i, conhecida: marcadas.has(i) ? false : (i.conhecida ?? true) }));
  const estranhas = itens.filter((i) => !i.conhecida);
  const nossas = itens.length - estranhas.length;
  return daLista({ ...l, itens }, [
    ...(estranhas.length ? ['Não são da empresa:', ...estranhas.map((i) => itemEscrito(i, hoje))] : [`${itens.length === 1 ? 'É da empresa' : 'São todas da empresa'}.`]),
    ...(estranhas.length && nossas ? [`${nossas === 1 ? 'A outra fica' : `As outras ${nossas} ficam`} como da empresa.`] : []),
    SO_A_LISTA,
  ]);
}

/** A lista como fica guardada: a parte que o arquivo trouxe e, da outra, a que está guardada agora. O texto diz por que ela não pode ir. */
export function listaParaGuardar(
  l: Pick<ListaDoRelatorio, 'itens' | 'traz'>, guardada: readonly ItemDoRelatorio[],
): { itens: ItemDoRelatorio[]; resultado: 'nada' | 'estranho' } | 'faltaResponder' | 'naoCabe' {
  const itens: ItemDoRelatorio[] = [];
  for (const { especie, banco, tipo, desde, conhecida } of [...l.itens, ...guardada.filter((i) => !l.traz.includes(i.especie))]) {
    if (conhecida === null) return 'faltaResponder';
    itens.push({ especie, banco, tipo, desde, conhecida });
  }
  return itens.length > MAX_ITENS_DO_RELATORIO ? 'naoCabe' : { itens, resultado: itens.some((i) => !i.conhecida) ? 'estranho' : 'nada' };
}

export const fraseDaLista = (estranha: boolean, lembrete: string | null, hoje: string): string =>
  [
    'Do relatório, guardei só a lista das contas e das dívidas, sem os saldos. O PDF não ficou.',
    estranha ? SE_NAO_CONHECE : lembrete && `O próximo lembrete é ${diaEscrito(lembrete, hoje)}.`,
  ].filter(Boolean).join('\n\n');

// ─── A conversa ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/** A nota que acompanha o que a pessoa escreveu junto do arquivo: o cartão já saiu, e a IA só cuida do que ela pediu a mais. */
export const notaDoPapelDoGoverno = (memoria: string): string =>
  `O Regem leu o arquivo e já respondeu à pessoa com o cartão dele. ${memoria} Não repita o cartão. Se o que ela escreveu junto já está respondido por ele, responda só com a linha REACAO: 👍. Se ela perguntou outra coisa sobre as certidões ou as caixas, use certidoes_e_caixas.`;

/** O WhatsApp corta a mensagem comprida: a lista grande vai em mais de uma, e os botões na última. */
export function emMensagens(linhas: readonly string[], cabe: number): string[] {
  const partes: string[] = [];
  for (const l of linhas) {
    const ultima = partes[partes.length - 1];
    if (ultima !== undefined && ultima.length + l.length + 1 <= cabe) partes[partes.length - 1] = `${ultima}\n${l}`;
    else partes.push(l);
  }
  return partes;
}
