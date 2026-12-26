// O QUE O MISTER ANOTA DAS CERTIDÕES, DAS CAIXAS DO GOVERNO E DO DIÁRIO (fase G3 de "Certidões e caixas do governo") — regras puras.
// Quem lê o banco e grava é `mister-governo.service.ts` e `mister-governo-papel.service.ts`, sempre pelos serviços da tela.
//
//  • Nenhuma destas ações abre mensagem do governo, tira certidão, responde a um órgão ou fala com alguém. Elas só anotam o que a PESSOA
//    fez, leu ou decidiu: "abrir", "responder" e "tirar" não existem aqui, nem com o PIN (CG-5).
//  • São do presidente (CG-12), com o toque dele.
//  • A certidão e o "não saiu" nascem do arquivo que a pessoa mandou, nunca do que ela escreveu: a IA não tem como propor as duas.
import { ehDia } from '../../common/regras-escala';
import {
  BC_PROTEGE, CAIXAS, CONTA_DESCONHECIDA, fichaDaCaixa, quemMaisAbre, resultadosDe, type Caixa, type QuemOlha, type ResultadoDaOlhada,
} from '../governo/caixas.regras';
import type { PublicacaoNoRetrato } from '../governo/governo.retrato';
import { daPessoa, deFora, diaEscrito, noMeio, plural, type Passo } from '../governo/governo.textos';
import { ONDE_FICA_O_DIARIO, ONDE_FICAM_AS_CAIXAS, ONDE_FICAM_AS_CERTIDOES, ondeSaiu } from './mister-avisos-governo';

/* eslint-disable @typescript-eslint/no-explicit-any */

export const ACOES_DO_GOVERNO = ['caixa_olhada', 'publicacao_da_empresa', 'publicacao_nao_e', 'guardar_lista_do_bc', 'guardar_certidao', 'certidao_nao_saiu'] as const;
export type AcaoDoGoverno = (typeof ACOES_DO_GOVERNO)[number];
export const ehAcaoDoGoverno = (a: unknown): a is AcaoDoGoverno => (ACOES_DO_GOVERNO as readonly unknown[]).includes(a);
/** As que a IA pode propor. */
export const ACOES_DO_GOVERNO_NA_CONVERSA = ['caixa_olhada', 'publicacao_da_empresa', 'publicacao_nao_e', 'guardar_lista_do_bc'] as const;

/** O que foi lido de um arquivo: a pessoa confere com o papel na mão. */
export const PRAZO_DO_ARQUIVO_MIN = 72 * 60;
/** O que espera a pessoa escrever uma data ou um motivo. */
export const PRAZO_DA_ESPERA_MIN = 60;
const PRAZO_DA_CONVERSA_MIN = 10;

const def = <A extends AcaoDoGoverno>(id: A, prazoMin: number, nome: string) => ({ id, nivel: 'botao', permissao: 'governo', prazoMin, nome }) as const;
export const DEFINICOES_DO_GOVERNO = {
  caixa_olhada: def('caixa_olhada', PRAZO_DA_CONVERSA_MIN, 'anotar que a caixa do governo foi olhada'),
  publicacao_da_empresa: def('publicacao_da_empresa', PRAZO_DA_CONVERSA_MIN, 'dizer que a publicação do Diário é da empresa'),
  publicacao_nao_e: def('publicacao_nao_e', PRAZO_DA_CONVERSA_MIN, 'dizer que a publicação do Diário não é da empresa'),
  guardar_lista_do_bc: def('guardar_lista_do_bc', PRAZO_DO_ARQUIVO_MIN, 'guardar a lista do relatório do Banco Central'),
  guardar_certidao: def('guardar_certidao', PRAZO_DO_ARQUIVO_MIN, 'guardar uma certidão em Vencimentos'),
  certidao_nao_saiu: def('certidao_nao_saiu', PRAZO_DO_ARQUIVO_MIN, 'anotar que uma certidão não saiu'),
};

