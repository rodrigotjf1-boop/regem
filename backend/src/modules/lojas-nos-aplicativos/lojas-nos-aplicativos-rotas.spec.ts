import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { RequestMethod } from '@nestjs/common';
import { GUARDS_METADATA, METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { PermissoesGuard } from '../../auth/permissoes.guard';
import { REQUIRE_PERM } from '../../auth/require-perm.decorator';
import { ROLES_KEY } from '../../auth/roles.decorator';
import { RolesGuard } from '../../auth/roles.guard';
import { CLOUD_ONLY } from '../../common/cloud-only.decorator';
import { lojasNosAplicativosLigado } from '../../common/lojas-nos-aplicativos';
import { CLOUD_ONLY_MODULES } from '../../edge-manifest';
import { AplicativosAjustesService } from './ajustes.service';
import { AplicativosRotina } from './aplicativos.rotina';
import { ArrumarService } from './arrumar.service';
import { BebidaController } from './bebida/bebida.controller';
import { BebidaPelaInternetService } from './bebida/bebida.service';
import { CancelamentosController } from './cancelamentos/cancelamentos.controller';
import { CancelamentosService } from './cancelamentos/cancelamentos.service';
import { EscolhasService } from './escolhas.service';
import { LojasNosAplicativosController } from './lojas-nos-aplicativos.controller';
import { MudancasComPinService } from './mudancas-com-pin.service';
import { PausaDaLojaService } from './pausa-da-loja.service';
import { AplicativosPinService } from './pin.service';
import { QuadroService } from './quadro.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS ROTAS DE "ARRUMAR NOS APLICATIVOS" (mig 646): só na nuvem, com login, papel e permissão, e nenhuma responde com a chave desligada. O que
// muda preço, foto, horário e a loja inteira é do presidente, com o PIN; e nada daqui fala com aplicativo por conta própria, nem com o Portal.

function rotasDe(Classe: { prototype: any }) {
  const proto = Classe.prototype;
  const daRota = (chave: string, metodo: string) => Reflect.getMetadata(chave, proto[metodo]) ?? Reflect.getMetadata(chave, Classe);
  return Object.getOwnPropertyNames(proto)
    .filter((n) => n !== 'constructor')
    .map((metodo) => ({
      metodo,
      rota: `${RequestMethod[Reflect.getMetadata(METHOD_METADATA, proto[metodo])]} ${Reflect.getMetadata(PATH_METADATA, proto[metodo])}`,
      quem: (daRota(ROLES_KEY, metodo) as string[]).join(', '),
      perm: daRota(REQUIRE_PERM, metodo).modulo as string,
      porMinuto: Reflect.getMetadata('THROTTLER:LIMITdefault', proto[metodo]) as number | undefined,
    }));
}
const ROTAS = rotasDe(LojasNosAplicativosController);
const DOS_CANCELAMENTOS = rotasDe(CancelamentosController);
const DA_BEBIDA = rotasDe(BebidaController);

const CODIGO = readdirSync(__dirname, { recursive: true, encoding: 'utf8' })
  .filter((a) => a.endsWith('.ts') && !a.endsWith('spec.ts'))
  .map((a) => [a.replace(/\\/g, '/'), readFileSync(join(__dirname, a), 'utf8')] as const);
const quemTem = (r: RegExp) => CODIGO.filter(([, t]) => r.test(t)).map(([a]) => a);

describe('as rotas de arrumar nos aplicativos', () => {
  it('só na nuvem: o módulo fora do servidor da loja, e a trava na classe', () => {
    expect(CLOUD_ONLY_MODULES).toContain('LojasNosAplicativosModule');
    expect(Reflect.getMetadata(CLOUD_ONLY, LojasNosAplicativosController)).toBe(true);
    expect(Reflect.getMetadata(PATH_METADATA, LojasNosAplicativosController)).toBe('lojas-nos-aplicativos');
    expect(Reflect.getMetadata(GUARDS_METADATA, LojasNosAplicativosController)).toEqual([JwtAuthGuard, RolesGuard, PermissoesGuard]);
  });

  it('o gerente lê e resolve o que é de um toque; preço, foto, a loja inteira, o PIN e os ajustes são do presidente', () => {
    const deQuem: Record<string, string[]> = {};
    for (const r of ROTAS) (deQuem[r.quem] ??= []).push(r.rota);
    expect(deQuem).toEqual({
      'presidente, gerente': [
        'GET disponivel', 'GET /', 'POST reler', 'POST arrumar', 'POST acompanhar', 'POST de-proposito', 'POST pedir', 'POST voltar-a-avisar', 'POST hoje-nao-abre', 'POST ja-mudei', 'POST reabrir-loja',
      ],
      presidente: ['POST acertar', 'POST foto', 'POST pausar-loja', 'GET pin', 'GET ajustes', 'PUT ajustes'],
    });
    expect([...new Set(ROTAS.map((r) => r.perm))]).toEqual(['loja']);
  });

  it('todo botão tem limite por minuto; o que lê os aplicativos na hora tem o menor, e o que só espera a resposta tem folga', () => {
    const limites = Object.fromEntries(ROTAS.filter((r) => r.rota.startsWith('POST')).map((r) => [r.rota.slice(5), r.porMinuto]));
    expect(limites).toEqual({
      reler: 6, arrumar: 30, acompanhar: 60, acertar: 30, foto: 30, 'de-proposito': 30, pedir: 30, 'voltar-a-avisar': 30, 'hoje-nao-abre': 30, 'ja-mudei': 30, 'pausar-loja': 30, 'reabrir-loja': 30,
    });
  });
});

describe('as rotas dos cancelamentos para contestar', () => {
  it('só na nuvem, do presidente e do gerente, com a permissão do Atendimento', () => {
    expect(Reflect.getMetadata(CLOUD_ONLY, CancelamentosController)).toBe(true);
    expect(Reflect.getMetadata(PATH_METADATA, CancelamentosController)).toBe('lojas-nos-aplicativos/cancelamentos');
    expect(Reflect.getMetadata(GUARDS_METADATA, CancelamentosController)).toEqual([JwtAuthGuard, RolesGuard, PermissoesGuard]);
    // `disponivel` é de quem atende: diz só se há o aviso antes de aceitar um acordo.
    expect([...new Set(DOS_CANCELAMENTOS.map((r) => `${r.quem} · ${r.perm}`))]).toEqual(['presidente, gerente, supervisao, execucao · pedidos', 'presidente, gerente · pedidos']);
    expect(DOS_CANCELAMENTOS.filter((r) => r.quem.includes('execucao')).map((r) => r.metodo)).toEqual(['disponivel']);
  });

  it('o que existe: ler e guardar o que a pessoa disse. Nenhuma contesta, e todo botão tem limite por minuto', () => {
    expect(DOS_CANCELAMENTOS.map((r) => r.rota)).toEqual(['GET disponivel', 'GET /', 'GET :id', 'POST :id/contestei', 'POST :id/respondeu', 'POST :id/voltou', 'POST :id/largar', 'POST :id/motivo', 'POST :id/desfazer']);
    expect([...new Set(DOS_CANCELAMENTOS.filter((r) => r.rota.startsWith('POST')).map((r) => r.porMinuto))]).toEqual([30]);
  });

  it('o serviço só conhece o banco e a trilha: nenhum canal, nenhuma fila e nenhum programa por trás', () => {
    const doServico = CODIGO.filter(([a]) => a.startsWith('cancelamentos/'));
    expect(doServico.map(([a]) => a).sort()).toEqual(['cancelamentos.controller.ts', 'cancelamentos.dto.ts', 'cancelamentos.service.ts', 'contestar.ts', 'fatos-do-cancelamento.ts', 'linha-do-cancelamento.ts'].map((a) => `cancelamentos/${a}`));
    for (const [, t] of doServico) expect(t).not.toMatch(/from '[^']*(integracoes|orzuni|whatsapp|delivery\/)/);
    expect(CancelamentosService.length).toBe(2);
  });
});

