// O QUE O MISTER ANOTA DOS PRAZOS DAS PESSOAS E DA GORJETA DO MÊS (fase D5) — regras puras. Quem lê o banco e grava é
// `mister-prazos.service.ts`, sempre pelos serviços da tela.
//
//  • Nenhuma destas ações escolhe alguém, muda salário, desconta do salário ou fala com a contabilidade: elas anotam o que a PESSOA fez ou
//    decidiu. O recado é um texto pronto, e quem manda é ela.
//  • O que anota pede o toque. O que decide sobre alguém, leva o nome para fora ou fecha a gorjeta pede o PIN de aprovação, como na tela.
//  • A mensagem mostra o MESMO diálogo da tela, e a proposta guarda o que ela mostrou (V125). O texto do recado não fica guardado: só o assunto.
import { ehDia } from '../../common/regras-escala';
import type { DialogoDaAcao } from '../prazos-pessoas/dialogos-da-gaveta';
import { O_QUE_GRAVA } from '../prazos-pessoas/dialogos-da-gaveta';
import { DECISOES, type DecisaoDaExperiencia } from '../prazos-pessoas/dto/prazos-pessoas.dto';
import type { ChaveDaAcao } from '../prazos-pessoas/gaveta-do-prazo';
import type { GorjetaNaTela } from '../prazos-pessoas/gorjeta/gorjeta.service';
import type { TipoDePrazo } from '../prazos-pessoas/linhas-dos-prazos';
import type { FeriasNaTela } from '../prazos-pessoas/prazos-pessoas-ferias.service';
import { ASSUNTOS_DO_RECADO, type AssuntoDoRecado } from '../prazos-pessoas/recados';
import { licencaDoPai } from '../prazos-pessoas/contas-dos-prazos';
import { deFora, diaBr, diaComSemana, diaCurto, mesEscrito, noDia, nomes, plural } from '../prazos-pessoas/textos';
import { O_QUE_SE_ANOTA, QUAIS_PRAZOS, type OQueSeAnota, type QualPrazo } from './mister-prazos-ferramentas';

/* eslint-disable @typescript-eslint/no-explicit-any */

export const ACOES_DOS_PRAZOS = ['prazo_anotar', 'prazo_decidir', 'prazo_ferias', 'prazo_licenca', 'rescisao_paga', 'prazo_recado', 'gorjeta_fechar'] as const;
export type AcaoDosPrazos = (typeof ACOES_DOS_PRAZOS)[number];
export const ehAcaoDosPrazos = (a: unknown): a is AcaoDosPrazos => (ACOES_DOS_PRAZOS as readonly unknown[]).includes(a);

/** As que a tela também só abre ao presidente. As outras, a gerência faz com quem é da loja dela. */
const SO_DO_PRESIDENTE = {
  prazo_decidir: 'Quem renova ou encerra uma experiência é o presidente.',
  rescisao_paga: 'Quem anota o pagamento da rescisão é o presidente.',
  prazo_recado: 'Quem fala com a contabilidade é o presidente.',
  gorjeta_fechar: 'Quem fecha a gorjeta do mês é o presidente.',
} as const satisfies Partial<Record<AcaoDosPrazos, string>>;
/** A frase de quem não pode, ou nula: a ação não é só do presidente. */
export const soDoPresidenteNosPrazos = (a: unknown): string | null => (SO_DO_PRESIDENTE as Record<string, string | undefined>)[String(a)] ?? null;

/** O que espera a foto ou o PDF do comprovante. */
export const PRAZO_DO_COMPROVANTE_MIN = 72 * 60;
const DO_TOQUE_MIN = 10;
const DO_PIN_MIN = 15;

const def = <A extends AcaoDosPrazos, N extends 'botao' | 'pin'>(id: A, nivel: N, prazoMin: number, nome: string) => ({ id, nivel, permissao: 'prazos', prazoMin, nome }) as const;
export const DEFINICOES_DOS_PRAZOS = {
  prazo_anotar: def('prazo_anotar', 'botao', DO_TOQUE_MIN, 'anotar um prazo da equipe'),
  prazo_decidir: def('prazo_decidir', 'pin', DO_PIN_MIN, 'renovar ou encerrar uma experiência'),
  prazo_ferias: def('prazo_ferias', 'botao', DO_TOQUE_MIN, 'combinar as férias de uma pessoa'),
  prazo_licenca: def('prazo_licenca', 'botao', DO_TOQUE_MIN, 'anotar a licença do pai'),
  rescisao_paga: def('rescisao_paga', 'botao', PRAZO_DO_COMPROVANTE_MIN, 'guardar o comprovante de uma rescisão'),
  prazo_recado: def('prazo_recado', 'pin', DO_PIN_MIN, 'falar com a contabilidade'),
  gorjeta_fechar: def('gorjeta_fechar', 'pin', DO_PIN_MIN, 'fechar a gorjeta do mês'),
};

