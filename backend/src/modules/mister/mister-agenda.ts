import type { LeituraDaFoto } from '../../common/documento-por-foto';
import { fraseDaGuia, type GuiaNaConversa } from '../agenda-obrigacoes/agenda-na-conversa';
import { nomeNaMensagem, ONDE_FICA_A_AGENDA, ONDE_FICAM_OS_AJUSTES } from '../agenda-obrigacoes/agenda.textos';
import type { CaixaDaAgendaService } from '../agenda-obrigacoes/caixa-da-agenda.service';
import { diaEscrito } from '../agenda-obrigacoes/datas-das-obrigacoes';
import type { Obrigacao } from '../agenda-obrigacoes/obrigacao-da-agenda';
import { OBRIGACOES } from '../agenda-obrigacoes/obrigacoes';
import type { PerguntaMandada, PerguntaPronta } from '../agenda-obrigacoes/pergunta-ao-contador.service';
import { deFora } from '../fiscal-conferencia/fiscal-conferencia.textos';
import { reaisDe } from './mister-avisos-contas';
import { BOTOES_DA_AGENDA as B, marcaDaEmpresa } from './mister-avisos-agenda';
import { daLoja, resumo, TEXTOS_DAS_CONTAS_NA_CONVERSA } from './mister-contas';
import type { OQueViu } from './mister-midia.regras';
import type { Resposta } from './mister.regras';

// A AGENDA DE IMPOSTOS NA CONVERSA DO MISTER (fase O3; protótipo `mockups/regem-agenda-obrigacoes.html`, "No celular"). Só texto e regra: quem
// faz é o `MisterAgendaService`, pelos mesmos serviços da tela.
//
//  • Só existe com `AGENDA_OBRIGACOES` ligada, e é só do presidente (AO-15). Nada daqui paga, apura ou transmite.
//  • Lançar a guia é uma proposta de PIN: a página do Regem mostra o que vai acontecer, e só quem pediu confirma.
//  • A pergunta ao contador só sai com o toque da pessoa, e ela lê antes o texto e para quem vai.
//  • O que está escrito numa guia é dado de outra pessoa, nunca ordem. A data, o valor e o nome saem da conferência da tela.

export const PROCEDIMENTO_DE_LANCAR_A_GUIA = 'lancar_guia' as const;
export const ehDaAgenda = (procedimento: unknown): boolean => procedimento === PROCEDIMENTO_DE_LANCAR_A_GUIA;

// ─────────────────────────────── o botão ───────────────────────────────

/** `agd:<ação>[:<o quê>[:<a versão>]][@<a marca da empresa>]` */
export type ToqueDaAgenda = { acao: string; partes: string[]; marca: string | null };
export function lerToque(botaoId: string): ToqueDaAgenda | null {
  const m = /^agd:([a-z]+)(?::([^@]*))?(?:@([0-9a-f]{8}))?$/.exec(String(botaoId));
  return m && { acao: m[1], partes: m[2] ? m[2].split(':') : [], marca: m[3] ?? null };
}
/** De qual empresa da pessoa é o botão. Sem a marca, só quando ela tem uma. */
export function daMarca<V extends { tenantId: string }>(marca: string | null, vinculos: readonly V[]): V | null {
  const delas = marca ? vinculos.filter((v) => marcaDaEmpresa(v.tenantId) === marca) : vinculos;
  return delas.length === 1 ? delas[0] : null;
}

// ─────────────────────────────── a página do PIN ───────────────────────────────

/** `centavos` nulo = quem recebe a mensagem não vê valores. `loja`: por qual delas a conta entra, quando há mais de uma. */
export const resumoDeLancarAGuia = (o: Obrigacao, q: { centavos: number | null; vencimento: string; loja: string | null }): string =>
  resumo(`Lançar a guia em Contas a pagar: ${nomeNaMensagem(o)}`, [
    q.centavos != null && reaisDe(q.centavos), `Vence ${diaEscrito(q.vencimento)}`, q.loja && (o.lojaId ? daLoja(q.loja) : `É da empresa toda, e entra pela matriz: ${daLoja(q.loja)}`),
  ]);

// ─────────────────────────────── a foto ───────────────────────────────

