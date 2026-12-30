import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { naLoja } from '../dados-da-loja/dados.frases';
import { mimeDoPapel, nomeDoArquivoDoPapel, sha256 } from '../vencimentos/arquivo-do-papel';
import { CaixaDoPresidenteService, type ArquivoDaCaixa } from '../vencimentos/leitor/caixa.service';
import { medirOPapel } from '../vencimentos/leitor/leitura-em-passos';
import { fotosEmPdf } from '../vencimentos/leitor/pdf-minimo';
import { LIMITE_DO_PAPEL } from '../vencimentos/vencimentos.regras';
import { VencimentosService } from '../vencimentos/vencimentos.service';
import { aFichaMudou, alinharAsDatas, noPapel } from './alinhar';
import { CasoDoBanco, oCru } from './casos.leitura';
import { OQueMuda, emColunas, oQueMuda } from './corrigir';
import type { CorrigirDto, MandarPapelDto } from './dto/fiscalizacao.dto';
import {
  TEXTOS, UUID, anotar, conflito, ehPresidente, exigirDaLoja, exigirLigada, exigirPresidente, linhas, listaPg, lojaDaEscrita, lojasVisiveis, naoAchei, nomeDoAutor, recusar, type Loja,
} from './fiscalizacao.comum';
import { nomeDoOrgao } from './fiscalizacao.frases';
import { NOME_DO_TIPO, Orgao, contarCaso, orgaoPeloNome } from './fiscalizacao.regras';
import { tirarDaLista } from './na-lista-da-loja';
import { Guardado, VezDoCasoService } from './vez-do-caso.service';
import { acabarAVisita, lerAbertas } from './visitas.banco';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O PAPEL QUE CHEGA (fase QF1): a foto que a loja manda, a conferência com as datas, a correção e o descarte. O papel mora em Vencimentos (`vencimento_papel`), e
// quem o guarda é o serviço de lá: nenhum outro cadastro de auto nasce aqui.

export interface PaginaEnviada {
  buffer?: Buffer;
  originalname?: string;
}
/** O que a tela recebe de volta. O endereço do papel só vai ao presidente: a quem mandou, só que foi mandado (QF-11). */
export interface Mandado {
  ok: true;
  jaEstava: boolean;
  id?: string;
}

/** Um arquivo só: a foto, o PDF, ou as fotos das páginas juntas num PDF. O papel de saúde nem entra. */
export function umPapelSo(fotos: readonly PaginaEnviada[] | undefined): ArquivoDaCaixa {
  const vieram = (fotos ?? []).filter((f) => f?.buffer?.length);
  if (!vieram.length) recusar(TEXTOS.semFoto, 'SEM_FOTO');
  const lidas = vieram.map((f) => ({ bytes: f.buffer as Buffer, mime: mimeDoPapel(f.buffer), nome: f.originalname }));
  if (lidas.some((l) => !l.mime)) recusar(TEXTOS.naoEFoto, 'NAO_E_FOTO');
  let [papel] = lidas;
  if (lidas.length > 1) {
    const pdf = lidas.every((l) => l.mime === 'image/jpeg') ? fotosEmPdf(lidas.map((l) => l.bytes)) : null;
    if (!pdf) return recusar(TEXTOS.fotosNaoJuntam, 'FOTOS_NAO_JUNTAM');
    papel = { bytes: pdf, mime: 'application/pdf', nome: 'paginas.pdf' };
  }
  const mime = papel.mime!;
  if (papel.bytes.length > LIMITE_DO_PAPEL) recusar(TEXTOS.arquivoGrande, 'ARQUIVO_GRANDE', 413);
  if (medirOPapel(papel.bytes, mime).saude) recusar(TEXTOS.papelDeSaude, 'PAPEL_DE_SAUDE');
  return { bytes: papel.bytes, mime, nome: nomeDoArquivoDoPapel(papel.nome, mime), hash: sha256(papel.bytes) };
}

