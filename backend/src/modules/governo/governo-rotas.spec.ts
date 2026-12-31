import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { RequestMethod } from '@nestjs/common';
import { GUARDS_METADATA, METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { ROLES_KEY } from '../../auth/roles.decorator';
import { RolesGuard } from '../../auth/roles.guard';
import { CLOUD_ONLY } from '../../common/cloud-only.decorator';
import { CLOUD_ONLY_MODULES } from '../../edge-manifest';
import { MAPA_DO_REGEM } from '../mister/mapa/mapa-do-regem';
import { ACOES, ACOES_DO_MISTER } from '../mister/mister-acoes';
import { FERRAMENTAS } from '../mister/mister-agente.regras';
import { CaixasService } from './caixas.service';
import { CertidoesService } from './certidoes.service';
import { DiarioFonte } from './diario.fonte';
import { DiarioService } from './diario.service';
import { governoDisponivel } from './governo.comum';
import { GovernoAjustesService } from './governo-ajustes.service';
import { GovernoController } from './governo.controller';
import { GovernoPinService } from './governo-pin.service';
import { GovernoTarefasService } from './governo-tarefas.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS ROTAS DAS CERTIDÕES, DAS CAIXAS E DO DIÁRIO (mig 621): só na nuvem, com login e papel, e desligadas de fábrica. E a prova da CG-5: o
// Regem não abre, não lê e não responde mensagem do governo, nem tira certidão por robô — nem com o PIN, nem pelo Mister.

const proto = GovernoController.prototype as any;
const ROTAS = Object.getOwnPropertyNames(proto)
  .filter((n) => n !== 'constructor')
  .map((n) => ({
    metodo: n,
    rota: `${RequestMethod[Reflect.getMetadata(METHOD_METADATA, proto[n])]} ${Reflect.getMetadata(PATH_METADATA, proto[n])}`,
    papeis: (Reflect.getMetadata(ROLES_KEY, proto[n]) ?? Reflect.getMetadata(ROLES_KEY, GovernoController)) as string[],
    porMinuto: Reflect.getMetadata('THROTTLER:LIMITdefault', proto[n]) as number | undefined,
  }));

const SRC = join(__dirname, '../..');
/** O código do servidor numa pasta, sem os testes: o caminho a partir de `src` e o texto. */
const codigo = (pasta: string): [string, string][] =>
  readdirSync(join(SRC, pasta), { recursive: true, encoding: 'utf8' })
    .filter((a) => a.endsWith('.ts') && !/\.(teste-)?spec\.ts$/.test(a))
    .map((a) => [relative(SRC, join(SRC, pasta, a)).replace(/\\/g, '/'), readFileSync(join(SRC, pasta, a), 'utf8')]);

describe('as rotas das certidões, das caixas e do Diário', () => {
  it('só na nuvem: o módulo fora do servidor da loja, e a trava na classe', () => {
    expect(CLOUD_ONLY_MODULES).toContain('GovernoModule');
    expect(Reflect.getMetadata(CLOUD_ONLY, GovernoController)).toBe(true);
  });

  it('login e papel em todas; o gerente só lê certidão, e o resto é só do presidente', () => {
    expect(Reflect.getMetadata(GUARDS_METADATA, GovernoController)).toEqual([JwtAuthGuard, RolesGuard]);
    const doGerente = ROTAS.filter((r) => r.papeis.includes('gerente'));
    expect(doGerente.map((r) => r.rota).sort()).toEqual([
      'GET certidoes', 'GET certidoes/:id', 'GET certidoes/:id/documentos/:docId/arquivo', 'GET disponivel',
    ]);
    expect(doGerente.every((r) => r.papeis.join() === 'presidente,gerente')).toBe(true);

    // A lista aprovada (CG-1 a CG-16). Rota nova só entra aqui depois de aprovada: abrir, ler ou responder ao governo nunca entra (CG-5).
    const doPresidente = ROTAS.filter((r) => !r.papeis.includes('gerente'));
    expect(doPresidente.map((r) => r.rota).sort()).toEqual([
      'GET ajustes', 'GET caixas', 'GET caixas/:caixa', 'GET diario', 'GET diario/:id', 'GET pin', 'GET tarefas', 'POST ajustes',
      'POST banco-central/relatorio', 'POST caixas/:caixa/olhada', 'POST caixas/:caixa/perguntar', 'POST certidoes/:id/contador',
      'POST certidoes/:id/documentos/:docId/apagar', 'POST certidoes/:id/enviar', 'POST certidoes/:id/liberar', 'POST certidoes/:id/modo',
      'POST certidoes/:id/pendencia', 'POST certidoes/:id/pendencia/:pendenciaId/resolvida', 'POST certidoes/:id/precisa',
      'POST certidoes/:id/tirando', 'POST certidoes/ler', 'POST dependencias', 'POST dependencias/:id/encerrar', 'POST diario/:id/advogado',
      'POST diario/:id/da-empresa', 'POST diario/:id/nao-e', 'POST diario/:id/perguntar-de-novo', 'POST tarefas/:id/feita',
    ]);
    expect(doPresidente.every((r) => r.papeis.join() === 'presidente')).toBe(true);
  });

  it('toda gravação tem limite por minuto', () => {
    const gravacoes = ROTAS.filter((r) => r.rota.startsWith('POST'));
    expect(gravacoes).toHaveLength(21);
    expect(gravacoes.filter((r) => r.porMinuto === undefined || r.porMinuto > 10)).toEqual([]);
  });
});

describe('o Regem não entra no governo', () => {
  const REDE = /\bfetch\s*\(|buscarUrlPublica|\baxios\b|\bundici\b|['"](node:)?(https?|http2|net|tls)['"]|child_process|playwright|puppeteer|selenium|\bWebSocket\b/;

  it('daqui, um arquivo só chama a rede: a consulta pública do Diário, e só para ler', async () => {
    const arquivos = codigo('modules/governo');
    expect(arquivos.length).toBeGreaterThan(15);
    expect(arquivos.filter(([, texto]) => REDE.test(texto)).map(([a]) => a)).toEqual(['modules/governo/diario.fonte.ts']);

    const chamadas: [string, RequestInit][] = [];
    const fonte = new DiarioFonte();
    fonte.buscar = async (url, init) => {
      chamadas.push([url, init]);
      return new Response('{"count":0,"items":[]}');
    };
    await fonte.pagina('Burger & Cia', '2026-12-22', '2026-12-23', 1);
    expect(chamadas.map(([url, init]) => [url, Object.keys(init).sort()])).toEqual([
      [
        'https://comunicaapi.pje.jus.br/api/v1/comunicacao?nomeParte=Burger+%26+Cia&dataDisponibilizacaoInicio=2026-12-22&dataDisponibilizacaoFim=2026-12-23&pagina=1&itensPorPagina=100',
        ['headers', 'signal'], // sem `method` e sem `body`: GET
      ],
    ]);
  });

  it('os sites do governo daqui são só o caminho que a pessoa lê: nenhum outro arquivo do servidor fala com eles', () => {
    const DA_PESSOA = ['modules/governo/caixas.regras.ts', 'modules/governo/certidoes.regras.ts'];
    const enderecos = new Set(DA_PESSOA.flatMap((a) => [...readFileSync(join(SRC, a), 'utf8').matchAll(/https:\/\/([a-z0-9.-]+)/g)].map((m) => m[1])));
    expect([...enderecos].sort()).toEqual(expect.arrayContaining(['consulta-crf.caixa.gov.br', 'cndt-certidao.tst.jus.br', 'det.sit.trabalho.gov.br']));
    const citam = codigo('.').filter(([, texto]) => [...enderecos].some((e) => texto.includes(e)));
    // O DET também está no texto do lembrete que o Mister já manda: "abra você".
    expect(citam.map(([a]) => a).filter((a) => !DA_PESSOA.includes(a) && REDE.test(readFileSync(join(SRC, a), 'utf8')))).toEqual([]);
    for (const a of DA_PESSOA) expect(readFileSync(join(SRC, a), 'utf8')).not.toMatch(REDE);
  });

  it('nada do Mister nem do atendente chama estas rotas ou lê estas tabelas; o atendente e os agentes nem usam o módulo', () => {
    const doMapa = MAPA_DO_REGEM.filter((f) => f.rota.includes('/api/v1/governo/'));
    expect(doMapa.map((f) => f.rota).sort()).toEqual(
      ROTAS.map((r) => r.rota.replace(' ', ' /api/v1/governo/').replace(/:(\w+)/g, '{$1}')).sort(),
    );
    expect(doMapa.filter((f) => f.marca !== 'tela' && f.marca !== 'interna')).toEqual([]);

    const TABELAS = 'certidao(_\\w+)?|governo_(caixa_olhada|bc_item|ajuste|tarefa|evento|pin)|diario_(publicacao|leitura)|advogado';
    const DAQUI = / from '(?:\.\.\/)+governo\/[\w./-]+'/g;
    const usa = new RegExp(`/governo/|\\b(from|join|into|update)\\s+(${TABELAS})\\b`, 'i');
    const outros = ['modules/mister', 'modules/atendente', 'modules/atendimento', 'modules/agentes'].flatMap(codigo);
    expect(outros.length).toBeGreaterThan(100);
    // No Mister, `from '../governo/…'` é o código daqui, que o próximo teste confere; nos outros três, nem isso.
    const semOsImports = ([a, texto]: [string, string]) => (a.startsWith('modules/mister/') ? texto.replace(DAQUI, '') : texto);
    expect(outros.filter((x) => x[0] !== 'modules/mister/mapa/mapa-do-regem.ts' && usa.test(semOsImports(x))).map(([a]) => a)).toEqual([]);
  });

  it('o Mister lê e anota pelo serviço da tela, e só isto: nada dele abre, responde, tira ou fala com um órgão', () => {
    const doMister = codigo('modules/mister').filter(([, texto]) => / from '(?:\.\.\/)+governo\//.test(texto));
    const usados = (re: RegExp) => [...new Set(doMister.flatMap(([, texto]) => [...texto.matchAll(re)].map((m) => m.slice(1).join('.'))))].sort();
    // Uma porta só: o `GovernoMisterService`. Dos outros serviços, o que vem é tipo ou conta pura.
    expect(usados(/^import \{ (\w+Service)\b[^\n]* from '(?:\.\.\/)+governo\//gm)).toEqual(['GovernoMisterService']);
    // Cada chamada aqui é um botão que a pessoa já tem em Vencimentos. Chamada nova só entra depois de aprovada (CG-5). As duas listas
    // (`caixas.listar` e `diario.listar`) só leem: são o número da área Jurídico no quadro da loja (CP-1).
    expect(usados(/\bs\.(certidoes|caixas|diario|tarefas|relatorio)\.(\w+)\(/g)).toEqual([
      'caixas.detalhe', 'caixas.listar', 'caixas.olhada', 'caixas.perguntar', 'caixas.relatorio', 'certidoes.detalhe', 'certidoes.enviar', 'certidoes.ler', 'certidoes.listar',
      'certidoes.naoSaiu', 'certidoes.perguntarAoContador', 'diario.daEmpresa', 'diario.listar', 'diario.naoE', 'relatorio.ler', 'tarefas.marcar',
    ]);
    // Os arquivos só desta parte não têm rede: o arquivo que a pessoa manda baixa pelo mesmo caminho das outras fotos.
    const daParte = doMister.filter(([a]) => /governo/.test(a.split('/').pop()!));
    expect(daParte.length).toBeGreaterThan(8);
    expect(daParte.filter(([, texto]) => REDE.test(texto)).map(([a]) => a)).toEqual([]);

    const doGoverno = ACOES_DO_MISTER.filter((a) => ACOES[a].permissao === 'governo');
    expect(doGoverno).toEqual(['caixa_olhada', 'publicacao_da_empresa', 'publicacao_nao_e', 'guardar_lista_do_bc', 'guardar_certidao', 'certidao_nao_saiu']);
    expect(FERRAMENTAS.map((f) => f.name).filter((n) => /certid|caixas?_do_gov|governo|diario_da|receita|registrato/.test(n))).toEqual(['certidoes_e_caixas']);
  });
});

describe('a chave de ligar', () => {
  const antes = { EDGE_MODE: process.env.EDGE_MODE, CERTIDOES_E_CAIXAS: process.env.CERTIDOES_E_CAIXAS };
  beforeEach(() => {
    delete process.env.EDGE_MODE;
    delete process.env.CERTIDOES_E_CAIXAS;
  });
  afterAll(() => {
    for (const [k, v] of Object.entries(antes))
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
  });

  it('desligada de fábrica, e nunca no servidor da loja', () => {
    expect(governoDisponivel()).toBe(false);
    for (const v of ['', '0', 'não']) expect(governoDisponivel({ CERTIDOES_E_CAIXAS: v })).toBe(false);
    for (const v of ['1', 'true', ' SIM ']) expect(governoDisponivel({ CERTIDOES_E_CAIXAS: v })).toBe(true);
    process.env.EDGE_MODE = 'true';
    expect(governoDisponivel({ CERTIDOES_E_CAIXAS: '1' })).toBe(false);
  });

  it('desligada, toda porta recusa com o motivo, antes de ler o pedido, o banco ou o PIN', async () => {
    // Sem banco nenhum por trás: quem passasse da chave quebraria com outro erro.
    const nada = null as any;
    const pins = new GovernoPinService(nada, nada);
    const porta: any = new GovernoController(
      new CertidoesService(nada, nada, nada, nada), new CaixasService(nada, nada), new DiarioService(nada, nada), new GovernoTarefasService(nada, nada),
      new GovernoAjustesService(nada, nada, pins), pins,
    );
    const quem = { tenantId: 'empresa', colaboradorId: 'pessoa', categoria: 'presidente', nome: 'Paula' };
    for (const { metodo } of ROTAS.filter((r) => r.metodo !== 'disponivel')) {
      const recusa = await (async () => porta[metodo](quem, null, {}, {}))().then(() => 'passou', (e) => e?.response?.code ?? String(e));
      expect([metodo, recusa]).toEqual([metodo, 'GOVERNO_INDISPONIVEL']);
    }
    expect(porta.disponivel()).toEqual({ disponivel: false });
  });
});
