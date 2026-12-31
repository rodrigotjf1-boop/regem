// AS TAXAS, O VALE E AS CONTAS DE CONSUMO NOS AVISOS DO MISTER (fase LP5; protótipo `mockups/regem-lucro-do-prato-e-taxas.html`, "No celular"), e os botões do prato
// que ficou caro. Regras puras: nada aqui lê banco, rede ou relógio. O que há para avisar e o texto chegam prontos de `lucro-do-prato/contas-para-avisar.ts`.
//
//  • Taxa, vale e conta têm valor: são só do presidente. As duas fotos do relógio da água, sem valor nenhum, vão a quem é gerente da loja.
//  • Um aviso por caso. `passo` maior que o da última mensagem manda outra; o aviso fecha calado quando o caso acaba.
//  • Cada um sai na faixa de horas dele, no relógio da loja. Nenhum é obrigatório: a empresa desliga, e a pessoa cala.
//  • Nenhum botão manda mensagem à operadora nem muda preço: "Ver a mensagem" a mostra, e "Subir no iFood" leva ao PIN.
import { somarDias } from '../../common/data';
import { agoraNaLoja } from '../compras-prontas/compras-prontas.comum';
import { deFora } from '../governo/governo.textos';
import type { Lugar } from '../lucro-do-prato/conta-do-prato';
import { TIPOS_DAS_CONTAS, type AvisoDasContas, type DeQueContas, type TipoDasContas } from '../lucro-do-prato/contas-para-avisar';
import { NAS_TAXAS, NO_CONSUMO, NO_LUCRO, rotaDasTaxas, rotaDoConsumo, rotaDoLucro } from '../lucro-do-prato/lucro-na-conversa';
import { comoEsta, type AvisoVisto } from './mister-avisos-fiscal';
import { RESPONDA_NA_TELA } from './mister-avisos-notas-compra';
import type { Situacao } from './mister-avisos.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

export const TIPOS_DAS_TAXAS = TIPOS_DAS_CONTAS;
export type TipoDasTaxas = TipoDasContas;
export const ehAvisoDasTaxas = (t: unknown): t is TipoDasTaxas => (TIPOS_DAS_TAXAS as readonly unknown[]).includes(t);
/** Só pelo WhatsApp de uma pessoa. As fotos do relógio podem ir também ao presidente. */
export const destinosDasTaxas = (t: TipoDasTaxas): ('presidente' | 'gerente')[] => (t === 'relogio_agua' ? ['gerente', 'presidente'] : ['presidente']);

type AvisoGravado = { tipo: string; unidadeId?: string | null; dados?: any };
type Quem = { nivel?: string | null; unidadeId?: string | null };

/** Este aviso pode ir a esta pessoa? A mesma régua na entrega, no toque e em Mister › Para você. */
export function taxasPodeIrA(a: AvisoGravado, quem: Quem): boolean {
  if (!ehAvisoDasTaxas(a.tipo) || quem.nivel === 'presidente') return true;
  // Sem loja no cadastro, a gerência só é de alguma quando a empresa tem uma: é a regra da tela.
  return a.tipo === 'relogio_agua' && quem.nivel === 'gerente' && (quem.unidadeId ? quem.unidadeId === a.unidadeId : a.dados?.unica === true);
}

// ─── O que avisar agora ────────────────────────────────────────────────────────

const DIA_MS = 86_400_000;
export interface TaxasNaVolta {
  tenantId: string;
  avisos: readonly AvisoDasContas[];
  /** Os avisos daqui que já existem: os abertos, por mais antigos que sejam, e os fechados há pouco. */
  vistos: readonly AvisoVisto[];
  agora: Date;
  /** Por quantos dias a volta reabre calado o aviso que fechou e voltou, em vez de abrir outro (`reabrirCalados`). */
  reabreDias: number;
}
/** De onde cada um vem: o que não deu para ler agora deixa só os dele como estão. */
export const PARTE_DO_AVISO: Readonly<Record<DeQueContas, 'taxas' | 'consumo' | 'relogios'>> = {
  vales: 'taxas', sem_resposta: 'taxas', respondeu: 'taxas', antecipacao: 'taxas', conta: 'consumo', agua: 'consumo', internet: 'consumo', fidelidade: 'consumo', fotos: 'relogios',
};

function oMesmo(v: TaxasNaVolta, a: AvisoDasContas): AvisoVisto | undefined {
  const dele = v.vistos.filter((x) => x.tipo === a.tipo && x.chave === a.chave && (x.aberto || v.agora.getTime() - Date.parse(x.abertoEm) < v.reabreDias * DIA_MS));
  return dele.find((x) => x.aberto) ?? dele.sort((x, y) => y.abertoEm.localeCompare(x.abertoEm))[0];
}
function naHoraDele(a: AvisoDasContas, agora: Date): boolean {
  const { hora } = agoraNaLoja(a.loja.fuso, agora);
  return hora >= a.das && hora < a.ate;
}

