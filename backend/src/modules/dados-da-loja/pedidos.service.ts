import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { dataNoFusoDaLoja, somarDias } from '../../common/data';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { guardaDosGravadores } from './cameras-lidas';
import {
  Autor, TEXTOS, anotarNoPedido, conflito, ehPresidente, exigirDaLoja, exigirPresidente, linhas, lojaDaEscrita, naoAchei, nomeDoAutor, recorteDe, recusar,
  type DetalheDoEvento, type Executor, type TipoDoEvento,
} from './dados.comum';
import * as f from './dados.frases';
import { Fecho, GUARDA_PADRAO, fechosDoPedido } from './dados.regras';
import type { DocumentoVistoDto, FecharPedidoDto, LigarCadastroDto, NovoPedidoDto, SepareiDto } from './dto/dados-da-loja.dto';
import { Vinculo, acharCadastro } from './o-cadastro';
import { PedidoLido, estaLigado, lerPedidos } from './pedido-lido';
import { ComOAviso, QuemRecebeService } from './quem-recebe.service';
import { Guardado, NaVez, VezDoPedidoService, oGuardado } from './vez-do-pedido.service';

/** Quantos dias para trás a loja ainda anota um pedido (ou uma gravação) que ficou para depois. */
const DIAS_PARA_TRAS = 365;
/** Quanto tempo entre um "Lembrar a gerência" e o outro. */
const ENTRE_LEMBRETES_MS = 60 * 60_000;

/** O pedido como a tela (ou o atendente, ou o Mister) manda guardar. O telefone serve só para achar o cadastro: não fica em lugar nenhum. */
export type PedidoNovo = NovoPedidoDto;
export type Registrado = { tipo: 'guardado'; pedido: Guardado; achou: boolean } | { tipo: 'ja_aberto'; id: string; numero: number };

const limpo = (t: string): string => t.replace(/[\p{Cc}\s]+/gu, ' ').trim();

/** Os dias do pedido e os da gravação fazem sentido? A tela confere ao guardar; o Mister, antes de mostrar o botão. `hoje`: o da loja. */
export function conferirOsDias(d: Pick<PedidoNovo, 'dia' | 'quer' | 'gravadoDia' | 'gravadoDe' | 'gravadoAte' | 'gravadoOnde' | 'guardaDias'>, hoje: string): void {
  const antigo = somarDias(hoje, -DIAS_PARA_TRAS);
  if (d.dia > hoje || d.dia < antigo) recusar('O dia do pedido vai de um ano atrás até hoje.', 'DIA_INVALIDO');
  const daGravacao = [d.gravadoDia, d.gravadoDe, d.gravadoAte, d.gravadoOnde, d.guardaDias].some((v) => v !== undefined && v !== null);
  if (d.quer !== 'gravacao') {
    if (daGravacao) recusar(TEXTOS.soEmGravacao, 'NAO_CABE');
    return;
  }
  if (!d.gravadoDia) recusar('Diga o dia da gravação.', 'FALTA_O_DIA');
  if (d.gravadoDia > d.dia || d.gravadoDia < antigo) recusar('A gravação é de um dia até o do pedido, e de um ano para cá.', 'DIA_INVALIDO');
  if (d.gravadoAte && !d.gravadoDe) recusar('Diga também a hora em que começa.', 'FALTA_A_HORA');
}

