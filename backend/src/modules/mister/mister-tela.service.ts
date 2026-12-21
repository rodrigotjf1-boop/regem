import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { chaveSegredosDisponivel, cifrar, decifrar } from '../../common/cifra-segredo';
import { Conversa, EnviadaLida, MENSAGENS_POR_PAGINA, MensagemDaConversa, PerguntaLida, montarConversa } from './mister-tela';
import type { RespostaNaTela } from './mister.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE O MISTER DISSE NA TELA (mig 595, `mister_tela`). Só banco. A pergunta feita na tela mora na mesma fila das outras
// (`mister_pergunta`, com `origem = 'tela'`); a resposta que iria para o WhatsApp (os textos, os botões, o gráfico, o PDF) fica
// aqui, e a tela lê. Tudo é de UMA pessoa de UMA empresa: nenhuma leitura sai sem as duas.
//  • O endereço de um link é guardado CIFRADO (o de encaminhar abre sem login): sem a chave do servidor, ele não é guardado.
//  • O link do PIN nunca entra: no lugar dele vai o número da autorização, e a tela abre a conferência do PIN dela.
//  • Some em 30 dias, com o texto das perguntas (a limpeza do dia da fila).

const linhas = (r: any) => (r?.rows ?? r ?? []) as any[];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** O instante com os microssegundos do banco: é a ordem da conversa e a marca da página. */
const iso = (c: string) => sql.raw(`to_char(${c} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`);
const TIPOS_DE_ARQUIVO = ['image/png', 'image/jpeg', 'application/pdf'];
const ARQUIVO_MAX = 5 * 1024 * 1024;
const TEXTO_MAX = 8000;
export const ARQUIVO_GRANDE = 'O arquivo ficou grande demais para abrir aqui. Peça de novo pelo WhatsApp.';
/** Quanto a tela espera a gravação da resposta de uma pergunta que acabou de fechar, em segundos. */
const ACABOU_DE_FECHAR_S = 10;

export interface DonoDaTela {
  tenantId: string;
  colaboradorId: string;
  /** A loja da pessoa na hora (nula = todas as da empresa). */
  unidadeId: string | null;
  nivel: string;
  verValores: boolean;
}

/** Quem lê, com o acesso de AGORA: `presa` é a loja a que a pessoa está presa. */
export interface LeitorDaTela {
  tenantId: string;
  colaboradorId: string;
  nivel: string;
  presa: string | null;
  verValores: boolean;
}

@Injectable()
export class MisterTelaService {
  private readonly logger = new Logger('MisterTela');

  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  /** Grava as mensagens, na ordem em que saíram. Devolve o id de cada uma. */
  async guardar(dono: DonoDaTela, mensagens: RespostaNaTela[], o: { perguntaId?: string | null; de?: 'pessoa' | 'mister' } = {}): Promise<string[]> {
    const ids: string[] = [];
    if (!mensagens.length) return ids;
    const valores = mensagens.map((m, i) => {
      const cabe = !m.arquivo || (TIPOS_DE_ARQUIVO.includes(m.arquivo.tipo) && m.arquivo.dados.length <= ARQUIVO_MAX);
      const arquivo = cabe ? (m.arquivo ?? null) : null;
      const texto = [String(m.texto ?? '').trim(), ...(cabe ? [] : [ARQUIVO_GRANDE])].filter(Boolean).join('\n\n').slice(0, TEXTO_MAX);
      const link = m.link && !m.proposta && chaveSegredosDisponivel() ? { titulo: m.link.titulo, url: cifrar(m.link.url) } : null;
      return sql`(${i}::int, ${texto}::text, ${m.botoes?.length ? JSON.stringify(m.botoes) : null}::jsonb, ${m.proposta ?? null}::uuid, ${link ? JSON.stringify(link) : null}::jsonb,
                  ${arquivo?.dados ?? null}::bytea, ${arquivo?.nome ?? null}::text, ${arquivo?.tipo ?? null}::text, ${m.endereco ?? null}::text)`;
    });
    const gravadas = linhas(
      await this.db.execute(sql`
        with agora as (select clock_timestamp() as em)
        insert into mister_tela (tenant_id, colaborador_id, unidade_id, nivel, com_valores, pergunta_id, de, em, texto, botoes, proposta_id, link, arquivo, arquivo_nome, arquivo_tipo, endereco)
        select ${dono.tenantId}::uuid, ${dono.colaboradorId}::uuid, ${dono.unidadeId}::uuid, ${dono.nivel}, ${dono.verValores}, ${o.perguntaId ?? null}::uuid, ${o.de ?? 'mister'},
               agora.em + m.ordem * interval '1 millisecond', m.texto, m.botoes, m.proposta, m.link, m.arquivo, m.nome, m.tipo, m.endereco
          from agora, (values ${sql.join(valores, sql`, `)}) as m(ordem, texto, botoes, proposta, link, arquivo, nome, tipo, endereco)
         order by m.ordem
        returning id::text as id, em`),
    );
    for (const g of gravadas.sort((a, b) => new Date(a.em).getTime() - new Date(b.em).getTime())) ids.push(String(g.id));
    return ids;
  }