/** O que a IA pediu. A pessoa vem pelo nome, como quem pede disse: quem acha é o servidor. */
export type ParametrosDosPrazos =
  | { acao: 'prazo_anotar'; pessoa: string | null; oQue: OQueSeAnota; qual: QualPrazo | null; dia: string | null }
  | { acao: 'prazo_decidir'; pessoa: string; decisao: DecisaoDaExperiencia; dia: string | null }
  | { acao: 'prazo_ferias'; pessoa: string; dia: string; dias: number | null }
  | { acao: 'prazo_licenca'; pessoa: string; dia: string }
  | { acao: 'rescisao_paga'; pessoa: string; dia: string | null }
  | { acao: 'prazo_recado'; assunto: AssuntoDoRecado; pessoa: string | null; dia: string | null }
  | { acao: 'gorjeta_fechar'; mes: string | null };

export const ONDE_FICAM_OS_PRAZOS = 'Pessoas › Prazos e sindicato';
export const ONDE_FICA_A_GORJETA = 'Pessoas › Prazos e sindicato › Gorjeta';
export const ONDE_FICA_O_PIN = 'Mister › Pessoas';

export const TEXTOS_DOS_PRAZOS_NO_MISTER = {
  indisponivel: 'Os prazos da equipe e a gorjeta do mês não estão ligados nesta conta.',
  semAcesso: 'O acesso desta pessoa não abre os prazos da equipe.',
  semBotao: `Pela conexão por QR Code o WhatsApp não tem o botão de anotar. A pessoa anota na tela, em ${ONDE_FICAM_OS_PRAZOS}.`,
  noPlano: 'Os prazos da equipe e a gorjeta não entram num plano: cada um pede a sua confirmação. Proponha um de cada vez.',
  digaQuem: 'Falta o nome da pessoa em pessoaDoPrazo. Se quem pede não disse de quem é, pergunte.',
  digaOQue: 'Falta dizer em oQueAnotar o que aconteceu. Se não ficou claro, pergunte.',
  digaQual: 'O qualPrazo não existe. Mande um da lista, ou vazio.',
  digaADecisao: 'Falta a decisão em decisaoDoPrazo: renovar, encerrar ou renovou_a_tempo. Quem decide é a pessoa: pergunte.',
  digaOAssunto: 'Falta dizer em recadoSobre o assunto do recado à contabilidade. Se não ficou claro, pergunte.',
  digaODiaDasFerias: 'Falta o primeiro dia das férias. Pergunte que dia a pessoa combinou, ou consulte prazos_das_pessoas com o assunto ferias para mostrar os dias que servem.',
  digaODiaDaLicenca: 'Falta o dia em que o bebê nasceu, ou a data prevista. Pergunte.',
  diaInvalido: 'O dia de diaDoPrazo não existe. Confirme com a pessoa e mande no formato AAAA-MM-DD.',
  mesInvalido: 'O mês de mesDaGorjeta não existe. Mande no formato AAAA-MM, ou vazio para o que acabou.',
  naoPedeDia: 'Isto não leva um dia escolhido: valem as datas que o Regem mostra. Se a pessoa falou outra data, diga isso a ela; senão, mande diaDoPrazo vazio.',
  semPin: `Falta criar o PIN de aprovação desta pessoa, em ${ONDE_FICA_O_PIN}. Diga isso a ela: depois é só pedir de novo.`,
  recadoComprido: `Este recado não cabe na conversa: dá para ler e mandar na tela, em ${ONDE_FICAM_OS_PRAZOS}.`,
  semFoto: `O comprovante se guarda na tela, em ${ONDE_FICAM_OS_PRAZOS}: nesta conta o Mister não recebe foto nem PDF.`,
  emAndamento: 'Esse mesmo pedido já foi confirmado e está em andamento. O resultado chega na conversa.',
} as const;
const T = TEXTOS_DOS_PRAZOS_NO_MISTER;

const linha = (v: unknown): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '');
const daLista = <L extends readonly string[]>(lista: L, v: string): v is L[number] => lista.includes(v);

// ─── O que a IA pediu ────────────────────────────────────────────────────────

type Conferido = { parametros: ParametrosDosPrazos; resumo: string } | { erro: string };

