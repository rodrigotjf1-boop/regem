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
import { EscolhasService } from './escolhas.service';
import { LojasNosAplicativosController } from './lojas-nos-aplicativos.controller';
import { MudancasComPinService } from './mudancas-com-pin.service';
import { PausaDaLojaService } from './pausa-da-loja.service';
import { AplicativosPinService } from './pin.service';
import { QuadroService } from './quadro.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS ROTAS DE "ARRUMAR NOS APLICATIVOS" (mig 646): só na nuvem, com login, papel e permissão, e nenhuma responde com a chave desligada. O que
// muda preço, foto, horário e a loja inteira é do presidente, com o PIN; e nada daqui fala com aplicativo por conta própria, nem com o Portal.

const proto = LojasNosAplicativosController.prototype as any;
const daRota = (chave: string, metodo: string) => Reflect.getMetadata(chave, proto[metodo]) ?? Reflect.getMetadata(chave, LojasNosAplicativosController);
const ROTAS = Object.getOwnPropertyNames(proto)
  .filter((n) => n !== 'constructor')
  .map((metodo) => ({
    metodo,
    rota: `${RequestMethod[Reflect.getMetadata(METHOD_METADATA, proto[metodo])]} ${Reflect.getMetadata(PATH_METADATA, proto[metodo])}`,
    quem: (daRota(ROLES_KEY, metodo) as string[]).join(', '),
    perm: daRota(REQUIRE_PERM, metodo).modulo as string,
    porMinuto: Reflect.getMetadata('THROTTLER:LIMITdefault', proto[metodo]) as number | undefined,
  }));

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
        'GET disponivel', 'GET /', 'POST reler', 'POST arrumar', 'POST acompanhar', 'POST de-proposito', 'POST voltar-a-avisar', 'POST hoje-nao-abre', 'POST ja-mudei', 'POST reabrir-loja',
      ],
      presidente: ['POST acertar', 'POST foto', 'POST pausar-loja', 'GET pin', 'GET ajustes', 'PUT ajustes'],
    });
    expect([...new Set(ROTAS.map((r) => r.perm))]).toEqual(['loja']);
  });

  it('todo botão tem limite por minuto; o que lê os aplicativos na hora tem o menor, e o que só espera a resposta tem folga', () => {
    const limites = Object.fromEntries(ROTAS.filter((r) => r.rota.startsWith('POST')).map((r) => [r.rota.slice(5), r.porMinuto]));
    expect(limites).toEqual({
      reler: 6, arrumar: 30, acompanhar: 60, acertar: 30, foto: 30, 'de-proposito': 30, 'voltar-a-avisar': 30, 'hoje-nao-abre': 30, 'ja-mudei': 30, 'pausar-loja': 30, 'reabrir-loja': 30,
    });
  });
});

describe('por onde esta frente fala com os aplicativos', () => {
  it('nenhuma chamada própria: nem endereço, nem busca na rede, nem navegador que entre no Portal', () => {
    expect(CODIGO.length).toBeGreaterThan(20);
    expect(quemTem(/https?:\/\/|\bfetch\s*\(|\bundici\b|\baxios\b|\bnode:(http|https|net|child_process)\b|playwright|puppeteer|electron|ponte/i)).toEqual([]);
  });

  it('o Portal é da pessoa: nenhuma rota e nenhuma função leva esse nome, e o que ela diz que mudou só se anota', () => {
    expect(ROTAS.filter((r) => /portal/i.test(r.rota + r.metodo)).map((r) => r.rota)).toEqual([]);
    const funcoes = /\b(function|const|async)\s+\w*portal\w*\s*[=(]|\.\w*portal\w*\(/i;
    expect(quemTem(funcoes)).toEqual([]);
    const jaMudei = CODIGO.find(([a]) => a === 'escolhas.service.ts')![1].split('async jaMudei(')[1];
    expect(jaMudei).toMatch(/aplicativo_achado/);
    expect(jaMudei).not.toMatch(/\bthis\.(orzuni|food99|produto|publicar|pausa)\b/);
  });

  it('grava só nas tabelas dela e na fila que avisa a TV: produto, pausa e envio mudam pelos serviços que já existem', () => {
    const tabelas = new Set<string>();
    for (const [, t] of CODIGO) for (const m of t.matchAll(/\b(?:insert into|delete from|update)\s+([a-z_0-9]+)\s*(?:(?:as\s+)?\w+\s+)?(?:\(|set\b|where\b)/gi)) tabelas.add(m[1]);
    expect([...tabelas].sort()).toEqual(['aplicativo_achado', 'aplicativo_ajuste', 'aplicativo_leitura', 'aplicativo_pin', 'integracao_retrato_mudanca']);
  });

  it('o PIN de aprovação guarda o preço, a foto, o horário e a loja inteira', () => {
    const assuntos = CODIGO.flatMap(([a, t]) => [...t.matchAll(/\bpin\.conferir\(u, '(\w+)'/g)].map((m) => `${a}: ${m[1]}`));
    expect(assuntos.sort()).toEqual(['escolhas.service.ts: horario', 'mudancas-com-pin.service.ts: foto', 'mudancas-com-pin.service.ts: preco', 'pausa-da-loja.service.ts: pausa']);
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
      new QuadroService(nada, nada, nada, nada, nada), new ArrumarService(nada, nada, nada, nada, nada, nada, nada, nada, nada, nada), new MudancasComPinService(nada, nada, nada, nada, nada, nada, nada),
      new EscolhasService(nada, nada, nada, nada, nada, nada, nada, nada), new PausaDaLojaService(nada, nada, nada, nada, nada, nada), new AplicativosPinService(nada, nada),
      new AplicativosAjustesService(nada, nada),
    ) as any;
    const quem = { tenantId: 'empresa', colaboradorId: 'pessoa', categoria: 'presidente', nome: 'Paulo' };
    for (const { metodo } of ROTAS.filter((r) => r.metodo !== 'disponivel')) {
      const recusa = await (async () => porta[metodo](quem, null, {}))().then(() => 'passou', (e: any) => e?.response?.code ?? String(e));
      expect([metodo, recusa]).toEqual([metodo, 'APLICATIVOS_DESLIGADO']);
    }
    expect(porta.disponivel()).toEqual({ ligado: false });
    const rotina = Object.create(AplicativosRotina.prototype);
    await expect(rotina.rodar()).resolves.toBeUndefined();
  });
});