@Injectable()
export class PedidosService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly vez: VezDoPedidoService,
    private readonly recebe: QuemRecebeService,
  ) {}

  // ── alguém pediu ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────

  /**
   * "Alguém pediu", na tela. O gerente anota o da loja dele e não fica sabendo se a pessoa tem cadastro (CD-13): só o presidente recebe
   * `achou`. A ordem: a chave do diálogo (o toque repetido recebe o que já foi guardado — V149), as recusas, e a gravação.
   */
  async criar(u: AuthUser, unidade: string | null, d: PedidoNovo, agora = new Date()): Promise<Guardado & { achou?: boolean }> {
    exigirDaLoja(u);
    const presidente = ehPresidente(u);
    const { onde } = await recorteDe(this.db, u, unidade);
    const [ja] = await lerPedidos(this.db, u.tenantId, sql`${onde} and p.chave = ${d.chave}::uuid`);
    if (ja) return this.oDaChave(ja, d, presidente);
    const nome = limpo(d.nome);
    if (nome.length < 2) recusar('nome: de 2 a 120 letras.', 'CORPO_INVALIDO');
    if (d.colaboradorId && !presidente) exigirPresidente(u);
    if (d.colaboradorId && d.quem !== 'equipe') recusar('Escolher na lista de quem trabalha aqui só vale para quem trabalha ou trabalhou na loja.', 'NAO_CABE');
    const loja = await lojaDaEscrita(this.db, u, unidade, d.lojaId);
    const hoje = dataNoFusoDaLoja(agora, loja.fuso);
    conferirOsDias(d, hoje);
    const hora = d.dia === hoje ? f.naLoja(agora, loja.fuso).hora : null;
    const r = await this.registrar(u, { ...d, nome }, { lojaId: loja.id, hora });
    if (r.tipo === 'ja_aberto') throw conflito(TEXTOS.jaAberto, 'JA_ABERTO', presidente ? { id: r.id, numero: r.numero } : undefined);
    return { ...r.pedido, ...(presidente ? { achou: r.achou } : {}) };
  }

  /**
   * Guarda o pedido e liga o cadastro, quando acha. Serve à tela e, com um autor sem pessoa, à conversa com o atendente. Uma fila por empresa: o
   * número é um contador só (mig 624), e a mesma chave nunca vira dois pedidos.
   */
  registrar(quem: Autor, d: PedidoNovo, o: { lojaId: string | null; hora: string | null }): Promise<Registrado> {
    const { tenantId } = quem;
    return repetirNoImpasse(() =>
      this.db.transaction(async (tx: any): Promise<Registrado> => {
        await tx.execute(sql`insert into dados_ajuste (tenant_id) values (${tenantId}::uuid) on conflict (tenant_id) do nothing`);
        const [{ proximo_numero: n }] = linhas(await tx.execute(sql`select proximo_numero from dados_ajuste where tenant_id = ${tenantId}::uuid for update`));
        const numero = Number(n);
        const [ja] = await lerPedidos(tx, tenantId, sql`p.chave = ${d.chave}::uuid`);
        if (ja) {
          // A chave é de um pedido de outra loja: para quem pede agora, é outro diálogo.
          if (ja.lojaId !== o.lojaId) throw conflito(TEXTOS.chaveUsada, 'CHAVE_USADA');
          return { tipo: 'guardado', pedido: this.oDaChave(ja, d, false), achou: estaLigado(ja) };
        }

        const vinculo = await acharCadastro(tx, tenantId, { quem: d.quem, telefone: d.telefone, colaboradorId: d.colaboradorId, lojaId: o.lojaId });
        if (d.colaboradorId && !vinculo) throw naoAchei(TEXTOS.semCadastro, 'CADASTRO_NAO_ENCONTRADO');
        const aberto = vinculo ? await this.igualAberto(tx, tenantId, vinculo, d.quer, d.gravadoDia ?? null, null) : null;
        if (aberto) return { tipo: 'ja_aberto', ...aberto };

        const gravacao = d.quer === 'gravacao';
        const guarda = gravacao ? await this.guardaDaLoja(tx, tenantId, o.lojaId, d.guardaDias) : null;
        const [novo] = linhas(
          await tx.execute(sql`
            insert into dados_pedido (tenant_id, unidade_id, numero, chave, quem, quer, por_onde, nome, cliente_id, candidato_id, colaborador_id, pediu_dia, pediu_hora,
                                      gravado_dia, gravado_de, gravado_ate, gravado_onde, guarda_dias, criado_por, criado_por_nome)
            values (${tenantId}::uuid, ${o.lojaId}::uuid, ${numero}, ${d.chave}::uuid, ${d.quem}, ${d.quer}, ${d.porOnde}, ${limpo(d.nome)},
                    ${vinculo?.clienteId ?? null}::uuid, ${vinculo?.candidatoId ?? null}::uuid, ${vinculo?.colaboradorId ?? null}::uuid, ${d.dia}::date, ${o.hora}::time,
                    ${gravacao ? d.gravadoDia : null}::date, ${gravacao ? (d.gravadoDe ?? null) : null}::time, ${gravacao ? (d.gravadoAte ?? null) : null}::time,
                    ${gravacao ? lugar(d.gravadoOnde) : null}, ${guarda}::int, ${quem.colaboradorId}::uuid, ${nomeDoAutor(quem)})
            returning id::text as id, numero, versao`),
        );
        await tx.execute(sql`update dados_ajuste set proximo_numero = proximo_numero + 1 where tenant_id = ${tenantId}::uuid`);
        const pedido: Guardado = { id: novo.id, numero: Number(novo.numero), versao: Number(novo.versao) };
        await anotarNoPedido(tx, pedido.id, quem, 'pediu');
        if (vinculo) await anotarNoPedido(tx, pedido.id, quem, 'achou_cadastro', { como: d.colaboradorId ? 'escolha' : 'telefone' });
        await this.vez.trilha(tx, quem, 'dados.criar', { ...pedido, lojaId: o.lojaId }, { quem: d.quem, quer: d.quer, porOnde: d.porOnde, achou: !!vinculo });
        return { tipo: 'guardado', pedido, achou: !!vinculo };
      }),
    );
  }

  /**
   * Por quantos dias o gravador guarda: o que está em Câmeras manda, e ninguém é perguntado de novo. A loja que ainda não disse vale o que veio no
   * pedido ou o de costume. O pedido fica com o prazo do dia em que foi anotado.
   */
  private async guardaDaLoja(ex: Executor, tenantId: string, lojaId: string | null, dito: number | undefined): Promise<number> {
    const registrada = lojaId ? (await guardaDosGravadores(ex, tenantId, [lojaId])).get(lojaId) : undefined;
    if (registrada !== undefined && dito !== undefined && dito !== registrada) {
      throw conflito(`O gravador desta loja guarda ${f.plural(registrada, 'dia', 'dias')}, pelo que está em Câmeras. Se mudou, corrija lá.`, 'GUARDA_DAS_CAMERAS', { dias: registrada });
    }
    return registrada ?? dito ?? GUARDA_PADRAO;
  }

  /** A mesma chave: o mesmo pedido devolve o que já foi guardado; com outros dados, a pessoa vê o que ficou. */
  private oDaChave(p: PedidoLido, d: PedidoNovo, dizSeAchou: boolean): Guardado & { achou?: boolean } {
    const igual =
      p.quem === d.quem && p.quer === d.quer && p.porOnde === d.porOnde && p.pediuDia === d.dia && (!d.lojaId || p.lojaId === d.lojaId)
      && (p.nome === null || p.nome === limpo(d.nome))
      && (p.quer !== 'gravacao'
        || (p.gravadoDia === d.gravadoDia && p.gravadoDe === (d.gravadoDe ?? null) && p.gravadoAte === (d.gravadoAte ?? null) && p.gravadoOnde === lugar(d.gravadoOnde)
          && (d.guardaDias === undefined || p.guardaDias === d.guardaDias)));
    if (!igual) throw conflito(TEXTOS.chaveUsada, 'CHAVE_USADA');
    return { ...oGuardado(p), ...(dizSeAchou ? { achou: estaLigado(p) } : {}) };
  }

  /** A mesma pessoa, com o mesmo pedido ainda aberto (na gravação, do mesmo dia gravado). */
  private async igualAberto(ex: Executor, tenantId: string, v: Vinculo, quer: string, gravadoDia: string | null, menos: string | null): Promise<{ id: string; numero: number } | null> {
    const [l] = linhas(
      await ex.execute(sql`
        select id::text as id, numero from dados_pedido
         where tenant_id = ${tenantId}::uuid and feito_em is null and quer = ${quer}
           and (cliente_id = ${v.clienteId}::uuid or candidato_id = ${v.candidatoId}::uuid or colaborador_id = ${v.colaboradorId}::uuid)
           and (${gravadoDia}::date is null or gravado_dia = ${gravadoDia}::date) and (${menos}::uuid is null or id <> ${menos}::uuid)
         order by numero limit 1`),
    );
    return l ? { id: l.id, numero: Number(l.numero) } : null;
  }

  // ── o que se faz no pedido aberto ──────────────────────────────────────────────────────────────────────────────────────────────────

  /** Liga o pedido ao cadastro da pessoa, ou troca o errado. Só o presidente: é por ele que o código vai e que os dados saem. */
  async ligar(u: AuthUser, unidade: string | null, id: string, d: LigarCadastroDto, agora = new Date()): Promise<Guardado> {
    exigirPresidente(u);
    return this.vez.naVez(u, unidade, id, agora, async (tx, v) => {
      const { p } = v;
      if (!!d.telefone === !!d.colaboradorId || (d.colaboradorId && p.quem !== 'equipe')) {
        recusar(p.quem === 'equipe' ? 'Escolha a pessoa na lista, ou escreva o telefone.' : 'Escreva o telefone do cadastro.', 'ESCOLHA_O_CADASTRO');
      }
      const achado = await acharCadastro(tx, u.tenantId, { quem: p.quem, telefone: d.telefone, colaboradorId: d.colaboradorId, lojaId: p.lojaId });
      const como = d.colaboradorId ? 'escolha' : 'telefone';
      if (achado && mesmoVinculo(p, achado) && (p.versao === d.versao || (await this.vez.jaFoi(tx, p, u, d.versao, 'achou_cadastro', { como })))) return oGuardado(p);
      this.vez.conferirVersao(p, d.versao);
      this.vez.conferirAcao(v, u, 'cadastro');
      if (!achado) throw naoAchei(TEXTOS.semCadastro, 'CADASTRO_NAO_ENCONTRADO');
      const aberto = await this.igualAberto(tx, u.tenantId, achado, p.quer, p.gravadoDia, p.id);
      if (aberto) throw conflito(TEXTOS.jaAberto, 'JA_ABERTO', aberto);
      // O código que esperava resposta foi ao telefone do cadastro de antes: não prova nada deste.
      await this.vez.fecharCodigo(tx, p);
      return this.vez.mudar(
        tx, p, u, [sql`cliente_id = ${achado.clienteId}::uuid, candidato_id = ${achado.candidatoId}::uuid, colaborador_id = ${achado.colaboradorId}::uuid`],
        { tipo: 'achou_cadastro', detalhe: { como } }, 'dados.cadastro', { trocou: estaLigado(p) },
      );
    });
  }

  /** "Eu vi o documento" (CD-4): quem viu, e o dia. Nunca a foto nem o número. */
  async documento(u: AuthUser, unidade: string | null, id: string, d: DocumentoVistoDto, agora = new Date()): Promise<Guardado & ComOAviso> {
    exigirDaLoja(u);
    let loja: string | null = null;
    const feito = await this.vez.naVez(u, unidade, id, agora, async (tx, v) => {
      const { p } = v;
      loja = p.lojaId;
      const evento: { tipo: TipoDoEvento; detalhe: DetalheDoEvento } = d.ehEla
        ? { tipo: 'conferiu', detalhe: { como: 'documento', dia: d.dia } }
        : { tipo: 'nao_conferiu', detalhe: { dia: d.dia } };
      if (await this.vez.jaFoi(tx, p, u, d.versao, evento.tipo, evento.detalhe)) return oGuardado(p);
      this.vez.conferirVersao(p, d.versao);
      this.vez.conferirAcao(v, u, 'documento');
      this.entre(d.dia, p.pediuDia, p.hoje, 'O documento foi visto entre o dia do pedido e hoje.');
      if (!d.ehEla) return this.vez.mudar(tx, p, u, [sql`prova_recusada_dia = ${d.dia}::date`], evento, 'dados.nao_conferiu');
      await this.vez.fecharCodigo(tx, p);
      const campos = [sql`prova = 'documento', prova_dia = ${d.dia}::date, prova_em = now(), prova_recusada_dia = null`, this.vez.quem('prova_por', u)];
      return this.vez.mudar(tx, p, u, campos, evento, 'dados.conferiu');
    });
    return d.ehEla ? this.recebe.daParteFeita(u, loja, feito) : feito;
  }

  /** "Já separei" (CD-10): onde ficou e em que dia. O vídeo nunca passa pelo Regem. */
  async separei(u: AuthUser, unidade: string | null, id: string, d: SepareiDto, agora = new Date()): Promise<Guardado & ComOAviso> {
    exigirDaLoja(u);
    let loja: string | null = null;
    const feito = await this.vez.naVez(u, unidade, id, agora, async (tx, v) => {
      const { p } = v;
      loja = p.lojaId;
      const detalhe = { onde: d.onde, dia: d.dia };
      if (await this.vez.jaFoi(tx, p, u, d.versao, 'separou', detalhe)) return oGuardado(p);
      this.vez.conferirVersao(p, d.versao);
      this.vez.conferirAcao(v, u, 'separei');
      this.entre(d.dia, p.gravadoDia as string, p.ultimo < p.hoje ? p.ultimo : p.hoje, `O trecho se separa entre o dia gravado e o dia em que o gravador apaga (${f.diaCurto(p.ultimo, p.hoje)}).`);
      return this.vez.mudar(tx, p, u, [sql`separado_dia = ${d.dia}::date, separado_onde = ${d.onde}, separado_em = now()`, this.vez.quem('separado_por', u)], { tipo: 'separou', detalhe }, 'dados.separou');
    });
    return this.recebe.daParteFeita(u, loja, feito);
  }

  /** "Lembrar a gerência": o aviso da parte dela sai de novo, pelo Mister. A resposta diz se alguém recebe. */
  async lembrar(u: AuthUser, unidade: string | null, id: string, versao: number, agora = new Date()): Promise<Guardado & ComOAviso> {
    exigirPresidente(u);
    let loja: string | null = null;
    const feito = await this.vez.naVez(u, unidade, id, agora, async (tx, v) => {
      const { p } = v;
      loja = p.lojaId;
      if (await this.vez.jaFoi(tx, p, u, versao, 'lembrou')) return oGuardado(p);
      this.vez.conferirVersao(p, versao);
      this.vez.conferirAcao(v, u, 'lembrar');
      const [{ cedo }] = linhas(await tx.execute(sql`select coalesce(lembrar_em > now() - make_interval(secs => ${ENTRE_LEMBRETES_MS / 1000}), false) as cedo from dados_pedido where id = ${p.id}::uuid`));
      if (cedo) throw conflito(TEXTOS.jaLembrei, 'JA_LEMBREI');
      return this.vez.mudar(tx, p, u, [sql`lembrar_em = now()`], { tipo: 'lembrou' }, 'dados.lembrou');
    });
    return { ...feito, avisa: await this.recebe.gerencia(u.tenantId, loja) };
  }

  /**
   * Fecha o pedido que não tem caminho próprio: corrigiu, respondeu, o gravador já apagou, a pessoa desistiu ou não era ela. Em "Já corrigi", o
   * nome certo entra no cadastro ligado (a loja não tem outra tela para isso); o endereço e a ficha, a própria pessoa corrige.
   */
  async fechar(u: AuthUser, unidade: string | null, id: string, d: FecharPedidoDto, agora = new Date()): Promise<Guardado> {
    exigirPresidente(u);
    const nome = d.nome === undefined ? null : limpo(d.nome);
    if (nome !== null && (d.como !== 'corrigido' || nome.length < 2)) recusar('O nome certo só entra em "Já corrigi os dados", com 2 letras ou mais.', 'NAO_CABE');
    return this.vez.naVez(u, unidade, id, agora, async (tx, v) => {
      const { p } = v;
      if (p.desfecho === d.como && (await this.vez.jaFoi(tx, p, u, d.versao, 'fechou', { como: d.como }))) return oGuardado(p);
      this.vez.conferirVersao(p, d.versao);
      this.conferirFecho(v, d.como);
      if (nome) await this.corrigirNome(tx, p, nome);
      await this.vez.fecharCodigo(tx, p);
      return this.vez.mudar(
        tx, p, u,
        [sql`desfecho = ${d.como}, feito_dia = ${p.hoje}::date, feito_em = now()`, this.vez.quem('feito_por', u), ...(nome ? [sql`nome = ${nome}`] : [])],
        { tipo: 'fechou', detalhe: { como: d.como } }, 'dados.fechou', nome ? { corrigiuNome: true } : {},
      );
    });
  }

  private conferirFecho(v: NaVez, como: Fecho): void {
    if (fechosDoPedido(v.para).includes(como)) return;
    throw this.vez.recusa(v, como === 'corrigido' ? 'corrigi' : 'fechar');
  }

  private async corrigirNome(tx: any, p: PedidoLido, nome: string): Promise<void> {
    if (p.colaboradorId) recusar('O nome de quem trabalha na loja se corrige em Cadastros › Colaboradores.', 'NAO_CABE');
    // `tabela` sai desta escolha fechada, nunca do pedido.
    const [tabela, id] = p.clienteId ? ['cliente', p.clienteId] : ['candidato', p.candidatoId];
    const r = linhas(
      id
        ? await tx.execute(sql`
            update ${sql.raw(tabela as string)} set nome = ${nome}, atualizado_em = now() where id = ${id}::uuid and tenant_id = ${p.tenantId}::uuid returning id`)
        : [],
    );
    if (!r.length) throw naoAchei(TEXTOS.semCadastro, 'CADASTRO_NAO_ENCONTRADO');
  }

  private entre(dia: string, de: string, ate: string, frase: string): void {
    if (dia < de || dia > ate) recusar(frase, 'DIA_INVALIDO');
  }
}

const lugar = (t: string | null | undefined): string | null => (t ? limpo(t) || null : null);
const mesmoVinculo = (p: PedidoLido, v: Vinculo): boolean => p.clienteId === v.clienteId && p.candidatoId === v.candidatoId && p.colaboradorId === v.colaboradorId;