/** O que é da equipe inteira, e não de uma pessoa. */
export const semPessoa = (oQue: OQueSeAnota, qual: QualPrazo | null): boolean => oQue === 'reajuste_feito' || (oQue === 'adiar' && qual === 'reajuste');

/** O formato do pedido (V134: o vazio é "não disse"). Quem é, qual prazo e se o dia cabe se conferem no serviço, com o que vale agora. */
export function conferirPrazos(acao: AcaoDosPrazos, en: Record<string, unknown>): Conferido {
  const pessoa = linha(en.pessoaDoPrazo).slice(0, 80) || null;
  const dia = linha(en.diaDoPrazo) || null;
  if (dia && !ehDia(dia)) return { erro: T.diaInvalido };
  switch (acao) {
    case 'prazo_anotar': {
      const oQue = linha(en.oQueAnotar);
      if (!daLista(O_QUE_SE_ANOTA, oQue)) return { erro: T.digaOQue };
      const dito = linha(en.qualPrazo) || null;
      if (dito && !daLista(QUAIS_PRAZOS, dito)) return { erro: T.digaQual };
      const qual = dito as QualPrazo | null;
      if (semPessoa(oQue, qual)) return { parametros: { acao, pessoa: null, oQue, qual, dia }, resumo: 'Anotar o reajuste da equipe.' };
      return pessoa ? { parametros: { acao, pessoa, oQue, qual, dia }, resumo: 'Anotar um prazo da equipe.' } : { erro: T.digaQuem };
    }
    case 'prazo_decidir': {
      if (!pessoa) return { erro: T.digaQuem };
      const decisao = linha(en.decisaoDoPrazo);
      if (!daLista(DECISOES, decisao)) return { erro: T.digaADecisao };
      return { parametros: { acao, pessoa, decisao, dia }, resumo: 'Decidir sobre uma experiência.' };
    }
    case 'prazo_ferias': {
      if (!pessoa) return { erro: T.digaQuem };
      if (!dia) return { erro: T.digaODiaDasFerias };
      const n = Number(en.diasDeFerias);
      return { parametros: { acao, pessoa, dia, dias: Number.isInteger(n) && n > 0 ? n : null }, resumo: 'Combinar as férias de uma pessoa.' };
    }
    case 'prazo_licenca':
      if (!pessoa) return { erro: T.digaQuem };
      return dia ? { parametros: { acao, pessoa, dia }, resumo: 'Anotar a licença do pai.' } : { erro: T.digaODiaDaLicenca };
    case 'rescisao_paga':
      return pessoa ? { parametros: { acao, pessoa, dia }, resumo: 'Guardar o comprovante de uma rescisão.' } : { erro: T.digaQuem };
    case 'prazo_recado': {
      const assunto = linha(en.recadoSobre);
      if (!daLista(ASSUNTOS_DO_RECADO, assunto)) return { erro: T.digaOAssunto };
      if (assunto !== 'convencao' && !pessoa) return { erro: T.digaQuem };
      return { parametros: { acao, assunto, pessoa: assunto === 'convencao' ? null : pessoa, dia: assunto === 'custo' ? dia : null }, resumo: 'Mandar um recado à contabilidade.' };
    }
    case 'gorjeta_fechar': {
      const mes = linha(en.mesDaGorjeta).slice(0, 7) || null;
      if (mes && !/^20\d{2}-(0[1-9]|1[0-2])$/.test(mes)) return { erro: T.mesInvalido };
      return { parametros: { acao, mes }, resumo: 'Fechar a gorjeta do mês.' };
    }
  }
}

// ─── Em que prazo da pessoa o pedido cabe ─────────────────────────────────────

const TIPOS_DO_QUAL: Record<QualPrazo, readonly TipoDePrazo[]> = {
  experiencia: ['exper'], ferias: ['ferias', 'papel', 'pagar'], rescisao: ['rescisao'], afastamento: ['afasta'], licenca_do_pai: ['pai'], piso: ['piso'],
  reajuste: ['base'], dados: ['falta'],
};
const TIPOS_DO_RECADO: Record<Exclude<AssuntoDoRecado, 'custo' | 'convencao'>, readonly TipoDePrazo[]> = {
  dados: ['falta'], renovacao: ['exper'], encerramento: ['exper'], rescisao: ['rescisao'], previdencia: ['afasta'], piso: ['piso'], ferias: ['papel', 'pagar'],
};

/** A ação de um botão da gaveta que chegou pelo toque num aviso. */
export const acaoDoBotao = (chave: ChaveDaAcao): AcaoDosPrazos =>
  chave === 'paguei' ? 'rescisao_paga' : chave.startsWith('recado_') ? 'prazo_recado' : daLista(DECISOES, chave) ? 'prazo_decidir' : 'prazo_anotar';

