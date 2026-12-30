import { randomUUID } from 'node:crypto';
import { AgendaLeituraService } from '../agenda-obrigacoes/agenda-leitura.service';
import { ArquivosDaAgendaService } from '../agenda-obrigacoes/arquivos-da-agenda.service';
import { BaseDaAgenda } from '../agenda-obrigacoes/base-da-agenda.service';
import { GravacaoDaAgenda } from '../agenda-obrigacoes/gravacao-da-agenda.service';
import { GuiasDaAgendaService } from '../agenda-obrigacoes/guias.service';
import { contaDeConsumo } from '../contas-a-pagar/contas-pg.teste-spec';
import { GravacaoDasContas } from '../contas-a-pagar/gravacao-das-contas.service';
import { GuiaNasContasService } from '../contas-a-pagar/guia-nas-contas.service';
import { PinDasContasService } from '../contas-a-pagar/pin-das-contas.service';
import { QuemRecebeService } from '../contas-a-pagar/quem-recebe.service';
import { FinanceiroService } from '../financeiro/financeiro.service';
import { FornecedorService } from '../fornecedor/fornecedor.service';
import { RelatoriosService } from '../relatorios/relatorios.service';
import { VencimentoRegrasService } from '../vencimento-regras/vencimento-regras.service';
import { as, HOJE, montarPacote, type CasaDoPacote } from './pacote-banco.teste-spec';
import { PacoteGuiasService } from './pacote-guias.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// SÓ PARA AS SPECS das guias que voltam (não roda sozinho: o jest pega só `.spec.ts`). O pacote de dezembro já no escritório e, por cima, a agenda de impostos e Contas a
// pagar com os serviços de verdade. De mentira, só a IA que lê a guia e o lugar das fotos.

/** O que a agenda e Contas a pagar pedem além do que o pacote já trouxe. */
const DA_AGENDA = ['613_contas_a_pagar_conferencia.sql', '461_calendario_da_loja.sql', '492_mister_dado_informado.sql', '605_vencimento_regra_cidade.sql', '614_fiscal_conferencia.sql', '620_agenda_obrigacoes.sql'];
/** Do servidor da loja também, e por isso no banco de todas as specs. */
const DE_FORA = ['lancamento_caixa', 'titulo_financeiro', 'fornecedor', 'fiscal_config'];
export const CNPJ_DA_CASA = '12345678000195';

/** O que a IA teria lido num DAS de dezembro que bate com a agenda. */
export const UM_DAS = {
  especie: 'guia', tipo: 'das', mes: '2026-12', documento: '12.345.678/0001-95', quemRecebe: 'Receita Federal do Brasil', vencimento: '2027-01-20', valor: '14.862,35',
  linhaDigitavel: contaDeConsumo({ segmento: 5, empresa: '0328', centavos: 1_486_235 }).linhaDigitavel, pixCopiaECola: '',
};

export function montarComAgenda(nome: string, hoje = as(HOJE, '09:00')) {
  const p = montarPacote(nome, hoje, DA_AGENDA);
  const { db, q, auditoria } = p;
  /** O que a IA responde. A spec troca a resposta, e conta quantas vezes ela foi chamada. */
  const ia = {
    resposta: UM_DAS as object, falha: null as Error | null, acesso: true, chamadas: [] as { tenantId: string; pedido: any }[],
    temAcesso: async () => ia.acesso,
    pedir: async (tenantId: string, pedido: any) => {
      ia.chamadas.push({ tenantId, pedido });
      if (ia.falha) throw ia.falha;
      return { texto: JSON.stringify(ia.resposta), parou: 'end_turn', recusou: false };
    },
  };
  const guardados: { tenantId: string; url: string; bytes: Buffer }[] = [];
  const midia = {
    foraDoAr: false,
    uploadDocumento: async (tenantId: string, bytes: Buffer) => {
      if (midia.foraDoAr) throw new Error('o lugar das fotos não respondeu');
      const url = `https://midia.exemplo.com/regem/${tenantId}/${randomUUID()}.pdf`;
      guardados.push({ tenantId, url, bytes });
      return { url };
    },
    remover: async (url: string) => {
      const i = guardados.findIndex((g) => g.url === url);
      if (i >= 0) guardados.splice(i, 1);
      return i >= 0;
    },
  };
  const financeiro = new FinanceiroService(db, auditoria, {} as any);
  const regras = new VencimentoRegrasService(db);
  const quemRecebe = new QuemRecebeService(db, regras);
  const contas = new GravacaoDasContas(db, quemRecebe, financeiro, new FornecedorService(db), auditoria);
  const base = new BaseDaAgenda(db, regras, new RelatoriosService(db, {} as any));
  const leitura = new AgendaLeituraService(db, base);
  const gravacao = new GravacaoDaAgenda(db, base, leitura, auditoria);
  const daAgenda = new GuiasDaAgendaService(db, base, gravacao, new PinDasContasService(db, auditoria), new GuiaNasContasService(quemRecebe, contas, financeiro, auditoria));
  const arquivosDaAgenda = new ArquivosDaAgendaService(db, base, midia as any, ia as any);
  const guias = new PacoteGuiasService(db, arquivosDaAgenda, daAgenda, midia as any, auditoria);
  const CHAVES = { AGENDA_OBRIGACOES: '1', CONTAS_CONFERIDAS: '1' };
  const antes = Object.fromEntries(Object.keys(CHAVES).map((k) => [k, process.env[k]]));
  const empresas: string[] = [];

  /** A empresa do Simples em São Paulo, com a agenda começada: é o que ela pede para saber qual é o DAS de dezembro. */
  const naAgenda = async (casa: CasaDoPacote): Promise<void> => {
    empresas.push(casa.t);
    await casa.por('fiscal_config', { unidade_id: casa.centro, ativo: true, ambiente: '1', crt: 1, cnpj: CNPJ_DA_CASA, uf: 'SP', municipio: 'São Paulo', codigo_municipio: 3550308 });
    await q(`insert into obrigacao_ajuste (tenant_id, comecou_em) values ($1, '2026-11-01')`, [casa.t]);
  };

  return {
    ...p, ia, guardados, midia, guias, arquivosDaAgenda, agenda: { base, leitura, gravacao, guias: daAgenda }, naAgenda,
    subir: async (): Promise<void> => {
      Object.assign(process.env, CHAVES);
      await p.subir();
    },
    descer: async (): Promise<void> => {
      for (const [k, v] of Object.entries(antes))
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      if (empresas.length) for (const tabela of DE_FORA) await q(`delete from ${tabela} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => undefined);
      await p.descer();
    },
  };
}
