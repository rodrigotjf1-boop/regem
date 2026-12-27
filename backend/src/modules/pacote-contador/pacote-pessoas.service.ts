import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { chaveSegredosDisponivel } from '../../common/cifra-segredo';
import { emailLigado } from '../../common/mailer';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { lerContador, marcaDoContato } from '../agenda-obrigacoes/contador-e-mes';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { CADASTRO_DO_CONTADOR } from '../fiscal-conferencia/fiscal-conferencia.textos';
import { conflito, exigirPresidente, instante, linhas, mudou, naoAchei, quemFaz, recusa, UUID, type Executor, type QuemFaz } from '../governo/governo.comum';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { ConfirmarContatoDto, MudarPessoaDto, PessoaNovaDto, VersaoDto } from './dto/pacote.dto';
import { PacotePinService } from './pacote-pin.service';
import { PacoteRecadosService, type Canal, type Levado, type SituacaoDoRecado } from './pacote-recados.service';
import { NAO_SAIU, PacoteWhatsappService, type CodigoNaPagina, type PorQueNao } from './pacote-whatsapp.service';
import { anotar, auditar, doEscritorio, exigirChave, exigirDisponivel, linkVencido, naVezDaEmpresa, origemDe, SEM_CHAVE } from './pacote.comum';
import type { Impede } from './pacote.envio';
import { codigoDigitado, codigoDoContato, ehEndereco, enderecoDe, mesmoResumo, resumoDe, resumoDoCodigo } from './pacote.link';
import type { Cuida } from './pacote.partes';
import {
  CODIGOS_POR_DIA, deixaDeVer, ERROS_NO_MAXIMO, HORAS_PARA_CONFIRMAR, lerEmail, lerNome, lerWhatsapp, mudaAlgo, mudaOContato, O_QUE_RECEBE, oQueMuda, pedePin, PESSOAS_NO_MAXIMO,
  SEGUNDOS_ENTRE_CODIGOS, situacaoDoContato, type Contato, type OQueMuda, type SituacaoDoContato,
} from './pacote.pessoas';

// QUEM RECEBE O PACOTE: escolher, mudar e tirar da lista, e a própria pessoa confirmar o contato com os dois códigos (PC-3).
//
//  • Só o presidente mexe, e para onde o pacote vai só muda com o PIN de aprovação. Uma mensagem pedindo a troca não troca nada.
//  • O contato novo não vale enquanto os dois códigos, um do e-mail e um do WhatsApp, não forem digitados na página pela pessoa.
//  • O endereço que deixou de valer recebe um aviso, e o link que ele tinha para de abrir.

type Linha = Contato & {
  id: string; chave: string | null; origem: 'tela' | 'cadastro'; versao: number; contatoVersao: number; confirmadoEm: Date | null;
  conferencia: { id: string; erros: boolean; venceu: boolean; venceEm: Date } | null;
};
export type RecadoNaTela = { canal: Canal; situacao: SituacaoDoRecado; frase: string | null };
export type PessoaNaTela = {
  id: string; nome: string; cuida: Cuida; recebe: string; email: string; finalDoWhatsapp: string; situacao: SituacaoDoContato;
  conferidoEm: string | null; esperaAte: string | null; codigos: RecadoNaTela[]; doCadastro: boolean; versao: number;
};
/** O contador que a loja já tem no cadastro (`contador`): aproveitar pede os dois códigos e o PIN, como qualquer contato. */
export type Sugestao = { nome: string; email: string | null; finalDoWhatsapp: string | null; falta: ('email' | 'whatsapp')[]; marca: string };
export type Canais = { email: boolean; whatsapp: 'cloud' | 'qr' | 'sem_whatsapp' };
/** O aviso ao endereço que deixou de valer. Nulo: não havia ninguém conferido para avisar. */
export type AvisoAoAntigo = 'avisado' | 'ainda_nao' | null;
export type RespostaDaPessoa = { pessoa: PessoaNaTela; frase: string; antigo: AvisoAoAntigo };
export type ConferenciaNaPagina = { empresa: string; nome: string; finalDoWhatsapp: string; valeAte: string; restam: number; codigo: CodigoNaPagina };

const CONFIRMADO = { confirmado: true, frase: 'Contato confirmado. O link do próximo pacote chega no seu e-mail.' } as const;

