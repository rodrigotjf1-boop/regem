import { lerBoleto } from '../../common/boleto';
import { dataNoFuso, horaNoFuso, somarDias } from '../../common/data';
import { reais } from '../../common/documento-por-foto';
import type { ContaAgora } from './conta-agora';
import { diaBr, diaCurto, NOME_DA_CATEGORIA, quandoVence, type Situacao } from './contas.regras';
import { FAIXA_DO_PORQUE, linhaNaTela, ROTULO_DO_MOTIVO, type Motivo, type OrigemDaConta, type Porque } from './quem-recebe';

// OS TEXTOS DA GAVETA de uma conta (o protótipo `mockups/regem-contas-a-pagar.html`): a faixa do alto, quem recebe, o código, o
// pagamento, de onde veio e o que aconteceu. Funções puras: o serviço lê o banco, a tela só mostra o que sai daqui. A regra dos
// valores vale em cada uma: quem não vê valores não os recebe — nem dentro da linha digitável, que também os traz.

export type Tom = 'crit' | 'ouro' | 'ok' | 'info';
export interface Faixa { tom: Tom; titulo: string; texto: string }

/** "hoje às 09:14", "ontem às 16:40", "em 08/12" (com o ano, quando não é este). `hoje` = o dia de hoje na operação. */
export function quandoFoi(iso: string, hoje: string): string {
  const d = new Date(iso);
  const dia = dataNoFuso(d);
  if (dia === hoje) return `hoje às ${horaNoFuso(d)}`;
  if (dia === somarDias(hoje, -1)) return `ontem às ${horaNoFuso(d)}`;
  return emQueDia(dia, hoje);
}
const emQueDia = (dia: string, hoje: string): string => `em ${dia.slice(0, 4) === hoje.slice(0, 4) ? diaCurto(dia) : diaBr(dia)}`;

export interface Pessoa { por?: string | null; nome?: string | null; perfil?: string | null }
/** Quem fez, visto por quem olha. */
export function pessoaNaTela(p: Pessoa, eu: string): string {
  if (p.por && p.por === eu) return 'você';
  return `${p.nome ?? 'alguém da equipe'}${p.perfil === 'gerente' ? ', gerente' : ''}`;
}

// ─────────────────────────────── de onde veio ───────────────────────────────

/** Por onde a cobrança chegou, e quem a mandou. */
function chegada(origem: OrigemDaConta | string, quem: string): string {
  switch (origem) {
    case 'foto': return `Foto na conversa, mandada por ${quem}`;
    case 'mensagem': return `Mensagem encaminhada por ${quem}`;
    case 'email': return 'E-mail';
    case 'dda': return 'Arquivo do banco';
    case 'recebimento': return `Recebimento conferido por ${quem}`;
    case 'compra': return `Pedido de compra recebido por ${quem}`;
    case 'servidor_da_loja': return `Lançada no computador da loja por ${quem}, sem o PIN`;
    default: return `Lançada à mão por ${quem}`;
  }
}
const REPETE: Record<string, string> = { semanal: ', repete toda semana', quinzenal: ', repete a cada 15 dias', mensal: ', repete todo mês' };
const PELO_PAPEL: Partial<Record<OrigemDaConta, string>> = { foto: 'pela foto', mensagem: 'por mensagem', digitada: 'lançado à mão', email: 'por e-mail', dda: 'pelo arquivo do banco' };

type DeOnde = Pick<ContaAgora, 'origem' | 'mandada' | 'lancada' | 'recorrencia' | 'tituloOrigem' | 'tituloPor' | 'tituloPorNome' | 'tituloEm'>;

/** A frase inteira de "De onde veio". O boleto que entrou na conta da mercadoria conta as duas chegadas. */
export function deOndeVeio(c: DeOnde, eu: string, hoje: string): string {
  const quando = c.mandada.em ? ` ${quandoFoi(c.mandada.em, hoje)}` : '';
  const papel = PELO_PAPEL[c.origem];
  if (papel && (c.tituloOrigem === 'recebimento' || c.tituloOrigem === 'compra') && c.tituloEm) {
    const doTitulo = dataNoFuso(new Date(c.tituloEm));
    const mesmoDia = !!c.mandada.em && dataNoFuso(new Date(c.mandada.em)) === doTitulo;
    return `${chegada(c.tituloOrigem, pessoaNaTela({ por: c.tituloPor, nome: c.tituloPorNome }, eu))} ${emQueDia(doTitulo, hoje)}; o boleto, ${papel}, ${mesmoDia ? 'no mesmo dia' : quando.trim()}`;
  }
  return `${chegada(c.origem, pessoaNaTela(c.mandada, eu))}${quando}${REPETE[c.recorrencia] ?? ''}${c.lancada.como === 'sozinha' ? ' · entrou sozinha' : ''}`;
}

