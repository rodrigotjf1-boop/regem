import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Global, type INestApplication, Module, ValidationPipe } from '@nestjs/common';
import { APP_GUARD, NestFactory } from '@nestjs/core';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { JwtModule } from '@nestjs/jwt';
import { ThrottlerModule } from '@nestjs/throttler';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { CfThrottlerGuard } from '../../../common/cf-throttler.guard';
import { CloudOnlyGuard } from '../../../common/cloud-only.guard';
import * as schema from '../../../db/schema';
import { DRIZZLE } from '../../../db/drizzle.module';
import type { Proposta } from '../../../dms/integracao-dms';
import { AuditoriaService } from '../../auditoria/auditoria.service';
import type { BancoDaNuvem } from '../../dados-da-loja/banco-da-nuvem.teste-spec';
import { ROTAS_FORA_DO_PREFIXO } from '../../integracao-api/ligacao.regras';
import { assinarEnvio } from './assinatura';
import { APLICATIVOS_DE_TESTE, BancoDeFora, ENVIAR, LEITURA, type LigacaoDaProva } from './banco-de-fora.teste-spec';
import { doTipo, type EfeitoDeFora, nivelDoEfeito, type SistemaDeFora, type TipoDeFora } from './catalogo';
import { SugestoesDeForaModule } from './de-fora.module';

/* eslint-disable @typescript-eslint/no-explicit-any */

// SÓ PARA SPECS: a porta das sugestões por HTTP de verdade (o guarda, o corpo cru e o pipe da API), com um DMS ID de mentira que assina, e as empresas
// inventadas. A ligação entra direto no banco: o clique tem a prova dele. O banco é o da nuvem, com todas as migrations.

const KID = 'chave-de-teste-das-sugestoes';
/** O que esta casa muda no ambiente, e devolve no fim. */
export const AMBIENTE_DA_PORTA = ['EDGE_MODE', 'TRUST_CLOUDFLARE', 'ACEITAR_INTEGRACOES', 'DMS_ID_LIGADO', 'DMS_ID_EMISSOR', 'DMS_ID_RECURSO', 'DMS_ID_APLICATIVOS', 'SUGESTOES_DE_FORA'] as const;

export type Resposta = { status: number; c: any; repetida: boolean };

export class PortaDeTeste extends BancoDeFora {
  readonly pool: Pool;
  readonly db: any;
  private app!: INestApplication;
  private servidor!: Server;
  private chavePrivada!: ReturnType<typeof generateKeyPairSync>['privateKey'];
  private emissor = '';
  private readonly antes: Record<string, string | undefined> = {};
  private ip = 0;
  origem = '';

  constructor(banco: BancoDaNuvem, quem: string) {
    const pool = new Pool({ connectionString: banco.url, max: 8, application_name: quem });
    super(async (texto, valores = []) => (await pool.query(texto, valores as any[])).rows);
    this.pool = pool;
    this.db = drizzle(pool, { schema });
  }

