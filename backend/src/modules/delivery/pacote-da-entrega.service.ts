import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { gravarOuEncaminharImpressao } from '../../common/impressao-destino';
import { textoNaVia } from '../../common/texto-na-via';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { lerAlergenosDoCardapio } from '../cardapio/alergenos-do-cardapio';
import { conflito, linhas, lojaDaEscrita, lojasVisiveis, podeMudar } from '../cozinha/cozinha.comum';
import { estadoDaTela } from '../cozinha/estado-da-tela';
import { ProducaoPedidoService } from '../producao-pedido/producao-pedido.service';
import { blocoDoPacote, etiquetasDoPacote, type PratoDoPacote, regraDoPacote } from './bloco-do-pacote';
import { perfilEfetivo } from './cupom-perfis';
import { DeliveryService } from './delivery.service';
import { cabecaDaEtiqueta, lerAjusteDoPacote } from './pacote-da-via';

/** De quantos produtos sai o exemplo: basta achar dois com aviso, sem ler o cardápio inteiro. */
const PROCURAR_EM = 40;

/**
 * O CARTÃO "O PACOTE DA ENTREGA" de Avisos ao cliente (`mockups/regem-seguranca-dos-alimentos.html`): o que a regra do estado pede, se a
 * loja já ligou a frase, um exemplo com os pratos dela e o papel de teste. Quem liga é Configurações › Cozinha e alimentos.
 */
@Injectable()
export class PacoteDaEntregaService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly producao: ProducaoPedidoService,
    private readonly delivery: DeliveryService,
  ) {}

  async ler(u: AuthUser, unidade: string | null) {
    const visiveis = await lojasVisiveis(this.db, u, unidade);
    const { uf, hoje } = await estadoDaTela(this.db, u.tenantId, unidade, 'pacote_frase');
    const lojas: { id: string; nome: string; ligada: boolean; impressora: string | null; foraDeUso: boolean }[] = [];
    for (const { id, nome } of visiveis) {
      const a = await lerAjusteDoPacote(this.db, u.tenantId, id);
      lojas.push({ id, nome, ligada: a.ligado, impressora: a.impressora?.nome ?? null, foraDeUso: a.foraDeUso });
    }
    const { loja, pratos, linhas: bloco } = await this.exemplo(u.tenantId, visiveis[0]?.id ?? null);
    return { regra: regraDoPacote(uf, hoje), lojas, exemplo: { titulo: 'Pedido 4830', loja, pratos, linhas: bloco }, podeMudar: podeMudar(u) };
  }

  /** O papel de teste, onde o bloco vai sair: na etiquetadora escolhida ou na impressora da via do delivery. Sai também com a frase desligada. */
  async imprimirTeste(u: AuthUser, unidade: string | null, lojaId: string | undefined) {
    const { id: unidadeId } = await lojaDaEscrita(this.db, u, unidade, lojaId);
    const { impressora } = await lerAjusteDoPacote(this.db, u.tenantId, unidadeId);
    const { loja, tamanho, pratos, linhas: bloco } = await this.exemplo(u.tenantId, unidadeId);
    if (impressora) {
      const etiquetas = etiquetasDoPacote({ titulo: 'TESTE', loja, canal: null, pratos, linhas: bloco, tamanho, linguagem: impressora.linguagem });
      const foi = await this.db.transaction(async (tx) => {
        let onde: 'local' | 'servidor_local' = 'local';
        for (const conteudo of etiquetas) onde = await gravarOuEncaminharImpressao(tx, { tenantId: u.tenantId, unidadeId, equipamentoId: impressora.id, via: 'etiqueta', conteudo });
        return onde;
      });
      return { impressoras: [impressora.nome], aviso: foi === 'servidor_local' ? 'Quem imprime é o servidor da loja: confira se o papel saiu.' : null };
    }
    const cfg = (await this.delivery.getConfig(u.tenantId, unidadeId)) as { cupomPerfis?: { entregador?: object } | null };
    const conteudo = ['@CB *** TESTE ***', '@CB Pacote da entrega', ...bloco.map((l) => `@CB ${textoNaVia(l)}`)].join('\n');
    const r = await this.producao.enfileirarViaCliente(
      u.tenantId, unidadeId, null, conteudo, null, null, 'teste',
      perfilEfetivo('entregador', cfg.cupomPerfis?.entregador).impressoras,
      { documento: 'delivery', peloServidorDaLoja: true },
    );
    if (!r.enfileirados) throw conflito(r.aviso ?? 'Esta loja não tem impressora de cupom em uso.', 'SEM_IMPRESSORA');
    return { impressoras: r.impressoras, aviso: r.aviso };
  }

  /** Dois pratos da própria loja, de preferência com o que avisar; a loja sem nenhum produto fica só com as duas frases. */
  private async exemplo(tenantId: string, lojaId: string | null) {
    const produtos = linhas(
      await this.db.execute(sql`
        select p.id::text as id, p.nome from produto p
         where p.tenant_id = ${tenantId}::uuid and p.deleted_at is null and p.ativo and (p.unidade_id is null or p.unidade_id = ${lojaId}::uuid)
         order by (p.ficha_id is not null or p.alergenos_ajuste is not null) desc, lower(p.nome) collate "C", p.id limit ${PROCURAR_EM}`),
    ).map((p) => ({ id: String(p.id), nome: String(p.nome) }));
    const avisos = await lerAlergenosDoCardapio(this.db, tenantId, { produtoIds: produtos.map((p) => p.id) });
    const todos: PratoDoPacote[] = produtos.map((p) => ({ nome: p.nome, avisos: avisos.get(p.id) ?? null }));
    const comAviso = todos.filter((p) => p.avisos?.aviso === 'ok' && p.avisos.contem.length > 0);
    const escolhidos = [...comAviso, ...todos.filter((p) => !comAviso.includes(p))].slice(0, 2);
    const { loja, tamanho } = await cabecaDaEtiqueta(this.db, tenantId, lojaId);
    return { loja, tamanho, pratos: escolhidos.map((p) => p.nome), linhas: blocoDoPacote(escolhidos) };
  }
}