/** O botão da gaveta que faz o que foi pedido, e em que tipos de prazo ele existe. Tipos nulos: em qualquer um. */
export function botaoDaGaveta(c: ParametrosDosPrazos): { chave: ChaveDaAcao; tipos: readonly TipoDePrazo[] | null } | null {
  const doBotao = (chave: ChaveDaAcao) => ({ chave, tipos: O_QUE_GRAVA[chave]?.[1] ? [O_QUE_GRAVA[chave]![1]!] : null });
  switch (c.acao) {
    case 'prazo_anotar':
      return c.oQue === 'adiar' ? { chave: 'adiar', tipos: c.qual ? TIPOS_DO_QUAL[c.qual] : null } : doBotao(c.oQue);
    case 'prazo_decidir':
      return doBotao(c.decisao);
    case 'rescisao_paga':
      return doBotao('paguei');
    case 'prazo_recado':
      return c.assunto === 'custo' || c.assunto === 'convencao' ? null : { chave: `recado_${c.assunto}` as ChaveDaAcao, tipos: TIPOS_DO_RECADO[c.assunto] };
    default:
      return null;
  }
}
/** O botão que faria o pedido não está na tela agora. `quem` nulo: é da equipe inteira. */
export const naoCabeAgora = (quem: string | null): string =>
  `Isto não cabe agora${quem ? ` para ${quem}` : ''}: já foi anotado, ou o prazo é outro. Consulte prazos_das_pessoas${quem ? ' com pessoaDoPrazo' : ''} e veja o que está em "oQueDaParaFazer".`;
/** "exper", de "exper_<id>". */
export const tipoDaLinha = (id: string): TipoDePrazo => id.slice(0, id.indexOf('_')) as TipoDePrazo;

// ─── O que a mensagem mostra, e a proposta guarda (V125) ──────────────────────

export interface PedidoDosPrazos {
  parametros: Record<string, unknown>;
  resumo: string;
  alvo: string;
}

/** O texto da tela na conversa: "aqui" é a tela, e o nome de alguém nunca vira link nem formatação. */
const naConversa = (t: string): string => deFora(t.replace(/\baqui\b/g, `em ${ONDE_FICAM_OS_PRAZOS}`), 300);
const minuscula = (t: string): string => (/^\p{Lu}{2}/u.test(t) ? t : t.charAt(0).toLowerCase() + t.slice(1));
/** Um botão do WhatsApp tem até 20 letras: "Combinei com Maximiliano" vira "Combinei". */
const noBotao = (t: string): string => ([...t].length <= 20 ? t : t.split(' ')[0]);

export const pedidoDosPrazos = (alvo: string, titulo: string, linhas: readonly string[], confirmar: string, parametros: Record<string, unknown>): PedidoDosPrazos => {
  const ditas = linhas.map(naConversa);
  return { alvo, resumo: [naConversa(titulo), ...ditas].join('\n'), parametros: { ...parametros, titulo: naConversa(titulo), linhas: ditas, confirmar: noBotao(confirmar) } };
};

type Par = DialogoDaAcao['pares'][number];
const parEscrito = (p: Par): string => `${p.nome}: ${p.valor}${p.nota ? ` (${minuscula(p.nota)})` : ''}`;
/** "hoje, 28/12" · "terça, 29/12". */
export const diaDito = (dia: string, hoje: string): string => (dia === hoje ? `hoje, ${diaCurto(dia)}` : diaComSemana(dia, hoje));

/** O dia que vai no diálogo: o dito, ou o que a tela já traz. Fora do que o diálogo aceita, a frase que volta à IA. */
export function diaDoDialogo(d: Pick<DialogoDaAcao, 'dia'>, dito: string | null): { dia: string | null } | { erro: string } {
  if (!d.dia) return dito ? { erro: T.naoPedeDia } : { dia: null };
  const { rotulo, min, max, valor } = d.dia;
  const dia = dito ?? valor;
  if (!dia) return { erro: `Falta o dia de "${rotulo}". Pergunte à pessoa.` };
  if (dia < min || dia > max) return { erro: `"${rotulo}" aceita um dia de ${diaBr(min)} a ${diaBr(max)}. Confirme com a pessoa.` };
  return { dia };
}

/**
 * O "Vou fazer" sai do diálogo da tela: o mesmo título, as mesmas datas e o mesmo botão. `dito`: a pessoa falou o dia; sem isso, vai o que a tela
 * já traz, e a mensagem diz que dá para mudar.
 */
