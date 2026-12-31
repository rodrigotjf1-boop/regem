import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { type CanActivate, Controller, type ExecutionContext, type INestApplication, Module, ValidationPipe } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { NestFactory } from '@nestjs/core';
import { getMetadataStorage } from 'class-validator';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { PermissoesGuard } from '../../auth/permissoes.guard';
import { REQUIRE_PERM } from '../../auth/require-perm.decorator';
import { ROLES_KEY } from '../../auth/roles.decorator';
import { RolesGuard } from '../../auth/roles.guard';
import { caixa90DiasLigado } from '../../common/caixa-90-dias';
import { CLOUD_ONLY } from '../../common/cloud-only.decorator';
import { alcanca, arquivosDe, curto, FALA_COM_A_REDE, ler, QUEM_MOVE_DINHEIRO, rotasDe, SRC } from '../../common/o-que-carrega.teste-spec';
import { CLOUD_ONLY_MODULES } from '../../edge-manifest';
import { BaseDaAgenda } from '../agenda-obrigacoes/base-da-agenda.service';
import { ContasLeituraService } from '../contas-a-pagar/contas-leitura.service';
import { MAPA_DO_REGEM } from '../mister/mapa/mapa-do-regem';
import { TAREFAS_ABERTAS } from '../mister/mapa/tarefas-abertas';
import { FERRAMENTAS } from '../mister/mister-agente.regras';
import { ACOES_DO_MISTER } from '../mister/mister-acoes';
import { CalendarioDaLojaService } from '../perfil-cliente/calendario-da-loja.service';
import { RelatoriosService } from '../relatorios/relatorios.service';
import { Caixa90DiasController } from './caixa-90-dias.controller';
import { Caixa90DiasService } from './caixa-90-dias.service';
import { CaixaGravacaoService } from './caixa-gravacao.service';
import { AjustesDoCaixaDto, LembreteDto, MudancaDto, PropostaDto, RetiradaDto, SaldoDto, VerCaixaDto } from './dto/caixa-90-dias.dto';

/* eslint-disable @typescript-eslint/no-explicit-any */

// "NENHUM BOTÃO PEDE, CONTRATA NEM LEVA PROPOSTA" (CX-8, protótipo `mockups/regem-caixa-e-contratos.html`), e nada aqui paga, transfere ou
// antecipa. O caixa dos próximos dias faz a conta, compara e anota o que a pessoa disse. Este teste guarda isso por quatro lados, sem subir o
// app: as rotas (lista fechada, cada uma com o que faz), os arquivos (ninguém que mova dinheiro é alcançado, e a rede só serve para ler o juro
// público), o Mister e a chave. Rota nova reprova aqui até alguém escrever o que ela faz.

/** O que a rota faz. Não existem as opções "paga", "transfere", "antecipa" e "contrata": se um dia precisar, a decisão é do dono. */
type Efeito = 'lê' | 'ajusta' | 'anota o que a pessoa disse' | 'desfaz uma anotação';
const ROTAS: { rota: string; efeito: Efeito }[] = [
  { rota: 'GET /caixa-90-dias', efeito: 'lê' },
  { rota: 'GET /caixa-90-dias/apoio', efeito: 'lê' },
  { rota: 'GET /caixa-90-dias/credito', efeito: 'lê' },
  { rota: 'GET /caixa-90-dias/previsao', efeito: 'lê' },
  { rota: 'GET /caixa-90-dias/ajustes', efeito: 'lê' },
  { rota: 'PUT /caixa-90-dias/ajustes', efeito: 'ajusta' },
  { rota: 'POST /caixa-90-dias/saldo', efeito: 'anota o que a pessoa disse' },
  { rota: 'POST /caixa-90-dias/mudancas', efeito: 'anota o que a pessoa disse' },
  { rota: 'POST /caixa-90-dias/mudancas/:id/desfazer', efeito: 'desfaz uma anotação' },
  { rota: 'POST /caixa-90-dias/propostas', efeito: 'anota o que a pessoa disse' },
  { rota: 'POST /caixa-90-dias/propostas/:id/tirar', efeito: 'desfaz uma anotação' },
  { rota: 'POST /caixa-90-dias/retiradas/:id', efeito: 'anota o que a pessoa disse' },
  { rota: 'POST /caixa-90-dias/lembretes', efeito: 'anota o que a pessoa disse' },
];
const PROMETE_DEMAIS = /paga(r|mento)?(\/|$)|transfer|pix|remessa|ted\b|doc\b|antecip|contrat|emprest|financiar|garantia|assinar|aceitar|enviar|mandar/i;

