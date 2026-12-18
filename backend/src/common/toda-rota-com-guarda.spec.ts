import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from '../app.module';
import { ROTAS_FORA_DO_PREFIXO } from '../modules/integracao-api/ligacao.regras';
import { GUARDAS_DE_COMPLEMENTO, GUARDAS_DE_ENTRADA, ROTAS_ABERTAS } from './rotas-abertas.teste-spec';
import { rotasComGuardas } from './rotas-com-guardas.teste-spec';

// A31 — toda rota nasce fechada. O guarda de entrada vai controlador a controlador (`@UseGuards(JwtAuthGuard…)`), e nada
// reprovava uma rota nova que nascesse sem ele: os testes da área montam os serviços à mão e não passam pelo guarda. Aqui o app
// inteiro sobe, como no `app-sobe.spec.ts`, cada rota é lida dos controladores que o Nest registrou (também as fora do Swagger e
// as fora do prefixo), e a rota sem guarda de entrada só passa se estiver em `rotas-abertas.teste-spec.ts`, no grupo do motivo.

jest.setTimeout(180_000);

const COMO_RESOLVER =
  'Rota da API sem guarda de entrada: ponha o guarda no controlador (`@UseGuards(JwtAuthGuard, …)` ou o da credencial do aparelho, do servidor da loja ou da integração) ou, se ela é aberta de propósito, acrescente a linha em backend/src/common/rotas-abertas.teste-spec.ts, no grupo do motivo (onde a prova de quem chama acontece). Rota que ganhou guarda ou saiu: tire a linha.';
const COMO_CLASSIFICAR =
  'Guarda que não está classificado: acrescente o nome em backend/src/common/rotas-abertas.teste-spec.ts — em GUARDAS_DE_ENTRADA se ele recusa quem chama sem credencial, em GUARDAS_DE_COMPLEMENTO se ele só vale depois de um de entrada (lê a pessoa, a loja ou o aparelho que o outro montou).';

const nomeDoGuarda = (g: unknown) => (typeof g === 'function' ? g.name : ((g as object | null)?.constructor?.name ?? String(g)));

describe('A31 · toda rota nasce fechada', () => {
  let rotas = new Map<string, string[]>();
  let doSwagger: string[] = [];
  let semExclusao = new Set<string>();

  beforeAll(async () => {
    process.env.DATABASE_URL ??= process.env.TEST_PG_URL ?? 'postgresql://ninguem:ninguem@127.0.0.1:1/ninguem';
    process.env.JWT_SECRET ??= 'teste-toda-rota-com-guarda';
    const app = await NestFactory.create(AppModule, { logger: false, abortOnError: false });
    try {
      app.setGlobalPrefix('api/v1');
      const doc = SwaggerModule.createDocument(app, new DocumentBuilder().build());
      doSwagger = Object.entries(doc.paths).flatMap(([caminho, metodos]) => Object.keys(metodos as object).map((m) => `${m.toUpperCase()} ${caminho}`));
      // O caminho de verdade: como o `main.ts`, as rotas de `ROTAS_FORA_DO_PREFIXO` ficam sem o `/api/v1`.
      rotas = new Map([...rotasComGuardas(app, 'api/v1', ROTAS_FORA_DO_PREFIXO)].map(([r, gs]) => [r, gs.map(nomeDoGuarda)]));
      // Para comparar com o Swagger (que põe o prefixo em todas): a mesma leitura, sem as exceções do prefixo.
      semExclusao = new Set(rotasComGuardas(app).keys());
    } finally {
      await app.close();
    }
  });

  const entrada = new Set<string>(GUARDAS_DE_ENTRADA);
  const complemento = new Set<string>(GUARDAS_DE_COMPLEMENTO);
  const abertas = ROTAS_ABERTAS.flatMap((g) => g.rotas);
  const temEntrada = (r: string) => (rotas.get(r) ?? []).some((g) => entrada.has(g));

  it('a leitura enxerga a API inteira: mais de mil rotas, e toda rota do Swagger está nela', () => {
    expect(rotas.size).toBeGreaterThan(1000);
    // O Swagger desdobra a rota `@All` (o repasse do totem) em cada método; a leitura a guarda uma vez, como `ALL`.
    const naLeitura = (r: string) => semExclusao.has(r) || semExclusao.has(`ALL ${r.slice(r.indexOf(' ') + 1)}`);
    const foraDaLeitura = doSwagger.filter((r) => !naLeitura(r)).sort();
    expect(foraDaLeitura).toEqual([]);
  });

  it('toda rota tem guarda de entrada, ou está na lista das abertas com o motivo', () => {
    const lista = new Set(abertas);
    const semGuarda = [...rotas.keys()].filter((r) => !temEntrada(r) && !lista.has(r)).sort();
    expect({ semGuarda, comoResolver: semGuarda.length ? COMO_RESOLVER : '' }).toEqual({ semGuarda: [], comoResolver: '' });
  });

  it('toda rota da lista existe e continua sem guarda de entrada (a lista não guarda rota velha)', () => {
    const naoExiste = abertas.filter((r) => !rotas.has(r)).sort();
    const ganhouGuarda = abertas.filter((r) => rotas.has(r) && temEntrada(r)).sort();
    expect({ naoExiste, ganhouGuarda, comoResolver: naoExiste.length || ganhouGuarda.length ? COMO_RESOLVER : '' }).toEqual({
      naoExiste: [],
      ganhouGuarda: [],
      comoResolver: '',
    });
  });

  it('cada rota aparece uma vez só na lista, no formato da leitura, e cada grupo tem o motivo', () => {
    const vistas = new Set<string>();
    const repetidas: string[] = [];
    for (const r of abertas) {
      if (vistas.has(r)) repetidas.push(r);
      vistas.add(r);
      expect(r).toMatch(/^(GET|POST|PUT|PATCH|DELETE|OPTIONS|HEAD|SEARCH|ALL) \/[^\s]*$/);
    }
    expect(repetidas).toEqual([]);
    for (const g of ROTAS_ABERTAS) {
      expect(g.motivo.trim().length).toBeGreaterThan(30);
      expect(g.rotas.length).toBeGreaterThan(0);
    }
  });

  it('todo guarda usado numa rota está classificado (guarda novo reprova até alguém decidir se ele fecha a rota)', () => {
    const usados = new Set([...rotas.values()].flat());
    const semClasse = [...usados].filter((g) => !entrada.has(g) && !complemento.has(g)).sort();
    expect({ semClasse, comoClassificar: semClasse.length ? COMO_CLASSIFICAR : '' }).toEqual({ semClasse: [], comoClassificar: '' });
  });

  it('nenhum guarda está nas duas listas', () => {
    expect(GUARDAS_DE_ENTRADA.filter((g) => complemento.has(g))).toEqual([]);
  });
});
