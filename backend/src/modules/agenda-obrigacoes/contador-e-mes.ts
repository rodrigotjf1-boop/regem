import { createHash } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { linkDoWhatsapp, telefoneParaWhatsapp } from '../compras/pedido-texto';
import { micros } from '../contas-a-pagar/conta-agora';
import { conflito, linhas, recusar, type Executor, type QuemFaz } from '../contas-a-pagar/contas.comum';
import { telefoneComMascara } from '../contrato/textos/comum';
import { deFora } from '../fiscal-conferencia/fiscal-conferencia.textos';
import { perguntaAoContador, saudacao } from './agenda.textos';
import type { Ajuste, PerguntaDaAgenda } from './cadastro-da-agenda';
import { dataPlausivel, diaEscrito, mesDoDia, mesSeguinte } from './datas-das-obrigacoes';
import type { Autor } from './guias-da-agenda';
import type { Obrigacao } from './obrigacao-da-agenda';

// O CONTADOR E O MÊS QUE ELE CONFERE (AO-4 e AO-12): quem ele é, se o contato é o que o presidente confirmou, e o que ele respondeu de cada
// data. O cadastro é o de sempre (a tabela `contador`, a mesma do desligamento e da conferência fiscal): vale o ativo mais novo.

export type ContadorDaEmpresa = {
  empresa: string;
  id: string | null;
  nome: string | null;
  /** Com o 55, pronto para o WhatsApp. Nulo: não há, ou o que está gravado não é um telefone. */
  whatsapp: string | null;
  email: string | null;
  versao: string;
};
export async function lerContador(ex: Executor, tenantId: string, travar = false): Promise<ContadorDaEmpresa> {
  const [e] = linhas(await ex.execute(sql`select nome from empresa where id = ${tenantId}::uuid`));
  const [c] = linhas(
    await ex.execute(sql`
      select c.id::text as id, c.nome, c.whatsapp, c.email, ${micros(sql`c.updated_at`)} as versao from contador c
       where c.tenant_id = ${tenantId}::uuid and c.ativo order by c.created_at desc, c.id limit 1 ${travar ? sql`for update` : sql``}`),
  );
  return {
    empresa: String(e?.nome ?? '').trim(),
    id: c?.id ?? null, nome: String(c?.nome ?? '').trim() || null, whatsapp: telefoneParaWhatsapp(c?.whatsapp), email: emailLimpo(c?.email), versao: c ? String(c.versao) : '0',
  };
}
export const emailLimpo = (v: unknown): string | null => String(v ?? '').trim().toLowerCase() || null;

/**
 * AO-4: as perguntas e os números da loja só vão para o contato que o presidente confirmou com o PIN. `mudou`: alguém trocou por outra tela
 * ou no servidor da loja depois da confirmação; é o golpe do contato novo, e nada sai até confirmar de novo.
 */
export type EstadoDoContato = 'falta' | 'nao_confirmado' | 'confirmado' | 'mudou';
export function estadoDoContato(c: ContadorDaEmpresa, confirmado: Ajuste['contador']): EstadoDoContato {
  if (confirmado.em) return mesmoContato(c, confirmado) ? 'confirmado' : 'mudou';
  return c.whatsapp ? 'nao_confirmado' : 'falta';
}
export const mesmoContato = (a: Pick<ContadorDaEmpresa, 'id' | 'whatsapp' | 'email'>, b: Pick<ContadorDaEmpresa, 'id' | 'whatsapp' | 'email'>): boolean =>
  a.id === b.id && a.whatsapp === b.whatsapp && a.email === b.email;
/** O nome e quem atende mudam sem PIN; o telefone e o e-mail, só com ele. Voltar ao contato já confirmado não pede: aquele já foi. */
export const contatoPedePin = (confirmado: Ajuste['contador'], pedido: Pick<ContadorDaEmpresa, 'whatsapp' | 'email'>): boolean =>
  !confirmado.em || pedido.whatsapp !== confirmado.whatsapp || pedido.email !== confirmado.email;
/** Como o contato está, para quem abre os ajustes. `dia`: o do calendário da empresa. */
export function fraseDoContato(contato: EstadoDoContato, confirmado: Ajuste['contador'], dia: (em: string) => string): string {
  if (contato === 'falta') return 'Falta o contato do contador. Com ele, as perguntas saem prontas daqui.';
  if (contato === 'nao_confirmado') return 'Ninguém confirmou este contato ainda. Confira o número e confirme com o PIN.';
  if (contato === 'mudou') return 'O contato mudou fora da agenda depois de confirmado. Nada sai para ele até você confirmar de novo.';
  return `Confirmado com o PIN em ${dia(confirmado.em as string)}${confirmado.por ? `, por ${deFora(confirmado.por, 40)}` : ''}.`;
}