export type Olhada = { caixa: Caixa; resultado: ResultadoDaOlhada; prazo: string | null; quem: QuemOlha };
export type ParametrosDoGoverno =
  | ({ acao: 'caixa_olhada' } & Olhada)
  | { acao: 'publicacao_da_empresa'; publicacao: string }
  | { acao: 'publicacao_nao_e'; publicacao: string; motivo: string }
  /** As contas que a pessoa disse que não são da empresa; vazia = ela disse que são todas. */
  | { acao: 'guardar_lista_do_bc'; desconhecidas: string[] };

/** O motivo do "não é", com o tamanho da tela. */
const MOTIVO_MIN = 3;
const MOTIVO_MAX = 300;

const QUEM: Record<QuemOlha, string> = { presidente: 'você', contador: 'o contador', advogado: 'o advogado' };
/** "a caixa postal da Receita" · "o relatório do Banco Central". */
export const aCaixa = (c: Caixa): string => `${c === 'banco_central' ? 'o' : 'a'} ${noMeio(fichaDaCaixa(c, 'presidente').nome)}`;
export const quemAbre = (c: Caixa): string => QUEM[quemMaisAbre(c)];

export const TEXTOS_DO_GOVERNO_NO_MISTER = {
  indisponivel: 'As certidões e as caixas do governo não estão ligadas nesta conta.',
  soPresidente: 'Quem cuida das certidões, das caixas do governo e do Diário da Justiça é o presidente.',
  semBotao: 'Pela conexão por QR Code o WhatsApp não tem o botão de anotar. A pessoa anota na tela, em Vencimentos.',
  digaACaixa: 'Diga em caixaDoGoverno de qual caixa a pessoa falou. Se ela não disse, pergunte.',
  pergunteOResultado: 'Falta saber o que tinha na caixa. Pergunte e mande em resultadoDaOlhada: nada (nada novo), abri (tinha mensagem e já foi aberta) ou outro_abre (tinha mensagem e falta outra pessoa abrir).',
  pergunteDoRelatorio: 'Falta saber o que o relatório trouxe. Pergunte se tinha conta ou dívida que a empresa não conhece e mande em resultadoDaOlhada: nada ou estranho.',
  pergunteOPrazo: 'Falta o prazo. Pergunte até que dia a mensagem pede resposta e mande em prazoDaMensagem. Se a pessoa disser que ela não dá prazo, mande mensagemSemPrazo.',
  prazoSoComAberta: 'O prazo só vem com a mensagem aberta (resultadoDaOlhada = abri). Confirme com a pessoa se a mensagem já foi aberta.',
  diaInvalido: 'O dia de prazoDaMensagem não existe. Confirme com a pessoa e mande no formato AAAA-MM-DD.',
  prazoPassou: 'Esse dia já passou. Peça para a pessoa conferir a data na mensagem.',
  quemNaoCabe: (c: Caixa) =>
    c === 'banco_central' ? 'O relatório do Banco Central, só o presidente lê.' : `Nesta caixa, quem olha é o presidente ou ${quemAbre(c)}. Confirme com a pessoa.`,
  respostaDesligada: 'Nos ajustes desta parte, a resposta do contador não conta como "Já olhei". Só vale a olhada do próprio presidente.',
  digaAPublicacao: 'Consulte certidoes_e_caixas com o assunto diario e copie o campo "publicacaoDoDiario" da publicação, como veio. Não mostre esse código à pessoa.',
  naoAcheiAPublicacao: `Essa publicação não está mais esperando resposta. Consulte certidoes_e_caixas de novo; as que já foram respondidas ficam em ${ONDE_FICA_O_DIARIO}.`,
  pecaOMotivo: 'Falta o motivo. Pergunte por que a publicação não é da empresa e mande em motivoDoNaoE, nas palavras da pessoa.',
  motivoSemOrigem: 'O motivo tem de ser o que a pessoa disse nesta conversa. Pergunte a ela e use as palavras dela.',
  digaOBanco: 'Pergunte qual conta ou dívida a pessoa não conhece e mande o nome do banco em contasDesconhecidas. Se são todas da empresa, mande todasReconhecidas.',
  semLista: 'Não tenho nenhum relatório do Banco Central esperando resposta desta pessoa. Peça o PDF do Registrato: eu leio e mostro a lista.',
  naoAcheiOBanco: (quais: string) => `Não achei ${quais} entre as contas e as dívidas novas do relatório. Confirme o nome com a pessoa.`,
  mandeOArquivo: `Por escrito eu não guardo certidão nem anoto que ela não saiu: peça o PDF, ou a foto da tela do órgão. Pela tela também dá, em ${ONDE_FICAM_AS_CERTIDOES}.`,
  emAndamento: 'Esse mesmo pedido já foi confirmado e está em andamento. O resultado chega na conversa.',
} as const;
const T = TEXTOS_DO_GOVERNO_NO_MISTER;

