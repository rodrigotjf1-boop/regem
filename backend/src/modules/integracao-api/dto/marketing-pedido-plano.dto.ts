import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsNumber, IsObject, IsOptional, Max, Min, ValidateNested } from 'class-validator';
import { FORMATOS_DO_PEDIDO, MOTIVOS, RESPOSTAS_DO_LIAME, SITUACOES_DO_PEDIDO } from '../marketing-pedido-plano.regras';
import { IsDataIso, IsInstanteIso, IsLinkDoLiame, IsTextoSeguro } from './marketing-resumo-integracao.dto';

// O FORMATO do pedido de plano pelo Mister (P55, mig 602, escopo `marketing.plano.atender`). TODO campo tem decorador (V100) e a
// rota da resposta confere com o campo desconhecido RECUSADO (422), nunca descartado.

/* eslint-disable @typescript-eslint/no-explicit-any */

// ───────────────────────────── o que a porta entrega ─────────────────────────────

export class FormatoDoPedido {
  @ApiProperty({ enum: FORMATOS_DO_PEDIDO, description: 'O formato da postagem.' }) formato!: string;
  @ApiProperty({ type: Number, minimum: 1, maximum: 100, description: 'Quantas postagens desse formato no período.' }) quantidade!: number;
}

export class QuemPediuOPlano {
  @ApiProperty({ description: 'O nome de quem pediu (um presidente da empresa), até 60 letras.' }) nome!: string;
}

export class PeriodoDoPedido {
  @ApiProperty({ description: 'O primeiro dia do plano pedido (AAAA-MM-DD).' }) inicio!: string;
  @ApiProperty({ description: 'O último dia do plano pedido (AAAA-MM-DD).' }) fim!: string;
}

export class PedidoDePlano {
  @ApiProperty({ format: 'uuid', description: 'O número do pedido: o Liame cria UM plano por número (chegar duas vezes dá o mesmo plano).' }) id!: string;
  @ApiProperty({ format: 'uuid', description: 'A loja do pedido (a do acesso).' }) loja_id!: string;
  @ApiProperty({ enum: SITUACOES_DO_PEDIDO, description: 'aguardando a busca, buscado, pronto, nao_deu, ja_havia ou vencido.' }) situacao!: string;
  @ApiProperty({ description: 'Quando o pedido foi feito (instante ISO 8601).' }) pedido_em!: string;
  @ApiProperty({
    description:
      'Até quando o pedido vale: 1 hora para buscar; buscado, mais 1 hora para responder. Vencido, o Regem recusa a resposta e o ' +
      'plano não deve ser feito.',
  })
  vence_em!: string;
  @ApiPropertyOptional({ type: String, nullable: true, description: 'Quando foi buscado pelo número pela primeira vez.' }) buscado_em!: string | null;
  @ApiProperty({ type: () => QuemPediuOPlano }) pedido_por!: QuemPediuOPlano;
  @ApiProperty({ type: () => PeriodoDoPedido }) periodo!: PeriodoDoPedido;
  @ApiProperty({ type: () => FormatoDoPedido, isArray: true, description: 'Quantas postagens de cada formato.' }) formatos!: FormatoDoPedido[];
  @ApiPropertyOptional({ type: String, nullable: true, description: 'O objetivo do plano atual (a mesma chave do resumo do marketing).' }) objetivo!: string | null;
  @ApiPropertyOptional({ type: String, nullable: true, description: 'O produto em destaque no plano atual (até 80 letras).' }) produto_destaque!: string | null;
}

export class ListaDePedidosDePlano {
  @ApiProperty({ type: () => PedidoDePlano, isArray: true, description: 'Os pedidos ainda abertos desta loja (no máximo um). A lista não marca nada.' })
  pedidos!: PedidoDePlano[];
}

// ───────────────────────────── a resposta do Liame ─────────────────────────────

export class PlanoDaResposta {
  @ApiPropertyOptional({ description: 'O primeiro dia do plano (AAAA-MM-DD).' }) @IsOptional() @IsDataIso() inicio?: string;
  @ApiPropertyOptional({ description: 'O último dia do plano (AAAA-MM-DD).' }) @IsOptional() @IsDataIso() fim?: string;
  @ApiPropertyOptional({ type: Number, minimum: 0, description: 'Quantas postagens o plano tem.' })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1000)
  postagens?: number;
  @ApiPropertyOptional({ type: Number, minimum: 0, description: 'O custo de IA do plano, em dólar (até 2 casas). O Mister repete sem converter.' })
  @IsOptional()
  @IsNumber({ allowNaN: false, allowInfinity: false, maxDecimalPlaces: 2 })
  @Min(0)
  @Max(1000)
  custo_usd?: number;
  @ApiPropertyOptional({ type: Number, minimum: 0, description: 'Quantas fotos faltam para o plano sair.' })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1000)
  fotos_faltando?: number;
  @ApiPropertyOptional({ description: 'O dia de decidir (AAAA-MM-DD): o Mister lembra UMA vez nesse dia, se o plano ainda esperar a aprovação.' })
  @IsOptional()
  @IsDataIso()
  decidir_ate?: string;
  @ApiPropertyOptional({ type: String, description: 'A tela do plano no Liame. Só do endereço do Liame (https).' }) @IsOptional() @IsLinkDoLiame() link?: string;
}

export class ResponderPedidoDePlano {
  @ApiProperty({ enum: RESPOSTAS_DO_LIAME, description: 'pronto (o plano espera a aprovação no Liame), nao_deu (com o motivo) ou ja_havia (já havia um plano).' })
  @IsIn([...RESPOSTAS_DO_LIAME])
  situacao!: string;
  @ApiPropertyOptional({ enum: MOTIVOS, description: 'Só no nao_deu, e obrigatório nele. Uma chave da lista: o Regem escreve a frase.' })
  @IsOptional()
  @IsIn([...MOTIVOS])
  motivo?: string;
  @ApiPropertyOptional({ type: () => PlanoDaResposta, description: 'O plano: obrigatório no pronto; no ja_havia, o que já havia.' })
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => PlanoDaResposta)
  plano?: PlanoDaResposta;
  @ApiPropertyOptional({ description: 'Só no ja_havia: o primeiro nome de quem pediu o plano que já havia (até 60 letras).' })
  @IsOptional()
  @IsTextoSeguro(60)
  quem_pediu?: string;
  @ApiPropertyOptional({ description: 'Só no ja_havia: quando o plano que já havia foi pedido (instante ISO 8601 com fuso).' })
  @IsOptional()
  @IsInstanteIso()
  pedido_em?: string;
}

export class PedidoDePlanoRespondido {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ enum: SITUACOES_DO_PEDIDO }) situacao!: string;
  @ApiProperty({ description: 'Quando o Regem gravou a resposta (instante ISO 8601).' }) respondido_em!: string;
}