export function pedidoDoDialogo(o: {
  alvo: string; dialogo: DialogoDaAcao; dia: string | null; dito: boolean; hoje: string; antes?: readonly string[]; parametros: Record<string, unknown>;
}): PedidoDosPrazos {
  const { dialogo: d, dia, hoje } = o;
  const datas = d.pares.filter((p) => /\d{2}\/\d{2}/.test(p.valor)).map((p) => naConversa(parEscrito(p)));
  const doDia = dia && d.dia ? [`${d.dia.rotulo}: ${diaDito(dia, hoje)}`, ...(o.dito ? [] : ['Se for outro dia, me diga qual.'])] : [];
  return pedidoDosPrazos(o.alvo, d.titulo, [...(o.antes ?? []), ...d.pares.map(parEscrito), ...doDia, ...d.textos], d.confirmar, { ...o.parametros, dia, datas });
}

/** Combinar as férias, com a escolha que a tela mostra para o dia dito. O dia que não serve volta com os que servem. */
export function pedidoDasFerias(o: {
  pessoaId: string; quem: string; comeca: string; dias: number | null; hoje: string; versao: string;
  v: Pick<FeriasNaTela, 'semEscolha' | 'dias' | 'jeitos' | 'servem' | 'resultado' | 'dialogo'>;
}): PedidoDosPrazos | { erro: string } {
  const { v, dias, quem, comeca, versao } = o;
  if (v.semEscolha) return { erro: `${v.semEscolha.titulo}. ${v.semEscolha.texto}` };
  if (dias && v.dias !== dias) return { erro: `${plural(dias, 'dia', 'dias')} de férias não cabe agora. Dá para tirar: ${nomes(v.jeitos.map((j) => j.nome), 6)}. Pergunte qual.` };
  const resultado = `${v.resultado!.titulo}. ${v.resultado!.texto}`;
  if (!v.dialogo) return { erro: `${resultado}${v.servem.length ? ` Dias que servem: ${nomes(v.servem.map((x) => x.nome), 8)}.` : ''}` };
  return pedidoDoDialogo({
    alvo: `ferias:${o.pessoaId}`, dialogo: v.dialogo, dia: null, dito: true, hoje: o.hoje, antes: v.resultado!.tom === 'ok' ? [] : [resultado],
    parametros: { acao: 'prazo_ferias', pessoaId: o.pessoaId, quem, comeca, dias: v.dias, versao },
  });
}

/** A licença do pai, pela data dita: a prevista ainda vai mudar; a certa, não. */
export function pedidoDaLicenca(o: { pessoaId: string; quem: string; dia: string; hoje: string; versao: string }): PedidoDosPrazos {
  const { dia, hoje } = o;
  const l = licencaDoPai(dia);
  const certa = dia <= hoje;
  return pedidoDosPrazos(
    `licenca:${o.pessoaId}`, `Anotar a licença de ${o.quem}?`,
    [
      `${certa ? 'Nasceu em' : 'Data prevista'}: ${diaDito(dia, hoje)}`,
      `Licença: ${plural(l.dias, 'dia', 'dias')}, de ${diaBr(l.inicio)} a ${diaBr(l.fim)}`,
      ...(certa ? [] : ['Quando nascer, me diga o dia certo, e eu refaço a conta.']),
      'Guardo só a data.',
    ],
    'Anotar', { acao: 'prazo_licenca', pessoaId: o.pessoaId, quem: o.quem, dia, versao: o.versao },
  );
}

/** "Já paguei", antes da foto ou do PDF: nada fica guardado até ele chegar. */
export const pedidoSemOComprovante = (o: { linha: string; quem: string; dia: string; hoje: string }): PedidoDosPrazos =>
  pedidoDosPrazos(
    `rescisao:${o.linha}`, `Guardar o comprovante da rescisão de ${o.quem}?`,
    [`Pago em: ${diaDito(o.dia, o.hoje)}`, 'Falta o comprovante: me mande a foto ou o PDF.'],
    'Guardar', { acao: 'rescisao_paga', linha: o.linha, quem: o.quem, dia: o.dia, espera: 'comprovante' },
  );
/** O arquivo chegou: a pessoa confere se é ele, e o dia. */
export const pedidoComOComprovante = (o: { linha: string; quem: string; dia: string; hoje: string; versao: string; midia: string; hash: string; nome: string }): PedidoDosPrazos =>
  pedidoDosPrazos(
    `rescisao:${o.linha}`, `Guardar este arquivo como o comprovante da rescisão de ${o.quem}?`,
    [`Pago em: ${diaDito(o.dia, o.hoje)}`, 'Se foi outro dia, me diga antes de guardar.'],
    'Guardar', { acao: 'rescisao_paga', linha: o.linha, quem: o.quem, dia: o.dia, versao: o.versao, midia: o.midia, hash: o.hash, nome: o.nome },
  );