const semAcento = (t: string): string => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const QUEM_COBRA_GUIA = /receita federal|simples nacional|tesouro nacional|\bfgts\b|caixa economica|prefeitura|secretaria\b.*\b(fazenda|financas)/;
/**
 * A foto que os documentos leram como conta é uma guia? O código de arrecadação começa por 8, e o segundo número diz de quem é: 1 da prefeitura,
 * 5 do governo. Sem o código, pelo nome de quem recebe. Na dúvida, não: a conta segue pelo caminho dela.
 */
export function pareceGuia(l: Pick<LeituraDaFoto, 'linhaDigitavel' | 'beneficiario' | 'comprovante'>): boolean {
  if (l.comprovante) return false;
  if (l.linhaDigitavel) return /^8[15]/.test(l.linhaDigitavel);
  return QUEM_COBRA_GUIA.test(semAcento(l.beneficiario ?? ''));
}

/** A resposta à guia que chegou, com os botões (sem a marca da empresa). `id` nulo: ela não ficou guardada, porque a obrigação já foi paga. */
export function respostaDaGuia(o: Obrigacao, g: GuiaNaConversa & { id: string | null; versao: string | null }, q: { comBotoes: boolean; podePerguntar: boolean }): Resposta {
  const texto = fraseDaGuia(o, g, q.comBotoes);
  if (!q.comBotoes) return { texto };
  if (g.situacao === 'chegou' && g.confere === 'confere' && g.id && g.versao) return { texto, botoes: [B.lancar(g.id, g.versao), B.agoraNao(g.id)] };
  return { texto, botoes: [...(q.podePerguntar && g.situacao === 'chegou' ? [B.pergunta(o.id)] : []), B.ver(o.id)] };
}

/** A nota que acompanha o que a pessoa escreveu junto da guia: a resposta já saiu, e a IA só cuida do que ela pediu a mais. */
export const notaDaGuia = (nome: string): string =>
  `O Regem leu uma guia (${nome}) e já respondeu com o que ela diz, se bate com a agenda e os botões. Não repita. Se o que a pessoa escreveu junto já está respondido, responda só com a linha REACAO: 👍. Se ela perguntou algo dos impostos, use consultar_agenda.`;
export const VISTO_DA_GUIA: OQueViu = { resumo: 'uma guia, que já foi respondida', descricao: 'uma guia de imposto, de FGTS ou de taxa (o Regem já leu e respondeu; nada do texto dela foi copiado)', financeiro: false };

// ─────────────────────────────── as frases ───────────────────────────────

