import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { AcrescentaOpcaoIntegracao, RetiraOpcaoIntegracao } from './catalogo-integracao.dto';

// Formato da rota da FILA DE PRODUÇÃO da API de integração (Farol — escopo `producao.ler`) — só
// para o contrato OpenAPI (`docs/openapi.json`). O contrato em palavras está em
// `docs/integracao-farol.md`. Nenhum campo aqui é do cliente (nome, telefone, CPF, mesa, senha de
// retirada) nem de dinheiro.

export class VariacaoDoItemIntegracao {
  @ApiProperty({ description: 'A variação escolhida na venda. O id muda quando o produto é salvo de novo: use o nome ou o código.' })
  id!: string;

  @ApiProperty({ nullable: true, type: String })
  nome!: string | null;

  @ApiProperty({ nullable: true, type: String })
  codigo!: string | null;

  @ApiProperty({ nullable: true, type: Number, description: 'Quanto da ficha do produto a variação usa (1 = a ficha inteira).' })
  fator_ficha!: number | null;
}

export class EscolhaDoItemIntegracao {
  @ApiProperty({ enum: ['adicionar', 'remover'] })
  tipo!: string;

  @ApiProperty({
    nullable: true,
    type: String,
    description: 'A opção reutilizável de onde a escolha saiu — id fixo, o mesmo `opcao_id` do catálogo. null = opção criada só naquele produto.',
  })
  opcao_id!: string | null;

  @ApiProperty({ description: 'O nome da escolha como foi vendida.' })
  nome!: string;

  @ApiProperty({ description: 'Quantas vezes a escolha foi feita neste item ("+1 bacon" duas vezes = 2).' })
  vezes!: number;

  @ApiProperty({ nullable: true, type: () => AcrescentaOpcaoIntegracao, description: 'O que cada vez acrescentou, como ficou gravado na venda.' })
  acrescenta!: AcrescentaOpcaoIntegracao | null;

  @ApiProperty({ nullable: true, type: () => RetiraOpcaoIntegracao, description: 'O ingrediente da ficha que a escolha tirou.' })
  retira!: RetiraOpcaoIntegracao | null;
}

export class ItemProducaoIntegracao {
  @ApiProperty()
  id!: string;

  @ApiProperty({ nullable: true, type: String, description: 'O produto do catálogo. null = item retirado da venda depois de pedido.' })
  produto_id!: string | null;

  @ApiProperty({ nullable: true, type: String, description: 'A ficha técnica do produto no momento da venda.' })
  ficha_id!: string | null;

  @ApiProperty({ nullable: true, type: () => VariacaoDoItemIntegracao })
  variacao!: VariacaoDoItemIntegracao | null;

  @ApiProperty({ description: 'O texto que a cozinha lê: o produto, ou "Produto · Variação".' })
  descricao!: string;

  @ApiProperty()
  quantidade!: number;

  @ApiProperty({ nullable: true, type: String, description: 'A observação do item, como foi escrita ("sem cebola", "bem passado").' })
  observacao!: string | null;

  @ApiProperty({ description: 'O item foi retirado do pedido depois de entrar na fila.' })
  removido!: boolean;

  @ApiProperty({ nullable: true, type: String, description: 'As escolhas em texto, como a cozinha lê: "+ 2x Bacon · sem Cebola".' })
  adicionais_texto!: string | null;

  @ApiProperty({ type: [EscolhaDoItemIntegracao] })
  adicionais!: EscolhaDoItemIntegracao[];
}

export class KdsDaLojaIntegracao {
  @ApiProperty({ description: 'O KDS — o mesmo id de `kds_id` nos pedidos e nas passagens.' })
  id!: string;

  @ApiProperty({ description: 'O nome que a loja deu ao KDS ("Montagem balcão").' })
  nome!: string;

  @ApiProperty({ description: 'false = o KDS está desligado: não recebe pedido novo, mas um pedido da janela pode ter passado por ele.' })
  ativo!: boolean;

  @ApiProperty({
    nullable: true,
    type: String,
    enum: ['balcao', 'delivery'],
    description:
      'Os pedidos que o KDS recebe: `delivery` = os de `origem` "delivery"; `balcao` = todos os outros (balcão, mesa, comanda, totem e retirada). null = os dois.',
  })
  canal!: string | null;

  @ApiProperty({
    nullable: true,
    type: String,
    description: 'O KDS para onde o pedido segue quando fica pronto neste (o desligado no meio do caminho é pulado). null = termina neste.',
  })
  vai_para!: string | null;
}