export const situacoesDasTaxas = (v: TaxasNaVolta): Situacao[] =>
  v.avisos.flatMap((a) => {
    const [mesmo, naHora] = [oMesmo(v, a), naHoraDele(a, v.agora)];
    if (!mesmo && !naHora) return [];
    const antes = Number(mesmo?.dados.marco ?? 0);
    const marco = !mesmo || (naHora && a.passo > antes) ? a.passo : antes;
    return [{
      tenantId: v.tenantId, unidadeId: a.loja.id, tipo: a.tipo, chave: a.chave, titulo: a.titulo, detalhe: a.detalhe,
      dados: { ...a.dados, de: a.de, rota: a.rota, dia: a.dia, unica: a.loja.sozinha, marco, semResolvido: true },
    }];
  });
/** O que continua como está, porque não deu para ler agora (V37). */
export const comoEstavam = (tenantId: string, vistos: readonly AvisoVisto[]): Situacao[] => vistos.filter((x) => x.aberto).map((x) => comoEsta(tenantId, x));

// ─── Os botões ─────────────────────────────────────────────────────────────────

export const PREFIXO_DO_LUCRO = 'luc:';
/** `subir` e `deixar`: os do prato que ficou caro, que sai com os avisos das compras. */
const DO_BOTAO = ['mensagem', 'ver', 'depois', 'subir', 'deixar'] as const;
export type AcaoDoBotaoDoLucro = (typeof DO_BOTAO)[number];
type Botao = { id: string; titulo: string };
const BOTAO = new RegExp(`^${PREFIXO_DO_LUCRO}(${DO_BOTAO.join('|')}):([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$`, 'i');
export function lerBotaoDoLucro(id: string): { acao: AcaoDoBotaoDoLucro; aviso: string } | null {
  const m = BOTAO.exec(id);
  return m ? { acao: m[1].toLowerCase() as AcaoDoBotaoDoLucro, aviso: m[2].toLowerCase() } : null;
}
const botao = (acao: AcaoDoBotaoDoLucro, aviso: string, titulo: string): Botao => ({ id: `${PREFIXO_DO_LUCRO}${acao}:${aviso}`, titulo });

/** O que cada aviso oferece, até três. */
export function acoesDasTaxas(d: Record<string, any> | null | undefined): readonly AcaoDoBotaoDoLucro[] {
  switch (d?.de as DeQueContas) {
    case 'vales': return ['mensagem', 'ver', 'depois'];
    // A resposta se lê e se resolve na tela; as fotos se mandam nela, com o número conferido antes de guardar.
    case 'respondeu':
    case 'fotos': return ['ver'];
    default: return ['ver', 'depois'];
  }
}
const VER: Readonly<Partial<Record<DeQueContas, string>>> = { sem_resposta: 'Ver na tela', respondeu: 'Ver a resposta', fotos: 'Mandar as fotos', fidelidade: 'Ver o pedido', internet: 'Ver as quedas' };
export function botoesDasTaxas(a: { id: string; tipo: string; dados?: any }): Botao[] {
  if (!ehAvisoDasTaxas(a.tipo)) return [];
  const rotulo = (acao: AcaoDoBotaoDoLucro): string => (acao === 'mensagem' ? 'Ver a mensagem' : acao === 'depois' ? 'Me lembra amanhã' : (VER[a.dados?.de as DeQueContas] ?? 'Ver a conta'));
  return acoesDasTaxas(a.dados).map((acao) => botao(acao, a.id, rotulo(acao)));
}
/** "Me lembra amanhã" é da conversa: em Mister › Para você, a tela já tem o dela. */
export const soDaConversaNasTaxas = (id: string): boolean => id.startsWith(`${PREFIXO_DO_LUCRO}depois:`);
export const quandoVoltarNasTaxas = (hoje: string): { dia: string; hhmm: string } => ({ dia: somarDias(hoje, 1), hhmm: '09:30' });

/** O prato cujo preço o aviso propõe, sem o preço: ele se relê na hora do toque. Nulo: nenhum, ou é uma variação, que se muda no cadastro. */
export type PratoASubir = { prato: string; lugar: Lugar };
const SUBIR: Readonly<Record<Lugar, string>> = { balcao: 'Subir no balcão', cardapio: 'Subir no cardápio', ifood: 'Subir no iFood', '99food': 'Subir na 99' };
export const botaoDeSubir = (aviso: string, s: PratoASubir): Botao => botao('subir', aviso, SUBIR[s.lugar]);
export const botaoDeDeixar = (aviso: string): Botao => botao('deixar', aviso, 'Deixar assim');
export function lerPratoASubir(d: Record<string, any> | null | undefined): PratoASubir | null {
  const s = d?.sobe;
  return s && typeof s.prato === 'string' && Object.keys(SUBIR).includes(String(s.lugar)) ? { prato: s.prato, lugar: s.lugar } : null;
}

