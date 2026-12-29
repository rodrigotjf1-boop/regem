// SÓ PARA SPECS — a manutenção na conversa com o Mister, num Postgres de teste: as ferramentas, as propostas, as ações e a área são as de verdade; de
// mentira, só o WhatsApp, que guarda o que sairia. As tabelas do Mister são só da nuvem: sobem num esquema da spec que chama.
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import type { AuthUser } from '../../auth/auth-user';
import { apagarEsquemaDeTeste } from '../../common/corrida-de-catalogo';
import { ManutencaoPeloMisterService } from '../manutencao-nuvem/mister/manutencao-pelo-mister.service';
import { OrcamentoPeloMisterService } from '../manutencao-nuvem/mister/orcamento-pelo-mister.service';
import { abrirANuvem, aplicarMigrations, lerMigration } from '../manutencao-nuvem/manutencao-nuvem.teste-spec';
import { MisterAcoesService } from './mister-acoes.service';
import type { QuemTocou } from './mister-entrada.service';
import { MisterFerramentasService } from './mister-ferramentas.service';
import { MisterManutencaoFotosService } from './mister-manutencao-fotos.service';
import { MisterManutencaoService } from './mister-manutencao.service';
import { MisterOrcamentosService } from './mister-orcamentos.service';
import { MisterPropostasService } from './mister-propostas.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

const DO_MISTER = [
  '415_ia_por_empresa.sql', '417_mister_numero_e_entrada.sql', '418_mister_perguntas.sql', '419_mister_avisos.sql', '424_mister_avaliacao.sql', '428_mister_proposta.sql',
  '433_mister_proposta_link.sql', '440_mister_conversa_config.sql', '446_mister_aviso_valores.sql', '447_mister_jeito.sql', '452_mister_vigia.sql', '468_mister_desligamento.sql',
  '472_mister_regra.sql', '476_mister_sessao_pin.sql', '478_mister_padrao.sql', '484_mister_aparelho.sql', '507_mister_pin_falado.sql', '574_mister_cache_e_citacao.sql',
  '592_mister_diario.sql', '595_mister_para_voce.sql',
];

export interface Mensagem {
  texto: string;
  botoes?: { id: string; titulo: string }[];
  memoria?: string;
  link?: { url: string };
  proposta?: string;
}
type Pessoa = { u: AuthUser };
/** Uma foto de mentira, diferente pelo que mostra. */
export const aFotoDe = (mostra: string): Buffer => Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.from(mostra.padEnd(16))]);

