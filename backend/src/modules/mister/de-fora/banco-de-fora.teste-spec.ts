import { createHash, randomUUID } from 'node:crypto';
import type { AuthUser } from '../../../auth/auth-user';
import { perfilPadrao } from '../../../auth/permissoes';
import { MOTIVO_FORA_DE_VENDA } from '../../../common/fora-de-venda';
import { gerarChave } from '../../../dms/integracao-dms';
import { inserir } from '../../compras-prontas/compras-prontas.semente.teste-spec';
import { doTipo, type SistemaDeFora, type TipoDeFora } from './catalogo';

/* eslint-disable @typescript-eslint/no-explicit-any */

// SÓ PARA SPECS: as empresas inventadas das sugestões de fora, com o que o Regem sabe delas (o estoque, as pausas, os pedidos de manutenção) e as sugestões
// postas direto no banco, cada uma com a hora que a prova quer.

export type Consulta = (texto: string, valores?: unknown[]) => Promise<any[]>;

export const LEITURA = 'pedidos.ler';
export const ENVIAR = 'mister.propostas.enviar';
export const APLICATIVOS_DE_TESTE: Record<SistemaDeFora, string> = { orzuni: 'aplicativo-orzuni-de-teste', gogem: 'aplicativo-gogem-de-teste', regemboard: 'aplicativo-tv-de-teste', regemcast: 'aplicativo-cast-de-teste' };

export interface LojaDaProva {
  T: string;
  lojas: string[];
}
export interface LigacaoDaProva {
  id: string;
  T: string;
  sistema: SistemaDeFora;
  ligacao: string;
}
/** Todos os dias com o mesmo horário. */
export const todoDia = (abre: string, fecha: string): object[] => [0, 1, 2, 3, 4, 5, 6].map((dia) => ({ dia, abre, fecha, ativo: true }));

export type NovaSugestao = {
  tipo?: TipoDeFora;
  loja?: string | null;
  /** Os fatos por cima dos de exemplo. */
  fatos?: Record<string, string | number>;
  produto?: string;
  aberta: Date;
  lida?: Date;
  vence?: Date;
  /** Colunas cruas: a situação, o grupo, quem pediu. */
  mais?: Record<string, unknown>;
};

export class BancoDeFora {
  constructor(readonly q: Consulta) {}

  async empresa(nomes: readonly string[] = ['Loja Centro']): Promise<LojaDaProva> {
    const [e] = await this.q(`insert into empresa (nome) values ($1) returning id::text as id`, [`Empresa das Sugestões ${randomUUID().slice(0, 8)}`]);
    const lojas: string[] = [];
    for (const [i, n] of nomes.entries()) {
      const [u] = await this.q(`insert into unidade (tenant_id, nome, tipo) values ($1, $2, $3) returning id::text as id`, [e.id, n, i === 0 ? 'matriz' : 'filial']);
      lojas.push(u.id);
    }
    return { T: e.id, lojas };
  }
  async pessoa(T: string, nome: string, categoria: 'presidente' | 'gerente' | 'supervisao' | 'execucao', loja: string | null): Promise<AuthUser> {
    const funcao = await inserir(this.q, 'funcao', { tenant_id: T, nome: `${categoria} de ${nome}`, categoria });
    const colaboradorId = await inserir(this.q, 'colaborador', { tenant_id: T, nome, unidade_id: loja, vinculo: 'clt', status: 'ativo', funcao_id: funcao });
    return { tenantId: T, colaboradorId, categoria, nome, unidadeId: loja, permissoes: perfilPadrao(categoria).permissoes } as unknown as AuthUser;
  }
  /** A ligação pronta, com a permissão (ou sem). `loja` nula: a empresa inteira. `falouEm`: a última vez que o sistema falou com o Regem. */
  async ligar(sistema: SistemaDeFora, T: string, loja: string | null, comPermissao = true, falouEm: Date | null = null): Promise<LigacaoDaProva> {
    const { chave, resumo, prefixo } = gerarChave('lg', 'regem');
    const [t] = await this.q(
      `insert into integracao_token_loja (tenant_id, unidade_id, cliente, prefixo, token_hash, escopos, autorizado_por, autorizado_por_nome, autorizado_via, ultimo_uso_em)
       values ($1, $2, $3, $4, $5, $6::text[], $7, 'Presidente Teste', 'console_distribuicao', $8) returning id::text as id`,
      [T, loja, sistema, `rgm_it_${randomUUID().slice(0, 8)}`, `hash-de-teste-${randomUUID()}`, [LEITURA, ...(comPermissao ? [ENVIAR] : [])], randomUUID(), falouEm],
    );
    await this.q(`insert into integracao_ligacao (id, tenant_id, aplicativo, prefixo, segredo_hash) values ($1, $2, $3, $4, $5)`, [t.id, T, APLICATIVOS_DE_TESTE[sistema], prefixo, resumo]);
    return { id: t.id, T, sistema, ligacao: chave };
  }
  /** A loja tirou só esta permissão. */
  semAPermissao = (l: LigacaoDaProva): Promise<any[]> => this.q('update integracao_token_loja set escopos = $2::text[] where id = $1', [l.id, [LEITURA]]);
  async produto(T: string, nome: string, mais: { codigo?: string; loja?: string | null; no_ifood?: boolean } = {}): Promise<{ id: string; codigo: string }> {
    const codigo = mais.codigo ?? `C${randomUUID().slice(0, 8)}`;
    const [p] = await this.q(`insert into produto (tenant_id, unidade_id, nome, codigo, preco_venda, no_ifood) values ($1, $2, $3, $4, 30, $5) returning id::text as id`, [T, mais.loja ?? null, nome, codigo, mais.no_ifood ?? true]);
    return { id: p.id, codigo };
  }

