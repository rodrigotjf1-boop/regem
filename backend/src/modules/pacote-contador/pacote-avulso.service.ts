import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { cifrar, decifrar } from '../../common/cifra-segredo';
import { hojeISO } from '../../common/data';
import { instanteDe } from '../../common/fuso-sql';
import { emailLigado } from '../../common/mailer';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { conflito, instante, lerAdvogado, linhas, listaPg, naoAchei, recusa, type Advogado, type Executor, type QuemFaz } from '../governo/governo.comum';
import { lerAjustes } from './pacote-ajustes.service';
import { fraseDoRecado, semCanal } from './pacote-pessoas.service';
import { PacoteRecadosService } from './pacote-recados.service';
import { PacoteWhatsappService, type CodigoNaPagina } from './pacote-whatsapp.service';
import { abrirArquivoDoPapel, gravarArquivoDoPapel, type ArquivoDoPapel } from './pacote.arquivo-do-papel';
import {
  conteudoLimpo, cuidaDoPapel, ONDE_FICA_O_ADVOGADO, oQueFaltaDoAdvogado, papelFechado, papelNaPagina, SEM_O_PACOTE, semQuemRecebaOPapel, type ArquivoNaPagina, type Conteudo, type Destino, type PapelFechado,
  type PapelNaPagina, type PorQueParouOPapel, type QuePapel,
} from './pacote.avulso';
import { auditar, doEscritorio, exigirChave, exigirDisponivel, fechou, linkVencido, pacoteDisponivel, semCodigo, tomarAVez } from './pacote.comum';
import { contatoDoAdvogado, ehEndereco, enderecoDe, mesmoResumo, novaSessao, novoCodigoDaPagina, resumoDe, resumoDoCodigo } from './pacote.link';
import type { Cuida } from './pacote.partes';
import { ERROS_NO_MAXIMO, SEGUNDOS_ENTRE_CODIGOS } from './pacote.pessoas';
import { somarDias, valeAte } from './pacote.prazos';
import { MINUTOS_DO_CODIGO, whatsappDoCodigoDoPapel } from './pacote.recados';
import { ABERTURAS_NO_MAXIMO, CODIGOS_NO_MAXIMO, HORAS_DA_SESSAO } from './pacote.recebimento';

// O PAPEL AVULSO (mig 642): manda, abre e para um papel que vai ao escritório fora do pacote do mês. Não sabe do que ele fala: recebe o que é, de que caso, o título, o
// texto já pronto, para quem e até quando. O PIN, quem pode mandar e o que o caso faz depois são de quem chama.
//
//  • Manda na transação de quem chama: sem ela, o papel não existe. O e-mail sai depois do commit (`levar`), e o que não saiu na hora sai pela rotina do pacote (V167).
//  • "Mandado" só com a entrega registrada (V142): até lá, `doCaso` diz que está saindo ou que não saiu, e por quê.
//  • Um link vivo por pessoa em cada caso. Mandar de novo para o anterior, e o caso desfeito para todos.
//  • Só abre com quem ainda está na lista, cuida daquele lado e tem o contato que valia no dia do envio.
//  • O advogado da empresa (mig 644) não está na lista: é o de Vencimentos › Caixas do governo › Ajustes, e o link é do contato que ele tinha no dia. Trocou, não abre mais.

export type PapelNovo = Conteudo & {
  que: QuePapel;
  /** De que ele fala: o id da linha de quem manda. */
  deId: string;
  /** Até quando quem recebe precisa resolver. O link vale pelo menos até esse dia. */
  ate: string | null;
  /** Quem a tela mostrou (`paraQuem`). */
  pessoas: readonly string[];
  /** Uma por toque (V149). */
  chave: string;
  /** Sem dizer: o escritório do contador. */
  para?: Destino;
  /** O que vai junto, já cifrado (`fecharArquivo`). */
  arquivo?: ArquivoDoPapel | null;
};
/** O `id` do advogado é o resumo do contato dele: mudou enquanto a tela estava aberta, a conferência é a mesma das pessoas do escritório. */
export type ParaQuem = { pessoas: { id: string; nome: string }[]; impede: { code: string; frase: string } | null };
export type PapelMandado = {
  id: string;
  pessoaId: string | null;
  nome: string;
  situacao: 'saindo' | 'mandado' | 'nao_saiu';
  /** Por que ainda não foi. Nulo: foi. */
  frase: string | null;
  /** A entrega registrada. */
  mandadoEm: string | null;
  em: string;
  porNome: string | null;
  valeAte: string;
  /** Este link ainda abre. */
  vale: boolean;
  parado: PorQueParouOPapel | null;
  abriuEm: string | null;
  recebeuEm: string | null;
  pediuOutroEm: string | null;
};