@Injectable()
export class PacotePessoasService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly pin: PacotePinService,
    private readonly recados: PacoteRecadosService,
    private readonly whatsapp: PacoteWhatsappService,
    private readonly auditoria: AuditoriaService,
  ) {}

  // ─── A lista ───────────────────────────────────────────────────────────────────────────────────────────────────────────

  async lista(tenantId: string): Promise<PessoaNaTela[]> {
    return this.naTela(tenantId, await this.ler(this.db, tenantId));
  }

  /** O contador do cadastro, enquanto ele não entrou na lista. */
  async sugestao(tenantId: string): Promise<Sugestao | null> {
    const c = await lerContador(this.db, tenantId);
    if (!c.id || !c.nome) return null;
    const pessoas = linhas(await this.db.execute(sql`select origem, lower(email) as email from pacote_pessoa where tenant_id = ${tenantId}::uuid and removida_em is null`));
    if (pessoas.some((p) => p.origem === 'cadastro' || (c.email && p.email === c.email))) return null;
    return {
      nome: c.nome, email: c.email, finalDoWhatsapp: c.whatsapp?.slice(-2) ?? null, marca: marcaDoContato(c),
      falta: [...(c.email ? [] : ['email' as const]), ...(c.whatsapp ? [] : ['whatsapp' as const])],
    };
  }

  /** Por onde o Regem consegue falar com o escritório hoje. */
  async canais(tenantId: string): Promise<Canais> {
    return { email: emailLigado(), whatsapp: await this.whatsapp.canal(tenantId) };
  }
  /** Sem por onde mandar o link e o código, nada começa: o PIN não se gasta à toa. */
  async exigirCanais(tenantId: string): Promise<void> {
    const falta = semCanal(await this.canais(tenantId));
    if (falta) throw conflito(falta.frase, falta.code);
  }

  // ─── Escolher, mudar e tirar ───────────────────────────────────────────────────────────────────────────────────────────

  async criar(u: AuthUser, corpo: unknown): Promise<RespostaDaPessoa> {
    exigirDisponivel();
    exigirPresidente(u);
    const d = lerPelaPorta(PessoaNovaDto, corpo);
    // O mesmo toque de novo responde o que o primeiro fez, sem gastar o PIN (V149).
    const antes = await this.daChave(this.db, u.tenantId, d);
    if (antes) return this.responder(u.tenantId, antes, []);
    const { dados, origem } = await this.dadosDoPedido(u.tenantId, d);
    exigirChave();
    await this.cabeMais(this.db, u.tenantId, dados.email);
    await this.exigirCanais(u.tenantId);
    await this.pin.conferir(u, 'contato', d.pin);

    const feito = await naVezDaEmpresa(this.db, u.tenantId, async (tx) => {
      const ja = await this.daChave(tx, u.tenantId, d);
      if (ja) return { id: ja, recados: [], nova: false };
      await this.cabeMais(tx, u.tenantId, dados.email);
      const quem = quemFaz(u);
      const [p] = linhas(await tx.execute(sql`
        insert into pacote_pessoa (tenant_id, nome, cuida, email, whatsapp, origem, chave, criada_por, criada_por_nome)
        values (${u.tenantId}::uuid, ${dados.nome}, ${dados.cuida}, ${dados.email}, ${dados.whatsapp}, ${origem}, ${d.chave}::uuid, ${quem.id}::uuid, ${quem.nome}) returning id::text as id`));
      await anotar(tx, u.tenantId, quem, { acao: 'pessoa_nova', pessoaId: p.id, detalhe: { cuida: dados.cuida, origem } });
      return { id: p.id as string, recados: await this.novaConferencia(tx, u.tenantId, quem, p.id, 1), nova: true };
    });
    const levados = await this.recados.levarJa(feito.recados);
    if (feito.nova) await auditar(this.auditoria, u.tenantId, quemFaz(u), 'pessoa', feito.id, { o_que: 'nova' }, origemDe(u));
    return this.responder(u.tenantId, feito.id, levados);
  }

  async mudar(u: AuthUser, id: string, corpo: unknown): Promise<RespostaDaPessoa> {
    exigirDisponivel();
    exigirPresidente(u);
    const d = lerPelaPorta(MudarPessoaDto, corpo);
    const atual = await this.uma(this.db, u.tenantId, id);
    const pedido: Contato = {
      nome: d.nome === undefined ? atual.nome : lerNome(d.nome), cuida: d.cuida ?? atual.cuida,
      email: d.email === undefined ? atual.email : lerEmail(d.email), whatsapp: d.whatsapp === undefined ? atual.whatsapp : lerWhatsapp(d.whatsapp),
    };
    const muda = oQueMuda(atual, pedido);
    if (!mudaAlgo(muda)) return this.responder(u.tenantId, id, []);
    await this.exigirVersao(u.tenantId, atual, d.versao);
    if (muda.email) await this.emailLivre(this.db, u.tenantId, pedido.email, id);
    if (mudaOContato(muda)) {
      exigirChave();
      await this.exigirCanais(u.tenantId);
    }
    if (pedePin(muda)) await this.pin.conferir(u, 'contato', d.pin ?? '');

    const { codigos, avisos } = await naVezDaEmpresa(this.db, u.tenantId, async (tx) => {
      const agora = await this.uma(tx, u.tenantId, id, true);
      if (agora.versao !== d.versao) throw mudou(await this.naTela(u.tenantId, [agora], tx).then((L) => L[0]));
      if (muda.email) await this.emailLivre(tx, u.tenantId, pedido.email, id);
      return this.gravarMudanca(tx, u.tenantId, quemFaz(u), agora, pedido, muda);
    });
    const levados = await this.recados.levarJa([...codigos, ...avisos]);
    await auditar(this.auditoria, u.tenantId, quemFaz(u), mudaOContato(muda) ? 'contato' : 'pessoa', id, { o_que: oQueMudou(muda) }, origemDe(u));
    const avisado = levados.some((l) => avisos.includes(l.id) && l.situacao === 'mandado');
    return this.responder(u.tenantId, id, levados, avisos.length ? (avisado ? 'avisado' : 'ainda_nao') : null);
  }

  private async gravarMudanca(tx: Executor, tenantId: string, quem: QuemFaz, antes: Linha, depois: Contato, muda: OQueMuda): Promise<{ codigos: string[]; avisos: string[] }> {
    const contato = mudaOContato(muda);
    await tx.execute(sql`
      update pacote_pessoa
         set nome = ${depois.nome}, cuida = ${depois.cuida}, email = ${depois.email}, whatsapp = ${depois.whatsapp}, versao = versao + 1, atualizado_em = clock_timestamp()
             ${contato ? sql`, contato_versao = contato_versao + 1, confirmado_em = null` : sql``}
       where id = ${antes.id}::uuid and tenant_id = ${tenantId}::uuid`);
    if (contato) await this.pararLinks(tx, tenantId, antes.id, 'contato');
    else if (deixaDeVer(antes.cuida, depois.cuida)) await this.pararLinks(tx, tenantId, antes.id, 'cuida');
    await anotar(tx, tenantId, quem, {
      acao: contato ? 'contato_mudou' : 'pessoa_mudou', pessoaId: antes.id, detalhe: { ...(muda.cuida ? { cuida: [antes.cuida, depois.cuida] } : {}), mudou: oQueMudou(muda) },
    });
    if (!contato) return { codigos: [], avisos: [] };
    const avisos = antes.confirmadoEm ? await this.avisarOAntigo(tx, tenantId, antes, muda.whatsapp) : [];
    return { codigos: await this.novaConferencia(tx, tenantId, quem, antes.id, antes.contatoVersao + 1), avisos };
  }

  /** Os dois códigos outra vez, ao mesmo contato: não pede PIN, e tem limite. */
  async mandarCodigos(u: AuthUser, id: string, corpo: unknown): Promise<RespostaDaPessoa> {
    exigirDisponivel();
    exigirPresidente(u);
    const d = lerPelaPorta(VersaoDto, corpo);
    const p = await this.uma(this.db, u.tenantId, id);
    await this.exigirVersao(u.tenantId, p, d.versao);
    if (p.confirmadoEm) throw conflito('Este contato já está conferido.', 'JA_CONFERIDO');
    exigirChave();
    await this.exigirCanais(u.tenantId);
    const levar = await naVezDaEmpresa(this.db, u.tenantId, async (tx) => {
      const agora = await this.uma(tx, u.tenantId, id, true);
      if (agora.versao !== d.versao) throw mudou((await this.naTela(u.tenantId, [agora], tx))[0]);
      const [n] = linhas(await tx.execute(sql`
        select count(*)::int as hoje, coalesce(max(criado_em) > clock_timestamp() - make_interval(secs => ${SEGUNDOS_ENTRE_CODIGOS}::int), false) as agora
          from pacote_contato where pessoa_id = ${id}::uuid and tenant_id = ${u.tenantId}::uuid and criado_em > clock_timestamp() - interval '24 hours'`));
      if (n.agora) throw conflito('Os códigos acabaram de sair. Espere um minuto para mandar de novo.', 'ESPERE');
      if (Number(n.hoje) >= CODIGOS_POR_DIA) throw conflito(`Os códigos já foram ${CODIGOS_POR_DIA} vezes hoje. Confira o contato com a pessoa e tente amanhã.`, 'MUITOS_CODIGOS');
      await anotar(tx, u.tenantId, quemFaz(u), { acao: 'codigos_de_novo', pessoaId: id });
      return this.novaConferencia(tx, u.tenantId, quemFaz(u), id, agora.contatoVersao);
    });
    return this.responder(u.tenantId, id, await this.recados.levarJa(levar));
  }

  /** Sai da lista: o contato se apaga, os links param e quem saiu é avisado. O nome fica nos meses que já foram. */
  async remover(u: AuthUser, id: string, corpo: unknown): Promise<{ removida: true }> {
    exigirDisponivel();
    exigirPresidente(u);
    const d = lerPelaPorta(VersaoDto, corpo);
    const levar = await naVezDaEmpresa(this.db, u.tenantId, async (tx) => {
      const p = await this.uma(tx, u.tenantId, id, true, true);
      if (!p.email) return null;
      if (p.versao !== d.versao) throw mudou((await this.naTela(u.tenantId, [p], tx))[0]);
      const quem = quemFaz(u);
      const avisos = p.confirmadoEm ? await this.avisarOAntigo(tx, u.tenantId, p, true) : [];
      await tx.execute(sql`
        update pacote_pessoa set removida_em = clock_timestamp(), removida_por_nome = ${quem.nome}, email = null, whatsapp = null, confirmado_em = null, versao = versao + 1, atualizado_em = clock_timestamp()
         where id = ${id}::uuid and tenant_id = ${u.tenantId}::uuid`);
      await tx.execute(sql`
        update pacote_contato set parado_em = clock_timestamp(), parado_porque = 'removida' where pessoa_id = ${id}::uuid and tenant_id = ${u.tenantId}::uuid and usado_em is null and parado_em is null`);
      await this.pararLinks(tx, u.tenantId, id, 'removida');
      await anotar(tx, u.tenantId, quem, { acao: 'pessoa_saiu', pessoaId: id });
      return avisos;
    });
    if (!levar) return { removida: true };
    await this.recados.levarJa(levar);
    await auditar(this.auditoria, u.tenantId, quemFaz(u), 'pessoa', id, { o_que: 'saiu' }, origemDe(u));
    return { removida: true };
  }

  // ─── A página do contato ───────────────────────────────────────────────────────────────────────────────────────────────

  /** O que a página mostra antes dos códigos. Nulo: o endereço não é de uma conferência viva. Ler não tem efeito nenhum. */
  async conferencia(endereco: string): Promise<ConferenciaNaPagina | null> {
    exigirDisponivel();
    const c = await this.aberta(endereco);
    if (!c) return null;
    const r = (await this.recados.situacoes(this.db, c.tenantId, 'contato_id', [c.id])).find((x) => x.canal === 'whatsapp');
    return {
      empresa: c.empresa, nome: c.nome, finalDoWhatsapp: c.final, valeAte: instante(c.venceEm)!, restam: Math.max(ERROS_NO_MAXIMO - Number(c.erros), 0),
      codigo: await this.whatsapp.naPagina(c.tenantId, r?.situacao === 'mandado', r?.porque ?? null),
    };
  }

  /** O código do WhatsApp outra vez, pedido na página por quem não o recebeu. É o mesmo: ele sai do link, que também é o mesmo. */
  async codigoDeNovo(endereco: string): Promise<CodigoNaPagina> {
    exigirDisponivel();
    const c = await this.aberta(endereco);
    if (!c) throw linkVencido();
    const vez = await this.recados.outraVez(c.tenantId, `contato:${c.id}:whatsapp`);
    if (vez === 'acabou_de_sair') throw conflito('O código acabou de sair. Espere um minuto para pedir outro.', 'ESPERE');
    if (vez === 'vezes_demais') throw conflito('O código já foi pedido vezes demais por aqui. Peça à loja para mandar outro link.', 'MUITOS_CODIGOS');
    const [r] = await this.recados.levarJa([vez.id]);
    return this.whatsapp.naPagina(c.tenantId, r?.situacao === 'mandado', r?.porque ?? null);
  }

  private async aberta(endereco: string): Promise<{ id: string; tenantId: string; empresa: string; nome: string; final: string; venceEm: Date; erros: number } | null> {
    if (!ehEndereco(endereco)) return null;
    const [c] = linhas(await this.db.execute(sql`
      select c.id::text as id, c.tenant_id::text as "tenantId", e.nome as empresa, p.nome, right(p.whatsapp, 2) as final, c.vence_em as "venceEm", c.erros
        from pacote_contato c
        join pacote_pessoa p on p.id = c.pessoa_id and p.tenant_id = c.tenant_id and p.removida_em is null and p.contato_versao = c.contato_versao
        join empresa e on e.id = c.tenant_id and e.deleted_at is null
       where c.link_hash = ${resumoDe(endereco)} and c.usado_em is null and c.parado_em is null and c.vence_em > now()`));
    return c ?? null;
  }

  /** Os dois códigos juntos: errado um deles, a resposta não diz qual. */
  async confirmar(endereco: string, corpo: unknown): Promise<typeof CONFIRMADO> {
    exigirDisponivel();
    if (!ehEndereco(endereco)) throw linkVencido();
    const d = lerPelaPorta(ConfirmarContatoDto, corpo);
    const [doEmail, doWhatsapp] = [codigoDigitado(d.codigoEmail), codigoDigitado(d.codigoWhatsapp)];
    if (!doEmail || !doWhatsapp) throw recusa('Digite os dois códigos, com seis números cada um.', 'CODIGO_FORMATO');
    // A tentativa se conta na mesma instrução que confere o teto: cinco pedidos juntos não viram cinquenta (V98).
    const [c] = linhas(await this.db.execute(sql`
      update pacote_contato c set erros = c.erros + 1
        from pacote_pessoa p, empresa e
       where c.link_hash = ${resumoDe(endereco)} and c.usado_em is null and c.parado_em is null and c.vence_em > now() and c.erros < ${ERROS_NO_MAXIMO}
         and p.id = c.pessoa_id and p.tenant_id = c.tenant_id and p.removida_em is null and p.contato_versao = c.contato_versao and e.id = c.tenant_id and e.deleted_at is null
      returning c.id::text as id, c.tenant_id::text as "tenantId", c.pessoa_id::text as "pessoaId", c.contato_versao as "contatoVersao", c.email_codigo_hash as "doEmail",
                c.whatsapp_codigo_hash as "doWhatsapp", c.erros, p.nome`));
    const resumos = { doEmail: resumoDoCodigo(endereco, doEmail), doWhatsapp: resumoDoCodigo(endereco, doWhatsapp) };
    if (!c) return this.jaConfirmado(endereco, resumos);
    const certos = [mesmoResumo(c.doEmail, resumos.doEmail), mesmoResumo(c.doWhatsapp, resumos.doWhatsapp)];
    if (!certos.every(Boolean)) return this.erraram(c);

    const primeiro = await naVezDaEmpresa(this.db, c.tenantId, async (tx) => {
      const [usado] = linhas(await tx.execute(sql`
        update pacote_contato set usado_em = clock_timestamp(), erros = erros - 1 where id = ${c.id}::uuid and usado_em is null and parado_em is null returning id`));
      if (!usado) return false;
      const [pessoa] = linhas(await tx.execute(sql`
        update pacote_pessoa set confirmado_em = clock_timestamp(), versao = versao + 1, atualizado_em = clock_timestamp()
         where id = ${c.pessoaId}::uuid and tenant_id = ${c.tenantId}::uuid and removida_em is null and contato_versao = ${c.contatoVersao} returning nome`));
      if (!pessoa) throw linkVencido();
      await anotar(tx, c.tenantId, doEscritorio(pessoa.nome), { acao: 'contato_conferido', pessoaId: c.pessoaId });
      return true;
    });
    if (!primeiro) return this.jaConfirmado(endereco, resumos);
    await auditar(this.auditoria, c.tenantId, doEscritorio(c.nome), 'contato', c.pessoaId, { o_que: 'conferido' }, 'pagina');
    return CONFIRMADO;
  }

  /** O segundo toque de quem acabou de confirmar, com os mesmos códigos: a resposta do primeiro (V149). */
  private async jaConfirmado(endereco: string, r: { doEmail: string; doWhatsapp: string }): Promise<typeof CONFIRMADO> {
    const ja = linhas(await this.db.execute(sql`
      select 1 from pacote_contato c join pacote_pessoa p on p.id = c.pessoa_id and p.tenant_id = c.tenant_id and p.contato_versao = c.contato_versao and p.confirmado_em is not null
       where c.link_hash = ${resumoDe(endereco)} and c.usado_em is not null and c.email_codigo_hash = ${r.doEmail} and c.whatsapp_codigo_hash = ${r.doWhatsapp}`));
    if (!ja.length) throw linkVencido();
    return CONFIRMADO;
  }

  private async erraram(c: { id: string; tenantId: string; pessoaId: string; nome: string; erros: number }): Promise<never> {
    const restam = Math.max(ERROS_NO_MAXIMO - Number(c.erros), 0);
    if (!restam) {
      await naVezDaEmpresa(this.db, c.tenantId, async (tx) => {
        const [parou] = linhas(await tx.execute(sql`
          update pacote_contato set parado_em = clock_timestamp(), parado_porque = 'erros' where id = ${c.id}::uuid and usado_em is null and parado_em is null returning id`));
        if (parou) await anotar(tx, c.tenantId, doEscritorio(c.nome), { acao: 'contato_parou', pessoaId: c.pessoaId });
      });
      await auditar(this.auditoria, c.tenantId, doEscritorio(c.nome), 'contato', c.pessoaId, { o_que: 'parou' }, 'pagina');
      throw recusa('Os códigos foram errados 5 vezes. Este link parou, e a loja vê isso no Regem.', 'CODIGO_PARADO', { restam });
    }
    throw recusa(`Um dos códigos não confere. ${restam === 1 ? 'Resta 1 tentativa' : `Restam ${restam} tentativas`}.`, 'CODIGO_ERRADO', { restam });
  }

  // ─── As peças ──────────────────────────────────────────────────────────────────────────────────────────────────────────

  private async dadosDoPedido(tenantId: string, d: PessoaNovaDto): Promise<{ dados: Contato; origem: 'tela' | 'cadastro' }> {
    if (d.cadastro === undefined) return { origem: 'tela', dados: escrito(d) };
    const c = await lerContador(this.db, tenantId);
    if (!c.id || !c.nome) throw conflito('Não há contador no cadastro. Escreva o contato aqui.', 'SEM_CADASTRO', { onde: CADASTRO_DO_CONTADOR });
    if (marcaDoContato(c) !== d.cadastro) throw mudou(await this.sugestao(tenantId));
    if (d.nome !== undefined || (d.email !== undefined && c.email) || (d.whatsapp !== undefined && c.whatsapp))
      throw recusa('O cadastro já tem este contato. Para usar outro, escreva a pessoa.', 'CADASTRO_JA_TEM');
    return { origem: 'cadastro', dados: { nome: lerNome(c.nome), cuida: d.cuida, email: lerEmail(c.email ?? d.email), whatsapp: c.whatsapp ?? lerWhatsapp(d.whatsapp) } };
  }

  /** A pessoa que esta mesma tentativa já criou. Com outros dados, não é a mesma tentativa. */
  private async daChave(ex: Executor, tenantId: string, d: PessoaNovaDto): Promise<string | null> {
    const [p] = linhas(await ex.execute(sql`select id::text as id, nome, cuida, email, whatsapp, origem from pacote_pessoa where tenant_id = ${tenantId}::uuid and chave = ${d.chave}::uuid`));
    if (!p) return null;
    const igual = d.cadastro !== undefined ? p.origem === 'cadastro' && p.cuida === d.cuida : p.origem === 'tela' && !mudaAlgo(oQueMuda(p as Contato, escrito(d)));
    if (!igual) throw conflito('Esta pessoa já foi incluída com outros dados. Confira a lista.', 'CHAVE_USADA');
    return p.id;
  }

  private async cabeMais(ex: Executor, tenantId: string, email: string): Promise<void> {
    const [n] = linhas(await ex.execute(sql`select count(*)::int as n from pacote_pessoa where tenant_id = ${tenantId}::uuid and removida_em is null`));
    if (Number(n.n) >= PESSOAS_NO_MAXIMO) throw conflito(`O pacote vai para até ${PESSOAS_NO_MAXIMO} pessoas. Tire uma da lista antes.`, 'PESSOAS_NO_MAXIMO');
    await this.emailLivre(ex, tenantId, email, null);
  }
  private async emailLivre(ex: Executor, tenantId: string, email: string, menos: string | null): Promise<void> {
    const outra = linhas(await ex.execute(sql`
      select 1 from pacote_pessoa where tenant_id = ${tenantId}::uuid and removida_em is null and lower(email) = ${email} and id is distinct from ${menos}::uuid limit 1`));
    if (outra.length) throw conflito('Outra pessoa da lista já recebe neste e-mail.', 'EMAIL_REPETIDO');
  }
  private async exigirVersao(tenantId: string, p: Linha, versao: number): Promise<void> {
    if (p.versao !== versao) throw mudou((await this.naTela(tenantId, [p]))[0]);
  }

  /** O link e os códigos novos de um contato; os de antes param. Devolve os recados a levar depois do commit. */
  private async novaConferencia(tx: Executor, tenantId: string, quem: QuemFaz, pessoaId: string, contatoVersao: number): Promise<string[]> {
    await tx.execute(sql`
      update pacote_contato set parado_em = clock_timestamp(), parado_porque = 'outro' where pessoa_id = ${pessoaId}::uuid and tenant_id = ${tenantId}::uuid and usado_em is null and parado_em is null`);
    const id = randomUUID();
    const endereco = enderecoDe(id);
    await tx.execute(sql`
      insert into pacote_contato (id, tenant_id, pessoa_id, contato_versao, link_hash, email_codigo_hash, whatsapp_codigo_hash, vence_em, pedido_por, pedido_por_nome)
      values (${id}::uuid, ${tenantId}::uuid, ${pessoaId}::uuid, ${contatoVersao}, ${resumoDe(endereco)}, ${resumoDoCodigo(endereco, codigoDoContato(id, 'email'))},
              ${resumoDoCodigo(endereco, codigoDoContato(id, 'whatsapp'))}, clock_timestamp() + make_interval(hours => ${HORAS_PARA_CONFIRMAR}::int), ${quem.id}::uuid, ${quem.nome})`);
    const recados: string[] = [];
    for (const canal of ['email', 'whatsapp'] as const)
      recados.push(await this.recados.porNaFila(tx, tenantId, { canal, tipo: 'contato', pessoaId, contatoId: id, chave: `contato:${id}:${canal}` }));
    return recados;
  }

  /** Ao e-mail de antes, sempre; ao WhatsApp de antes, quando foi ele que mudou. */
  private async avisarOAntigo(tx: Executor, tenantId: string, antes: Linha, doWhatsapp: boolean): Promise<string[]> {
    const avisos: string[] = [];
    for (const [canal, para] of [['email', antes.email], ...(doWhatsapp ? [['whatsapp', antes.whatsapp]] : [])] as [Canal, string][])
      avisos.push(await this.recados.porNaFila(tx, tenantId, { canal, tipo: 'contato_mudou', pessoaId: antes.id, para, texto: antes.nome, chave: `mudou:${antes.id}:${antes.versao}:${canal}` }));
    return avisos;
  }

  private async pararLinks(tx: Executor, tenantId: string, pessoaId: string, porque: 'contato' | 'cuida' | 'removida'): Promise<void> {
    await tx.execute(sql`
      update pacote_envio set parado_em = clock_timestamp(), parado_porque = ${porque}, codigo_hash = null, codigo_vence_em = null
       where pessoa_id = ${pessoaId}::uuid and tenant_id = ${tenantId}::uuid and parado_em is null`);
  }

  private async uma(ex: Executor, tenantId: string, id: string, travar = false, comASaida = false): Promise<Linha> {
    if (travar && UUID.test(id)) await ex.execute(sql`select 1 from pacote_pessoa where id = ${id}::uuid and tenant_id = ${tenantId}::uuid for update`);
    const [p] = UUID.test(id) ? await this.ler(ex, tenantId, id, comASaida) : [];
    if (!p) throw naoAchei('Esta pessoa não está na lista de quem recebe.', 'PESSOA_NAO_ENCONTRADA');
    return p;
  }

  private async ler(ex: Executor, tenantId: string, id: string | null = null, comASaida = false): Promise<Linha[]> {
    const r = linhas(await ex.execute(sql`
      select p.id::text as id, p.nome, p.cuida, p.email, p.whatsapp, p.chave::text as chave, p.origem, p.versao, p.contato_versao as "contatoVersao", p.confirmado_em as "confirmadoEm",
             c.id::text as "conferenciaId", c.vence_em as "venceEm", c.vence_em <= now() as venceu, c.parado_porque = 'erros' as "porErros"
        from pacote_pessoa p
        left join lateral (
          select c.id, c.vence_em, c.parado_porque from pacote_contato c
           where c.pessoa_id = p.id and c.tenant_id = p.tenant_id and c.contato_versao = p.contato_versao order by c.criado_em desc, c.id desc limit 1) c on true
       where p.tenant_id = ${tenantId}::uuid ${comASaida ? sql`` : sql`and p.removida_em is null`} ${id ? sql`and p.id = ${id}::uuid` : sql``}
       order by p.criado_em, p.id`));
    return r.map((p) => ({
      id: p.id, nome: p.nome, cuida: p.cuida, email: p.email, whatsapp: p.whatsapp, chave: p.chave, origem: p.origem, versao: Number(p.versao), contatoVersao: Number(p.contatoVersao),
      confirmadoEm: p.confirmadoEm ? new Date(p.confirmadoEm) : null,
      conferencia: p.conferenciaId ? { id: p.conferenciaId, erros: !!p.porErros, venceu: !!p.venceu, venceEm: new Date(p.venceEm) } : null,
    }));
  }

  private async naTela(tenantId: string, pessoas: readonly Linha[], ex: Executor = this.db): Promise<PessoaNaTela[]> {
    const esperam = pessoas.filter((p) => !p.confirmadoEm && p.conferencia);
    const recados = await this.recados.situacoes(ex, tenantId, 'contato_id', esperam.map((p) => p.conferencia!.id));
    return pessoas.map((p) => {
      const situacao = situacaoDoContato(p);
      return {
        id: p.id, nome: p.nome, cuida: p.cuida, recebe: O_QUE_RECEBE[p.cuida], email: p.email, finalDoWhatsapp: p.whatsapp.slice(-2), situacao,
        conferidoEm: p.confirmadoEm?.toISOString() ?? null, esperaAte: situacao === 'esperando' ? p.conferencia!.venceEm.toISOString() : null,
        codigos: situacao === 'esperando' ? recados.filter((r) => r.de === p.conferencia!.id).map((r) => ({ canal: r.canal, situacao: r.situacao, frase: fraseDoRecado(r) })) : [],
        doCadastro: p.origem === 'cadastro', versao: p.versao,
      };
    });
  }

  private async responder(tenantId: string, id: string, levados: readonly Levado[], antigo: AvisoAoAntigo = null): Promise<RespostaDaPessoa> {
    const [pessoa] = await this.naTela(tenantId, await this.ler(this.db, tenantId, id));
    if (!pessoa) throw naoAchei('Esta pessoa não está na lista de quem recebe.', 'PESSOA_NAO_ENCONTRADA');
    return { pessoa, antigo, frase: levados.length ? fraseDosCodigos(pessoa.codigos, antigo) : 'Salvo.' };
  }
}

