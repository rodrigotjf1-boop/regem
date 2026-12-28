import { ConflictException, Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../../db/drizzle.module';
import { AuthUser } from '../../../auth/auth-user';
import { idDoAutor, nomeDoAutor } from '../../../common/autor-da-acao';
import { exigirBooleano } from '../../../common/exigir';
import { repetirNoImpasse } from '../../../common/repetir-no-impasse';
import { oEncerramentoMudou } from '../../fiscalizacao/alinhar';
import { dataNaTela, type ComoEncerrou } from '../vencimentos.regras';
import { VencimentosService, dataOpcional, erro, linhas, soOsCampos, textoOpcional, type Loja } from '../vencimentos.service';
import { ajustesDoLeitor } from './ajustes-do-leitor';
import { comALinhaMarcada, nomeDaLinha, quemConferiu } from './conferidas';
import { encerramentoNaTela, sqlEncerramento, type EncerramentoNaTela } from './encerramento';
import { LeitorService, type PapelLidoDoConjunto } from './leitor.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// LEITOR DE DOCUMENTOS (LD2) — O QUE A PESSOA RESOLVE NA GAVETA: "Já conferi" em cada linha de "Para conferir", e, no auto de
// infração, "Já entreguei a defesa", "Já paguei a multa" e o "Desfazer". Nada aqui muda o que foi lido nem chama a IA.
//
// As três repetem sem estrago (V149): o segundo toque diz que já estava, sem linha nova na trilha. E as três conferem o que a
// tela mostrou (V141): o papel que mudou no meio volta 409, para a pessoa abrir de novo.

/** O número do protocolo, como está no comprovante. */
const PROTOCOLO_MAX = 60;

@Injectable()
export class LeitorAcoesService {
  private readonly log = new Logger('LeitorAcoes');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly vencimentos: VencimentosService,
    private readonly leitor: LeitorService,
  ) {}

  private mudou() {
    return new ConflictException({ message: 'O papel mudou enquanto você olhava. Abra de novo.', code: 'VENCIMENTO_MUDOU' });
  }

  private transacao<T>(oque: string, fazer: (tx: any) => Promise<T>): Promise<T> {
    return repetirNoImpasse(() => this.db.transaction(fazer), { aoRepetir: (n, e: any) => this.log.warn(`${oque} repetiu a gravação (${n}): ${e?.code ?? e?.message}`) });
  }

  // ───────────────────────────── "Já conferi" ─────────────────────────────

  /**
   * Marca (ou desmarca) uma linha de "Para conferir". A linha se reconhece pela chave e pelo motivo (`marca`) que a tela mostrou:
   * com outro motivo, ela é outra pergunta.
   */
  async conferi(user: AuthUser, unidade: string | null, id: string, dtoCru: any): Promise<{ id: string; jaEstava: boolean }> {
    this.leitor.exigirLigado();
    const d = soOsCampos(dtoCru, ['chave', 'marca', 'conferi']);
    const conferi = exigirBooleano(d.conferi, 'conferi');
    if (typeof d.chave !== 'string' || !/^[a-z_0-9]{1,60}$/.test(d.chave) || typeof d.marca !== 'string' || !/^[0-9a-f]{16}$/.test(d.marca))
      throw erro('Mande a linha como a tela a mostrou.', 'VENCIMENTO_INVALIDO');
    const lojas = await this.vencimentos.lojasDe(user, unidade);
    const p = await this.leitor.papelEmUso(user, unidade, id, undefined, lojas);
    const { hoje } = p.loja as Loja;
    const visto = await this.leitor.conjunto(user, p.id, hoje);
    const i = visto.findIndex((x) => x.id === p.id);
    const linha =
      i < 0
        ? undefined
        : (await this.leitor.linhasDaGavetaDe(user, p.loja, p.tipo, visto, i, await ajustesDoLeitor(this.db, user.tenantId))).find((x) => x.linha.chave === d.chave && x.linha.marca === d.marca)?.linha;
    if (!linha) throw this.mudou();

    const jaEstava = await this.transacao('a linha conferida', async (tx) => {
      // O contrato primeiro: é ele que segura a vez de tudo o que mexe no conjunto.
      if (i) await this.leitor.papelEmUso(user, unidade, visto[0].id, tx, lojas);
      await this.leitor.papelEmUso(user, unidade, p.id, tx, lojas);
      const agora = await this.leitor.conjunto(user, p.id, hoje, tx);
      if (versoes(agora) !== versoes(visto)) throw this.mudou();
      if (!!quemConferiu(linha, agora, i) === conferi) return true;
      const quem = conferi ? { por: idDoAutor(user), porNome: nomeDoAutor(user) ?? 'Alguém da loja', em: await this.agoraNoBanco(tx) } : null;
      await this.leitor.acertarOQuePede(tx, user, p.tipo, hoje, agora, comALinhaMarcada(linha, p.tipo, agora, i, quem));
      await this.vencimentos.anotar(tx, user, p.id, conferi ? 'conferiu' : 'desconferiu', { linha: nomeDaLinha(linha) });
      return false;
    });
    if (!jaEstava) await this.vencimentos.auditar(user, p.unidadeId, 'vencimento.conferi', p.id, { tipo: p.tipo, linha: linha.chave, conferi });
    return { id: p.id as string, jaEstava };
  }

  private async agoraNoBanco(tx: any): Promise<string> {
    const [r] = linhas(await tx.execute(sql`select to_char(clock_timestamp() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as em`));
    return String(r.em);
  }

  // ───────────────────────────── a defesa entregue e a multa paga ─────────────────────────────

  /**
   * Encerra o auto de infração, lido ou não. A defesa pede o número do protocolo, ou o "não tenho o número". O "Estou resolvendo"
   * não se mexe: desfeito o encerramento, o papel volta como estava.
   */
  async encerrar(user: AuthUser, unidade: string | null, id: string, dtoCru: any): Promise<{ id: string; jaEstava: boolean; encerrado: EncerramentoNaTela }> {
    this.leitor.exigirLigado();
    const d = soOsCampos(dtoCru, ['como', 'dia', 'protocolo', 'semProtocolo']);
    const como: ComoEncerrou | null = d.como === 'defesa' || d.como === 'multa' ? d.como : null;
    if (!como) throw erro('Diga o que aconteceu: a defesa foi entregue ou a multa foi paga.', 'LEITOR_ENCERRAMENTO_INVALIDO');
    const dia = dataOpcional(d.dia, 'O dia');
    if (!dia) throw erro(como === 'defesa' ? 'Escolha o dia em que a defesa foi entregue.' : 'Escolha o dia em que a multa foi paga.', 'LEITOR_ENCERRAMENTO_INVALIDO');
    const protocolo = textoOpcional(d.protocolo, 'O protocolo', PROTOCOLO_MAX);
    const semProtocolo = d.semProtocolo === undefined || d.semProtocolo === null ? false : exigirBooleano(d.semProtocolo, 'semProtocolo');
    if (protocolo && semProtocolo) throw erro('Escreva o número do protocolo ou marque que não tem, não os dois.', 'LEITOR_ENCERRAMENTO_INVALIDO');
    if (como === 'defesa' && !protocolo && !semProtocolo) throw erro('Escreva o número do protocolo, ou marque que não tem o número.', 'LEITOR_FALTA_O_PROTOCOLO');

    const lojas = await this.vencimentos.lojasDe(user, unidade);
    const feito = await this.transacao('o encerramento do auto', async (tx) => {
      const p = await this.oAuto(tx, user, unidade, id, lojas);
      const { hoje } = p.loja as Loja;
      if (p.encerrado) {
        const mesmo = p.encerrado.como === como && p.encerrado.dia === dia && p.encerrado.protocolo === protocolo;
        if (!mesmo) throw new ConflictException({ message: `Este auto já está resolvido: ${p.encerrado.frase}. Para mudar, desfaça antes.`, code: 'LEITOR_JA_ENCERRADO', encerrado: p.encerrado });
        return { p, encerrado: p.encerrado, jaEstava: true };
      }
      if (dia > hoje) throw erro('O dia é hoje ou antes: marque depois de entregar ou de pagar.', 'LEITOR_ENCERRAMENTO_INVALIDO');
      if (p.recebidoEm && dia < p.recebidoEm) throw erro(`O auto foi recebido em ${dataNaTela(p.recebidoEm)}: o dia não pode ser antes disso.`, 'LEITOR_ENCERRAMENTO_INVALIDO');
      const [e] = linhas(
        await tx.execute(sql`
          update vencimento_papel p
             set encerrado_como = ${como}, encerrado_dia = ${dia}::date, encerrado_protocolo = ${protocolo}::text, encerrado_em = clock_timestamp(),
                 encerrado_por = ${idDoAutor(user)}::uuid, encerrado_por_nome = ${nomeDoAutor(user)}, atualizado_em = clock_timestamp()
           where p.id = ${p.id}::uuid and p.tenant_id = ${user.tenantId}::uuid and p.encerrado_em is null
          returning ${sqlEncerramento} as encerrado`),
      );
      if (!e) throw this.mudou();
      await this.vencimentos.anotar(tx, user, p.id, 'encerrou', { como, dia, protocolo });
      await oEncerramentoMudou(tx, user, p.id, { como, dia, protocolo });
      return { p, encerrado: encerramentoNaTela(e.encerrado, hoje)!, jaEstava: false };
    });
    if (!feito.jaEstava) await this.vencimentos.auditar(user, feito.p.unidadeId, 'vencimento.encerrou', feito.p.id, { como, dia, semProtocolo: !protocolo });
    return { id: feito.p.id, jaEstava: feito.jaEstava, encerrado: feito.encerrado };
  }

  /** "Desfazer": o auto volta a pedir atenção, pela data dele. `encerradoEm` é o que a tela mostrou. */
  async reabrir(user: AuthUser, unidade: string | null, id: string, dtoCru: any): Promise<{ id: string; jaEstava: boolean }> {
    this.leitor.exigirLigado();
    const d = soOsCampos(dtoCru, ['encerradoEm']);
    if (typeof d.encerradoEm !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z$/.test(d.encerradoEm)) throw erro('Mande o que a tela mostrou.', 'VENCIMENTO_INVALIDO');
    const lojas = await this.vencimentos.lojasDe(user, unidade);
    const { p, jaEstava } = await this.transacao('o desfazer do auto', async (tx) => {
      const auto = await this.oAuto(tx, user, unidade, id, lojas);
      if (!auto.encerrado) return { p: auto, jaEstava: true };
      if (auto.encerrado.em !== d.encerradoEm) throw this.mudou();
      await tx.execute(sql`
        update vencimento_papel
           set encerrado_como = null, encerrado_dia = null, encerrado_protocolo = null, encerrado_em = null, encerrado_por = null, encerrado_por_nome = null,
               atualizado_em = clock_timestamp()
         where id = ${auto.id}::uuid and tenant_id = ${user.tenantId}::uuid`);
      await this.vencimentos.anotar(tx, user, auto.id, 'reabriu', { como: auto.encerrado.como, dia: auto.encerrado.dia });
      await oEncerramentoMudou(tx, user, auto.id, null);
      return { p: auto, jaEstava: false };
    });
    if (!jaEstava) await this.vencimentos.auditar(user, p.unidadeId, 'vencimento.reabriu', p.id, {});
    return { id: p.id, jaEstava };
  }

  /** O auto em uso, travado, com o encerramento e o dia em que ele foi recebido. O suspeito não tem defesa nem multa: ninguém sabe se ele é de verdade. */
  private async oAuto(tx: any, user: AuthUser, unidade: string | null, id: string, lojas: Loja[]): Promise<any> {
    const p = await this.leitor.papelEmUso(user, unidade, id, tx, lojas);
    if (p.tipo !== 'auto_infracao') throw erro('Só o auto de infração tem defesa e multa.', 'LEITOR_SEM_ENCERRAMENTO');
    const [a] = linhas(
      await tx.execute(sql`
        select ${sqlEncerramento} as encerrado, coalesce(f.suspeito, false) as suspeito,
               (select c->'partes'->>'dia' from jsonb_array_elements(f.campos) c where c->>'chave' = 'ciencia' limit 1) as "recebidoEm"
          from vencimento_papel p left join vencimento_ficha f on f.papel_id = p.id
         where p.id = ${p.id}::uuid and p.tenant_id = ${user.tenantId}::uuid`),
    );
    if (a?.suspeito) throw erro('Este papel foi guardado como suspeito. Confirme no órgão antes de pagar ou de se defender.', 'LEITOR_SUSPEITO_SEM_DATA');
    return { ...p, encerrado: encerramentoNaTela(a?.encerrado, p.loja.hoje), recebidoEm: a?.recebidoEm ?? null };
  }
}

/** Mudou qualquer papel do conjunto (a ficha, a data, a folga, um aditivo a mais ou a menos): a linha que a tela mostrou pode ser outra. */
const versoes = (c: readonly PapelLidoDoConjunto[]): string => c.map((x) => `${x.id}/${x.versaoLida}`).join(' ');