/** O que a página responde a um endereço de papel. */
export type PapelNoLink = ({ tipo: 'avulso' } & PapelFechado) | { tipo: 'avulso'; estado: 'aberta'; papel: PapelNaPagina };
export type PapelAberto = { sessao: string; ate: string; papel: PapelNaPagina };
export type PapelAnotado = { frase: string; papel: PapelNaPagina };

type DoEndereco = {
  id: string; tenantId: string; que: string; empresa: string; nome: string; whatsapp: string; conteudo: string; arquivo: ArquivoNaPagina | null; ate: string | null; valeAte: string; venceu: boolean;
  parado: PorQueParouOPapel | null; aberturas: number; erros: number; codigos: number; sessao: string | null; mandadoPor: string | null; mandadoEm: Date; recebidoEm: Date | null;
  /** O link mais novo desta pessoa neste caso: este mesmo, ou o que veio depois. */
  ultimoId: string; ultimoEm: Date; ultimoVale: boolean; pediuOutro: boolean;
};

/** O que já foi de cada caso, para quem só lê e não tem o serviço à mão (a volta dos avisos). */
export async function lerPapeisDoCaso(ex: Executor, tenantId: string, que: QuePapel, deIds: readonly string[]): Promise<Map<string, PapelMandado[]>> {
  const saida = new Map<string, PapelMandado[]>(deIds.map((id) => [id, []]));
  if (!deIds.length) return saida;
  const r = linhas(await ex.execute(sql`
    select v.id::text as id, v.de_id::text as "deId", v.pessoa_id::text as "pessoaId", v.para, v.contato_hash as contato, coalesce(p.nome, v.nome) as nome, v.criado_em as em, v.mandado_por_nome as "porNome",
           to_char(v.vale_ate, 'YYYY-MM-DD') as "valeAte", v.parado_porque as parado, v.aberto_em as "abriuEm", v.recebido_em as "recebeuEm", v.pediu_outro_em as "pediuOutroEm", p.cuida,
           v.parado_em is null and v.vence_em > now() and v.aberturas < ${ABERTURAS_NO_MAXIMO} and v.codigos < ${CODIGOS_NO_MAXIMO} as abre,
           p.removida_em is null and coalesce(p.confirmado_em <= v.criado_em, false) as conferida,
           r.canal, r.situacao, r.erro as porque, r.fechado_em as "fechadoEm"
      from pacote_avulso v
      left join pacote_pessoa p on p.id = v.pessoa_id and p.tenant_id = v.tenant_id
      left join lateral (
        select x.canal, x.situacao, x.erro, x.fechado_em from (${osRecadosDele()}) x where x.tipo = 'link' order by x.criado_em desc, x.id desc limit 1) r on true
     where v.tenant_id = ${tenantId}::uuid and v.que = ${que} and v.de_id = any(${listaPg(deIds)}::uuid[]) order by v.criado_em desc, v.id`));
  const advogado = r.some((v) => v.para === 'advogado') ? await lerAdvogado(ex, tenantId) : null;
  for (const v of r) {
    const situacao = v.situacao === 'mandado' ? 'mandado' : v.situacao === 'na_fila' || v.situacao === 'mandando' ? 'saindo' : 'nao_saiu';
    saida.get(v.deId)!.push({
      id: v.id, pessoaId: v.pessoaId, nome: v.nome, situacao, frase: situacao === 'mandado' ? null : v.situacao ? fraseDoRecado({ canal: v.canal, situacao: v.situacao, porque: v.porque }) : null,
      mandadoEm: situacao === 'mandado' ? instante(v.fechadoEm) : null, em: instante(v.em)!, porNome: v.porNome, valeAte: v.valeAte, parado: v.parado,
      vale: v.abre && (v.para === 'advogado' ? contatoDoAdvogado(advogado) === v.contato : v.conferida && cuidaDoPapel(v.cuida, que)),
      abriuEm: instante(v.abriuEm), recebeuEm: instante(v.recebeuEm), pediuOutroEm: instante(v.pediuOutroEm),
    });
  }
  return saida;
}