describe('as rotas da bebida alcoólica pela internet', () => {
  it('só na nuvem; o presidente e o gerente leem e marcam, e a escolha, o PIN e a via são do presidente', () => {
    expect(Reflect.getMetadata(CLOUD_ONLY, BebidaController)).toBe(true);
    expect(Reflect.getMetadata(PATH_METADATA, BebidaController)).toBe('lojas-nos-aplicativos/bebida');
    expect(Reflect.getMetadata(GUARDS_METADATA, BebidaController)).toEqual([JwtAuthGuard, RolesGuard, PermissoesGuard]);
    expect(DA_BEBIDA.map((r) => `${r.rota} · ${r.quem} · ${r.perm} · ${r.porMinuto ?? 'livre'}`)).toEqual([
      'GET / · presidente, gerente · loja · livre', 'GET pin · presidente · loja · livre', 'POST escolha · presidente · loja · 30', 'POST produtos/:id · presidente, gerente · loja · 30',
      'POST via · presidente · loja · 30',
    ]);
  });

  it('não tira nada de venda nem fala com aplicativo: guarda a escolha, e quem a aplica é o cardápio digital', () => {
    const daBebida = CODIGO.filter(([a]) => a.startsWith('bebida/'));
    expect(daBebida.map(([a]) => a).sort()).toEqual(['bebida/bebida.controller.ts', 'bebida/bebida.dto.ts', 'bebida/bebida.service.ts', 'bebida/fatos-da-bebida.ts']);
    for (const [, t] of daBebida) expect(t).not.toMatch(/from '[^']*(integracoes|orzuni|whatsapp|publicar-integracoes)|pausar|disponivelCardapio|exigirLigado|lojasNosAplicativosLigado/i);
    expect(BebidaPelaInternetService.length).toBe(6);
  });
});

