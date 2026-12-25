import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { avisoDaLinha, avisoDoFarol, duracaoDoAviso, kdsDoAviso, soSaiComAMedida } from './alerta-kds';
import { FarolAlertasService } from './farol-alertas.service';
import { AlertaKdsService } from './alerta-kds.service';

// As regras dos avisos guardados do KDS (onda 3 da auditoria do KDS, mig 412), sem banco: o aviso que cada envio do
// CONTRATO do Farol vira na cozinha (a cópia dos exemplos em `transporte-dos-alertas.farol.json`), e a linha → a tela.

const envios: any[] = JSON.parse(readFileSync(join(__dirname, 'transporte-dos-alertas.farol.json'), 'utf8')).envios;
const LOJA = '3f2b8c1d-9e4a-4b7c-a1d2-5e6f7a8b9c0d';

describe('avisoDoFarol — os exemplos do contrato do Farol', () => {
  it('o agente caiu: emergência → urgente, fica até o "Ciente", sem lugar', () => {
    const a = avisoDoFarol(envios.find((e) => e.motivo === 'agente_caiu'));
    expect(a).toEqual({
      ok: true,
      regemLojaId: LOJA,
      titulo: 'Farol — O Farol parou de auditar esta loja',
      detalhe: 'O agente "PC da cozinha" parou de mandar sinal: esta loja não está sendo auditada.',
      prioridade: 'danger',
      fica: true,
      duracaoSeg: 120,
      origem: 'Farol · emergência',
      ref: 'farol:2d6b1f0e-8c4a-4f3b-9e21-6a7c5d4b3a10',
      ocorridoEm: '2026-11-11T22:40:00.000Z',
    });
  });

  it('um critério fora do combinado: o nome do critério com o lugar (canal › quadro), crítico e urgente', () => {
    const a = avisoDoFarol(envios.find((e) => e.motivo === 'evento'));
    expect(a).toMatchObject({
      ok: true,
      titulo: 'Farol — Touca na cozinha (Chapa › Bancada)',
      detalhe: 'Quem está na chapa está sem touca.',
      prioridade: 'danger',
      fica: true,
      origem: 'Farol · crítico',
    });
  });

  it('o computador do agente esquentando: crítico e urgente, o porquê no detalhe', () => {
    const a = avisoDoFarol(envios.find((e) => e.motivo === 'computador'));
    expect(a).toMatchObject({ ok: true, titulo: 'Farol — O computador do Farol está esquentando', prioridade: 'danger', fica: true });
    expect((a as any).detalhe).toMatch(/placa de vídeo passou de 83 °C/);
  });

  it('atenção e leve: alta, corre 2 min na faixa; informação: info', () => {
    const base = envios.find((e) => e.motivo === 'evento');
    const atencao = avisoDoFarol({ ...base, alerta: { ...base.alerta, severidade: 'atencao', prioridade: 'leve' } });
    expect(atencao).toMatchObject({ ok: true, prioridade: 'alta', fica: false, duracaoSeg: 120, origem: 'Farol · atenção' });
    const info = avisoDoFarol({ ...base, alerta: { ...base.alerta, severidade: 'info', prioridade: 'intermediaria' } });
    expect(info).toMatchObject({ ok: true, prioridade: 'info', fica: false });
    // a prioridade urgente segura no rodapé mesmo sem a severidade alta
    expect(avisoDoFarol({ ...base, alerta: { ...base.alerta, severidade: 'atencao', prioridade: 'urgente' } })).toMatchObject({ fica: true, prioridade: 'alta' });
  });

  it('sem o alerta, sem a loja do Regem ou sem id: não entrega, com o motivo', () => {
    const base = envios[0];
    expect(avisoDoFarol({ ...base, alerta: undefined })).toEqual({ ok: false, erro: expect.stringMatching(/sem o alerta/) });
    expect(avisoDoFarol({ ...base, alerta: { ...base.alerta, loja: { ...base.alerta.loja, regem_loja_id: null } } })).toEqual({
      ok: false,
      erro: expect.stringMatching(/sem a loja do Regem/),
    });
    expect(avisoDoFarol({ ...base, id: 'x' })).toEqual({ ok: false, erro: 'envio sem id' });
  });

  it('motivo que o Regem não conhece ainda aparece (o Farol já manda o alerta montado)', () => {
    const a = avisoDoFarol({ ...envios[0], motivo: 'novo_motivo', alerta: { ...envios[0].alerta, titulo: 'Aviso do Farol' } });
    expect(a).toMatchObject({ ok: true, titulo: 'Farol — Aviso do Farol' });
  });
});

