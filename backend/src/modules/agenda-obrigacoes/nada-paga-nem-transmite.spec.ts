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
import { agendaObrigacoesLigada, exigirContatoComPin } from '../../common/agenda-obrigacoes';
import { CLOUD_ONLY } from '../../common/cloud-only.decorator';
import { alcanca, arquivosDe, curto, FALA_COM_A_REDE, ler, QUEM_MOVE_DINHEIRO, rotasDe, SRC } from '../../common/o-que-carrega.teste-spec';
import { CLOUD_ONLY_MODULES } from '../../edge-manifest';
import { MAPA_DO_REGEM } from '../mister/mapa/mapa-do-regem';
import { TAREFAS_ABERTAS } from '../mister/mapa/tarefas-abertas';
import { ehConsulta, FERRAMENTAS } from '../mister/mister-agente.regras';
import { ACOES_DO_MISTER } from '../mister/mister-acoes';
import { AgendaLeituraService } from './agenda-leitura.service';
import { AgendaObrigacoesController } from './agenda-obrigacoes.controller';
import { AgendaObrigacoesService } from './agenda-obrigacoes.service';
import { ArquivosDaAgendaService } from './arquivos-da-agenda.service';
import { BaseDaAgenda } from './base-da-agenda.service';
import { CaixaDaAgendaService } from './caixa-da-agenda.service';
import { ContaDaJanelaService } from './conta-da-janela.service';
import { ContadorDaAgendaService } from './contador-da-agenda.service';
import { BaixaDto, GuiaDto, LancarGuiaDto, MandarPerguntaDto, PerguntarDto } from './dto/agenda-obrigacoes.dto';
import { GravacaoDaAgenda } from './gravacao-da-agenda.service';
import { GuiasDaAgendaService } from './guias.service';
import { PedidoAoPresidenteService } from './pedido-ao-presidente.service';
import { PerguntaAoContadorService } from './pergunta-ao-contador.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// "NENHUM BOTÃO PAGA NEM TRANSMITE DECLARAÇÃO" (protótipo `mockups/regem-agenda-obrigacoes.html`; portão da AG8, item 10: nenhum agente abre
// mensagem do governo). A agenda diz o que a empresa deve, guarda a guia, lança em Contas a pagar e REGISTRA o que a pessoa ou o contador já
// fez. Este teste guarda isso por quatro lados, sem subir o app: as rotas (lista fechada, cada uma com o que faz), os arquivos (ninguém que
// pague ou fale com o governo é alcançado), o Mister e a chave. Rota nova reprova aqui até alguém escrever o que ela faz.

/** O que a rota faz. Não existem as opções "paga" e "transmite": se um dia precisar, a decisão é do dono, e não deste arquivo. */
type Efeito =
  | 'lê' | 'ajusta' | 'anota o que a pessoa disse' | 'anota o que o contador disse' | 'guarda o arquivo' | 'guarda a guia' | 'tira a guia' | 'lança em Contas a pagar'
  | 'registra um pagamento já feito' | 'registra uma entrega já feita' | 'desfaz um registro' | 'escreve a pergunta para a pessoa mandar' | 'manda a pergunta ao contador'
  | 'avisa o presidente';
type Rota = { rota: string; efeito: Efeito; quem: 'presidente' | 'presidente e gerente' | 'gerente'; pin?: true };

