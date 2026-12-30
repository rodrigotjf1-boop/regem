import { Type } from 'class-transformer';
import {
  Allow,
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  ValidateNested,
} from 'class-validator';

export class VendaItemDto {
  @IsUUID('loose')
  produtoId!: string;

  @IsOptional()
  @IsUUID('loose')
  variacaoId?: string;

  @IsNumber()
  quantidade!: number;

  // Ids das opções de complemento escolhidas (opcionais/adicionais).
  @IsOptional()
  @IsArray()
  @IsUUID('loose', { each: true })
  complementos?: string[];

  // Observação livre do item ("sem sal", "bem passado").
  @IsOptional()
  @IsString()
  observacao?: string;
}

export class PagamentoDto {
  @IsString()
  forma!: string; // rótulo/tipo da forma (livre — vem do cadastro)
  @IsNumber()
  valor!: number;
  // Os ids que o Regem gera pela CHAVE (`uuidDeChave`: a cobrança da maquininha desde o FIN-R3-01, as formas padrão da empresa)
  // são 32 hex sem os bits de versão e variante — o `@IsUUID()` (validator 13.15: versão 1–8 e variante 8/9/a/b) recusava 7 em
  // cada 8 e a venda com a aprovação da maquininha voltava 400 "tefPagamentoId must be a UUID" (achado na rodada 8 do Financeiro,
  // pela prova no ValidationPipe da API — V100). `loose` = o formato do uuid do Postgres.
  @IsOptional()
  @IsUUID('loose')
  formaPagamentoId?: string;
  // A aprovação da maquininha DESTA parte (FIN-R5-01): a parte grava o valor aprovado e o servidor confere um contra o outro.
  @IsOptional()
  @IsUUID('loose')
  tefPagamentoId?: string;
  // A parte de cartão/Pix recebida FORA da maquininha numa venda com outra parte aprovada nela: o operador confirmou na tela
  // (FIN-R5-03, rodada 8). Sem ela, o servidor recusa essa combinação (409 TEF_PARTE_SEM_COBRANCA).
  @IsOptional()
  @IsBoolean()
  recebidoForaDaMaquininha?: boolean;
  // Só no Pix transferido: o comprovante visto, se o dono já confirmou e quem pagou (`common/pix-transferido.ts` confere cada campo).
  @IsOptional()
  @IsObject()
  conferencia?: Record<string, unknown>;
}

export class VendaBalcaoDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => VendaItemDto)
  itens!: VendaItemDto[];

  @IsOptional()
  @IsIn(['dinheiro', 'pix', 'cartao', 'transferencia'])
  forma?: string;

  // Multi-pagamento / dividir conta: várias formas somando o total.
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => PagamentoDto)
  pagamentos?: PagamentoDto[];

  @IsOptional()
  @IsNumber()
  taxaServicoPct?: number;

  @IsOptional()
  @IsString()
  mesa?: string;

  // 'local' (comer aqui) | 'viagem' — vai para a cozinha: cartão e alto da via impressa (mig 310).
  @IsOptional()
  @IsIn(['local', 'viagem'])
  consumo?: string;

  @IsOptional()
  @IsUUID('loose')
  unidadeId?: string;

  // Chave idempotente do cliente (offline-first): reenvio da mesma venda não duplica.
  @IsOptional()
  @IsString()
  idempotencyKey?: string;

  // As aprovações da maquininha desta venda (FIN-R4-01): ligadas DENTRO da transação da venda. A que já está ligada a outra
  // venda recusa esta (409) — o pedido guardado durante a espera não vira uma segunda venda com o mesmo cartão.
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @IsUUID('loose', { each: true }) // o id da cobrança sai da chave (`uuidDeChave`) — ver `PagamentoDto`
  tefPagamentoIds?: string[];

  // O total (em centavos) que a tela mostrou quando o recebimento começou (FIN-R5-01, rodada 6): separa o arredondamento da tela
  // de uma mudança de PREÇO durante a cobrança da maquininha.
  @IsOptional()
  @IsInt()
  totalCentavosDaTela?: number;

  // A senha do gestor que libera a parte recebida POR FORA da maquininha quando o TEF voltou a ficar ligado antes de a venda fechar
  // (FIN-R5-03, rodada 9). Digitada no diálogo do PDV (`useSenhaSemSalvar`, V54); conferida na transação da venda; nunca vai a log.
  @IsOptional()
  @IsString()
  @MaxLength(200)
  senhaGestor?: string;

  // O aviso na hora de lançar (regras do salão, ST2): o que a pessoa viu e o motivo por que seguiu. Sem regra nenhuma, de propósito: um aviso
  // mal formado nunca recusa a venda — quem confere e guarda só o que presta é o `avisosQueSeguiram`.
  @IsOptional()
  @Allow()
  avisosDaConta?: unknown;

  // Encomenda de atacado (mig 185): data combinada de entrega/retirada (YYYY-MM-DD).
  // Presente = itens de atacado que passam do estoque disponível têm o excedente
  // agendado como ordem de produção nesta data; ausente = venda normal.
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Data de entrega inválida (use AAAA-MM-DD).' })
  encomendaDataEntrega?: string;
}