  /** Uma página da conversa desta pessoa (30 dias), da ligação de agora (ERR-647), só o que o acesso de agora alcança (V126). */
  async conversa(l: LeitorDaTela, antes: string | null): Promise<Conversa> {
    const limite = MENSAGENS_POR_PAGINA + 1;
    const desde = sql`greatest(now() - interval '30 days', (select ligado_em from mister_vinculo where tenant_id = ${l.tenantId}::uuid and colaborador_id = ${l.colaboradorId}::uuid and ligado_em is not null))`;
    const ate = (c: string) => (antes ? sql`and ${sql.raw(c)} < ${antes}::timestamptz` : sql``);
    // A pergunta de antes de um rebaixamento (era presidente) ou de outra loja não volta para quem já não alcança aquilo.
    const alcanca = (t: string) => sql`(${l.nivel} = 'presidente' or ${sql.raw(`${t}.nivel`)} = 'gerente') and (${l.presa}::uuid is null or ${sql.raw(`${t}.unidade_id`)} = ${l.presa}::uuid)`;
    const ligada = sql`exists (select 1 from mister_vinculo v where v.tenant_id = ${l.tenantId}::uuid and v.colaborador_id = ${l.colaboradorId}::uuid and v.ligado_em is not null)`;
    const [perguntas, tela, enviadas] = await Promise.all([
      this.db.execute(sql`
        select p.id::text as id, ${iso('p.criado_em')} as em, ${iso('p.respondida_em')} as "respondidaEm", p.pergunta, p.resposta, p.situacao, p.origem,
               (select count(*)::int from mister_tela t where t.pergunta_id = p.id) as "naTela",
               coalesce(p.respondida_em > now() - make_interval(secs => ${ACABOU_DE_FECHAR_S}), false) as "acabouDeFechar"
          from mister_pergunta p
         where p.tenant_id = ${l.tenantId}::uuid and p.colaborador_id = ${l.colaboradorId}::uuid and ${ligada} and p.criado_em >= ${desde} and ${alcanca('p')} ${ate('p.criado_em')}
         order by p.criado_em desc, p.id desc limit ${limite}`),
      this.db.execute(sql`
        select t.id::text as id, t.de, ${iso('t.em')} as em, t.texto, t.botoes, t.proposta_id::text as proposta, t.link, t.arquivo_nome as "nomeDoArquivo", t.arquivo_tipo as "tipoDoArquivo",
               (t.com_valores and not ${l.verValores}) as escondido, t.endereco
          from mister_tela t
         where t.tenant_id = ${l.tenantId}::uuid and t.colaborador_id = ${l.colaboradorId}::uuid and ${ligada} and t.em >= ${desde} and ${alcanca('t')} ${ate('t.em')}
         order by t.em desc, t.id desc limit ${limite}`),
      // O que o Mister mandou por conta própria ao WhatsApp. A resposta a uma pergunta já vem da própria pergunta.
      this.db.execute(sql`
        select md5(e.wamid) as id, ${iso('e.enviada_em')} as em, e.texto
          from mister_enviada e
         where e.tenant_id = ${l.tenantId}::uuid and e.colaborador_id = ${l.colaboradorId}::uuid and ${ligada} and e.tipo <> 'resposta' and e.enviada_em >= ${desde}
           and (e.unidade_id is null or ${l.presa}::uuid is null or e.unidade_id = ${l.presa}::uuid) ${ate('e.enviada_em')}
         order by e.enviada_em desc limit ${limite}`),
    ]).then((r) => r.map(linhas));
    return montarConversa(perguntas as PerguntaLida[], tela.map((t) => this.daLinha(t)), enviadas as EnviadaLida[], {
      antes,
      verValores: l.verValores,
      cortado: [perguntas, tela, enviadas].some((x) => x.length >= limite),
    });
  }

