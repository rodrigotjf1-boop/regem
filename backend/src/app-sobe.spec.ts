import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { OPTIONAL_DEPS_METADATA, PARAMTYPES_METADATA, SELF_DECLARED_DEPS_METADATA } from '@nestjs/common/constants';
import { AppModule } from './app.module';

// O APLICATIVO INTEIRO MONTA (ERR novo de 02/11/2026): um controlador novo com um guarda que depende de outro módulo
// (o SyncTokenGuard pede o EquipamentoService) compilava, passava em todos os testes — que montam os serviços à mão — e
// derrubava a API na hora de subir ("Nest can't resolve dependencies…"): o deploy ficaria fora do ar. Aqui o Nest resolve
// e instancia TODAS as dependências do AppModule, como o `gen-openapi.js` — sem `listen` (sem porta) e sem `init` (as
// rotinas de início não rodam).
jest.setTimeout(120_000);

const montar = () => {
  process.env.DATABASE_URL ??= process.env.TEST_PG_URL ?? 'postgresql://ninguem:ninguem@127.0.0.1:1/ninguem';
  process.env.JWT_SECRET ??= 'teste-app-sobe';
  return NestFactory.create(AppModule, { logger: false, abortOnError: false });
};

/** Os nomes dos parâmetros do construtor (o JS compilado mantém os nomes: `constructor(db, numero, …)`). */
function nomesDoConstrutor(cls: Function): string[] {
  const fonte = Function.prototype.toString.call(cls);
  const inicio = fonte.search(/constructor\s*\(/);
  if (inicio < 0) return [];
  // Sem os comentários (o JS compilado os mantém na lista de parâmetros): um parêntese ou uma vírgula dentro de um
  // comentário cortava a leitura, e o nome do @Optional saía errado — o furo falso do ERR-1794.
  const semComentarios = fonte.slice(inicio).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
  const m = /constructor\s*\(([^)]*)\)/.exec(semComentarios);
  return m ? m[1].split(',').map((p) => p.replace(/=.*$/s, '').trim()).filter(Boolean) : [];
}

