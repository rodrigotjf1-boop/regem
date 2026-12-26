import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../auth/auth-user';
import { montarAgenda, type EmpresaDaAgendaDeTeste } from '../agenda-obrigacoes/agenda-pg.teste-spec';
import { MisterAgendaConsultaService } from './mister-agenda-consulta.service';
import { MisterAgendaService } from './mister-agenda.service';
import type { Botao } from './mister-avisos-agenda';
import { situacoesDaAgenda } from './mister-avisos-agenda.leitura';
import { MisterAvisosConfigService } from './mister-avisos-config.service';
import { MisterAvisosService } from './mister-avisos.service';
import { MisterConversaConfigService } from './mister-conversa-config.service';
import { MisterDocumentosService } from './mister-documentos.service';
import type { MidiaDoMister, QuemMandou, QuemTocou, ResultadoDaMidia } from './mister-entrada.service';
import { MisterFerramentasService } from './mister-ferramentas.service';
import { MisterMidiaService } from './mister-midia.service';
import { MisterPropostasService } from './mister-propostas.service';
import { MisterVigiaService } from './mister-vigia.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// SÓ PARA AS SPECS da agenda de impostos e obrigações no Mister, com Postgres (não roda sozinho: o jest pega só `.spec.ts`). A agenda, as
// contas a pagar, os avisos e as propostas são os serviços de verdade, por cima do montador da agenda; de mentira, só o WhatsApp (guarda o
// que sairia) e a IA. O relógio do Regem para no instante de cada caso; o do banco corre. Tudo aqui é inventado.

export { URL_PG } from '../contas-a-pagar/contas-pg.teste-spec';

