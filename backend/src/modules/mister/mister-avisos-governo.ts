// OS AVISOS DAS CERTIDÕES, DAS CAIXAS DO GOVERNO E DO DIÁRIO NO MISTER (fase G3 de "Certidões e caixas do governo"; protótipo
// `mockups/regem-certidoes-e-caixas.html`, "No celular") — regras puras: nada aqui lê banco, rede ou relógio.
//
//  • Só ao presidente (CG-12). O texto é fixo, nunca da IA; ela só escolhe a hora, e nenhum é obrigatório (a CG-7 ficou de fora).
//  • Um aviso por certidão, por caixa, por publicação e por tarefa: a chave é a de cada uma. Fecha calado quando a situação muda; o marco
//    novo num aviso aberto é o lembrete.
//  • Nenhum botão abre mensagem do governo, tira certidão ou responde a um órgão: o caminho é o site oficial, no navegador da pessoa.
//  • O que a publicação diz vem de fora. Daqui saem só o dia, o tribunal, o tipo e o nome IGUAL ao da empresa. São dado, nunca ordem.
import { dataNoFuso, somarDias } from '../../common/data';
import { agoraEmSaoPaulo } from '../../common/horario-da-data';
import { segundaDaSemana } from '../../common/regras-escala';
import type { CaixaDeAgora } from '../governo/caixas.leitura';
import { fichaDaCaixa, faixaDaCaixa, quemMaisAbre, type Caixa } from '../governo/caixas.regras';
import { paraAFrase, type Certidao } from '../governo/certidoes.leitura';
import { DIAS_DE_VALIDADE, fraseDoPedido, type TipoDeCertidao } from '../governo/certidoes.regras';
import { nomeDaCertidao } from '../governo/conferencia-da-certidao';
import type { PublicacaoNoRetrato, QuemDepende, RetratoDoGoverno } from '../governo/governo.retrato';
import { expedienteAntes } from '../governo/governo.dias';
import { deFora, diaBr, diaEscrito, faltam, noMeio, plural } from '../governo/governo.textos';
import type { Tarefa } from '../governo/governo-tarefas.service';
import { diasEntre } from '../vencimento-regras/vencimento-regras';
import type { AvisoVisto } from './mister-avisos-fiscal';
import { RESPONDA_NA_TELA } from './mister-avisos-notas-compra';
import type { Situacao } from './mister-avisos.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** As caixas da Receita, do Simples e do Trabalho e o relatório do Banco Central são da contabilidade; a da Justiça e o Diário, do jurídico. */
export const TIPOS_DO_GOVERNO = ['governo_certidao', 'governo_caixa', 'governo_justica'] as const;
export type TipoDoGoverno = (typeof TIPOS_DO_GOVERNO)[number];
export const ehAvisoDoGoverno = (t: unknown): boolean => (TIPOS_DO_GOVERNO as readonly unknown[]).includes(t);
/** CG-12: a gerência não recebe nada daqui. */
export const governoPodeIrA = (a: { tipo: string }, nivel: string): boolean => !ehAvisoDoGoverno(a.tipo) || nivel === 'presidente';

/** Os caminhos da tela, como no menu. */
export const ONDE_FICAM_AS_CERTIDOES = 'Vencimentos › Papéis e prazos';
export const ONDE_FICAM_AS_CAIXAS = 'Vencimentos › Caixas do governo';
export const ONDE_FICA_O_DIARIO = 'Vencimentos › Diário da Justiça';

export type AssuntoDoGoverno = 'certidao' | 'caixa' | 'publicacao' | 'tarefa' | 'perguntou';

// ─── Quando ──────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Aviso novo, e lembrete, só nestas horas. */
const DE = '09:00';
const ATE = '21:00';
/** Quantos novos por dia: quem acabou de começar tem tudo por guardar e por olhar, e não recebe tudo de uma vez. */
const NOVOS_POR_DIA = { certidao: 3, publicacao: 5 };
/** Das que ninguém guardou, e das caixas que ninguém olhou, uma por dia. */
const A_COMECAR_POR_DIA = 1;
/** A certidão que não saiu: o tempo de resolver no órgão antes de perguntar de novo. */
const DIAS_PARA_RESOLVER = 5;
/** Quantos dias com expediente antes do dia combinado sai o lembrete. */
const EXPEDIENTES_ANTES = 3;
/** Do estado e da cidade, sem nenhuma guardada: a conta mais curta. */
const VALIDADE_CURTA = 30;