describe('o aplicativo monta (todas as dependências resolvem)', () => {
  it('AppModule resolve o grafo de dependências', async () => {
    const app = await montar();
    expect(app).toBeDefined();
    await app.close();
  });

  // O atendente dentro do Regem (mig 519): as ferramentas são os controladores das rotas do robô, achados pelo `ModuleRef`
  // quando a aplicação sobe. Se um deles sumir ou mudar de nome, o motor fica desligado calado (a mensagem segue ao n8n).
  it('o atendente do Regem acha as rotas do robô pelo ModuleRef', async () => {
    const app = await montar();
    try {
      const { AtendenteFerramentasService } = await import('./modules/atendente/atendente-ferramentas.service');
      const ferramentas = app.get(AtendenteFerramentasService);
      ferramentas.onApplicationBootstrap();
      expect(ferramentas.estaPronto).toBe(true);
    } finally {
      await app.close();
    }
  });

  // O contrato do ponto oficial (mig 588; a fase 8 da contratação): quem está fora do módulo injeta pelo SÍMBOLO
  // `PONTO_OFICIAL_LEITURA` — o módulo `@Global` o fornece com o mesmo `PontoOficialLeituraService`, com os quatro métodos.
  it('o contrato do ponto oficial responde pelo símbolo, com o cartão do dia e a fonte do dia', async () => {
    const app = await montar();
    try {
      const { PONTO_OFICIAL_LEITURA } = await import('./common/ponto-oficial-leitura');
      const { PontoOficialLeituraService } = await import('./modules/ponto-oficial/ponto-oficial-leitura.service');
      const contrato = app.get(PONTO_OFICIAL_LEITURA, { strict: false });
      expect(contrato).toBe(app.get(PontoOficialLeituraService, { strict: false }));
      for (const m of ['tipoDoRelogioDaLoja', 'funcionarioNaSecullum', 'cartaoDoDia', 'fonteDoDia']) {
        expect(typeof contrato[m]).toBe('function');
      }
    } finally {
      await app.close();
    }
  });

  // Os agentes do hub (fase 3): o `AgentesService` é @Optional em todo mundo (os testes montam os serviços à mão). Se o módulo dele
  // deixar de ser global ou sair do AppModule, ninguém reclama ao subir, o gasto não é contado e a parada não para nada. Aqui: ele
  // chega a todos os que o pedem, e é UM só (a conta é do processo).
  it('as contas dos agentes chegam a todos os que as pedem, e são uma só', async () => {
    const app = await montar();
    try {
      const { AgentesService } = await import('./modules/agentes/agentes.service');
      const unico = app.get(AgentesService, { strict: false });
      const quem = new Set<string>();
      const vazios: string[] = [];
      for (const mod of (app as any).container.getModules().values()) {
        for (const w of [...mod.providers.values(), ...mod.controllers.values()]) {
          if (!w.instance || typeof w.metatype !== 'function' || w.inject || w.isAlias) continue;
          if (!((Reflect.getMetadata(PARAMTYPES_METADATA, w.metatype) ?? []) as unknown[]).includes(AgentesService)) continue;
          quem.add(w.metatype.name);
          if (w.instance.agentes !== unico) vazios.push(w.metatype.name);
        }
      }
      expect(vazios).toEqual([]);
      for (const nome of [
        'AgentesController', 'AtendenteService', 'FotoDoClienteService', 'HubDmsService', 'IaEmpresaService', 'MarketingPedidoPlanoIntegracaoService', 'MisterAgenteService', 'MisterDocumentosService',
        'MisterEntradaService', 'MisterFotosParadasService', 'MisterListaService', 'MisterMidiaService', 'MisterPropostasService', 'MisterTravasService',
      ])
        expect([...quem]).toContain(nome);
    } finally {
      await app.close();
    }
  });

  // ERR-625: um ciclo de dependências marcadas @Optional (ferramentas → documentos → notas → ferramentas) não derruba nada —
  // o Nest fecha o ciclo injetando `undefined` num dos pontos, calado. O serviço das notas ficou sem as ferramentas, nunca
  // registrou o `documento_em_andamento`, e o Mister respondeu "o cupom pela conversa ainda não está disponível neste servidor"
  // a toda correção de nota em produção, enquanto os testes (que montam os serviços à mão) passavam. Aqui: toda dependência
  // @Optional que o módulo TEM (provida nele ou exportada por um módulo que ele importa) tem de chegar preenchida.
  it('nenhuma dependência @Optional que o módulo tem chega vazia (o ciclo que o Nest fecha calado)', async () => {
    const app = await montar();
    const furos: string[] = [];
    try {
      const container = (app as any).container;
      for (const mod of container.getModules().values()) {
        const visiveis = new Set<unknown>(mod.providers.keys());
        for (const imp of mod.imports ?? []) for (const t of imp?.exports ?? []) visiveis.add(t);
        for (const w of mod.providers.values()) {
          const cls = w.metatype;
          const inst = w.instance;
          if (!inst || typeof cls !== 'function' || w.inject || w.isAlias) continue;
          const opcionais: number[] = Reflect.getMetadata(OPTIONAL_DEPS_METADATA, cls) ?? [];
          if (!opcionais.length) continue;
          const tipos: unknown[] = Reflect.getMetadata(PARAMTYPES_METADATA, cls) ?? [];
          const proprios: { index: number; param: any }[] = Reflect.getMetadata(SELF_DECLARED_DEPS_METADATA, cls) ?? [];
          const nomes = nomesDoConstrutor(cls);
          for (const i of opcionais) {
            const proprio = proprios.find((p) => p.index === i);
            let token: any = proprio ? proprio.param : tipos[i];
            if (token && typeof token === 'object' && typeof token.forwardRef === 'function') token = token.forwardRef();
            const nome = nomes[i];
            // O tipo que chegou INDEFINIDO no construtor é o import circular entre os arquivos: quando a classe foi carregada,
            // a da dependência ainda não existia — sem @Optional o Nest recusaria subir; com ele, injeta vazio para sempre.
            if (token === undefined) {
              furos.push(`${cls.name}.${nome ?? `#${i}`} (tipo indefinido no construtor: import circular — use forwardRef ou ModuleRef)`);
              continue;
            }
            if (!visiveis.has(token)) continue;
            if (nome && inst[nome] === undefined) furos.push(`${cls.name}.${nome} (${token?.name ?? String(token)})`);
          }
        }
      }
    } finally {
      await app.close();
    }
    expect(furos).toEqual([]);
  });
});
