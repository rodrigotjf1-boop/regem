// O SINAL "DOMINGO QUINZENAL" DE UMA PESSOA (15/12/2026; migs 576 e 577). A folga cai num domingo pelo menos 1 vez a cada 2
// semanas para as empregadas: CLT, art. 386 ("Havendo trabalho aos domingos, será organizada uma escala de revezamento
// quinzenal, que favoreça o repouso dominical"), e Portaria MTE 2.041/2026, art. 5º, § 3º. Para os demais, a regra do
// comércio: 1 domingo a cada 3 semanas (Lei 10.101/2000, art. 6º). A contabilidade da loja piloto mandou seguir o art. 386.
//
// Uma função só, PURA, para o sinal: o serviço dos dados pessoais (`modules/colaborador/dados-pessoais.service.ts`) grava o
// resultado em `colaborador_regra_trabalho.domingo_quinzenal`, NA MESMA TRANSAÇÃO em que salva o sexo; a tabela desce ao
// servidor da loja e a escala lê dali (`EscalaService.pessoaDaEmpresa`). O sexo é o do S-2200 do eSocial ('M' | 'F'); sem o
// sexo informado, o sinal é falso (a regra geral do comércio).
//
// `dispensaArt386`: hoje NINGUÉM passa. É para o dia em que a contabilidade confirmar uma convenção coletiva (CCT) que dispense
// o art. 386 — aí ele vira um ajuste da EMPRESA, e o sinal de todas as pessoas dela é refeito numa operação só no banco (um
// `update colaborador_regra_trabalho … from colaborador_dados_pessoais …` na mesma transação que grava o ajuste, com o
// carimbo de mudança para descer). Não está construído.
export function domingoQuinzenalDe(
  dados: { sexo?: string | null },
  { dispensaArt386 = false }: { dispensaArt386?: boolean } = {},
): boolean {
  return dados.sexo === 'F' && !dispensaArt386;
}
