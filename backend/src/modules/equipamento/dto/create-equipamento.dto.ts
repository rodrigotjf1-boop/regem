import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
} from 'class-validator';

export class CreateEquipamentoDto {
  // 'tela_senhas' (mig 337): a TV do balcão com Preparando e Pronto, pareada por código, sem login.
  // 'atendimento' (mig 353): o celular com o app "Regem Atendimento", pareado por código; cada pessoa entra com o PIN.
  // 'ponte_chat' (mig 366): o programa da ponte do chat do iFood e da 99 no PC da loja, pareado por código, sem login.
  @IsIn(['kds', 'terminal_ponto', 'servidor_local', 'impressora', 'pdv', 'salao', 'ponto_baixa', 'estacao_impressao', 'tela_senhas', 'atendimento', 'ponte_chat'])
  tipo!: string;

  @IsString()
  @IsNotEmpty()
  nome!: string;

  @IsOptional()
  @IsUUID('loose')
  unidadeId?: string;

  @IsOptional()
  @IsString()
  mac?: string;

  @IsOptional()
  @IsIn(['producao', 'avisos', 'entrega', 'despacho'])
  escopo?: string;

  @IsOptional()
  @IsIn(['producao', 'cupom'])
  papel?: string;

  // Papel MÚLTIPLO (mig 167): uma impressora pode servir cupom E/OU produção.
  @IsOptional()
  @IsBoolean()
  fazCupom?: boolean;

  @IsOptional()
  @IsBoolean()
  fazProducao?: boolean;

  @IsOptional()
  @IsUUID('loose')
  setorId?: string;

  // Impressora: conexão 'rede' (IP:porta) ou 'local' (USB/instalada no Windows).
  @IsOptional()
  @IsIn(['rede', 'local'])
  conexao?: string;

  @IsOptional()
  @IsString()
  host?: string;

  @IsOptional()
  @IsInt()
  porta?: number;

  // Impressora local: nome exato da impressora no Windows.
  @IsOptional()
  @IsString()
  dispositivo?: string;

  // Impressora: largura do papel (58 | 80 mm) e setores que ela atende.
  @IsOptional()
  @IsIn([58, 80])
  largura?: number;

  // Acentos (mig 269): página de código da impressora. Vazio = sem acento (seguro).
  @IsOptional()
  @IsIn(['cp860', 'cp850'])
  codepage?: string;

  @IsOptional()
  @IsArray()
  @IsUUID('loose', { each: true })
  setoresAtendidos?: string[];

  // Marca esta impressora como a PADRÃO da unidade (fallback de produção).
  @IsOptional()
  @IsBoolean()
  padrao?: boolean;

  // Forma da via de produção (mig 335): só os itens desta impressora, ou o pedido completo com os dela em destaque.
  @IsOptional()
  @IsIn(['itens', 'completo'])
  formaProducao?: string;

  // Terminal de PDV: impressora de cupom (via do cliente) amarrada a este terminal.
  @IsOptional()
  @IsUUID('loose')
  impressoraPadraoId?: string;

  // KDS — impressão guiada por etapa (mig 129): o ticket só sai quando o pedido
  // AVANÇA para `imprimeNoStatus` neste KDS, indo para `impressoraDestinoId`.
  @IsOptional()
  @IsBoolean()
  imprimeAoAvancar?: boolean;

  @IsOptional()
  @IsIn(['recebido', 'preparo', 'pronto', 'entregue'])
  imprimeNoStatus?: string;

  @IsOptional()
  @IsUUID('loose')
  impressoraDestinoId?: string;

  // Sub-PDV salão (mig 133): PDV main (caixa principal) a que o ponto se atrela.
  @IsOptional()
  @IsUUID('loose')
  pdvMainId?: string;

  // Impressora: "Ligada em" (mig 324) — a estação de impressão do PC onde ela está. Vazio = o
  // servidor da loja.
  @IsOptional()
  @IsUUID('loose')
  estacaoId?: string;

  // EDGE-R1-130 (V149): a chave da TENTATIVA de cadastro — a mesma até a resposta chegar (`lib/intencao-pendente.ts` na tela).
  // O reenvio com a mesma chave devolve o que a 1ª fez, em vez de criar o segundo equipamento (`cadastro-com-chave.ts`).
  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{8,100}$/, { message: 'A chave do cadastro veio fora do formato: recarregue a tela e cadastre de novo.' })
  chave?: string;
}
