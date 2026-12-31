import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AuthUser } from '../../auth/auth-user';
import { sinal, type CodigoDoSinal } from '../../common/triagem';
import { BancoDaSaude } from '../saude-trabalho/banco-da-saude.teste-spec';
import type { LinhaDaConferencia, LojaDoTeste } from '../prazos-pessoas/banco-dos-prazos.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O banco de verdade da segurança dos alimentos: o da Saúde e segurança (schema próprio, as mesmas empresas, lojas e pessoas) com as
// tabelas daqui por cima, as regras por cidade dos Vencimentos (605), a memória do atendente (519) e o aviso ao gerente pelo WhatsApp (375 e 538). O caso do Atendimento, o
// estoque, as compras, a tarefa e o documento são do banco dividido, e a empresa daqui só enxerga o que é dela.

export { codigos, recusaDe, recusou, SO_O_RELOGIO, URL_PG, type LojaDoTeste } from '../saude-trabalho/banco-da-saude.teste-spec';

export const DESTA_FRENTE = '637_alimentos_equipe_e_casos';

/** O dia e a hora do desenho: 19/01/2027, 10:40 no Rio e em São Paulo. */
export const HOJE = '2027-01-19';
export const AGORA = new Date('2027-01-19T13:40:00Z');

/** Do schema da spec, dos filhos para os pais. */
const DAQUI = [
  'alimentos_fora_de_venda', 'alimentos_caso_passo', 'alimentos_lote', 'alimentos_recolhido', 'alimentos_cruzamento', 'alimentos_pin', 'alimentos_assinatura',
  'alimentos_procedimento',
  'alimentos_pia', 'alimentos_fora_da_comida', 'alimentos_mandado', 'sst_curso', 'alimentos_funcao', 'alimentos_config', 'aviso_gestor_whatsapp', 'gestor_whatsapp', 'robo_config',
  'whatsapp_mensagem', 'atendente_turno',
];
/** Do banco dividido com as outras specs, dos filhos para os pais: só as linhas das empresas daqui. */
const DO_BANCO_DIVIDIDO = [
  'producao_pedido_item', 'producao_pedido', 'pedido_externo', 'comanda_item_complemento', 'comanda_item', 'comanda', 'atendimento_chamado', 'ciencia', 'documento_controlado',
  'tarefa_instancia', 'tarefa_def', 'movimento_lote', 'movimento_estoque', 'recebimento_item', 'lote', 'recebimento', 'compra_item', 'compra_lista', 'produto_pausa_estoque',
  'produto_combo_item', 'produto', 'ficha_ingrediente', 'ficha_tecnica', 'item_estoque', 'fornecedor', 'cozinha_decisao', 'cozinha_medida', 'cozinha_rotina', 'cozinha_oleo',
  'cozinha_esfriamento', 'cozinha_amostra', 'cozinha_config', 'aparelho', 'integracao', 'fiscal_config', 'desperdicio', 'vistoria',
];

/** Quem mexe na tela. */
export interface QuemMexe {
  presidente: AuthUser;
  /** Das duas lojas do desenho. São PJ: eles mesmos não entram na lista de quem tem exame. */
  gerente: AuthUser;
  gerenteDoNorte: AuthUser;
  supervisora: AuthUser;
}

export class BancoDosAlimentos extends BancoDaSaude {
  conferenciaDosAlimentos: LinhaDaConferencia[] = [];

  override async montar(): Promise<void> {
    await super.montar();
    // A fila do iFood pelo Orzuni (370) é só da nuvem, e o banco das provas é o de uma loja: sem a tabela aqui, estas provas só passavam quando a de
    // outra área já a tinha criado no banco dividido. Só a tabela: os gatilhos dela valeriam para todas as provas.
    const fila = readFileSync(join(__dirname, '../../../../database/migrations/370_orzuni_envio.sql'), 'utf8').match(/^create table if not exists orzuni_envio \([\s\S]*?^\);/m);
    if (!fila) throw new Error('não achei a tabela orzuni_envio na 370');
    await this.q(fila[0]);
    for (const nome of ['375_gestor_whatsapp', '519_atendente_turno', '538_triagem_aviso_por_nivel', '605_vencimento_regra_cidade', DESTA_FRENTE]) await this.aplicar(nome);
    const r = await this.aplicar(DESTA_FRENTE);
    this.conferenciaDosAlimentos = (Array.isArray(r) ? r[r.length - 1] : r).rows;
  }

