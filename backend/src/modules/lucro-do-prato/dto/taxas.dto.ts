import { IsBoolean, IsIn, IsOptional, IsString, IsUUID, Length, Matches, ValidateIf } from 'class-validator';

// AS PORTAS DE "VALE E MAQUININHA" (LP3), conferidas como as do lucro de cada prato (`lucro.dto.ts`): o campo de fora é recusado pelo nome, e
// nada se lê nem se grava. O corpo de mandar é o mesmo das compras (`compras-prontas/dto/envio.dto.ts`).
//
// | Rota (sob /lucro-do-prato/taxas)   | Quem manda                               | Campo      | Regra                                      |
// |------------------------------------|------------------------------------------|------------|--------------------------------------------|
// | GET  /                             | a parte "Vale e maquininha"              | mes?       | AAAA-MM; sem ele, o mês passado            |
// |                                    |                                          | loja?      | uma das lojas à vista                      |
// | GET  /prova                        | "Baixar as vendas"                       | loja, mes, operadora | as do vale que a tela mostrou    |
// | POST /perguntas/previa             | "Ver a reclamação"                       | loja, mes, operadora | as do vale que a tela mostrou    |
// | POST /perguntas/:id/enviar         | "Mandar"                                 | enviar, itens, tentativa, pin? | como nas compras       |
// | POST /perguntas/:id/resolver       | "Recebeu" e "Não chegou"                 | envioId    | a mensagem que a tela mostrou              |
// |                                    |                                          | recebeu    | sim ou não                                 |
// | POST /perguntas/:id/por-fora       | "Já mandei por fora"                     | (nenhum)   |                                            |
// | POST /perguntas/:id/desfecho       | "Resolveu", "Não resolveu" e "Desfazer"  | desfecho   | resolveu, nao_resolveu ou nulo             |

const MES = /^20\d{2}-(0[1-9]|1[0-2])$/;

export class ConsultaDasTaxasDto {
  @IsOptional()
  @Matches(MES, { message: 'mes: um mês no formato AAAA-MM.' })
  mes?: string;

  @IsOptional()
  @IsUUID('loose', { message: 'loja: uma das suas lojas.' })
  loja?: string;
}

export class DaOperadoraDto {
  @IsUUID('loose', { message: 'loja: a do vale que a tela mostrou.' })
  loja!: string;

  @Matches(MES, { message: 'mes: um mês no formato AAAA-MM.' })
  mes!: string;

  @IsString({ message: 'operadora: a que a tela mostrou.' })
  @Length(1, 120, { message: 'operadora: a que a tela mostrou.' })
  operadora!: string;
}

export class ResolverDaPerguntaDto {
  @IsUUID('loose', { message: 'envioId: a mensagem que a tela mostrou.' })
  envioId!: string;

  @IsBoolean({ message: 'recebeu: sim ou não.' })
  recebeu!: boolean;
}

export class DesfechoDaPerguntaDto {
  @ValidateIf((d: DesfechoDaPerguntaDto) => d.desfecho !== null)
  @IsIn(['resolveu', 'nao_resolveu'], { message: 'desfecho: resolveu, nao_resolveu ou nulo.' })
  desfecho!: 'resolveu' | 'nao_resolveu' | null;
}