type Mesa = { r: RetratoDoGoverno; vistos: readonly AvisoVisto[]; hoje: string; naHora: boolean };

const diaDe = (a: AvisoVisto): string => dataNoFuso(new Date(a.abertoEm));
const aberto = (m: Mesa, chave: string): AvisoVisto | undefined => m.vistos.find((a) => a.aberto && a.chave === chave);
/** O aberto fica. O que já saiu hoje, fechou e voltou é o mesmo: não espera a hora nem conta de novo. */
const jaSaiu = (m: Mesa, chave: string): boolean => m.vistos.some((a) => a.chave === chave && (a.aberto || diaDe(a) === m.hoje));
const novosDeHoje = (m: Mesa, serve: (d: Record<string, any>) => boolean): number => m.vistos.filter((a) => diaDe(a) === m.hoje && serve(a.dados)).length;
const maior = (a: string, b: string): string => (a > b ? a : b);
const expedientesAntes = (dia: string): string => Array.from({ length: EXPEDIENTES_ANTES }).reduce<string>((d) => expedienteAntes(d), dia);

const tipoDo = (assunto: AssuntoDoGoverno, caixa: Caixa | null): TipoDoGoverno => {
  if (assunto === 'certidao' || assunto === 'perguntou') return 'governo_certidao';
  return caixa && caixa !== 'justica' ? 'governo_caixa' : 'governo_justica';
};

type Texto = { titulo: string; partes: (string | null | undefined | false)[] };
/** Tudo o que o aviso precisa guardar sai de novo a cada volta: a renovação troca o que estava gravado. */
function situacao(m: Mesa, assunto: AssuntoDoGoverno, chave: string, texto: Texto, dados: Record<string, unknown>): Situacao {
  const marco = dados.marco && !m.naHora ? (aberto(m, chave)?.dados.marco ?? dados.marco) : dados.marco;
  return {
    tenantId: m.r.tenantId, unidadeId: null, tipo: tipoDo(assunto, (dados.caixa as Caixa) ?? null), chave,
    titulo: texto.titulo, detalhe: texto.partes.filter(Boolean).join('\n\n'),
    dados: { assunto, ...dados, ...(marco ? { marco } : {}), semResolvido: true },
  };
}

// ─── As certidões ────────────────────────────────────────────────────────────────────────────────────────────────────────

/** "certidão federal" · "certidão do estado da Loja Norte". */
export const aCertidao = (c: { tipo: TipoDeCertidao; loja: { nome: string } | null }): string =>
  `${nomeDaCertidao(c.tipo)}${c.loja ? ` da ${deFora(c.loja.nome, 40)}` : ''}`;

/** Por que falar dela agora, do mais urgente para o menos. */
const MOMENTOS = ['tirando', 'perto', 'nao_saiu', 'vencida', 'seguro', 'depende', 'falta'] as const;
type Momento = (typeof MOMENTOS)[number];

/** Quem pede primeiro uma certidão que não vai estar valendo no dia. */
const quemEspera = (r: RetratoDoGoverno, c: Certidao): QuemDepende | null =>
  r.dependencias.find((d) => d.itens.some((i) => i.certidaoId === c.id && i.situacao !== 'vale' && i.situacao !== 'andamento')) ?? null;

function momentoDa(c: Certidao, espera: QuemDepende | null): Momento | null {
  const { hoje, documento, pendencia, andamento, conta } = c;
  if (conta.situacao === 'andamento') return null;
  // Quem acabou de dizer que ela não saiu não é perguntado no mesmo dia.
  if (pendencia && pendencia.dia >= hoje) return null;
  // Até a data que a pessoa deu, ninguém cobra, mesmo com a pendência aberta.
  if (andamento) return andamento.ate < hoje ? 'tirando' : null;
  if (espera && hoje >= expedientesAntes(espera.ate)) return 'perto';
  // Tirada cedo demais, a nova também venceria antes do dia: só se fala quando já adianta tirar.
  const vale = DIAS_DE_VALIDADE[c.tipo] ?? (documento ? diasEntre(documento.emitidaEm, documento.valeAte) : VALIDADE_CURTA);
  const adianta = !!espera && hoje >= maior(somarDias(espera.marcadaEm, 1), somarDias(espera.ate, -vale));
  if (pendencia) return adianta || diasEntre(pendencia.dia, hoje) >= DIAS_PARA_RESOLVER ? 'nao_saiu' : null;
  if (conta.situacao === 'vencido') return 'vencida';
  if (conta.situacao === 'faltando') return adianta ? 'depende' : 'falta';
  if (conta.diaSeguro && conta.diaSeguro <= hoje && conta.situacao !== 'pedir') return 'seguro';
  return adianta ? 'depende' : null;
}

