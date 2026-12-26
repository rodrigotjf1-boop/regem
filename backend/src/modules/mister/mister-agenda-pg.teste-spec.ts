import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../auth/auth-user';
import { montarAgenda, type EmpresaDaAgendaDeTeste } from '../agenda-obrigacoes/agenda-pg.teste-spec';
import type { Botao } from './mister-avisos-agenda';
import { situacoesDaAgenda } from './mister-avisos-agenda.leitura';
import { MisterAvisosConfigService } from './mister-avisos-config.service';
import { MisterAvisosService } from './mister-avisos.service';
import type { QuemTocou } from './mister-entrada.service';
import { MisterPropostasService } from './mister-propostas.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// SÓ PARA AS SPECS da agenda de impostos e obrigações no Mister, com Postgres (não roda sozinho: o jest pega só `.spec.ts`). A agenda, as
// contas a pagar, os avisos e as propostas são os serviços de verdade, por cima do montador da agenda; de mentira, só o WhatsApp (guarda o
// que sairia) e a IA. O relógio do Regem para no instante de cada caso; o do banco corre. Tudo aqui é inventado.

export { URL_PG } from '../contas-a-pagar/contas-pg.teste-spec';

const SO_O_RELOGIO: any[] = ['nextTick', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'queueMicrotask', 'hrtime', 'performance'];
const DO_MISTER = [
  '415_ia_por_empresa.sql', '417_mister_numero_e_entrada.sql', '418_mister_perguntas.sql', '419_mister_avisos.sql', '424_mister_avaliacao.sql', '428_mister_proposta.sql',
  '433_mister_proposta_link.sql', '440_mister_conversa_config.sql', '446_mister_aviso_valores.sql', '472_mister_regra.sql', '476_mister_sessao_pin.sql', '478_mister_padrao.sql',
  '484_mister_aparelho.sql', '507_mister_pin_falado.sql', '592_mister_diario.sql', '595_mister_para_voce.sql',
];
const AMBIENTE: Readonly<Record<string, string>> = { MISTER_AVISOS_LIGADOS: '1', MISTER_MIDIA: '1', JWT_SECRET: 'segredo-de-teste-da-agenda-no-mister' };

/** O que saiu no WhatsApp. */
export interface Dita { para: string; texto: string; botoes?: Botao[]; link?: { titulo: string; url: string }; proposta?: string; modelo?: string }
export const titulos = (d: { botoes?: readonly { titulo: string }[] } | undefined): string[] => (d?.botoes ?? []).map((b) => b.titulo);
/** O id do botão, como a mensagem o levou. */
export const botao = (d: { botoes?: readonly Botao[] } | undefined, titulo: string): string => {
  const achado = d?.botoes?.find((b) => b.titulo === titulo);
  if (!achado) throw new Error(`a mensagem não tem o botão "${titulo}": ${titulos(d).join(', ') || 'nenhum'}`);
  return achado.id;
};
/** Uma hora daquele dia em São Paulo. */
export const as = (dia: string, hora: string): Date => new Date(`${dia}T${hora}:00-03:00`);

/** A empresa da agenda com o Paulo (presidente) e os dois gerentes já ligados ao Mister. */
export type CasaDaAgenda = EmpresaDaAgendaDeTeste & { tel: Map<string, string> };

