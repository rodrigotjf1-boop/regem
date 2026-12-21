import { applyDecorators } from '@nestjs/common';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsNumber,
  IsObject,
  IsOptional,
  IsUUID,
  Matches,
  Max,
  Min,
  registerDecorator,
  ValidateNested,
  type ValidationOptions,
} from 'class-validator';
import {
  FORMATO_DA_CHAVE,
  dataValida,
  instanteNormalizado,
  linkDoLiame,
  motivoDoTexto,
  TIPOS_DO_RESUMO,
} from '../marketing-resumo.regras';

// O FORMATO do resumo do marketing que o Liame manda (`POST /integracao/marketing/resumo`, escopo `marketing.resumo.enviar`,
// mig 541; PC11a do `docs/plano-mister-marketing.md`). TODO campo tem decorador (V100) e a rota confere com o campo
// desconhecido RECUSADO (não descartado): o formato aceita só números agregados, os links do Liame e as sugestões — nada de
// cliente, comentário, Direct, segredo ou token (§1 do plano). Os blocos são os A a I do §9.2 do plano de conteúdo do Liame,
// com nome: plano (A), desempenho (B), vendas (C), campanhas (D), objetivo (E), material (F), agenda (G), sugestoes (H) e
// avisos (I). Os blocos C e D são os de dinheiro, cortados para o gerente na PC11b (D-PC-13).

/* eslint-disable @typescript-eslint/no-explicit-any */

// ───────────────────────────── os validadores próprios ─────────────────────────────

function criar(nome: string, ok: (v: any) => boolean, mensagem: string | ((v: any) => string)) {
  return (opcoes?: ValidationOptions) => (alvo: object, prop: string) =>
    registerDecorator({
      name: nome,
      target: alvo.constructor,
      propertyName: prop,
      options: opcoes,
      validator: {
        validate: (v: any) => ok(v),
        defaultMessage: (a) => `${a?.property ?? prop}: ${typeof mensagem === 'function' ? mensagem(a?.value) : mensagem}`,
      },
    });
}

// Exportados também para o formato da resposta ao pedido de plano (P55, `dto/marketing-pedido-plano.dto.ts`).
/** Texto livre curto e sem nada que pareça dado de pessoa, link ou segredo (`motivoDoTexto`). */
export const IsTextoSeguro = (max: number, opcoes?: ValidationOptions) =>
  criar('isTextoSeguro', (v) => motivoDoTexto(v, max) === null, (v) => motivoDoTexto(v, max) ?? 'texto inválido')(opcoes);
/** Link só do endereço do Liame (D-PC-47). */
export const IsLinkDoLiame = criar('isLinkDoLiame', (v) => linkDoLiame(v), 'link só do endereço do Liame (https)');
/** "AAAA-MM-DD" que existe. */
export const IsDataIso = criar('isDataIso', dataValida, 'data AAAA-MM-DD que existe');
/** Instante ISO 8601 com fuso. */
export const IsInstanteIso = criar('isInstanteIso', (v) => instanteNormalizado(v) !== null, 'instante ISO 8601 com fuso (ex.: 2026-11-30T10:00:00Z)');

const UM_BILHAO = 1_000_000_000;
/**
 * PC11b: o que o Liame ainda NÃO mede vai `null` ("não medido") — nunca zero (V117). Vale nos campos marcados `opcional`
 * (a mudança é aditiva: o número de antes continua valendo). O Mister diz "não medido" no lugar do número.
 */
const NAO_MEDIDO = ' Ainda não medido pelo Liame: null (nunca zero).';
/** Uma contagem (posts, alcance, pedidos…): inteiro de 0 a 1 bilhão. */
const Contagem = (descricao: string, opcional = false) =>
  opcional
    ? applyDecorators(ApiPropertyOptional({ type: Number, nullable: true, minimum: 0, description: descricao + NAO_MEDIDO }), IsOptional(), IsInt(), Min(0), Max(UM_BILHAO))
    : applyDecorators(ApiProperty({ type: Number, minimum: 0, description: descricao }), IsInt(), Min(0), Max(UM_BILHAO));
