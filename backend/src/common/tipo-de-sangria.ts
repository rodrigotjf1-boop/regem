import { BadRequestException } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import { uuidDeChave } from './id-deterministico';

// OS TIPOS DE SANGRIA (pedido do dono, 27/12/2026; protótipo `mockups/regem-sangrias-e-gastos.html`, SG-1 a SG-10; mig 640): quem tira o
// dinheiro do caixa diz para quê num toque ("Feira", "Diária de entregador"), e o que foi GASTO entra agrupado nos gastos do mês. A
// lista é da empresa, cadastrada em Financeiro › Sangrias e gastos. O que é só guardado (o cofre) continua fora do resultado.

export const NOME_MAXIMO = 40;
export const GRUPO_MAXIMO = 30;
export const TIPOS_ATIVOS_MAXIMO = 20;

/** O grupo do "Pagar entregador" do Delivery, que já sai do caixa com a categoria dele e nunca passou por sangria. */
export const GRUPO_DOS_ENTREGADORES = 'Entregadores';
export const GRUPOS_SUGERIDOS: readonly string[] = [GRUPO_DOS_ENTREGADORES, 'Equipe', 'Compras', 'Serviços', 'Outros'];

export interface TipoSugerido {
  nome: string;
  grupo: string;
  contaComoGasto: boolean;
  pedeDescricao: boolean;
}

/** A lista com que a loja pode começar (SG-2): tirada do que as sangrias de verdade traziam escrito. */
export const TIPOS_SUGERIDOS: readonly TipoSugerido[] = [
  { nome: 'Diária de entregador', grupo: GRUPO_DOS_ENTREGADORES, contaComoGasto: true, pedeDescricao: false },
  { nome: 'Dobra ou hora extra', grupo: 'Equipe', contaComoGasto: true, pedeDescricao: false },
  { nome: 'Passagem', grupo: 'Equipe', contaComoGasto: true, pedeDescricao: false },
  { nome: 'Feira', grupo: 'Compras', contaComoGasto: true, pedeDescricao: false },
  { nome: 'Compra de item ou utensílio', grupo: 'Compras', contaComoGasto: true, pedeDescricao: true },
  { nome: 'Retirada do lixo', grupo: 'Serviços', contaComoGasto: true, pedeDescricao: false },
  { nome: 'Devolução ao cliente', grupo: 'Outros', contaComoGasto: true, pedeDescricao: true },
  { nome: 'Pagamento específico', grupo: 'Outros', contaComoGasto: true, pedeDescricao: true },
  { nome: 'Retirada para o cofre', grupo: '', contaComoGasto: false, pedeDescricao: false },
];

/** O id do tipo sugerido sai da empresa e do nome: dois toques em "Começar com estes" criam a lista uma vez só. */
export const idDoTipoSugerido = (tenantId: string, nome: string): string => uuidDeChave('tipo-de-sangria', tenantId, nome);

/** Um texto de uma linha, sem espaço sobrando. Vazio, com letra de controle ou acima do limite: 400 com o motivo. */
export function textoDoTipo(v: unknown, campo: 'nome' | 'grupo'): string {
  const maximo = campo === 'nome' ? NOME_MAXIMO : GRUPO_MAXIMO;
  if (typeof v !== 'string') throw new BadRequestException(`Escreva o ${campo} do tipo.`);
  const limpo = v.replace(/\s+/g, ' ').trim();
  if (!limpo) throw new BadRequestException(`Escreva o ${campo} do tipo.`);
  if (limpo.length > maximo) throw new BadRequestException(`O ${campo} tem de ter até ${maximo} letras.`);
  return limpo;
}

/** A chave que diz se dois nomes são o mesmo: sem acento, sem maiúscula. "Feira" e "feira " são um tipo só. */
export const chaveDoNome = (nome: string): string =>
  nome.normalize('NFD').replace(/\p{M}/gu, '').replace(/\s+/g, ' ').trim().toLowerCase();

/** O motivo que vai ao papel e ao Mister: o tipo e o que a pessoa escreveu. "Feira - tomate e alface". */
export function motivoDaSangria(tipo: string | null | undefined, texto: string | null | undefined): string | null {
  const escrito = String(texto ?? '').trim();
  if (!tipo) return escrito || null;
  return escrito ? `${tipo} - ${escrito}` : tipo;
}

/**
 * A sangria com o tipo que VALE: o dito depois na tela (`sangria_correcao`) vence o escolhido no caixa. `l` é o apelido do
 * `lancamento_caixa` na consulta de quem chama; o tipo sai em `ts` (nulo = sem tipo).
 */
export function juntarTipoDaSangria(l: string): SQL {
  const a = sql.raw(l);
  return sql`
    left join sangria_correcao sc on ${a}.categoria = 'sangria' and sc.id = ${a}.id and sc.tenant_id = ${a}.tenant_id
    left join tipo_sangria ts on ${a}.categoria = 'sangria' and ts.id = coalesce(sc.tipo_sangria_id, ${a}.tipo_sangria_id) and ts.tenant_id = ${a}.tenant_id`;
}

/** A sangria que é gasto (SG-5): tem tipo, e o tipo conta como gasto. Sem tipo ou guardada, o dinheiro só mudou de lugar. */
export const SANGRIA_E_GASTO: SQL = sql`coalesce(ts.conta_como_gasto, false)`;