const ROTAS: Rota[] = [
  { rota: 'GET /agenda-obrigacoes', efeito: 'lê', quem: 'presidente e gerente' },
  { rota: 'GET /agenda-obrigacoes/:id', efeito: 'lê', quem: 'presidente e gerente' },
  { rota: 'GET /agenda-obrigacoes/:id/conta', efeito: 'lê', quem: 'presidente' },
  { rota: 'GET /agenda-obrigacoes/pin', efeito: 'lê', quem: 'presidente' },
  { rota: 'GET /agenda-obrigacoes/decimo-terceiro', efeito: 'lê', quem: 'presidente' },
  { rota: 'GET /agenda-obrigacoes/caixa', efeito: 'lê', quem: 'presidente' },
  { rota: 'GET /agenda-obrigacoes/ajustes', efeito: 'lê', quem: 'presidente' },
  { rota: 'GET /agenda-obrigacoes/mes/:mes', efeito: 'lê', quem: 'presidente' },
  { rota: 'PUT /agenda-obrigacoes/ajustes', efeito: 'ajusta', quem: 'presidente' },
  { rota: 'PUT /agenda-obrigacoes/contador', efeito: 'ajusta', quem: 'presidente', pin: true },
  { rota: 'PUT /agenda-obrigacoes/perguntas', efeito: 'anota o que a pessoa disse', quem: 'presidente' },
  { rota: 'PUT /agenda-obrigacoes/:id/folha', efeito: 'anota o que a pessoa disse', quem: 'presidente' },
  { rota: 'POST /agenda-obrigacoes/mes/:mes/mandei', efeito: 'anota o que a pessoa disse', quem: 'presidente' },
  { rota: 'POST /agenda-obrigacoes/mes/:mes/conferir', efeito: 'anota o que o contador disse', quem: 'presidente' },
  { rota: 'POST /agenda-obrigacoes/guias/ler', efeito: 'lê', quem: 'presidente' },
  { rota: 'POST /agenda-obrigacoes/arquivos', efeito: 'guarda o arquivo', quem: 'presidente' },
  { rota: 'POST /agenda-obrigacoes/guias', efeito: 'guarda a guia', quem: 'presidente' },
  { rota: 'POST /agenda-obrigacoes/guias/:guiaId/descartar', efeito: 'tira a guia', quem: 'presidente' },
  { rota: 'POST /agenda-obrigacoes/guias/:guiaId/lancar', efeito: 'lança em Contas a pagar', quem: 'presidente', pin: true },
  { rota: 'POST /agenda-obrigacoes/:id/baixa', efeito: 'registra um pagamento já feito', quem: 'presidente', pin: true },
  { rota: 'POST /agenda-obrigacoes/:id/desfazer-baixa', efeito: 'desfaz um registro', quem: 'presidente' },
  { rota: 'POST /agenda-obrigacoes/:id/recibo', efeito: 'registra uma entrega já feita', quem: 'presidente' },
  { rota: 'POST /agenda-obrigacoes/:id/desfazer-recibo', efeito: 'desfaz um registro', quem: 'presidente' },
  { rota: 'POST /agenda-obrigacoes/:id/perguntar', efeito: 'escreve a pergunta para a pessoa mandar', quem: 'presidente' },
  { rota: 'POST /agenda-obrigacoes/:id/mandar-pergunta', efeito: 'manda a pergunta ao contador', quem: 'presidente' },
  { rota: 'POST /agenda-obrigacoes/:id/avisar-presidente', efeito: 'avisa o presidente', quem: 'gerente' },
];

const NOSSOS = arquivosDe(__dirname);
/** Quem, no Regem, assina e manda alguma coisa ao governo, ou busca nele: o eSocial, a nota e as notas de compra. */
const QUEM_FALA_COM_O_GOVERNO = [
  'modules/esocial/esocial-envio.service.ts',
  'modules/esocial/esocial-transporte.ts',
  'modules/esocial/certificado-da-dms.ts',
  'modules/fiscal/transmitter.ts',
  'modules/fiscal/sefaz/soap.ts',
  'modules/notas-compra/transporte-sefaz-nacional.ts',
];
const PROMETE_DEMAIS = /paga(r|mento)?(\/|$)|transfer|pix|remessa|ted\b|doc\b|transmit|entregar|declarar|mensage|caixa-postal|ecac|serpro|procuracao/i;

const campos = (Classe: new () => object) => [...new Set(getMetadataStorage().getTargetValidationMetadatas(Classe, '', true, false).map((m) => m.propertyName))].sort();
const metodos = Object.getOwnPropertyNames(AgendaObrigacoesController.prototype).filter((n) => n !== 'constructor');
const doMetodo = (chave: string, nome: string) => Reflect.getMetadata(chave, (AgendaObrigacoesController.prototype as any)[nome]);