describe('a linha guardada → o aviso da tela', () => {
  it('converte o que o banco devolve (snake_case) e o que o drizzle devolve (camelCase)', () => {
    const em = new Date('2026-11-12T01:00:00.000Z');
    const snake = avisoDaLinha({
      id: 'a1', titulo: 'Lavar as mãos', detalhe: null, prioridade: 'media', duracao_seg: 0, tipo: 'qualquer',
      kds_ids: ['c4e5f6a7-b8c9-4d0e-9f1a-2b3c4d5e6f70', 'x'], fica: true, criado_em: em, origem: 'Alertas da loja · agendado',
    });
    expect(snake).toEqual({
      id: 'a1', titulo: 'Lavar as mãos', detalhe: '', prioridade: 'alta', duracaoSeg: 60, som: true, tipo: 'loja',
      kds: ['c4e5f6a7-b8c9-4d0e-9f1a-2b3c4d5e6f70'], fica: true, em: '2026-11-12T01:00:00.000Z', origem: 'Alertas da loja · agendado',
    });
    const camel = avisoDaLinha({ id: 'a2', titulo: 'X', prioridade: 'danger', duracaoSeg: 10, tipo: 'farol', kdsIds: null, fica: false, criadoEm: em });
    expect(camel).toMatchObject({ prioridade: 'danger', duracaoSeg: 10, tipo: 'farol', kds: null, fica: false });
  });

  it('o "ref" vai à tela só no aviso da medida da cozinha; o pedido de medir não sai com o "Ciente"', () => {
    const linha = { id: 'a3', titulo: 'X', prioridade: 'info', criado_em: new Date('2026-11-12T01:00:00.000Z') };
    expect(avisoDaLinha({ ...linha, tipo: 'medida', ref: 'medir:aparelho:1:2' })).toMatchObject({ tipo: 'medida', ref: 'medir:aparelho:1:2' });
    expect(avisoDaLinha({ ...linha, tipo: 'farol', ref: 'farol:123' })).not.toHaveProperty('ref');
    expect(avisoDaLinha({ ...linha, tipo: 'medida', ref: null })).not.toHaveProperty('ref');
    expect(soSaiComAMedida({ tipo: 'medida', ref: 'medir:aparelho:1:2' })).toBe(true);
    for (const a of [{ tipo: 'medida', ref: 'fora:aparelho:1:2' }, { tipo: 'loja', ref: 'medir:aparelho:1:2' }, { tipo: 'medida' }, {}]) expect(soSaiComAMedida(a)).toBe(false);
  });

  it('os KDS e a duração ficam nos limites', () => {
    expect(kdsDoAviso([])).toBeNull();
    expect(kdsDoAviso('x')).toBeNull();
    expect(duracaoDoAviso(1)).toBe(3);
    expect(duracaoDoAviso(99999)).toBe(3600);
  });
});

describe('a configuração do transporte do Farol', () => {
  it('desligado sem a URL ou sem o token fart_', () => {
    expect(FarolAlertasService.configuracao({})).toBeNull();
    expect(FarolAlertasService.configuracao({ FAROL_ALERTAS_URL: 'https://api.monitorfarol.com.br', FAROL_ALERTAS_TOKEN: 'outra-coisa' })).toBeNull();
    expect(FarolAlertasService.configuracao({ FAROL_ALERTAS_URL: 'api.monitorfarol.com.br', FAROL_ALERTAS_TOKEN: 'fart_x' })).toBeNull();
    expect(FarolAlertasService.configuracao({ FAROL_ALERTAS_URL: 'https://api.monitorfarol.com.br/', FAROL_ALERTAS_TOKEN: ' fart_abc ' })).toEqual({
      url: 'https://api.monitorfarol.com.br',
      token: 'fart_abc',
    });
  });
});

