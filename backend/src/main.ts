import { ehServidorLocal } from './common/modo';
import { HttpAdapterHost, NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Logger, ValidationPipe } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
// `compression` é CommonJS sem exportação padrão: o import default compila para algo que não
// é função e derruba o boot. Resolve nos dois formatos.
import * as compressionNs from 'compression';
const compression: () => any = (compressionNs as any).default ?? (compressionNs as any);
import { readFileSync } from 'fs';
import { AppModule } from './app.module';
import { carregarEnvSeguro } from './secure-env';
import { verificarIntegridade } from './integridade';
import { TelemetriaLogger } from './common/telemetria-logger';
import { rotinasDesligadas } from './common/rotinas';
import { TelemetriaExceptionFilter } from './common/telemetria-exception.filter';
import { aceitarRelatosDoNavegador } from './common/corpo-do-relato';
import { ROTAS_FORA_DO_PREFIXO } from './modules/integracao-api/ligacao.regras';
import { setDefaultResultOrder } from 'node:dns';

// Edge (serviço Windows): o IPv6 costuma NÃO rotear no contexto do serviço → a resolução IPv6-first
// falha ("O nome remoto não pôde ser resolvido: api.dmsregem.com") e a validação de licença/a
// telemetria quebram. Preferir IPv4 (o MESMO fix do sync-daemon desde a 1.22) elimina isso; o Happy
// Eyeballs ainda tenta IPv6 como fallback. Global — vale p/ todo fetch/http do backend.
setDefaultResultOrder('ipv4first');

// REDE DE SEGURANÇA DO PROCESSO. No Node 15+, uma promessa rejeitada sem tratamento ENCERRA o
// processo. Reproduzido no servidor local (set/2026): o aviso de status do delivery, disparado com
// `void this.dispararWebhook(...)`, leu uma tabela só-da-nuvem, rejeitou — e a API da loja inteira
// caiu (a cada mudança de status). O backend tem dezenas de `void promessa` sem .catch; um erro
// num trabalho de fundo não pode derrubar a operação da loja nem a nuvem.
//  • unhandledRejection: registra com a pilha e SEGUE (o trabalho que falhou já não tem a quem
//    responder; derrubar o processo só piora);
//  • uncaughtException: estado desconhecido → registra e SAI(1) para o gerenciador de serviço
//    (NSSM no servidor local, Dokploy na nuvem) reiniciar limpo — como os daemons (E1).
const logProcesso = new Logger('Processo');
process.on('unhandledRejection', (e: any) => {
  logProcesso.error(`promessa rejeitada sem tratamento: ${e?.code ? `[${e.code}] ` : ''}${e?.message ?? e}`, e?.stack);
});
process.on('uncaughtException', (e: any) => {
  logProcesso.error(`exceção não tratada — reiniciando: ${e?.message ?? e}`, e?.stack);
  process.exit(1);
});