@Injectable()
export class PacoteAvulsoService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly recados: PacoteRecadosService,
    private readonly whatsapp: PacoteWhatsappService,
    private readonly auditoria: AuditoriaService,
  ) {}

  // ─── Do lado da loja ──────────────────────────────────────────────────────────────────

  /** Quem recebe hoje e, quando não dá para mandar, por quê: a tela diz antes de alguém digitar o PIN. */
  async paraQuem(tenantId: string, que: QuePapel, para: Destino = 'escritorio'): Promise<ParaQuem> {
    if (!pacoteDisponivel()) return { pessoas: [], impede: { code: 'PACOTE_INDISPONIVEL', frase: SEM_O_PACOTE } };
    const r = await this.osQueCuidam(this.db, tenantId, que, para);
    return r.impede ? r : { ...r, impede: semCanal({ email: emailLigado(), whatsapp: await this.whatsapp.canal(tenantId) }) };
  }
  private async osQueCuidam(ex: Executor, tenantId: string, que: QuePapel, para: Destino): Promise<ParaQuem> {
    if (para === 'advogado') return oAdvogado(await lerAdvogado(ex, tenantId));
    const lista = linhas(await ex.execute(sql`
      select id::text as id, nome, cuida, confirmado_em is not null as conferida from pacote_pessoa where tenant_id = ${tenantId}::uuid and removida_em is null order by criado_em, id`));
    const cuidam = lista.filter((p) => cuidaDoPapel(p.cuida, que));
    const pessoas = cuidam.filter((p) => p.conferida).map((p) => ({ id: p.id, nome: p.nome }));
    return { pessoas, impede: pessoas.length ? null : { code: 'SEM_QUEM_RECEBA', frase: semQuemRecebaOPapel(que, lista.length, cuidam.map((p) => p.nome)) } };
  }

  /** O que este toque já mandou, para quem chama responder o mesmo sem gastar o PIN. Nulo: nada ainda. */
  async jaFoi(ex: Executor, tenantId: string, p: PapelNovo): Promise<string[] | null> {
    const r = linhas(await ex.execute(sql`
      select v.id::text as id, v.que, v.de_id::text as "deId", v.para, coalesce(v.pessoa_id::text, v.contato_hash) as "pessoaId", v.conteudo, to_char(v.ate, 'YYYY-MM-DD') as ate, a.sha256 as arquivo
        from pacote_avulso v left join pacote_avulso_arquivo a on a.id = v.arquivo_id and a.tenant_id = v.tenant_id
       where v.tenant_id = ${tenantId}::uuid and v.chave = ${p.chave}::uuid order by v.criado_em, v.id`));
    if (!r.length) return null;
    const { titulo, texto } = conteudoLimpo(p);
    const igual = r.every((x) => {
      const c = JSON.parse(decifrar(x.conteudo)) as Conteudo;
      return x.que === p.que && x.deId === p.deId && x.para === (p.para ?? 'escritorio') && x.ate === p.ate && c.titulo === titulo && c.texto === texto && x.arquivo === (p.arquivo?.sha256 ?? null);
    });
    if (!igual || r.map((x) => x.pessoaId).sort().join() !== [...p.pessoas].sort().join()) throw conflito('Este toque já foi usado para outro papel. Confira e mande de novo.', 'CHAVE_USADA');
    return r.map((x) => x.id);
  }

  /** Um link por pessoa, na transação de quem chama. `recados`: o que passar a `levar` depois do commit. */
  async mandar(tx: Executor, tenantId: string, quem: QuemFaz, p: PapelNovo): Promise<{ ids: string[]; recados: string[] }> {
    exigirDisponivel();
    exigirChave();
    await tomarAVez(tx, tenantId);
    const ja = await this.jaFoi(tx, tenantId, p);
    if (ja) return { ids: ja, recados: [] };
    const conteudo = conteudoLimpo(p);
    if (conteudo.titulo.length < 2 || conteudo.texto.length < 2) throw recusa('Escreva o que vai no papel.', 'SEM_TEXTO');
    const para = p.para ?? 'escritorio';
    const { pessoas, impede } = await this.osQueCuidam(tx, tenantId, p.que, para);
    if (impede) throw conflito(impede.frase, impede.code);
    if (pessoas.map((x) => x.id).sort().join() !== [...p.pessoas].sort().join())
      throw conflito(`${para === 'advogado' ? 'O contato do advogado' : 'Quem recebe no escritório'} mudou enquanto a tela estava aberta. Confira e mande de novo.`, 'QUEM_RECEBE_MUDOU', { pessoas });

    await tx.execute(sql`
      update pacote_avulso set parado_em = clock_timestamp(), parado_porque = 'outro', codigo_hash = null, codigo_vence_em = null
       where ${doCasoSql(tenantId, p.que, [p.deId])} and parado_em is null`);
    const vale = [valeAte(hojeISO(), (await lerAjustes(tx, tenantId)).validade), p.ate ?? ''].sort()[1];
    const saida = { ids: [] as string[], recados: [] as string[] };
    const arquivoId = p.arquivo ? await gravarArquivoDoPapel(tx, tenantId, p.arquivo) : null;
    for (const pessoa of pessoas) {
      const id = randomUUID();
      const [pessoaId, contato] = para === 'advogado' ? [null, pessoa.id] : [pessoa.id, null];
      await tx.execute(sql`
        insert into pacote_avulso (id, tenant_id, pessoa_id, para, contato_hash, arquivo_id, que, de_id, nome, conteudo, ate, link_hash, vale_ate, vence_em, chave, mandado_por, mandado_por_nome)
        values (${id}::uuid, ${tenantId}::uuid, ${pessoaId}::uuid, ${para}, ${contato}, ${arquivoId}::uuid, ${p.que}, ${p.deId}::uuid, ${pessoa.nome}, ${cifrar(JSON.stringify(conteudo))}, ${p.ate}::date,
                ${resumoDe(enderecoDe(id))}, ${vale}::date, ${instanteDe(`${somarDias(vale, 1)} 00:00:00`)}, ${p.chave}::uuid, ${quem.id}::uuid, ${quem.nome})`);
      saida.ids.push(id);
      saida.recados.push(await this.porNaFila(tx, tenantId, 'link', { id, pessoaId }, `papel:${id}`));
    }
    return saida;
  }

  /** Na fila do pacote, ou na de quem não é do escritório. */
  private porNaFila(tx: Executor, tenantId: string, tipo: 'link' | 'cobranca', v: { id: string; pessoaId: string | null }, chave: string): Promise<string> {
    return v.pessoaId ? this.recados.porNaFila(tx, tenantId, { canal: 'email', tipo, pessoaId: v.pessoaId, avulsoId: v.id, chave }) : this.recados.porNaFilaDeFora(tx, tenantId, { tipo, avulsoId: v.id, chave });
  }

  /** Depois do commit, com quem pediu esperando. O que não saiu agora a rotina leva. */
  async levar(recados: readonly string[]): Promise<void> {
    await this.recados.levarJa(recados);
  }

  /** Lembra quem recebeu e ainda não resolveu. Uma `marca` é um lembrete só, mesmo com a rotina voltando. Devolve o que passar a `levar`. */
  async lembrar(tx: Executor, tenantId: string, que: QuePapel, deId: string, marca: string): Promise<string[]> {
    await tomarAVez(tx, tenantId);
    const vivos = linhas(await tx.execute(sql`
      select id::text as id, pessoa_id::text as "pessoaId" from pacote_avulso where ${doCasoSql(tenantId, que, [deId])} and parado_em is null and (pessoa_id is not null or para = 'advogado') order by criado_em, id`));
    const recados: string[] = [];
    for (const v of vivos) recados.push(await this.porNaFila(tx, tenantId, 'cobranca', { id: v.id, pessoaId: v.pessoaId }, `papel-lembrete:${v.id}:${marca}`));
    return recados;
  }

  /** Destes casos, em quais o papel já chegou, ainda abre e ninguém foi lembrado. De todas as empresas: é para a rotina de quem manda. */
  async semLembrete(que: QuePapel, deIds: readonly string[]): Promise<Set<string>> {
    if (!deIds.length) return new Set();
    const r = linhas(await this.db.execute(sql`
      select distinct v.de_id::text as id from pacote_avulso v
       where v.que = ${que} and v.de_id = any(${listaPg(deIds)}::uuid[]) and v.parado_em is null and v.vence_em > now()
         and exists (select 1 from (${osRecadosDele()}) r where r.tipo = 'link' and r.situacao = 'mandado')
         and not exists (select 1 from (${osRecadosDele()}) r where r.tipo = 'cobranca')`));
    return new Set(r.map((v) => v.id));
  }

  /** O caso foi desfeito: nenhum link dele abre mais, o que não saiu não sai, e quem já recebeu é avisado. Devolve o que passar a `levar`. */
  async cancelar(tx: Executor, tenantId: string, que: QuePapel, deId: string): Promise<string[]> {
    await tomarAVez(tx, tenantId);
    const parados = linhas(await tx.execute(sql`
      update pacote_avulso set parado_em = coalesce(parado_em, clock_timestamp()), parado_porque = 'desfeito', codigo_hash = null, codigo_vence_em = null, sessao_hash = null, sessao_vence_em = null
       where ${doCasoSql(tenantId, que, [deId])} and parado_porque is distinct from 'desfeito' returning id::text as id`)).map((v) => v.id as string);
    if (!parados.length) return [];
    for (const fila of [sql`pacote_recado`, sql`pacote_recado_de_fora`])
      await tx.execute(sql`
        update ${fila} set situacao = 'desistiu', erro = 'nao_precisa', fechado_em = clock_timestamp()
         where tenant_id = ${tenantId}::uuid and avulso_id = any(${listaPg(parados)}::uuid[]) and situacao = 'na_fila'`);
    // Um aviso por pessoa, pelo último link que saiu.
    const avisar = linhas(await tx.execute(sql`
      select distinct on (v.pessoa_id) v.id::text as id, v.pessoa_id::text as "pessoaId" from pacote_avulso v
       where v.tenant_id = ${tenantId}::uuid and v.id = any(${listaPg(parados)}::uuid[])
         and exists (select 1 from (${osRecadosDele()}) r where r.tipo = 'link' and r.situacao in ('mandando', 'mandado', 'nao_se_sabe'))
       order by v.pessoa_id, v.criado_em desc, v.id`));
    const recados: string[] = [];
    for (const v of avisar) recados.push(await this.porNaFila(tx, tenantId, 'cobranca', { id: v.id, pessoaId: v.pessoaId }, `papel-cancelado:${v.id}`));
    return recados;
  }

  /** O que já foi de cada caso, do mais novo para o mais antigo. */
  doCaso(ex: Executor, tenantId: string, que: QuePapel, deIds: readonly string[]): Promise<Map<string, PapelMandado[]>> {
    return lerPapeisDoCaso(ex, tenantId, que, deIds);
  }

  /** A cópia do que foi, para a loja. Nulo: não é deste caso. */
  async oQueFoi(ex: Executor, tenantId: string, que: QuePapel, deId: string, id: string): Promise<Conteudo | null> {
    const [v] = linhas(await ex.execute(sql`select conteudo from pacote_avulso where ${doCasoSql(tenantId, que, [deId])} and id = ${id}::uuid`));
    return v ? (JSON.parse(decifrar(v.conteudo)) as Conteudo) : null;
  }

  /** O papel sai com o caso: a coluna que aponta para ele não é chave estrangeira. Os recados saem juntos. */
  async apagar(ex: Executor, tenantId: string, que: QuePapel, deIds: readonly string[]): Promise<void> {
    if (deIds.length) await ex.execute(sql`delete from pacote_avulso where ${doCasoSql(tenantId, que, deIds)}`);
  }

  // ─── Do lado do escritório: a página ─────────────────────────────────────────────────────────

  /** Nulo: o endereço não é de um papel. */
  async ver(endereco: string, sessao?: string): Promise<PapelNoLink | null> {
    const v = await this.doEndereco(endereco);
    if (!v) return null;
    return sessaoVale(v, sessao) ? { tipo: 'avulso', estado: 'aberta', papel: aberto(v) } : { tipo: 'avulso', ...fechado(v) };
  }

  /** Manda o código ao WhatsApp da pessoa. Nulo: o endereço não é de um papel. */
  async codigo(endereco: string): Promise<CodigoNaPagina | null> {
    const v = await this.doEndereco(endereco);
    if (!v) return null;
    exigirQueAbra(v);
    const codigo = novoCodigoDaPagina();
    const resumo = resumoDoCodigo(endereco, codigo);
    // A vez de mandar se toma antes da rede: dois toques juntos mandam um código (V141).
    const [vez] = linhas(await this.db.execute(sql`
      update pacote_avulso
         set codigo_hash = ${resumo}, codigo_vence_em = clock_timestamp() + make_interval(mins => ${MINUTOS_DO_CODIGO}::int), codigo_pedido_em = clock_timestamp(), codigos = codigos + 1
       where ${queAbre(v)} and codigos < ${CODIGOS_NO_MAXIMO}
         and (codigo_pedido_em is null or codigo_pedido_em < clock_timestamp() - make_interval(secs => ${SEGUNDOS_ENTRE_CODIGOS}::int)) returning id`));
    if (!vez) {
      exigirQueAbra((await this.doEndereco(endereco)) ?? v);
      throw conflito('O código acabou de sair. Espere um minuto para pedir outro.', 'ESPERE');
    }
    const d = await this.whatsapp.mandar(v.tenantId, v.whatsapp, whatsappDoCodigoDoPapel({ empresa: v.empresa, codigo }));
    // O que não saiu não faz esperar: quem mandou o "oi" pede de novo na hora. O que talvez tenha saído continua valendo.
    if (d.situacao !== 'mandado')
      await this.db.execute(sql`
        update pacote_avulso set codigo_pedido_em = null ${d.situacao === 'recusado' ? sql`, codigo_hash = null, codigo_vence_em = null` : sql``} where ${este(v)} and codigo_hash = ${resumo}`);
    return this.whatsapp.naPagina(v.tenantId, d.situacao === 'mandado', d.situacao === 'mandado' ? null : d.porque);
  }

  /** O código certo conta uma abertura, zera os errados e devolve a sessão. Ele vale uma vez, e a sessão nova fecha a de antes. */
  async abrir(endereco: string, codigo: string): Promise<PapelAberto> {
    const v = await this.exigirPapel(endereco);
    exigirQueAbra(v);
    // A tentativa se conta na mesma instrução que confere o teto (V98).
    const [t] = linhas(await this.db.execute(sql`
      update pacote_avulso set erros = erros + 1 where ${queAbre(v)} and erros < ${ERROS_NO_MAXIMO} and codigo_vence_em > clock_timestamp() returning codigo_hash as codigo, erros`));
    if (!t) {
      const agora = await this.exigirPapel(endereco);
      exigirQueAbra(agora);
      if (agora.erros >= ERROS_NO_MAXIMO) throw await this.errou(agora, agora.erros);
      throw semCodigo();
    }
    const resumo = resumoDoCodigo(endereco, codigo);
    if (!mesmoResumo(t.codigo, resumo)) throw await this.errou(v, Number(t.erros));

    const sessao = novaSessao();
    const [abriu] = linhas(await this.db.execute(sql`
      update pacote_avulso
         set aberturas = aberturas + 1, erros = 0, codigo_hash = null, codigo_vence_em = null, aberto_em = coalesce(aberto_em, clock_timestamp()),
             sessao_hash = ${resumoDe(sessao)}, sessao_vence_em = clock_timestamp() + make_interval(hours => ${HORAS_DA_SESSAO}::int)
       where ${queAbre(v)} and codigo_hash = ${resumo} returning sessao_vence_em as ate`));
    if (!abriu) {
      // O outro toque com o mesmo código abriu primeiro. O código estava certo: a tentativa não conta como errada.
      await this.db.execute(sql`update pacote_avulso set erros = greatest(erros - 1, 0) where ${este(v)}`);
      exigirQueAbra(await this.exigirPapel(endereco));
      throw semCodigo();
    }
    return { sessao, ate: instante(abriu.ate)!, papel: aberto(v) };
  }

  /** Conta o que resta. Na última, o link para, com a auditoria: é assim que a loja fica sabendo. */
  private async errou(v: DoEndereco, erros: number) {
    const restam = Math.max(ERROS_NO_MAXIMO - erros, 0);
    if (restam) return recusa(`O código não confere. ${restam === 1 ? 'Resta 1 tentativa' : `Restam ${restam} tentativas`}.`, 'CODIGO_ERRADO', { restam });
    const [parou] = linhas(await this.db.execute(sql`
      update pacote_avulso set parado_em = clock_timestamp(), parado_porque = 'erros', codigo_hash = null, codigo_vence_em = null where ${este(v)} and parado_em is null returning id`));
    if (parou) await this.registrar(v, 'parou');
    return recusa('O código foi errado 5 vezes. Este link parou, e a loja vê isso no Regem.', 'CODIGO_PARADO', { restam });
  }

  /** "Pedir outro link". A loja vê no caso; nada é mandado por aqui. */
  async pedirOutro(endereco: string): Promise<{ frase: string }> {
    const v = await this.exigirPapel(endereco);
    const { estado, outro, texto } = fechado(v);
    if (!outro.pode) throw conflito(estado === 'codigo' ? 'Este link ainda abre. É só pedir o código.' : texto, 'AINDA_ABRE');
    const [novo] = linhas(await this.db.execute(sql`
      update pacote_avulso set pediu_outro_em = clock_timestamp() where id = ${v.ultimoId}::uuid and tenant_id = ${v.tenantId}::uuid and pediu_outro_em is null returning id`));
    if (novo) await this.registrar(v, 'pediu_outro');
    return { frase: 'Pedido mandado. A loja vê no Regem, e o link novo chega no seu e-mail.' };
  }

  /** O toque de novo responde o mesmo. Nulo: o endereço não é de um papel. */
  async recebi(endereco: string, sessao: string | undefined): Promise<PapelAnotado | null> {
    const v = await this.doEndereco(endereco);
    if (!v) return null;
    if (!sessaoVale(v, sessao)) throw fechou();
    const [novo] = linhas(await this.db.execute(sql`
      update pacote_avulso set recebido_em = clock_timestamp() where ${este(v)} and recebido_em is null and parado_em is null and vence_em > now() and sessao_hash = ${resumoDe(sessao!)} returning id`));
    // Entre a leitura e a gravação o link pode ter parado: ninguém confirma um papel que a loja cancelou.
    const agora = await this.exigirPapel(endereco);
    if (!sessaoVale(agora, sessao)) throw fechou();
    if (novo) await this.registrar(v, 'recebido');
    return { frase: 'Anotado. A loja já sabe que o papel chegou.', papel: aberto(agora) };
  }

  /** O arquivo do papel, para quem está com a página aberta. Nulo: o endereço não é de um papel. */
  async arquivo(endereco: string, sessao: string | undefined, id: string): Promise<{ de: string; nome: string; mime: string; bytes: number; abrir: () => Promise<Buffer> } | null> {
    const v = await this.doEndereco(endereco);
    if (!v) return null;
    if (!sessaoVale(v, sessao)) throw fechou();
    const a = v.arquivo;
    if (!a || a.id !== id) throw naoAchei('Este arquivo não está neste papel.', 'ARQUIVO_NAO_ENCONTRADO');
    return {
      de: v.id, nome: a.nome, mime: a.nome.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'application/zip', bytes: a.bytes,
      abrir: async () => {
        const b = await abrirArquivoDoPapel(this.db, v.tenantId, id);
        if (!b) throw conflito('Este arquivo se apagou quando o link venceu. Peça outro à loja.', 'ARQUIVO_APAGADO');
        return b;
      },
    };
  }

  /** O papel de um endereço. Nulo: ele não existe, é de um contato que mudou, de quem saiu da lista ou deixou de cuidar daquilo, ou de uma empresa que fechou. */
  private async doEndereco(endereco: string): Promise<DoEndereco | null> {
    if (!ehEndereco(endereco)) return null;
    const [v] = linhas(await this.db.execute(sql`
      select v.id::text as id, v.tenant_id::text as "tenantId", v.que, v.para, v.contato_hash as contato, e.nome as empresa, coalesce(p.nome, v.nome) as nome, p.cuida, p.whatsapp, v.conteudo, to_char(v.ate, 'YYYY-MM-DD') as ate,
             f.id::text as "arquivoId", f.nome as "arquivoNome", f.bytes as "arquivoBytes",
             to_char(v.vale_ate, 'YYYY-MM-DD') as "valeAte", v.vence_em <= now() as venceu, v.parado_porque as parado, v.aberturas, v.erros, v.codigos,
             case when v.sessao_vence_em > now() then v.sessao_hash end as sessao, v.mandado_por_nome as "mandadoPor", v.criado_em as "mandadoEm", v.recebido_em as "recebidoEm",
             u.id::text as "ultimoId", u.criado_em as "ultimoEm", u.parado_em is null and u.vence_em > now() and u.aberturas < ${ABERTURAS_NO_MAXIMO} and u.codigos < ${CODIGOS_NO_MAXIMO} as "ultimoVale",
             u.pediu_outro_em is not null as "pediuOutro"
        from pacote_avulso v
        left join pacote_pessoa p on p.id = v.pessoa_id and p.tenant_id = v.tenant_id and p.removida_em is null and p.confirmado_em <= v.criado_em
        left join pacote_avulso_arquivo f on f.id = v.arquivo_id and f.tenant_id = v.tenant_id
        join empresa e on e.id = v.tenant_id and e.deleted_at is null
        join lateral (
          select x.id, x.criado_em, x.parado_em, x.vence_em, x.aberturas, x.codigos, x.pediu_outro_em from pacote_avulso x
           where x.que = v.que and x.de_id = v.de_id and x.para = v.para and x.pessoa_id is not distinct from v.pessoa_id and x.tenant_id = v.tenant_id order by x.criado_em desc, x.id desc limit 1) u on true
       where v.link_hash = ${resumoDe(endereco)} and (v.para = 'advogado' or p.id is not null)`));
    if (!v) return null;
    let { nome, whatsapp } = v as { nome: string; whatsapp: string };
    if (v.para === 'advogado') {
      const a = await lerAdvogado(this.db, v.tenantId);
      if (!a?.whatsapp || contatoDoAdvogado(a) !== v.contato) return null;
      [nome, whatsapp] = [a.escritorio ?? nome, a.whatsapp];
    } else if (!cuidaDoPapel(v.cuida, v.que)) return null;
    return {
      id: v.id, tenantId: v.tenantId, que: v.que, nome, whatsapp, conteudo: v.conteudo, ate: v.ate, valeAte: v.valeAte, venceu: v.venceu, parado: v.parado, sessao: v.sessao, mandadoPor: v.mandadoPor,
      ultimoId: v.ultimoId, ultimoVale: v.ultimoVale, pediuOutro: v.pediuOutro, arquivo: v.arquivoId ? { id: v.arquivoId, nome: v.arquivoNome, bytes: Number(v.arquivoBytes) } : null,
      empresa: String(v.empresa).trim(), aberturas: Number(v.aberturas), erros: Number(v.erros), codigos: Number(v.codigos), ultimoEm: new Date(v.ultimoEm), mandadoEm: new Date(v.mandadoEm),
      recebidoEm: v.recebidoEm && new Date(v.recebidoEm),
    };
  }
  private async exigirPapel(endereco: string): Promise<DoEndereco> {
    const v = await this.doEndereco(endereco);
    if (!v) throw linkVencido();
    return v;
  }

  /** Aquela lista também é lida pelo gerente: vai só que um papel foi recebido, parou ou teve outro link pedido. Do que ele fala, não. */
  private registrar(v: DoEndereco, oQue: 'parou' | 'pediu_outro' | 'recebido'): Promise<void> {
    return auditar(this.auditoria, v.tenantId, doEscritorio(v.nome), 'papel', v.id, { o_que: oQue }, 'pagina');
  }
}