  // ─── O que o Regem sabe ────────────────────────────────────────────────────

  horario = (T: string, loja: string, semana: object[]): Promise<string> => inserir(this.q, 'cardapio_config', { tenant_id: T, unidade_id: loja, token: randomUUID(), horarios: semana });
  acabou = (T: string, loja: string, produto: string, motivo: string | null = null): Promise<unknown> =>
    inserir(this.q, 'produto_pausa_estoque', { tenant_id: T, unidade_id: loja, produto_id: produto, pausado: true, motivo, updated_at: new Date().toISOString() });
  tiradoDeVenda = (T: string, loja: string, produto: string): Promise<unknown> => this.acabou(T, loja, produto, MOTIVO_FORA_DE_VENDA);
  pausadoNoIfood = (produto: string): Promise<any[]> => this.q(`update produto set canais_pausados = '["ifood"]'::jsonb where id = $1`, [produto]);
  inativo = (produto: string): Promise<any[]> => this.q('update produto set ativo = false where id = $1', [produto]);
  deProposito = (T: string, loja: string, produto: string, quietoAte: string | null = null, assunto = 'voltou'): Promise<unknown> =>
    inserir(this.q, 'aplicativo_achado', {
      tenant_id: T, unidade_id: loja, aplicativo: 'ifood', assunto, alvo: produto, produto_id: produto, situacao: 'proposito', visto: {}, leitura_em: new Date().toISOString(), aberto_em: new Date().toISOString(),
      quieto_ate: quietoAte, updated_at: new Date().toISOString(),
    });
  /** A Gestão do catálogo viu que o item voltou e segue pausado no iFood, e avisou. Devolve o aviso dela. */
  async avisadoPelaGestao(T: string, loja: string, produto: string): Promise<string> {
    const agora = new Date().toISOString();
    const achado = await inserir(this.q, 'aplicativo_achado', {
      tenant_id: T, unidade_id: loja, aplicativo: 'ifood', assunto: 'voltou', alvo: produto, produto_id: produto, situacao: 'aberto', visto: {}, leitura_em: agora, aberto_em: agora, updated_at: agora,
    });
    return inserir(this.q, 'mister_aviso', {
      tenant_id: T, unidade_id: loja, tipo: 'aplicativo_produto', chave: `loja:${loja}:voltou`, titulo: 'Voltou, e segue pausado no iFood', dados: { de: 'achado', assunto: 'voltou', ids: [achado] },
    });
  }
  ifoodEmPausa = (T: string, loja: string, ate: Date): Promise<unknown> =>
    inserir(this.q, 'pausa_canal', { tenant_id: T, unidade_id: loja, canal: 'ifood', ate: ate.toISOString(), pausado_em: new Date().toISOString(), created_at: new Date().toISOString(), updated_at: new Date(ate.getTime() - 60_000).toISOString() });
  manutencao = (T: string, loja: string, aparelho: string): Promise<string> =>
    inserir(this.q, 'pedido_manutencao', {
      tenant_id: T, unidade_id: loja, equipamento_ref: aparelho, titulo: 'Parado', fotos: [], prioridade: 'alta', status: 'aberto', created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    });
  /** A loja está no iFood pelo Orzuni: é o que faz a fila guardar o pedido. */
  async noIfoodPeloOrzuni(T: string, lojas: readonly string[]): Promise<void> {
    await inserir(this.q, 'entitlement', { tenant_id: T, modulo: 'ifood_pelo_orzuni', ativo: true });
    for (const loja of lojas) await this.q(`insert into orzuni_ligacao (tenant_id, unidade_id, segredo_cifrado, prefixo) values ($1, $2, 'v1:falso', 'dms_lg_orzuni_teste')`, [T, loja]);
  }
  naFilaDoIfood = (T: string): Promise<any[]> =>
    this.q(`select ref_id::text as produto, tipo, situacao, versao::int as versao, resultado from orzuni_envio where tenant_id = $1 and tipo = 'status_item' order by ref_id`, [T]);
  /** O iFood respondeu o que estava na fila. */
  ifoodRespondeu = (T: string, resultado: string, produto: string | null = null): Promise<any[]> =>
    this.q(
      `update orzuni_envio set situacao = 'feito', resultado = $2, enviado_em = clock_timestamp(), resposta = '{"frase": "uma frase do outro sistema"}'::jsonb
        where tenant_id = $1 and tipo = 'status_item' and situacao = 'pendente' and ($3::uuid is null or ref_id = $3::uuid) returning 1`,
      [T, resultado, produto],
    );

