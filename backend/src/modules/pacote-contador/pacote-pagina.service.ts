import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { hojeISO } from '../../common/data';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { conflito, exigirPresidente, linhas, naoAchei, recusa, type Executor } from '../governo/governo.comum';
import { AbrirDto, MandarDeVoltaDto, PerguntarDto } from './dto/pacote.dto';
import { lerAjustes } from './pacote-ajustes.service';
import { PacoteAvulsoService, type PapelAberto, type PapelAnotado, type PapelNoLink } from './pacote-avulso.service';
import { PacoteBaixarService, type Entrega } from './pacote-baixar.service';
import { PacoteMesService } from './pacote-mes.service';
import { PacotePessoasService, type ConferenciaNaPagina } from './pacote-pessoas.service';
import { PacoteVoltaService, type ArquivoMandado } from './pacote-volta.service';
import { PacoteWhatsappService, type CodigoNaPagina } from './pacote-whatsapp.service';
import { avisosDaPagina } from './pacote.composicao';
import { anotar, auditar, doEscritorio, exigirDisponivel, fechou, linkVencido, naVezDaEmpresa, semCodigo } from './pacote.comum';
import { historicoDe, lerArquivos, lerConteudos } from './pacote.guardado';
import { codigoDigitado, ehEndereco, mesmoResumo, novaSessao, novoCodigoDaPagina, resumoDe, resumoDoCodigo } from './pacote.link';
import { linkNaPagina, paginaDoEscritorio, type LinkNaPagina, type PaginaDoEscritorio } from './pacote.pagina';
import { cuidaDe, PARTE, PARTES, partesDoMes, type Cuida, type ParteId } from './pacote.partes';
import { ERROS_NO_MAXIMO, SEGUNDOS_ENTRE_CODIGOS } from './pacote.pessoas';
import { valeAte } from './pacote.prazos';
import { MINUTOS_DO_CODIGO, whatsappDoCodigo } from './pacote.recados';
import {
  ABERTURAS_NO_MAXIMO, CODIGOS_NO_MAXIMO, HORAS_DA_SESSAO, partesDoLink, quemRecebeu, situacaoDoLink, type Historico, type PorQueParou,
} from './pacote.recebimento';
import { avisosJuntos } from './pacote.retrato';
import { daPessoa } from './pacote.textos';
import { ARQUIVOS_POR_VEZ, deVolta, podeMandar, resumoDaEntrega, type Entregue } from './pacote.volta';

// A PÁGINA QUE O ESCRITÓRIO ABRE (PC-3, PC-4 e PC-10). Sem login: a prova é o endereço, que foi por e-mail, com o código, que vai pelo WhatsApp.
//
//  • Ler o endereço não tem efeito nenhum: o correio de muita gente abre os links antes da pessoa. Só o toque pede o código, e só o código certo conta uma abertura.
//  • A tentativa se conta na mesma instrução que confere o teto (V98). Na quinta errada o link para, e a loja vê.
//  • O código certo abre uma sessão curta. O que ela mostra, baixa e confirma é o do link dela: outra parte, outro mês e outra empresa não existem (V130).
//  • Nem o endereço, nem o código, nem a sessão ficam escritos: o banco guarda o resumo de cada um, e o log, nada (V127).
//  • O endereço que não é de um mês pode ser o de um papel avulso (`pacote-avulso.service.ts`): o mesmo código, e no lugar das partes o texto que a loja mandou.

const PERGUNTAS_NO_MES = 20;

export type NaPagina =
  | ({ tipo: 'contato' } & ConferenciaNaPagina)
  | ({ tipo: 'mes' } & LinkNaPagina)
  | { tipo: 'mes'; estado: 'aberta'; pagina: PaginaDoEscritorio }
  | PapelNoLink;