const SOBRE: Record<AssuntoDoRecado, (nome: string) => string> = {
  dados: (n) => `o que falta no cadastro de ${n}`, renovacao: (n) => `a renovação da experiência de ${n}`, encerramento: (n) => `o fim da experiência de ${n}`,
  rescisao: (n) => `a conta da rescisão de ${n}`, previdencia: (n) => `os afastamentos de ${n}`, piso: (n) => `o salário de ${n} e o piso`, ferias: (n) => `as férias de ${n}`,
  custo: (n) => `a conta certa de uma saída de ${n}`, convencao: () => 'a convenção que vale para a loja',
};
/** A mensagem com o recado inteiro: o que sobra das 1.024 letras da Meta depois do aviso do link e do PIN falado. */
const MENSAGEM_CABE = 870;
/** O endereço que abre o WhatsApp leva o texto inteiro, e o botão da Meta aceita até 2.000 letras. */
const LINK_CABE = 1800;
/**
 * O recado à contabilidade: a mensagem mostra o texto inteiro, e a proposta guarda só o assunto, de quem é e para quem vai. Quem confirma lê
 * o texto na conversa; na hora de fazer, ele é refeito, e se mudou nada sai.
 */
export function pedidoDoRecado(o: {
  assunto: AssuntoDoRecado; de: string | null; dia: string | null; quem: string | null; r: { versao: string; titulo: string; para: string | null; texto: string; porQuePin: string };
}): (PedidoDosPrazos & { mensagem: string }) | { erro: string } {
  const { r, assunto } = o;
  const para = deFora(r.para ?? 'a contabilidade');
  const mensagem = `${naConversa(r.titulo)}\nPara: ${para}\n\n"${r.texto}"\n\n${r.porQuePin} O Regem não manda: o seu WhatsApp abre com o texto pronto, e quem manda é você.`;
  if (mensagem.length > MENSAGEM_CABE || encodeURIComponent(r.texto).length > LINK_CABE) return { erro: T.recadoComprido };
  const p = pedidoDosPrazos(
    `recado:${assunto}:${o.de ?? 'loja'}`, r.titulo, [`Para: ${para}`, `Sobre: ${SOBRE[assunto](o.quem ?? '')}`, 'O texto é o que está na mensagem da conversa.'], 'Autorizar',
    { acao: 'prazo_recado', assunto, de: o.de, dia: o.dia, versao: r.versao, para },
  );
  return { ...p, mensagem };
}

/** Fechar o mês da loja que a página mostra, com o diálogo dela. A conta que não está pronta volta com o que falta. */
export function pedidoDaGorjeta(v: Pick<GorjetaNaTela, 'mes' | 'lojas' | 'loja'>): PedidoDosPrazos | { erro: string } {
  const { mes, loja: l } = v;
  if (!l) return { erro: 'Nenhuma loja tem taxa de serviço para dividir nesse mês.' };
  if (!l.fechar || !l.versao) return { erro: [`${l.topo.titulo}. ${l.topo.texto}`, ...l.conferir.filter((x) => x.falta).map((x) => `${x.titulo}: ${x.texto}`)].join(' ') };
  const { titulo, linhas, texto } = l.fechar;
  return pedidoDosPrazos(
    `gorjeta:${l.id}:${mes}`, titulo, [...(v.lojas.length > 1 ? [`Loja: ${deFora(l.nome)}`] : []), ...linhas.map((x) => `${x.nome}: ${x.valor}`), texto], 'Fechar o mês',
    { acao: 'gorjeta_fechar', loja: l.id, mes, versao: l.versao },
  );
}

// ─── As mensagens da proposta ────────────────────────────────────────────────

/** O fim da mensagem com os botões. O título já é a pergunta. */
export const perguntaDosPrazos = (resumo: string, prazoMin: number): string => `${resumo}\n\nA pergunta vale por ${prazoMin >= 120 ? `${Math.round(prazoMin / 60)} horas` : `${prazoMin} minutos`}.`;