async function bootstrap() {
  // Fase 1 (proteção): decifra segredos do .env cifrados com DPAPI (enc:), se houver.
  // No-op quando não há criptografia (nuvem/edge padrão) — seguro rodar sempre.
  carregarEnvSeguro();
  // Fase 2: confere a integridade do bundle contra o manifesto (só no edge empacotado).
  verificarIntegridade();

  // Fail-fast de segurança: sem segredo forte / sem CORS em produção, o app NÃO sobe
  // (melhor recusar a subir do que rodar com segredo indefinido ou CORS aberto).
  const secret = process.env.JWT_SECRET;
  if (!secret || secret.length < 16) {
    throw new Error(
      'JWT_SECRET ausente ou fraco (mín. 16 caracteres). Defina no ambiente antes de subir.',
    );
  }
  const isProd = process.env.NODE_ENV === 'production';
  const corsOrigin = process.env.CORS_ORIGIN;
  if (isProd && !corsOrigin) {
    throw new Error(
      'CORS_ORIGIN é obrigatório em produção (defina as origens permitidas, separadas por vírgula).',
    );
  }

  // Edge: HTTPS local com o cert do próprio servidor (SW + câmera na LAN sem
  // internet). Aponte EDGE_TLS_CERT/EDGE_TLS_KEY para os arquivos PEM.
  let httpsOptions: { key: Buffer; cert: Buffer } | undefined;
  if (process.env.EDGE_TLS_CERT && process.env.EDGE_TLS_KEY) {
    try {
      httpsOptions = {
        cert: readFileSync(process.env.EDGE_TLS_CERT),
        key: readFileSync(process.env.EDGE_TLS_KEY),
      };
    } catch (e) {
      console.error('EDGE_TLS_* configurado mas não pôde ler os certificados:', e);
    }
  }

  // rawBody: true mantém o corpo cru (req.rawBody) — necessário para verificar
  // a assinatura do webhook do Stripe.
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    rawBody: true,
    ...(httpsOptions ? { httpsOptions } : {}),
  });

  // Atrás do proxy do Dokploy: confia no 1º hop para que req.ip = IP REAL do
  // cliente (X-Forwarded-For). Sem isto o rate-limit por IP conta todo mundo como
  // o IP do proxy (throttle global / mal atribuído). No edge (sem proxy) é inócuo.
  // Com a Cloudflare na frente a cadeia ganha um salto (Cloudflare → Dokploy →
  // API): defina TRUST_PROXY=2 no ambiente da nuvem no dia da virada. Só subir o
  // número quando o proxy REALMENTE existir — hop confiado a mais = X-Forwarded-For
  // forjável pelo cliente.
  const trustProxy = Number(process.env.TRUST_PROXY ?? 1);
  app.set('trust proxy', Number.isFinite(trustProxy) ? trustProxy : 1);
  // O leitor da consulta (`?a[b]=1`) que o Express 4 usava; o padrão do 5 é o simples.
  app.set('query parser', 'extended');

  // Limite de corpo: o default do Express é 100kb, o que estourava 413 no /sync/push
  // quando o edge acumulava muitas linhas. Sobe para SYNC ep. (o edge já fatia em
  // páginas de ~200 linhas — este é a rede de segurança). rawBody (Stripe) é preservado.
  const bodyLimit = process.env.BODY_LIMIT || '10mb';
  app.useBodyParser('json', { limit: bodyLimit });
  app.useBodyParser('urlencoded', { limit: bodyLimit, extended: true });
  // O relato da política de segurança da tela (A33, `POST /api/v1/csp/relato`): JSON com outro tipo, pequeno.
  aceitarRelatosDoNavegador(app);

  // Logger que também ENVIA os erros (error/fatal) pra telemetria da nuvem no edge —
  // captura falhas de background (pollers/jobs) além do HTTP 5xx do interceptor.
  app.useLogger(new TelemetriaLogger());

  // Filtro global: mantém a resposta padrão do Nest e, além disso, reporta 5xx e
  // exceções não tratadas à telemetria da distribuição (na nuvem, via o sink armado
  // no boot). 4xx de rotina não entram (não afogam o console).
  const { httpAdapter } = app.get(HttpAdapterHost);
  app.useGlobalFilters(new TelemetriaExceptionFilter(httpAdapter));

  // Cabeçalhos de segurança.
  app.use(helmet());

  // COMPRESSÃO: a primeira carga de uma loja mede 7,48 MB numa resposta e ia SEM compressão
  // (medido: o mesmo tamanho com e sem `Accept-Encoding: gzip`). Em 5.000 lojas voltando
  // juntas depois de um incidente são ~37 GB de saída. O `/sync/snapshot` já comprime na mão
  // (corpo opaco) e continua fora daqui — o filtro padrão não comprime octet-stream.
  app.use(compression());

  // CORS: '*' libera qualquer origem (edge/appliance na LAN — o app em :3001 chama
  // a API em :3002, e o host varia por loja); lista separada por vírgula em
  // produção nuvem; sem a var (dev) libera todas.
  // Auth é por Bearer (header), não cookie → CORS aberto não vaza sessão; ainda
  // assim, na NUVEM o correto é a lista fixa dos seus domínios (o '*' é só p/ edge).
  const ehEdgeMode = ehServidorLocal();
  if (isProd && !ehEdgeMode && corsOrigin?.trim() === '*') {
    // eslint-disable-next-line no-console
    console.warn(
      '[SEGURANÇA] CORS_ORIGIN="*" na nuvem — troque pela lista dos seus domínios (ex.: https://app.dmsregem.com).',
    );
  }
  app.enableCors(
    !corsOrigin
      ? { origin: true, credentials: true } // dev: reflete a origem e permite cookie
      : corsOrigin.trim() === '*'
        ? { origin: true } // edge/LAN: '*' NÃO pode ir com credentials → Bearer, não cookie
        : { origin: corsOrigin.split(',').map((o) => o.trim()), credentials: true }, // nuvem: cookie httpOnly (app.→api.)
  );

  // Prefixo versionado da API: /api/v1/* — menos os metadados do recurso protegido do Hub DMS
  // (RFC 9728: `/.well-known/oauth-protected-resource/api/v1/integracao`, na raiz do domínio).
  app.setGlobalPrefix('api/v1', { exclude: ROTAS_FORA_DO_PREFIXO });

  // Validação/whitelist automática dos DTOs.
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));

  // Swagger em /api/v1/docs — em produção só com SWAGGER_ENABLED=true.
  if (!isProd || process.env.SWAGGER_ENABLED === 'true') {
    const cfg = new DocumentBuilder()
      .setTitle('Regem API')
      .setDescription('Contrato da API do Regem (v1).')
      .setVersion('1.0')
      .addBearerAuth()
      .build();
    const doc = SwaggerModule.createDocument(app, cfg);
    SwaggerModule.setup('api/v1/docs', app, doc);
  }

  await app.listen(process.env.PORT ?? 3000);
  // A troca da VPS (`common/rotinas.ts`): quem está com as rotinas desligadas tem de aparecer no log de cara.
  if (rotinasDesligadas()) logProcesso.warn('ROTINAS DESLIGADAS (ROTINAS_DESLIGADAS): nenhuma rotina automática roda neste processo — só as rotas.');
}
bootstrap();
