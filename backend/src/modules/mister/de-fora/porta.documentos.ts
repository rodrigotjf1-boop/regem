import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { SISTEMAS_DE_FORA, TIPOS_DE_FORA } from './catalogo';

// Os corpos da porta das sugestões, só para o contrato (`docs/openapi.json` e o manifesto). Quem confere cada campo é `conferirProposta`, do pacote comum, e
// `lerProposta`: nada aqui valida. O exemplo inteiro passa pela porta, e o `contas.spec.ts` confere: é ele que o outro produto copia.

class OrigemDaSugestao {
  @ApiProperty({ enum: SISTEMAS_DE_FORA, example: 'orzuni' }) produto!: string;
  @ApiProperty({ description: 'A regra que criou a sugestão, em até 200 letras.', example: 'item fora do ar há mais de 10 minutos' }) regra!: string;
}
class FatoDaSugestao {
  @ApiProperty({ example: 'produto_codigo' }) fato!: string;
  @ApiProperty({ description: 'Número, texto de até 200 letras, sim ou não, ou nulo.', oneOf: [{ type: 'string' }, { type: 'number' }, { type: 'boolean' }], nullable: true, example: '1042' })
  valor!: string | number | boolean | null;
  @ApiProperty({ description: 'Quando foi lido, em UTC.', example: '2027-03-05T22:42:00Z' }) lido_em!: string;
  @ApiProperty({ description: 'De onde o fato veio: um código em minúsculas, com _.', example: 'cardapio_do_ifood' }) fonte!: string;
}
class OpcaoDaSugestao {
  @ApiProperty({ example: 'religar' }) id!: string;
  @ApiPropertyOptional({ description: 'Só a primeira.', example: true }) recomendada?: true;
  @ApiProperty({ description: 'Um efeito do catálogo do tipo, ou "nenhum".', example: 'religar_no_ifood' }) efeito!: string;
  @ApiProperty({ enum: ['ler', 'propor', 'rascunho', 'toque', 'pin', 'digitado', 'so_na_tela'], example: 'toque' }) nivel!: string;
}

export class EnviarSugestao {
  @ApiProperty({ description: 'O número deste envio: é o webhook-id da assinatura.', example: 'orz-20270305-000123' }) numero!: string;
  @ApiProperty({ description: 'A situação, começando pelo sistema. A mesma chave não abre outra.', example: 'orzuni/item/1042' }) chave!: string;
  @ApiProperty({ enum: TIPOS_DE_FORA, example: 'cardapio.item_fora_do_ar' }) tipo!: string;
  @ApiProperty({ example: 1 }) versao_do_tipo!: number;
  @ApiProperty({ type: OrigemDaSugestao }) origem!: OrigemDaSugestao;
  @ApiProperty({ description: 'O código da empresa no Regem (GET /integracao/loja).', example: '00000000-0000-4000-8000-000000000001' }) empresa!: string;
  @ApiPropertyOptional({ description: 'O código da loja no Regem. Na ligação de uma loja, é opcional.', example: '00000000-0000-4000-8000-000000000002' }) loja?: string;
  @ApiProperty({ type: [FatoDaSugestao] }) fatos!: FatoDaSugestao[];
  @ApiProperty({ type: [OpcaoDaSugestao] }) opcoes!: OpcaoDaSugestao[];
  @ApiProperty({ description: 'O código do que acontece, em minúsculas, com _. A frase é do Regem.', example: 'continua_fora_do_ar' }) se_ninguem_decidir!: string;
  @ApiProperty({ enum: ['hoje', 'esta_semana', 'sem_pressa'], example: 'hoje' }) urgencia_sugerida!: string;
  @ApiProperty({ description: 'Até quando vale, em UTC. O Regem guarda por até 7 dias sem uma leitura nova.', example: '2027-03-06T05:00:00Z' }) vence_em!: string;
}
export class SugestaoGuardada {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ enum: ['aberta', 'fechada'], description: '"fechada": a loja já decidiu esta mesma vez, e nada mudou.' }) situacao!: 'aberta' | 'fechada';
}
export class EncerrarSugestao {
  @ApiProperty({ example: 'orzuni/item/1042' }) chave!: string;
  @ApiProperty({ enum: ['resolvido', 'cancelado'], example: 'resolvido' }) motivo!: string;
}
export class SugestaoEncerrada {
  @ApiProperty({ example: true }) encerrada!: true;
}