/**
 * Para quem vai, com o número escrito: a pessoa lê isto ANTES de mandar, porque o contato que ninguém confirmou ainda também recebe.
 * `mudou` não recebe.
 */
export type ParaQuemVai = { para: string | null; numero: string | null; contato: EstadoDoContato };
export const paraQuemVai = (c: ContadorDaEmpresa, confirmado: Ajuste['contador']): ParaQuemVai => ({ para: c.nome, numero: numeroEscrito(c.whatsapp), contato: estadoDoContato(c, confirmado) });
/** Qual contato a pessoa viu, em 12 letras: o que ninguém confirmou ainda só recebe se for este. */
export const marcaDoContato = (c: Pick<ContadorDaEmpresa, 'id' | 'whatsapp' | 'email'>): string => createHash('sha256').update([c.id, c.whatsapp, c.email].join('|')).digest('hex').slice(0, 12);
/** "(11) 90000-0000" */
export const numeroEscrito = (whatsapp: string | null): string | null => whatsapp && telefoneComMascara(whatsapp.replace(/^55(?=\d{10,11}$)/, ''));

/** O que cabe numa pergunta ao contador: o mesmo teto do que a pessoa pode mandar. */
export const LETRAS_DA_PERGUNTA = 600;
/** A pergunta pronta desta obrigação. Da guia segurada vai o que não bate, nunca o valor que a loja esperava. */
export function textoDaPergunta(c: ContadorDaEmpresa, confirmado: Ajuste['contador'], o: Obrigacao): string {
  const naoBate = o.parada === 'segurada' ? (o.guias.find((g) => g.agora === 'chegou' && g.resultado.situacao !== 'confere')?.resultado.motivos ?? []) : [];
  return perguntaAoContador(o, saudacao(confirmado.quem ?? c.nome, c.empresa), naoBate).slice(0, LETRAS_DA_PERGUNTA);
}

/** Sem o telefone, o WhatsApp abre com o texto pronto e a pessoa escolhe para quem mandar. */
export const linkParaPerguntar = (c: ContadorDaEmpresa, texto: string): string =>
  c.whatsapp ? linkDoWhatsapp(c.whatsapp, texto) : `https://wa.me/?text=${encodeURIComponent(texto)}`;

/** A pergunta para a pessoa ler antes. `marca`: qual contato é este. `peloRegem`: dá para o Regem mandar, pelo WhatsApp da loja. */
export type PerguntaParaLer = ParaQuemVai & { texto: string; marca: string; peloRegem: boolean };
export function perguntaParaLer(c: ContadorDaEmpresa, ajuste: Pick<Ajuste, 'contador' | 'misterPergunta'>, o: Obrigacao): PerguntaParaLer {
  const vai = paraQuemVai(c, ajuste.contador);
  return { ...vai, texto: textoDaPergunta(c, ajuste.contador, o), marca: marcaDoContato(c), peloRegem: ajuste.misterPergunta && !!c.whatsapp && vai.contato !== 'mudou' };
}
/** O que a pessoa leu e mudou, sem as pontas. */
export const perguntaEscrita = (texto: string): string => texto.trim() || recusar('Escreva a pergunta.', 'CORPO_INVALIDO');

/** AO-4: o golpe do contato novo. */
export function exigirContatoDeAntes(contato: EstadoDoContato): void {
  if (contato === 'mudou')
    throw conflito('O contato do contador mudou fora da agenda. Confirme quem é nos ajustes da agenda, com o PIN, antes de mandar.', 'CONTATO_MUDOU');
}

/** Um segundo toque da mesma pessoa em dois minutos é a mesma mensagem: não vira outro evento. A hora é a do banco, que gravou o primeiro. */
export async function acabouDeMandar(ex: Executor, quem: QuemFaz, qual: { obrigacaoId: string } | { mes: string }): Promise<boolean> {
  const dela = 'mes' in qual ? sql`e.acao = 'mes_mandado' and e.mes = ${qual.mes}` : sql`e.acao = 'perguntou' and e.obrigacao_id = ${qual.obrigacaoId}::uuid`;
  const r = await ex.execute(sql`
    select 1 from obrigacao_evento e
     where e.tenant_id = ${quem.tenantId}::uuid and e.quem_id = ${quem.colaboradorId}::uuid and ${dela} and e.criado_em > clock_timestamp() - interval '2 minutes' limit 1`);
  return linhas(r).length > 0;
}

// ─── O mês ────────────────────────────────────────────────────────────────────────────────────────

