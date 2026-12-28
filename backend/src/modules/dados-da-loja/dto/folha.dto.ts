import { Matches } from 'class-validator';

/** "Conferi, está certo": volta o resumo do que a pessoa viu. */
export class ConferiFolhaDto {
  @Matches(/^[0-9a-f]{32}$/, { message: 'visto: o que veio com a folha.' })
  visto!: string;
}