const linha = (v: unknown): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ─── O que a IA pediu ────────────────────────────────────────────────────────────────────────────────────────────────────

type Conferido = { parametros: ParametrosDoGoverno; resumo: string } | { erro: string };

function conferirOlhada(en: Record<string, unknown>): Conferido {
  const caixa = linha(en.caixaDoGoverno) as Caixa;
  if (!CAIXAS.includes(caixa)) return { erro: T.digaACaixa };
  const resultado = linha(en.resultadoDaOlhada) as ResultadoDaOlhada;
  if (!resultadosDe(caixa).includes(resultado)) return { erro: caixa === 'banco_central' ? T.pergunteDoRelatorio : T.pergunteOResultado };
  const prazo = linha(en.prazoDaMensagem) || null;
  if (prazo && resultado !== 'abri') return { erro: T.prazoSoComAberta };
  if (prazo && !ehDia(prazo)) return { erro: T.diaInvalido };
  // Aberta, sem o dia e sem "não dá prazo": a IA ainda não perguntou.
  if (resultado === 'abri' && !prazo && en.mensagemSemPrazo !== true) return { erro: T.pergunteOPrazo };
  const quem = (linha(en.quemOlhou) || 'presidente') as QuemOlha;
  if (quem !== 'presidente' && (caixa === 'banco_central' || quem !== quemMaisAbre(caixa))) return { erro: T.quemNaoCabe(caixa) };
  return { parametros: { acao: 'caixa_olhada', caixa, resultado, prazo, quem }, resumo: `Anotar que ${QUEM[quem]} olhou ${aCaixa(caixa)}.` };
}

/** O formato do pedido (V134: o vazio é "não disse"). O que depende do banco se confere no serviço. */
export function conferirGoverno(acao: AcaoDoGoverno, en: Record<string, unknown>): Conferido {
  switch (acao) {
    case 'caixa_olhada':
      return conferirOlhada(en);
    case 'publicacao_da_empresa':
    case 'publicacao_nao_e': {
      const publicacao = linha(en.publicacaoDoDiario).toLowerCase();
      if (!UUID.test(publicacao)) return { erro: T.digaAPublicacao };
      if (acao === 'publicacao_da_empresa') return { parametros: { acao, publicacao }, resumo: 'Dizer que a publicação é da empresa.' };
      const motivo = daPessoa(en.motivoDoNaoE, MOTIVO_MAX + 1);
      if (motivo.length < MOTIVO_MIN || motivo.length > MOTIVO_MAX) return { erro: T.pecaOMotivo };
      return { parametros: { acao, publicacao, motivo }, resumo: 'Dizer que a publicação não é da empresa.' };
    }
    case 'guardar_lista_do_bc': {
      const ditas = (Array.isArray(en.contasDesconhecidas) ? en.contasDesconhecidas : []).map((b) => deFora(b, 80)).filter((b) => b.length >= 2);
      if (!ditas.length && en.todasReconhecidas !== true) return { erro: T.digaOBanco };
      return { parametros: { acao, desconhecidas: ditas.slice(0, 20) }, resumo: 'Guardar a lista do relatório do Banco Central.' };
    }
    default:
      return { erro: T.mandeOArquivo };
  }
}