  async subir(): Promise<void> {
    for (const k of AMBIENTE_DA_PORTA) this.antes[k] = process.env[k];
    for (const k of ['EDGE_MODE', 'ACEITAR_INTEGRACOES']) delete process.env[k];
    const par = generateKeyPairSync('ec', { namedCurve: 'P-384' });
    this.chavePrivada = par.privateKey;
    const jwk = { ...par.publicKey.export({ format: 'jwk' }), kid: KID, use: 'sig', alg: 'ES384' };
    this.servidor = createServer((req, res) => {
      if (req.url !== '/oidc/jwks') return void res.writeHead(404).end();
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ keys: [jwk] }));
    });
    await new Promise<void>((ok) => this.servidor.listen(0, '127.0.0.1', ok));
    this.emissor = `http://127.0.0.1:${(this.servidor.address() as AddressInfo).port}/oidc`;
    Object.assign(process.env, { TRUST_CLOUDFLARE: 'true', DMS_ID_LIGADO: 'true', DMS_ID_EMISSOR: this.emissor, DMS_ID_APLICATIVOS: JSON.stringify(APLICATIVOS_DE_TESTE), SUGESTOES_DE_FORA: '1' });

    const db = this.db;
    @Global()
    @Module({ providers: [{ provide: DRIZZLE, useValue: db }, { provide: AuditoriaService, useValue: new AuditoriaService(db) }], exports: [DRIZZLE, AuditoriaService] })
    class InfraTeste {}
    @Module({
      // As duas do meio são do pedido de manutenção, que o toque abre.
      imports: [InfraTeste, EventEmitterModule.forRoot(), JwtModule.register({ global: true, secret: 'segredo-so-deste-teste' }), ThrottlerModule.forRoot([{ ttl: 60_000, limit: 5_000 }]), SugestoesDeForaModule],
      providers: [{ provide: APP_GUARD, useClass: CfThrottlerGuard }, { provide: APP_GUARD, useClass: CloudOnlyGuard }],
    })
    class AppTeste {}
    this.app = await NestFactory.create(AppTeste, { logger: false, rawBody: true, abortOnError: false });
    (this.app as any).useBodyParser('json', { limit: '10mb' });
    this.app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    this.app.setGlobalPrefix('api/v1', { exclude: ROTAS_FORA_DO_PREFIXO });
    await this.app.listen(0, '127.0.0.1');
    this.origem = `http://127.0.0.1:${(this.app.getHttpServer().address() as AddressInfo).port}`;
    process.env.DMS_ID_RECURSO = `${this.origem}/api/v1/integracao`;
  }
  async descer(): Promise<void> {
    await this.app?.close();
    await new Promise((ok) => (this.servidor ? this.servidor.close(ok) : ok(null)));
    await this.pool.end();
    for (const [k, v] of Object.entries(this.antes)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }

  tokenDo(sistema: SistemaDeFora, permissoes = `${LEITURA} ${ENVIAR}`): string {
    const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url');
    const agora = Math.floor(Date.now() / 1000);
    const cabeca = b64({ alg: 'ES384', typ: 'at+jwt', kid: KID });
    const corpo = b64({
      iss: this.emissor, aud: process.env.DMS_ID_RECURSO, sub: APLICATIVOS_DE_TESTE[sistema], client_id: APLICATIVOS_DE_TESTE[sistema], scope: permissoes, iat: agora, exp: agora + 3600, jti: randomUUID(),
    });
    return `${cabeca}.${corpo}.${sign('sha384', Buffer.from(`${cabeca}.${corpo}`), { key: this.chavePrivada, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`;
  }

  // ─── O envio ───────────────────────────────────────────────────────────────

  async mandar(l: LigacaoDaProva, corpo: unknown, o: { rota?: string; assinaturaErrada?: boolean; numero?: string; permissoes?: string; cru?: string; quando?: Date; semLigacao?: boolean; token?: string } = {}): Promise<Resposta> {
    const cru = o.cru ?? JSON.stringify(corpo);
    const numero = o.numero ?? String((corpo as any)?.numero ?? `enc-${randomUUID()}`);
    const assinatura = assinarEnvio(l.ligacao, numero, o.assinaturaErrada ? `${cru} ` : cru, o.quando);
    const r = await fetch(`${this.origem}/api/v1/integracao/mister/propostas${o.rota ?? ''}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json', 'cf-connecting-ip': `10.8.${Math.floor(++this.ip / 250)}.${this.ip % 250}`,
        authorization: `Bearer ${o.token ?? this.tokenDo(l.sistema, o.permissoes)}`, ...(o.semLigacao ? {} : { 'DMS-Ligacao': l.ligacao }), ...assinatura,
      },
      body: cru,
    });
    return { status: r.status, c: await r.json().catch(() => null), repetida: r.headers.get('idempotent-replayed') === 'true' };
  }
  encerrar = (l: LigacaoDaProva, chave: string, motivo: 'resolvido' | 'cancelado' = 'resolvido') => this.mandar(l, { chave, motivo }, { rota: '/encerrar' });
}

// ─── As sugestões de exemplo ───────────────────────────────────────────────────

export const emMin = (min: number, agora = new Date()): string => new Date(agora.getTime() + min * 60_000).toISOString();

export type FatosDoExemplo = Record<string, string | number>;
/** Uma sugestão certa do tipo, com estes fatos por cima dos de exemplo. */
export function sugestaoDoTipo(tipo: TipoDeFora, T: string, loja: string | null, o: { fatos?: FatosDoExemplo; chave?: string; lidoEm?: string; venceEm?: string; agora?: Date } = {}): Proposta {
  const agora = o.agora ?? new Date();
  const lido = o.lidoEm ?? emMin(-1, agora);
  const sorte = randomUUID().slice(0, 12);
  const base: Record<TipoDeFora, FatosDoExemplo> = {
    'cardapio.item_fora_do_ar': { produto_codigo: sorte, produto_nome: 'X-Exemplo', desde: emMin(-20, agora), motivo: 'pausado' },
    'totem.parado': { aparelho_nome: 'Totem 1', desde: emMin(-20, agora), motivo: 'sem_sinal' },
    'tv.parada': { aparelho_nome: 'TV do balcão', desde: emMin(-20, agora), motivo: 'sem_sinal' },
    'campanha.espera_aprovacao': { campanha_nome: 'Combo de sexta', pessoas: 320, desde: emMin(-120, agora), vence_em: emMin(600, agora) },
  };
  const fatos = { ...base[tipo], ...o.fatos };
  const t = doTipo(tipo);
  const efeito: EfeitoDeFora = t.efeitos[0];
  return {
    numero: `n-${randomUUID()}`,
    chave: o.chave ?? `${t.sistema}/${tipo.split('.')[0]}/${sorte}`,
    origem: { produto: t.sistema, regra: 'conferencia_de_cinco_minutos' },
    empresa: T,
    ...(loja ? { loja } : {}),
    tipo,
    versao_do_tipo: t.versao,
    fatos: Object.entries(fatos).map(([fato, valor]) => ({ fato, valor, fonte: 'leitura_propria', lido_em: lido })),
    opcoes: [{ id: 'fazer', efeito, nivel: nivelDoEfeito(efeito), recomendada: true }, { id: 'deixar', efeito: 'nenhum', nivel: 'propor' }],
    se_ninguem_decidir: 'nada_muda',
    urgencia_sugerida: 'hoje',
    vence_em: o.venceEm ?? emMin(60 * 24, agora),
  };
}