const escrito = (d: PessoaNovaDto): Contato => ({ nome: lerNome(d.nome), cuida: d.cuida, email: lerEmail(d.email), whatsapp: lerWhatsapp(d.whatsapp) });
const oQueMudou = (m: OQueMuda): string[] => Object.keys(m).filter((k) => m[k as keyof OQueMuda]);

/** O que falta para o Regem falar com o escritório: a tela diz antes de alguém digitar o PIN. Nulo: nada. */
export function semCanal(c: Canais): Impede | null {
  if (!chaveSegredosDisponivel()) return { code: 'SEM_CHAVE', frase: SEM_CHAVE };
  if (!c.email) return { code: 'SEM_EMAIL', frase: 'O Regem ainda não manda e-mail neste servidor. Fale com o suporte.' };
  return c.whatsapp === 'sem_whatsapp' ? { code: 'SEM_WHATSAPP', frase: NAO_SAIU.sem_whatsapp } : null;
}

// ─── O que a pessoa lê ───────────────────────────────────────────────────────────────────────────────────────────────────

const EMAIL_NAO_SAIU = 'O e-mail ainda não saiu. O Regem tenta de novo sozinho.';
/** Nulo: saiu. */
export function fraseDoRecado(r: Pick<Levado, 'canal' | 'situacao' | 'porque'>): string | null {
  if (r.situacao === 'mandado') return null;
  const email = r.canal === 'email';
  if (email && (r.situacao === 'desistiu' || r.situacao === 'nao_se_sabe')) return 'O e-mail não saiu. Confira o endereço e mande de novo.';
  // Quem tocou duas vezes pergunta com o recado do primeiro toque ainda a caminho.
  if (r.situacao === 'mandando' || !r.porque) return email ? 'O e-mail está saindo.' : 'O WhatsApp está saindo.';
  if (email) return EMAIL_NAO_SAIU;
  return NAO_SAIU[r.porque as PorQueNao] ?? NAO_SAIU.recusado;
}
/** O que saiu e o que não saiu, sem prometer o que não aconteceu. */
export function fraseDosCodigos(codigos: readonly RecadoNaTela[], antigo: AvisoAoAntigo): string {
  const faltou = codigos.filter((c) => c.frase).map((c) => c.frase!);
  if (faltou.length) return faltou.join(' ');
  if (!antigo) return 'Códigos mandados. O contato vale quando os dois forem digitados.';
  return `Códigos mandados ao contato novo. ${antigo === 'avisado' ? 'O antigo foi avisado.' : 'O aviso ao antigo ainda não saiu, e o Regem tenta de novo sozinho.'}`;
}