  override async limpar(): Promise<void> {
    const delas = [[this.T, this.T2]];
    for (const t of DAQUI) await this.q(`delete from ${t} where tenant_id = any($1::uuid[])`, delas);
    await this.q(`delete from anvisa_aviso`);
    await this.q(`delete from anvisa_leitura`);
    await this.q(`delete from vencimento_regra`);
    for (const t of DO_BANCO_DIVIDIDO) await this.q(`delete from ${t} where tenant_id = any($1::uuid[])`, delas);
    await super.limpar();
    // As duas lojas do desenho: a do Rio, que segue a regra nacional, e a de Campinas, que tem a regra do estado.
    for (const [loja, uf, municipio, codigo] of [[this.centro.id, 'RJ', 'Rio de Janeiro', 3304557], [this.norte.id, 'SP', 'Campinas', 3509502]])
      await this.q(`insert into fiscal_config (tenant_id, unidade_id, uf, municipio, codigo_municipio) values ($1, $2, $3, $4, $5)`, [this.T, loja, uf, municipio, codigo]);
  }

  override async desmontar(): Promise<void> {
    for (const t of DO_BANCO_DIVIDIDO) await this.admin?.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [[this.T, this.T2]]).catch(() => {});
    await super.desmontar();
  }

  async quemMexe(): Promise<QuemMexe> {
    const { T, centro, norte } = this;
    return {
      presidente: await this.usuario(T, 'Paula Presidente', 'presidente', null),
      gerente: await this.usuario(T, 'Gil Gerente', 'gerente', centro),
      gerenteDoNorte: await this.usuario(T, 'Nara Gerente', 'gerente', norte),
      supervisora: await this.usuario(T, 'Sônia Supervisora', 'supervisao', centro),
    };
  }

  /** O que a trilha guarda de uma ação daqui, da mais nova à mais antiga. */
  trilhaDaqui = (acao: string): Promise<any[]> =>
    this.q(`select detalhe, entidade_id::text as de, unidade_id::text as loja from audit_log where tenant_id = $1 and acao = $2 order by seq desc limit 5`, [this.T, `alimentos_${acao}`]);

  // ─── O estoque, a compra e o prato ─────────────────────────────────────────────────────

  async insumo(nome: string, o: { t?: string; marcas?: string[]; unidade?: string; comercial?: string; ficha?: string } = {}): Promise<string> {
    return this.novo('item_estoque', {
      tenant_id: o.t ?? this.T, nome, nome_comercial: o.comercial ?? null, unidade_medida: o.unidade ?? 'UN', marcas: JSON.stringify(o.marcas ?? []), ficha_id: o.ficha ?? null,
    });
  }

  /**
   * Uma compra recebida: o pedido, a entrada no estoque e, com `sobra`, o lote dela e o que já saiu dele. `loja` nula: ficou sem loja. A marca é
   * a que veio na entrega.
   */
  async compra(
    item: string, dia: string,
    o: { t?: string; quantidade?: number; marca?: string | null; loja?: LojaDoTeste | null; fornecedor?: string | null; sobra?: number; codigo?: string; custo?: number } = {},
  ): Promise<{ lista: string; doPedido: string; entrada: string; lote: string | null }> {
    const t = o.t ?? this.T;
    const quantidade = o.quantidade ?? 6;
    const loja = o.loja === undefined ? this.centro.id : (o.loja?.id ?? null);
    const fornecedor = o.fornecedor ? await this.novo('fornecedor', { tenant_id: t, nome: o.fornecedor }) : null;
    const lista = await this.novo('compra_lista', { tenant_id: t, unidade_id: loja, nome: `Pedido de ${dia}`, fornecedor_id: fornecedor, status: 'recebida' });
    const doPedido = await this.novo('compra_item', { tenant_id: t, lista_id: lista, item_id: item, quantidade, qtd_recebida: quantidade, marca_recebida: o.marca ?? null });
    const entrada = await this.novo('movimento_estoque', {
      tenant_id: t, unidade_id: loja, item_id: item, tipo: 'entrada', motivo: 'compra', quantidade, custo_unitario: o.custo ?? 10, data: dia, ref_tipo: 'compra_item', ref_id: doPedido,
    });
    if (o.sobra === undefined) return { lista, doPedido, entrada, lote: null };
    const lote = await this.novo('lote', { tenant_id: t, unidade_id: loja, item_id: item, compra_item_id: doPedido, quantidade, entrada: dia, codigo: o.codigo ?? null });
    if (o.sobra < quantidade) await this.uso(item, quantidade - o.sobra, { t, loja, lote, dia });
    return { lista, doPedido, entrada, lote };
  }

  /** O estoque do desenho: a pimenta (duas compras, sobram 3), o orégano (sobram 3) e o leite de coco (acabou). */
  async estoqueDoDesenho(): Promise<{ pimenta: string; oregano: string; coco: string }> {
    const [p, o, c] = [await this.insumo('Pimenta-do-reino moída', { marcas: ['Sabor da Serra'], unidade: 'pote' }), await this.insumo('Orégano', { unidade: 'pacote' }), await this.insumo('Leite de coco', { marcas: ['Praia Mansa'] })];
    await this.compra(p, '2026-11-10', { fornecedor: 'Distribuidora Boa Mesa', sobra: 0 });
    await this.compra(p, '2026-12-08', { fornecedor: 'Distribuidora Boa Mesa', sobra: 3 });
    await this.compra(o, '2026-12-01', { quantidade: 4, marca: 'Campo Fino', sobra: 3, codigo: 'CF-2211' });
    await this.compra(c, '2026-09-22', { sobra: 0 });
    return { pimenta: p, oregano: o, coco: c };
  }
  /** O que a cozinha usou, tirado do lote quando se sabe qual. */
  async uso(item: string, quantidade: number, o: { t?: string; loja?: string | null; lote?: string; dia?: string } = {}): Promise<void> {
    const t = o.t ?? this.T;
    const saida = await this.novo('movimento_estoque', {
      tenant_id: t, unidade_id: o.loja === undefined ? this.centro.id : o.loja, item_id: item, tipo: 'saida', motivo: 'consumo', quantidade, data: o.dia ?? HOJE,
    });
    if (o.lote) await this.novo('movimento_lote', { tenant_id: t, movimento_id: saida, lote_id: o.lote, quantidade });
  }

  async produto(nome: string, o: { t?: string; tipo?: string; ficha?: string; item?: string; preco?: number; codigo?: string } = {}): Promise<string> {
    return this.novo('produto', {
      tenant_id: o.t ?? this.T, nome, tipo: o.tipo ?? 'produzido', ficha_id: o.ficha ?? null, item_id: o.item ?? null, preco_venda: o.preco ?? 30, codigo: o.codigo ?? null,
    });
  }

  /** Um caso do Atendimento, com os sinais como a triagem os grava (objetos). Com o `passou_mal`, é o que abre o painel. */
  async caso(o: { loja?: LojaDoTeste | null; canal?: string; t?: string; sinais?: CodigoDoSinal[]; telefone?: string | null; cliente?: string | null; pedidoId?: string | null; numero?: string | null; status?: string; em?: string; mensagem?: string }): Promise<string> {
    return this.novo('atendimento_chamado', {
      id: randomUUID(), tenant_id: o.t ?? this.T, unidade_id: o.loja === undefined ? this.centro.id : (o.loja?.id ?? null), tipo: 'reclamacao', canal: o.canal ?? 'whatsapp', status: o.status ?? 'aberto', cliente: o.cliente ?? null, telefone: o.telefone ?? null,
      pedido_id: o.pedidoId ?? null, pedido_numero: o.numero ?? null, mensagem: o.mensagem ?? null, sinais: JSON.stringify((o.sinais ?? ['passou_mal']).map((codigo) => sinal(codigo as CodigoDoSinal))), nivel: 1,
      criado_em: o.em ?? AGORA.toISOString(),
    });
  }
}
