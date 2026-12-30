import 'reflect-metadata';
import { randomInt, randomUUID } from 'node:crypto';
import { ModuleRef } from '@nestjs/core';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { as, HOJE, montarPacote, type CasaDoPacote } from '../pacote-contador/pacote-banco.teste-spec';
import { cenasDoPacote, OS_DOIS } from '../pacote-contador/pacote-cena.teste-spec';
import { PacoteGuiasService } from '../pacote-contador/pacote-guias.service';
import { PacoteParaAvisarService } from '../pacote-contador/pacote-para-avisar.service';
import { PacotePeloMisterService } from '../pacote-contador/pacote-pelo-mister.service';
import type { Cuida } from '../pacote-contador/pacote.partes';
import { AfastamentoService } from '../ponto/afastamento.service';
import { PontoService } from '../ponto/ponto.service';
import type { Dita } from './banco-dos-prazos-no-mister.teste-spec';
import { botaoDe, codigoDe } from './conversa-dos-prazos-no-mister.teste-spec';
import { MisterAcoesService } from './mister-acoes.service';
import type { NivelDoMister } from './mister-agente.regras';
import { MisterAvisosConfigService } from './mister-avisos-config.service';
import { MisterAvisosService } from './mister-avisos.service';
import type { QuemTocou } from './mister-entrada.service';
import { MisterFerramentasService, type EscopoDoMister } from './mister-ferramentas.service';
import { MisterNumeroService } from './mister-numero.service';
import { MisterPacoteAvisosService } from './mister-pacote-avisos.service';
import { MisterPacoteToquesService } from './mister-pacote-toques.service';
import { MisterPacoteService } from './mister-pacote.service';
import { MisterPreferenciaService } from './mister-preferencia.service';
import { MisterPropostasService } from './mister-propostas.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// SÓ PARA A SPEC do pacote do contador no Mister (não roda sozinho). O dezembro das specs do pacote, com as tabelas do Mister por cima e os serviços de verdade dos dois
// lados. De mentira, só o WhatsApp (guarda o que sairia), o e-mail do escritório e o relógio do JavaScript.

/** Só da nuvem, além das do pacote. */
const DO_MISTER = [
  '342_robo_pausa_e_config', '418_mister_perguntas', '424_mister_avaliacao', '440_mister_conversa_config', '446_mister_aviso_valores', '472_mister_regra', '476_mister_sessao_pin',
  '478_mister_padrao', '484_mister_aparelho', '492_mister_dado_informado', '507_mister_pin_falado', '589_turno_oferecido', '590_convocacao', '592_mister_diario', '595_mister_para_voce',
  '607_uniforme_da_loja',
].map((m) => `${m}.sql`);

/** O gerente que mexe no ponto pela tela: as duas permissões que a rota do afastamento exige. */
export const DO_PONTO = { ponto_gerencial: true, ponto: { ver: true, editar: true } };

/** Uma instância com cada peça no lugar do tipo dela: o construtor do Mister é longo, e contar posições quebra a cada frente. */
function comAsPecas<T>(Classe: abstract new (...a: any[]) => T, db: unknown, pecas: Map<unknown, unknown>, semPeca?: unknown): T {
  const tipos = Reflect.getMetadata('design:paramtypes', Classe) as unknown[];
  return new (Classe as any)(...tipos.map((tipo, i) => (i === 0 ? db : (pecas.get(tipo) ?? semPeca))));
}