  private daLinha(t: any): MensagemDaConversa {
    const link = t.link ? this.abrir(t.link) : null;
    return {
      id: `t:${t.id}`,
      de: t.de,
      onde: 'tela',
      em: t.em,
      texto: String(t.texto ?? ''),
      ...(Array.isArray(t.botoes) && t.botoes.length ? { botoes: t.botoes } : {}),
      ...(t.proposta ? { pin: `proposta:${t.proposta}` } : {}),
      ...(link ? { link } : {}),
      ...(t.tipoDoArquivo && !t.escondido ? { arquivo: { id: String(t.id), nome: String(t.nomeDoArquivo ?? 'arquivo'), tipo: String(t.tipoDoArquivo) } } : {}),
      ...(t.endereco ? { endereco: String(t.endereco) } : {}),
    };
  }

  /** O link guardado cifrado. A chave trocou ou o dado estragou: a mensagem aparece sem ele. */
  private abrir(l: any): { titulo: string; url: string } | null {
    try {
      return { titulo: String(l.titulo ?? 'Abrir'), url: decifrar(String(l.url)) };
    } catch {
      this.logger.warn('mister: um link da conversa na tela não abriu');
      return null;
    }
  }

  /** Esta mensagem é desta pessoa e tem este botão? O botão digitado por fora não chega a quem trata. */
  async temOBotao(l: LeitorDaTela, mensagem: unknown, botao: string): Promise<{ titulo: string } | null> {
    const id = /^t:(.+)$/.exec(String(mensagem ?? ''))?.[1] ?? '';
    if (!UUID.test(id)) return null;
    const [m] = linhas(
      await this.db.execute(sql`
        select botoes from mister_tela where id = ${id}::uuid and tenant_id = ${l.tenantId}::uuid and colaborador_id = ${l.colaboradorId}::uuid
           and (${l.nivel} = 'presidente' or nivel = 'gerente') and (${l.presa}::uuid is null or unidade_id = ${l.presa}::uuid)`),
    );
    const b = (Array.isArray(m?.botoes) ? m.botoes : []).find((x: any) => x?.id === botao);
    return b ? { titulo: String(b.titulo ?? '') } : null;
  }

  /** O gráfico ou o PDF de uma mensagem, pela mesma régua da leitura. */
  async arquivo(l: LeitorDaTela, id: string): Promise<{ dados: Buffer; nome: string; tipo: string } | null> {
    if (!UUID.test(id)) return null;
    const [a] = linhas(
      await this.db.execute(sql`
        select arquivo as dados, arquivo_nome as nome, arquivo_tipo as tipo from mister_tela
         where id = ${id}::uuid and tenant_id = ${l.tenantId}::uuid and colaborador_id = ${l.colaboradorId}::uuid and arquivo is not null
           and (${l.nivel} = 'presidente' or nivel = 'gerente') and (${l.presa}::uuid is null or unidade_id = ${l.presa}::uuid) and (${l.verValores} or not com_valores)`),
    );
    return a ? { dados: a.dados as Buffer, nome: String(a.nome ?? 'arquivo'), tipo: String(a.tipo) } : null;
  }
}
