import { randomUUID } from 'node:crypto';
import { BadRequestException } from '@nestjs/common';
import type { AuthUser } from '../../../auth/auth-user';
import { somarDias } from '../../../common/data';
import { ClubeDesculpasService } from '../../clube/clube-desculpas.service';
import { ClubeService } from '../../clube/clube.service';
import { ClubeSurpresaService } from '../../clube/clube-surpresa.service';
import { WhatsappGastoService } from '../../whatsapp/whatsapp-gasto.service';
import { AvaliacaoPinService } from '../avaliacao-pin.service';
import { HOJE, naLoja, type BancoDasAvaliacoes, type LojaDoTeste } from '../banco-das-avaliacoes.teste-spec';
import { doPrototipo, type CasoDoDesenho } from '../prototipo.teste-spec';
import { DesculpaRotina } from './desculpa.rotina';
import { DesculpaService } from './desculpa.service';
import { ProblemasService } from './problemas.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// QUEM TEVE PROBLEMA NAS PROVAS: o WhatsApp de mentira (nada sai desta máquina), os serviços de verdade por cima dele, e as nove pessoas do
// protótipo gravadas nas tabelas de onde o servidor as lê: o pedido com a hora de cada passo, a nota, o caso, a conversa e a desculpa.

/** O WhatsApp da loja, sem rede. */
export class WhatsappDeMentira {
  readonly mandadas: { numero: string; texto: string; por: string | null }[] = [];
  readonly pagas: { numero: string; modelo: string; params: string[] }[] = [];
  readonly pedidosDeModelo: string[] = [];
  /** `recusa`: ele disse que não. `sem resposta` e `cai`: saiu daqui e ninguém sabe se chegou. */
  diz: 'ok' | 'recusa' | 'sem resposta' | 'cai' = 'ok';
  /** Roda com a mensagem já no caminho. */
  noMeio: (() => Promise<unknown>) | null = null;
  private n = 0;

  private async responder(): Promise<{ ok: true; id: string }> {
    this.n += 1;
    const id = `wamid.teste-${this.n}`;
    await this.noMeio?.();
    if (this.diz === 'cai') throw new TypeError('fetch failed');
    if (this.diz !== 'ok') throw new BadRequestException(`Falha ao enviar pela Meta (${this.diz === 'recusa' ? '400' : 'sem resposta'}).`);
    return { ok: true, id };
  }
  enviar = async (_t: string, numero: string, texto: string, por: string | null) => {
    this.mandadas.push({ numero, texto, por });
    return this.responder();
  };
  enviarTemplate = async (_t: string, numero: string, modelo: string, _idioma: string, params: string[]) => {
    this.pagas.push({ numero, modelo, params });
    return this.responder();
  };
  garantirModeloUtilidade = async (_t: string, nome: string) => {
    this.pedidosDeModelo.push(nome);
    return 'pendente';
  };
}

export class PecasDaDesculpa {
  readonly zap = new WhatsappDeMentira();
  readonly clube: ClubeService;
  readonly surpresa: ClubeSurpresaService;
  readonly gasto: WhatsappGastoService;
  readonly pin: AvaliacaoPinService;
  readonly problemas: ProblemasService;
  readonly desculpa: DesculpaService;
  readonly rotina: DesculpaRotina;
  /** O botão "Mandar um prêmio de desculpas" do caso, em Atendimento. */
  readonly doCaso: ClubeDesculpasService;

  constructor(banco: BancoDasAvaliacoes) {
    const { db } = banco;
    const auditoria = banco.auditoria();
    this.clube = new ClubeService(db, auditoria);
    this.surpresa = new ClubeSurpresaService(db, this.clube);
    this.gasto = new WhatsappGastoService(db);
    this.pin = new AvaliacaoPinService(db, auditoria);
    this.problemas = new ProblemasService(db, auditoria, this.clube, this.gasto);
    this.desculpa = new DesculpaService(db, auditoria, this.problemas, this.pin, this.surpresa, this.zap as any, this.zap as any);
    this.rotina = new DesculpaRotina(db);
    this.doCaso = new ClubeDesculpasService(db, this.clube, this.surpresa, this.zap as any, auditoria);
  }
}

// ─── o que a loja tem ─────────────────────────────────────────────────────