/** Pela conexão por QR Code o botão vira um número, e "1" chegaria sem dizer de que aviso é: o aviso vai sem botão, com o lugar de responder. */
export function taxasPelaConexao<B extends { id: string }>(a: { tipo: string }, m: { texto: string; botoes: B[] }, semJanela: boolean): { texto: string; botoes: B[] } {
  return semJanela && ehAvisoDasTaxas(a.tipo) && m.botoes.length ? { texto: `${m.texto}\n\n${RESPONDA_NA_TELA}`, botoes: [] } : m;
}

// ─── Em Mister › Para você ─────────────────────────────────────────────────────

/** O dia até quando responder faz diferença. */
export const prazoDasTaxas = (a: AvisoGravado): unknown => (ehAvisoDasTaxas(a.tipo) ? a.dados?.dia : null);
const SEM_RESPOSTA: Readonly<Record<DeQueContas, string>> = {
  vales: 'nada vai à operadora sozinho, e a conta continua na tela',
  sem_resposta: 'ninguém cobra a resposta dela',
  respondeu: 'a resposta dela continua esperando, na tela',
  antecipacao: 'a antecipação continua ligada',
  conta: 'nada muda, e a conta continua na tela',
  agua: 'a água pode continuar correndo, e a conta sobe',
  internet: 'o desconto não é pedido a ninguém',
  fidelidade: 'o contrato segue como está',
  fotos: 'não dá para saber se a água corre com a loja fechada',
};
/** "Se ninguém responder: …": o que acontece de verdade se ninguém fizer nada. */
export const semRespostaNasTaxas = (a: AvisoGravado): string | null =>
  ehAvisoDasTaxas(a.tipo) ? (SEM_RESPOSTA[a.dados?.de as DeQueContas] ?? 'continua aberto até alguém resolver') : null;

// ─── Onde fica ─────────────────────────────────────────────────────────────────

/** A tela do assunto dele: o menu e o endereço de fábrica. O prato é dos avisos das compras. */
const daTela = (a: AvisoGravado): { onde: string; rota: string } =>
  !ehAvisoDasTaxas(a.tipo) ? { onde: NO_LUCRO, rota: rotaDoLucro() }
  : PARTE_DO_AVISO[a.dados?.de as DeQueContas] === 'taxas' ? { onde: NAS_TAXAS, rota: rotaDasTaxas() }
  : { onde: NO_CONSUMO, rota: rotaDoConsumo() };
export const ondeDoAviso = (a: AvisoGravado): string => daTela(a).onde;
/** Só um endereço daqui: o que veio gravado de outro jeito abre a tela do assunto. */
export function rotaDoAviso(a: AvisoGravado): string {
  const [dele, { rota }] = [String(a.dados?.rota ?? ''), daTela(a)];
  return dele.startsWith(`${rota.split('?')[0]}?`) && /^[\w/?&=.:%-]{1,200}$/.test(dele) ? dele : rota;
}
/** Quem toca no aviso depois que ele fechou. Não se diz "resolvido": o caso também acaba sem ninguém ter feito nada. */
export const saiuDosAvisos = (a: AvisoGravado): string => `Isto saiu dos avisos: já foi feito, ou algo mudou. Veja como está em ${ondeDoAviso(a)}.`;

// ─── Na conversa ───────────────────────────────────────────────────────────────

function comoSeResolve(a: AvisoGravado): string {
  const d = a.dados ?? {};
  switch (d.de as DeQueContas) {
    case 'vales': return `Os números estão em lucro_e_taxas, assunto taxas, mês ${d.mes}. Para perguntar à operadora, chame pergunta_a_operadora com o mês ${d.mes}.`;
    case 'sem_resposta':
    case 'respondeu': return `Quem liga e quem diz no que deu é a pessoa, em ${NAS_TAXAS}.`;
    case 'antecipacao': return `O pedido para desligar está pronto para copiar, em ${NAS_TAXAS}.`;
    case 'conta':
    case 'internet':
    case 'fidelidade': return `A conta está em lucro_e_taxas, assunto consumo, conta ${d.conta}.`;
    case 'agua': return 'Quem confirma o que é, é o encanador. Depois do conserto, a pessoa marca como resolvido na tela.';
    case 'fotos': return 'As duas fotos se mandam na tela, e a pessoa confere o número antes de guardar.';
    default: return 'A conta está em lucro_e_taxas, assunto pratos. Mudar o preço é propor_acao com mudar_preco; "vejo na semana que vem" é lembrete.';
  }
}
/** Uma linha por aviso que a pessoa recebeu e continua aberto: é por ela que "pergunta para eles" e "pode subir" têm de quê. Só o título: o resto se consulta. */
export const linhaDasTaxas = (a: { tipo: string; titulo: string; dados?: any }): string =>
  `Aviso que você mandou a esta pessoa e continua aberto no Regem: "${deFora(a.titulo, 160)}". ${comoSeResolve(a)}`;