// ─────────────────────────────── a faixa do alto ───────────────────────────────

/** Nos outros, a conta bate com o que se sabe, e só falta o "sim". */
const PORQUE_EM_DIA: ReadonlySet<Porque> = new Set(['quem_cobra', 'conta_de_consumo', 'pede_pin']);

export interface Prova { prova: 'extrato' | 'pin' | 'cupom' | null; dia: string; texto: string }

export function faixaDaConta(
  c: Pick<ContaAgora, 'porque' | 'quem' | 'vencimento' | 'corte' | 'esperando' | 'fornecedorId'>,
  situacao: Situacao,
  o: { presidente: boolean; hoje: string; achada: boolean; pagaEm: string | null; prova: Prova | null },
): Faixa | null {
  switch (situacao) {
    case 'segurada':
      return {
        tom: 'crit',
        titulo: 'Segurada por suspeita: ainda não é conta',
        texto: o.presidente
          ? 'Antes de liberar, ligue para quem cobra no número que já está no cadastro, nunca no número do boleto ou da mensagem.'
          : 'Só o presidente libera, com o PIN e o motivo. Avise-o se você conhece esta cobrança.',
      };
    case 'conferir': {
      const porque = c.porque ?? 'pede_pin';
      const f = FAIXA_DO_PORQUE[porque];
      return { tom: PORQUE_EM_DIA.has(porque) ? 'ok' : 'ouro', titulo: f.titulo, texto: porque === 'quem_cobra' ? `${c.quem} não é fornecedor do cadastro, por isso o Regem pergunta antes de lançar.` : f.texto };
    }
    case 'vencida':
      return { tom: 'crit', titulo: `Venceu em ${diaBr(c.vencimento as string)} e não tem baixa`, texto: c.corte ? 'Tem aviso de corte. Está no alto do "O que paga primeiro".' : 'Se já foi paga, dê baixa.' };
    case 'comprovante':
      return o.achada
        ? { tom: 'ok', titulo: 'Achei o pagamento no extrato', texto: 'Um toque em "Dar baixa pelo extrato" fecha a conta.' }
        : { tom: 'info', titulo: 'Esperando o comprovante', texto: `Alguém tocou "Já paguei"${jaPagueiEm(c, o.hoje)}. A conta parou de avisar. Falta a prova: o pagamento no extrato ou o PIN.` };
    case 'paga':
      return o.prova?.prova
        ? { tom: 'ok', titulo: `Paga em ${diaBr(o.pagaEm ?? o.prova.dia)}`, texto: o.prova.texto }
        : { tom: 'ouro', titulo: `Paga${o.pagaEm ? ` em ${diaBr(o.pagaEm)}` : ''}, sem o comprovante`, texto: 'A baixa entrou sem o extrato e sem o PIN de aprovação. Se a conta não foi paga, desfaça a baixa.' };
    default:
      return null;
  }
}

/** " hoje às 10:02, no aviso do Mister" */
export function jaPagueiEm(c: Pick<ContaAgora, 'esperando'>, hoje: string): string {
  if (!c.esperando?.em) return '';
  return ` ${quandoFoi(c.esperando.em, hoje)}${c.esperando.onde === 'conversa' ? ', no aviso do Mister' : ''}`;
}

// ─────────────────────────────── quem recebe e o código ───────────────────────────────

