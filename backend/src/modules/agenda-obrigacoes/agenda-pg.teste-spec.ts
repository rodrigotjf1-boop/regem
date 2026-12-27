import { randomUUID } from 'node:crypto';
import { crc16Pix } from '../../common/boleto';
import { montarContas, type EmpresaDeTeste } from '../contas-a-pagar/contas-pg.teste-spec';
import { GuiaNasContasService } from '../contas-a-pagar/guia-nas-contas.service';
import { FiscalConferenciaDentroForaService } from '../fiscal-conferencia/fiscal-conferencia-dentro-fora.service';
import { RelatoriosService } from '../relatorios/relatorios.service';
import { VencimentoRegrasService } from '../vencimento-regras/vencimento-regras.service';
import { AgendaLeituraService } from './agenda-leitura.service';
import { AgendaObrigacoesService } from './agenda-obrigacoes.service';
import { AgendaParaAvisarService } from './agenda-para-avisar.service';
import { ArquivosDaAgendaService } from './arquivos-da-agenda.service';
import { BaseDaAgenda } from './base-da-agenda.service';
import { CaixaDaAgendaService } from './caixa-da-agenda.service';
import { ContaDaJanelaService } from './conta-da-janela.service';
import { ContadorDaAgendaService } from './contador-da-agenda.service';
import { GravacaoDaAgenda } from './gravacao-da-agenda.service';
import { GuiasDaAgendaService } from './guias.service';
import { PedidoAoPresidenteService } from './pedido-ao-presidente.service';
import { PerguntaAoContadorService } from './pergunta-ao-contador.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// SÓ PARA AS SPECS da agenda de impostos e obrigações (não roda sozinho: o jest pega só `.spec.ts`). A montagem é a de Contas a pagar, com as
// tabelas que a agenda lê e grava por cima, no mesmo schema de teste. Tudo aqui é inventado.

/** O texto do QR Code de uma cobrança: no lugar da chave solta, o endereço dela. */
export function pixDeCobranca(endereco: string, centavos: number, nome = 'RECEITA FEDERAL'): string {
  const c = (id: string, v: string): string => `${id}${String(v.length).padStart(2, '0')}${v}`;
  const conta = c('26', c('00', 'br.gov.bcb.pix') + c('25', endereco));
  const corpo = `${c('00', '01')}${conta}${c('52', '0000')}${c('53', '986')}${c('54', (centavos / 100).toFixed(2))}${c('58', 'BR')}${c('59', nome)}${c('60', 'BRASILIA')}6304`;
  return `${corpo}${crc16Pix(corpo)}`;
}

/** "Hoje" é o do protótipo: quarta, 23/12/2026, de manhã. */
export const HOJE = '2026-12-23';
/** O CNPJ de exemplo da casa, e a filial dele. */
export const CNPJ = '12345678000195';
export const FILIAL = '12345678000276';
const SAO_PAULO = 3550308;

const DA_AGENDA = [
  '461_calendario_da_loja.sql', '492_mister_dado_informado.sql', '389_vagas_e_candidatos.sql', '580_pre_entrevista.sql', '581_vaga_clt.sql', '576_colaborador_dados_pessoais.sql',
  '583_admissao.sql', '602_vencimentos.sql', '605_vencimento_regra_cidade.sql', '614_fiscal_conferencia.sql', '620_agenda_obrigacoes.sql',
];
/** Do banco de teste, que é de todas as specs: saem antes das lojas e das pessoas. */
const DE_FORA_DO_SCHEMA = ['comanda', 'contador', 'fiscal_config'];

export class BaseComRelogio extends BaseDaAgenda {
  relogio = new Date(`${HOJE}T13:00:00Z`);
  agora(): Date {
    return this.relogio;
  }
}

/** O WhatsApp da loja nas specs: guarda o que sairia ou, com `recusa`, recusa como o de verdade recusaria. */
export class WhatsappDeTeste {
  readonly mandadas: { tenantId: string; numero: string; texto: string }[] = [];
  recusa: Error | null = null;
  async enviar(tenantId: string, numero: string, texto: string): Promise<{ ok: true; id: null }> {
    if (this.recusa) throw this.recusa;
    this.mandadas.push({ tenantId, numero, texto });
    return { ok: true, id: null };
  }
}

export type EmpresaDaAgendaDeTeste = EmpresaDeTeste & { contador: string };

