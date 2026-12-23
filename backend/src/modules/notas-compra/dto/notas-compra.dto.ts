import { Equals, IsIn, IsOptional, IsString, IsUUID, Length, Matches, MaxLength } from 'class-validator';
import { RESPOSTAS_COM_PIN } from '../notas-compra.regras';

// AS PORTAS DAS NOTAS DE COMPRA (fase N1) — V100 e V158: o corpo e a consulta chegam crus e são conferidos pela classe com
// `forbidNonWhitelisted` (`lerPelaPorta`, `convocacao/dto/oferta.dto.ts`); campo de fora = 400 com o nome, nada lido nem gravado.
// A tela (fase N2) ainda não existe: os campos abaixo são os do protótipo `mockups/regem-notas-de-compra-sefaz.html`.
//
// | Rota                                              | Quem manda (protótipo)                 | Campo          | Regra                       |
// |---------------------------------------------------|----------------------------------------|----------------|-----------------------------|
// | GET  /notas-compra (consulta)                     | Estoque › Notas de compra              | situacao?      | as 6 situações              |
// |                                                   |                                        | busca?         | texto até 80                |
// |                                                   |                                        | unidadeId?     | uuid                        |
// |                                                   |                                        | de?, ate?      | AAAA-MM-DD                  |
// |                                                   |                                        | pagina?        | 1 a 9999                    |
// | POST /notas-compra/lojas/:unidadeId/ligar         | "Ligar" (passo 3, as lojas)            | soORegemBusca  | true (NS-6: o contador antes)|
// | POST /notas-compra/ciencia/autorizar              | "Ligar" (passo 4, a Ciência)           | pin            | o PIN de aprovação          |
// | POST /notas-compra/:id/responder                  | o diálogo de cada resposta             | resposta       | as 3 respostas com PIN      |
// |                                                   |                                        | justificativa? | 15 a 255 (só "não realizada")|
// |                                                   |                                        | pin            | o PIN de aprovação          |
// | POST /notas-compra/buscar-pela-chave              | "Buscar pela chave" (NS-10)            | chave          | 44 posições (com a máscara) |
// |                                                   |                                        | unidadeId?     | uuid                        |

export const SITUACOES_DA_LISTA = ['todas', 'sem_resposta', 'prazo_chegando', 'respondidas', 'canceladas', 'com_problema'] as const;
export type SituacaoDaLista = (typeof SITUACOES_DA_LISTA)[number];

const DIA = /^20\d{2}-\d{2}-\d{2}$/;

export class ListarNotasDto {
  @IsOptional()
  @IsIn(SITUACOES_DA_LISTA as unknown as string[], { message: `situacao: uma destas — ${SITUACOES_DA_LISTA.join(', ')}.` })
  situacao?: SituacaoDaLista;

  @IsOptional()
  @IsString({ message: 'busca: texto.' })
  @MaxLength(80, { message: 'busca: até 80 letras.' })
  busca?: string;

  @IsOptional()
  @IsUUID('loose', { message: 'unidadeId: a loja vem pelo id dela.' })
  unidadeId?: string;

  @IsOptional()
  @Matches(DIA, { message: 'de: um dia no formato AAAA-MM-DD.' })
  de?: string;

  @IsOptional()
  @Matches(DIA, { message: 'ate: um dia no formato AAAA-MM-DD.' })
  ate?: string;

  @IsOptional()
  @Matches(/^[1-9]\d{0,3}$/, { message: 'pagina: um número de 1 a 9999.' })
  pagina?: string;
}

export class LigarLojaDto {
  @Equals(true, { message: 'soORegemBusca: confirme que só o Regem busca as notas deste CNPJ (se o contador busca, combinem um só).' })
  soORegemBusca!: true;
}

export class AutorizarCienciaDto {
  @IsString({ message: 'pin: o PIN de aprovação.' })
  @MaxLength(12, { message: 'pin: o PIN de aprovação.' })
  pin!: string;
}

export class ResponderNotaDto {
  @IsIn(RESPOSTAS_COM_PIN as unknown as string[], { message: `resposta: uma destas — ${RESPOSTAS_COM_PIN.join(', ')}.` })
  resposta!: (typeof RESPOSTAS_COM_PIN)[number];

  @IsOptional()
  @IsString({ message: 'justificativa: texto.' })
  @Length(15, 255, { message: 'justificativa: de 15 a 255 letras.' })
  justificativa?: string;

  @IsString({ message: 'pin: o PIN de aprovação.' })
  @MaxLength(12, { message: 'pin: o PIN de aprovação.' })
  pin!: string;
}

export class BuscarPelaChaveDto {
  @IsString({ message: 'chave: a chave de acesso da nota.' })
  @MaxLength(80, { message: 'chave: a chave de acesso tem 44 posições.' })
  chave!: string;

  @IsOptional()
  @IsUUID('loose', { message: 'unidadeId: a loja vem pelo id dela.' })
  unidadeId?: string;
}
