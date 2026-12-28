import { BadRequestException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { IsIn, IsUUID, validateSync, type ValidationError } from 'class-validator';

// AS PORTAS DA OFERTA (frente 3 da contratação, fase 6) — V100 e V158: cada corpo e cada consulta só com os campos que a tela
// manda DE FATO, cada um com o valor exato; o resto volta 400 com o nome, antes de ler ou gravar. O pipe GLOBAL da API
// (`whitelist: true`, sem `forbidNonWhitelisted`) DESCARTA calado o campo de fora: por isso as rotas recebem o corpo cru (`any`,
// que o pipe global não valida) e conferem aqui, pela classe, com `forbidNonWhitelisted`.
//
// | Rota                                         | Quem manda                    | Campo        | Regra                          |
// |----------------------------------------------|-------------------------------|--------------|--------------------------------|
// | GET  /turnos-oferecidos/previa (consulta)    | a gaveta "Oferecer…" (Escala) | alocacaoId   | uuid (o formato solto, ERR-1015)|
// | POST /turnos-oferecidos                      | o "Oferecer o turno"          | alocacaoId   | uuid                           |
// | POST /publico/trabalhador/:codigo/ofertas/:id | a página do trabalhador       | resposta     | 'posso' ou 'nao_posso'         |

export class AlocacaoDaOfertaDto {
  @IsUUID('loose', { message: 'alocacaoId: o turno vem pelo id dele.' })
  alocacaoId!: string;
}

export class RespostaDaOfertaDto {
  @IsIn(['posso', 'nao_posso'], { message: 'resposta: "posso" ou "nao_posso".' })
  resposta!: 'posso' | 'nao_posso';
}

function frases(erros: ValidationError[]): string[] {
  const out: string[] = [];
  for (const e of erros) {
    for (const msg of Object.values(e.constraints ?? {}))
      out.push(/should not exist/.test(msg) ? `Campo que a tela não manda: "${e.property}".` : msg);
    // O problema de um item de lista vem dentro dele: sem isto, a recusa saía sem o motivo. O mesmo em vários itens é dito uma vez.
    if (e.children?.length) out.push(...new Set(frases(e.children)));
  }
  return out;
}

/** O corpo (ou a consulta) conferido pela classe, recusando o campo desconhecido: 400 com cada problema, nada lido nem gravado. */
export function lerPelaPorta<T extends object>(Classe: new () => T, corpo: unknown): T {
  if (!corpo || typeof corpo !== 'object' || Array.isArray(corpo))
    throw new BadRequestException({ message: 'O pedido precisa vir num objeto JSON.', code: 'CORPO_INVALIDO' });
  const instancia = plainToInstance(Classe, corpo);
  const erros = validateSync(instancia as object, {
    whitelist: true,
    forbidNonWhitelisted: true,
    validationError: { target: false, value: false },
  });
  if (erros.length) throw new BadRequestException({ message: frases(erros).join(' '), code: 'CORPO_INVALIDO' });
  return instancia;
}