export type MesGravado = { mandada: Autor | null; conferida: Autor | null; versao: string };
export async function lerMes(ex: Executor, tenantId: string, mes: string, travar = false): Promise<MesGravado> {
  const [m] = linhas(
    await ex.execute(sql`
      select m.mandada_em as "mandadaEm", m.mandada_por_nome as "mandadaPor", m.conferida_em as "conferidaEm", m.conferida_por_nome as "conferidaPor", ${micros(sql`m.updated_at`)} as versao
        from obrigacao_mes m where m.tenant_id = ${tenantId}::uuid and m.mes = ${mes} ${travar ? sql`for update` : sql``}`),
  );
  const autor = (nome: unknown, em: unknown): Autor | null => (em ? { nome: nome == null ? null : String(nome), em: new Date(em as string).toISOString() } : null);
  return { mandada: autor(m?.mandadaPor, m?.mandadaEm), conferida: autor(m?.conferidaPor, m?.conferidaEm), versao: m ? String(m.versao) : '0' };
}

/** Dá para conferir do mês em que a agenda começou, até um ano para trás, ao mês que vem: é até onde ela olha. */
export const mesesParaConferir = (comecouEm: string, hoje: string): { de: string; ate: string } => {
  const [comecou, umAnoAntes] = [mesDoDia(comecouEm), mesSeguinte(mesDoDia(hoje), -12)];
  return { de: comecou > umAnoAntes ? comecou : umAnoAntes, ate: mesSeguinte(mesDoDia(hoje)) };
};

/** As do mês, pela data da REGRA: a que ele passou para outro mês continua aqui, com a correção à vista. */
export const doMes = (L: readonly Obrigacao[], mes: string): Obrigacao[] =>
  L.filter((o) => mesDoDia(o.daRegra.vence) === mes).sort((a, b) => (a.daRegra.vence < b.daRegra.vence ? -1 : a.daRegra.vence > b.daRegra.vence ? 1 : a.id < b.id ? -1 : 1));
export const semResposta = (L: readonly Obrigacao[]): Obrigacao[] => L.filter((o) => !o.linha?.disse);

/** "conferido em 10/12/2026", "espera a resposta desde 01/01/2027", "faltam 3 respostas". `dia`: o do calendário da empresa. */
export function comoEstaOMes(m: Pick<MesGravado, 'mandada' | 'conferida'>, n: { total: number; faltam: number }, dia: (em: string) => string): string {
  if (!n.total) return 'nada vence nele';
  if (!n.faltam) return m.conferida ? `conferido em ${dia(m.conferida.em)}` : 'conferido';
  if (n.faltam < n.total) return n.faltam === 1 ? 'falta 1 resposta' : `faltam ${n.faltam} respostas`;
  return m.mandada ? `espera a resposta desde ${dia(m.mandada.em)}` : 'ainda não foi mandado';
}

export type RespostaDoContador = { id: string; disse: 'confere' | 'outra_data' | 'nao_tem'; data?: string };
/** O que se grava de uma resposta. A mesma data da regra é "confere", por qualquer botão que ela venha. */
export type RespostaLida = { disse: 'confere' | 'outra_data' | 'nao_tem'; data: string | null };
export function lerResposta(o: Obrigacao, r: RespostaDoContador): { ok: true; resposta: RespostaLida } | { ok: false; code: string; motivo: string } {
  if (r.disse === 'nao_tem')
    return o.linha?.pagaEm || o.linha?.entregueEm || o.guias.length
      ? { ok: false, code: 'TEM_MOVIMENTO', motivo: `${o.nome}: já há guia, pagamento ou recibo aqui. Desfaça antes de dizer que a empresa não tem.` }
      : { ok: true, resposta: { disse: 'nao_tem', data: null } };
  if (r.disse === 'confere' || r.data === o.daRegra.vence) return { ok: true, resposta: { disse: 'confere', data: null } };
  const data = r.data as string;
  if (!dataPlausivel(data, o.daRegra.vence) || (o.daRegra.abre && data < o.daRegra.abre))
    return { ok: false, code: 'DATA_LONGE', motivo: `${o.nome}: ${diaEscrito(data)} está longe da data da regra, ${diaEscrito(o.daRegra.vence)}. Confira o dia.` };
  return { ok: true, resposta: { disse: 'outra_data', data } };
}
export const jaRespondeu = (o: Obrigacao, r: RespostaLida): boolean => o.linha?.disse === r.disse && (o.linha.contadorData ?? null) === r.data;

/** O que ele ainda precisa dizer da empresa, na mesma mensagem do mês. */
export const perguntasParaOContador = (L: readonly PerguntaDaAgenda[], varias: boolean): string[] =>
  L.filter((p) => !p.contadorConfirmou && p.pergunta !== 'parte_variavel').map((p) => `${varias ? `${p.escopo}: ` : ''}${p.aoContador}`);