/** Dinheiro em centavos: inteiro de 0 a R$ 1 bilhão. */
const Centavos = (descricao: string, opcional = false) =>
  opcional
    ? applyDecorators(ApiPropertyOptional({ type: Number, nullable: true, minimum: 0, description: descricao }), IsOptional(), IsInt(), Min(0), Max(100 * UM_BILHAO))
    : applyDecorators(ApiProperty({ type: Number, minimum: 0, description: descricao }), IsInt(), Min(0), Max(100 * UM_BILHAO));
/** Um número com até 4 casas (média, porcentagem, vezes). */
const Numero = (descricao: string, opcional = false) =>
  applyDecorators(
    opcional ? ApiPropertyOptional({ type: Number, nullable: true, description: descricao }) : ApiProperty({ type: Number, description: descricao }),
    ...(opcional ? [IsOptional()] : []),
    IsNumber({ allowNaN: false, allowInfinity: false, maxDecimalPlaces: 4 }),
    Min(-UM_BILHAO),
    Max(UM_BILHAO),
  );
const Link = (descricao: string) =>
  applyDecorators(ApiPropertyOptional({ type: String, nullable: true, description: `${descricao} Só do endereço do Liame (https).` }), IsOptional(), IsLinkDoLiame());
const Chave = (descricao: string, exemplo: string) =>
  applyDecorators(ApiProperty({ description: `${descricao} Minúsculas, números e _ (até 40).`, example: exemplo }), Matches(FORMATO_DA_CHAVE));
/** Lista de objetos do formato, até `max`. */
const ListaDe = (classe: () => new () => object, max: number, descricao: string) =>
  applyDecorators(
    ApiProperty({ type: () => classe(), isArray: true, maxItems: max, description: descricao }),
    IsArray(),
    ArrayMaxSize(max),
    ValidateNested({ each: true }),
    Type(classe),
  );
/** Um objeto do formato (obrigatório ou não). */
const ObjetoDe = (classe: () => new () => object, descricao: string, opcional = false) =>
  applyDecorators(
    opcional ? ApiPropertyOptional({ type: () => classe(), nullable: true, description: descricao }) : ApiProperty({ type: () => classe(), description: descricao }),
    ...(opcional ? [IsOptional()] : []),
    IsObject(),
    ValidateNested(),
    Type(classe),
  );

export const FORMATOS_DE_POST = ['foto', 'carrossel', 'reels', 'stories', 'video'] as const;
const Formato = () => applyDecorators(ApiProperty({ enum: FORMATOS_DE_POST, description: 'O formato da postagem.' }), IsIn([...FORMATOS_DE_POST]));

// ───────────────────────────── A · o plano em andamento ─────────────────────────────

export class FormatoDoPlano {
  @Formato() formato!: string;
  @Contagem('Quantos estavam planejados no período.') planejados!: number;
  @Contagem('Quantos saíram.') publicados!: number;
  @Contagem('Quantos atrasaram.') atrasados!: number;
  @Contagem('Quantos falharam.') falharam!: number;
}

export class AprovacaoPendente {
  @Contagem('Quantas postagens esperam aprovação.') quantidade!: number;
  @ApiPropertyOptional({ type: String, nullable: true, description: 'Até quando (instante ISO 8601 com fuso).' })
  @IsOptional()
  @IsInstanteIso()
  prazo?: string | null;
}

export class DiaDaAgenda {
  @ApiProperty({ description: 'O dia (AAAA-MM-DD).' }) @IsDataIso() dia!: string;
  @Formato() formato!: string;
  @Contagem('Quantas postagens nesse dia e formato.') quantidade!: number;
}

export class BlocoPlano {
  @Chave('O objetivo do plano.', 'engajamento') objetivo!: string;
  @ApiProperty({ description: 'O início do plano (AAAA-MM-DD).' }) @IsDataIso() inicio!: string;
  @ApiProperty({ description: 'O fim do plano (AAAA-MM-DD).' }) @IsDataIso() fim!: string;
  @ListaDe(() => FormatoDoPlano, 10, 'O planejado e o que saiu, por formato.') formatos!: FormatoDoPlano[];
  @ObjetoDe(() => AprovacaoPendente, 'O que espera aprovação.') aguardando_aprovacao!: AprovacaoPendente;
  @ListaDe(() => DiaDaAgenda, 70, 'Os próximos 7 dias da Agenda.') proximos_7_dias!: DiaDaAgenda[];
  @Link('A tela do plano no Liame.') link?: string | null;
}

// ───────────────────────────── B · o desempenho do conteúdo ─────────────────────────────

