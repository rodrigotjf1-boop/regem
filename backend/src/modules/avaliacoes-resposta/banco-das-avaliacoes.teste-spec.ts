import { randomUUID } from 'node:crypto';
import { EventEmitter2 } from '@nestjs/event-emitter';
import type { AuthUser } from '../../auth/auth-user';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { BancoDosPrazos, type LinhaDaConferencia, type LojaDoTeste } from '../prazos-pessoas/banco-dos-prazos.teste-spec';
import { AvaliacoesService } from './avaliacoes.service';
import { MotivosService } from './motivos/motivos.service';
import { doPrototipo, type NotaDoDesenho } from './prototipo.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O banco de verdade das avaliações com resposta: o dos Prazos (schema próprio, as mesmas empresas, lojas e pessoas) com a nota do cardápio
// (453), os ajustes do atendente (342 e 380), o prazo do pedido (560) e as daqui (647 e 662) por cima; e, para a desculpa, a conversa do
// WhatsApp, os modelos dela, o preço da mensagem, o SAIR, a escolha do cliente e o Clube. O pedido, o cliente, o cupom, o cardápio, o caso do
// Atendimento e a integração são do banco dividido, e a empresa daqui só enxerga o que é dela.

export { recusaDe, SO_O_RELOGIO, URL_PG, type LojaDoTeste } from '../prazos-pessoas/banco-dos-prazos.teste-spec';

export const DESTA_FRENTE = '647_avaliacoes_com_resposta';
/** Quem teve problema, o livro das desculpas, o registro do mês e os ajustes. */
export const A_DOS_PROBLEMAS = '662_quem_teve_problema';

/** O que a desculpa usa e só existe na nuvem, na ordem em que ela recebeu. */
const DA_DESCULPA = [
  '195_campanhas', '215_whatsapp_mensagem', '225_whatsapp_numero', '226_campanha_marketing', '227_whatsapp_template', '228_campanha_ab_cliques', '229_whatsapp_template_botoes_carrossel',
  '236_whatsapp_template_evento', '239_whatsapp_template_cabecalho_midia', '240_whatsapp_template_lto_cabecalho_var', '300_marketing_consentimento', '356_relacionamento_automaticas',
  '357_aniversario_do_cliente', '445_whatsapp_gasto', '448_whatsapp_gasto_fonte', '459_perfil_do_cliente', '471_clube_de_recompra_base', '474_clube_premio_surpresa', '479_clube_album_meta_desde',
];

/** O dia e a hora do desenho: 14/01/2027, 10:00 na loja. */
export const HOJE = '2027-01-14';
export const AGORA = new Date('2027-01-14T13:00:00Z');
/** A hora da loja num instante do banco. */
export const naLoja = (dia: string, hora: string): string => new Date(`${dia}T${hora}:00-03:00`).toISOString();

const DAQUI = [
  'avaliacao_motivo_decisao', 'avaliacao_registro', 'avaliacao_reclamacao', 'avaliacao_desculpa', 'avaliacao_problema', 'avaliacao_ajuste',
  'clube_direito', 'clube_premio', 'clube_config', 'cupom_regra', 'cliente_escolha', 'marketing_optout', 'marketing_consentimento', 'whatsapp_mensagem', 'whatsapp_template',
  'whatsapp_gasto', 'whatsapp_gasto_leitura', 'mister_vinculo', 'mister_aprovacao',
  'avaliacao_pin', 'avaliacao_google_pedido', 'avaliacao_google', 'avaliacao_externa', 'pedido_avaliacao', 'pedido_prazo', 'robo_config',
];
/** Dos filhos para os pais. */
const DO_BANCO_DIVIDIDO = ['modulo_ativacao', 'cupom_uso', 'cupom', 'atendimento_chamado', 'pedido_externo', 'comanda_item', 'comanda', 'integracao', 'cliente', 'cardapio_config', 'produto_variacao', 'produto'];

export interface QuemMexe {
  presidente: AuthUser;
  gerente: AuthUser;
  gerenteDoNorte: AuthUser;
  supervisora: AuthUser;
}

export class BancoDasAvaliacoes extends BancoDosPrazos {
  conferenciaDaqui: LinhaDaConferencia[] = [];
  conferenciaDosProblemas: LinhaDaConferencia[] = [];

