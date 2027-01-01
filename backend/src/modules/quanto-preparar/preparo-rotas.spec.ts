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
import { pelaRota } from '../../common/pela-rota.teste-spec';
import { quantoPrepararLigado } from '../../common/quanto-preparar';
import { CLOUD_ONLY_MODULES } from '../../edge-manifest';
import { OrdemProducaoController } from '../ordem-producao/ordem-producao.controller';
import { PreparoAjustesService } from './preparo-ajustes.service';
import { PreparoDitoService } from './preparo-dito.service';
import { PreparoOrdensService } from './preparo-ordens.service';
import { PreparoController } from './preparo.controller';
import { PreparoRotina } from './preparo.rotina';
import { PreparoService } from './preparo.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS ROTAS DO QUANTO PREPARAR (mig 653): só na nuvem, com login e a permissão de Pedidos de produção, e nenhuma existe com a chave desligada. A
// ordem nasce pelo serviço de sempre, e nada daqui avisa, chama ou escreve a ninguém.

const daRota = (chave: string, metodo: string) => Reflect.getMetadata(chave, (PreparoController.prototype as any)[metodo]) ?? Reflect.getMetadata(chave, PreparoController);
const ROTAS = Object.getOwnPropertyNames(PreparoController.prototype)
  .filter((n) => n !== 'constructor')
  .map((metodo) => ({
    metodo,
    rota: `${RequestMethod[daRota(METHOD_METADATA, metodo)]} ${Reflect.getMetadata(PATH_METADATA, (PreparoController.prototype as any)[metodo])}`,
    perm: daRota(REQUIRE_PERM, metodo).modulo as string,
    porMinuto: Reflect.getMetadata('THROTTLER:LIMITdefault', (PreparoController.prototype as any)[metodo]) as number | undefined,
  }));
const CODIGO = readdirSync(__dirname)
  .filter((a) => a.endsWith('.ts') && !a.endsWith('spec.ts'))
  .map((a) => [a, readFileSync(join(__dirname, a), 'utf8')] as const);
const quemTem = (r: RegExp) => CODIGO.filter(([, t]) => r.test(t)).map(([a]) => a);