export async function abrirOMister(url: string) {
  const esquema = `teste_mister_manut_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
  const admin = new Pool({ connectionString: url });
  const antes = { app: process.env.APP_URL, edge: process.env.EDGE_MODE };
  delete process.env.EDGE_MODE;
  await admin.query(`create schema ${esquema}`);
  // O `PGOPTIONS` entra junto: vale também rodar com PGOPTIONS="-c timezone=UTC", o fuso do banco do CI (V46).
  const opcoes = `${process.env.PGOPTIONS ?? ''} -c search_path=${esquema},public`.trim();
  const n = await abrirANuvem(`${url}${url.includes('?') ? '&' : '?'}options=${encodeURIComponent(opcoes)}`);
  process.env.APP_URL = 'https://app.exemplo';
  await aplicarMigrations(n.pool, async () => DO_MISTER.map(lerMigration));

  /** Como a conversa está: a conexão do número do Mister e se a área responde neste servidor. */
  const conversa = { provedor: 'oficial', comAArea: true };
  const ditas: (Mensagem & { para: string })[] = [];
  const donos = new Map<string, (id: string, quem: QuemTocou) => Promise<boolean>>();
  /** O que o WhatsApp devolve por cada foto. A prova troca ou tira uma daqui. */
  const midias = new Map<string, Buffer>();
  const modulos: any = { ativo: async () => true };
  const daArea = new Map<unknown, unknown>([[ManutencaoPeloMisterService, n.peloMister], [OrcamentoPeloMisterService, n.orcamentoPeloMister]]);
  const moduleRef: any = {
    get: (peca: unknown) => {
      if (!daArea.has(peca) || !conversa.comAArea) throw new Error('não está neste servidor');
      return daArea.get(peca);
    },
  };
  const numero: any = {
    semJanela: async () => conversa.provedor === 'evolution',
    ler: async () => ({ ligado: true, provedor: conversa.provedor }),
    /** `guardar`: como o de verdade, a cópia do que foi dito, com a hora do banco. */
    enviar: async (para: string, m: Mensagem, guardar?: { tenantId: string; colaboradorId?: string | null; texto?: string }) => {
      ditas.push({ para, ...m });
      if (guardar)
        await n.q(`insert into mister_enviada (wamid, tenant_id, colaborador_id, telefone, tipo, texto) values ($1, $2, $3, $4, 'resposta', $5)`, [
          `wamid.${randomUUID()}`, guardar.tenantId, guardar.colaboradorId ?? null, para, (guardar.texto ?? m.texto).slice(0, 1500),
        ]);
    },
    /** Fora das 24 horas do WhatsApp: a mensagem curta, em partes. */
    enviarModelo: async (para: string, _modelo: unknown, partes: string[]) => void ditas.push({ para, texto: `modelo: ${partes.join(' | ')}` }),
    /** Na tela "Para você", o que responderia no WhatsApp fica nela. */
    comEco: async (_para: string, faz: () => Promise<unknown>) => {
      const jaDitas = ditas.length;
      const valor = await faz();
      return { valor, respostas: ditas.slice(jaDitas) };
    },
    baixarMidia: async (id: string) => (midias.has(id) ? { buffer: midias.get(id)!, mime: 'image/png' } : null),
  };
  const donoDe = (botaoId: string) => [...donos.entries()].find(([prefixo]) => botaoId.startsWith(prefixo))?.[1];
  const entrada: any = {
    registrarBotao: (prefixo: string, f: (id: string, quem: QuemTocou) => Promise<boolean>) => void donos.set(prefixo, f),
    ehBotaoDaTela: (botaoId: string) => !!donoDe(botaoId),
    tocarPelaTela: async (botaoId: string, quem: QuemTocou) => (await donoDe(botaoId)?.(botaoId, quem)) ?? false,
    registrarDocumento: () => undefined,
    registrarMidia: () => undefined,
    registrarToque: () => undefined,
    dizerFotosParadas: async () => undefined,
    misterParado: async () => false,
  };
  const ferramentas: MisterFerramentasService = new (MisterFerramentasService as any)(n.db, modulos, ...Array(9).fill({}));
  const propostas = new MisterPropostasService(n.db, numero, entrada, undefined, n.auditoria as any, modulos);
  // A execução corre depois da resposta ao toque: a prova espera por ela. O relógio da prova está parado noutro dia e o do banco é o de verdade: a hora do
  // toque passa a ser a da prova, senão a autorização parece parada há semanas.
  const executando = new Set<Promise<unknown>>();
  const executar = propostas.executar.bind(propostas);
  propostas.executar = (id) => {
    const tarefa = n.q(`update mister_proposta set respondida_em = to_timestamp($2::float8 / 1000) where id = $1`, [id, Date.now()]).then(() => executar(id));
    executando.add(tarefa);
    void tarefa.catch(() => undefined).finally(() => executando.delete(tarefa));
    return tarefa;
  };
  const fotos = new MisterManutencaoFotosService(n.db, numero);
  const servico = new MisterManutencaoService(ferramentas, moduleRef, fotos);
  // As ações têm 30 peças, e a da manutenção é a última; aqui, só as que esta parte usa.
  const acoes: MisterAcoesService = new (MisterAcoesService as any)(n.db, ferramentas, propostas, numero, undefined, undefined, n.auditoria, ...Array(22).fill(undefined), servico);
  const orcamentos = new MisterOrcamentosService(n.db, ferramentas, propostas, numero, n.auditoria as any, moduleRef);
  for (const s of [propostas, servico, orcamentos, acoes]) s.onModuleInit();

  const telefones = new Map<string, string>();
  const telefoneDe = (p: Pessoa): string => telefones.get(p.u.colaboradorId)!;
  /** O nível da pessoa, pela função dela, e o WhatsApp ligado. */
  const ligar = async (p: Pessoa): Promise<void> => {
    const { tenantId, colaboradorId, categoria, nome } = p.u as any;
    const funcao = await n.id(`insert into funcao (tenant_id, nome, categoria) values ($1, $2, $3) returning id`, [tenantId, `Função de ${nome}`, categoria]);
    await n.q(`update colaborador set funcao_id = $2 where id = $1`, [colaboradorId, funcao]);
    telefones.set(colaboradorId, `5500011122${String(telefones.size).padStart(3, '0')}`);
    await n.q(`insert into mister_vinculo (tenant_id, colaborador_id, telefone, ligado_em, ultima_entrada_em) values ($1, $2, $3, now() - interval '1 minute', now())`, [tenantId, colaboradorId, telefoneDe(p)]);
  };
  /** O que o presidente deixou no perfil desta pessoa: a empresa tem um perfil por nível, e só vale para quem o recebeu. */
  const comOPerfil = async (p: Pessoa, permissoes: Record<string, boolean>): Promise<void> => {
    const { tenantId, colaboradorId, categoria } = p.u as any;
    const perfil = await n.id(
      `insert into perfil_acesso (tenant_id, nome, nivel, login_web, permissoes) values ($1, 'Perfil de teste', $2, true, $3::jsonb)
       on conflict (tenant_id, nivel) do update set permissoes = excluded.permissoes returning id`,
      [tenantId, categoria, JSON.stringify(permissoes)],
    );
    await n.q(`update colaborador set perfil_acesso_id = $2 where id = $1`, [colaboradorId, perfil]);
  };
  /** O que a IA chama: a ferramenta, com o que ela preencheu, o que a pessoa disse e o que as consultas desta pergunta já trouxeram. */
  const chama = async (p: Pessoa, ferramenta: string, en: Record<string, unknown> = {}, falas: string[] = [], resultados: unknown[] = []): Promise<any> => {
    const escopo = await ferramentas.escopo(p.u.tenantId, p.u.colaboradorId, telefoneDe(p));
    if (!escopo) throw new Error(`${p.u.nome} não fala com o Mister`);
    return ferramentas.executar(escopo, ferramenta, { loja: '', ...en, __origem: { resultados, falas } });
  };
  /** A foto que ela manda na conversa. Volta com o número dela no WhatsApp e com o que vai à IA junto. */
  const mandaAFoto = async (p: Pessoa, mostra: string, id = String(700_001 + midias.size)): Promise<{ id: string; nota: string | null }> => {
    midias.set(id, aFotoDe(mostra));
    return { id, nota: await servico.daFoto({ tenantId: p.u.tenantId, colaboradorId: p.u.colaboradorId }, id, midias.get(id)!) };
  };
  /** O id do botão com este título, na mensagem que a pessoa recebeu. */
  const botao = (m: Mensagem, titulo: string): string => {
    const achado = m.botoes?.find((x) => x.titulo === titulo);
    if (!achado) throw new Error(`sem o botão "${titulo}": ${(m.botoes ?? []).map((x) => x.titulo).join(', ') || 'nenhum'}`);
    return achado.id;
  };
  /** Quem fala, como a entrada da conversa o entrega. Na tela, sem o id da mensagem do WhatsApp. */
  const quemFala = (p: Pessoa, naTela = false): QuemTocou => {
    const { tenantId, colaboradorId, unidadeId, categoria } = p.u as any;
    return {
      telefone: telefoneDe(p),
      wamid: naTela ? null : `wamid.${randomUUID()}`,
      vinculos: [{ tenantId, colaboradorId, unidadeId: categoria === 'presidente' ? null : unidadeId, nivel: categoria, empresa: 'Teste da manutenção' }],
    };
  };
  /** Tudo o que o Mister disse desde que isto começou, até acabar o que começou, a quem quer que seja. */
  const oQueDisse = async <T>(faz: () => Promise<T>): Promise<{ volta: T; ditas: (Mensagem & { para: string })[] }> => {
    const jaDitas = ditas.length;
    const volta = await faz();
    while (executando.size) await Promise.allSettled([...executando]);
    return { volta, ditas: ditas.slice(jaDitas) };
  };
  /** O toque num botão. */
  const toca = async (p: Pessoa, botaoId: string): Promise<(Mensagem & { para: string })[]> => {
    const { volta, ditas: disse } = await oQueDisse(async () => donoDe(botaoId)?.(botaoId, quemFala(p)));
    if (!volta) throw new Error('ninguém cuidou do botão');
    return disse;
  };
  /** O que a ferramenta deixou pronto sai depois da resposta da IA, e a cópia fica guardada: a lembrança, no lugar do texto comprido. */
  const manda = async (p: Pessoa, mensagens: readonly Mensagem[] = []): Promise<void> => {
    const { tenantId, colaboradorId } = p.u as any;
    for (const { memoria, ...m } of mensagens) await numero.enviar(telefoneDe(p), m, { tenantId, colaboradorId, texto: memoria ?? m.texto });
  };
  /** A frase digitada. `minha` falso: não é de um orçamento, e a mensagem segue o caminho de sempre. */
  const digita = async (p: Pessoa, frase: string, { naTela = false } = {}): Promise<{ minha: boolean; ditas: (Mensagem & { para: string })[] }> => {
    const { volta, ditas: disse } = await oQueDisse(() => orcamentos.enviar(frase, quemFala(p, naTela)));
    return { minha: volta, ditas: disse };
  };
  const codigoDoLink = (m: Mensagem): string => {
    const codigo = m.link?.url.split('/m/')[1];
    if (!codigo) throw new Error(`sem o link do PIN: ${m.texto}`);
    return codigo;
  };
  /** A página compara o prazo com o relógio do servidor, que aqui está parado noutro dia, e a gravação, com o do banco: vale o mais tarde dos dois. */
  const noRelogioDaProva = (m: Mensagem) =>
    n.q(
      `update mister_proposta set vence_em = greatest(now(), to_timestamp($2::float8 / 1000)) + interval '20 minutes'
        where id = $1 and situacao = 'proposta' and vence_em > now()`,
      [m.proposta, Date.now()],
    );
  const abreOLink = async (m: Mensagem) => {
    await noRelogioDaProva(m);
    return propostas.verPeloLink(codigoDoLink(m));
  };
  const digitaOPin = async (m: Mensagem, pin: string) => {
    await noRelogioDaProva(m);
    return oQueDisse(() => propostas.autorizarPeloLink(codigoDoLink(m), pin));
  };

  return {
    n,
    ferramentas,
    propostas,
    acoes,
    servico,
    orcamentos,
    numero,
    entrada,
    ditas,
    donos,
    midias,
    fotos,
    conversa,
    modulos,
    moduleRef,
    telefoneDe,
    quemFala,
    ligar,
    comOPerfil,
    chama,
    mandaAFoto,
    botao,
    toca,
    manda,
    digita,
    abreOLink,
    digitaOPin,
    fechar: async () => {
      if (antes.app === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = antes.app;
      if (antes.edge !== undefined) process.env.EDGE_MODE = antes.edge;
      // As tabelas do Mister apontam para as pessoas, e as pessoas, para a função e o perfil: nesta ordem não sobra linha no banco dividido.
      await admin.query(apagarEsquemaDeTeste(esquema)).catch(() => undefined);
      const pessoas = [...telefones.keys()];
      const empresas = (await n.q(`select distinct tenant_id::text as t from colaborador where id = any($1::uuid[])`, [pessoas])).map((x) => x.t);
      await n.q(`update colaborador set funcao_id = null, perfil_acesso_id = null where tenant_id = any($1::uuid[])`, [empresas]).catch(() => undefined);
      await n.q(`delete from perfil_acesso where tenant_id = any($1::uuid[])`, [empresas]).catch(() => undefined);
      await n.fechar();
      await admin.end();
    },
  };
}
export type MisterDeTeste = Awaited<ReturnType<typeof abrirOMister>>;