  // ─── As sugestões ──────────────────────────────────────────────────────────

  async sugestao(T: string, o: NovaSugestao): Promise<string> {
    const tipo = o.tipo ?? 'cardapio.item_fora_do_ar';
    const { sistema, versao, efeitos } = doTipo(tipo);
    const antes = (min: number): string => new Date(o.aberta.getTime() - min * 60_000).toISOString();
    const base: Record<TipoDeFora, Record<string, string | number>> = {
      'cardapio.item_fora_do_ar': { produto_codigo: 'X1', produto_nome: 'nome de lá', desde: antes(20), motivo: 'pausado' },
      'totem.parado': { aparelho_nome: 'Totem 1', desde: antes(20), motivo: 'sem_sinal' },
      'tv.parada': { aparelho_nome: 'TV do balcão', desde: antes(20), motivo: 'sem_sinal' },
      'campanha.espera_aprovacao': { campanha_nome: 'Combo de sexta', pessoas: 320, desde: antes(120), vence_em: antes(-600) },
    };
    const fatos = { ...base[tipo], ...o.fatos };
    const conteudo = { fatos, opcoes: [{ id: 'fazer', efeito: efeitos[0] }, { id: 'deixar', efeito: null }], ...(o.produto ? { produtoId: o.produto } : {}) };
    const marca = createHash('sha256').update(JSON.stringify([tipo, o.loja ?? null, fatos])).digest('hex');
    const em = o.aberta.toISOString();
    return inserir(this.q, 'sugestao_de_fora', {
      tenant_id: T, unidade_id: o.loja ?? null, produto: sistema, chave: `${sistema}:prova:${randomUUID()}`, tipo, versao, regra: 'da_prova', numero: `n-${randomUUID()}`, conteudo, marca,
      lido_em: (o.lida ?? o.aberta).toISOString(), recebida_em: em, criada_em: em, aberta_em: em, mexida_em: em, vence_em: (o.vence ?? new Date(o.aberta.getTime() + 24 * 60 * 60_000)).toISOString(), situacao: 'aberta',
      ...o.mais,
    });
  }
  /** O conteúdo mudou, como quando o sistema manda fatos novos com a mesma chave. */
  async mudou(id: string, fatos: Record<string, string | number>, lida?: Date): Promise<void> {
    await this.q(
      `update sugestao_de_fora set conteudo = jsonb_set(conteudo, '{fatos}', (conteudo->'fatos') || $2::jsonb), marca = $3, lido_em = coalesce($4, lido_em), mexida_em = clock_timestamp() where id = $1`,
      [id, JSON.stringify(fatos), createHash('sha256').update(randomUUID()).digest('hex'), lida ?? null],
    );
  }
  guardadas = (T: string): Promise<any[]> =>
    this.q(
      `select id::text as id, chave, tipo, situacao, motivo, conteudo, grupo::text as grupo, agrupada_em, unidade_id::text as loja, efeito, pedida_em, pedida_por::text as pedida_por, fechada_em, decidida_por::text as decidida_por,
              mostrada_marca, mostrada_a::text as mostrada_a, vence_em, lido_em, recebida_em
         from sugestao_de_fora where tenant_id = $1 order by criada_em, chave`,
      [T],
    );
  /** "aberta", ou "encerrada:ja_se_sabia", desta. */
  async comoFicou(id: string): Promise<string> {
    const [l] = await this.q(`select situacao, motivo from sugestao_de_fora where id = $1`, [id]);
    return l ? [l.situacao, l.motivo].filter(Boolean).join(':') : 'saiu';
  }
}