export class DesempenhoDoFormato {
  @Formato() formato!: string;
  @Contagem('Postagens no período.') posts!: number;
  @Contagem('Alcance somado.') alcance!: number;
  @Contagem('Visualizações.') visualizacoes!: number;
  @Contagem('Envios.') envios!: number;
  @Contagem('Salvos.') salvos!: number;
  @Contagem('Quantos comentários (só o número: o texto nunca vem).') comentarios!: number;
  @Numero('O alcance médio por postagem.') alcance_medio!: number;
}

export class PostDoResumo {
  @Formato() formato!: string;
  @ApiProperty({ description: 'Quando saiu (instante ISO 8601 com fuso).' }) @IsInstanteIso() publicado_em!: string;
  @Contagem('Alcance.') alcance!: number;
  @Contagem('Envios.') envios!: number;
  @Contagem('Salvos.') salvos!: number;
  @Link('A postagem na tela do Liame.') link?: string | null;
}

export class ComparacaoDoDesempenho {
  @Numero('O alcance contra a semana anterior, em % (−9 = 9% abaixo).', true) alcance_semana_anterior_pct?: number | null;
  @Numero('O alcance contra a média das 4 semanas anteriores, em %.', true) alcance_media_4_semanas_pct?: number | null;
}

export class BlocoDesempenho {
  @ListaDe(() => DesempenhoDoFormato, 10, 'Os números de cada formato.') formatos!: DesempenhoDoFormato[];
  @ApiPropertyOptional({ type: Number, nullable: true, description: 'Seguidores ganhos no período (pode ser negativo).' + NAO_MEDIDO })
  @IsOptional()
  @IsInt()
  @Min(-UM_BILHAO)
  @Max(UM_BILHAO)
  seguidores_ganhos?: number | null;
  @Contagem('Visitas ao perfil.', true) visitas_perfil?: number | null;
  @ListaDe(() => PostDoResumo, 3, 'Os 3 melhores posts.') melhores!: PostDoResumo[];
  @ListaDe(() => PostDoResumo, 3, 'Os 3 piores posts.') piores!: PostDoResumo[];
  @ObjetoDe(() => ComparacaoDoDesempenho, 'A comparação com antes.', true) comparacao?: ComparacaoDoDesempenho | null;
}

// ───────────────────────────── C · o que virou venda (dinheiro) ─────────────────────────────

export class VendasNoPeriodo {
  @Contagem('Pedidos.') pedidos!: number;
  @Centavos('Receita em centavos.') receita_centavos!: number;
}

export class ProdutoDestacado {
  @ApiPropertyOptional({ type: String, nullable: true, description: 'O id do produto no Regem, quando o Liame sabe.' })
  @IsOptional()
  @IsUUID('loose')
  produto_id?: string | null;
  @ApiProperty({ description: 'O nome do produto (até 80).' }) @IsTextoSeguro(80) nome!: string;
  @ObjetoDe(() => VendasNoPeriodo, 'As vendas dele antes do destaque.') antes!: VendasNoPeriodo;
  @ObjetoDe(() => VendasNoPeriodo, 'As vendas dele durante o destaque.') durante!: VendasNoPeriodo;
}

export class BlocoVendas {
  @Contagem('Pedidos pelo link dos posts e dos Stories.') pedidos!: number;
  @Centavos('A receita desses pedidos, em centavos.') receita_centavos!: number;
  @Contagem('Os cupons do plano usados.') cupons_usados!: number;
  @ObjetoDe(() => ProdutoDestacado, 'O produto destacado no período.', true) produto_destacado?: ProdutoDestacado | null;
}

// ───────────────────────────── D · as campanhas (dinheiro) ─────────────────────────────

export const ORIGENS_DA_CAMPANHA = ['post', 'plano', 'manual'] as const;