const TITULO_DA_CERTIDAO: Record<Momento, (qual: string, c: Certidao, espera: QuemDepende | null) => string> = {
  tirando: (qual) => `A ${qual} ainda não chegou`,
  nao_saiu: (qual) => `A ${qual} ainda não saiu`,
  vencida: (qual) => `A ${qual} venceu`,
  seguro: (qual, c) => `A ${qual} vence ${diaEscrito(c.documento!.valeAte, c.hoje)}`,
  perto: (qual, _, espera) => `Vão pedir a ${qual} valendo em ${diaBr(espera!.ate)}`,
  depende: (qual, _, espera) => `Vão pedir a ${qual} valendo em ${diaBr(espera!.ate)}`,
  falta: (qual) => `Falta guardar a ${qual}`,
};

function textoDaCertidao(m: Mesa, c: Certidao, momento: Momento, espera: QuemDepende | null): Texto {
  const { hoje, documento, andamento, conta } = c;
  const estado = c.pendencia
    ? fraseDoPedido(paraAFrase(c, false), hoje)
    : documento
      ? `${documento.valeAte < hoje ? 'Venceu' : 'Vence'} ${diaEscrito(documento.valeAte, hoje)}.`
      : 'Ninguém guardou ainda.';
  const seguro =
    !c.pendencia && documento && documento.valeAte >= hoje && conta.diaSeguro && conta.diaSeguro <= hoje
      ? ` ${conta.diaSeguro === hoje ? 'Hoje é o último dia seguro' : `O último dia seguro foi ${diaEscrito(conta.diaSeguro, hoje)}`}, com a folga de ${conta.folgaDias} dias.`
      : '';
  return {
    titulo: TITULO_DA_CERTIDAO[momento](aCertidao(c), c, espera),
    partes: [
      momento === 'tirando' && `Você disse que tirava até ${diaEscrito(andamento!.ate, hoje)}, e o PDF não chegou.`,
      `${estado}${seguro}`,
      espera && `${deFora(espera.nome, 80)}: pedem ela valendo em ${diaEscrito(espera.ate, hoje)}, então vai precisar de uma nova.`,
      // A do FGTS é da empresa toda: a pendência de uma loja segura a de todas.
      momento === 'nao_saiu' && c.tipo === 'fgts' && 'A do FGTS é da empresa toda: a pendência de uma loja segura a de todas.',
      momento === 'nao_saiu' ? (m.r.contador ? 'Já acertaram? Posso deixar pronta a pergunta para o contador.' : 'Já acertaram?') : 'Te mando o caminho? Se já tem o PDF, me mande por aqui.',
    ],
  };
}

const DIA_DO_MARCO: Record<Momento, (c: Certidao, espera: QuemDepende | null) => string> = {
  tirando: (c) => c.andamento!.ate,
  nao_saiu: (c) => c.pendencia!.dia,
  vencida: (c) => c.documento!.valeAte,
  seguro: (c) => c.documento!.valeAte,
  perto: (_, espera) => espera!.ate,
  depende: (_, espera) => espera!.ate,
  falta: () => '',
};

function dasCertidoes(m: Mesa): Situacao[] {
  const pedem = m.r.certidoes
    .flatMap((c) => {
      const espera = quemEspera(m.r, c);
      const momento = momentoDa(c, espera);
      return momento ? [{ c, espera, momento, dia: espera?.ate ?? c.documento?.valeAte ?? '9' }] : [];
    })
    .sort((a, b) => MOMENTOS.indexOf(a.momento) - MOMENTOS.indexOf(b.momento) || (a.dia < b.dia ? -1 : a.dia > b.dia ? 1 : 0));
  let cabem = NOVOS_POR_DIA.certidao - novosDeHoje(m, (d) => d.assunto === 'certidao');
  let aComecar = A_COMECAR_POR_DIA - novosDeHoje(m, (d) => d.assunto === 'certidao' && d.aComecar);
  return pedem.flatMap(({ c, espera, momento }) => {
    const chave = `certidao:${c.id}`;
    const falta = momento === 'falta';
    if (!jaSaiu(m, chave)) {
      if (!m.naHora || cabem <= 0 || (falta && aComecar <= 0)) return [];
      cabem -= 1;
      if (falta) aComecar -= 1;
    }
    return [
      situacao(m, 'certidao', chave, textoDaCertidao(m, c, momento, espera), {
        certidao: c.id, momento, contador: !!m.r.contador, ...(falta ? { aComecar: true } : {}),
        marco: `${momento}:${DIA_DO_MARCO[momento](c, espera)}`,
        prazo: espera?.ate ?? (c.documento && c.documento.valeAte >= c.hoje ? c.documento.valeAte : null),
      }),
    ];
  });
}