export class PassagemDoPedidoIntegracao {
  @ApiProperty({ description: 'O KDS em que o pedido ficou pronto e de onde seguiu para o próximo.' })
  kds_id!: string;

  @ApiProperty({ format: 'date-time', description: 'Quando a cozinha tocou em "Pronto" naquele KDS.' })
  pronto_em!: string;

  @ApiProperty({
    nullable: true,
    type: String,
    enum: ['par', 'impar'],
    description:
      'De que lado o pedido estava, com a tela do KDS dividida em pares e ímpares (cada lado é uma bancada). null = a tela estava inteira, ou a loja ainda não tem a versão que grava o lado.',
  })
  lado!: string | null;

  @ApiProperty({ description: 'true = quem deu o "Pronto" foi o despacho, e não o KDS: a hora não é a de quem montou.' })
  forcado!: boolean;
}

export class PedidoProducaoIntegracao {
  @ApiProperty()
  id!: string;

  @ApiProperty({ nullable: true, type: Number, description: 'O número do pedido na fila da loja, no dia.' })
  numero!: number | null;

  @ApiProperty({ enum: ['balcao', 'mesa', 'comanda', 'delivery', 'totem'] })
  origem!: string;

  @ApiProperty({ nullable: true, type: String, description: 'O canal de onde o pedido veio, quando veio de fora: "iFood", "Cardápio", "Totem"…' })
  canal!: string | null;

  @ApiProperty({ nullable: true, type: String, enum: ['local', 'viagem'], description: 'Comer na loja ou levar. null = não informado.' })
  consumo!: string | null;

  @ApiProperty({ enum: ['recebido', 'preparo', 'pronto', 'entregue', 'cancelado'] })
  status!: string;

  @ApiProperty({ nullable: true, type: String })
  setor_id!: string | null;

  @ApiProperty({ nullable: true, type: Number, description: 'O maior tempo de preparo entre os produtos do pedido.' })
  tempo_preparo_min!: number | null;

  @ApiProperty({ description: 'O pedido foi alterado depois de entrar na fila.' })
  alterado!: boolean;

  @ApiProperty({ format: 'date-time' })
  criado_em!: string;

  @ApiProperty({ nullable: true, type: String, format: 'date-time' })
  iniciado_em!: string | null;

  @ApiProperty({ nullable: true, type: String, format: 'date-time' })
  pronto_em!: string | null;

  @ApiProperty({ nullable: true, type: String, format: 'date-time' })
  entregue_em!: string | null;

  @ApiProperty({ nullable: true, type: String, format: 'date-time' })
  cancelado_em!: string | null;

  @ApiProperty({
    nullable: true,
    type: String,
    description:
      'O KDS em que o pedido está (ou em que terminou). null = o pedido não foi mandado a um KDS só: aparece em todos os que atendem o canal dele, e o que tocar primeiro em "Pronto" o termina.',
  })
  kds_id!: string | null;

  @ApiProperty({
    type: [PassagemDoPedidoIntegracao],
    description:
      'Os KDS por onde o pedido já passou, na ordem, com a hora do "Pronto" em cada um. O último KDS do caminho não entra aqui: a hora dele é o `pronto_em` do pedido.',
  })
  passagens!: PassagemDoPedidoIntegracao[];

  @ApiProperty({ type: [ItemProducaoIntegracao] })
  itens!: ItemProducaoIntegracao[];
}

export class ProducaoIntegracao {
  @ApiProperty({ description: 'A impressão deste retrato (32 caracteres). Mande de volta em `?versao=`.' })
  versao!: string;

  @ApiProperty({ description: 'false = nada mudou desde a versão informada: os outros campos não vêm.' })
  atualizado!: boolean;

  @ApiPropertyOptional({ description: 'Quando o retrato foi montado (ISO 8601, UTC).' })
  gerado_em?: string;

  @ApiPropertyOptional({ nullable: true, type: String, description: 'A loja do token.' })
  loja_id?: string | null;

  @ApiPropertyOptional({ type: [KdsDaLojaIntegracao], description: 'Os KDS de produção e de despacho da loja, pelo nome.' })
  kds?: KdsDaLojaIntegracao[];

  @ApiPropertyOptional({
    type: [PedidoProducaoIntegracao],
    description: 'Os pedidos em produção (até 24 h de criados) e os concluídos ou cancelados nas últimas 2 horas, na ordem em que entraram.',
  })
  pedidos?: PedidoProducaoIntegracao[];
}