/** O que a IA faz com a resposta de `propor_acao`. */
export function sigaDosPrazos(acao: AcaoDosPrazos): string {
  if (acao === 'rescisao_paga')
    return 'Diga numa frase que falta o comprovante e peça a foto ou o PDF por aqui; a mensagem com o pedido chega logo abaixo. Nada fica guardado antes de o arquivo chegar e de a pessoa confirmar: não diga que anotou o pagamento.';
  if (acao === 'prazo_recado')
    return 'Diga numa frase que o recado está pronto para conferir na mensagem logo abaixo, com o texto inteiro e o link que pede o PIN; não repita o texto. O recado não sai sozinho: depois do PIN, o WhatsApp da própria pessoa abre com ele. Não diga que avisou a contabilidade.';
  if (DEFINICOES_DOS_PRAZOS[acao].nivel === 'pin') return `Mostre o "oQueVouFazer" como veio e diga que o link com o PIN chega logo abaixo. Nada vale antes do PIN: não diga que ${acao === 'gorjeta_fechar' ? 'fechou' : 'anotou'}.`;
  return 'Mostre o "oQueVouFazer" como veio e diga que os botões chegam logo abaixo. Nada fica anotado antes do toque: não diga que anotou.';
}
export const comecouNosPrazos = (acao: AcaoDosPrazos): string => (acao === 'gorjeta_fechar' ? 'Fechando agora…' : acao === 'rescisao_paga' ? 'Guardando agora…' : acao === 'prazo_recado' ? 'Preparando agora…' : 'Anotando agora…');

/** O que a página do PIN e o cartão de Mister › Para você mostram: só o que ficou gravado na proposta, nunca relido. */
export function apresentacaoDosPrazos(p: { procedimento: string; parametros?: any }): { titulo: string; itens: string[]; detalhe: string | null; valor: null; botao: string } | null {
  const d = p.parametros ?? {};
  if (!ehAcaoDosPrazos(p.procedimento) || !d.titulo || !Array.isArray(d.linhas)) return null;
  return {
    titulo: String(d.titulo), itens: d.linhas.map(String), valor: null, botao: String(d.confirmar ?? 'Autorizar'),
    detalhe: p.procedimento === 'prazo_recado' ? 'O Regem não manda: o seu WhatsApp abre com o texto pronto, e quem manda é você.' : null,
  };
}

/** O "não" de quem recebeu a pergunta. */
export const recusadaNosPrazos = (acao: AcaoDosPrazos, d?: any): string =>
  acao === 'gorjeta_fechar'
    ? 'Certo, o mês continua aberto.'
    : acao === 'prazo_recado'
      ? 'Certo, não preparei o recado.'
      : acao === 'rescisao_paga'
        ? d?.midia ? 'Certo, não guardei este arquivo. Para mandar outro, me diga que pagou a rescisão.' : 'Certo, não anotei o pagamento.'
        : 'Certo, não anotei nada.';

/** O que vai para a auditoria da empresa, que a gerência também lê: sem quem, sem valor e sem o recado. O detalhe fica na trilha dos prazos. */
export const NA_AUDITORIA_DOS_PRAZOS = `O que foi feito fica em ${ONDE_FICAM_OS_PRAZOS}.`;
/** "A ação falhou no Regem. Confira em …": onde olhar o que ficou. */
export const ondeConferirOsPrazos = (acao: AcaoDosPrazos): string => (acao === 'gorjeta_fechar' ? ONDE_FICA_A_GORJETA : ONDE_FICAM_OS_PRAZOS);

// ─── O que foi feito ─────────────────────────────────────────────────────────

const ANOTADO: Record<OQueSeAnota, (nome: string, quando: string) => string> = {
  segue: (n) => `${n} segue até o 90º dia`, fica: (n) => `${n} fica na equipe`, virou_normal: (n) => `o contrato de ${n} já é normal`,
  papel_entregue: (n, q) => `o papel das férias de ${n} foi entregue ${q}`, ferias_pagas: (n, q) => `as férias de ${n} foram pagas ${q}`,
  conta_chegou: (n, q) => `a conta da rescisão de ${n} chegou ${q}`, exame_feito: (n, q) => `o exame de saída de ${n} foi feito ${q}`,
  papeis_entregues: (n, q) => `os papéis da saída de ${n} foram entregues ${q}`, ja_avisei: (n) => `a contabilidade já sabe dos afastamentos de ${n}`,
  turnos_cobertos: (n) => `os turnos de ${n} já têm gente`, salario_certo: (n) => `o salário de ${n} está certo`, reajuste_feito: () => 'o reajuste já está na folha',
  adiar: (n, q) => `${n ? `o prazo de ${n}` : 'o reajuste da equipe'} volta a pedir você ${q}. Ele continua na lista, com a mesma data`,
};
/** "Anotado: o papel das férias de Bruno foi entregue hoje." */
export const fraseDoAnotado = (oQue: OQueSeAnota, quem: string | null, dia: string | null, hoje: string): string =>
  `Anotado: ${ANOTADO[oQue](quem ?? '', dia && dia !== hoje ? noDia(dia, hoje) : 'hoje')}.`;