export function montarAgendaNoMister(nome: string) {
  const casa = montarAgenda(nome);
  const { db, q } = casa;
  const ditas: Dita[] = [];
  const whatsapp = { qr: false };
  const numero: any = {
    semJanela: async () => whatsapp.qr,
    ler: async () => ({ ligado: true, provedor: whatsapp.qr ? 'evolution' : 'oficial' }),
    enviar: async (para: string, m: Omit<Dita, 'para'>) => void ditas.push({ para, ...m }),
    enviarModelo: async (para: string, modelo: { nome?: string } | string, partes: string[]) =>
      void ditas.push({ para, texto: partes.join(' · '), modelo: typeof modelo === 'string' ? modelo : String(modelo?.nome ?? 'modelo') }),
  };
  const donos = new Map<string, (id: string, quem: QuemTocou) => Promise<boolean>>();
  const entrada: any = {
    registrarBotao: (prefixo: string, f: (id: string, quem: QuemTocou) => Promise<boolean>) => void donos.set(prefixo, f),
    registrarDocumento: () => undefined,
    registrarMidia: () => undefined,
    registrarToque: () => undefined,
    misterParado: async () => false,
  };
  const modulos: any = { ativo: async () => true };

  /** Só a parte da agenda na volta dos avisos: as outras fontes têm as specs delas. */
  class AvisosSoDaAgenda extends MisterAvisosService {
    override situacoes(soEmpresas?: string[], agora: Date = new Date()): ReturnType<MisterAvisosService['situacoes']> {
      return situacoesDaAgenda(db, casa.agenda.paraAvisar, soEmpresas, agora);
    }
  }
  const propostas = new MisterPropostasService(db, numero, entrada, undefined, casa.auditoria, modulos);
  // O construtor dos avisos tem 17 peças; a agenda é a última.
  const avisos: MisterAvisosService = new (AvisosSoDaAgenda as any)(
    db, new MisterAvisosConfigService(db, casa.auditoria), numero, modulos, undefined, undefined, entrada, propostas, ...Array(8).fill(undefined), casa.agenda.paraAvisar,
  );
  const antes: Record<string, string | undefined> = {};
  let telefones = 0;

  const relogio = (agora: Date): void => {
    jest.setSystemTime(agora);
    casa.agenda.base.relogio = agora;
  };

  return {
    ...casa, ditas, whatsapp, donos, numero, avisos, propostas, relogio,

    async subir(): Promise<void> {
      for (const k of [...Object.keys(AMBIENTE), 'APP_URL']) antes[k] = process.env[k];
      delete process.env.APP_URL;
      Object.assign(process.env, AMBIENTE);
      await casa.subir();
      await casa.aplicar(DO_MISTER);
      propostas.onModuleInit();
      jest.useFakeTimers({ doNotFake: SO_O_RELOGIO, now: casa.agenda.base.relogio });
    },

    async descer(): Promise<void> {
      jest.useRealTimers();
      for (const [k, v] of Object.entries(antes))
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      await casa.descer();
    },

    /** Uma empresa da agenda com as pessoas ligadas ao Mister, dentro das 24 horas do WhatsApp. */
    async casaDaAgenda(o: Parameters<typeof casa.empresaDaAgenda>[0] = {}): Promise<CasaDaAgenda> {
      const e = await casa.empresaDaAgenda(o);
      const tel = new Map<string, string>();
      for (const p of [e.paulo, e.gerson, ...(o.umaLojaSo ? [] : [e.greta])]) {
        const numeroDela = `55000${String(++telefones).padStart(8, '0')}`;
        // A última mensagem fica no futuro: o caso anda dias, e a janela de 24 horas não é o que se testa aqui.
        await q(`insert into mister_vinculo (tenant_id, colaborador_id, telefone, ligado_em, ultima_entrada_em) values ($1, $2, $3, now() - interval '1 minute', '2027-12-31')`, [e.t, p.colaboradorId, numeroDela]);
        tel.set(p.colaboradorId, numeroDela);
      }
      return { ...e, tel };
    },

    /** A volta dos avisos naquele instante, só nesta empresa: o que o Mister disse nela. */
    async volta(e: CasaDaAgenda, agora: Date): Promise<Dita[]> {
      relogio(agora);
      const de0 = ditas.length;
      await avisos.volta([e.t], agora);
      return ditas.slice(de0);
    },

    /** Os avisos da agenda desta empresa: os abertos ou, com `todos`, também os fechados. */
    avisosDe: (t: string, todos = false): Promise<any[]> =>
      q(
        `select tipo, chave, titulo, detalhe, situacao, dados, unidade_id::text as loja, entregas from mister_aviso
          where tenant_id = $1 and tipo like 'obrigacao_%' ${todos ? '' : `and situacao = 'aberto'`} order by aberto_em, tipo, chave`,
        [t],
      ),

    /** O pedido do gerente, como "Avisar o presidente" o grava. */
    pedido: async (e: CasaDaAgenda, quem: AuthUser, obrigacaoId: string, o: { nome: string; faixa: string; haDias?: number }): Promise<string> =>
      (
        await q(
          `insert into mister_aviso (id, tenant_id, unidade_id, tipo, chave, titulo, detalhe, dados, situacao, aberto_em, resolvido_em)
           values ($1, $2, $3, 'obrigacao_pedido', 'pediu:' || $4::text, 'Pedido', '', $5, 'resolvido', now() - make_interval(days => $6), now()) returning id::text as id`,
          [randomUUID(), e.t, quem === e.greta ? e.praia : e.centro, obrigacaoId, { obrigacaoId, nome: o.nome, quem: (quem as any).nome, faixa: o.faixa }, o.haDias ?? 0],
        )
      )[0].id,
  };
}
export type AgendaNoMister = ReturnType<typeof montarAgendaNoMister>;