// ─── As caixas ───────────────────────────────────────────────────────────────────────────────────────────────────────────

/** O que a lei diz da mensagem que tivesse chegado logo depois da última olhada. */
export function piorCasoEscrito(c: CaixaDeAgora, hoje: string): string {
  const { piorCaso, diaSeguro } = c.conta;
  if (!piorCaso || !c.ultima) return '';
  const chegada = `logo depois de ${diaBr(c.ultima.dia)}`;
  const ate = diaEscrito(piorCaso, hoje);
  const seguro = diaSeguro! < hoje ? `O último dia seguro foi ${diaEscrito(diaSeguro!, hoje)}.` : diaSeguro === hoje ? 'Hoje é o último dia seguro.' : `O último dia seguro é ${diaEscrito(diaSeguro!, hoje)}.`;
  const passou = piorCaso < hoje;
  if (c.caixa === 'justica')
    return `Uma citação que tivesse chegado ${chegada} ${passou ? 'teria' : 'tem'} até ${ate}, para ser confirmada. Sem confirmar, a multa pode chegar a 5% do valor da causa. ${seguro}`;
  return `Uma mensagem que tivesse chegado ${chegada} ${passou ? 'já valeu' : 'vale'} como lida ${ate}, e o prazo ${passou ? 'corre' : 'começa a correr'}. ${seguro}`;
}

function textoDaCaixa(m: Mesa, c: CaixaDeAgora): Texto {
  const outro = quemMaisAbre(c.caixa) === 'advogado' ? 'o advogado' : 'o contador';
  if (c.caixa === 'banco_central')
    return {
      titulo: 'Está na hora do relatório do Banco Central',
      partes: [
        `${c.ultima ? `O último que você marcou foi em ${diaBr(c.ultima.dia)}.` : 'Ninguém marcou ainda que leu.'} É grátis e mostra as contas, as dívidas e as chaves Pix no nome da empresa. ` +
          'Quem entra é você, com o gov.br prata ou ouro: eu não entro.',
        'Te mando o caminho? Se já tem o PDF, me mande por aqui.',
      ],
    };
  const nome = noMeio(fichaDaCaixa(c.caixa, c.quem).nome);
  if (c.conta.situacao === 'chegou')
    return { titulo: `Falta ${outro} abrir a mensagem da ${nome}`, partes: [faixaDaCaixa(c.caixa, c.conta, c.ultima?.dia ?? null, outro, m.hoje).texto, 'Eu não abro. Já abriram?'] };
  return {
    titulo: c.ultima ? `Faz ${plural(diasEntre(c.ultima.dia, m.hoje), 'dia', 'dias')} que ninguém marca que olhou a ${nome}` : `Ninguém marcou ainda que olhou a ${nome}`,
    partes: [
      'Eu não vejo dentro dela: só sei pelo "Já olhei".',
      c.ultima ? piorCasoEscrito(c, m.hoje) : 'Sem isso, não dá para contar até quando uma mensagem valeria como não lida.',
    ],
  };
}

/** A sem Domicílio Judicial (a empresa dispensada do cadastro) não tem caixa para olhar. */
const temACaixa = (r: RetratoDoGoverno, caixa: Caixa): boolean => caixa !== 'justica' || r.domicilio !== 'nao_tem';