export class CampanhaDoResumo {
  @ApiProperty({ description: 'O nome da campanha (até 80).' }) @IsTextoSeguro(80) nome!: string;
  @ApiProperty({ enum: ORIGENS_DA_CAMPANHA, description: 'De onde ela nasceu.' }) @IsIn([...ORIGENS_DA_CAMPANHA]) origem!: string;
  @ApiProperty({ description: 'O início (AAAA-MM-DD).' }) @IsDataIso() inicio!: string;
  @ApiPropertyOptional({ type: String, nullable: true, description: 'O fim (AAAA-MM-DD).' }) @IsOptional() @IsDataIso() fim?: string | null;
  @Centavos('A verba gasta, em centavos.') verba_gasta_centavos!: number;
  @Centavos('A verba planejada, em centavos.') verba_planejada_centavos!: number;
  // PC11b: a campanha de alcance ou de seguidores não tem pedido atribuído no Liame (D-RG-52 de lá): pedidos e receita null.
  @Contagem('Pedidos confirmados.', true) pedidos?: number | null;
  @Centavos('A receita, em centavos.' + NAO_MEDIDO, true) receita_centavos?: number | null;
  @Chave('A situação da campanha.', 'ativa') situacao!: string;
  @Link('A campanha na tela do Liame.') link?: string | null;
}

export class BlocoCampanhas {
  @Centavos('A verba gasta no período, em centavos.') verba_gasta_centavos!: number;
  @Centavos('A verba planejada, em centavos.') verba_planejada_centavos!: number;
  @Contagem('Pedidos confirmados.') pedidos!: number;
  @Centavos('A receita, em centavos.') receita_centavos!: number;
  @Centavos('O custo por pedido, em centavos.', true) custo_por_pedido_centavos?: number | null;
  @Numero('O retorno no caixa (receita ÷ verba).', true) retorno?: number | null;
  @ApiPropertyOptional({ type: String, nullable: true, description: 'A situação do ritmo da semana. Minúsculas e _ (até 40).' })
  @IsOptional()
  @Matches(FORMATO_DA_CHAVE)
  ritmo?: string | null;
  @ListaDe(() => CampanhaDoResumo, 20, 'As campanhas do período.') itens!: CampanhaDoResumo[];
}

// ───────────────────────────── E · o objetivo ─────────────────────────────

export const SITUACOES_DO_OBJETIVO = ['no_caminho', 'abaixo', 'acima'] as const;

export class BlocoObjetivo {
  @Chave('A métrica da meta.', 'seguidores') metrica!: string;
  @Numero('A meta.') meta!: number;
  @Numero('O realizado.' + NAO_MEDIDO, true) realizado?: number | null;
  @ApiProperty({ enum: SITUACOES_DO_OBJETIVO, description: 'No caminho, abaixo ou acima.' }) @IsIn([...SITUACOES_DO_OBJETIVO]) situacao!: string;
}

// ───────────────────────────── F · o material ─────────────────────────────

export class ItemAProduzir {
  @ApiProperty({ description: 'O que produzir (até 80): o nome do produto ou do tema.' }) @IsTextoSeguro(80) nome!: string;
  @Formato() formato!: string;
  @ApiPropertyOptional({ type: String, nullable: true, description: 'O id do produto no Regem, quando o Liame sabe.' })
  @IsOptional()
  @IsUUID('loose')
  produto_id?: string | null;
}

export class BlocoMaterial {
  @Contagem('Fotos novas.') fotos_novas!: number;
  @Contagem('Vídeos novos.') videos_novos!: number;
  @Contagem('Itens parados por falta de mídia.') itens_parados!: number;
  @ListaDe(() => ItemAProduzir, 30, 'A lista "Foto a produzir".') a_produzir!: ItemAProduzir[];
  @Link('A tela do material no Liame.') link?: string | null;
}

// ───────────────────────────── G · o que vem aí ─────────────────────────────

export const TIPOS_DA_AGENDA = ['data_comemorativa', 'evento', 'tendencia'] as const;

export class ItemDaAgenda {
  @ApiProperty({ description: 'O dia (AAAA-MM-DD).' }) @IsDataIso() data!: string;
  @ApiProperty({ enum: TIPOS_DA_AGENDA, description: 'Data comemorativa, evento da cidade ou tendência.' }) @IsIn([...TIPOS_DA_AGENDA]) tipo!: string;
  @ApiProperty({ description: 'O nome (até 80).' }) @IsTextoSeguro(80) nome!: string;
  @ApiPropertyOptional({ type: String, nullable: true, description: 'A sugestão do que fazer (até 200).' })
  @IsOptional()
  @IsTextoSeguro(200)
  sugestao?: string | null;
}

export class BlocoAgenda {
  @ListaDe(() => ItemDaAgenda, 30, 'As datas, os eventos e as tendências dos próximos 14 dias.') itens!: ItemDaAgenda[];
}

// ───────────────────────────── H · as sugestões ─────────────────────────────