const codigoDe = (e: any): string | null => (typeof e?.getResponse === 'function' ? (e.getResponse()?.code ?? null) : null);

@Injectable()
export class PapeisDoFiscalService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly vez: VezDoCasoService,
    private readonly vencimentos: VencimentosService,
    private readonly caixa: CaixaDoPresidenteService,
  ) {}

  // ── a foto que a loja manda ────────────────────────────────────────────────────────────────────────────

  /**
   * "Mandar um papel ao presidente", "Guardar um papel" e o "Sim, fotografar" da visita são o mesmo pedido. O arquivo vai para a caixa do presidente (a de
   * sempre), e o que a loja sabe — quando chegou, de que órgão é e de que visita veio — fica no caso. A foto repetida é o mesmo papel: se a primeira
   * resposta se perdeu no meio, a segunda completa o que faltou.
   */
  async mandar(u: AuthUser, unidade: string | null, d: MandarPapelDto, fotos: readonly PaginaEnviada[] | undefined, agora = new Date()): Promise<Mandado> {
    exigirLigada();
    exigirDaLoja(u);
    const { loja, orgao } = await this.deOndeVeio(u, unidade, d);
    const aqui = naLoja(agora, loja.fuso);
    if (d.recebidoDia > aqui.dia) recusar(TEXTOS.diaAFrente, 'DIA_A_FRENTE');
    if (d.recebidoDia === aqui.dia && d.recebidoHora && d.recebidoHora > aqui.hora) recusar(TEXTOS.horaAFrente, 'HORA_A_FRENTE');
    const orgaoNome = d.orgaoNome?.replace(/\s+/g, ' ').trim() || null;
    if ((d.orgao === 'outro') !== !!orgaoNome) recusar(TEXTOS.digaOOrgao, 'DIGA_O_ORGAO');
    const arquivo = umPapelSo(fotos);
    const { id: mandadoId, repetido } = await this.caixa.guardarNaCaixa(u, loja.id, arquivo, 'auto_infracao', 'web');
    const r = await repetirNoImpasse(() => this.db.transaction((tx: any) => this.ligar(tx, u, loja, mandadoId, { ...d, orgao, orgaoNome })));
    const jaEstava = repetido && !r.nova;
    return ehPresidente(u) ? { ok: true, jaEstava, id: r.id } : { ok: true, jaEstava };
  }

  /**
   * A foto do papel que já foi para a caixa pela conversa com o Mister (a porta do leitor). Com UMA visita aberta na loja, foi ela que o deixou: a visita acaba, e o
   * papel fica com o órgão e o dia dela; com a hora de agora, quando ela é de hoje. Com duas, ou sem nenhuma, ninguém adivinha: o presidente diz na tela. Verdadeiro: é
   * um papel de fiscal que espera por ele.
   */
  async daVisitaPelaFoto(u: AuthUser, lojaId: string, hash: string, agora = new Date()): Promise<boolean> {
    exigirLigada();
    exigirDaLoja(u);
    const loja = (await lojasVisiveis(this.db, u, lojaId)).find((l) => l.id === lojaId);
    if (!loja) return false;
    return repetirNoImpasse(() =>
      this.db.transaction(async (tx: any) => {
        const [m] = linhas(
          await tx.execute(sql`
            select id::text as id from vencimento_mandado
             where tenant_id = ${u.tenantId}::uuid and unidade_id = ${loja.id}::uuid and arquivo_sha256 = ${hash} and tipo = 'auto_infracao' and situacao in ('esperando', 'juntado')
             order by criado_em desc limit 1`),
        );
        if (!m) return false;
        const [v, outra] = await lerAbertas(tx, u.tenantId, [loja]);
        if (!v || outra) return true;
        const [aqui, comecou] = [naLoja(agora, loja.fuso), naLoja(v.comecouEm, loja.fuso)];
        await this.ligar(tx, u, loja, m.id, {
          recebidoDia: comecou.dia, ...(comecou.dia === aqui.dia ? { recebidoHora: aqui.hora } : {}), visitaId: v.id, orgao: v.orgao === 'outro' ? null : v.orgao, orgaoNome: null,
        });
        return true;
      }),
    );
  }

  /** A loja e o órgão: os da visita, quando o papel veio dela; senão, os que a pessoa escolheu. */
  private async deOndeVeio(u: AuthUser, unidade: string | null, d: MandarPapelDto): Promise<{ loja: Loja; orgao: Orgao | null }> {
    if (!d.visitaId) return { loja: await lojaDaEscrita(this.db, u, unidade, d.lojaId ?? null), orgao: d.orgao ?? null };
    const lojas = await lojasVisiveis(this.db, u, unidade);
    const [v] = linhas(
      await this.db.execute(sql`select unidade_id::text as "lojaId", orgao from fiscalizacao_visita where id = ${d.visitaId}::uuid and tenant_id = ${u.tenantId}::uuid`),
    );
    const loja = lojas.find((l) => l.id === v?.lojaId);
    if (!loja || (d.lojaId && d.lojaId !== loja.id)) throw naoAchei(TEXTOS.naoAcheiVisita, 'VISITA_NAO_ENCONTRADA');
    return { loja, orgao: d.orgao ?? (v.orgao === 'outro' ? null : (v.orgao as Orgao)) };
  }

  private async ligar(
    tx: any, u: AuthUser, loja: Loja, mandadoId: string, d: { recebidoDia: string; recebidoHora?: string; visitaId?: string; orgao: Orgao | null; orgaoNome: string | null },
  ): Promise<{ id: string; nova: boolean }> {
    // A foto que já entrou num arquivo só com as outras páginas vale o que ele vale.
    const [w] = linhas(await tx.execute(sql`select coalesce(junto_de, id)::text as id from vencimento_mandado where id = ${mandadoId}::uuid and tenant_id = ${u.tenantId}::uuid`));
    const id: string = w?.id ?? mandadoId;
    const [m] = linhas(await tx.execute(sql`select situacao, papel_id::text as "papelId" from vencimento_mandado where id = ${id}::uuid and tenant_id = ${u.tenantId}::uuid for share`));
    const visita = d.visitaId ? await this.fecharAVisita(tx, u, d.visitaId, id) : null;
    // O presidente já guardou este papel: o que ele conferiu fica como está.
    if (m?.situacao !== 'esperando') return { id: m?.papelId ?? id, nova: false };
    const [nova] = linhas(
      await tx.execute(sql`
        insert into fiscalizacao_caso (id, tenant_id, unidade_id, mandado_id, visita_id, orgao, orgao_nome, recebido_dia, recebido_hora, criado_por, criado_por_nome)
        values (${id}::uuid, ${u.tenantId}::uuid, ${loja.id}::uuid, ${id}::uuid, ${visita}::uuid, ${d.orgao}, ${d.orgaoNome}, ${d.recebidoDia}::date, ${d.recebidoHora ?? null}::time,
                ${u.colaboradorId}::uuid, ${nomeDoAutor(u)})
        on conflict do nothing returning id`),
    );
    const [completou] = nova
      ? []
      : linhas(
          await tx.execute(sql`
            update fiscalizacao_caso
               set visita_id = coalesce(visita_id, ${visita}::uuid), orgao_nome = case when orgao is null then ${d.orgaoNome} else orgao_nome end, orgao = coalesce(orgao, ${d.orgao}),
                   recebido_hora = case when recebido_dia is null then ${d.recebidoHora ?? null}::time else recebido_hora end, recebido_dia = coalesce(recebido_dia, ${d.recebidoDia}::date),
                   versao = versao + 1, atualizado_em = clock_timestamp()
             where id = ${id}::uuid and tenant_id = ${u.tenantId}::uuid and papel_id is null
               and ((visita_id is null and ${visita}::uuid is not null) or (orgao is null and ${d.orgao}::text is not null) or recebido_dia is null)
            returning id`),
        );
    if (nova || completou) {
      await anotar(tx, u, { casoId: id, visitaId: visita }, 'papel_mandado');
      await this.vez.trilha(tx, u, 'papel_mandado', { lojaId: loja.id, id });
    }
    return { id, nova: !!nova };
  }

  /**
   * O papel que o fiscal deixou acaba a visita. Devolve a visita que fica ligada ao caso: a que só orientou, a que foi engano e a que já tem outro papel não se
   * ligam a este, e nunca impedem que ele entre.
   */
  private async fecharAVisita(tx: any, u: AuthUser, visitaId: string, casoId: string): Promise<string | null> {
    const [v] = linhas(
      await tx.execute(sql`select id::text as id, terminou_como as como from fiscalizacao_visita where id = ${visitaId}::uuid and tenant_id = ${u.tenantId}::uuid for update`),
    );
    if (!v || (v.como && v.como !== 'papel')) return null;
    if (!v.como) await acabarAVisita(tx, u, visitaId, 'papel');
    const [outro] = linhas(await tx.execute(sql`select 1 from fiscalizacao_caso where visita_id = ${visitaId}::uuid and tenant_id = ${u.tenantId}::uuid and id <> ${casoId}::uuid`));
    return outro ? null : visitaId;
  }

  // ── conferir ───────────────────────────────────────────────────────────────────────────────────────────

  /**
   * "Conferir o papel", quando o leitor de documentos está desligado: a pessoa olha a foto e diz o prazo. O papel entra em Vencimentos pelo serviço de lá, com as
   * duas datas já contadas, e sai da caixa na mesma transação. Com o leitor ligado, a tela usa a gaveta dele, e o caso anda pelo gancho (`alinhar.ts`).
   */
  async conferir(u: AuthUser, unidade: string | null, id: string, d: CorrigirDto, agora = new Date()): Promise<Guardado> {
    exigirLigada();
    exigirPresidente(u);
    const { c, ajustes } = await this.vez.olhar(u, unidade, id, agora);
    if (await this.repetiu(c, u, d)) return { id: c.id, versao: c.versao };
    this.vez.conferirVersao(c, d.versao);
    this.vez.conferirAcao(c, 'conferir');
    const m = oQueMuda(c, await oCru(this.db, u.tenantId, c.id), d);
    if (!m.novo.prazo) recusar(TEXTOS.prazoIncompleto, 'PRAZO_INCOMPLETO');
    const datas = noPapel(contarCaso({ ...m.novo, papel: 'papel' as const, temPapel: true }, ajustes, c.agora, c.feriados));
    const mandadoId = c.mandadoId as string;
    const foto = await this.caixa.abrir(u, [c.lojaId], mandadoId);
    let feito: Guardado | null = null;
    const guardar = () =>
      this.vencimentos.guardar(
        u, unidade,
        {
          unidadeId: c.lojaId, tipo: 'auto_infracao', nome: NOME_DO_TIPO[m.novo.tipo], orgao: nomeDoOrgao(m.novo), ...(m.numero ? { numero: m.numero } : {}),
          ...(datas.venceEm ? { venceEm: datas.venceEm, folgaDias: datas.folgaDias } : {}),
        },
        { buffer: foto.bytes, originalname: foto.nome },
        {
          dentro: async (tx: any, papelId: string) => {
            await this.caixa.resolver(tx, u, mandadoId, papelId);
            await this.vez.segurar(tx, u, { ...c, papelId });
            const [l] = linhas(await tx.execute(sql`select versao from fiscalizacao_caso where id = ${c.id}::uuid and tenant_id = ${u.tenantId}::uuid`));
            if (Number(l?.versao) !== c.versao) throw conflito(TEXTOS.mudou, 'MUDOU', { versao: Number(l?.versao) });
            feito = await this.vez.mudar(tx, c, u, [sql`papel_id = ${papelId}::uuid`, ...emColunas(m.colunas)], { tipo: 'conferiu' });
          },
        },
      );
    try {
      const r = await repetirNoImpasse(guardar);
      if (r.jaGuardado) await this.eraOMesmo(u, mandadoId, r.id, agora);
    } catch (e) {
      // O segundo toque chegou junto com o primeiro: o papel já saiu da caixa, por ele.
      if (codigoDe(e) !== 'LEITOR_MANDADO_RESOLVIDO') throw e;
      const { c: depois } = await this.vez.olhar(u, unidade, id, agora);
      if (await this.repetiu(depois, u, d)) return { id: depois.id, versao: depois.versao };
      throw conflito(TEXTOS.mudou, 'MUDOU', { versao: depois.versao });
    }
    if (feito) return feito;
    const { c: depois } = await this.vez.olhar(u, unidade, id, agora);
    return { id: depois.id, versao: depois.versao };
  }

  /** O mesmo toque de novo, com tudo já como a pessoa pediu. Com outro prazo no corpo não é o mesmo: ela precisa ver o que ficou (V149). */
  private async repetiu(c: CasoDoBanco, u: AuthUser, d: CorrigirDto): Promise<boolean> {
    return (await this.vez.jaFoi(this.db, c, u, d.versao, 'conferiu')) && !oQueMuda(c, await oCru(this.db, u.tenantId, c.id), d).campos.length;
  }

  /** Este mesmo arquivo já estava em Vencimentos: o que esperava na caixa vira aquele papel, com as datas que ele já tem. */
  private eraOMesmo(u: AuthUser, mandadoId: string, papelId: string, agora: Date): Promise<void> {
    return repetirNoImpasse(() =>
      this.db.transaction(async (tx: any) => {
        await this.caixa.resolver(tx, u, mandadoId, papelId);
        await aFichaMudou(tx, u, papelId, agora);
      }),
    );
  }

  // ── corrigir ───────────────────────────────────────────────────────────────────────────────────────────

  /** "Corrigir": só o que mudou. As duas datas saem na mesma gravação, aqui e em Vencimentos. */
  editar(u: AuthUser, unidade: string | null, id: string, d: CorrigirDto, agora = new Date()): Promise<Guardado> {
    exigirLigada();
    exigirPresidente(u);
    return this.vez.naVez(u, unidade, id, agora, async (tx, { c }) => {
      const cru = await oCru(tx, u.tenantId, c.id);
      let m: OQueMuda;
      try {
        m = oQueMuda(c, cru, d);
      } catch (e) {
        // Quem olhava uma versão antiga precisa saber disso antes de saber o que não cabe na de agora.
        this.vez.conferirVersao(c, d.versao);
        throw e;
      }
      // O toque repetido chega com tudo já como a pessoa pediu.
      if (!m.campos.length) return { id: c.id, versao: c.versao };
      this.vez.conferirVersao(c, d.versao);
      this.vez.conferirAcao(c, 'editar');
      if (c.papelId) await this.noPapelGuardado(tx, u, c, m);
      if (c.visitaId && m.campos.includes('orgao')) {
        await tx.execute(sql`update fiscalizacao_visita set orgao = ${m.novo.orgao}, versao = versao + 1 where id = ${c.visitaId}::uuid and tenant_id = ${u.tenantId}::uuid and terminou_em is not null`);
      }
      const r = await this.vez.mudar(tx, c, u, emColunas(m.colunas), { tipo: 'mudou', detalhe: { campos: m.campos } });
      if (c.papelId) await alinharAsDatas(tx, u.tenantId, agora, c.papelId);
      return r;
    });
  }

  /** O número, o órgão e o nome moram no papel, em Vencimentos: a lista de lá diz o mesmo que a daqui. O nome que alguém escreveu à mão fica. */
  private async noPapelGuardado(tx: any, u: AuthUser, c: CasoDoBanco, m: OQueMuda): Promise<void> {
    const [p] = linhas(await tx.execute(sql`select nome, numero, orgao from vencimento_papel where id = ${c.papelId}::uuid and tenant_id = ${u.tenantId}::uuid`));
    const deLista = Object.values(NOME_DO_TIPO) as string[];
    const nome: string = m.campos.includes('tipo') && deLista.includes(p.nome) ? NOME_DO_TIPO[m.novo.tipo] : p.nome;
    const mesmoOrgao = orgaoPeloNome(p.orgao) === m.novo.orgao && (m.novo.orgao !== 'outro' || p.orgao === m.novo.orgaoNome);
    const orgao: string | null = m.campos.includes('orgao') && !mesmoOrgao ? nomeDoOrgao(m.novo) : p.orgao;
    const numero: string | null = m.numero === undefined ? p.numero : m.numero;
    const campos = [nome !== p.nome && 'o nome', numero !== p.numero && 'o número', orgao !== p.orgao && 'o órgão'].filter(Boolean);
    if (!campos.length) return;
    await tx.execute(sql`
      update vencimento_papel set nome = ${nome}, numero = ${numero}, orgao = ${orgao}, atualizado_em = clock_timestamp()
       where id = ${c.papelId}::uuid and tenant_id = ${u.tenantId}::uuid`);
    await this.vencimentos.anotar(tx, u, c.papelId as string, 'editou', { campos });
  }

  // ── descartar ──────────────────────────────────────────────────────────────────────────────────────────

  /**
   * "Descartar": a foto errada que espera na caixa, ou a visita que foi engano. O papel já guardado se apaga em Vencimentos, com a trilha de lá. Repetir não
   * muda nada.
   */
  async descartar(u: AuthUser, unidade: string | null, id: string, versao: number, agora = new Date()): Promise<{ ok: true }> {
    exigirLigada();
    exigirPresidente(u);
    if (await this.jaSaiu(u, unidade, id)) return { ok: true };
    const { c } = await this.vez.olhar(u, unidade, id, agora);
    this.vez.conferirVersao(c, versao);
    this.vez.conferirAcao(c, 'descartar');
    if (c.papel === 'na_caixa') await this.caixa.descartar(u, [c.lojaId], c.mandadoId as string);
    else {
      await this.vez.naVez(u, unidade, id, agora, async (tx, v) => {
        this.vez.conferirVersao(v.c, versao);
        this.vez.conferirAcao(v.c, 'descartar');
        await acabarAVisita(tx, u, v.c.visitaId as string, 'engano');
        await tirarDaLista(tx, u, v.pontos.filter((p) => !p.feitoDia));
        return this.vez.mudar(tx, v.c, u, [], { tipo: 'engano' });
      });
    }
    return { ok: true };
  }

  /** O toque repetido: a foto que já saiu da caixa, ou a visita que já foi dada como engano. */
  private async jaSaiu(u: AuthUser, unidade: string | null, id: string): Promise<boolean> {
    const lojas = UUID.test(id) ? listaPg((await lojasVisiveis(this.db, u, unidade)).map((l) => l.id)) : null;
    if (!lojas) return false;
    const r = await this.db.execute(sql`
      select 1 from vencimento_mandado w
       where w.id = ${id}::uuid and w.tenant_id = ${u.tenantId}::uuid and w.unidade_id = any(${lojas}::uuid[]) and w.situacao = 'descartado'
         and (w.tipo = 'auto_infracao' or exists (select 1 from fiscalizacao_caso f where f.mandado_id = w.id))
      union all
      select 1 from fiscalizacao_caso f join fiscalizacao_visita v on v.id = f.visita_id
       where f.id = ${id}::uuid and f.tenant_id = ${u.tenantId}::uuid and f.unidade_id = any(${lojas}::uuid[]) and f.sem_papel and v.terminou_como = 'engano'`);
    return linhas(r).length > 0;
  }
}
