import { ServiceUnavailableException } from '@nestjs/common';

// O SERVIÇO DE FORA NÃO RESPONDEU (achado do vigia de código, 10/12/2026 — família do ERR-1757). A IA, o gerador de imagem ou
// outro serviço de terceiro caiu, demorou ou recusou: a pessoa recebe 503 com a mensagem pronta e um caminho ("você pode
// criar o banner com o seu texto"), e a próxima tentativa costuma passar. Não é defeito do Regem: o filtro global registra
// como AVISO no log local (com o motivo) e na telemetria, com o tipo próprio `terceiro_indisponivel` (a nuvem agrupa pelo
// tipo e não troca o nível de um grupo que já existe). Use SÓ quando o 503 é a falha do terceiro — a falha do próprio Regem
// (banco, código) continua erro.
export class TerceiroIndisponivelException extends ServiceUnavailableException {
  constructor(
    mensagem: string,
    /** Quem não respondeu, para o log e a telemetria (ex.: "IA da empresa"). Nunca vai ao cliente. */
    readonly terceiro: string,
  ) {
    super(mensagem);
  }
}
