import type { Type } from '@nestjs/common';
import type { ModuleRef } from '@nestjs/core';
import { GorjetaService } from '../prazos-pessoas/gorjeta/gorjeta.service';
import { prazosDasPessoasDisponivel } from '../prazos-pessoas/prazos-pessoas.comum';
import { PrazosPessoasService } from '../prazos-pessoas/prazos-pessoas.service';

// O que os serviços dos prazos das pessoas no Mister usam em comum (fase D5): achar os serviços das telas e falar com eles como a pessoa.

/** Os serviços das telas que os avisos leem. */
export interface LeituraDosPrazos {
  prazos: PrazosPessoasService;
  gorjeta: GorjetaService;
}

/** Achados na hora: o módulo dos prazos é só da nuvem e não entra no do Mister (ERR-321). */
function achar<T extends object>(moduleRef: ModuleRef | undefined, montar: (de: <S>(classe: Type<S>) => S) => T): T | null {
  if (!prazosDasPessoasDisponivel() || !moduleRef) return null;
  try {
    return montar((classe) => moduleRef.get(classe, { strict: false }));
  } catch {
    return null;
  }
}

/** Nulo: desligado aqui, ou sem o módulo. */
export const paraLerOsPrazos = (moduleRef: ModuleRef | undefined): LeituraDosPrazos | null =>
  achar(moduleRef, (de) => ({ prazos: de(PrazosPessoasService), gorjeta: de(GorjetaService) }));