export function montarMisterDoPacote(nome: string) {
  const p = montarPacote(nome, as(HOJE, '09:00'), DO_MISTER);
  const { db, q, auditoria } = p;
  const cenas = cenasDoPacote(p);

  // ── O lado do pacote ──
  /** Aqui ninguém abre nem confere a guia: a agenda de impostos e a leitura ficam na spec delas. */
  const guias = new PacoteGuiasService(db, {} as any, {} as any, {} as any, auditoria);
  const paraAvisar = new PacoteParaAvisarService(db, p.mes, p.pessoas, p.recados, guias);
  const pelaConversa = new PacotePeloMisterService(db, p.mes, p.envio, p.correcao, p.loja, guias);
  const ponto = new PontoService(db, auditoria, {} as any, {} as any, {} as any, {} as any);
  const naTela = new Map<unknown, unknown>([[PacoteParaAvisarService, paraAvisar], [PacotePeloMisterService, pelaConversa], [AfastamentoService, new AfastamentoService(db, ponto, auditoria)]]);
  const moduleRef: any = {
    get: (peca: unknown) => {
      const dele = naTela.get(peca);
      if (!dele) throw new Error('fora do teste');
      return dele;
    },
  };

  // ── O WhatsApp ──
  const ditas: Dita[] = [];
  const quemE = new Map<string, string>();
  const telefones = new Map<string, string>();
  const disse = (para: string, m: Omit<Dita, 'quem'>): void => void ditas.push({ quem: quemE.get(para) ?? para, ...m });
  const numero: any = {
    semJanela: async () => false,
    ler: async () => ({ ligado: true, provedor: 'oficial' }),
    enviar: async (para: string, m: Omit<Dita, 'quem'>) => disse(para, m),
    enviarModelo: async (para: string, modelo: any, partes: string[]) => disse(para, { texto: partes.join(' · '), modelo: modelo.nome }),
  };
  const donos = new Map<string, (id: string, quem: QuemTocou) => Promise<boolean>>();
  const entrada: any = {
    registrarBotao: (prefixo: string, f: (id: string, quem: QuemTocou) => Promise<boolean>) => void donos.set(prefixo, f),
    registrarDocumento: () => undefined, registrarMidia: () => undefined, registrarToque: () => undefined, dizerFotosParadas: async () => undefined, misterParado: async () => false,
  };
  const modulos: any = { ativo: async () => true, ativoNasLojas: async (_t: string, lojas: string[]) => new Set(lojas) };

  // ── O Mister ──
  const ferramentas = new (MisterFerramentasService as any)(db, modulos, ...Array(9).fill({})) as MisterFerramentasService;
  const propostas = new MisterPropostasService(db, numero, entrada, undefined, auditoria, modulos);
  /** O que a proposta autorizada ainda faz depois da resposta ao toque. */
  const fazendo = new Set<Promise<unknown>>();
  const executar = propostas.executar.bind(propostas);
  // A resposta leva a hora do banco, e o Mister a compara com a do JavaScript, parada em outro dia: aqui as duas são a mesma.
  const naHoraDoTeste = (id: string) => q('update mister_proposta set respondida_em = respondida_em + ($2::timestamptz - clock_timestamp()) where id = $1', [id, new Date().toISOString()]);
  propostas.executar = (id) => {
    const tarefa = naHoraDoTeste(id).then(() => executar(id));
    fazendo.add(tarefa);
    void tarefa.catch(() => undefined).finally(() => fazendo.delete(tarefa));
    return tarefa;
  };
  const preferencia = new MisterPreferenciaService(db);
  const mister = new MisterPacoteService(db, ferramentas, moduleRef);
  const toques = new MisterPacoteToquesService(db, ferramentas, propostas, numero, mister, entrada, preferencia, moduleRef);
  const acoes = comAsPecas(MisterAcoesService, db, new Map<unknown, unknown>([
    [MisterFerramentasService, ferramentas], [MisterPropostasService, propostas], [AuditoriaService, auditoria], [ModuleRef, moduleRef],
    [MisterNumeroService, numero], [MisterPacoteService, mister],
  ]));
  for (const s of [propostas, mister, toques, acoes]) (s as any).onModuleInit();

  /** Só a fonte daqui: as outras áreas têm a spec delas. Sem memória nenhuma, como o processo que acabou de subir. */
  const osAvisos = (): MisterAvisosService => {
    const fonte = new MisterPacoteAvisosService(db, moduleRef);
    class SoOsDaqui extends MisterAvisosService {
      override situacoes(so?: string[], agora: Date = new Date()): ReturnType<MisterAvisosService['situacoes']> {
        return fonte.situacoes(so, agora);
      }
    }
    return new SoOsDaqui(db, new MisterAvisosConfigService(db, auditoria), numero, modulos);
  };
  let avisos = osAvisos();

  // ── As pessoas ──
  const ligar = async (u: AuthUser, apelido: string): Promise<AuthUser> => {
    const telefone = `5500${randomInt(1e8, 1e9)}`;
    quemE.set(telefone, apelido);
    telefones.set(u.colaboradorId!, telefone);
    await p.inserir('mister_vinculo', { tenant_id: u.tenantId, colaborador_id: u.colaboradorId, telefone, ligado_em: '2026-01-01T12:00:00Z' });
    return u;
  };
  const telefoneDe = (u: AuthUser): string => {
    const t = telefones.get(u.colaboradorId!);
    if (!t) throw new Error('esta pessoa não ligou o WhatsApp dela no teste');
    return t;
  };

  /** O que o Mister disse enquanto `fazer` corria, e até acabar o que começou. */
  const dizendo = async (fazer: () => Promise<unknown>): Promise<Dita[]> => {
    const antes = ditas.length;
    await fazer();
    while (fazendo.size) await Promise.allSettled([...fazendo]);
    return ditas.slice(antes);
  };

  /** Uma volta dos avisos no relógio de agora, com todos dentro das 24 horas da Meta. */
  const volta = (casa: CasaDoPacote): Promise<Dita[]> =>
    dizendo(async () => {
      const agora = new Date();
      await q('update mister_vinculo set ultima_entrada_em = $2 where tenant_id = $1', [casa.t, new Date(agora.getTime() - 60_000).toISOString()]);
      const antes = (await q('select id::text as id from mister_aviso where tenant_id = $1', [casa.t])).map((l) => l.id);
      await avisos.volta([casa.t], agora);
      // O banco carimba a abertura com o relógio dele: o aviso que abriu agora passa a ter a hora desta volta.
      await q('update mister_aviso set aberto_em = $2 where tenant_id = $1 and not id = any($3::uuid[])', [casa.t, agora.toISOString(), antes]);
    });
  const gravados = (casa: CasaDoPacote, situacao: 'aberto' | 'resolvido' = 'aberto'): Promise<any[]> =>
    q('select id::text as id, tipo, chave, titulo, detalhe, dados, unidade_id::text as loja from mister_aviso where tenant_id = $1 and situacao = $2 order by aberto_em, tipo, chave', [casa.t, situacao]);

  // ── O que a IA chama, e o que a pessoa faz ──
  const escopo = async (u: AuthUser): Promise<EscopoDoMister> => (await ferramentas.escopo(u.tenantId, u.colaboradorId!, telefoneDe(u)))!;
  const chama = async (u: AuthUser, ferramenta: string, en: Record<string, unknown> = {}): Promise<any> =>
    ferramentas.executar(await escopo(u), ferramenta as any, { loja: '', ...en, __origem: { resultados: [], falas: [] } });
  const consulta = (u: AuthUser, en: Record<string, unknown> = {}): Promise<any> => chama(u, 'pacote_do_contador', en);
  const propor = (u: AuthUser, en: Record<string, unknown>): Promise<any> => chama(u, 'propor_acao', en);
  /** A proposta que pede o toque: a mensagem que sai com os botões. */
  const pergunta = async (u: AuthUser, en: Record<string, unknown>): Promise<Dita> => {
    const r = await propor(u, en);
    if (!r.ok || r.mensagens?.length !== 1) throw new Error(`a proposta não veio: ${JSON.stringify(r.dados)}`);
    return r.mensagens[0];
  };
  /** A proposta que pede o PIN: a mensagem com o link, como o agente a manda. */
  const comLink = async (u: AuthUser, en: Record<string, unknown>): Promise<Dita> => {
    const r = await propor(u, en);
    if (!r.ok || r.proposta?.nivel !== 'pin') throw new Error(`a proposta não veio: ${JSON.stringify(r.dados)}`);
    const [d] = await dizendo(() => propostas.enviarLink(r.proposta.id, u.colaboradorId!, telefoneDe(u), r.proposta.pergunta));
    return d;
  };
  let vezes = 0;
  const toca = (u: AuthUser, d: Dita, titulo: string): Promise<Dita[]> => {
    const id = botaoDe(d, titulo);
    return dizendo(async () => {
      const dono = [...donos.entries()].find(([prefixo]) => id.startsWith(prefixo))?.[1];
      const quem: QuemTocou = {
        telefone: telefoneDe(u), wamid: `wamid.toque-${++vezes}`,
        vinculos: [{ tenantId: u.tenantId, colaboradorId: u.colaboradorId!, unidadeId: u.unidadeId ?? null, nivel: u.categoria as NivelDoMister, empresa: 'Rede de Teste' }],
      };
      if (!(await dono?.(id, quem))) throw new Error(`ninguém cuidou do botão "${titulo}"`);
    });
  };
  /** O PIN digitado na página do link: o que a página responde, e o que o Mister diz depois. */
  const autoriza = async (d: Dita, pin: string): Promise<{ pagina: any; ditas: Dita[] }> => {
    let pagina: any;
    const depois = await dizendo(async () => { pagina = await propostas.autorizarPeloLink(codigoDe(d), pin); });
    return { pagina, ditas: depois };
  };

  // ── As cenas ──
  /** Novembro já foi ao escritório: dezembro deixa de ser o primeiro envio da vida. */
  const jaMandou = (casa: CasaDoPacote) => casa.por('pacote_mes', { mes: '2026-11', montado_em: '2026-12-01T10:00:00Z', mandado_em: '2026-12-02T10:00:00Z', chave: randomUUID() });
  /** Dezembro por mandar, com o Paulo no WhatsApp. */
  const aMandar = async (quem: [string, Cuida][] = OS_DOIS): Promise<CasaDoPacote> => {
    const casa = await p.novaEmpresa();
    for (const [nomeDela, cuida] of quem) await casa.recebe(nomeDela, cuida);
    await casa.noBalcao(casa.centro, '2026-12-10', '12:00', 40, 'dinheiro');
    await ligar(casa.paulo, 'paulo');
    return casa;
  };
  const oGerente = async (casa: CasaDoPacote, apelido = 'gabriel', permissoes: Record<string, unknown> = DO_PONTO): Promise<AuthUser> =>
    ligar({ ...(await casa.pessoa('Gabriel Prado', 'gerente', true, permissoes)), unidadeId: casa.centro }, apelido);
  /** As permissões valem pelo perfil de acesso gravado, que é o que a conversa lê. */
  const comPerfil = async (casa: CasaDoPacote, u: AuthUser, nivel: 'presidente' | 'gerente', permissoes: Record<string, unknown>): Promise<void> => {
    await q('delete from perfil_acesso where tenant_id = $1 and nivel = $2 and not exists (select 1 from colaborador c where c.perfil_acesso_id = perfil_acesso.id)', [casa.t, nivel]);
    const [ja] = await q('update perfil_acesso set permissoes = $3 where tenant_id = $1 and nivel = $2 returning id::text as id', [casa.t, nivel, JSON.stringify(permissoes)]);
    const perfil = ja?.id ?? (await casa.por('perfil_acesso', { nome: 'Perfil do teste', nivel, permissoes }));
    await q('update colaborador set perfil_acesso_id = $2 where id = $1', [u.colaboradorId, perfil]);
  };

  return {
    p, q, cenas, ditas, preferencia, mister, paraAvisar, ligar, volta, gravados, escopo, consulta, propor, pergunta, comLink, toca, autoriza, jaMandou, aMandar, oGerente, comPerfil,
    /** `ponto_do_mes` é lido pelo serviço comum dos avisos. */
    pontosDoMes: (casa: CasaDoPacote): Promise<any[]> => (avisos as any).pontosDoMes((col: string) => sql`and ${sql.raw(col)} = ${casa.t}::uuid`, new Date()),
    denovo: (): void => {
      ditas.length = 0;
      avisos = osAvisos();
    },
  };
}
