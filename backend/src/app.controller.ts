import { Controller, Get, Inject } from '@nestjs/common';
import { DRIZZLE, DrizzleDB } from './db/drizzle.module';
import { checarBanco } from './common/saude-banco';
import { versaoDoBuild } from './common/versao-do-build';

// Health-check de infraestrutura (deploy na nuvem — Dokploy —, e o mesmo binário no servidor local).
// Antes devolvia `{status:'ok'}` FIXO — nem dava para saber se o banco estava de pé. Agora
// confere o banco de verdade (mesmo `select 1` com prazo curto e cache de ~3 s que o /ping
// usa — as duas rotas dividem o cache, então um health-check frequente não vira carga no
// Postgres).
// ⚠️ ESTA ROTA CONTINUA RESPONDENDO 200 mesmo com o banco fora, de propósito: ela é o
// sinal de VIDA que o painel da hospedagem (Dokploy) pode usar para decidir se reinicia o contêiner. Uma oscilação do
// Postgres derrubaria todas as APIs em cascata — foi assim o incidente de sobrecarga de
// agosto. O estado do banco vai no corpo (`banco`, `status: degradado`), para quem
// monitora agir; quem precisa de "dá para operar?" usa o /ping, que devolve 503.
// `versao` (17/12/2026): a impressão do código que o build gravou (`common/versao-do-build.ts`) — o deploy se confere
// por ela: `node backend/scripts/impressao-do-codigo.js --git origin/main` dá a do commit.
@Controller('health')
export class AppController {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  @Get()
  async check() {
    const banco = await checarBanco(this.db);
    return {
      status: banco.ok ? 'ok' : 'degradado',
      service: 'regen-api',
      banco: banco.ok,
      versao: versaoDoBuild(),
      ts: new Date().toISOString(),
    };
  }
}