export const ACOES_DA_SUGESTAO = ['continuar', 'ajustar', 'mudar'] as const;

export class NumeroDaSugestao {
  @Chave('O que o número mede.', 'alcance_medio_reels') chave!: string;
  @Numero('O número.') valor!: number;
}

export class SugestaoDoResumo {
  @ApiProperty({ enum: ACOES_DA_SUGESTAO, description: 'Continuar, ajustar ou mudar.' }) @IsIn([...ACOES_DA_SUGESTAO]) acao!: string;
  @ApiProperty({ description: 'A sugestão (até 200).' }) @IsTextoSeguro(200) texto!: string;
  @ApiProperty({ description: 'O porquê, com o número que a sustenta (até 300).' }) @IsTextoSeguro(300) porque!: string;
  @ListaDe(() => NumeroDaSugestao, 6, 'Os números que a sustentam.') numeros!: NumeroDaSugestao[];
  @Link('A tela do plano no Liame (a mudança é feita lá, D-PC-14).') link?: string | null;
}

export class BlocoSugestoes {
  @ListaDe(() => SugestaoDoResumo, 10, 'As sugestões.') itens!: SugestaoDoResumo[];
}

// ───────────────────────────── I · os avisos ─────────────────────────────

export const TIPOS_DE_AVISO_DO_MARKETING = ['conta_desconectada', 'publicacao_falhou', 'aprovacao_vencendo', 'plano_acabando'] as const;
export const SITUACOES_DO_AVISO = ['aberto', 'fechado'] as const;
export const CONTAS_DO_AVISO = ['instagram', 'facebook', 'meta'] as const;

export class AvisoDoMarketing {
  @ApiProperty({ enum: TIPOS_DE_AVISO_DO_MARKETING, description: 'O aviso (D-PC-44).' }) @IsIn([...TIPOS_DE_AVISO_DO_MARKETING]) tipo!: string;
  @ApiProperty({ enum: SITUACOES_DO_AVISO, description: 'Aberto ou fechado: abre e fecha pela mesma referência.' })
  @IsIn([...SITUACOES_DO_AVISO])
  situacao!: string;
  @ApiProperty({ description: 'Desde quando (instante ISO 8601 com fuso).' }) @IsInstanteIso() desde!: string;
  @ApiPropertyOptional({ type: String, nullable: true, description: 'Quando fechou.' }) @IsOptional() @IsInstanteIso() ate?: string | null;
  @ApiPropertyOptional({ type: String, nullable: true, description: 'O prazo (a aprovação que vence, o fim do plano).' })
  @IsOptional()
  @IsInstanteIso()
  prazo?: string | null;
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'Só no plano_acabando: o último dia (AAAA-MM-DD) para pedir o próximo plano sem perder a folga das fotos e dos vídeos.',
  })
  @IsOptional()
  @IsDataIso()
  decidir_ate?: string | null;
  @ApiPropertyOptional({ enum: CONTAS_DO_AVISO, nullable: true, description: 'A conta desconectada.' })
  @IsOptional()
  @IsIn([...CONTAS_DO_AVISO])
  conta?: string | null;
  @ApiPropertyOptional({ enum: FORMATOS_DE_POST, nullable: true, description: 'O formato da publicação que falhou.' })
  @IsOptional()
  @IsIn([...FORMATOS_DE_POST])
  formato?: string | null;
  @ApiPropertyOptional({ type: Number, nullable: true, description: 'Quantas tentativas.' }) @IsOptional() @IsInt() @Min(0) @Max(1000) tentativas?: number | null;
  @ApiPropertyOptional({ type: Number, nullable: true, description: 'Quantas postagens o aviso pega.' })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(UM_BILHAO)
  quantidade?: number | null;
  @Link('A tela certa no Liame (aprovar, ligar a conta, pedir o próximo plano).') link?: string | null;
}

export class BlocoAvisos {
  @ListaDe(() => AvisoDoMarketing, 20, 'Os avisos abertos na hora do resumo.') itens!: AvisoDoMarketing[];
}

// ───────────────────────────── o corpo ─────────────────────────────

