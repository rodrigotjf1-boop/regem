import 'reflect-metadata';
import { rotinasDesligadas } from './rotinas';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A CHAVE DA TROCA DA VPS (29/11/2026): `ROTINAS_DESLIGADAS=1` sobe a API sem o agendador — a VPS nova liga ao lado da antiga,
// no mesmo banco, sem rodar nenhuma das 118 rotinas em dobro.
jest.setTimeout(120_000);

describe('rotinasDesligadas', () => {
  it('só "1", "true" e "sim" (sem diferença de maiúscula nem espaço) desligam; vazio e o resto deixam ligadas', () => {
    for (const v of ['1', 'true', 'TRUE', ' sim ', 'Sim']) expect(rotinasDesligadas({ ROTINAS_DESLIGADAS: v } as any)).toBe(true);
    for (const v of [undefined, '', '0', 'false', 'nao', 'não', 'desligar']) expect(rotinasDesligadas({ ROTINAS_DESLIGADAS: v } as any)).toBe(false);
  });
});

describe('o AppModule com e sem as rotinas', () => {
  const antes = process.env.ROTINAS_DESLIGADAS;
  afterEach(() => {
    if (antes === undefined) delete process.env.ROTINAS_DESLIGADAS;
    else process.env.ROTINAS_DESLIGADAS = antes;
  });

  /** O AppModule carregado de novo com a variável como está agora: tem o agendador (o `ScheduleModule.forRoot()`)? */
  const temAgendador = (): boolean => {
    let tem = false;
    jest.isolateModules(() => {
      const { AppModule } = require('../app.module');
      const imports: any[] = Reflect.getMetadata('imports', AppModule) ?? [];
      tem = imports.some((i) => i?.module?.name === 'ScheduleModule' || i?.name === 'ScheduleModule');
    });
    return tem;
  };

  it('sem a variável (o padrão, a nuvem de hoje e o servidor da loja): o agendador está lá', () => {
    delete process.env.ROTINAS_DESLIGADAS;
    expect(temAgendador()).toBe(true);
  });

  it('com ROTINAS_DESLIGADAS=1: o agendador fica de fora — nenhum @Cron/@Interval monta', () => {
    process.env.ROTINAS_DESLIGADAS = '1';
    expect(temAgendador()).toBe(false);
  });
});
