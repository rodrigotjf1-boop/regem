// AS ROTINAS AUTOMÁTICAS DESTE PROCESSO — a chave da troca da VPS (29/11/2026, Boston → São Paulo).
//
// A API roda as rotinas como "instância única, sem lock distribuído" (`jobs.service.ts`): 118 `@Cron`/`@Interval` — os leitores
// do iFood e da 99, os avisos, as retomadas do atendente, as conferências do Pix… Duas API ligadas no MESMO banco fariam tudo
// em dobro. `ROTINAS_DESLIGADAS=1` sobe a API SEM o agendador (`ScheduleModule` fora do `AppModule`): nenhum `@Cron`/`@Interval`
// monta, e o resto (rotas, webhooks, tempo real) funciona igual. Serve para ligar a VPS nova AO LADO da antiga e testá-la por um
// endereço provisório; na troca, a antiga para e a nova sobe SEM a variável. O `/ping` diz `rotinas: false` enquanto ela vale.
//
// Lida do ambiente do PROCESSO (as variáveis do contêiner no EasyPanel), na hora em que o `AppModule` é carregado — antes do
// `ConfigModule`: um `ROTINAS_DESLIGADAS` escrito no `.env`/`.env.local` NÃO desliga nada. No servidor da loja, nunca se usa.
export function rotinasDesligadas(env: NodeJS.ProcessEnv = process.env): boolean {
  const v = String(env.ROTINAS_DESLIGADAS ?? '').trim().toLowerCase();
  return v === '1' || v === 'true' || v === 'sim';
}