function dasCaixas(m: Mesa): Situacao[] {
  let aComecar = A_COMECAR_POR_DIA - novosDeHoje(m, (d) => d.assunto === 'caixa' && d.aComecar);
  // A do Trabalho é a de toda segunda, no lugar do lembrete semanal que já existia (`det_semanal`): na segunda ela vem primeiro, e a que
  // continua sem resposta é lembrada na segunda seguinte.
  const semana = segundaDaSemana(m.hoje);
  const doTrabalho = (c: CaixaDeAgora) => c.caixa === 'trabalho';
  const caixas = semana === m.hoje ? [...m.r.caixas].sort((a, b) => Number(doTrabalho(b)) - Number(doTrabalho(a))) : m.r.caixas;
  return caixas.flatMap((c) => {
    if (!temACaixa(m.r, c.caixa) || !['pede', 'chegou'].includes(c.conta.situacao)) return [];
    // Quem acabou de dizer que falta outro abrir não é perguntado no mesmo dia.
    if (c.conta.situacao === 'chegou' && c.ultima!.dia >= m.hoje) return [];
    // Cada olhada começa outra espera, e outro aviso.
    const chave = `caixa:${c.caixa}:${c.ultima?.dia ?? 'nunca'}`;
    if (!jaSaiu(m, chave)) {
      if (!m.naHora || (!c.ultima && aComecar <= 0)) return [];
      if (!c.ultima) aComecar -= 1;
    }
    return [
      situacao(m, 'caixa', chave, textoDaCaixa(m, c), {
        caixa: c.caixa, momento: c.conta.situacao, olha: c.quem, ...(c.ultima ? {} : { aComecar: true }),
        marco: `${c.conta.diaSeguroChegou ? 'seguro' : 'lembrar'}${doTrabalho(c) ? `:${semana}` : ''}`, prazo: c.conta.diaSeguro,
      }),
    ];
  });
}

// ─── O Diário ────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** "Edital, TRT2, de quarta, 23/12": o tipo vem de fora, e vai como está escrito. */
export const ondeSaiu = (p: Pick<PublicacaoNoRetrato, 'tipo' | 'tribunal' | 'dia'>, hoje: string): string =>
  `${[p.tipo, p.tribunal].filter(Boolean).join(', ')}, de ${diaEscrito(p.dia, hoje)}`;

function doDiario(m: Mesa): Situacao[] {
  let cabem = NOVOS_POR_DIA.publicacao - novosDeHoje(m, (d) => d.assunto === 'publicacao');
  return m.r.publicacoes.flatMap((p) => {
    const chave = `diario:${p.id}`;
    if (!jaSaiu(m, chave)) {
      if (!m.naHora || cabem <= 0) return [];
      cabem -= 1;
    }
    const titulo = p.conhecida
      ? 'Saiu outra publicação do processo que você disse ser da empresa'
      : `Achei no Diário da Justiça ${p.nome ? 'o nome da empresa' : 'um nome parecido com o da empresa'}`;
    return [
      situacao(m, 'publicacao', chave, {
        titulo,
        partes: [
          `${ondeSaiu(p, m.hoje)}. ${p.nome ? `O nome é "${p.nome}", igual ao que você mandou procurar.` : 'O nome e o trecho estão na tela.'}`,
          `${p.conhecida ? 'Abro uma tarefa para esta também?' : 'É a sua empresa? Só você sabe. Se for, abro uma tarefa com você.'}`,
        ],
      }, { publicacao: p.id }),
    ];
  });
}

// ─── As tarefas com prazo ────────────────────────────────────────────────────────────────────────────────────────────────

function doPrazo(m: Mesa, t: Tarefa): Situacao[] {
  const { prazo } = t;
  const chave = `prazo:${t.id}`;
  if (!prazo || m.hoje < expedientesAntes(prazo) || (!m.naHora && !jaSaiu(m, chave))) return [];
  const quando = prazo === m.hoje ? 'o prazo é hoje' : prazo < m.hoje ? `o prazo foi ${diaEscrito(prazo, m.hoje)}` : `o prazo é ${diaEscrito(prazo, m.hoje)}, ${faltam(prazo, m.hoje)}`;
  return [
    situacao(m, 'tarefa', chave, {
      titulo: `${deFora(t.titulo, 120)}: ${quando}`,
      partes: ['O prazo é o que você anotou. Quem responde é você ou quem cuida disso: eu não respondo a nenhum órgão.', 'Já cuidou?'],
    }, {
      tarefa: t.id, caixa: t.caixa, publicacao: t.origem === 'publicacao' ? t.origemId : null, prazo, marco: prazo === m.hoje ? 'hoje' : prazo < m.hoje ? 'passou' : 'antes',
    }),
  ];
}

// ─── Quem perguntou ──────────────────────────────────────────────────────────────────────────────────────────────────────