describe('as rotas do quanto preparar', () => {
  it('só na nuvem: o módulo fora do servidor da loja, e a trava na classe', () => {
    expect(CLOUD_ONLY_MODULES).toContain('QuantoPrepararModule');
    expect(Reflect.getMetadata(CLOUD_ONLY, PreparoController)).toBe(true);
    expect(Reflect.getMetadata(PATH_METADATA, PreparoController)).toBe('quanto-preparar');
    expect(Reflect.getMetadata(GUARDS_METADATA, PreparoController)).toEqual([JwtAuthGuard, RolesGuard, PermissoesGuard]);
  });

  it('são estas, com a permissão e o papel de Pedidos de produção, e o que grava tem limite por minuto', () => {
    expect(ROTAS.map((r) => `${r.rota} · ${r.porMinuto ?? 'livre'}`)).toEqual([
      'GET disponivel · livre', 'GET / · livre', 'GET item · livre', 'GET previsto-e-real · livre', 'POST ordens · 30', 'POST ordem · 30', 'POST tem · 60', 'PUT item · 60', 'POST dias · 30',
      'DELETE dias/:id · 30', 'GET ajustes · livre', 'PUT ajustes · 30',
    ]);
    const deLa = Reflect.getMetadata(REQUIRE_PERM, OrdemProducaoController).modulo;
    expect([...new Set(ROTAS.map((r) => r.perm))]).toEqual([deLa]);
    // Nenhuma pede papel no decorador, como as de lá: o que é só da gestão ou do presidente o serviço recusa com o motivo.
    expect([Reflect.getMetadata(ROLES_KEY, OrdemProducaoController), ...ROTAS.map((r) => daRota(ROLES_KEY, r.metodo))].every((x) => x === undefined)).toBe(true);
  });

  it('grava só nas tabelas dela: a ordem e a tarefa nascem pelo serviço das ordens, e o estoque nem é tocado', () => {
    const tabelas = new Set<string>();
    for (const [, t] of CODIGO) for (const m of t.matchAll(/\b(?:insert into|delete from|update)\s+([a-z_0-9]+)\s*(?:(?:as\s+)?\w+\s+)?(?:\(|set\b|where\b)/gi)) tabelas.add(m[1]);
    expect([...tabelas].sort()).toEqual(['preparo_ajuste', 'preparo_dia', 'preparo_item', 'preparo_loja', 'preparo_previsao']);
    // A regra dos avisos é a única de fora: "Quem recebe", nos ajustes, é a mesma escolha de Mister › Avisos e relatórios.
    expect(quemTem(/gravarAsRegras/)).toEqual(['quem-recebe-o-preparo.ts']);
    expect(quemTem(/this\.ordens\.\w+\(/)).toEqual(['preparo-ordens.service.ts', 'preparo-pelo-mister.service.ts', 'preparo.controller.ts']);
  });

  it('não chama IA, não manda mensagem e não busca nada na rede; e quem abre a ordem nunca é a rotina', () => {
    expect(CODIGO.length).toBeGreaterThan(15);
    expect(quemTem(/\bfetch\s*\(|\bundici\b|\baxios\b|\bnode:(http|https|net|child_process)\b|IaEmpresaService|WhatsappService|EventEmitter|anthropic/i)).toEqual([]);
    expect(CODIGO.find(([a]) => a === 'preparo.rotina.ts')![1]).not.toMatch(/OrdemProducao|preparo-ordens/);
  });

  it('nenhuma resposta traz reais nem o nome de quem trabalhou: só quantidade, hora e o que a pessoa mesma contou', () => {
    const daTela = CODIGO.filter(([a]) => ['preparo.service.ts', 'previsto-e-real.ts', 'lista-do-preparo.ts'].includes(a)).map(([, t]) => t).join('\n');
    expect(daTela).not.toMatch(/centavos|R\$|\bcusto\b|colaborador_nome|quem_nome|escala/i);
  });
});

describe('a chave de ligar', () => {
  const antes = { EDGE_MODE: process.env.EDGE_MODE, QUANTO_PREPARAR: process.env.QUANTO_PREPARAR };
  beforeEach(() => {
    delete process.env.EDGE_MODE;
    delete process.env.QUANTO_PREPARAR;
  });
  afterAll(() => {
    for (const [k, v] of Object.entries(antes))
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
  });

  it('desligada de fábrica, e nunca no servidor da loja', () => {
    const com = (valor?: string, naLoja = false) => {
      if (valor === undefined) delete process.env.QUANTO_PREPARAR;
      else process.env.QUANTO_PREPARAR = valor;
      if (naLoja) process.env.EDGE_MODE = 'true';
      return quantoPrepararLigado();
    };
    expect([com(), com('0'), com('true'), com('1'), com('1', true)]).toEqual([false, false, false, true, false]);
  });

  it('desligada, toda rota responde que não existe, antes de ler o corpo ou o banco, e a rotina não olha nada', async () => {
    // Sem banco por trás: quem passasse da chave quebraria com outro erro.
    const nada = null as any;
    const porta = new PreparoController(new PreparoService(nada, nada), new PreparoOrdensService(nada, nada, nada, nada), new PreparoDitoService(nada, nada, nada), new PreparoAjustesService(nada, nada, nada));
    const user = { tenantId: randomUUID(), colaboradorId: randomUUID(), categoria: 'presidente', nome: 'Paulo' };
    for (const { metodo } of ROTAS.filter((r) => r.metodo !== 'disponivel')) {
      const recusa = await pelaRota(porta, metodo, { user, params: { id: randomUUID() }, body: { de: 'fora' } }).then(() => 'passou', (e: any) => [e?.getStatus?.(), e?.response?.code ?? String(e)]);
      expect([metodo, recusa]).toEqual([metodo, [404, 'NAO_EXISTE']]);
    }
    expect(porta.disponivel()).toEqual({ ligado: false });
    await expect(new PreparoRotina(nada, nada).rodar()).resolves.toBeUndefined();
  });

  it('Pedidos de produção não sabe daqui: o serviço, as rotas e o módulo das ordens não leem a chave nem uma peça desta', () => {
    const deLa = join(__dirname, '..', 'ordem-producao');
    const arquivos = readdirSync(deLa).filter((a) => a.endsWith('.ts') && !a.endsWith('spec.ts'));
    expect(arquivos).toContain('ordem-producao.service.ts');
    for (const a of arquivos) expect([a, /quanto-?preparar|preparo_/i.test(readFileSync(join(deLa, a), 'utf8'))]).toEqual([a, false]);
  });
});