const MESES = ['janeiro', 'fevereiro', 'marco', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
export const semAcento = (t: string): string => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
/** A pessoa escreveu este dia: "08/01", "8 de janeiro", "dia 8". Quem disse "sexta" não escreveu, e a mensagem pede para conferir. */
export function disseODia(dia: string, falas: readonly string[]): boolean {
  const [mes, d] = [Number(dia.slice(5, 7)), Number(dia.slice(8, 10))];
  const re = new RegExp(`(?:^|\\D)0?${d}\\s*[/.-]\\s*0?${mes}(?!\\d)|(?:^|\\D)0?${d}\\s+de\\s+${MESES[mes - 1]}|\\bdia\\s+0?${d}(?!\\d)`);
  return falas.some((f) => re.test(semAcento(f)));
}

// ─── O que a mensagem mostra, e a proposta guarda (V125) ─────────────────────────────────────────────────────────────────

export interface PedidoDoGoverno {
  parametros: Record<string, unknown>;
  resumo: string;
  alvo: string;
}
export const pedidoDoGoverno = (alvo: string, titulo: string, linhas: string[], parametros: Record<string, unknown>): PedidoDoGoverno => ({
  alvo,
  resumo: [`${titulo}.`, ...linhas].join('\n'),
  parametros: { ...parametros, titulo, linhas },
});

/** `conferido`: a pessoa escreveu o dia do prazo nesta conversa, ou tocou no botão que o mostra. */
export function prontaAOlhada(o: Olhada, hoje: string, conferido: boolean): PedidoDoGoverno {
  const relatorio = o.caixa === 'banco_central';
  const linhas = relatorio
    ? [o.resultado === 'estranho' ? 'Tem conta ou dívida que a empresa não conhece.' : 'Nenhuma conta nem dívida desconhecida.']
    : o.resultado === 'nada'
      ? ['Não tinha nada novo.']
      : o.resultado === 'outro_abre'
        ? [`Chegou mensagem, e falta ${quemAbre(o.caixa)} abrir.`]
        : o.prazo
          ? [
              `A mensagem foi aberta, e pede resposta até ${diaEscrito(o.prazo, hoje)}.${conferido ? '' : ' Confira esse dia com o que está escrito nela.'}`,
              'Abro uma tarefa com você para esse dia.',
            ]
          : ['A mensagem foi aberta, e ela não dá prazo.'];
  return pedidoDoGoverno(
    `caixa:${o.caixa}`,
    relatorio ? 'Anotar que você leu o relatório do Banco Central' : `Anotar que ${QUEM[o.quem]} olhou ${aCaixa(o.caixa)}`,
    linhas,
    { acao: 'caixa_olhada', caixa: o.caixa, resultado: o.resultado, prazo: o.prazo, quem: o.quem },
  );
}

/** "Tinha e eu abri" ou "Já abriram": falta o dia. Nada se anota antes de a pessoa escrever a data ou tocar em "Sem prazo". */
export const esperaOPrazo = (caixa: Caixa): PedidoDoGoverno =>
  pedidoDoGoverno(`caixa:${caixa}`, `Anotar que a mensagem da ${noMeio(fichaDaCaixa(caixa, 'presidente').nome)} foi aberta`, ['Falta o dia até quando ela pede resposta.'], {
    acao: 'caixa_olhada', caixa, resultado: 'abri', prazo: null, quem: 'presidente', espera: 'prazo',
  });
export const PERGUNTA_DO_PRAZO = 'Até que dia a mensagem pede resposta? Me diga a data, ou toque em "Sem prazo" se ela não dá nenhum. Só anoto depois disso.';

type Publicacao = Pick<PublicacaoNoRetrato, 'id' | 'versao' | 'dia' | 'tribunal' | 'tipo'>;
export const prontaADaEmpresa = (p: Publicacao, hoje: string): PedidoDoGoverno =>
  pedidoDoGoverno(`publicacao:${p.id}`, 'Dizer que a publicação do Diário é da empresa', [`${ondeSaiu(p, hoje)}.`, 'Abro uma tarefa com você. O advogado só recebe se você mandar.'], {
    acao: 'publicacao_da_empresa', publicacao: p.id, versao: p.versao,
  });
export const prontaANaoE = (p: Publicacao, motivo: string, hoje: string): PedidoDoGoverno =>
  pedidoDoGoverno(
    `publicacao:${p.id}`, 'Dizer que a publicação do Diário não é da empresa',
    [`${ondeSaiu(p, hoje)}.`, `Motivo: "${daPessoa(motivo, MOTIVO_MAX)}".`, 'Não pergunto de novo sobre este processo. O nome continua sendo procurado todo dia.'],
    { acao: 'publicacao_nao_e', publicacao: p.id, versao: p.versao, motivo },
  );
/** "Não é": falta o porquê. */
export const esperaOMotivo = (p: Publicacao, hoje: string): PedidoDoGoverno =>
  pedidoDoGoverno(`publicacao:${p.id}`, 'Dizer que a publicação do Diário não é da empresa', [`${ondeSaiu(p, hoje)}.`, 'Falta o motivo.'], {
    acao: 'publicacao_nao_e', publicacao: p.id, versao: p.versao, espera: 'motivo',
  });
export const PERGUNTA_DO_MOTIVO = 'Me diz por quê? Assim não pergunto de novo sobre este processo.';

// ─── As mensagens da proposta ────────────────────────────────────────────────────────────────────────────────────────────

const guardaArquivo = (acao: unknown): boolean => acao === 'guardar_lista_do_bc' || acao === 'guardar_certidao';
const porQuanto = (min: number): string => (min >= 120 ? `${Math.round(min / 60)} horas` : `${min} minutos`);
/** O fim da mensagem com os botões. */
export const perguntaDoGoverno = (acao: AcaoDoGoverno, resumo: string, prazoMin: number): string =>
  `${resumo}\n\n${guardaArquivo(acao) ? 'Guardo' : 'Anoto'} assim? A pergunta vale por ${porQuanto(prazoMin)}.`;
/** O que a IA faz com a resposta de `propor_acao`. */
export const sigaDoGoverno = (acao: AcaoDoGoverno): string =>
  `Mostre o "oQueVouFazer" como veio e diga que os botões chegam logo abaixo. Nada fica ${guardaArquivo(acao) ? 'guardado' : 'anotado'} antes do toque: não diga que ${guardaArquivo(acao) ? 'guardou' : 'anotou'}.`;
export const comecouOGoverno = (acao: AcaoDoGoverno): string => (guardaArquivo(acao) ? 'Guardando agora…' : 'Anotando agora…');

/** O que o cartão de Mister › Para você mostra: só o que ficou gravado na proposta, nunca relido. */
export function apresentacaoDoGoverno(p: { procedimento: string; parametros?: any }): { titulo: string; itens: string[]; detalhe: string | null; valor: null; botao: string } | null {
  const d = p.parametros ?? {};
  if (!ehAcaoDoGoverno(p.procedimento) || !d.titulo || !Array.isArray(d.linhas)) return null;
  return {
    titulo: `${d.titulo}?`,
    itens: d.linhas.map(String),
    detalhe: p.procedimento === 'caixa_olhada' ? 'É só a anotação: eu não entro na caixa nem abro mensagem.' : null,
    valor: null,
    botao: guardaArquivo(p.procedimento) ? 'Guardar' : 'Anotar',
  };
}

/** O "não" de quem recebeu a pergunta. */
export const recusadaNoGoverno = (acao: AcaoDoGoverno): string =>
  acao === 'guardar_certidao'
    ? `Certo, não guardei. Para mudar algum dado, envie o PDF em ${ONDE_FICAM_AS_CERTIDOES}: lá dá para corrigir cada campo.`
    : acao === 'guardar_lista_do_bc'
      ? 'Certo, não guardei a lista.'
      : 'Certo, não anotei nada.';

/** O que vai para a auditoria da empresa, que a gerência também pode ler: sem o que havia na caixa, na lista ou na publicação (CG-12). */
export const NA_AUDITORIA = 'O que foi anotado fica em Vencimentos, só para o presidente.';
/** "A ação falhou no Regem. Confira em …": onde olhar o que ficou. */
export const ondeConferir = (acao: AcaoDoGoverno): string =>
  acao === 'publicacao_da_empresa' || acao === 'publicacao_nao_e' ? ONDE_FICA_O_DIARIO : acao === 'guardar_certidao' || acao === 'certidao_nao_saiu' ? ONDE_FICAM_AS_CERTIDOES : ONDE_FICAM_AS_CAIXAS;

// ─── O que foi feito ─────────────────────────────────────────────────────────────────────────────────────────────────────

/** "1. Entre no e-CAC… O prazo começa…" */
export const passosEscritos = (passos: readonly Passo[]): string => passos.map((p, i) => `${i + 1}. ${p.texto}.${p.detalhe ? ` ${p.detalhe}` : ''}`).join('\n');
/** Uma conta ou dívida que a pessoa não conhece: o que fazer, sem susto. */
export const SE_NAO_CONHECE = `Pode ser conta aberta no nome da empresa sem vocês saberem.\n${passosEscritos(CONTA_DESCONHECIDA)}\n${BC_PROTEGE}`;

/** `r`: o que o serviço da tela devolveu. `hora` só quando a frase é a mensagem inteira: a da proposta já traz a dela. */
export function fraseDaOlhada(o: Olhada, r: { repetido: boolean; lembrete: string | null; faixa: string }, hoje: string, hora: string | null): string {
  if (r.repetido) return 'Isto já estava anotado hoje.';
  const proximo = r.lembrete ? ` O próximo lembrete é ${diaEscrito(r.lembrete, hoje)}, se ninguém olhar antes.` : '';
  const quando = `hoje${hora ? `, ${hora}` : ''}`;
  if (o.caixa === 'banco_central')
    return o.resultado === 'estranho'
      ? `Anotado: relatório lido ${quando}, com conta ou dívida que a empresa não conhece. ${SE_NAO_CONHECE}`
      : `Anotado: relatório lido ${quando}, sem nada desconhecido.${proximo}`;
  if (o.resultado === 'outro_abre') return `Anotado ${quando}: chegou mensagem na ${noMeio(fichaDaCaixa(o.caixa, o.quem).nome)}. ${r.faixa}`;
  if (o.resultado === 'nada') return `${o.quem === 'presidente' ? `Anotado: olhada ${quando}` : `Anotado ${quando}: ${QUEM[o.quem]} olhou`}, nada novo.${proximo}`;
  return o.prazo
    ? `Anotado: mensagem aberta ${quando}. Abri uma tarefa com você, até ${diaEscrito(o.prazo, hoje)}. Quem responde é você ou quem cuida disso: eu não respondo a nenhum órgão.${proximo}`
    : `Anotado: mensagem aberta ${quando}, sem prazo.${proximo}`;
}

export const DIGA_QUE_E_DA_EMPRESA = `Anotado: é da empresa. Abri uma tarefa com você. Para mandar ao advogado, abra a publicação em ${ONDE_FICA_O_DIARIO}.`;
export const fraseDoNaoE = (outras: number): string =>
  `Anotado: não é. O nome continua sendo procurado todo dia: em outro processo com ele, a pergunta volta.${outras > 0 ? ` ${outras === 1 ? 'Foi junto' : 'Foram juntas'} ${plural(outras, 'outra publicação', 'outras publicações')} do mesmo processo.` : ''}`;

/** "Não deu: …": o motivo exato (V131), começando em minúscula e sem o ponto final. */
export function motivoDaRecusaDoGoverno(r: { message?: unknown; code?: unknown }): string {
  if (r.code === 'MUDOU') return 'isso mudou depois da mensagem. Nada foi anotado: me peça de novo e eu mostro como está agora';
  const frase = deFora(String(r.message ?? ''), 260).replace(/[.\s]+$/, '');
  return /^\p{Lu}{2}/u.test(frase) ? frase : frase.charAt(0).toLowerCase() + frase.slice(1);
}