/** O número da loja pela API oficial da Meta, com o preço da tabela dela. */
export async function comWhatsapp(banco: BancoDasAvaliacoes, o: { qr?: boolean; modelo?: string } = {}): Promise<void> {
  const { T } = banco;
  await banco.novo('cardapio_config', {
    tenant_id: T, token: randomUUID(), provedor: o.qr ? 'evolution' : 'cloud', evolution_instancia: o.qr ? 'loja-do-teste' : null, wa_cloud_phone_id: o.qr ? null : '100200300', wa_cloud_waba_id: o.qr ? null : '400500600',
  });
  if (o.modelo) await banco.novo('whatsapp_template', { tenant_id: T, nome: 'desculpa_do_pedido', categoria: 'UTILITY', idioma: 'pt_BR', corpo: 'x', status: o.modelo });
}
export const LIMITE = { caso: 1500, diasPorCliente: 30, dia: 6000, mes: 40000 };
/** O limite que o presidente do desenho definiu. */
export async function comLimite(banco: BancoDasAvaliacoes, o: Partial<typeof LIMITE> & { quemManda?: string; soConversaAberta?: boolean } = {}): Promise<void> {
  const l = { ...LIMITE, ...o };
  await banco.novo('avaliacao_ajuste', {
    tenant_id: banco.T, limite_caso_centavos: l.caso, limite_cliente_dias: l.diasPorCliente, limite_dia_centavos: l.dia, limite_mes_centavos: l.mes, limite_em: naLoja('2027-01-02', '09:00'),
    limite_por_nome: 'Paula Presidente', quem_manda: o.quemManda ?? 'gerente', so_conversa_aberta: o.soConversaAberta ?? true,
  });
}
/** O cardápio do desenho: pudim, refrigerante, suco e a batata grande, com o preço de cada um. */
export async function comCardapio(banco: BancoDasAvaliacoes): Promise<Record<string, string>> {
  const ids: Record<string, string> = {};
  for (const [k, [nome, centavos]] of Object.entries(doPrototipo().BRINDE))
    ids[k] = await banco.novo('produto', { tenant_id: banco.T, nome, tipo: 'simples', preco_venda: (centavos / 100 + 5).toFixed(2), preco_cardapio: (centavos / 100).toFixed(2), ativo: true, disponivel_cardapio: true });
  return ids;
}
/** Uma venda que conta para os mais vendidos. */
export async function vendeu(banco: BancoDasAvaliacoes, loja: LojaDoTeste, produtoId: string, quantas: number): Promise<void> {
  const em = naLoja('2027-01-10', '20:00');
  const comanda = await banco.novo('comanda', { tenant_id: banco.T, unidade_id: loja.id, status: 'fechada', total: 10, forma: 'dinheiro', aberta_em: em, fechada_em: em });
  await banco.novo('comanda_item', { tenant_id: banco.T, comanda_id: comanda, descricao: 'x', quantidade: quantas, preco_unitario: 1, produto_id: produtoId });
}
/** O Clube com "Depois de uma reclamação" ligado e estes prêmios liberados. */
export async function comClube(banco: BancoDasAvaliacoes, p: PecasDaDesculpa, u: AuthUser, premios: { nome: string; tipo: string; valor?: number; teto?: number }[], o: { limite?: string; quem?: string } = {}): Promise<Record<string, string>> {
  await p.clube.salvarConfig(u as any, { surpresaAtivo: true });
  const ids: Record<string, string> = {};
  for (const x of premios) ids[x.nome] = (await p.clube.criarPremio(u as any, { validadeDias: 30, minimo: 0, ...x })).find((y) => y.nome === x.nome)!.id;
  await p.clube.salvarGatilhoReclamacao(u as any, { ativo: true, premios: Object.values(ids), limite: 'mes2', quem: 'gerencia', ...o });
  return ids;
}

// ─── quem teve problema ────────────────────────────────────────────────────

const telefoneDe = (n: number): string => `2198766${String(4000 + n)}`;
/** De quanto em quanto tempo cada costume do desenho pede. */
const CADA: Record<string, number> = { 'Pede toda semana': 7, 'Pede a cada 15 dias': 15, 'Pede uma vez por mês': 30, 'Segundo pedido': 12 };

export interface PessoaDoTeste {
  pedidoId: string;
  clienteId: string;
  telefone: string;
  casoId: string | null;
}
let seguinte = 0;