const O_PAPEL = `O papel para imprimir está em ${ONDE_FICAM_OS_PRAZOS}.`;
/** Com as datas que a pessoa confirmou, na mesma escrita. */
export function fraseDaDecisao(decisao: DecisaoDaExperiencia, quem: string, dia: string | null, datas: readonly string[], hoje: string): string {
  const [frase, papel] = ((): [string, boolean] => {
    if (decisao === 'encerrar') return [`a experiência de ${quem} não vai ser renovada`, true];
    if (decisao === 'renovar') return [`a experiência de ${quem} foi renovada`, true];
    return [`a renovação de ${quem} foi assinada ${dia ? noDia(dia, hoje) : 'a tempo'}`, false];
  })();
  return [`Anotado: ${frase}.`, ...datas, ...(papel ? [O_PAPEL] : [])].join('\n');
}
/** `frase`: a do serviço da tela ("Combinado: Bruno sai da Escala de … a …"). */
export const fraseDasFerias = (frase: string, datas: readonly string[]): string =>
  [frase, ...datas.filter((d) => /^(Entregar o papel|Pagar) até:/.test(d)), O_PAPEL].join('\n');
export function fraseDaLicenca(quem: string, dia: string, hoje: string): string {
  const l = licencaDoPai(dia);
  const vai = `vai de ${diaBr(l.inicio)} a ${diaBr(l.fim)}`;
  if (dia <= hoje) return `Anotado: a licença de ${quem} ${vai}, ${plural(l.dias, 'dia', 'dias')}.`;
  return `Anotado: pela data prevista, a licença de ${quem} ${vai}, ${plural(l.dias, 'dia', 'dias')}.${l.cobrirAte > hoje ? ` O último dia seguro para cobrir os turnos é ${diaComSemana(l.cobrirAte, hoje)}.` : ''}`;
}

type PassosDaGaveta = { data: { dia: string } | null; partes: readonly { passos: readonly { nome: string; feitoEm: string | null }[] }[] } | null;
/** " Ainda falta: o exame de saída e entregar os papéis, até sexta, 01/01/2027." Vazio: nada, ou o prazo já saiu da lista. */
export function oQueAindaFalta(g: PassosDaGaveta, hoje: string): string {
  const faltam = (g?.partes ?? []).flatMap((p) => p.passos).filter((p) => !p.feitoEm).map((p) => minuscula(p.nome));
  return faltam.length ? ` Ainda falta: ${nomes(faltam)}${g?.data ? `. O prazo é ${diaComSemana(g.data.dia, hoje)}` : ''}.` : '';
}
export const fraseDoComprovante = (quem: string, dia: string, hoje: string, falta: string): string =>
  `O comprovante da rescisão de ${quem} está guardado, com o pagamento ${dia === hoje ? 'de hoje' : `de ${diaBr(dia)}`}.${falta}`;
export const fraseDoRecado = (para: string): string => `O recado para ${para} está pronto. Toque em "Abrir no WhatsApp": a conversa abre com o texto escrito, e quem manda é você.`;
/** `mensagem`: a do serviço da tela, que já diz o que houve com a planilha. */
export const fraseDaGorjeta = (mensagem: string, pessoaVe: boolean): string => `${mensagem}${pessoaVe ? ' Cada pessoa já vê a parte dela em Meu ponto › Minha gorjeta.' : ''}`;
export const nomeDoMes = (mes: string): string => mesEscrito(`${mes}-01`);

/** O que mudou depois da mensagem: nada foi gravado, e pedir de novo mostra como está. */
const MUDOU: readonly string[] = ['PRAZO_MUDOU', 'FERIAS_MUDARAM', 'DATA_NAO_SERVE', 'LICENCA_MUDOU', 'RECADO_MUDOU', 'GORJETA_MUDOU', 'JA_FECHADO'];
/** "Não deu: …": o motivo exato (V131), começando em minúscula e sem o ponto final. */
export function motivoDaRecusaDosPrazos(r: { message?: unknown; code?: unknown }): string {
  if (MUDOU.includes(String(r.code))) return 'isso mudou depois da mensagem. Nada foi gravado: me peça de novo e eu mostro como está agora';
  return minuscula(deFora(String(r.message ?? ''), 260).replace(/[.\s]+$/, ''));
}