  override async montar(): Promise<void> {
    await super.montar();
    for (const nome of ['417_mister_numero_e_entrada', '342_robo_pausa_e_config', '380_perfis_do_atendente', '453_pedido_avaliacao', '560_tempo_estimado', ...DA_DESCULPA, DESTA_FRENTE, A_DOS_PROBLEMAS]) await this.aplicar(nome);
    const conferencia = async (nome: string): Promise<LinhaDaConferencia[]> => {
      const r = await this.aplicar(nome);
      return (Array.isArray(r) ? r[r.length - 1] : r).rows;
    };
    this.conferenciaDaqui = await conferencia(DESTA_FRENTE);
    this.conferenciaDosProblemas = await conferencia(A_DOS_PROBLEMAS);
  }

  override async limpar(): Promise<void> {
    await this.esvaziar(DAQUI);
    await this.esvaziar(DO_BANCO_DIVIDIDO);
    await super.limpar();
  }

  override async desmontar(): Promise<void> {
    for (const t of DO_BANCO_DIVIDIDO) await this.admin?.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [[this.T, this.T2]]).catch(() => {});
    await super.desmontar();
  }

  async quemMexe(): Promise<QuemMexe> {
    const { T, centro, norte } = this;
    return {
      presidente: await this.usuario(T, 'Paula Presidente', 'presidente', null), gerente: await this.usuario(T, 'Gil Gerente', 'gerente', centro),
      gerenteDoNorte: await this.usuario(T, 'Nara Gerente', 'gerente', norte), supervisora: await this.usuario(T, 'Sônia Supervisora', 'supervisao', centro),
    };
  }

  auditoria = (): AuditoriaService => new AuditoriaService(this.db);
  /** `mister`: a empresa tem o módulo do Mister? */
  motivos = (o: { mister?: boolean } = {}): MotivosService => new MotivosService(this.db, this.auditoria(), { ativo: async () => o.mister !== false } as any);
  avaliacoes(o: { ia?: boolean; avisos?: any[] } = {}): AvaliacoesService {
    const events = new EventEmitter2();
    events.on('atendimento.mudou', (p) => o.avisos?.push(p));
    return new AvaliacoesService(this.db, this.auditoria(), events, { temAcesso: async () => o.ia !== false } as any, this.motivos());
  }
  /** O que ficou na trilha. Ela não se apaga entre um teste e outro: `u` olha só as linhas da pessoa deste teste. */
  trilha = (acao: string, u?: AuthUser): Promise<any[]> =>
    this.q(
      `select detalhe, unidade_id::text as loja, actor_id::text as quem from audit_log
        where tenant_id = $1 and acao = $2 and ($3::uuid is null or actor_id = $3::uuid) order by seq desc limit 5`,
      [this.T, acao, u?.colaboradorId ?? null],
    );

  // ─── o pedido, a nota e o caso ─────────────────────────────────────────

  /** Um pedido com a hora de cada passo, no relógio da loja (`[dia, hora]`). */
  async pedido(
    loja: LojaDoTeste | null, numero: string,
    o: { t?: string; canal?: string; dia?: string; entrou?: string; pronto?: string; saiu?: string; entregue?: string; prometido?: string; tipo?: string; cliente?: string; externo?: string } = {},
  ): Promise<string> {
    const { t = this.T, canal = 'ifood', dia = '2027-01-13', tipo = 'entrega' } = o;
    const em = (h?: string) => (h ? naLoja(dia, h) : null);
    const id = await this.novo('pedido_externo', {
      tenant_id: t, unidade_id: loja?.id ?? null, canal, external_id: o.externo ?? randomUUID(), display_id: numero, cliente_nome: o.cliente ?? 'Cliente de Teste', tipo, status: 'concluido', total: 40,
      criado_em: em(o.entrou ?? o.pronto ?? '20:00'),
    });
    await this.q(`update pedido_externo set pronto_em = $2, despachado_em = $3, entregue_em = $4 where id = $1`, [id, em(o.pronto), em(o.saiu), em(o.entregue)]);
    if (o.prometido)
      await this.novo('pedido_prazo', { pedido_id: id, tenant_id: t, unidade_id: loja?.id ?? null, canal, tipo, modo: 'loja', pedido_em: em(o.entrou ?? '20:00'), prometido_ate: em(o.prometido) });
    return id;
  }

  async caso(o: { t?: string; loja?: LojaDoTeste | null; canal?: string; externo?: string | null; status?: string; decisao?: string | null; detalhe?: unknown; pedidoId?: string | null } = {}): Promise<string> {
    return this.novo('atendimento_chamado', {
      tenant_id: o.t ?? this.T, unidade_id: o.loja === undefined ? this.centro.id : (o.loja?.id ?? null), tipo: 'avaliacao', canal: o.canal ?? 'ifood', status: o.status ?? 'aberto',
      decisao: o.decisao ?? null, externo_id: o.externo ?? null, pedido_id: o.pedidoId ?? null, detalhe: JSON.stringify(o.detalhe ?? {}),
    });
  }

  /** Uma avaliação de fora, como a leitura do lugar a guardaria. */
  async deFora(lugar: 'ifood' | 'google', loja: LojaDoTeste | null, nota: number, texto: string | null, q: [string, string], o: Record<string, unknown> & { t?: string } = {}): Promise<string> {
    const { t = this.T, ...resto } = o;
    return this.novo('avaliacao_externa', {
      tenant_id: t, unidade_id: loja?.id ?? null, lugar, externo_id: `av-${randomUUID()}`, nota, texto, avaliada_em: naLoja(...q), no_lugar: 'aberta', ...resto,
    });
  }
  async doCardapio(loja: LojaDoTeste, nota: number, texto: string | null, q: [string, string], o: { t?: string; pedidoId?: string; casoId?: string; pesou?: string[] } = {}): Promise<string> {
    return this.novo('pedido_avaliacao', {
      tenant_id: o.t ?? this.T, unidade_id: loja.id, pedido_id: o.pedidoId ?? randomUUID(), nota, comentario: texto, origem: 'pagina', chamado_id: o.casoId ?? null, pesou: o.pesou ?? [], criado_em: naLoja(...q),
    });
  }

  /** As 13 avaliações do protótipo, gravadas pelas tabelas de onde o servidor as lê. Devolve o id de cada uma pelo apelido do desenho. */
  async asDoDesenho(): Promise<{ ids: Record<string, string>; notas: NotaDoDesenho[] }> {
    const { NOTAS: notas } = doPrototipo();
    const ids: Record<string, string> = {};
    for (const n of notas) {
      const loja = n.loja === 'c' ? this.centro : this.norte;
      const hora = (re: RegExp) => n.fatos?.find((f) => re.test(f[1]))?.[0];
      const pronto = hora(/^Ficou pronto/);
      // Os do cardápio só dizem a espera: o pedido ficou pronto às 19:30 e saiu tantos minutos depois.
      const saiu = n.fatos ? hora(/^Saiu/) : n.espera ? `19:${30 + n.espera}`.replace(/19:(\d\d)$/, (_, m) => (Number(m) < 60 ? `19:${m}` : `20:${String(Number(m) - 60).padStart(2, '0')}`)) : undefined;
      const pedidoId = n.pedido
        ? await this.pedido(loja, n.pedido, { canal: n.lugar === 'ifood' ? 'ifood' : 'cardapio', dia: n.q[0], entrou: hora(/^O pedido entrou/) ?? '19:20', pronto: pronto ?? (n.espera ? '19:30' : undefined), saiu, entregue: hora(/^Foi entregue/) })
        : undefined;
      if (n.lugar === 'regem') {
        const casoId = n.sit === 'equipe' ? await this.caso({ loja, canal: 'whatsapp', pedidoId }) : undefined;
        ids[n.id] = await this.doCardapio(loja, n.nota, n.txt || null, n.q, { pedidoId, casoId });
      } else
        ids[n.id] = await this.deFora(n.lugar, loja, n.nota, n.txt || null, n.q, {
          pedido_id: pedidoId ?? null, pedido_numero: n.pedido || null, proposta: n.sit === 'responder' ? n.resp : null,
          ...(n.sit === 'respondida' ? { no_lugar: 'respondida', resposta: n.resp, respondida_em: naLoja(n.em!, '10:00'), respondida_por_nome: 'Paula Presidente' } : {}),
        });
    }
    return { ids, notas };
  }

  async linhaDe(id: string): Promise<any> {
    return (await this.q(`select * from avaliacao_externa where id = $1`, [id]))[0];
  }

  /** A integração do iFood desta empresa, com a fila das avaliações ligada. */
  async ifoodLigado(config: Record<string, unknown> = {}, loja: LojaDoTeste | null = null): Promise<string> {
    return this.novo('integracao', { tenant_id: this.T, unidade_id: loja?.id ?? null, canal: 'ifood', ativo: true, merchant_id: `m-${randomUUID()}`, client_id: 'cliente-do-teste', client_secret: 'segredo-do-teste', config: JSON.stringify({ atendimentoIfood: { avaliacoes: true }, ...config }) });
  }
}