// KDS-R1-31 (auditoria do KDS, rodadas 1 e 2): o envio do Farol que o banco não conseguiu guardar ia às telas MESMO ASSIM
// e voltava "não entregue"; o Farol reenviava, a 2ª entrega guardava e ia às telas de novo — o mesmo aviso, duas vezes,
// com som. Quem reenvia (o Farol) só mostra o que ficou guardado: o efeito acontece quando a gravação diz "novo" (V79).
describe('KDS-R1-31: o reenvio do Farol não mostra duas vezes o mesmo aviso', () => {
  const TENANT = '7c1e2d3f-4a5b-4c6d-8e7f-9a0b1c2d3e4f';
  // o banco de mentira: a 1ª gravação falha; depois guarda uma vez (a 3ª acha a linha e volta vazia = repetido)
  function bancoQueFalhaUmaVez() {
    let chamadas = 0;
    const guardados = new Set<string>();
    return {
      insert: () => ({
        values: (linha: any) => ({
          onConflictDoNothing: () => ({
            returning: async () => {
              chamadas++;
              if (chamadas === 1) throw new Error('conexão caiu');
              if (guardados.has(linha.id)) return [];
              guardados.add(linha.id);
              return [{ criadoEm: new Date() }];
            },
          }),
        }),
      }),
    };
  }

  it('sem guardar, o aviso do Farol não vai às telas; guardado, vai uma vez; o 3º envio não repete', async () => {
    const mostrados: any[] = [];
    const svc = new AlertaKdsService(bancoQueFalhaUmaVez() as any, { emit: (n: string, d: any) => n === 'kds.alerta.mostrar' && mostrados.push(d) } as any);
    const aviso = { tenantId: TENANT, id: '0b9a8c7d-6e5f-4a3b-8c2d-1e0f9a8b7c6d', titulo: 'Farol — touca', naLoja: true };
    const r: string[] = [];
    for (let i = 0; i < 3; i++) r.push((await svc.guardarEMostrar(aviso, { soNovo: true, soGravado: true } as any)).situacao);
    expect(r).toEqual(['sem_gravar', 'novo', 'repetido']);
    expect(mostrados).toHaveLength(1);
  });

  it('o aviso de outro módulo (sem quem reenvie) vai às telas mesmo sem o banco, como sempre', async () => {
    const mostrados: any[] = [];
    const svc = new AlertaKdsService(bancoQueFalhaUmaVez() as any, { emit: (n: string, d: any) => n === 'kds.alerta.mostrar' && mostrados.push(d) } as any);
    expect((await svc.guardarEMostrar({ tenantId: TENANT, titulo: 'Estoque: pão' })).situacao).toBe('sem_gravar');
    expect(mostrados).toHaveLength(1);
  });

  it('o transporte do Farol pede "só o guardado" ao entregar', () => {
    const fonte = readFileSync(join(__dirname, 'farol-alertas.service.ts'), 'utf8');
    expect(fonte).toMatch(/soNovo: true, soGravado: true/);
  });
});

// KDS-R1-54 (auditoria do KDS, prompt único, rodada 1): o 200 do Farol com um objeto SEM a lista `envios` passava como "nenhum
// alerta" — três contagens zeradas, sem aviso nem espera (o 503 dá aviso e espera de 30 s). Formato inesperado é falha de
// leitura (V37): log e a mesma espera. Só `{ envios: [] }` é a fila vazia.
describe('KDS-R1-54: a resposta do Farol sem a lista "envios" é falha, não fila vazia', () => {
  const antes = { url: process.env.FAROL_ALERTAS_URL, token: process.env.FAROL_ALERTAS_TOKEN };
  beforeAll(() => {
    process.env.FAROL_ALERTAS_URL = 'https://farol.teste';
    process.env.FAROL_ALERTAS_TOKEN = 'fart_teste';
  });
  afterAll(() => {
    if (antes.url === undefined) delete process.env.FAROL_ALERTAS_URL;
    else process.env.FAROL_ALERTAS_URL = antes.url;
    if (antes.token === undefined) delete process.env.FAROL_ALERTAS_TOKEN;
    else process.env.FAROL_ALERTAS_TOKEN = antes.token;
  });
  afterEach(() => jest.restoreAllMocks());

  const comResposta = (corpo: string) => {
    const farol = new FarolAlertasService({} as any, {} as any);
    const avisos: string[] = [];
    jest.spyOn((farol as any).logger, 'warn').mockImplementation((m: any) => void avisos.push(String(m)));
    jest.spyOn(global, 'fetch').mockImplementation(async () => new Response(corpo, { status: 200 }));
    return { farol, avisos };
  };

  it.each([
    ['objeto sem "envios"', '{"ok":true}'],
    ['"envios" que não é lista', '{"envios":{"id":"x"}}'],
    ['corpo vazio', ''],
    ['lista solta', '[]'],
    ['null', 'null'],
  ])('%s: não conta como consulta vazia — avisa e espera 30 s, como o 503', async (_nome, corpo) => {
    const { farol, avisos } = comResposta(corpo);
    const antesDaVolta = Date.now();
    expect(await farol.umaVolta()).toBeNull(); // antes: { levados: 0, entregues: 0, recusados: 0 }
    expect(avisos.join('\n')).toMatch(/buscar os alertas do Farol falhou \(tenta de novo em 30 s\): resposta sem a lista "envios"/);
    expect((farol as any).esperarAte).toBeGreaterThanOrEqual(antesDaVolta + 29_000);
  });

  it('{ envios: [] } é a fila vazia de verdade: zero, sem aviso e sem espera', async () => {
    const { farol, avisos } = comResposta('{"envios":[]}');
    expect(await farol.umaVolta()).toEqual({ levados: 0, entregues: 0, recusados: 0 });
    expect(avisos).toEqual([]);
    expect((farol as any).esperarAte).toBe(0);
  });
});