/** A marca da gerência que pediu uma certidão e pediu para avisar (`mister-governo.service.ts`): um aviso já fechado, com quem e de que loja. */
export const MARCA_DE_QUEM_PEDIU = 'pediu';

/** O presidente fica sabendo no dia e no seguinte. */
function deQuemPediu(m: Mesa): Situacao[] {
  return m.vistos
    .filter((a) => a.dados.assunto === MARCA_DE_QUEM_PEDIU && diaDe(a) >= somarDias(m.hoje, -1))
    .flatMap((a) => {
      const chave = `perguntou:${a.dados.pessoa}:${a.dados.tipo ?? 'uma'}:${diaDe(a)}`;
      if (!m.naHora && !aberto(m, chave)) return [];
      const quem = `${a.dados.quem ? deFora(a.dados.quem, 40) : 'A gerência'}${a.dados.loja ? `, da ${deFora(a.dados.loja, 40)},` : ''}`;
      const qual = a.dados.tipo ? `a ${nomeDaCertidao(a.dados.tipo as TipoDeCertidao)}` : 'uma certidão da empresa';
      return [
        situacao(m, 'perguntou', chave, {
          titulo: `${quem} pediu ${qual}`,
          partes: [`Eu disse que as certidões ficam com você, e não mostrei. Se quiser que ela apareça para a gerência, abra a certidão em ${ONDE_FICAM_AS_CERTIDOES} e libere.`],
        }, { certidao: a.dados.certidao ?? null }),
      ];
    });
}

/** Tudo o que esta parte tem a avisar agora, da empresa deste retrato. O aviso aberto que não sair daqui fecha. */
export function situacoesDoGoverno(r: RetratoDoGoverno, vistos: readonly AvisoVisto[], agora: Date): Situacao[] {
  const { dia: hoje, hhmm } = agoraEmSaoPaulo(agora);
  const m: Mesa = { r, vistos, hoje, naHora: hhmm >= DE && hhmm < ATE };
  return [...r.tarefas.flatMap((t) => doPrazo(m, t)), ...dasCertidoes(m), ...dasCaixas(m), ...doDiario(m), ...deQuemPediu(m)];
}

// ─── Os botões ───────────────────────────────────────────────────────────────────────────────────────────────────────────

export const PREFIXO_DO_GOVERNO = 'gov:';
const ACOES = ['caminho', 'olhei', 'nada', 'abri', 'outro', 'li', 'estranho', 'contador', 'minha', 'naoe', 'feita', 'ver', 'depois', 'avisar', 'naoprecisa', 'nossas', 'desconheco'] as const;
export type AcaoDoBotaoDoGoverno = (typeof ACOES)[number];
type Botao = { id: string; titulo: string };
const BOTAO = new RegExp(`^${PREFIXO_DO_GOVERNO}(${ACOES.join('|')}):([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$`, 'i');

/** `alvo`: o aviso; em "Avisar o presidente" e "Não precisa", a certidão que a gerência pediu; em "É nossa" e "Não conheço", a proposta da lista. */
export function lerBotaoDoGoverno(id: string): { acao: AcaoDoBotaoDoGoverno; alvo: string } | null {
  const m = BOTAO.exec(id);
  return m ? { acao: m[1].toLowerCase() as AcaoDoBotaoDoGoverno, alvo: m[2].toLowerCase() } : null;
}
export const botaoDoGoverno = (acao: AcaoDoBotaoDoGoverno, alvo: string, titulo: string): Botao => ({ id: `${PREFIXO_DO_GOVERNO}${acao}:${alvo}`, titulo });

/** Até três por aviso, de até 20 letras. */
export function botoesDoGoverno(a: { id: string; tipo: string; dados?: any }, nivel: string): Botao[] {
  if (!ehAvisoDoGoverno(a.tipo) || !governoPodeIrA(a, nivel)) return [];
  const d = (a.dados ?? {}) as Record<string, any>;
  const botao = (acao: AcaoDoBotaoDoGoverno, titulo: string) => botaoDoGoverno(acao, a.id, titulo);
  const depois = botao('depois', 'Agora não');
  const ver = botao('ver', 'Ver na tela');
  switch (d.assunto as AssuntoDoGoverno) {
    case 'certidao':
      return [d.momento === 'nao_saiu' && d.contador ? botao('contador', 'Pedir ao contador') : botao('caminho', 'Ver o caminho'), ver, depois];
    case 'caixa':
      if (d.caixa === 'banco_central') return [botao('caminho', 'Ver o caminho'), botao('olhei', 'Já li'), depois];
      if (d.momento === 'chegou') return [botao('abri', 'Já abriram'), botao('contador', d.caixa === 'justica' ? 'Pedir ao advogado' : 'Pedir ao contador'), depois];
      return [botao('olhei', 'Já olhei'), d.olha === 'contador' ? botao('contador', 'Pedir ao contador') : botao('caminho', 'Ver o caminho'), depois];
    case 'publicacao':
      return [botao('minha', 'É a minha'), botao('naoe', 'Não é'), ver];
    case 'tarefa':
      return [botao('feita', 'Já cuidei'), ver, depois];
    default:
      return [ver];
  }
}