/** Os recados de `pacote_avulso v`, das duas filas: a do pacote e a de quem não é do escritório. */
const osRecadosDele = () => sql`
  select r1.id, r1.tipo, r1.canal, r1.situacao, r1.erro, r1.criado_em, r1.fechado_em from pacote_recado r1 where r1.avulso_id = v.id and r1.tenant_id = v.tenant_id
  union all
  select r2.id, r2.tipo, r2.canal, r2.situacao, r2.erro, r2.criado_em, r2.fechado_em from pacote_recado_de_fora r2 where r2.avulso_id = v.id and r2.tenant_id = v.tenant_id`;
function oAdvogado(a: Advogado | null): ParaQuem {
  const falta = oQueFaltaDoAdvogado(a);
  if (falta) return { pessoas: [], impede: { code: 'SEM_ADVOGADO', frase: `${falta} Ele se escreve em ${ONDE_FICA_O_ADVOGADO.texto}.` } };
  return { pessoas: [{ id: contatoDoAdvogado(a)!, nome: a!.escritorio ?? 'Advogado' }], impede: null };
}
const doCasoSql = (tenantId: string, que: QuePapel, deIds: readonly string[]) => sql`tenant_id = ${tenantId}::uuid and que = ${que} and de_id = any(${listaPg(deIds)}::uuid[])`;
const este = (v: DoEndereco) => sql`id = ${v.id}::uuid and tenant_id = ${v.tenantId}::uuid`;
const queAbre = (v: DoEndereco) => sql`${este(v)} and parado_em is null and vence_em > now() and aberturas < ${ABERTURAS_NO_MAXIMO}`;

const sessaoVale = (v: DoEndereco, sessao: string | undefined): boolean => !v.parado && !v.venceu && !!v.sessao && ehEndereco(sessao) && mesmoResumo(v.sessao, resumoDe(sessao));
const fechado = (v: DoEndereco): PapelFechado =>
  papelFechado({
    empresa: v.empresa, nome: v.nome, final: v.whatsapp.slice(-2), valeAte: v.valeAte, hoje: hojeISO(), parado: v.parado, venceu: v.venceu, aberturas: v.aberturas,
    semMaisCodigos: v.codigos >= CODIGOS_NO_MAXIMO, maisNovo: v.ultimoId === v.id ? null : { em: v.ultimoEm, vale: v.ultimoVale }, pediuOutro: v.pediuOutro,
  });
const aberto = (v: DoEndereco): PapelNaPagina => papelNaPagina({ ...v, ...(JSON.parse(decifrar(v.conteudo)) as Conteudo), hoje: hojeISO() });
/** O link que não abre mais: a recusa leva o que a página tem de mostrar no lugar do código. */
function exigirQueAbra(v: DoEndereco): void {
  const link = fechado(v);
  if (link.estado !== 'codigo') throw conflito(link.titulo, 'LINK_NAO_ABRE', { link });
}