/** Uma pessoa com um pedido do cardápio e o problema dela. Sem dizer nada, é um atraso de 40 minutos que o Regem mediu. */
export async function pessoa(
  banco: BancoDasAvaliacoes, loja: LojaDoTeste,
  o: {
    nome?: string; pedido?: string; dia?: string; hora?: string; canal?: string; telefone?: string | null; motivo?: 'atraso' | 'murcha' | 'faltou' | 'gosto'; nota?: number; texto?: string | null;
    pedidos?: number; cada?: number; /** A última mensagem dela, [dia, hora]. Nulo: não falou. */ falou?: [string, string] | null; caso?: Record<string, unknown> | null; t?: string;
  } = {},
): Promise<PessoaDoTeste> {
  const { t = banco.T, dia = '2027-01-13', hora = '21:20', motivo = 'atraso', pedidos = 5, cada = 7, canal = 'cardapio' } = o;
  seguinte += 1;
  const telefone = o.telefone === undefined ? telefoneDe(1000 + seguinte) : o.telefone;
  const clienteId = await banco.novo('cliente', { tenant_id: t, nome: o.nome ?? `Pessoa ${seguinte}`, telefone });
  const horas = motivo === 'murcha' ? { entrou: '19:40', pronto: '20:02', saiu: '20:29', entregue: '20:41' } : { entrou: '19:42', pronto: '20:46', saiu: '20:48', entregue: '21:10', prometido: motivo === 'atraso' ? '20:30' : '21:30' };
  const pedidoId = await banco.pedido(loja, o.pedido ?? String(2000 + seguinte), { t, canal, dia, ...horas, cliente: o.nome });
  await banco.q(`update pedido_externo set cliente_id = $2, cliente_telefone = $3 where id = $1`, [pedidoId, clienteId, telefone]);
  await comHistorico(banco, clienteId, pedidos, cada, dia);
  let casoId: string | null = null;
  if (o.caso !== undefined && o.caso !== null) {
    casoId = await banco.novo('atendimento_chamado', {
      tenant_id: t, unidade_id: loja.id, tipo: 'erro', canal: 'whatsapp', status: 'aberto', pedido_id: pedidoId, cliente: o.nome ?? null, telefone, criado_em: naLoja(dia, hora), detalhe: '{}', ...o.caso,
    });
  } else {
    const texto = o.texto !== undefined ? o.texto : { atraso: 'Demorou demais.', murcha: 'A batata chegou murcha.', faltou: 'Faltou a bebida.', gosto: 'Não gostei do tempero.' }[motivo];
    await banco.doCardapio(loja, o.nota ?? 2, texto, [dia, hora], { t, pedidoId });
  }
  if (telefone && o.falou !== null) await falou(banco, telefone, o.falou ?? [dia, hora], t);
  return { pedidoId, clienteId, telefone: telefone ?? '', casoId };
}
/** Quantos pedidos a pessoa já fez e de quanto em quanto tempo. O gatilho do banco conta só os gravados aqui. */
export const comHistorico = (banco: BancoDasAvaliacoes, clienteId: string, pedidos: number, cada: number, ate: string): Promise<unknown> =>
  banco.q(`update cliente set total_pedidos = $2, primeiro_pedido_em = $3, ultimo_pedido_em = $4 where id = $1`, [clienteId, pedidos, naLoja(somarDias(ate, -cada * (pedidos - 1)), '20:00'), naLoja(ate, '20:00')]);
/** A pessoa mandou uma mensagem para a loja. */
export const falou = (banco: BancoDasAvaliacoes, telefone: string, q: [string, string], t: string = banco.T): Promise<string> =>
  banco.novo('whatsapp_mensagem', { tenant_id: t, telefone: `55${telefone}`, direcao: 'entrada', tipo: 'text', texto: 'oi', criado_em: naLoja(...q) });
/** Um pedido novo desta pessoa, depois. */
export async function pediuDeNovo(banco: BancoDasAvaliacoes, loja: LojaDoTeste, x: Pick<PessoaDoTeste, 'clienteId' | 'telefone'>, dia: string, o: { status?: string; soPeloTelefone?: boolean } = {}): Promise<string> {
  const id = await banco.pedido(loja, String(9000 + (seguinte += 1)), { canal: 'cardapio', dia, entrou: '20:00' });
  await banco.q(`update pedido_externo set cliente_id = $2, cliente_telefone = $3, status = $4 where id = $1`, [id, o.soPeloTelefone ? null : x.clienteId, x.telefone, o.status ?? 'concluido']);
  return id;
}
export const desculpaJaDada = (
  banco: BancoDasAvaliacoes, loja: LojaDoTeste, x: { pedidoId: string; clienteId?: string; telefone: string }, o: { dia: string; nome?: string | null; valor?: number; por?: string; porId?: string | null; situacao?: string; hora?: string },
): Promise<string> =>
  banco.novo('avaliacao_desculpa', {
    tenant_id: banco.T, unidade_id: loja.id, pedido_id: x.pedidoId, cliente_id: x.clienteId ?? null, chave_telefone: x.telefone, tentativa: randomUUID(), situacao: o.situacao ?? 'mandada', texto: 'Oi. Desculpe.',
    compensacao: o.nome ? 'cupom' : 'nada', brinde_nome: o.nome ?? null, valor_centavos: o.valor ?? 0, vale_ate: o.nome ? somarDias(o.dia, 30) : null, via: 'conversa', dia: o.dia, dada_em: naLoja(o.dia, o.hora ?? '23:00'),
    dada_por: o.porId ?? null, dada_por_nome: o.por ?? 'Marina',
  });