export function quemRecebeNaTela(c: Pick<ContaAgora, 'comparacao' | 'fornecedorId' | 'quemCobraId' | 'todoMesId' | 'porque'>, veValores: boolean) {
  if (!c.comparacao.length) return null;
  const orgao = !!c.quemCobraId && !c.fornecedorId;
  const consumo = !!c.todoMesId && !c.fornecedorId && !orgao;
  const primeira = c.porque === 'conta_nova';
  return {
    coluna: orgao ? 'Quem cobra de verdade' : consumo ? 'Contas de todo mês' : c.quemCobraId ? 'Como deve ser' : 'Cadastro do fornecedor',
    linhas: c.comparacao.map((l) => {
      const t = linhaNaTela(l, veValores);
      if (l.confere !== 'novo') return { ...t, comoDeveSer: t.comoDeveSer ?? '—' };
      return { ...t, comoDeveSer: t.comoDeveSer ?? (l.oQue === 'quem' && !primeira ? 'Não está no cadastro' : '—'), rotulo: primeira ? 'Primeira vez' : t.rotulo };
    }),
    dica: orgao ? null : 'Código de barras certo não prova quem recebe: o boleto falso também confere. Por isso o Regem compara com o cadastro.',
  };
}

/** O código da cobrança. A linha digitável traz o valor escrito nela: quem não vê valores não a recebe. */
export function codigoNaTela(c: Pick<ContaAgora, 'tipo' | 'codigoDeBarras' | 'linhaDigitavel'>, veValores: boolean): { titulo: string; valor: string; linha: boolean; texto: string } {
  if (!c.codigoDeBarras) return { titulo: 'Código', valor: 'Nenhum', linha: false, texto: c.tipo === 'pix' ? 'Não é boleto: é um pedido de Pix.' : 'Entrou sem o código de barras.' };
  const lido = lerBoleto(c.codigoDeBarras);
  const consumo = lido.ok && lido.tipo === 'arrecadacao' && [2, 3, 4].includes(lido.segmento ?? 0);
  const saiuDoCodigo = lido.ok ? [lido.valorCentavos != null ? 'o valor' : null, lido.vencimento ? 'o vencimento' : null].filter(Boolean).join(' e ') : '';
  const texto = consumo ? 'Conta de consumo: os dígitos conferem.' : c.tipo === 'boleto' && saiuDoCodigo ? `Os dígitos conferem, e ${saiuDoCodigo} ${saiuDoCodigo.includes(' e ') ? 'saíram' : 'saiu'} do código.` : 'Os dígitos conferem.';
  return {
    titulo: c.tipo === 'boleto' ? 'Linha digitável' : 'Código da conta',
    valor: veValores ? (c.linhaDigitavel ?? c.codigoDeBarras) : 'Conferido',
    linha: veValores,
    texto: veValores ? texto : `${texto} O número mostra o valor, e o seu perfil não vê valores.`,
  };
}

export const suspeitasNaTela = (motivos: readonly Motivo[]): string[] => [...new Set(motivos.map((m) => ROTULO_DO_MOTIVO[m.tipo]))];

// ─────────────────────────────── o pagamento ───────────────────────────────

/** Como a baixa foi provada. A descrição da linha do banco é do presidente, como a tela do banco. */
export function provaNaTela(
  b: { prova: string | null; pagoEm: string; comFoto: boolean; feitaPor: string | null; feitaNome: string | null; extratoDescricao: string | null; extratoData: string | null; extratoCentavos: number | null; achadoDepois: boolean },
  o: { eu: string; presidente: boolean; veValores: boolean },
): string {
  const dia = diaCurto(b.pagoEm);
  const eu = !!b.feitaPor && b.feitaPor === o.eu;
  const quem = b.feitaNome ?? 'alguém da equipe';
  if (b.prova === 'extrato') {
    const linha = o.presidente && b.extratoDescricao ? `: ${b.extratoDescricao}${o.veValores && b.extratoCentavos != null ? `, R$ ${reais(b.extratoCentavos)}` : ''}` : '';
    return `Pelo extrato${linha}, em ${dia}. ${eu ? 'Você confirmou' : `${quem} confirmou`} com um toque.`;
  }
  if (b.prova === 'pin') {
    const achado = b.achadoDepois && b.extratoData ? ` O pagamento apareceu no extrato em ${diaCurto(b.extratoData)}.` : '';
    return `Com o ${eu ? 'seu PIN de aprovação' : `PIN de aprovação de ${quem}`}, em ${dia}${b.comFoto ? ', com a foto do comprovante' : ''}.${achado}`;
  }
  if (b.prova === 'cupom') return `Com o cupom da compra, em ${dia}.`;
  return `Em ${dia}, sem o comprovante.`;
}