/** `sessao` volta em cada pedido, no cabeçalho `x-pacote-sessao`. */
export type Aberta = { sessao: string; ate: string; pagina: PaginaDoEscritorio };
export type Anotado = { frase: string; pagina: PaginaDoEscritorio };
/** `arquivos`: o que houve com cada um, na ordem em que foram escolhidos. */
export type Mandado = Anotado & { arquivos: Entregue[] };

type DoEndereco = {
  id: string; tenantId: string; mesId: string; pessoaId: string; empresa: string; mes: string; nome: string; cuida: Cuida; whatsapp: string; partes: ParteId[]; valeAte: string;
  venceu: boolean; parado: PorQueParou | null; aberturas: number; erros: number; codigos: number;
  /** O link mais novo desta pessoa neste mês: este mesmo, ou o que veio depois. */
  ultimoId: string; ultimoEm: Date; ultimoVale: boolean; pediuOutro: boolean;
};

@Injectable()
export class PacotePaginaService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly mes: PacoteMesService,
    private readonly pessoas: PacotePessoasService,
    private readonly whatsapp: PacoteWhatsappService,
    private readonly baixar: PacoteBaixarService,
    private readonly auditoria: AuditoriaService,
    private readonly avulso: PacoteAvulsoService,
    private readonly volta: PacoteVoltaService,
  ) {}

  // ─── Abrir ────────────────────────────────────────────────────────────────────────────

  /** Em que pé está o endereço ou, com a sessão, a página. */
  async ver(endereco: string, sessao?: string): Promise<NaPagina> {
    exigirDisponivel();
    const v = await this.doEndereco(endereco);
    if (!v) {
      const papel = await this.avulso.ver(endereco, sessao);
      if (papel) return papel;
      const contato = await this.pessoas.conferencia(endereco);
      if (!contato) throw linkVencido();
      return { tipo: 'contato', ...contato };
    }
    return (await this.sessaoVale(v, sessao)) ? { tipo: 'mes', estado: 'aberta', pagina: await this.doLink(v) } : { tipo: 'mes', ...fechado(v) };
  }

  /** Manda o código ao WhatsApp da pessoa. O do contato novo, que confirma o número, também se pede por aqui. */
  async codigo(endereco: string): Promise<CodigoNaPagina> {
    exigirDisponivel();
    const v = await this.doEndereco(endereco);
    if (!v) return (await this.avulso.codigo(endereco)) ?? this.pessoas.codigoDeNovo(endereco);
    exigirQueAbra(v);
    const codigo = novoCodigoDaPagina();
    const resumo = resumoDoCodigo(endereco, codigo);
    // A vez de mandar se toma antes da rede: dois toques juntos mandam um código (V141).
    const [vez] = linhas(await this.db.execute(sql`
      update pacote_envio
         set codigo_hash = ${resumo}, codigo_vence_em = clock_timestamp() + make_interval(mins => ${MINUTOS_DO_CODIGO}::int), codigo_pedido_em = clock_timestamp(), codigos = codigos + 1
       where id = ${v.id}::uuid and tenant_id = ${v.tenantId}::uuid and parado_em is null and vence_em > now() and aberturas < ${ABERTURAS_NO_MAXIMO} and codigos < ${CODIGOS_NO_MAXIMO}
         and (codigo_pedido_em is null or codigo_pedido_em < clock_timestamp() - make_interval(secs => ${SEGUNDOS_ENTRE_CODIGOS}::int)) returning id`));
    if (!vez) {
      exigirQueAbra((await this.doEndereco(endereco)) ?? v);
      throw conflito('O código acabou de sair. Espere um minuto para pedir outro.', 'ESPERE');
    }
    const d = await this.whatsapp.mandar(v.tenantId, v.whatsapp, whatsappDoCodigo({ empresa: v.empresa, mes: v.mes, codigo }));
    // O que não saiu não faz esperar: quem mandou o "oi" pede de novo na hora. O que talvez tenha saído continua valendo.
    if (d.situacao !== 'mandado')
      await this.db.execute(sql`
        update pacote_envio set codigo_pedido_em = null ${d.situacao === 'recusado' ? sql`, codigo_hash = null, codigo_vence_em = null` : sql``}
         where id = ${v.id}::uuid and tenant_id = ${v.tenantId}::uuid and codigo_hash = ${resumo}`);
    return this.whatsapp.naPagina(v.tenantId, d.situacao === 'mandado', d.situacao === 'mandado' ? null : d.porque);
  }

  /** O código certo conta uma abertura, zera os errados e devolve a sessão. Ele vale uma vez. */
  async abrir(endereco: string, corpo: unknown): Promise<Aberta | PapelAberto> {
    exigirDisponivel();
    const codigo = codigoDigitado(lerPelaPorta(AbrirDto, corpo).codigo);
    if (!codigo) throw recusa('Digite os seis números do código.', 'CODIGO_FORMATO');
    const v = await this.doEndereco(endereco);
    if (!v) return this.avulso.abrir(endereco, codigo);
    exigirQueAbra(v);
    const daqui = sql`id = ${v.id}::uuid and tenant_id = ${v.tenantId}::uuid`;
    const [t] = linhas(await this.db.execute(sql`
      update pacote_envio set erros = erros + 1
       where ${daqui} and parado_em is null and vence_em > now() and aberturas < ${ABERTURAS_NO_MAXIMO} and erros < ${ERROS_NO_MAXIMO} and codigo_vence_em > clock_timestamp()
      returning codigo_hash as codigo, erros`));
    if (!t) {
      const agora = await this.exigirLink(endereco);
      exigirQueAbra(agora);
      if (agora.erros >= ERROS_NO_MAXIMO) throw await this.errou(agora, agora.erros);
      throw semCodigo();
    }
    const resumo = resumoDoCodigo(endereco, codigo);
    if (!mesmoResumo(t.codigo, resumo)) throw await this.errou(v, Number(t.erros));

    const sessao = novaSessao();
    const abriu = await naVezDaEmpresa(this.db, v.tenantId, async (tx) => {
      const [a] = linhas(await tx.execute(sql`
        update pacote_envio set aberturas = aberturas + 1, erros = 0, codigo_hash = null, codigo_vence_em = null
         where ${daqui} and codigo_hash = ${resumo} and parado_em is null and vence_em > now() and aberturas < ${ABERTURAS_NO_MAXIMO} returning aberturas`));
      if (!a) return null;
      const [nova] = linhas(await tx.execute(sql`
        insert into pacote_abertura (tenant_id, envio_id, numero, sessao_hash, sessao_vence_em)
        values (${v.tenantId}::uuid, ${v.id}::uuid, ${a.aberturas}, ${resumoDe(sessao)}, clock_timestamp() + make_interval(hours => ${HORAS_DA_SESSAO}::int)) returning sessao_vence_em as ate`));
      await anotar(tx, v.tenantId, doEscritorio(v.nome), { acao: 'abriu', mesId: v.mesId, pessoaId: v.pessoaId, detalhe: { vez: Number(a.aberturas) } });
      return new Date(nova.ate);
    });
    if (!abriu) {
      // O outro toque com o mesmo código abriu primeiro. O código estava certo: a tentativa não conta como errada.
      await this.db.execute(sql`update pacote_envio set erros = greatest(erros - 1, 0) where ${daqui}`);
      exigirQueAbra(await this.exigirLink(endereco));
      throw semCodigo();
    }
    return { sessao, ate: abriu.toISOString(), pagina: await this.doLink(v) };
  }

  /** Conta o que resta. Na última, o link para, com a trilha e a auditoria: é assim que a loja fica sabendo. */
  private async errou(v: DoEndereco, erros: number) {
    const restam = Math.max(ERROS_NO_MAXIMO - erros, 0);
    if (restam) return recusa(`O código não confere. ${restam === 1 ? 'Resta 1 tentativa' : `Restam ${restam} tentativas`}.`, 'CODIGO_ERRADO', { restam });
    const parou = await naVezDaEmpresa(this.db, v.tenantId, async (tx) => {
      const [foi] = linhas(await tx.execute(sql`
        update pacote_envio set parado_em = clock_timestamp(), parado_porque = 'erros', codigo_hash = null, codigo_vence_em = null
         where id = ${v.id}::uuid and tenant_id = ${v.tenantId}::uuid and parado_em is null returning id`));
      if (foi) await anotar(tx, v.tenantId, doEscritorio(v.nome), { acao: 'link_parou', mesId: v.mesId, pessoaId: v.pessoaId });
      return !!foi;
    });
    if (parou) await this.registrar(v, 'link', { o_que: 'parou' });
    return recusa('O código foi errado 5 vezes. Este link parou, e a loja vê isso no Regem.', 'CODIGO_PARADO', { restam });
  }

  /** "Pedir outro link", de quem tem um que não abre mais. A loja vê na tela do pacote; nada é mandado por aqui. */
  async pedirOutro(endereco: string): Promise<{ frase: string }> {
    exigirDisponivel();
    const v = await this.doEndereco(endereco);
    if (!v) return this.avulso.pedirOutro(endereco);
    const { estado, outro, texto } = fechado(v);
    if (!outro.pode) throw conflito(estado === 'codigo' ? 'Este link ainda abre. É só pedir o código.' : texto, 'AINDA_ABRE');
    const novo = await naVezDaEmpresa(this.db, v.tenantId, async (tx) => {
      const [foi] = linhas(await tx.execute(sql`
        update pacote_envio set pediu_outro_em = clock_timestamp() where id = ${v.ultimoId}::uuid and tenant_id = ${v.tenantId}::uuid and pediu_outro_em is null returning id`));
      if (foi) await anotar(tx, v.tenantId, doEscritorio(v.nome), { acao: 'pediu_outro_link', mesId: v.mesId, pessoaId: v.pessoaId });
      return !!foi;
    });
    if (novo) await this.registrar(v, 'link', { o_que: 'pediu_outro' });
    return { frase: 'Pedido mandado. A loja vê no Regem, e o link novo chega no seu e-mail.' };
  }

  // ─── Com a página aberta ─────────────────────────────────────────────────────────────────────────

  /** Um toque confirma tudo o que a página mostrou: o mês e as correções das partes dela. */
  async recebi(endereco: string, sessao: string | undefined): Promise<Anotado | PapelAnotado> {
    exigirDisponivel();
    const papel = await this.avulso.recebi(endereco, sessao);
    if (papel) return papel;
    const v = await this.comSessao(endereco, sessao);
    const novos = await naVezDaEmpresa(this.db, v.tenantId, async (tx) => {
      const h = await this.exigirAberto(tx, v);
      const q = quemRecebeu(h).find((x) => x.id === v.pessoaId)!;
      const faltam = [...(q.confirmouEm ? [] : [null]), ...q.correcoes.filter((c) => !c.confirmouEm).map((c) => c.id)];
      for (const correcao of faltam)
        await tx.execute(sql`
          insert into pacote_recibo (tenant_id, mes_id, pessoa_id, correcao_id, envio_id)
          values (${v.tenantId}::uuid, ${v.mesId}::uuid, ${v.pessoaId}::uuid, ${correcao}::uuid, ${v.id}::uuid) on conflict do nothing`);
      if (faltam.length)
        await anotar(tx, v.tenantId, doEscritorio(v.nome), { acao: 'recebido', mesId: v.mesId, pessoaId: v.pessoaId, detalhe: { mes: faltam.includes(null), correcoes: faltam.filter(Boolean).length } });
      return faltam;
    });
    if (novos.length) await this.registrar(v, 'recibo');
    return { frase: novos.length && !novos.includes(null) ? 'Anotado. A loja já sabe que a correção chegou.' : 'Anotado. A loja já sabe que o pacote chegou.', pagina: await this.doLink(v) };
  }

  /** "Falta uma coisa": a loja vê na tela do pacote, e a resposta volta por esta página. */
  async perguntar(endereco: string, sessao: string | undefined, corpo: unknown): Promise<Anotado> {
    const v = await this.comSessao(endereco, sessao);
    const d = lerPelaPorta(PerguntarDto, corpo);
    const texto = daPessoa(d.texto, 1000);
    if (texto.length < 2) throw recusa('Escreva o que falta.', 'SEM_TEXTO');
    const nova = await naVezDaEmpresa(this.db, v.tenantId, async (tx) => {
      await this.exigirAberto(tx, v);
      const [ja] = linhas(await tx.execute(sql`select texto from pacote_pergunta where envio_id = ${v.id}::uuid and tenant_id = ${v.tenantId}::uuid and chave = ${d.chave}::uuid`));
      if (ja) {
        if (ja.texto !== texto) throw conflito('Este toque já foi usado para outra pergunta. Escreva de novo.', 'CHAVE_USADA');
        return false;
      }
      const [{ n }] = linhas(await tx.execute(sql`
        select count(*)::int as n from pacote_pergunta where mes_id = ${v.mesId}::uuid and tenant_id = ${v.tenantId}::uuid and pessoa_id = ${v.pessoaId}::uuid`));
      if (Number(n) >= PERGUNTAS_NO_MES) throw conflito(`Já foram ${PERGUNTAS_NO_MES} perguntas neste mês. Fale com a loja pelo telefone que você já tem.`, 'MUITAS_PERGUNTAS');
      await tx.execute(sql`
        insert into pacote_pergunta (tenant_id, mes_id, pessoa_id, envio_id, chave, texto)
        values (${v.tenantId}::uuid, ${v.mesId}::uuid, ${v.pessoaId}::uuid, ${v.id}::uuid, ${d.chave}::uuid, ${texto})`);
      await anotar(tx, v.tenantId, doEscritorio(v.nome), { acao: 'pergunta', mesId: v.mesId, pessoaId: v.pessoaId });
      return true;
    });
    if (nova) await this.registrar(v, 'pergunta');
    return { frase: 'Mandado. A resposta aparece aqui.', pagina: await this.doLink(v) };
  }

  /** Antes de o arquivo ser lido (`pacote.volta-envio.ts`): a página está aberta, a loja recebe por aqui e o link tem vez hoje. O papel avulso não recebe arquivo. */
  async vezDeMandar(endereco: string, sessao: string | undefined): Promise<void> {
    const v = await this.comSessao(endereco, sessao);
    await this.volta.tomarAVezDeMandar(v.tenantId, v.id);
  }

  /** "Mandar à loja": as guias e os contracheques. Cada arquivo tem a sua resposta, e a loja confere antes de lançar. */
  async mandarDeVolta(endereco: string, sessao: string | undefined, corpo: unknown, arquivos: readonly ArquivoMandado[] | undefined): Promise<Mandado> {
    const v = await this.comSessao(endereco, sessao);
    const { tipo } = lerPelaPorta(MandarDeVoltaDto, corpo ?? {});
    if (!podeMandar(v.cuida, tipo)) throw recusa('Quem manda os contracheques é a pessoa que cuida da folha.', 'NAO_E_DESTA_PESSOA');
    const L = (arquivos ?? []).filter((a) => a?.buffer);
    if (!L.length) throw recusa('Escolha o arquivo.', 'SEM_ARQUIVO');
    if (L.length > ARQUIVOS_POR_VEZ) throw recusa(`São até ${ARQUIVOS_POR_VEZ} arquivos por vez.`, 'ENVIO_INVALIDO');
    const de = { tenantId: v.tenantId, mesId: v.mesId, envioId: v.id, pessoaId: v.pessoaId, nome: v.nome, cuida: v.cuida };
    const { arquivos: foram, novos } = await this.volta.receber(de, tipo, L, (tx) => this.exigirAberto(tx, v));
    if (novos) await this.registrar(v, 'volta', { o_que: 'chegou' });
    return { frase: resumoDaEntrega(foram), arquivos: foram, pagina: await this.doLink(v) };
  }

  async arquivo(endereco: string, sessao: string | undefined, id: string): Promise<Entrega> {
    exigirDisponivel();
    const papel = await this.avulso.arquivo(endereco, sessao, id);
    if (papel) return this.baixar.naVaga('um papel avulso', `papel:${papel.de}`, async () => ({ nome: papel.nome, mime: papel.mime, bytes: await papel.abrir() }));
    const v = await this.comSessao(endereco, sessao);
    return this.baixar.um(v.tenantId, { id: v.mesId, mes: v.mes, empresa: v.empresa }, v.partes, id, `link:${v.id}`);
  }
  async tudo(endereco: string, sessao: string | undefined): Promise<Entrega> {
    const v = await this.comSessao(endereco, sessao);
    return this.baixar.tudo(v.tenantId, { id: v.mesId, mes: v.mes, empresa: v.empresa }, v.partes, `link:${v.id}`);
  }

  // ─── O presidente olha pela mesma página ────────────────────────────────────────────────────────────

  /** "Ver como o contador vê": antes do envio, com o que iria agora; depois, com o que foi a essa pessoa. Daqui não se baixa nem se confirma. */
  async comoOContadorVe(u: AuthUser, mesPedido: string, pessoaId: string): Promise<PaginaDoEscritorio> {
    exigirDisponivel();
    exigirPresidente(u);
    const { tenantId } = u;
    const { mes, guardado } = await this.mes.oMes(tenantId, mesPedido);
    const [ajustes, lista, [empresa]] = await Promise.all([
      lerAjustes(this.db, tenantId), this.pessoas.lista(tenantId), this.db.execute(sql`select nome from empresa where id = ${tenantId}::uuid`).then(linhas),
    ]);
    const h = guardado?.mandadoEm ? (await historicoDe(this.db, tenantId, [guardado.id])).get(guardado.id)! : null;
    const q = h && quemRecebeu(h).find((x) => x.id === pessoaId);
    const pessoa = q ?? lista.find((p) => p.id === pessoaId);
    if (!pessoa) throw naoAchei('Esta pessoa não está na lista de quem recebe.', 'PESSOA_NAO_ENCONTRADA');
    const base = { empresa: String(empresa?.nome ?? '').trim(), mes, pessoa: { id: pessoa.id, nome: pessoa.nome, cuida: pessoa.cuida }, valeAte: q?.envio.valeAte ?? valeAte(hojeISO(), ajustes.validade) };
    if (!h) return this.deAgora(tenantId, base, partesDoMes(mes, ajustes).filter((p) => cuidaDe(pessoa.cuida, p)), ajustes.guias);
    const partes = q?.envio.partes ?? partesDoLink(h, (await lerConteudos(this.db, tenantId, guardado!.id)).filter((c) => c.ligada).map((c) => c.id), pessoa).partes;
    return semOsIds(await this.doGuardado(tenantId, guardado!.id, base, partes, h));
  }

  // ─── As peças ───────────────────────────────────────────────────────────────────────────

  /** O link de um endereço. Nulo: ele não existe, é de um contato que mudou, de quem saiu da lista ou de uma empresa que fechou. */
  private async doEndereco(endereco: string): Promise<DoEndereco | null> {
    if (!ehEndereco(endereco)) return null;
    const [v] = linhas(await this.db.execute(sql`
      select v.id::text as id, v.tenant_id::text as "tenantId", v.mes_id::text as "mesId", v.pessoa_id::text as "pessoaId", e.nome as empresa, m.mes, p.nome, p.cuida, p.whatsapp, v.partes,
             to_char(v.vale_ate, 'YYYY-MM-DD') as "valeAte", v.vence_em <= now() as venceu, v.parado_porque as parado, v.aberturas, v.erros, v.codigos,
             u.id::text as "ultimoId", u.criado_em as "ultimoEm", u.parado_em is null and u.vence_em > now() and u.aberturas < ${ABERTURAS_NO_MAXIMO} and u.codigos < ${CODIGOS_NO_MAXIMO} as "ultimoVale",
             u.pediu_outro_em is not null as "pediuOutro"
        from pacote_envio v
        join pacote_mes m on m.id = v.mes_id and m.tenant_id = v.tenant_id
        join pacote_pessoa p on p.id = v.pessoa_id and p.tenant_id = v.tenant_id and p.removida_em is null and p.confirmado_em <= v.criado_em
        join empresa e on e.id = v.tenant_id and e.deleted_at is null
        join lateral (
          select x.id, x.criado_em, x.parado_em, x.vence_em, x.aberturas, x.codigos, x.pediu_outro_em from pacote_envio x
           where x.mes_id = v.mes_id and x.pessoa_id = v.pessoa_id and x.tenant_id = v.tenant_id order by x.criado_em desc, x.id desc limit 1) u on true
       where v.link_hash = ${resumoDe(endereco)}`));
    return v ? { ...v, empresa: String(v.empresa).trim(), aberturas: Number(v.aberturas), erros: Number(v.erros), codigos: Number(v.codigos), ultimoEm: new Date(v.ultimoEm) } : null;
  }
  private async exigirLink(endereco: string): Promise<DoEndereco> {
    const v = await this.doEndereco(endereco);
    if (!v) throw linkVencido();
    return v;
  }

  private async sessaoVale(v: DoEndereco, sessao: string | undefined): Promise<boolean> {
    if (v.parado || v.venceu || !ehEndereco(sessao)) return false;
    const r = linhas(await this.db.execute(sql`
      select 1 from pacote_abertura where envio_id = ${v.id}::uuid and tenant_id = ${v.tenantId}::uuid and sessao_hash = ${resumoDe(sessao)} and sessao_vence_em > now()`));
    return r.length > 0;
  }
  private async comSessao(endereco: string, sessao: string | undefined): Promise<DoEndereco> {
    exigirDisponivel();
    const v = await this.exigirLink(endereco);
    if (!(await this.sessaoVale(v, sessao))) throw fechou();
    return v;
  }
  /** Com a vez na mão: o link pode ter parado enquanto esta esperava. A correção manda outro, e ninguém confirma o que a página não mostrou. */
  private async exigirAberto(tx: Executor, v: DoEndereco): Promise<Historico> {
    const vivo = linhas(await tx.execute(sql`select 1 from pacote_envio where id = ${v.id}::uuid and tenant_id = ${v.tenantId}::uuid and parado_em is null and vence_em > now()`));
    if (!vivo.length) throw fechou();
    return (await historicoDe(tx, v.tenantId, [v.mesId])).get(v.mesId)!;
  }

  private registrar(v: DoEndereco, oQue: 'link' | 'recibo' | 'pergunta' | 'volta', detalhe: Record<string, unknown> = {}): Promise<void> {
    return auditar(this.auditoria, v.tenantId, doEscritorio(v.nome), oQue, v.mesId, { mes: v.mes, ...detalhe }, 'pagina');
  }

  /** A página de um link, como ela está agora. */
  private async doLink(v: DoEndereco): Promise<PaginaDoEscritorio> {
    const h = (await historicoDe(this.db, v.tenantId, [v.mesId])).get(v.mesId)!;
    return this.doGuardado(v.tenantId, v.mesId, { empresa: v.empresa, mes: v.mes, valeAte: v.valeAte, pessoa: { id: v.pessoaId, nome: v.nome, cuida: v.cuida } }, v.partes, h);
  }

  private async doGuardado(tenantId: string, mesId: string, d: Base, partes: readonly ParteId[], h: Historico): Promise<PaginaDoEscritorio> {
    const [conteudos, arquivos, perguntas, ajustes, voltas] = await Promise.all([
      lerConteudos(this.db, tenantId, mesId, PARTES.filter((p) => cuidaDe(d.pessoa.cuida, p))), lerArquivos(this.db, tenantId, mesId, partes), this.mes.perguntas(tenantId, mesId, d.pessoa.id),
      lerAjustes(this.db, tenantId), this.volta.daPessoa(this.db, tenantId, mesId, d.pessoa.id),
    ]);
    const suas = conteudos.filter((c) => partes.includes(c.id));
    /** Quando esta parte foi ao escritório pela primeira vez: o arquivo feito depois disso é outro. */
    const foiEm = (parte: ParteId): number => Math.min(...h.envios.filter((e) => e.partes.includes(parte)).map((e) => e.em.getTime()));
    return paginaDoEscritorio({
      empresa: d.empresa, mes: d.mes, nome: d.pessoa.nome, valeAte: d.valeAte, hoje: hojeISO(),
      partes: suas.map((c) => ({ id: c.id, faltas: c.conteudo.faltas, seApagou: arquivos.some((a) => a.parte === c.id && a.apagado) })),
      semLigar: conteudos.filter((c) => !c.ligada).map((c) => c.id), avisos: avisosJuntos(suas), quem: quemRecebeu(h).find((q) => q.id === d.pessoa.id) ?? null, mudancas: h.mudancas, perguntas,
      deVolta: ajustes.guias ? deVolta(d.mes, d.pessoa.cuida, voltas) : null,
      arquivos: arquivos.filter((a) => !a.apagado).map((a) => ({
        id: a.id, parte: PARTE[a.parte].nome, nome: a.nome, detalhe: a.detalhe, bytes: a.bytes, refeitoEm: a.feitoEm.getTime() > foiEm(a.parte) ? a.feitoEm.toISOString() : null,
      })),
    });
  }

  private async deAgora(tenantId: string, d: Base, partes: readonly ParteId[], recebeGuias: boolean): Promise<PaginaDoEscritorio> {
    const { lido, compostas } = await this.mes.aoVivo({ tenantId, mes: d.mes, partes });
    const vao = compostas.filter((c) => c.ligada);
    return paginaDoEscritorio({
      empresa: d.empresa, mes: d.mes, nome: d.pessoa.nome, valeAte: d.valeAte, hoje: hojeISO(), partes: vao, semLigar: compostas.filter((c) => !c.ligada).map((c) => c.id),
      avisos: avisosDaPagina(lido.fatos, d.pessoa.cuida, lido.recorte), quem: null, mudancas: [], perguntas: [], deVolta: recebeGuias ? deVolta(d.mes, d.pessoa.cuida, []) : null,
      arquivos: vao.flatMap((c) => c.arquivos.map((a) => ({ id: null, parte: PARTE[c.id].nome, nome: a.nome, detalhe: a.detalhe, bytes: null, refeitoEm: null }))),
    });
  }
}

type Base = { empresa: string; mes: string; valeAte: string; pessoa: { id: string; nome: string; cuida: Cuida } };
const semOsIds = (p: PaginaDoEscritorio): PaginaDoEscritorio => ({ ...p, arquivos: p.arquivos.map((a) => ({ ...a, id: null })) });

const fechado = (v: DoEndereco): LinkNaPagina =>
  linkNaPagina({
    empresa: v.empresa, mes: v.mes, nome: v.nome, final: v.whatsapp.slice(-2), valeAte: v.valeAte, hoje: hojeISO(), situacao: situacaoDoLink(v), semMaisCodigos: v.codigos >= CODIGOS_NO_MAXIMO,
    maisNovo: v.ultimoId === v.id ? null : { em: v.ultimoEm, vale: v.ultimoVale }, pediuOutro: v.pediuOutro,
  });
/** O link que não abre mais: a recusa leva o que a página tem de mostrar no lugar do código. */
function exigirQueAbra(v: DoEndereco): void {
  const link = fechado(v);
  if (link.estado !== 'codigo') throw conflito(link.titulo, 'LINK_NAO_ABRE', { link });
}