/** "Agora não" é da conversa: em Mister › Para você, a tela já tem o dela. */
export const soDaConversaNoGoverno = (id: string): boolean => id.startsWith(`${PREFIXO_DO_GOVERNO}depois:`);

/** "Se ninguém responder: …", no cartão de Mister › Para você: o que acontece de verdade se ninguém fizer nada. */
export function semRespostaNoGoverno(a: { tipo: string; dados?: any }): string | null {
  if (!ehAvisoDoGoverno(a.tipo)) return null;
  switch (a.dados?.assunto as AssuntoDoGoverno) {
    case 'certidao':
      return a.dados.momento === 'falta' ? 'a certidão continua faltando' : 'a certidão fica como está, e eu não tiro outra sozinho';
    case 'caixa':
      return a.dados.caixa === 'banco_central' ? 'nada muda: o relatório é só uma consulta' : 'eu não abro a caixa, e uma mensagem que esteja lá segue com o prazo dela';
    case 'publicacao':
      return 'continua perguntando, e nenhuma tarefa é aberta';
    case 'tarefa':
      return 'a tarefa continua aberta, e eu não respondo no seu lugar';
    default:
      return 'quem pediu só sabe que a certidão fica com você';
  }
}
/**
 * O lembrete semanal da caixa do Trabalho (`det_semanal`), em Mister › Avisos e relatórios: com a frente ligada, a tela diz por onde ele
 * passa a sair, para ninguém esperar os dois.
 */
export const comACaixaDoTrabalho = <T extends { tipo: string; descricao: string }>(t: T, ligado: boolean): T =>
  ligado && t.tipo === 'det_semanal'
    ? { ...t, descricao: `${t.descricao} Com "Caixas do governo e relatório do Banco Central" ligado, ele sai por lá: um lembrete só.` }
    : t;

/** O dia até quando responder faz diferença. */
export const prazoDoGoverno = (a: { tipo: string; dados?: any }): unknown => (ehAvisoDoGoverno(a.tipo) ? a.dados?.prazo : null);

/** Onde a tela abre o assunto do aviso. */
export function rotaDoGoverno(d: Record<string, any> | null | undefined): string {
  if (d?.publicacao) return `/vencimentos?parte=diario&abrir=${d.publicacao}`;
  if (d?.caixa) return `/vencimentos?parte=caixas&abrir=${d.caixa}`;
  return d?.certidao ? `/vencimentos?certidao=${d.certidao}` : '/vencimentos';
}

/** "Agora não": quando o Mister volta a falar deste aviso, no fuso da operação. O que tem dia marcado volta antes. */
export function quandoVoltarNoGoverno(d: Record<string, any> | null | undefined, hoje: string): { dia: string; hhmm: string } {
  const em = (dias: number) => ({ dia: somarDias(hoje, dias), hhmm: '09:30' });
  if (d?.assunto === 'tarefa' || d?.momento === 'perto' || d?.caixa === 'justica') return em(1);
  return em(d?.aComecar || d?.caixa === 'banco_central' ? 7 : 3);
}

/** Pela conexão por QR Code o botão vira um número, e "1" chegaria sem dizer de que aviso é: o aviso vai sem botão, com o lugar de responder. */
export function governoPelaConexao<B extends { id: string }>(a: { tipo: string }, m: { texto: string; botoes: B[] }, semJanela: boolean): { texto: string; botoes: B[] } {
  if (!semJanela || !ehAvisoDoGoverno(a.tipo) || !m.botoes.length) return m;
  return { texto: `${m.texto}\n\n${RESPONDA_NA_TELA}`, botoes: [] };
}
