import { randomUUID } from 'node:crypto';
import { BadRequestException, Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { hojeISO } from '../../common/data';
import { enviarEmail } from '../../common/mailer';
import { ehServidorLocal } from '../../common/modo';
import { buscarUrlPublica } from '../../common/ssrf-guard';
import { INTEGRACOES_EM_USO } from '../../common/integracoes-em-uso';
import { StatusIbptUf, hojeNaUf, statusIbpt } from '../fiscal/ibpt/ibpt-tabela';
import { VencimentoRegrasService } from '../vencimento-regras/vencimento-regras.service';
import { Achado, FONTES_VIGIADAS, FonteVigiada, achadosDaFonte, hashDoTrecho, linhasQueMudaram, trechoDaFonte } from './dependencias-fontes';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A VIGILÂNCIA DAS DEPENDÊNCIAS (F3, parte 2; mig 423 `@cloud-only`). Só na nuvem, da distribuição.
//  • Todo dia às 06:07 UTC lê as fontes oficiais (`dependencias-fontes.ts`), guarda o trecho vigiado (só a tabela) e o que
//    ele diz das versões e dos modelos em uso. Trecho diferente do guardado = "a conferir", com o antes e o depois, até
//    alguém decidir no console. Fonte que não responde = "não verificada desde" a última leitura certa — nunca "em dia".
//  • Nada se atualiza sozinho: a vigilância só mostra. A troca de versão segue o processo de sempre (PR, CI, merge).
//  • A busca passa pela guarda de endereço público (`buscarUrlPublica`, V68): só as URLs do código, sem redirecionar
//    para a rede interna.
//  • (17/12/2026, decisão do dono; mig 579 `@cloud-only`) A dependência que a leitura do dia mostra VENCIDA abre um
//    episódio e sai UM e-mail à Diretoria ativa do console (o mesmo caminho do vigia de código: Resend, depois do commit,
//    com dono na gravação e até 3 tentativas). A leitura conclusiva que não a mostra mais fecha o episódio; a que falhou
//    não mexe (V153). O IBPT conta só a UF com loja que DEPENDE da tabela da DMS (ERR-1757). Antes, só a tela mostrava.

export type SituacaoDaDependencia = 'a_conferir' | 'vencida' | 'nao_verificada' | 'em_dia' | 'manual' | 'nunca_lida';

const linhas = (r: any) => (r?.rows ?? r ?? []) as any[];
const semTabela = (e: any) => e?.code === '42P01' || e?.cause?.code === '42P01';
const DECISOES = ['conferida', 'nao_se_aplica'] as const;
const MAX_CORPO = 3_000_000;
/** Quantas tentativas de e-mail por episódio. */
const TENTATIVAS_DE_EMAIL = 3;
/** Quantas frases da leitura cada dependência leva no e-mail. */
const MAX_TEXTOS_NO_EMAIL = 10;

export type RespostaDaFonte = { status: number; texto: string } | null;
export type ResultadoDoEnvio = 'enviado' | 'parcial' | 'falhou' | 'sem_chave';
export type DependenciaVencida = { item: string; nome: string; textos: string[] };

const escaparHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** Dia e hora em São Paulo. O banco devolve o `timestamptz` em texto (o drizzle troca o leitor do pg); o que não vira
 *  data sai "—" (o e-mail nunca cai por causa de uma data). */
const dataHora = (iso: string | Date | null | undefined) => {
  const d = iso ? new Date(iso) : null;
  return d && !Number.isNaN(d.getTime())
    ? new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(d)
    : '—';
};
const juntar = (partes: string[]) => (partes.length <= 1 ? partes.join('') : `${partes.slice(0, -1).join(', ')} e ${partes[partes.length - 1]}`);

/** O endereço do console, como no e-mail do vigia de código (o e-mail leva só o link; a tela fica atrás do login). */
export function enderecoDoConsoleDasDependencias(): string {
  return `${String(process.env.APP_URL || 'https://app.dmsregem.com').replace(/\/+$/, '')}/distribuicao`;
}

/** A frase de cada UF do IBPT (a tela e o e-mail dizem o mesmo). */
export function textoDoIbpt(s: StatusIbptUf): string {
  return s.situacao === 'vencida'
    ? `${s.uf}: vencida — envie a nova em Atualizações.`
    : s.situacao === 'sem_tabela'
      ? `${s.uf}: sem tabela — envie em Atualizações.`
      : s.situacao === 'vence_logo'
        ? `${s.uf}: vence em ${s.diasParaVencer} dias e a próxima não foi enviada.`
        : `${s.uf}: em dia até ${String(s.vigente?.vigenciaFim ?? '').split('-').reverse().join('/')}.`;
}

/** O e-mail das dependências que venceram: só o que a leitura disse (das fontes oficiais), nenhum dado de loja. */
export function emailDasVencidas(vencidas: Array<DependenciaVencida & { desde: string | Date | null }>, link: string): { assunto: string; html: string; texto: string } {
  const curto = (nome: string) => nome.split(' · ')[0];
  const assunto =
    vencidas.length === 1
      ? `Dependência vencida no Regem: ${curto(vencidas[0].nome)}`
      : `${vencidas.length} dependências vencidas no Regem: ${juntar(vencidas.map((v) => curto(v.nome)))}`;
  const abertura = 'No Console › Dependências, a leitura do dia marcou como vencida (vencida ou perto de vencer):';
  const blocos = vencidas.map((v) => ({
    titulo: `${v.nome} — desde ${dataHora(v.desde)}`,
    frases: v.textos.length ? v.textos : ['A leitura do dia marcou esta dependência como vencida.'],
  }));
  const fim = [
    'O que fazer: abrir o console na aba Dependências, conferir na fonte oficial e trocar a versão pelo processo de sempre (PR, CI, merge). Nada se atualiza sozinho.',
    'Sai um e-mail quando a dependência vence. Ela só avisa de novo depois de ficar em dia e vencer outra vez.',
  ];
  const texto = [abertura, ...blocos.flatMap((b) => ['', `• ${b.titulo}`, ...b.frases.map((f) => `  – ${f}`)]), '', ...fim, '', `Abrir o console: ${link}`].join('\n');
  const html =
    `<p>${escaparHtml(abertura)}</p>` +
    blocos.map((b) => `<p><strong>${escaparHtml(b.titulo)}</strong></p><ul>${b.frases.map((f) => `<li>${escaparHtml(f)}</li>`).join('')}</ul>`).join('') +
    fim.map((p) => `<p>${escaparHtml(p)}</p>`).join('') +
    `<p><a href="${escaparHtml(link)}">Abrir o console</a></p>`;
  return { assunto, html, texto };
}

@Injectable()
export class DependenciasService {
  private readonly logger = new Logger('Dependencias');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    @Optional() private readonly regrasDeVencimento?: VencimentoRegrasService,
  ) {}

  /** Lê uma fonte (os testes trocam). Nunca lança: falha de rede = null. */
  protected async buscar(url: string): Promise<RespostaDaFonte> {
    try {
      const r = await buscarUrlPublica(url, { headers: { 'user-agent': 'Regem-vigilancia-de-dependencias/1.0', accept: 'text/html,text/markdown,text/plain,application/json' }, signal: AbortSignal.timeout(20_000) });
      if (!r) return null;
      const texto = (await r.text()).slice(0, MAX_CORPO);
      return { status: r.status, texto };
    } catch {
      return null;
    }
  }

  /** A situação do IBPT por estado (os testes trocam). */
  protected statusDoIbpt(): Promise<StatusIbptUf[]> {
    return statusIbpt(this.db, hojeNaUf(null));
  }

  /** O e-mail está ligado neste servidor? (sem `RESEND_API_KEY`, a dependência vencida fica só na tela). Os testes trocam. */
  protected emailLigado(): boolean {
    return !!process.env.RESEND_API_KEY?.trim();
  }

  protected mandarEmail(para: string, assunto: string, html: string, texto: string): Promise<boolean> {
    return enviarEmail(para, assunto, html, texto);
  }

  /** Manda a cada pessoa da Diretoria ativa no console (como o vigia de código). Nunca lança. */
  private async mandarADiretoria(assunto: string, html: string, texto: string): Promise<{ resultado: ResultadoDoEnvio; pessoas: number }> {
    if (!this.emailLigado()) return { resultado: 'sem_chave', pessoas: 0 };
    let destinos: Array<{ email: string }> = [];
    try {
      destinos = linhas(await this.db.execute(sql`select email from usuario_distribuicao where ativo = true and perfil = 'diretoria' and email is not null order by email`));
    } catch (e: any) {
      this.logger.warn(`dependências: não li a Diretoria para o e-mail: ${String(e?.message ?? e).slice(0, 200)}`);
      return { resultado: 'falhou', pessoas: 0 };
    }
    let ok = 0;
    for (const d of destinos) {
      try {
        if (await this.mandarEmail(d.email, assunto, html, texto)) ok++;
      } catch {
        /* conta como não enviado */
      }
    }
    if (!destinos.length || !ok) return { resultado: 'falhou', pessoas: 0 };
    return { resultado: ok === destinos.length ? 'enviado' : 'parcial', pessoas: ok };
  }

  @Cron('7 6 * * *') // 06:07 UTC (03:07 em Brasília) todo dia — SÓ na nuvem
  async vigiarTodoDia(): Promise<void> {
    if (ehServidorLocal()) return;
    try {
      await this.vigiar();
    } catch (e: any) {
      this.logger.warn(`a vigilância das dependências falhou: ${String(e?.message ?? e).slice(0, 200)}`);
    }
    // Depois da leitura: o episódio de cada dependência vencida e o e-mail à Diretoria (a falha não desfaz a leitura).
    try {
      await this.avisarVencidas();
    } catch (e: any) {
      if (!semTabela(e)) this.logger.warn(`dependências: o aviso das vencidas falhou: ${String(e?.message ?? e).slice(0, 200)}`);
    }
  }

  // ONDE RODA: só na nuvem — as tabelas são só dela (migs 423 e 579 `@cloud-only`); no servidor da loja a guarda sai na
  // hora. De hora em hora, a nova tentativa do e-mail que falhou (o do episódio novo sai logo depois da leitura das 06:07 UTC).
  @Cron('23 * * * *')
  async tentarDeNovoOsEmails(): Promise<void> {
    if (ehServidorLocal()) return;
    try {
      await this.enviarPendentes();
    } catch (e: any) {
      if (!semTabela(e)) this.logger.warn(`dependências: a nova tentativa do e-mail falhou: ${String(e?.message ?? e).slice(0, 200)}`);
    }
  }

  /**
   * As dependências vencidas viram episódios (mig 579) e o e-mail sai à Diretoria. Usa a MESMA situação da tela
   * (`lista()`): a vencida abre o episódio uma vez; a conclusiva que não está vencida (em dia, a conferir, manual) fecha;
   * a leitura que falhou ou nunca veio não mexe (V153). O IBPT: só a UF com loja que depende da tabela da DMS (ERR-1757).
   * O e-mail sai depois do commit (V167).
   */
  async avisarVencidas(): Promise<{ abriram: string[]; fecharam: string[]; email: ResultadoDoEnvio | null }> {
    const { itens, semMigration } = await this.lista();
    const vencidas: DependenciaVencida[] = [];
    const resolvidas: string[] = [];
    for (const i of itens) {
      if (i.id === 'ibpt') continue; // à parte, pelas UFs que dependem da tabela da DMS
      if (i.situacao === 'vencida')
        vencidas.push({ item: i.id, nome: i.nome, textos: i.achados.filter((a) => a.situacao === 'vencendo').map((a) => a.texto).slice(0, MAX_TEXTOS_NO_EMAIL) });
      else if (!semMigration && (i.situacao === 'em_dia' || i.situacao === 'a_conferir' || i.situacao === 'manual')) resolvidas.push(i.id);
    }
    const ibptRuins = (await this.statusDoIbpt()).filter((s) => s.lojasDependentes > 0 && s.situacao !== 'ok');
    if (ibptRuins.length) vencidas.push({ item: 'ibpt', nome: 'IBPT · tabela por estado', textos: ibptRuins.map(textoDoIbpt).slice(0, MAX_TEXTOS_NO_EMAIL) });
    else resolvidas.push('ibpt');

    const { abriram, fecharam } = await this.db.transaction(async (tx: any) => {
      const novas = vencidas.length
        ? linhas(
            await tx.execute(sql`
              insert into dependencia_vencida (item, nome, textos)
              select v.item, v.nome, v.textos from jsonb_to_recordset(${JSON.stringify(vencidas)}::jsonb) as v(item text, nome text, textos jsonb)
              on conflict (item) do nothing
              returning item`),
          ).map((x) => String(x.item))
        : [];
      // O episódio que continua guarda as frases de agora (a nova tentativa manda o que a leitura diz hoje).
      if (vencidas.length)
        await tx.execute(sql`
          update dependencia_vencida d set nome = v.nome, textos = v.textos, atualizado_em = clock_timestamp()
            from jsonb_to_recordset(${JSON.stringify(vencidas)}::jsonb) as v(item text, nome text, textos jsonb)
           where d.item = v.item and (d.nome is distinct from v.nome or d.textos is distinct from v.textos)`);
      const saiu = resolvidas.length
        ? linhas(await tx.execute(sql`delete from dependencia_vencida where item in (select jsonb_array_elements_text(${JSON.stringify(resolvidas)}::jsonb)) returning item`)).map((x) =>
            String(x.item),
          )
        : [];
      return { abriram: novas, fecharam: saiu };
    });
    const email = await this.enviarPendentes();
    return { abriram, fecharam, email };
  }

  /**
   * Pega a vez dos e-mails pendentes (o episódio novo e o que falhou, até 3 vezes) e manda UM e-mail com todos. A marca
   * da rodada (`pego_por`) é o dono: duas rodadas ao mesmo tempo não mandam duas vezes; a vez parada há 10 min volta.
   * Devolve o resultado (null = nada a mandar).
   */
  async enviarPendentes(): Promise<ResultadoDoEnvio | null> {
    const marca = randomUUID();
    const pegas = linhas(
      await this.db.execute(sql`
        update dependencia_vencida
           set email = 'enviando', pego_por = ${marca}, pego_em = clock_timestamp(), tentativas = tentativas + 1, atualizado_em = clock_timestamp()
         where tentativas < ${TENTATIVAS_DE_EMAIL}
           and (email in ('pendente', 'falhou') or (email = 'enviando' and pego_em < now() - interval '10 minutes'))
        returning item, nome, textos, desde`),
    );
    if (!pegas.length) return null;
    pegas.sort((a, b) => String(a.item).localeCompare(String(b.item)));
    const { assunto, html, texto } = emailDasVencidas(
      pegas.map((p) => ({ item: String(p.item), nome: String(p.nome), textos: Array.isArray(p.textos) ? p.textos.map(String) : [], desde: p.desde ?? null })),
      enderecoDoConsoleDasDependencias(),
    );
    const { resultado } = await this.mandarADiretoria(assunto, html, texto);
    await this.db.execute(sql`
      update dependencia_vencida
         set email = ${resultado},
             avisado_em = case when ${resultado} in ('enviado', 'parcial') then clock_timestamp() else avisado_em end,
             atualizado_em = clock_timestamp()
       where pego_por = ${marca} and email = 'enviando'`);
    if (resultado !== 'enviado') this.logger.warn(`dependências: o e-mail das vencidas saiu como ${resultado}`);
    return resultado;
  }

  /** Lê as fontes e grava a leitura de cada uma. Devolve o que aconteceu com cada fonte. */
  async vigiar(fontes: FonteVigiada[] = FONTES_VIGIADAS): Promise<Array<{ fonte: string; leu: boolean; mudou: boolean; falha: string | null }>> {
    const hoje = hojeISO();
    const feito: Array<{ fonte: string; leu: boolean; mudou: boolean; falha: string | null }> = [];
    for (const f of fontes) {
      const r = await this.buscar(f.url);
      const trecho = r && r.status === 200 ? trechoDaFonte(f, r.texto) : null;
      if (!r || r.status !== 200 || !trecho) {
        const falha = !r ? 'a fonte não respondeu' : r.status !== 200 ? `a fonte respondeu ${r.status}` : 'a tabela não veio na página (o formato mudou?)';
        await this.db.execute(sql`
          insert into dependencia_leitura (fonte, lida_em, status_http, falha, atualizado_em)
          values (${f.id}, now(), ${r?.status ?? null}, ${falha}, now())
          on conflict (fonte) do update set lida_em = now(), status_http = excluded.status_http, falha = excluded.falha, atualizado_em = now()`);
        feito.push({ fonte: f.id, leu: false, mudou: false, falha });
        continue;
      }
      const hash = hashDoTrecho(trecho);
      const achados = achadosDaFonte(f, r.texto, hoje);
      // Trecho diferente do guardado: guarda o antigo como "antes", marca quando mudou e zera a decisão (a mudança nova
      // precisa de alguém olhar). A primeira leitura não é "mudança".
      const [g] = linhas(
        await this.db.execute(sql`
          insert into dependencia_leitura (fonte, lida_em, conferida_em, status_http, falha, trecho, hash, achados, atualizado_em)
          values (${f.id}, now(), now(), ${r.status}, null, ${trecho}, ${hash}, ${JSON.stringify(achados)}::jsonb, now())
          on conflict (fonte) do update set
            lida_em = now(), conferida_em = now(), status_http = excluded.status_http, falha = null,
            trecho_anterior = case when dependencia_leitura.hash is not null and dependencia_leitura.hash <> excluded.hash then dependencia_leitura.trecho else dependencia_leitura.trecho_anterior end,
            hash_anterior = case when dependencia_leitura.hash is not null and dependencia_leitura.hash <> excluded.hash then dependencia_leitura.hash else dependencia_leitura.hash_anterior end,
            mudou_em = case when dependencia_leitura.hash is not null and dependencia_leitura.hash <> excluded.hash then now() else dependencia_leitura.mudou_em end,
            decisao = case when dependencia_leitura.hash is not null and dependencia_leitura.hash <> excluded.hash then null else dependencia_leitura.decisao end,
            decidida_em = case when dependencia_leitura.hash is not null and dependencia_leitura.hash <> excluded.hash then null else dependencia_leitura.decidida_em end,
            decidida_por = case when dependencia_leitura.hash is not null and dependencia_leitura.hash <> excluded.hash then null else dependencia_leitura.decidida_por end,
            nota = case when dependencia_leitura.hash is not null and dependencia_leitura.hash <> excluded.hash then null else dependencia_leitura.nota end,
            trecho = excluded.trecho, hash = excluded.hash, achados = excluded.achados, atualizado_em = now()
          returning (mudou_em is not null and mudou_em = now()) as mudou`),
      );
      feito.push({ fonte: f.id, leu: true, mudou: g?.mudou === true, falha: null });
    }
    return feito;
  }

  /** A lista do console: cada integração do inventário, com a situação dela, e a tabela do IBPT por estado. */
  async lista() {
    let leituras: any[] = [];
    let semMigration = false;
    try {
      leituras = linhas(
        await this.db.execute(sql`
          select fonte, lida_em as "lidaEm", conferida_em as "conferidaEm", status_http as "statusHttp", falha, trecho, trecho_anterior as "trechoAnterior",
                 mudou_em as "mudouEm", achados, decisao, decidida_em as "decididaEm", decidida_por as "decididaPor", nota
            from dependencia_leitura`),
      );
    } catch (e: any) {
      if (!semTabela(e)) throw e;
      semMigration = true;
    }
    const daFonte = new Map(leituras.map((l) => [String(l.fonte), l]));
    const itens = INTEGRACOES_EM_USO.map((i) => {
      const fonte = FONTES_VIGIADAS.find((f) => f.integracoes.includes(i.id)) ?? null;
      const l = fonte ? daFonte.get(fonte.id) : null;
      const achados = ((l?.achados ?? []) as Achado[]).filter((a) => a.integracao === i.id);
      const falhouDepois = !!l?.lidaEm && (!l?.conferidaEm || new Date(l.lidaEm).getTime() > new Date(l.conferidaEm).getTime());
      const mudancaAberta = !!l?.mudouEm && !l?.decisao;
      const situacao: SituacaoDaDependencia = !fonte
        ? 'manual'
        : !l?.conferidaEm
          ? l?.falha
            ? 'nao_verificada'
            : 'nunca_lida'
          : falhouDepois
            ? 'nao_verificada'
            : achados.some((a) => a.situacao === 'vencendo')
              ? 'vencida'
              : mudancaAberta || achados.some((a) => a.situacao === 'a_conferir')
                ? 'a_conferir'
                : 'em_dia';
      return {
        id: i.id,
        nome: i.nome,
        tipo: i.tipo,
        usamos: i.usamos,
        versao: i.versao ?? null,
        modelos: i.modelos ?? null,
        situacao,
        achados,
        fonte: fonte ? { id: fonte.id, nome: fonte.nome, url: fonte.url } : null,
        conferidaEm: l?.conferidaEm ?? null,
        lidaEm: l?.lidaEm ?? null,
        falha: falhouDepois ? (l?.falha ?? null) : null,
        mudanca: l?.mudouEm ? { mudouEm: l.mudouEm, ...linhasQueMudaram(l.trechoAnterior ?? null, l.trecho ?? null) } : null,
        decisao: l?.decisao ? { decisao: String(l.decisao), em: l.decididaEm, por: l.decididaPor ?? null, nota: l.nota ?? null } : null,
      };
    });
    // A tabela do IBPT (já vigiada pela distribuição): uma linha por estado com loja fiscal.
    const ibpt = (await this.statusDoIbpt()).filter((s) => s.lojas > 0);
    const ruins = ibpt.filter((s) => s.situacao !== 'ok');
    itens.push({
      id: 'ibpt',
      nome: 'IBPT · tabela por estado',
      tipo: 'fiscal',
      usamos: 'o valor aproximado dos tributos na NFC-e (Lei 12.741)',
      versao: null,
      modelos: null,
      // "vencida" aqui é a situação "vencidas ou vencendo" da tela: vencida, sem tabela ou vencendo sem a próxima.
      situacao: ruins.length ? 'vencida' : 'em_dia',
      achados: ibpt.map((s) => ({
        integracao: 'ibpt',
        usamos: s.uf,
        situacao: s.situacao === 'ok' ? 'em_dia' : 'vencendo',
        texto: textoDoIbpt(s),
        data: s.vigente?.vigenciaFim ?? null,
      })) as Achado[],
      fonte: null,
      conferidaEm: null,
      lidaEm: null,
      falha: null,
      mudanca: null,
      decisao: null,
    });
    const regras = await this.regrasPorCidade();
    if (regras) itens.push(regras as (typeof itens)[number]);
    return { semMigration, itens };
  }

  /**
   * As regras por cidade dos Vencimentos (mig 605): a norma conferida há mais de 180 dias é uma dependência "a conferir". É
   * só a conta da data na hora de abrir a tela — nenhuma leitura de rede, nenhuma rotina, e nunca "vencida" (o e-mail da
   * Diretoria é das dependências que param de funcionar; aqui a loja só volta a usar a data do papel).
   */
  private async regrasPorCidade() {
    const regras = (await this.regrasDeVencimento?.paraAsDependencias()) ?? null;
    if (!regras?.length) return null;
    const dia = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
    return {
      id: 'vencimentos-regras',
      nome: 'Vencimentos · regras por cidade',
      tipo: 'norma',
      usamos: 'o prazo, a folga sugerida e a norma que a loja vê em Vencimentos',
      versao: null,
      modelos: null,
      situacao: (regras.some((r) => r.situacao === 'conferir_de_novo') ? 'a_conferir' : 'em_dia') as SituacaoDaDependencia,
      achados: regras.map((r) => ({
        integracao: 'vencimentos-regras',
        usamos: `${r.papel} · ${r.onde}`,
        situacao: r.situacao === 'conferir_de_novo' ? 'a_conferir' : 'em_dia',
        texto: `${r.papel} · ${r.onde}: ${r.norma}. Conferida em ${dia(r.conferidaEm)}; vale para as lojas até ${dia(r.valeAte)}.`,
        data: r.valeAte,
      })) as Achado[],
      fonte: null,
      conferidaEm: null,
      lidaEm: null,
      falha: null,
      mudanca: null,
      decisao: null,
    };
  }

  /** A decisão sobre a mudança vista numa fonte ("conferida" ou "não se aplica"), com a nota. */
  async decidir(fonteId: unknown, decisaoBruta: unknown, notaBruta: unknown, por: string | null) {
    const fonte = FONTES_VIGIADAS.find((f) => f.id === fonteId);
    if (!fonte) throw new BadRequestException('Fonte desconhecida.');
    const decisao = DECISOES.find((d) => d === decisaoBruta);
    if (!decisao) throw new BadRequestException('Decisão inválida: use "conferida" ou "nao_se_aplica".');
    const nota = typeof notaBruta === 'string' ? notaBruta.trim().slice(0, 300) : '';
    if (decisao === 'nao_se_aplica' && !nota) throw new BadRequestException('Diga por que não se aplica ao Regem.');
    const [r] = linhas(
      await this.db.execute(sql`
        update dependencia_leitura set decisao = ${decisao}, decidida_em = now(), decidida_por = ${por}, nota = ${nota || null}, atualizado_em = now()
         where fonte = ${fonte.id} and conferida_em is not null
        returning fonte`),
    );
    if (!r) throw new BadRequestException('Esta fonte ainda não foi lida.');
    return { ok: true, fonte: fonte.id, decisao };
  }
}
