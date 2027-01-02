import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { RequestMethod } from '@nestjs/common';
import { GUARDS_METADATA, METHOD_METADATA, MODULE_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { PermissoesGuard } from '../../auth/permissoes.guard';
import { REQUIRE_PERM } from '../../auth/require-perm.decorator';
import { RolesGuard } from '../../auth/roles.guard';
import { CLOUD_ONLY } from '../../common/cloud-only.decorator';
import { pelaRota } from '../../common/pela-rota.teste-spec';
import { CLOUD_ONLY_MODULES } from '../../edge-manifest';
import { DoacaoService } from '../sobra-do-dia/doacao.service';
import { SobraDoDiaController } from '../sobra-do-dia/sobra-do-dia.controller';
import { SobraDoDiaModule } from '../sobra-do-dia/sobra-do-dia.module';
import { SobraDoDiaService } from '../sobra-do-dia/sobra-do-dia.service';
import { LixoAcoesService } from './lixo-acoes.service';
import { LixoAjustesService } from './lixo-ajustes.service';
import { LixoVencendoService } from './lixo-vencendo.service';
import { LixoController } from './lixo.controller';
import { LixoModule } from './lixo.module';
import { LixoService } from './lixo.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS ROTAS DO LIXO, DA SOBRA E DA DOAÇÃO (mig 673): com login e a permissão de quem já registra desperdício; a análise só na nuvem, e a pergunta e a
// doação nas duas pontas. Nada daqui muda preço ou promoção, nem escreve a cliente, e nenhuma leitura traz quem anotou.

const daRota = (classe: any, chave: string, metodo: string) => Reflect.getMetadata(chave, classe.prototype[metodo]) ?? Reflect.getMetadata(chave, classe);
const rotasDe = (classe: any) =>
  Object.getOwnPropertyNames(classe.prototype)
    .filter((n) => n !== 'constructor')
    .map((metodo) => ({
      metodo, perm: daRota(classe, REQUIRE_PERM, metodo).modulo as string,
      rota: `${RequestMethod[daRota(classe, METHOD_METADATA, metodo)]} ${Reflect.getMetadata(PATH_METADATA, classe.prototype[metodo])} · ${Reflect.getMetadata('THROTTLER:LIMITdefault', classe.prototype[metodo]) ?? 'livre'}`,
    }));
const AS_DUAS = ['lixo', 'sobra-do-dia'];
const CODIGO = AS_DUAS.flatMap((pasta) =>
  readdirSync(join(__dirname, '..', pasta))
    .filter((a) => a.endsWith('.ts') && !a.endsWith('spec.ts'))
    .map((a) => [`${pasta}/${a}`, readFileSync(join(__dirname, '..', pasta, a), 'utf8')] as const),
);
const quemTem = (r: RegExp) => CODIGO.filter(([, t]) => r.test(t)).map(([a]) => a);

describe('as rotas do lixo', () => {
  it('a análise só na nuvem; a pergunta do fim do dia e a doação nas duas pontas, sem depender de nada só da nuvem', () => {
    expect(CLOUD_ONLY_MODULES).toContain('LixoModule');
    expect(CLOUD_ONLY_MODULES).not.toContain('SobraDoDiaModule');
    expect([Reflect.getMetadata(CLOUD_ONLY, LixoController), Reflect.getMetadata(CLOUD_ONLY, SobraDoDiaController)]).toEqual([true, undefined]);
    for (const c of [LixoController, SobraDoDiaController]) expect(Reflect.getMetadata(GUARDS_METADATA, c)).toEqual([JwtAuthGuard, RolesGuard, PermissoesGuard]);
    const importados = (m: any) => (Reflect.getMetadata(MODULE_METADATA.IMPORTS, m) as any[]).map((x) => x.name);
    expect(importados(SobraDoDiaModule).filter((n) => CLOUD_ONLY_MODULES.includes(n))).toEqual([]);
    expect(importados(LixoModule)).toContain('SobraDoDiaModule');
  });

  it('são estas, com a permissão do Desperdício, e o que grava tem limite por minuto', () => {
    const [lixo, sobra] = [rotasDe(LixoController), rotasDe(SobraDoDiaController)];
    expect(lixo.map((r) => r.rota)).toEqual([
      'GET / · livre', 'GET item · livre', 'GET vencendo · livre', 'GET pratos · livre', 'POST mudancas · 30', 'POST mudancas/:id · 30', 'POST motivo · 30', 'POST usar-primeiro · 30', 'GET ajustes · livre', 'PUT ajustes · 30',
    ]);
    expect(sobra.map((r) => r.rota)).toEqual(['GET sobra-do-dia · livre', 'POST sobra-do-dia · 60', 'POST sobra-do-dia/nada · 30', 'GET doacoes · livre', 'GET doacoes/lotes · livre', 'POST doacoes · 30']);
    expect([...new Set([...lixo, ...sobra].map((r) => r.perm))]).toEqual(['desperdicio']);
  });

  it('grava só nas tabelas dela; a baixa da sobra é a do Desperdício, e a da doação, a do estoque', () => {
    const tabelas = new Set<string>();
    for (const [, t] of CODIGO) for (const m of t.matchAll(/\b(?:insert into|delete from|update)\s+([a-z_0-9]+)\s*(?:(?:as\s+)?\w+\s+)?(?:\(|set\b|where\b)/gi)) tabelas.add(m[1]);
    expect([...tabelas].sort()).toEqual(['doacao_alimento', 'lixo_ajuste', 'lixo_mudanca', 'lixo_resposta', 'lote_primeiro']);
    expect(quemTem(/\.insert\((\w+)\)/)).toEqual(['sobra-do-dia/doacao.service.ts']);
    expect(quemTem(/this\.desperdicio\.create\(/)).toEqual(['sobra-do-dia/sobra-do-dia.service.ts']);
  });

  it('não muda preço nem promoção, não manda mensagem, não chama IA e não busca nada na rede', () => {
    expect(CODIGO.length).toBeGreaterThan(15);
    expect(quemTem(/\bfetch\s*\(|\bundici\b|\baxios\b|\bnode:(http|https|net|child_process)\b|IaEmpresaService|WhatsappService|CampanhaService|ProdutoService|PromocaoService|anthropic/i)).toEqual([]);
  });

  it('nenhuma leitura do lixo traz quem anotou, quem respondeu ou o texto da pessoa (QP-10)', () => {
    for (const a of ['lixo/lixo.leitura.ts', 'sobra-do-dia/sobra.leitura.ts'])
      expect([a, CODIGO.find(([n]) => n === a)![1].match(/registrado_por|respondido_por|pedido_por|colaborador|\bd\.descricao|por_id|audit_log/gi)]).toEqual([a, null]);
    // Onde o id de quem decidiu aparece, é para gravar: nunca num `select`.
    for (const [a, t] of CODIGO) for (const s of t.matchAll(/select\b[^`]*?\bfrom\b/gi)) expect([a, /_por_id/.test(s[0])]).toEqual([a, false]);
  });
});

describe('com a chave desligada', () => {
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

  it('toda rota responde que não existe antes de ler o corpo ou o banco; as duas leituras da loja dizem que a parte não existe', async () => {
    // Sem banco por trás: quem passasse da chave quebraria com outro erro.
    const nada = null as any;
    const user = { tenantId: randomUUID(), colaboradorId: randomUUID(), categoria: 'presidente', nome: 'Paulo' };
    const lixo = new LixoController(new LixoService(nada), new LixoVencendoService(nada, nada), new LixoAcoesService(nada, nada, nada, nada), new LixoAjustesService(nada, nada));
    const sobra = new SobraDoDiaController(new SobraDoDiaService(nada, nada), new DoacaoService(nada, nada));
    const pedir = (porta: any, metodo: string) =>
      pelaRota(porta, metodo, { user, params: { id: randomUUID() }, body: { de: 'fora' } }).then((v) => v, (e: any) => [e?.getStatus?.(), e?.response?.code ?? String(e)]);
    for (const { metodo } of rotasDe(LixoController)) expect([metodo, await pedir(lixo, metodo)]).toEqual([metodo, [404, 'NAO_EXISTE']]);
    for (const metodo of ['responder', 'nada', 'lotes', 'doar']) expect([metodo, await pedir(sobra, metodo)]).toEqual([metodo, [404, 'NAO_EXISTE']]);
    expect(await pedir(sobra, 'tela')).toEqual({ existe: false, perguntar: false, doar: false, lojas: [] });
    expect(await pedir(sobra, 'doacoes')).toEqual({ existe: false, valores: true, lojas: [], doacoes: [] });
  });

  it('Estoque › Desperdício e Validades não sabem daqui: nenhum arquivo deles lê a chave nem uma peça desta', () => {
    for (const pasta of ['desperdicio', 'estoque', 'etiqueta', 'etiqueta-validade'])
      for (const a of readdirSync(join(__dirname, '..', pasta), { withFileTypes: true }).filter((x) => x.isFile() && x.name.endsWith('.ts') && !x.name.endsWith('spec.ts')))
        expect([a.name, /quanto-?preparar|sobra-do-dia|\.\.\/lixo|lixo_(ajuste|resposta|mudanca)/i.test(readFileSync(join(__dirname, '..', pasta, a.name), 'utf8'))]).toEqual([a.name, false]);
  });
});