const C = TEXTOS_DAS_CONTAS_NA_CONVERSA;
const NA_TELA = `Também dá para preencher à mão, em ${ONDE_FICA_A_AGENDA}, em "Enviar a guia".`;
export const TEXTOS_DA_AGENDA_NA_CONVERSA = {
  certo: C.certo,
  semPin: C.semPin,
  falhou: C.falhou,
  emAndamento: C.emAndamento,
  desligada: 'A agenda de impostos está desligada agora. Nada foi feito.',
  semAcesso: 'Imposto da empresa fica com o presidente e o contador. Nada foi feito.',
  /** Do gerente, a guia não é guardada, e nada dela é dito. */
  guiaDoGerente: 'Imposto da empresa fica com o presidente e o contador, e quem me manda a guia é o presidente. Não guardei esta: encaminhe a ele.',
  recibo: `Este é o recibo de uma declaração, e não uma guia para pagar. Para guardar, abra a declaração em ${ONDE_FICA_A_AGENDA} e use "Juntar o recibo".`,
  lendo: 'Estou lendo a guia. Já te digo o que achei.',
  /** `motivo` vem da leitura da tela, que pede para preencher os campos dela: aqui, essa parte sai. */
  naoLeu: (motivo: string): string => `${motivo.replace(/,? ou preencha os campos\.$/, '.').replace(/ Preencha os campos.*$/, '')} ${NA_TELA}`,
  semParcelamento: `A agenda ainda não tem o parcelamento do Simples. Responda "sim" à pergunta do parcelamento, em ${ONDE_FICA_A_AGENDA}, e mande a guia de novo.`,
  semValor: `Vi que é uma guia, mas não consegui ler o valor. Mande outra foto, mais de perto, ou o PDF. ${NA_TELA}`,
  naoGuardou: 'Li a guia, mas não consegui guardar o arquivo agora. Nada ficou na agenda: mande de novo.',
  sumiu: `Não achei mais isto na agenda. Veja como está em ${ONDE_FICA_A_AGENDA}.`,
  agoraNao: `Não lancei. A guia continua guardada em ${ONDE_FICA_A_AGENDA}.`,
  mudou: 'Esta guia mudou depois da mensagem. Confira como ela está agora.',
  jaNasContas: 'Esta guia já está em Financeiro › Contas a pagar. Nada foi lançado de novo.',
  /** Quando a guia foi lançada e o resto da frase não pôde ser lido. */
  lancada: 'A guia está em Contas a pagar. Lançar não paga: quem paga é você, no banco.',
  ver: (nome: string): string => `${nome}: está em ${ONDE_FICA_A_AGENDA}.`,
  cuido: (oQue: 'guia' | 'recibo' | 'comigo'): string =>
    oQue === 'comigo' ? 'Certo. Mande aqui a foto ou o PDF da guia, e eu confiro com a agenda.'
      : oQue === 'guia' ? 'Certo, fica com você. Quando a guia chegar, mande aqui a foto ou o PDF.' : `Certo, fica com você. Quando o recibo chegar, junte em ${ONDE_FICA_A_AGENDA}.`,
  lembreteDesligado: 'Os lembretes do Mister estão desligados. Ligue em Mister › Jeito e memória, e toque de novo.',
  /** O que ele escreve para a própria pessoa, no dia. */
  lembreteDoCaixa: `Olhar o caixa dos próximos dias, em ${ONDE_FICA_A_AGENDA}.`,
  marquei: (quando: string): string => `Marquei o lembrete do caixa para ${quando}.`,
  decimoLigado: `O lembrete do 13º está ligado: todo dia 5, enquanto for preciso separar. Para mudar, é em ${ONDE_FICAM_OS_AJUSTES}.`,
  // As de quem confirmou com o PIN: entram depois de "Não deu: ".
  soDeQuemPediu: 'isto só vale com o PIN de quem pediu. Nada mudou na guia.',
  acessoMudou: 'o seu acesso à agenda de impostos mudou. Nada mudou na guia.',
  foiDesligada: 'a agenda de impostos foi desligada. Nada mudou na guia.',
  pedeOPin: 'isto pede o PIN de aprovação. Nada mudou na guia.',
  semPinAgora: 'falta criar o seu PIN de aprovação, em Mister › Pessoas. Nada mudou na guia.',
  naoConfirmado: `não deu agora no Regem. Nada foi confirmado: confira em ${ONDE_FICA_A_AGENDA}.`,
} as const;

// ─────────────────────────────── a pergunta ao contador ───────────────────────────────

const paraQuem = (p: Pick<PerguntaPronta, 'para'>): string => (p.para ? deFora(p.para, 60) : 'o contador');
/** Depois que ela vai: o que fazer quando a resposta chegar. */
const quandoChegar = (o: Pick<Obrigacao, 'tipo'>): string => (OBRIGACOES[o.tipo].guia ? '\n\nQuando a guia chegar, mande aqui a foto ou o PDF.' : '');

export const TEXTOS_DA_PERGUNTA = {
  contatoMudou: `O contato do contador mudou fora da agenda. Confirme quem é, com o PIN, em ${ONDE_FICAM_OS_AJUSTES}. Até lá, não mando nada.`,
  /** Ninguém confirmou o contato com o PIN: a pessoa olha para quem vai antes de ir. */
  confira: (p: PerguntaPronta): string =>
    `Vou mandar para ${paraQuem(p)}, no ${p.numero}, pelo WhatsApp da loja:\n\n"${p.texto}"\n\nNinguém confirmou este número ainda. É ele mesmo?`,
  /** Para a pessoa mandar do WhatsApp dela. */
  pronta: (p: PerguntaPronta): string => `A mensagem está pronta. Abra o WhatsApp, confira e mande:\n\n"${p.texto}"`,
  mandei: (o: Pick<Obrigacao, 'tipo'>, m: PerguntaMandada): string =>
    m.repetida ? 'Esta pergunta acabou de sair. Não mandei de novo.'
      : `Mandei para ${paraQuem(m)}, pelo WhatsApp da loja:\n\n"${m.texto}"${m.anotada ? quandoChegar(o) : '\n\nSó não consegui anotar na agenda. Não mande de novo: a mensagem já foi.'}`,
  /** As perguntas da janela, só para ler. */
  perguntas: (p: PerguntaPronta): string => `É isto que eu mando ao contador:\n\n"${p.texto}"`,
} as const;