const NOSSOS = arquivosDe(__dirname);
const daqui = (arquivo: string) => `modules/caixa-90-dias/${arquivo}`;
const campos = (Classe: new () => object) => [...new Set(getMetadataStorage().getTargetValidationMetadatas(Classe, '', true, false).map((m) => m.propertyName))].sort();
const metodos = Object.getOwnPropertyNames(Caixa90DiasController.prototype).filter((n) => n !== 'constructor');
const doMetodo = (chave: string, nome: string) => Reflect.getMetadata(chave, (Caixa90DiasController.prototype as any)[nome]);
/** O que os arquivos daqui pedem a um serviço vizinho. A lista de mesmo nome (`contas.map`) não é o serviço. */
const pede = (quem: string, Servico: { prototype: object }) =>
  [...new Set(NOSSOS.flatMap((a) => [...ler(a).texto.matchAll(new RegExp(`\\b${quem}\\.(\\w+)\\(`, 'g'))].map((m) => m[1])))].filter((m) => typeof (Servico.prototype as any)[m] === 'function').sort();

describe('nada aqui pede, contrata, transfere ou paga', () => {
  const antes = { CAIXA_90_DIAS: process.env.CAIXA_90_DIAS, EDGE_MODE: process.env.EDGE_MODE };
  beforeEach(() => {
    delete process.env.CAIXA_90_DIAS;
    delete process.env.EDGE_MODE;
  });
  afterAll(() => {
    for (const [k, v] of Object.entries(antes))
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
  });

  describe('as rotas', () => {
    // O gerente só pergunta se está ligado, para a tela dele ficar no fluxo de 30 dias: ligado, o serviço recusa sem ler nada
    // (`o-caixa-pelas-rotas-pg.spec.ts`).
    it('são estas, cada uma com o que faz, e todas só do presidente, menos a pergunta "está ligado?"', () => {
      const deVerdade = rotasDe([Caixa90DiasController]);
      expect([...deVerdade.keys()].sort()).toEqual(ROTAS.map((r) => r.rota).sort());
      expect([...deVerdade].filter(([, papeis]) => papeis.join() !== 'presidente')).toEqual([['GET /caixa-90-dias', ['presidente', 'gerente']]]);
    });
    it('nenhum endereço fala em pagar, transferir, antecipar, contratar ou mandar proposta', () => {
      expect(ROTAS.filter((r) => PROMETE_DEMAIS.test(r.rota))).toEqual([]);
      // A régua enxerga o que procura.
      for (const r of ['/x/pagar', '/x/transferir', '/x/antecipar', '/x/contratar', '/x/propostas/1/enviar', '/x/emprestimo']) expect([r, PROMETE_DEMAIS.test(r)]).toEqual([r, true]);
    });
    it('só na nuvem, com a sessão, o papel e a permissão "Financeiro" conferidos em todas', () => {
      expect(CLOUD_ONLY_MODULES).toContain('Caixa90DiasModule');
      expect(Reflect.getMetadata(CLOUD_ONLY, Caixa90DiasController)).toBe(true);
      expect(Reflect.getMetadata(GUARDS_METADATA, Caixa90DiasController)).toEqual([JwtAuthGuard, RolesGuard, PermissoesGuard]);
      expect(Reflect.getMetadata(ROLES_KEY, Caixa90DiasController)).toEqual(['presidente']);
      expect(Reflect.getMetadata(REQUIRE_PERM, Caixa90DiasController)).toEqual({ modulo: 'financeiro' });
      for (const nome of metodos)
        expect([nome, doMetodo(ROLES_KEY, nome), doMetodo(REQUIRE_PERM, nome), doMetodo(GUARDS_METADATA, nome)]).toEqual([nome, nome === 'ler' ? ['presidente', 'gerente'] : undefined, undefined, undefined]);
    });
    it('as duas que refazem a conta dos 90 dias param em quarenta por minuto', () => {
      const comFreio = metodos.filter((nome) => doMetodo('THROTTLER:LIMITdefault', nome) !== undefined).map((nome) => [nome, doMetodo('THROTTLER:LIMITdefault', nome), doMetodo('THROTTLER:TTLdefault', nome)]);
      expect(comFreio).toEqual([['ler', 40, 60000], ['mudarData', 40, 60000]]);
    });
    it('os corpos não dizem para quem pagar, de que conta nem a quem mandar; nos ajustes não há como autorizar crédito', () => {
      expect([VerCaixaDto, SaldoDto, LembreteDto].map(campos)).toEqual([['se'], ['centavos', 'id'], ['qual']]);
      expect(campos(MudancaDto)).toEqual(['centavos', 'chave', 'id', 'opcao', 'para']);
      expect(campos(PropostaDto)).toEqual(['deQuem', 'id', 'impostoCentavos', 'juroMesMilesimos', 'seguroCentavos', 'tarifaCentavos', 'valorCentavos', 'vezes']);
      expect(campos(RetiradaDto)).toEqual(['oQueE', 'quem', 'quemId', 'versao']);
      expect(campos(AjustesDoCaixaDto)).toEqual(['avisarAntes', 'avisarJuro', 'costume', 'dias', 'lembrarRegistrato', 'minimoCentavos', 'perguntarRetirada', 'soSeFaltarCentavos', 'versao']);
    });
  });

  describe('os arquivos', () => {
    it('nada que a pasta carrega move dinheiro', () => {
      expect(QUEM_MOVE_DINHEIRO.filter((a) => !existsSync(join(SRC, a)))).toEqual([]);
      const alcancados = alcanca(join(__dirname, 'caixa-90-dias.module.ts'));
      expect(alcancados.size).toBeGreaterThan(100); // a varredura andou de verdade
      expect(NOSSOS.filter((a) => !alcancados.has(a)).map(curto)).toEqual([]); // e passou por todos os daqui
      expect(QUEM_MOVE_DINHEIRO.filter((a) => alcancados.has(join(SRC, a))).map((a) => alcancados.get(join(SRC, a)))).toEqual([]);
    });
    it('só a rotina dos juros fala com a rede, para ler a lista pública do Banco Central, e nenhuma porta passa por ela', () => {
      expect(NOSSOS.filter((a) => FALA_COM_A_REDE.test(ler(a).texto)).map(curto)).toEqual([daqui('juros.rotina.ts')]);
      const carregam = NOSSOS.flatMap((a) => ler(a).imports.filter((b) => FALA_COM_A_REDE.test(ler(b).texto)).map((b) => `${curto(a)} → ${curto(b)}`)).sort();
      expect(carregam).toEqual([`${daqui('caixa-90-dias.module.ts')} → ${daqui('juros.rotina.ts')}`, `${daqui('juros.rotina.ts')} → common/ssrf-guard.ts`]);
      const rotina = ler(join(__dirname, 'juros.rotina.ts')).texto;
      expect(rotina).not.toMatch(/method\s*:|body\s*:|tenant/i);
      const enderecos = NOSSOS.flatMap((a) => [...ler(a).texto.matchAll(/https?:\/\/([\w.-]+)/g)].map((m) => `${curto(a)}: ${m[1]}`));
      expect(enderecos).toEqual([`${daqui('juros-do-banco-central.ts')}: olinda.bcb.gov.br`]);
    });
    it('grava só nas tabelas dele, e só apaga a previsão guardada que já ficou velha', () => {
      const gravadas = NOSSOS.flatMap((a) => [...ler(a).texto.matchAll(/\b(?:insert\s+into|update)\s+([a-z]\w+)/g)].map((m) => m[1]).filter((t) => t !== 'set'));
      expect([...new Set(gravadas)].sort()).toEqual(['bc_juro', 'caixa_dias_ajuste', 'caixa_dias_data', 'caixa_dias_previsao', 'caixa_dias_proposta', 'caixa_dias_retirada', 'caixa_dias_saldo']);
      const apagadas = NOSSOS.flatMap((a) => [...ler(a).texto.matchAll(/\b(?:delete\s+from|truncate)\s+([a-z]\w+)/gi)].map((m) => `${curto(a)}: ${m[1]}`));
      expect(apagadas).toEqual([`${daqui('previsao-guardada.service.ts')}: caixa_dias_previsao`]);
      // Pelo Drizzle também não: tudo o que grava está escrito acima.
      expect(NOSSOS.filter((a) => /\b(db|tx|ex)\s*\.\s*(insert|update|delete)\(/.test(ler(a).texto)).map(curto)).toEqual([]);
    });
    it('do Financeiro, dos relatórios e da agenda de impostos, ele só lê', () => {
      expect([pede('relatorios', RelatoriosService), pede('agenda', BaseDaAgenda), pede('contas', ContasLeituraService), pede('calendario', CalendarioDaLojaService)]).toEqual([
        ['linhasDaVendaOficial'], ['lerDaEmpresa'], ['chegadasDeTodoMes', 'deTodoMes'], ['listarComEfeito'],
      ]);
      // O Financeiro vai inteiro a um lugar só: a leitura das contas, que dele só aceita as que se repetem (`Pick<…, 'ocorrenciasRecorrentes'>`).
      const vai = NOSSOS.flatMap((a) => [...ler(a).texto.matchAll(/(\w+)\([^()]*\bthis\.financeiro\b/g)].map((m) => `${curto(a)}: ${m[1]}`));
      expect([vai, NOSSOS.flatMap((a) => ler(a).texto.match(/\bthis\.financeiro\b/g) ?? [])]).toEqual([[`${daqui('base-do-caixa.service.ts')}: lerContasDoCaixa`], ['this.financeiro']]);
      expect(ler(join(SRC, 'modules/agenda-obrigacoes/contas-do-caixa.leitura.ts')).texto).toMatch(/financeiro: Pick<FinanceiroService, 'ocorrenciasRecorrentes'>/);
    });
  });

  describe('o Mister', () => {
    const daArea = MAPA_DO_REGEM.filter((f) => /\/api\/v1\/caixa-90-dias(\/|$)/.test(f.rota));
    it('no mapa do Regem, a área é da tela: ele aponta o lugar e não faz nada por estas rotas', () => {
      expect(daArea.map((f) => f.rota.replace('/api/v1', '').replace(/\{(\w+)\}/g, ':$1')).sort()).toEqual(ROTAS.map((r) => r.rota).sort());
      expect(daArea.filter((f) => f.marca !== 'tela').map((f) => [f.rota, f.marca])).toEqual([]);
      expect(TAREFAS_ABERTAS.filter((t) => t.rota.includes('/caixa-90-dias'))).toEqual([]);
      expect(daArea.filter((f) => /\b(pegar|pedir|contratar|fechar) (o |um )?(empréstimo|crédito|dinheiro)|\bantecipar\b|\btransferir\b|\bpagar\b/i.test(f.frase))).toEqual([]);
    });
    it('nenhuma ferramenta nem ação dele é de crédito, e nenhuma mexe neste caixa', () => {
      const DE_CREDITO = /emprest|credito_do_banco|capital_de_giro|antecip|contratar_|proposta_de|caixa_(de_)?90|caixa_dos_proximos|saldo_do_banco|retirada_d[oe]s?_socio/;
      expect(['pegar_emprestimo', 'antecipar_cartao', 'caixa_90_dias', 'consultar_caixa'].filter((n) => DE_CREDITO.test(n))).toEqual(['pegar_emprestimo', 'antecipar_cartao', 'caixa_90_dias']);
      expect(FERRAMENTAS.length).toBeGreaterThan(40);
      expect(FERRAMENTAS.map((f) => String(f.name)).filter((n) => DE_CREDITO.test(n))).toEqual([]);
      expect(ACOES_DO_MISTER.filter((a) => DE_CREDITO.test(a))).toEqual([]);
      // Dos serviços daqui, nenhum arquivo do Mister usa o que grava.
      const usam = arquivosDe(join(SRC, 'modules', 'mister')).filter((a) => /CaixaGravacaoService|JurosDoBancoCentral/.test(ler(a).texto));
      expect(usam.map(curto)).toEqual([]);
    });
    // Decidido na CX5: ele lê o caixa e o crédito, e grava uma coisa só, o que foi uma retirada que JÁ SAIU do banco, depois do botão. Não muda a data de
    // conta nenhuma, não guarda proposta de empréstimo e não corrige o saldo: isso é da tela.
    it('a conversa entra por uma porta só, que lê e anota o que foi uma retirada, e mais nada', () => {
      const DOS_SERVICOS = /\b(Caixa(?:90Dias|Gravacao|ParaAvisar|PeloMister)Service|PrevisaoGuardadaService|BaseDoCaixaService|JurosDoBancoCentral)\b/g;
      const usa = arquivosDe(join(SRC, 'modules', 'mister')).flatMap((a) => ler(a).texto.match(DOS_SERVICOS) ?? []);
      expect([...new Set(usa)].filter((s) => s !== 'CaixaParaAvisarService' && s !== 'CaixaPeloMisterService')).toEqual([]);
      const { texto } = ler(join(__dirname, 'caixa-pelo-mister.service.ts'));
      const chama = (peca: string) => [...new Set([...texto.matchAll(new RegExp(`this\\.${peca}\\.(\\w+)`, 'g'))].map((m) => m[1]))].sort();
      expect([chama('caixa'), chama('gravacao')]).toEqual([['apoio', 'credito', 'ler'], ['dizerRetirada']]);
    });
  });

  describe('a chave de ligar', () => {
    it('desligada de fábrica; só o "1" liga, e nunca no servidor da loja', () => {
      for (const valor of [undefined, '', '0', 'true', 'sim', ' 1']) {
        if (valor !== undefined) process.env.CAIXA_90_DIAS = valor;
        expect([valor, caixa90DiasLigado()]).toEqual([valor, false]);
      }
      process.env.CAIXA_90_DIAS = '1';
      expect(caixa90DiasLigado()).toBe(true);
      process.env.EDGE_MODE = 'true';
      expect(caixa90DiasLigado()).toBe(false);
    });
    it('a chave é lida por uma função só', () => {
      const leem = [...arquivosDe(join(SRC, 'modules')), ...arquivosDe(join(SRC, 'common'))].filter((a) => /env\s*(\.\s*|\[\s*['"])CAIXA_90_DIAS/.test(ler(a).texto));
      expect(leem.map(curto)).toEqual(['common/caixa-90-dias.ts']);
    });
    it('desligada ou no servidor da loja, a leitura diz que está desligada e toda outra porta recusa, antes de ler o pedido ou o banco', async () => {
      // Sem banco nenhum por trás: quem passasse da chave quebraria com outro erro.
      const nada = null as any;
      const porta: any = new Caixa90DiasController(new Caixa90DiasService(nada, nada, nada, nada, nada), new CaixaGravacaoService(nada, nada, nada));
      const paulo = { tenantId: 'empresa', colaboradorId: 'pessoa', categoria: 'presidente', nome: 'Paulo' };
      for (const env of [{}, { CAIXA_90_DIAS: '1', EDGE_MODE: 'true' }]) {
        Object.assign(process.env, env);
        expect(await porta.ler(paulo, { campo: 'de fora' })).toEqual({ ligada: false });
        for (const nome of metodos.filter((n) => n !== 'ler')) {
          const recusa = await (async () => porta[nome](paulo, {}, {}))().then(() => 'passou', (e) => [e?.getStatus?.(), e?.response?.code ?? String(e)]);
          expect([nome, recusa]).toEqual([nome, [409, 'CAIXA_DESLIGADO']]);
        }
      }
    });
  });

  // O controlador de verdade, com os serviços trocados: prova o endereço, a ordem dos argumentos e que o corpo passa inteiro pelo mesmo
  // `ValidationPipe` do app (V100), com o campo a mais, para o serviço recusar dizendo qual.
  describe('por HTTP', () => {
    const ID = 'cccccccc-0000-4000-8000-000000000001';
    const paulo = { tenantId: 'empresa', colaboradorId: 'pessoa', categoria: 'presidente', nome: 'Paulo' };
    const corpo = { id: ID, versao: '1', campoAMais: 'x', centavos: 1234 };
    const chegou: unknown[][] = [];
    const falso = (...nomes: string[]) => Object.fromEntries(nomes.map((n) => [n, (...args: unknown[]) => (chegou.push([n, ...args]), { chegou: n })]));
    let app: INestApplication;
    let base = '';

    beforeAll(async () => {
      const entra: CanActivate = {
        canActivate: (ctx: ExecutionContext) => {
          ctx.switchToHttp().getRequest().user = { ...paulo };
          return true;
        },
      };
      @Controller('caixa-90-dias')
      class PortaDoTeste extends Caixa90DiasController {}
      Reflect.defineMetadata(GUARDS_METADATA, [entra], PortaDoTeste);
      @Module({
        controllers: [PortaDoTeste],
        providers: [
          { provide: Caixa90DiasService, useValue: falso('ler', 'apoio', 'credito', 'previsao', 'ajustes') },
          { provide: CaixaGravacaoService, useValue: falso('mudarAjustes', 'dizerSaldo', 'mudarData', 'desfazerData', 'porProposta', 'tirarProposta', 'dizerRetirada', 'lembrete') },
        ],
      })
      class ModuloDoTeste {}
      app = await NestFactory.create(ModuloDoTeste, { logger: false });
      app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true })); // como no `main.ts`
      await app.listen(0, '127.0.0.1');
      base = `http://127.0.0.1:${(app.getHttpServer().address() as any).port}`;
    });
    afterAll(() => app?.close());

    // A rota como está na lista, e o que o serviço recebe depois da pessoa.
    const CASOS: [string, string, unknown[]][] = [
      ['GET /caixa-90-dias', 'ler', [{ se: 'compra-1', campoAMais: 'x' }]],
      ['GET /caixa-90-dias/apoio', 'apoio', []],
      ['GET /caixa-90-dias/credito', 'credito', []],
      ['GET /caixa-90-dias/previsao', 'previsao', []],
      ['GET /caixa-90-dias/ajustes', 'ajustes', []],
      ['PUT /caixa-90-dias/ajustes', 'mudarAjustes', [corpo]],
      ['POST /caixa-90-dias/saldo', 'dizerSaldo', [corpo]],
      ['POST /caixa-90-dias/mudancas', 'mudarData', [corpo]],
      ['POST /caixa-90-dias/mudancas/:id/desfazer', 'desfazerData', [ID]],
      ['POST /caixa-90-dias/propostas', 'porProposta', [corpo]],
      ['POST /caixa-90-dias/propostas/:id/tirar', 'tirarProposta', [ID]],
      ['POST /caixa-90-dias/retiradas/:id', 'dizerRetirada', [ID, corpo]],
      ['POST /caixa-90-dias/lembretes', 'lembrete', [corpo]],
    ];
    it('a lista abaixo passa por todas as rotas', () => {
      expect(CASOS.map(([rota]) => rota).sort()).toEqual(ROTAS.map((r) => r.rota).sort());
    });
    it.each(CASOS)('%s chega em `%s`, com o endereço e o corpo inteiros', async (rota, metodo, args) => {
      chegou.length = 0;
      const [verbo, caminho] = rota.split(' ');
      const r = await fetch(`${base}${caminho.replace(':id', ID)}${metodo === 'ler' ? '?se=compra-1&campoAMais=x' : ''}`, {
        method: verbo, headers: { 'content-type': 'application/json' }, body: verbo === 'GET' ? undefined : JSON.stringify(corpo),
      });
      expect([r.status, await r.json()]).toEqual([200, { chegou: metodo }]);
      expect(chegou).toEqual([[metodo, paulo, ...args]]);
    });
  });
});