export class BlocosDoResumo {
  @ObjetoDe(() => BlocoPlano, 'A · o plano em andamento.', true) plano?: BlocoPlano | null;
  @ObjetoDe(() => BlocoDesempenho, 'B · o desempenho do conteúdo.', true) desempenho?: BlocoDesempenho | null;
  @ObjetoDe(() => BlocoVendas, 'C · o que virou venda (dinheiro: o gerente não vê).', true) vendas?: BlocoVendas | null;
  @ObjetoDe(() => BlocoCampanhas, 'D · as campanhas (dinheiro: o gerente não vê).', true) campanhas?: BlocoCampanhas | null;
  @ObjetoDe(() => BlocoObjetivo, 'E · o objetivo.', true) objetivo?: BlocoObjetivo | null;
  @ObjetoDe(() => BlocoMaterial, 'F · o material.', true) material?: BlocoMaterial | null;
  @ObjetoDe(() => BlocoAgenda, 'G · o que vem aí.', true) agenda?: BlocoAgenda | null;
  @ObjetoDe(() => BlocoSugestoes, 'H · as sugestões.', true) sugestoes?: BlocoSugestoes | null;
  @ObjetoDe(() => BlocoAvisos, 'I · os avisos.', true) avisos?: BlocoAvisos | null;
}

export class PeriodoDoResumo {
  @ApiProperty({ description: 'O primeiro dia (AAAA-MM-DD).' }) @IsDataIso() de!: string;
  @ApiProperty({ description: 'O último dia (AAAA-MM-DD), inclusive.' }) @IsDataIso() ate!: string;
}

export class EnviarResumoMarketing {
  @ApiProperty({ type: Number, example: 1, description: 'A versão do formato. Este Regem entende a 1; outra → 422 formato-nao-suportado.' })
  @IsInt()
  formato!: number;

  @ApiProperty({ enum: TIPOS_DO_RESUMO, description: 'semana (o resumo da segunda), dia (a atualização diária) ou aviso (na hora).' })
  @IsIn([...TIPOS_DO_RESUMO])
  tipo!: string;

  @ApiProperty({
    description:
      'Semana: o primeiro dia do período (AAAA-MM-DD). Dia: o último dia do período. Aviso: a chave do aviso, a mesma para ' +
      'abrir e fechar (minúsculas, números e ._:-, até 80). A loja, o tipo e a referência identificam o resumo: o envio ' +
      'repetido nunca vira dois.',
    example: '2026-11-23',
  })
  @Matches(/^[a-z0-9][a-z0-9._:-]{0,79}$/)
  referencia!: string;

  @ApiPropertyOptional({ type: () => PeriodoDoResumo, nullable: true, description: 'Semana: 7 dias (ate = de + 6). Dia: de 1 a 7 dias. Aviso: não leva.' })
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => PeriodoDoResumo)
  periodo?: PeriodoDoResumo | null;

  @ApiProperty({
    description:
      'A hora em que o Liame gerou (instante ISO 8601 com fuso): vence o mais novo. Até 5 minutos à frente do relógio do Regem; ' +
      'não mais velho que 13 meses.',
    example: '2026-11-30T10:00:00Z',
  })
  @IsInstanteIso()
  gerado_em!: string;

  @ApiPropertyOptional({ type: () => BlocosDoResumo, nullable: true, description: 'Semana e dia: os blocos, ao menos um. Aviso: não leva.' })
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => BlocosDoResumo)
  blocos?: BlocosDoResumo | null;

  @ApiPropertyOptional({ type: () => AvisoDoMarketing, nullable: true, description: 'Só no tipo aviso.' })
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => AvisoDoMarketing)
  aviso?: AvisoDoMarketing | null;
}

/** A resposta: o resumo como ficou guardado. */
export class ResumoMarketingGuardado {
  @ApiProperty({ description: 'O id do resumo no Regem.' }) id!: string;
  @ApiProperty({ enum: TIPOS_DO_RESUMO }) tipo!: string;
  @ApiProperty({ example: '2026-11-23' }) referencia!: string;
  @ApiProperty({ description: 'A hora de geração do resumo GUARDADO (no "ignorado", a do mais novo que ficou).' }) gerado_em!: string;
  @ApiProperty({ description: 'Quando o Regem gravou o resumo guardado.' }) recebido_em!: string;
  @ApiProperty({
    enum: ['gravado', 'ignorado'],
    description: 'gravado = este envio é o que vale (também na repetição igual, com Idempotent-Replayed: true); ignorado = o Regem já tem um mais novo.',
  })
  situacao!: string;
}