/** Os gerentes do desenho: a Marina, da Loja Centro, e o Paulo, da Loja Norte. */
export interface GerentesDoDesenho {
  Marina: string | null;
  Paulo: string | null;
}
/** As nove pessoas do protótipo. Devolve o pedido de cada uma pelo apelido do desenho. */
export async function osDoDesenho(banco: BancoDasAvaliacoes, gerentes: GerentesDoDesenho = { Marina: randomUUID(), Paulo: randomUUID() }): Promise<{ de: Record<string, PessoaDoTeste>; casos: CasoDoDesenho[] }> {
  const { CASOS: casos, BRINDE } = doPrototipo();
  const de: Record<string, PessoaDoTeste> = {};
  for (const [i, c] of casos.entries()) {
    const loja = c.loja === 'c' ? banco.centro : banco.norte;
    const [dia, hora] = c.q;
    const telefone = telefoneDe(i);
    const clienteId = await banco.novo('cliente', { tenant_id: banco.T, nome: c.nome, telefone });
    const pedidoId = await banco.pedido(loja, c.pedido, { canal: 'cardapio', dia, cliente: c.nome, ...HORAS[c.id] });
    await banco.q(`update pedido_externo set cliente_id = $2, cliente_telefone = $3 where id = $1`, [pedidoId, clienteId, telefone]);
    // A nota fala do que a hora mede; o que só a cozinha sabe chega por um caso, com o que a equipe marcou.
    let casoId: string | null = null;
    const daEquipe = DA_EQUIPE[c.id];
    if (c.m === 'faltou' || c.m === 'frio')
      casoId = await banco.novo('atendimento_chamado', {
        tenant_id: banco.T, unidade_id: loja.id, tipo: 'erro', canal: 'whatsapp', status: daEquipe ? 'resolvido' : 'aberto', pedido_id: pedidoId, cliente: c.nome, telefone, mensagem: daEquipe ? 'Veio errado.' : 'Veio sem a carne.',
        criado_em: naLoja(dia, hora), detalhe: JSON.stringify(daEquipe ? { classificacao: daEquipe } : {}),
      });
    else await banco.doCardapio(loja, c.id === '1' ? 2 : 3, c.m === 'atraso' ? 'Demorou demais.' : 'A batata chegou murcha.', c.q, { pedidoId });
    de[c.id] = { pedidoId, clienteId, telefone, casoId };
    await falou(banco, telefone, c.q);
    if (c.em) {
      const [nome, valor] = BRINDE[c.brinde];
      await desculpaJaDada(banco, loja, de[c.id], { dia: c.em, nome, valor, por: c.por, porId: gerentes[c.por as 'Marina' | 'Paulo'] });
    }
    if (c.volta) await pediuDeNovo(banco, loja, de[c.id], c.volta);
    await comHistorico(banco, clienteId, Number(c.quem[1].split(' ')[0]), CADA[c.quem[0]], c.volta ?? dia);
  }
  return { de, casos };
}
/** A hora de cada passo. Os que o desenho só conta por alto ganham as horas que dão o que ele diz. */
const HORAS: Record<string, Record<string, string>> = {
  1: { entrou: '19:42', prometido: '20:30', saiu: '20:48', entregue: '21:10' }, 2: { entrou: '19:40', pronto: '20:02', saiu: '20:29', entregue: '20:41' }, 6: { entrou: '13:20', pronto: '13:38', entregue: '13:55' },
  3: { entrou: '19:10', pronto: '19:30', saiu: '19:54', entregue: '20:06' }, 4: { entrou: '12:20', entregue: '13:00' }, 8: { entrou: '12:10', entregue: '12:40' }, 9: { entrou: '19:10', prometido: '19:55', entregue: '20:30' },
  5: { entrou: '18:40', entregue: '19:20' }, 7: { entrou: '20:10', entregue: '20:55' },
};
const DA_EQUIPE: Record<string, { motivo: string; produtos: string[] }> = {
  4: { motivo: 'faltou', produtos: ['A bebida'] }, 8: { motivo: 'faltou', produtos: ['O suco'] }, 5: { motivo: 'errado', produtos: [] }, 7: { motivo: 'frio', produtos: ['O lanche'] },
};
export const AMANHA = somarDias(HOJE, 1);