const SO_O_RELOGIO: any[] = ['nextTick', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'queueMicrotask', 'hrtime', 'performance'];
const DO_MISTER = [
  '415_ia_por_empresa.sql', '417_mister_numero_e_entrada.sql', '418_mister_perguntas.sql', '419_mister_avisos.sql', '424_mister_avaliacao.sql', '428_mister_proposta.sql',
  '433_mister_proposta_link.sql', '440_mister_conversa_config.sql', '446_mister_aviso_valores.sql', '447_mister_jeito.sql', '452_mister_vigia.sql', '472_mister_regra.sql', '476_mister_sessao_pin.sql', '478_mister_padrao.sql',
  '484_mister_aparelho.sql', '507_mister_pin_falado.sql', '592_mister_diario.sql', '595_mister_para_voce.sql',
];
const AMBIENTE: Readonly<Record<string, string>> = { MISTER_AVISOS_LIGADOS: '1', MISTER_MIDIA: '1', MISTER_DOCUMENTOS: '1', JWT_SECRET: 'segredo-de-teste-da-agenda-no-mister' };
/** Um PDF de uma página, com o bastante para passar pelos bytes. */
export const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
/** A leitura geral que a conversa faz de toda foto, no formato pedido à IA. */
const visto = (tipo: string): string => `RESUMO: um papel com valores\nTIPO: ${tipo}\nDESCRICAO: Papel com um valor e uma data.`;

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
  /** O que a IA responde: a leitura geral da foto, os campos da guia e o papel que os documentos leem. `espera`: o que corre antes de ela responder. */
  const ia = { geral: visto('guia'), guia: {} as object, documento: {} as object, espera: null as (() => Promise<void>) | null, passos: [] as string[], pedidos: [] as any[] };
  const iaDaEmpresa: any = {
    temAcesso: async () => true,
    pedir: async (_tenant: string, p: any) => {
      const passo = p.formato?.properties?.especie ? 'guia' : String(p.recurso).includes('documento') ? 'documento' : 'geral';
      ia.passos.push(passo);
      ia.pedidos.push(p);
      await ia.espera?.();
      return { texto: passo === 'geral' ? ia.geral : JSON.stringify(ia[passo]), parou: 'end_turn', recusou: false };
    },
  };
  const casa = montarAgenda(nome, { ia: iaDaEmpresa });
  const { db, q } = casa;
  const ditas: Dita[] = [];
  /** A forma da conexão do Mister: `qr` é a que não tem botões. */
  const conexao = { qr: false };
  const midias = new Map<string, Buffer>();
  const numero: any = {
    semJanela: async () => conexao.qr,
    ler: async () => ({ ligado: true, provedor: conexao.qr ? 'evolution' : 'oficial' }),
    baixarMidia: async (id: string) => (midias.has(id) ? { buffer: midias.get(id), mime: 'application/pdf' } : null),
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
  // O construtor dos avisos tem 18 peças; a agenda é a última.
  const avisos: MisterAvisosService = new (AvisosSoDaAgenda as any)(
    db, new MisterAvisosConfigService(db, casa.auditoria), numero, modulos, undefined, undefined, entrada, propostas, ...Array(9).fill(undefined), casa.agenda.paraAvisar,
  );
  const { agenda } = casa;
  const ferramentas: MisterFerramentasService = new (MisterFerramentasService as any)(db, modulos, ...Array(9).fill({}));
  const conversa = new MisterConversaConfigService(db, casa.auditoria);
  const vigia = new MisterVigiaService(db, numero, modulos, conversa);
  const comDocumentos: any = { daEmpresa: async () => ({ documentosLigado: true, documentosModo: 'perguntar' }) };
  const documentos = new MisterDocumentosService(db, numero, iaDaEmpresa, casa.financeiro, comDocumentos, entrada, casa.auditoria, undefined, undefined, propostas, undefined, casa.peloMister);
  const daAgenda = new MisterAgendaService(
    db, ferramentas, propostas, entrada, documentos, numero, vigia, casa.pin, agenda.midia, agenda.base, agenda.arquivos, agenda.guias, agenda.perguntas, agenda.caixa, agenda.contador,
  );
  const daConsulta = new MisterAgendaConsultaService(ferramentas, numero, agenda.base, agenda.caixa, agenda.perguntas);
  const semOGraph: any = { ligacaoParaFoto: async () => ({}), analisar: async () => null };
  const midia = new MisterMidiaService(numero, iaDaEmpresa, entrada, semOGraph, undefined, undefined, undefined, undefined, daAgenda);
  const antes: Record<string, string | undefined> = {};
  let telefones = 0;
  let mandadas = 0;
  /** O que o Mister disse enquanto `fazer` corria. */
  const dizendo = async <R>(fazer: () => Promise<R>): Promise<{ fez: R; ditas: Dita[] }> => {
    const de0 = ditas.length;
    const fez = await fazer();
    return { fez, ditas: ditas.slice(de0) };
  };
  type ComoMandou = { legenda?: string; encaminhada?: boolean; arquivo?: Buffer };
  const aMidia = (o: ComoMandou): MidiaDoMister => {
    const id = `midia-${++mandadas}`;
    midias.set(id, o.arquivo ?? PDF);
    return { tipo: 'documento', id, mime: 'application/pdf', legenda: o.legenda ?? null, encaminhada: o.encaminhada === true };
  };
  const quemMandou = (e: CasaDaAgenda, p: AuthUser): QuemMandou =>
    ({ telefone: e.tel.get(p.colaboradorId)!, tenantId: e.t, colaboradorId: p.colaboradorId, unidadeId: p.unidadeId ?? null, nivel: p.categoria as any, nome: (p as any).nome });
  const codigoDe = (d: Dita): string => /\/m\/([A-Za-z0-9_-]{32})$/.exec(d.link?.url ?? '')?.[1] ?? '';

  const relogio = (agora: Date): void => {
    jest.setSystemTime(agora);
    casa.agenda.base.relogio = agora;
  };
  /** Liga a pessoa ao Mister, num telefone só dela. A última mensagem fica no futuro: o caso anda dias, e a janela de 24 horas não é o que se testa aqui. */
  const ligar = async (t: string, p: AuthUser): Promise<string> => {
    const telefone = `55000${String(++telefones).padStart(8, '0')}`;
    await q(`insert into mister_vinculo (tenant_id, colaborador_id, telefone, ligado_em, ultima_entrada_em) values ($1, $2, $3, now() - interval '1 minute', '2027-12-31')`, [t, p.colaboradorId, telefone]);
    return telefone;
  };

  return {
    ...casa, ditas, conexao, donos, numero, avisos, propostas, relogio, ia, visto, ferramentas, documentos, daAgenda, midia,

    /** Mais uma pessoa da empresa com o Mister. */
    ligar: async (e: CasaDaAgenda, p: AuthUser): Promise<void> => void e.tel.set(p.colaboradorId, await ligar(e.t, p)),
    /** A pessoa manda a guia pelo WhatsApp, pelo caminho inteiro da foto. O que ficou para os documentos vai a eles, como a entrada faz. */
    manda: (e: CasaDaAgenda, p: AuthUser, o: ComoMandou = {}): Promise<{ fez: ResultadoDaMidia; ditas: Dita[] }> => {
      const m = aMidia(o);
      return dizendo(async () => {
        const fez = await midia.olhar(quemMandou(e, p), m, `wamid.${m.id}`);
        if (typeof fez === 'object' && (!fez || fez.documento)) await documentos.receber(quemMandou(e, p), m, `wamid.${m.id}`);
        return fez;
      });
    },
    /** O mesmo papel pelo caminho dos documentos, que é o de quem não tem o DMS Graph. */
    mandaPelosDocumentos: (e: CasaDaAgenda, p: AuthUser, o: ComoMandou = {}) => {
      const m = aMidia(o);
      return dizendo(() => documentos.receber(quemMandou(e, p), m, `wamid.${m.id}`));
    },
    /** O toque num botão. `em`: as empresas em que este telefone está ligado; `tela`: pelo "Para você". */
    toca: (e: CasaDaAgenda, p: AuthUser, id: string, o: { em?: { t: string; p: AuthUser }[]; tela?: boolean } = {}) =>
      dizendo(async () => {
        const dono = [...donos.entries()].find(([prefixo]) => id.startsWith(prefixo))?.[1];
        const vinculos = (o.em ?? [{ t: e.t, p }]).map((x) => ({ tenantId: x.t, colaboradorId: x.p.colaboradorId, unidadeId: x.p.unidadeId ?? null, nivel: x.p.categoria as any, empresa: 'Empresa de teste' }));
        return (await dono?.(id, { telefone: e.tel.get(p.colaboradorId)!, vinculos, wamid: o.tela ? null : `wamid.toque-${++mandadas}` })) ?? false;
      }),
    /** A página do PIN: o que ela mostra e, com o PIN, o que o Mister disse depois. */
    pagina: (pedido: Dita) => propostas.verPeloLink(codigoDe(pedido)),
    async digitaOPin(pedido: Dita, pin: string): Promise<{ situacao: string; texto: string }> {
      const de0 = ditas.length;
      const vista: any = await propostas.autorizarPeloLink(codigoDe(pedido), pin);
      if (vista.erro) return { situacao: 'recusado', texto: vista.erro };
      for (let i = 0; i < 400; i++) {
        const dita = ditas.slice(de0).find((d) => /Feito às|Não deu:/.test(d.texto));
        const [l] = await q(`select situacao from mister_proposta where id = $1`, [pedido.proposta]);
        if (dita && ['feita', 'nao_deu'].includes(l.situacao)) return { situacao: l.situacao, texto: dita.texto };
        await new Promise((ok) => setTimeout(ok, 25));
      }
      throw new Error('o desfecho do pedido não saiu');
    },
    propostasDe: (t: string): Promise<any[]> =>
      q(`select procedimento, nivel, situacao, unidade_id::text as loja, parametros from mister_proposta where tenant_id = $1 order by criada_em, id`, [t]),

    async subir(): Promise<void> {
      for (const k of [...Object.keys(AMBIENTE), 'APP_URL']) antes[k] = process.env[k];
      delete process.env.APP_URL;
      Object.assign(process.env, AMBIENTE);
      await casa.subir();
      await casa.aplicar(DO_MISTER);
      for (const s of [propostas, documentos, daAgenda, daConsulta]) s.onModuleInit();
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
      for (const p of [e.paulo, e.gerson, ...(o.umaLojaSo ? [] : [e.greta])]) tel.set(p.colaboradorId, await ligar(e.t, p));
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