/** `ia`: a leitura da guia. Sem ela, a agenda responde que não consegue ler agora. */
export function montarAgenda(nome: string, o: { conexoes?: number; ia?: any } = {}) {
  const contas = montarContas(nome, o);
  const { db, q } = contas;
  const regras = new VencimentoRegrasService(db);
  const relatorios = new RelatoriosService(db, {} as any);
  const base = new BaseComRelogio(db, regras, relatorios);
  const leitura = new AgendaLeituraService(db, base);
  const gravacao = new GravacaoDaAgenda(db, base, leitura, contas.auditoria);
  const obrigacoes = new AgendaObrigacoesService(db, base, gravacao, contas.pin);
  const nasContas = new GuiaNasContasService(contas.quemRecebe, contas.gravacao, contas.financeiro, contas.auditoria);
  const guias = new GuiasDaAgendaService(db, base, gravacao, contas.pin, nasContas);
  const contador = new ContadorDaAgendaService(db, base, gravacao, contas.pin);
  const caixa = new CaixaDaAgendaService(db, base, contas.financeiro, contas.aviso);
  const paraAvisar = new AgendaParaAvisarService(db, base, caixa);
  const fiscal = new FiscalConferenciaDentroForaService(db, relatorios);
  const conta = new ContaDaJanelaService(base, fiscal);
  const whatsapp = new WhatsappDeTeste();
  const perguntas = new PerguntaAoContadorService(db, base, gravacao, whatsapp as any);
  const pedidos = new PedidoAoPresidenteService(base, gravacao, contas.aviso);
  /** O arquivo guardado, com o endereço que a mídia da empresa devolve. */
  const guardados: { tenantId: string; url: string; bytes: Buffer }[] = [];
  const midia = {
    uploadDocumento: async (tenantId: string, bytes: Buffer) => {
      const url = `https://midia.exemplo.com/regem/${tenantId}/${randomUUID()}.${bytes.subarray(0, 4).toString('latin1') === '%PDF' ? 'pdf' : 'jpg'}`;
      guardados.push({ tenantId, url, bytes });
      return { url };
    },
    remover: async (url: string) => {
      const i = guardados.findIndex((g) => g.url === url);
      if (i >= 0) guardados.splice(i, 1);
      return i >= 0;
    },
  } as any;
  const arquivos = new ArquivosDaAgendaService(db, base, midia, o.ia);
  const antes = process.env.AGENDA_OBRIGACOES;
  const empresas: string[] = [];

  return {
    ...contas,
    agenda: { base, leitura, gravacao, obrigacoes, guias, contador, caixa, conta, fiscal, paraAvisar, perguntas, pedidos, arquivos, midia },
    whatsapp,
    guardados,

    async subir(): Promise<void> {
      await contas.subir();
      process.env.AGENDA_OBRIGACOES = '1';
      await contas.aplicar(DA_AGENDA);
      // Na carga, a regra da taxa de São Paulo espera a conferência da DMS: aqui, ela já foi feita.
      await q(`update vencimento_regra set conferida_em = '2026-12-14' where tipo = 'taxa_prefeitura' and uf = 'SP'`);
    },

    async descer(): Promise<void> {
      if (antes === undefined) delete process.env.AGENDA_OBRIGACOES;
      else process.env.AGENDA_OBRIGACOES = antes;
      if (empresas.length) for (const tabela of DE_FORA_DO_SCHEMA) await q(`delete from ${tabela} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => {});
      await contas.descer();
    },

    /**
     * Uma empresa do Simples em São Paulo, com duas lojas do mesmo CNPJ, um gerente de carteira assinada em cada uma e o contador. A agenda
     * dela começou em 01/12/2026 (`comecouEm: null`: ninguém abriu ainda). `crt: null` é a empresa sem a configuração fiscal.
     */
    async empresaDaAgenda(e: { umaLojaSo?: boolean; crt?: number | null; comecouEm?: string | null; semContador?: boolean } = {}): Promise<EmpresaDaAgendaDeTeste> {
      const nova = await contas.novaEmpresa({ umaLojaSo: e.umaLojaSo });
      empresas.push(nova.t);
      const comConfiguracao = e.crt === null ? [] : e.umaLojaSo ? [[nova.centro, CNPJ]] : [[nova.centro, CNPJ], [nova.praia, FILIAL]];
      for (const [loja, cnpj] of comConfiguracao)
        await q(
          `insert into fiscal_config (tenant_id, unidade_id, ativo, ambiente, crt, cnpj, uf, municipio, codigo_municipio) values ($1, $2, true, '1', $3, $4, 'SP', 'São Paulo', $5)`,
          [nova.t, loja, e.crt ?? 1, cnpj, SAO_PAULO],
        );
      const comecouEm = e.comecouEm === undefined ? '2026-12-01' : e.comecouEm;
      if (comecouEm) await q(`insert into obrigacao_ajuste (tenant_id, comecou_em) values ($1, $2)`, [nova.t, comecouEm]);
      const [c] = e.semContador ? [{ id: '' }] : await q(`insert into contador (tenant_id, nome, whatsapp) values ($1, 'Contábil de Teste', '11900000000') returning id::text as id`, [nova.t]);
      return { ...nova, contador: c.id };
    },

    /** A alíquota do Simples no mês do teste, que é o que falta para a conta "por dentro × por fora". */
    aliquota: (t: string, competencia = HOJE.slice(0, 7)) =>
      q(`update fiscal_config set ibscbs_aliquota = $2 where tenant_id = $1`, [
        t, { competencia, origem: 'pgdas', rbt12: '1440000.00', faixa: 4, efetiva: '9.1375', pIBSSN: '0.0155', pCBSSN: '1.4008', motivo: null },
      ]),

    /** Uma venda de balcão, fechada ao meio-dia. */
    venda: (e: EmpresaDeTeste, loja: string, dia: string, reais: number) =>
      q(`insert into comanda (tenant_id, unidade_id, status, total, fechada_em) values ($1, $2, 'fechada', $3, $4)`, [e.t, loja, reais, `${dia}T15:00:00Z`]),

    /** O que aconteceu na agenda da empresa, na ordem. A que nasceu com `comecouEm` não tem o "comecou". */
    eventos: async (t: string): Promise<string[]> => (await q(`select acao from obrigacao_evento where tenant_id = $1 order by criado_em, id`, [t])).map((l) => l.acao),

    /** A trava da empresa: com ela na mão do teste, as gravações da agenda chegam e ficam esperando juntas (`juntos`). */
    vez: (t: string): [string, unknown[]] => [`select pg_advisory_xact_lock(hashtextextended($1, 0))`, [`agenda-obrigacoes:${t}`]],
  };
}