/** O que falta para fechar a que espera a prova, ou o que o extrato mostra da que ainda está aberta. */
export function esperaDoPagamento(o: { achada: boolean; extratoAte: string | null; presidente: boolean }): string | null {
  if (o.achada) return null;
  if (!o.presidente) return 'Quem confere o pagamento é o presidente.';
  return o.extratoAte
    ? `Ainda não achei no extrato, que foi importado até ${diaCurto(o.extratoAte)}. Procuro de novo quando o próximo entrar.`
    : 'Não há extrato importado em Banco e repasses. A baixa fica com o PIN.';
}

// ─────────────────────────────── o que aconteceu ───────────────────────────────

const MOTIVO_DE_SAIR: Record<string, string> = {
  golpe: 'é golpe', paga_por_outro_caminho: 'já foi paga por outro caminho', nao_e_desta_empresa: 'não é desta empresa', repetida: 'chegou repetida', outra_foto: 'vem outra foto',
};

export interface EventoDaConta { acao: string; quem_id: string | null; quem_nome: string | null; perfil: string | null; detalhe: Record<string, any> | null; em: string }

/** Uma linha de "O que aconteceu". O valor só aparece para quem vê valores. */
export function eventoNaTela(e: EventoDaConta, o: { eu: string; hoje: string; veValores: boolean }): { texto: string; quem: string; quando: string; em: string } {
  const d = e.detalhe ?? {};
  const quem = e.quem_id || e.quem_nome ? pessoaNaTela({ por: e.quem_id, nome: e.quem_nome, perfil: e.perfil }, o.eu) : 'Regem';
  const dia = typeof d.dia === 'string' ? diaCurto(d.dia) : null;
  const parte = d.parcial ? ` Foi uma parte da conta${o.veValores && d.valorCentavos != null ? `: R$ ${reais(Number(d.valorCentavos))}` : ''}.` : '';
  const dePara = o.veValores && d.deCentavos != null && d.paraCentavos != null ? `: de R$ ${reais(Number(d.deCentavos))} para R$ ${reais(Number(d.paraCentavos))}` : '';
  const texto = (() => {
    switch (e.acao) {
      case 'chegou': return `${chegada(String(d.origem ?? 'digitada'), quem)}.${d.jaNasContas ? ' Já estava nas contas: nada foi lançado de novo.' : ''}`;
      case 'voltou': return `A mesma cobrança chegou de novo. ${chegada(String(d.origem ?? 'digitada'), quem)}.`;
      case 'segurada': { const n = Array.isArray(d.motivos) ? d.motivos.length : 0; return `Segurada pelo Regem na hora${n ? `: ${n === 1 ? 'um motivo' : `${n} motivos`}` : ''}.`; }
      case 'conferida': return `Conferida pelo Regem. ${FAIXA_DO_PORQUE[(d.porque ?? 'pede_pin') as Porque]?.titulo ?? 'Falta o PIN de aprovação'}.`;
      case 'lancada': return `Lançada com o PIN de aprovação. ${d.juntou ? 'Entrou na conta que o recebimento já tinha criado.' : 'Avisos de vencimento ligados.'}`;
      case 'lancada_sozinha': return 'Lançada sozinha, com "Desfazer": a foto foi do presidente, e quem recebe é o de sempre. Avisos de vencimento ligados.';
      case 'lancada_do_recebimento': return 'Lançada pelo recebimento conferido. Avisos de vencimento ligados.';
      case 'liberada': return `Liberada com o PIN de aprovação.${d.motivo ? ` Motivo: "${d.motivo}".` : ''} O cadastro não mudou.`;
      case 'descartada': return `Descartada${MOTIVO_DE_SAIR[d.motivo] ? `: ${MOTIVO_DE_SAIR[d.motivo]}` : ''}.`;
      case 'desfeita': return 'Lançamento desfeito: a conta saiu da lista.';
      case 'ja_paguei': return `"Já paguei"${d.onde === 'conversa' ? ', no aviso do Mister' : ''}. A conta parou de avisar.`;
      case 'desfez_ja_paguei': return 'Desfez o "já paguei": a conta voltou a avisar.';
      case 'baixa_extrato': return `Baixa${dia ? ` em ${dia}` : ''}, pelo extrato.${parte}`;
      case 'baixa_pin': return `Baixa${dia ? ` em ${dia}` : ''}, com o PIN de aprovação${d.comFoto ? ' e a foto do comprovante' : ''}.${parte}`;
      case 'baixa_cupom': return `Baixa${dia ? ` em ${dia}` : ''}, com o cupom da compra.${parte}`;
      case 'baixa_sem_prova': return `Baixa${dia ? ` em ${dia}` : ''}, sem o comprovante.`;
      case 'apareceu_no_extrato': return `O pagamento apareceu no extrato${dia ? ` em ${dia}` : ''}.`;
      case 'desfez_baixa': return 'Baixa desfeita: a conta voltou para a lista.';
      case 'abriu_a_foto': return d.qual === 'comprovante' ? 'Abriu a foto do comprovante.' : 'Abriu a foto.';
      case 'mudou_o_vencimento': return `O vencimento passou a ser ${typeof d.para === 'string' ? diaBr(d.para) : 'o do boleto'}${typeof d.de === 'string' ? ` (era ${diaBr(d.de)})` : ''}.`;
      case 'adotada': return 'Lançada antes de o Regem conferir quem recebe.';
      case 'repetiu': return 'Nasceu da conta que se repete. Avisos de vencimento ligados.';
      case 'paga_na_loja': return 'A baixa entrou pelo computador da loja, sem o PIN e sem o comprovante.';
      case 'aviso_de_corte': return `Aviso de corte lido${dia ? ` em ${dia}` : ''}. É aviso obrigatório, ao presidente e ao gerente da loja.`;
      case 'nao_e_este': return `O pagamento do extrato${dia ? ` de ${dia}` : ''} não é o desta conta.`;
      case 'avisou_o_presidente': return 'Pediu ao presidente que olhe esta conta.';
      case 'golpe_do_pix': return `O Pix desta conta foi para outra pessoa. A devolução se pede no banco${dia ? `, até ${dia}` : ''}.`;
      case 'provas_do_pix': return 'Juntou as provas do Pix num PDF.';
      case 'pediu_devolucao': return 'Pediu a devolução do Pix no banco.';
      case 'golpe_encerrado': return d.voltou === true ? 'O banco devolveu o Pix.' : d.voltou === false ? 'O banco não devolveu o Pix.' : 'O prazo para pedir a devolução do Pix passou.';
      case 'mudou_na_loja': return `O valor mudou no computador da loja, sem o PIN${dePara}.`;
      case 'abateu': return `Abatido o crédito que o fornecedor confirmou, com o PIN de aprovação${dePara}.`;
      case 'desfez_abatimento': return `O crédito abatido voltou para a conta, com o PIN de aprovação${dePara}.`;
      default: return 'A conta mudou.';
    }
  })();
  return { texto, quem, quando: quandoFoi(e.em, o.hoje), em: e.em };
}