describe('por onde esta frente fala com os aplicativos', () => {
  it('nenhuma chamada própria: nem endereço, nem busca na rede, nem navegador que entre no Portal', () => {
    expect(CODIGO.length).toBeGreaterThan(20);
    expect(quemTem(/https?:\/\/|\bfetch\s*\(|\bundici\b|\baxios\b|\bnode:(http|https|net|child_process)\b|playwright|puppeteer|electron|ponte/i)).toEqual([]);
  });

  it('o Portal é da pessoa: nenhuma rota e nenhuma função leva esse nome, e o que ela diz que mudou só se anota', () => {
    expect([...ROTAS, ...DOS_CANCELAMENTOS, ...DA_BEBIDA].filter((r) => /portal/i.test(r.rota + r.metodo)).map((r) => r.rota)).toEqual([]);
    const funcoes = /\b(function|const|async)\s+\w*portal\w*\s*[=(]|\.\w*portal\w*\(/i;
    expect(quemTem(funcoes)).toEqual([]);
    const jaMudei = CODIGO.find(([a]) => a === 'escolhas.service.ts')![1].split('async jaMudei(')[1];
    expect(jaMudei).toMatch(/aplicativo_achado/);
    expect(jaMudei).not.toMatch(/\bthis\.(orzuni|food99|produto|publicar|pausa)\b/);
  });

  it('grava só nas tabelas dela e na fila que avisa a TV: produto, pausa e envio mudam pelos serviços que já existem', () => {
    const tabelas = new Set<string>();
    for (const [, t] of CODIGO) for (const m of t.matchAll(/\b(?:insert into|delete from|update)\s+([a-z_0-9]+)\s*(?:(?:as\s+)?\w+\s+)?(?:\(|set\b|where\b)/gi)) tabelas.add(m[1]);
    expect([...tabelas].sort()).toEqual(['aplicativo_achado', 'aplicativo_ajuste', 'aplicativo_contestacao', 'aplicativo_leitura', 'aplicativo_pin', 'bebida_internet', 'integracao_retrato_mudanca']);
  });

  it('o PIN de aprovação guarda o preço, a foto, o horário, a loja inteira e a escolha da bebida', () => {
    const assuntos = CODIGO.flatMap(([a, t]) => [...t.matchAll(/\bpin\.conferir\(u, '(\w+)'/g)].map((m) => `${a}: ${m[1]}`));
    expect(assuntos.sort()).toEqual(['bebida/bebida.service.ts: bebida', 'escolhas.service.ts: horario', 'mudancas-com-pin.service.ts: foto', 'mudancas-com-pin.service.ts: preco', 'pausa-da-loja.service.ts: pausa']);
  });
});

describe('a chave de ligar', () => {
  const antes = { EDGE_MODE: process.env.EDGE_MODE, LOJAS_NOS_APLICATIVOS: process.env.LOJAS_NOS_APLICATIVOS };
  beforeEach(() => {
    delete process.env.EDGE_MODE;
    delete process.env.LOJAS_NOS_APLICATIVOS;
  });
  afterAll(() => {
    for (const [k, v] of Object.entries(antes))
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
  });

  it('desligada de fábrica, e nunca no servidor da loja', () => {
    const com = (valor?: string, naLoja = false) => {
      if (valor === undefined) delete process.env.LOJAS_NOS_APLICATIVOS;
      else process.env.LOJAS_NOS_APLICATIVOS = valor;
      if (naLoja) process.env.EDGE_MODE = 'true';
      return lojasNosAplicativosLigado();
    };
    expect([com(), com('0'), com('true'), com('1'), com('1', true)]).toEqual([false, false, false, true, false]);
  });

  it('desligada, toda porta recusa antes de ler o corpo ou o banco, e a rotina não olha nada', async () => {
    // Sem banco nem aplicativo por trás: quem passasse da chave quebraria com outro erro.
    const nada = null as any;
    const porta = new LojasNosAplicativosController(
      new QuadroService(nada, nada, nada, nada, nada, nada), new ArrumarService(nada, nada, nada, nada, nada, nada, nada, nada, nada, nada), new MudancasComPinService(nada, nada, nada, nada, nada, nada, nada),
      new EscolhasService(nada, nada, nada, nada, nada, nada, nada, nada, nada), new PausaDaLojaService(nada, nada, nada, nada, nada, nada), new AplicativosPinService(nada, nada),
      new AplicativosAjustesService(nada, nada),
    ) as any;
    const quem = { tenantId: 'empresa', colaboradorId: 'pessoa', categoria: 'presidente', nome: 'Paulo' };
    for (const { metodo } of ROTAS.filter((r) => r.metodo !== 'disponivel')) {
      const recusa = await (async () => porta[metodo](quem, null, {}))().then(() => 'passou', (e: any) => e?.response?.code ?? String(e));
      expect([metodo, recusa]).toEqual([metodo, 'APLICATIVOS_DESLIGADO']);
    }
    expect(porta.disponivel()).toEqual({ ligado: false });
    const cancelamentos = new CancelamentosController(new CancelamentosService(nada, nada)) as any;
    for (const { metodo, rota } of DOS_CANCELAMENTOS.filter((r) => r.metodo !== 'disponivel')) {
      const pedido = rota.includes(':id') ? [randomUUID(), {}] : [{}];
      const recusa = await (async () => cancelamentos[metodo](quem, null, ...pedido))().then(() => 'passou', (e: any) => e?.response?.code ?? String(e));
      expect([metodo, recusa]).toEqual([metodo, 'APLICATIVOS_DESLIGADO']);
    }
    await expect(cancelamentos.disponivel(quem, null)).resolves.toEqual({ ligado: false, acordo: false, pedem: 0 });
    const rotina = Object.create(AplicativosRotina.prototype);
    await expect(rotina.rodar()).resolves.toBeUndefined();
  });
});