describe('nada aqui paga nem transmite (portão da AG8)', () => {
  const antes = { AGENDA_OBRIGACOES: process.env.AGENDA_OBRIGACOES, EDGE_MODE: process.env.EDGE_MODE };
  beforeEach(() => {
    delete process.env.AGENDA_OBRIGACOES;
    delete process.env.EDGE_MODE;
  });
  afterAll(() => {
    for (const [k, v] of Object.entries(antes))
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
  });

  describe('as rotas', () => {
    it('são estas, cada uma com o que faz e quem pode', () => {
      const porRota = (a: { rota: string }, b: { rota: string }) => (a.rota < b.rota ? -1 : 1);
      const deVerdade = [...rotasDe([AgendaObrigacoesController])].map(([rota, papeis]) => ({ rota, quem: papeis.join(' e ') }));
      expect(deVerdade.sort(porRota)).toEqual(ROTAS.map(({ rota, quem }) => ({ rota, quem })).sort(porRota));
    });

    it('nenhum endereço fala em pagar, transmitir, declarar ou abrir mensagem do governo', () => {
      expect(ROTAS.filter((r) => PROMETE_DEMAIS.test(r.rota))).toEqual([]);
      // A régua enxerga o que procura.
      for (const r of ['/x/pagar', '/x/pagamento', '/x/transmitir', '/x/mensagens', '/x/caixa-postal']) expect([r, PROMETE_DEMAIS.test(r)]).toEqual([r, true]);
    });

    it('só na nuvem, com a sessão, o papel e a permissão "Financeiro" conferidos em todas', () => {
      expect(CLOUD_ONLY_MODULES).toContain('AgendaObrigacoesModule');
      expect(Reflect.getMetadata(CLOUD_ONLY, AgendaObrigacoesController)).toBe(true);
      expect(Reflect.getMetadata(GUARDS_METADATA, AgendaObrigacoesController)).toEqual([JwtAuthGuard, RolesGuard, PermissoesGuard]);
      expect(Reflect.getMetadata(ROLES_KEY, AgendaObrigacoesController)).toEqual(['presidente', 'gerente']);
      expect(Reflect.getMetadata(REQUIRE_PERM, AgendaObrigacoesController)).toEqual({ modulo: 'financeiro' });
      for (const nome of metodos) expect([nome, doMetodo(REQUIRE_PERM, nome), doMetodo(GUARDS_METADATA, nome)]).toEqual([nome, undefined, undefined]);
    });

    it('as que pedem o PIN são três, e param em dez por minuto', () => {
      const comFreio = metodos.filter((nome) => doMetodo('THROTTLER:LIMITdefault', nome) !== undefined).map((nome) => [nome, doMetodo('THROTTLER:LIMITdefault', nome), doMetodo('THROTTLER:TTLdefault', nome)]);
      expect(comFreio).toEqual([['mudarContador', 10, 60000], ['lancarGuia', 10, 60000], ['darBaixa', 10, 60000]]);
      expect(ROTAS.filter((r) => r.pin)).toHaveLength(3);
    });

    it('a baixa não recebe para quem mandar; lançar a guia não troca o valor nem o código; a pergunta não escolhe o número', () => {
      expect(campos(BaixaDto)).toEqual(['comprovanteRef', 'pagoEm', 'pin', 'valorCentavos', 'versao']);
      expect(campos(LancarGuiaDto)).toEqual(['contadorConfirmou', 'pin', 'versao']);
      expect(campos(PerguntarDto)).toEqual(['texto']);
      expect(campos(MandarPerguntaDto)).toEqual(['contato', 'texto']); // `contato` é a marca do que a pessoa viu; o número é o do cadastro
      expect(campos(GuiaDto)).toEqual(['documento', 'fotoRef', 'linhaDigitavel', 'mes', 'obrigacaoId', 'pixCopiaECola', 'quemRecebe', 'valorCentavos', 'vencimento']);
    });
  });

  describe('os arquivos', () => {
    it('quem paga e quem fala com o governo continua onde este teste procura', () => {
      expect([...QUEM_MOVE_DINHEIRO, ...QUEM_FALA_COM_O_GOVERNO].filter((a) => !existsSync(join(SRC, a)))).toEqual([]);
      const doEsocial = alcanca(join(SRC, 'modules/esocial/esocial.module.ts'));
      expect(doEsocial.has(join(SRC, 'modules/esocial/esocial-transporte.ts'))).toBe(true); // a régua enxerga
    });

    it('nada que a pasta carrega move dinheiro ou fala com o governo', () => {
      const alcancados = alcanca(join(__dirname, 'agenda-obrigacoes.module.ts'));
      expect(alcancados.size).toBeGreaterThan(80); // a varredura andou de verdade
      expect(NOSSOS.filter((a) => !alcancados.has(a)).map(curto)).toEqual([]); // e passou por todos os daqui
      const achados = [...QUEM_MOVE_DINHEIRO, ...QUEM_FALA_COM_O_GOVERNO].filter((a) => alcancados.has(join(SRC, a)));
      expect(achados.map((a) => alcancados.get(join(SRC, a)))).toEqual([]);
    });

    it('nenhum arquivo daqui fala com a rede; carrega quem fala só o que lê e guarda a guia (a mídia) e o que pergunta ao contador (o WhatsApp da loja)', () => {
      const falam = NOSSOS.filter((a) => FALA_COM_A_REDE.test(ler(a).texto)).map(curto);
      const carregam = NOSSOS.flatMap((a) => ler(a).imports.filter((b) => FALA_COM_A_REDE.test(ler(b).texto)).map((b) => `${curto(a)} → ${curto(b)}`));
      expect({ falam, carregam: carregam.sort() }).toEqual({
        falam: [],
        carregam: [
          'modules/agenda-obrigacoes/arquivo-da-agenda.ts → modules/midia/midia.service.ts',
          'modules/agenda-obrigacoes/arquivos-da-agenda.service.ts → modules/midia/midia.service.ts',
          'modules/agenda-obrigacoes/pergunta-ao-contador.service.ts → modules/whatsapp/whatsapp.service.ts',
        ],
      });
      // Da mídia, a agenda só guarda o arquivo; da IA, só pede a leitura; do WhatsApp da loja, só manda o texto da pergunta.
      const chamadas = (quem: string) => [...new Set(NOSSOS.flatMap((a) => [...ler(a).texto.matchAll(new RegExp(`this\\.${quem}\\??\\s*\\.\\s*(\\w+)`, 'g'))].map((m) => m[1])))].sort();
      expect([chamadas('midia'), chamadas('ia'), chamadas('whatsapp')]).toEqual([['uploadDocumento'], ['pedir', 'temAcesso'], ['enviar']]);
    });

    it('grava só nas tabelas da agenda, no cadastro do contador e, no pedido do gerente, um aviso; e não apaga nada', () => {
      const textos = NOSSOS.map((a) => ler(a).texto).join('\n');
      const gravadas = [...textos.matchAll(/\b(?:insert\s+into|update)\s+([a-z]\w+)/g)].map((m) => m[1]).filter((t) => t !== 'set' && t !== 'of');
      expect([...new Set(gravadas)].sort()).toEqual(['contador', 'mister_aviso', 'obrigacao', 'obrigacao_ajuste', 'obrigacao_evento', 'obrigacao_guia', 'obrigacao_mes', 'obrigacao_pergunta']);
      expect(NOSSOS.filter((a) => /insert\s+into\s+mister_aviso|update\s+mister_aviso/.test(ler(a).texto)).map(curto)).toEqual(['modules/agenda-obrigacoes/pedido-ao-presidente.service.ts']);
      expect(/\b(?:delete\s+from|truncate)\b/i.exec(textos)?.[0] ?? null).toBeNull();
    });

    it('a guia entra em Contas a pagar por uma porta só, e só a agenda a chama; do Financeiro, ela só lê as contas que se repetem', () => {
      expect(arquivosDe(join(SRC, 'modules')).filter((a) => /\.porAGuia\s*\(/.test(ler(a).texto)).map(curto)).toEqual(['modules/agenda-obrigacoes/guias.service.ts']);
      const chamadas = NOSSOS.flatMap((a) => [...ler(a).texto.matchAll(/\bfinanceiro\s*\.\s*(\w+)\s*\(/g)].map((m) => m[1]));
      expect([...new Set(chamadas)]).toEqual(['ocorrenciasRecorrentes']);
    });

    it('do Fiscal, ela só lê a conta "por dentro × por fora", num arquivo só, e não soma nada', () => {
      const chamadas = NOSSOS.flatMap((a) => [...ler(a).texto.matchAll(/this\.fiscal\s*\.\s*(\w+)/g)].map((m) => `${curto(a)}: ${m[1]}`));
      expect(chamadas).toEqual(['modules/agenda-obrigacoes/conta-da-janela.service.ts: ler']);
      expect(ler(join(__dirname, 'conta-da-janela.service.ts')).texto).not.toMatch(/montarAConta|partesDaVenda|reduce\(|Centavos\s*[+*/-]/);
    });
  });

  describe('o Mister', () => {
    const daArea = MAPA_DO_REGEM.filter((f) => /\/api\/v1\/agenda-obrigacoes(\/|$)/.test(f.rota));

    it('no mapa do Regem, a área é da tela: ele aponta o lugar e não faz nada por estas rotas', () => {
      expect(daArea.map((f) => f.rota.replace('/api/v1', '').replace(/\{(\w+)\}/g, ':$1')).sort()).toEqual(ROTAS.map((r) => r.rota).sort());
      expect(daArea.filter((f) => f.marca !== 'tela').map((f) => [f.rota, f.marca])).toEqual([['GET /api/v1/agenda-obrigacoes/pin', 'interna']]);
      expect(TAREFAS_ABERTAS.filter((t) => t.rota.includes('/agenda-obrigacoes'))).toEqual([]);
      // A frase que ele lê ao procurar também não promete pagar nem entregar declaração.
      expect(daArea.filter((f) => /\b(paga o|pagar o (das|fgts|inss)|fazer o pagamento|transferir|mandar o pix|transmitir|entregar a declaração)\b/i.test(f.frase))).toEqual([]);
    });

    it('desta área ele tem uma ferramenta, que só lê, e nenhuma ação; quem criar outra escreve aqui o que ela faz', () => {
      const DA_AREA = /obrigac|imposto|tribut|fgts|inss|^das(_|$)|_das$|_agenda$|(^|_)(guia|darf|dctf|defis)(_|$)|declarac|transmit|ecac|serpro|procurac|caixa_postal|mensagem_do_governo/;
      expect(['guia_do_das', 'das', 'candidatos_das_vagas', 'consultar_agenda', 'agenda_de_encomendas'].filter((n) => DA_AREA.test(n))).toEqual(['guia_do_das', 'das', 'consultar_agenda']);
      expect(FERRAMENTAS.length).toBeGreaterThan(40);
      expect(FERRAMENTAS.map((f) => String(f.name)).filter((n) => DA_AREA.test(n))).toEqual(['consultar_agenda']);
      expect(ehConsulta('consultar_agenda')).toBe(true);
      expect(ACOES_DO_MISTER.filter((a) => DA_AREA.test(a))).toEqual([]);
    });

    it('o que ele chama daqui: a consulta só lê; a conversa guarda a guia, lança depois do PIN e pergunta ao contador depois do toque', () => {
      const pasta = join(SRC, 'modules', 'mister');
      const chama = (arquivo: string) => [...new Set([...ler(join(pasta, arquivo)).texto.matchAll(/\bthis\.(base|caixa|guias|perguntas|ajustes|arquivos)\.(\w+)\(/g)].map((m) => `${m[1]}.${m[2]}`))].sort();
      expect(chama('mister-agenda-consulta.service.ts')).toEqual(['base.vista', 'caixa.caixa', 'caixa.decimoTerceiro', 'perguntas.preparar']);
      expect(chama('mister-agenda.service.ts')).toEqual([
        'ajustes.mudarAjustes', 'arquivos.ler', 'base.achar', 'base.vista', 'caixa.caixa', 'caixa.decimoTerceiro', 'guias.lancarComOPinConferido', 'guias.registrar', 'perguntas.mandar',
        'perguntas.preparar',
      ]);
      // Dos serviços daqui, só estes arquivos do Mister usam algum: o terceiro lê o que os avisos dizem.
      const usam = arquivosDe(pasta).filter((a) => /import \{[^}]*\b(\w+Service|BaseDaAgenda|GravacaoDaAgenda)\b[^}]*\} from '\.\.\/agenda-obrigacoes\//.test(ler(a).texto));
      expect(usam.map(curto).sort()).toEqual([
        'modules/mister/mister-agenda-consulta.service.ts', 'modules/mister/mister-agenda.service.ts', 'modules/mister/mister-avisos.service.ts',
      ]);
    });
  });

  describe('a chave de ligar', () => {
    it('desligada de fábrica; só o "1" liga, e nunca no servidor da loja', () => {
      for (const valor of [undefined, '', '0', 'true', 'sim', ' 1']) {
        if (valor !== undefined) process.env.AGENDA_OBRIGACOES = valor;
        expect([valor, agendaObrigacoesLigada()]).toEqual([valor, false]);
      }
      process.env.AGENDA_OBRIGACOES = '1';
      expect(agendaObrigacoesLigada()).toBe(true);
      process.env.EDGE_MODE = 'true';
      expect(agendaObrigacoesLigada()).toBe(false);
    });

    it('a chave é lida por uma função só', () => {
      const leem = [...arquivosDe(join(SRC, 'modules')), ...arquivosDe(join(SRC, 'common'))].filter((a) => /env\s*(\.\s*|\[\s*['"])AGENDA_OBRIGACOES/.test(ler(a).texto));
      expect(leem.map(curto)).toEqual(['common/agenda-obrigacoes.ts']);
    });

    it('desligada ou no servidor da loja, a lista diz que está desligada e toda outra porta recusa, antes de ler o pedido, o banco ou o PIN', async () => {
      // Sem banco nenhum por trás: quem passasse da chave quebraria com outro erro.
      const nada = null as any;
      const base = new BaseDaAgenda(nada, nada, nada);
      const leitura = new AgendaLeituraService(nada, base);
      const gravacao = new GravacaoDaAgenda(nada, base, leitura, nada);
      const porta: any = new AgendaObrigacoesController(
        leitura, new AgendaObrigacoesService(nada, base, gravacao, nada), new GuiasDaAgendaService(nada, base, gravacao, nada, nada),
        new ContadorDaAgendaService(nada, base, gravacao, nada), new CaixaDaAgendaService(nada, base, nada, nada), new ArquivosDaAgendaService(nada, base, nada),
        new ContaDaJanelaService(base, nada), new PerguntaAoContadorService(nada, base, gravacao, nada), new PedidoAoPresidenteService(base, gravacao, nada),
      );
      const paulo = { tenantId: 'empresa', colaboradorId: 'pessoa', categoria: 'presidente', nome: 'Paulo' };
      for (const env of [{}, { AGENDA_OBRIGACOES: '1', EDGE_MODE: 'true' }]) {
        Object.assign(process.env, env);
        expect(await porta.listar(paulo, null, { campo: 'de fora' })).toEqual({ ligada: false });
        for (const nome of metodos.filter((n) => n !== 'listar')) {
          const recusa = await (async () => porta[nome](paulo, null, {}, {}))().then(() => 'passou', (e) => [e?.getStatus?.(), e?.response?.code ?? String(e)]);
          expect([nome, recusa]).toEqual([nome, [409, 'AGENDA_DESLIGADA']]);
        }
      }
    });

    it('o contato do contador, fora daqui, só pede o PIN com a agenda ligada', () => {
      const recusa = (mudou: boolean) => {
        try {
          exigirContatoComPin(mudou);
          return 'passou';
        } catch (e: any) {
          return [e.getStatus(), e.getResponse().code];
        }
      };
      expect([recusa(true), recusa(false)]).toEqual(['passou', 'passou']);
      process.env.AGENDA_OBRIGACOES = '1';
      expect([recusa(true), recusa(false)]).toEqual([[409, 'CONTADOR_PEDE_PIN'], 'passou']);
      process.env.EDGE_MODE = 'true';
      expect(recusa(true)).toBe('passou');
    });
  });

  // O controlador de verdade, com os serviços trocados: prova o endereço, a ordem dos argumentos e que o corpo passa inteiro pelo mesmo
  // `ValidationPipe` do app (V100), com o campo a mais, para o serviço recusar dizendo qual.
  describe('por HTTP', () => {
    const LOJA = 'bbbbbbbb-0000-4000-8000-000000000001';
    const GUIA = 'cccccccc-0000-4000-8000-000000000001';
    const DAS = 'das.2026-12.empresa';
    const paulo = { tenantId: 'empresa', colaboradorId: 'pessoa', categoria: 'presidente', nome: 'Paulo' };
    const corpo = { versao: '1', campoAMais: 'x', valorCentavos: 1234, itens: [{ id: DAS, disse: 'confere', aMais: 1 }] };
    const chamadas: unknown[][] = [];
    const falso = (...nomes: string[]) => Object.fromEntries(nomes.map((n) => [n, (...args: unknown[]) => (chamadas.push([n, ...args]), { chegou: n })]));
    let app: INestApplication;
    let base = '';

    beforeAll(async () => {
      const entra: CanActivate = {
        canActivate: (ctx: ExecutionContext) => {
          ctx.switchToHttp().getRequest().user = { ...paulo };
          return true;
        },
      };
      @Controller('agenda-obrigacoes')
      class PortaDoTeste extends AgendaObrigacoesController {}
      Reflect.defineMetadata(GUARDS_METADATA, [entra], PortaDoTeste);
      @Module({
        controllers: [PortaDoTeste],
        providers: [
          { provide: AgendaLeituraService, useValue: falso('listar', 'abrir') },
          { provide: AgendaObrigacoesService, useValue: falso('paginaDoPin', 'informarFolha', 'darBaixa', 'desfazerBaixa', 'juntarRecibo', 'desfazerRecibo', 'perguntar') },
          { provide: GuiasDaAgendaService, useValue: falso('registrar', 'lancar', 'descartar') },
          { provide: ContadorDaAgendaService, useValue: falso('ajustes', 'mudarAjustes', 'mudarContador', 'responder', 'mes', 'mandei', 'conferir') },
          { provide: CaixaDaAgendaService, useValue: falso('decimoTerceiro', 'caixa') },
          { provide: ArquivosDaAgendaService, useValue: falso('paraATela', 'guardar') },
          { provide: ContaDaJanelaService, useValue: falso('ler') },
          { provide: PerguntaAoContadorService, useValue: falso('pelaTela') },
          { provide: PedidoAoPresidenteService, useValue: falso('avisar') },
        ],
      })
      class ModuloDoTeste {}
      app = await NestFactory.create(ModuloDoTeste, { logger: false });
      app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true })); // como no `main.ts`
      await app.listen(0, '127.0.0.1');
      base = `http://127.0.0.1:${(app.getHttpServer().address() as any).port}`;
    });
    afterAll(() => app?.close());

    // A rota como está na lista, o que vai no lugar de cada parâmetro, e o que o serviço recebe depois da pessoa.
    const CASOS: [string, string, unknown[]][] = [
      ['GET /agenda-obrigacoes', 'listar', [LOJA, { situacao: 'atrasada', campoAMais: 'x' }]],
      ['GET /agenda-obrigacoes/pin', 'paginaDoPin', []],
      ['GET /agenda-obrigacoes/decimo-terceiro', 'decimoTerceiro', [LOJA]],
      ['GET /agenda-obrigacoes/caixa', 'caixa', []],
      ['GET /agenda-obrigacoes/ajustes', 'ajustes', []],
      ['PUT /agenda-obrigacoes/ajustes', 'mudarAjustes', [corpo]],
      ['PUT /agenda-obrigacoes/contador', 'mudarContador', [corpo]],
      ['PUT /agenda-obrigacoes/perguntas', 'responder', [corpo]],
      ['GET /agenda-obrigacoes/mes/:mes', 'mes', ['2027-01']],
      ['POST /agenda-obrigacoes/mes/:mes/mandei', 'mandei', ['2027-01']],
      ['POST /agenda-obrigacoes/mes/:mes/conferir', 'conferir', ['2027-01', corpo]],
      ['POST /agenda-obrigacoes/guias/ler', 'paraATela', [LOJA, corpo, undefined]],
      ['POST /agenda-obrigacoes/arquivos', 'guardar', [undefined]],
      ['POST /agenda-obrigacoes/guias', 'registrar', [LOJA, corpo]],
      ['POST /agenda-obrigacoes/guias/:guiaId/lancar', 'lancar', [LOJA, GUIA, corpo]],
      ['POST /agenda-obrigacoes/guias/:guiaId/descartar', 'descartar', [LOJA, GUIA, corpo]],
      ['GET /agenda-obrigacoes/:id', 'abrir', [LOJA, DAS]],
      ['GET /agenda-obrigacoes/:id/conta', 'ler', [LOJA, DAS]],
      ['PUT /agenda-obrigacoes/:id/folha', 'informarFolha', [LOJA, DAS, corpo]],
      ['POST /agenda-obrigacoes/:id/baixa', 'darBaixa', [LOJA, DAS, corpo]],
      ['POST /agenda-obrigacoes/:id/desfazer-baixa', 'desfazerBaixa', [LOJA, DAS, corpo]],
      ['POST /agenda-obrigacoes/:id/recibo', 'juntarRecibo', [LOJA, DAS, corpo]],
      ['POST /agenda-obrigacoes/:id/desfazer-recibo', 'desfazerRecibo', [LOJA, DAS, corpo]],
      ['POST /agenda-obrigacoes/:id/perguntar', 'perguntar', [LOJA, DAS, corpo]],
      ['POST /agenda-obrigacoes/:id/mandar-pergunta', 'pelaTela', [LOJA, DAS, corpo]],
      ['POST /agenda-obrigacoes/:id/avisar-presidente', 'avisar', [LOJA, DAS]],
    ];

    it('a lista abaixo passa por todas as rotas', () => {
      expect(CASOS.map(([rota]) => rota).sort()).toEqual(ROTAS.map((r) => r.rota).sort());
    });

    it.each(CASOS)('%s chega em `%s`, com a loja do seletor, o endereço e o corpo inteiros', async (rota, metodo, args) => {
      chamadas.length = 0;
      const [verbo, caminho] = rota.split(' ');
      const endereco = caminho.replace(':mes', '2027-01').replace(':guiaId', GUIA).replace(':id', DAS);
      const r = await fetch(`${base}${endereco}${metodo === 'listar' ? '?situacao=atrasada&campoAMais=x' : ''}`, {
        method: verbo,
        headers: { 'x-unidade-id': LOJA, 'content-type': 'application/json' },
        body: verbo === 'GET' ? undefined : JSON.stringify(corpo),
      });
      expect([r.status, await r.json()]).toEqual([200, { chegou: metodo }]);
      expect(chamadas).toEqual([[metodo, paulo, ...args]]);
    });

    it('o arquivo chega inteiro, com o acento no nome e o campo que veio junto; acima de 8 MB, a recusa em português antes de o serviço ver', async () => {
      const mandar = async (caminho: string, tamanho: number) => {
        chamadas.length = 0;
        const f = new FormData();
        f.append('obrigacaoId', DAS);
        f.append('arquivo', new Blob([Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(tamanho - 9, 1)])], { type: 'application/pdf' }), 'guia de contribuição.pdf');
        const r = await fetch(`${base}/agenda-obrigacoes/${caminho}`, { method: 'POST', headers: { 'x-unidade-id': LOJA }, body: f });
        return [r.status, (await r.json()).code ?? null];
      };
      expect(await mandar('guias/ler', 300)).toEqual([200, null]);
      expect(chamadas).toEqual([['paraATela', paulo, LOJA, expect.objectContaining({ obrigacaoId: DAS }), expect.objectContaining({ originalname: 'guia de contribuição.pdf', size: 300 })]]);
      expect(await mandar('arquivos', 8 * 1024 * 1024)).toEqual([200, null]);
      expect(chamadas).toEqual([['guardar', paulo, expect.objectContaining({ size: 8 * 1024 * 1024 })]]);
      for (const caminho of ['guias/ler', 'arquivos']) expect([await mandar(caminho, 8 * 1024 * 1024 + 1), chamadas]).toEqual([[413, 'ARQUIVO_GRANDE'], []]);
    });
  });
});