// ─────────────────────────────── o alto da lista ───────────────────────────────

/** "em 3 dias", "há 1 dia"; na paga, "paga em 14/12/2026". */
export const quandoNaLista = (c: { situacao: Situacao; vencimento: string | null; pagaEm: string | null }, hoje: string): string | null =>
  c.situacao === 'paga' ? (c.pagaEm ? `paga em ${diaBr(c.pagaEm)}` : 'paga') : c.vencimento ? quandoVence(c.vencimento, hoje) : null;

/** O nome da conta em "O que paga primeiro": nas de consumo, a categoria vem antes de quem cobra ("Luz · Energia Alfa"). */
export function nomeNoPrimeiro(c: { quem: string; categoria: keyof typeof NOME_DA_CATEGORIA }): string {
  return ['luz', 'agua', 'gas', 'internet'].includes(c.categoria) && c.quem !== NOME_DA_CATEGORIA[c.categoria] ? `${NOME_DA_CATEGORIA[c.categoria]} · ${c.quem}` : c.quem;
}

/** A marca do diálogo de liberar: o telefone é sempre o do cadastro, nunca o da cobrança. */
export const marcaDoLiguei = (telefone: string | null): string =>
  telefone ? `Liguei para o fornecedor no ${telefone}, o número do cadastro, e ele confirmou este boleto` : 'Conferi esta cobrança pelo caminho oficial de quem cobra, e ela é de verdade';