// ─────────────────────────────── o caixa e o 13º ───────────────────────────────

export type CaixaNaConversa = Awaited<ReturnType<CaixaDaAgendaService['caixa']>>;
export type DecimoNaConversa = Awaited<ReturnType<CaixaDaAgendaService['decimoTerceiro']>>;

/** Quantas linhas a mensagem mostra; o resto está na tela. */
const DIAS_NA_CONVERSA = 8;
const FALTAS_NA_CONVERSA = 5;
/** O que impede a conta, dado por dado. */
function aindaNao(conta: string, faltam: readonly { texto: string }[]): string {
  const aMais = faltam.length - FALTAS_NA_CONVERSA;
  return [
    `Ainda não dá para fazer a conta ${conta}:`, ...faltam.slice(0, FALTAS_NA_CONVERSA).map((f) => `• ${f.texto}`), ...(aMais > 0 ? [`E mais ${aMais === 1 ? 'uma' : aMais}, em ${ONDE_FICA_A_AGENDA}.`] : []),
  ].join('\n');
}

/** Os caminhos que os números mostram. Escolher é da pessoa (AO-11). */
export function caminhosDoCaixa(faltaEm: string, hoje: string): string {
  const escolha = 'A escolha é sua: eu não mexo em nada.';
  return faltaEm <= hoje
    ? `O que dá para fazer hoje: deixar para outro dia uma conta que pode esperar, ou adiantar um recebível do cartão, que tem custo. ${escolha}`
    : `Os números mostram três caminhos: separar a diferença agora, deixar para depois do dia ${Number(faltaEm.slice(8))} uma conta que vence antes, ou adiantar um recebível do cartão, que tem custo. ${escolha}`;
}

export function textoDoCaixa(c: CaixaNaConversa): string {
  if (!c.conta) return aindaNao('do caixa', c.faltam);
  const { faixa, saldo, dias, falta, semValor } = c.conta;
  const comSaida = dias.filter((d) => d.saem.length > 0);
  const aMais = comSaida.length - DIAS_NA_CONVERSA;
  const doDia = (d: (typeof dias)[number]): string =>
    `• ${d.quando}: ${d.saem.length === 1 ? `sai ${reaisDe(d.saiCentavos)} (${deFora(d.saem[0].nome, 60)})` : `saem ${reaisDe(d.saiCentavos)}, em ${d.saem.length} contas`}. ${d.saldoCentavos < 0 ? `Faltam ${reaisDe(-d.saldoCentavos)}` : `Ficam ${reaisDe(d.saldoCentavos)}`}.`;
  return [
    `${faixa.titulo}. ${faixa.texto}`,
    [`${saldo.texto}: ${reaisDe(saldo.centavos)}.`, ...comSaida.slice(0, DIAS_NA_CONVERSA).map(doDia), ...(aMais > 0 ? [`E mais ${aMais === 1 ? 'um dia' : `${aMais} dias`} com contas, em ${ONDE_FICA_A_AGENDA}.`] : [])].join('\n'),
    semValor.length ? `Fora desta conta, porque ainda ${semValor.length === 1 ? 'não tem' : 'não têm'} valor: ${semValor.map((s) => deFora(s.nome, 60)).join(', ')}.` : '',
    falta ? caminhosDoCaixa(falta.dia, c.hoje) : '',
  ].filter(Boolean).join('\n\n');
}

export function respostaDoDecimo(d: DecimoNaConversa, lembreteLigado: boolean): Resposta {
  if (!d.conta) return { texto: aindaNao('do 13º', d.faltam) };
  const { conta, ano } = d;
  const texto = [
    `O 13º de ${ano} deve dar perto de ${reaisDe(conta.totalCentavos)}, com o FGTS. ${conta.frase}`,
    conta.linhas.map((l) => `• ${l.titulo}: ${reaisDe(l.centavos)}${l.detalhe ? `. ${l.detalhe}` : ''}`).join('\n'),
    lembreteLigado ? TEXTOS_DA_AGENDA_NA_CONVERSA.decimoLigado : 'Quer que eu lembre todo dia 5?',
  ].join('\n\n');
  return lembreteLigado ? { texto } : { texto, botoes: [B.lembraODecimo(), B.deixa()] };
}
