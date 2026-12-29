import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../../auth/auth-user';
import { uuidDeChave } from '../../../common/id-deterministico';
import { repetirNoImpasse } from '../../../common/repetir-no-impasse';
import { DRIZZLE, type DrizzleDB } from '../../../db/drizzle.module';
import { AuditoriaService } from '../../auditoria/auditoria.service';
import { ehDia } from '../../cozinha/cozinha-contas';
import { lerPedidoAberto } from '../../cozinha/cozinha-dados';
import { comPonto, diaDito } from '../../cozinha/cozinha-textos';
import { lerAparelhos } from '../../manutencao/manutencao-dados';
import {
  conflito,
  cortar,
  type Executor,
  fotoDaEmpresa,
  type Gravado,
  instante,
  linhas,
  listaPg,
  naoAchei,
  outraNoLugar,
  podeMudar,
  proibido,
  recusar,
} from '../../manutencao/manutencao.comum';
import { somarMeses } from '../../vencimento-regras/vencimento-regras';
import type { CasoMudadoDto, CasoNovoDto, DesfazerPassoDto, PassoDto, QuedaRespondidaDto } from '../dto/manutencao-nuvem.dto';
import { acharAparelho, type LojaNaNuvem, lojasNaNuvem, naTrilha, quemFoi, semValores, veValoresNa } from '../manutencao-nuvem.comum';
import { desfazOPasso, feitoDoPasso, linhaDoCaso, mexeNoCaso, telaDoCaso, type TelaDoCaso, ultimoPasso } from './caso.tela';
import { lerCasos, lerQuedas, type PassoLido, passosQueValem, type QuedaLida } from './casos.leitura';
import { contarPerdas, lerPerdas } from './comida-perdida';
import { type CasoComEstado, comOEstado, type HoraDaQueda, lerALuz, lerSumicosDoVigia } from './luz.leitura';
import { type TelaDaLuz, telaDaLuz, type TelaDoCasoNovo, telaDoCasoNovo } from './luz.tela';
import { formaErrada, type PassoNoCorpo, porQueNaoCabe, SO_QUEM_MUDA, tituloDoPasso } from './passos.regras';
import { MESES_PARA_PEDIR } from './prazos-da-distribuidora';
import type { RespostaDaQueda } from './queda.regras';
import { lerAntesEDepois } from './temperatura-da-queda';

const DIA_MS = 86_400_000;
/** De quantos dias atrás são as quedas que a tela oferece a quem abre um caso. */
const QUEDAS_DESDE_MS = 30 * DIA_MS;

const naoAcheiOCaso = () => naoAchei('Caso não encontrado.', 'CASO_NAO_ENCONTRADO');
const naoAcheiAQueda = () => naoAchei('Esta pergunta não está mais aqui.', 'QUEDA_NAO_ENCONTRADA');
const casoMudou = () => conflito('Alguém mexeu neste caso enquanto você olhava. Confira como está agora e tente de novo.', 'CASO_MUDOU');

const RESPONDEU: Record<RespostaDaQueda, string> = { nada_parou: 'nenhum aparelho parou', nao_foi_luz: 'não foi a luz', parou: 'um aparelho parou' };

type Horas = { caiuDia?: string; caiuHora?: string; voltouDia?: string; voltouHora?: string };

/** O dia e a hora ditos por uma pessoa, no relógio da loja. A mesma hora que a tela mostrava fica com o instante que já estava gravado. */
function horaDita(dia: string | undefined, hora: string | undefined, gravada: number | null, loja: LojaNaNuvem, agora: number): number | null {
  if (dia === undefined && hora === undefined) return gravada;
  if (dia === undefined || hora === undefined) recusar('Informe o dia e a hora juntos.', 'HORA_PELA_METADE');
  if (!ehDia(dia)) recusar('Este dia não existe no calendário.', 'DIA_INVALIDO');
  if (gravada !== null && loja.relogio.dia(gravada) === dia && loja.relogio.hora(gravada) === hora) return gravada;
  const ms = loja.relogio.instante(dia, hora);
  if (ms > agora) recusar('Esta hora ainda não chegou. Confira o dia e a hora.', 'HORA_NO_FUTURO');
  return ms;
}

function conferirHoras(h: Horas, gravada: { caiuEm: number | null; voltouEm: number | null }, loja: LojaNaNuvem, agora: number): HoraDaQueda {
  const caiuEm = horaDita(h.caiuDia, h.caiuHora, gravada.caiuEm, loja, agora);
  if (caiuEm === null) return recusar('Escolha a queda, ou informe o dia e a hora em que a luz caiu.', 'QUAL_QUEDA');
  if (loja.relogio.dia(caiuEm) < somarMeses(loja.hoje, -MESES_PARA_PEDIR)) recusar('Esta queda tem mais de 5 anos, e o prazo para pedir já acabou. Confira o ano.', 'QUEDA_ANTIGA');
  const voltouEm = horaDita(h.voltouDia, h.voltouHora, gravada.voltouEm, loja, agora);
  if (voltouEm !== null && voltouEm < caiuEm) recusar('A luz voltou antes de cair? Confira as horas.', 'VOLTA_ANTES_DA_QUEDA');
  return { caiuEm, voltouEm };
}

/** A queda informada por uma pessoa é uma por loja e por minuto: dois aparelhos da mesma queda ficam nela. */
const idDaQuedaInformada = (lojaId: string, caiuEm: number): string => uuidDeChave('queda-de-luz:pessoa', lojaId, String(caiuEm));

const mesmaLista = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && [...a].sort().join() === [...b].sort().join();

/**
 * "QUEIMOU COM A LUZ" (M3; MT-8 a MT-11): a pergunta da queda, o caso do aparelho e os passos que uma pessoa anota. O Regem junta as provas,
 * conta os prazos da norma e deixa o texto pronto; quem pede, recebe a visita e reclama é uma pessoa. Nada daqui sai para a distribuidora.
 *
 * Responder à pergunta, abrir o caso e anotar o que aconteceu é de quem está na loja com a permissão da manutenção; a resposta deles, o
 * pagamento e o fim, do gerente e do presidente. O passo é só acréscimo: errou, entra uma linha que desfaz o último.
 */
@Injectable()
export class CasosService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
  ) {}

  // ───────────────────────────────────────────── ler ───────────────────────────────

  async lista(u: AuthUser, unidade: string | null, agora = Date.now()): Promise<TelaDaLuz> {
    const lojas = await lojasNaNuvem(this.db, u, unidade, agora);
    const { perguntas, casos } = await lerALuz(this.db, u.tenantId, lojas, agora);
    const aparelhos = await lerAparelhos(this.db, u.tenantId, [...new Set(perguntas.map((p) => p.loja.id))]);
    return telaDaLuz({ lojas, perguntas, casos, aparelhos });
  }

  /** O caso, só se é de uma das lojas que a pessoa vê; o de outra loja responde como o que não existe. `travar` = até o fim da transação. */
  async achar(ex: Executor, u: Pick<AuthUser, 'tenantId'>, lojas: readonly LojaNaNuvem[], id: string, travar = false): Promise<CasoComEstado> {
    const casos = await lerCasos(ex, u.tenantId, lojas.map((l) => l.id), { id, travar });
    const [x] = await comOEstado(ex, u.tenantId, lojas, casos);
    if (!x) throw naoAcheiOCaso();
    return x;
  }

  async ver(u: AuthUser, unidade: string | null, id: string, agora = Date.now()): Promise<TelaDoCaso> {
    const lojas = await lojasNaNuvem(this.db, u, unidade, agora);
    return this.naTela(u, lojas, await this.achar(this.db, u, lojas, id));
  }

  async naTela(u: AuthUser, lojas: readonly LojaNaNuvem[], x: CasoComEstado): Promise<TelaDoCaso> {
    const { caso, loja, aparelho } = x;
    return telaDoCaso({
      ...x,
      lojas,
      temperatura: await lerAntesEDepois(this.db, u.tenantId, loja.id, aparelho, caso.queda.caiuEm),
      perdas: await lerPerdas(this.db, u.tenantId, loja.id, { caiu: loja.relogio.dia(caso.queda.caiuEm), hoje: loja.hoje, escolhidas: caso.comida }),
      pedidoDesde: await lerPedidoAberto(this.db, u.tenantId, aparelho.lojaId, aparelho),
      veValores: veValoresNa(u, loja),
      muda: podeMudar(u),
      quem: u,
    });
  }

  /** "Queimou com a luz", na ficha do aparelho: as quedas destes dias e o que já se sabe. Nada é gravado. */
  async novo(u: AuthUser, unidade: string | null, aparelhoId: string, agora = Date.now()): Promise<TelaDoCasoNovo> {
    const lojas = await lojasNaNuvem(this.db, u, unidade, agora);
    const { aparelho, loja } = await acharAparelho(this.db, u.tenantId, lojas, aparelhoId);
    const desde = agora - QUEDAS_DESDE_MS;
    const deles = await comOEstado(this.db, u.tenantId, lojas, await lerCasos(this.db, u.tenantId, lojas.map((l) => l.id), { aparelhos: [aparelho.id] }));
    const comCaso = new Set(deles.map((x) => x.caso.queda.id));
    const [conta] = linhas(
      await this.db.execute(sql`
        select instalacao from caso_de_luz where tenant_id = ${u.tenantId}::uuid and unidade_id = ${loja.id}::uuid and instalacao is not null order by criado_em desc, id limit 1`),
    );
    return telaDoCasoNovo({
      aparelho,
      loja,
      lojas,
      quedas: (await lerQuedas(this.db, u.tenantId, [loja.id], { desde })).filter((q) => !comCaso.has(q.id)),
      vigia: await lerSumicosDoVigia(this.db, u.tenantId, loja.id, desde),
      aberto: deles.find((x) => x.estado.momento !== 'fim') ?? null,
      instalacao: conta ? String(conta.instalacao) : null,
    });
  }

  // ───────────────────────────────────────────── a pergunta da queda ───────────────────────

  /** "Nada parou" ou "Não foi a luz". "Um não ligou" abre o caso, e a pergunta fica respondida com ele. */
  async responder(u: AuthUser, unidade: string | null, id: string, dto: QuedaRespondidaDto, agora = Date.now()): Promise<Gravado> {
    const lojas = await lojasNaNuvem(this.db, u, unidade, agora);
    const texto = dto.resposta === 'nada_parou' ? 'Guardado: nenhum aparelho parou.' : 'Guardado: não foi a luz.';
    return repetirNoImpasse(() =>
      this.db.transaction(async (tx) => {
        const [q] = await lerQuedas(tx, u.tenantId, lojas.map((l) => l.id), { ids: [id], travar: true });
        if (!q || q.origem !== 'servidor') throw naoAcheiAQueda();
        if (q.resposta === dto.resposta) return { id, repetido: true, texto };
        if (q.resposta) throw conflito(`${quemFoi(q.respondidaPorNome)} já respondeu: ${RESPONDEU[q.resposta]}.`, 'QUEDA_RESPONDIDA');
        if (q.versao !== dto.versao) throw conflito('Esta pergunta mudou enquanto você olhava. Confira como está agora.', 'QUEDA_MUDOU');
        await this.gravarResposta(tx, u, q, dto.resposta, agora);
        return { id, repetido: false, texto };
      }),
    );
  }

  private async gravarResposta(tx: Executor, u: AuthUser, q: QuedaLida, resposta: RespostaDaQueda, agora: number): Promise<void> {
    await tx.execute(sql`
      update queda_de_luz set resposta = ${resposta}, respondida_em = ${instante(agora)}, respondida_por = ${u.colaboradorId ?? null}::uuid, respondida_por_nome = ${u.nome ?? null}::text, versao = versao + 1
       where id = ${q.id}::uuid and tenant_id = ${u.tenantId}::uuid`);
    await naTrilha(this.auditoria, tx, u, {
      lojaId: q.lojaId,
      entidade: 'queda_de_luz',
      id: q.id,
      acao: 'respondeu_sobre_a_queda_de_luz',
      detalhe: { resposta, caiuEm: new Date(q.caiuEm).toISOString(), ...(q.resposta ? { antes: q.resposta } : {}) },
    });
  }

  // ───────────────────────────────────────────── o caso ────────────────────────────

  /** O aparelho que não ligou de novo: numa queda que o servidor mostrou, ou na hora que a pessoa informa. */
  async abrir(u: AuthUser, unidade: string | null, dto: CasoNovoDto, agora = Date.now()): Promise<Gravado> {
    const id = dto.id.toLowerCase();
    const comHora = [dto.caiuDia, dto.caiuHora, dto.voltouDia, dto.voltouHora].some((v) => v !== undefined);
    if ((dto.quedaId !== undefined) === comHora) recusar('Escolha a queda, ou informe o dia e a hora em que a luz caiu.', 'QUAL_QUEDA');
    const oQueHouve = cortar(dto.oQueHouve, 300);
    const instalacao = dto.instalacao === undefined ? null : cortar(dto.instalacao, 40);
    const lojas = await lojasNaNuvem(this.db, u, unidade, agora);
    return repetirNoImpasse(() =>
      this.db.transaction(async (tx) => {
        // O aparelho fica seguro: duas pessoas que abrem o caso dele ao mesmo tempo passam uma de cada vez.
        const { aparelho, loja } = await acharAparelho(tx, u.tenantId, lojas, dto.aparelhoId, true);
        const horas = dto.quedaId === undefined ? conferirHoras(dto, { caiuEm: null, voltouEm: null }, loja, agora) : null;
        const quedaId = horas ? idDaQuedaInformada(loja.id, horas.caiuEm) : dto.quedaId!.toLowerCase();

        const deles = await comOEstado(tx, u.tenantId, lojas, await lerCasos(tx, u.tenantId, lojas.map((l) => l.id), { aparelhos: [aparelho.id] }));
        const ja = deles.find((x) => x.caso.id === id);
        if (ja) {
          const { caso } = ja;
          const igual = caso.criadoPor === (u.colaboradorId ?? null) && caso.queda.id === quedaId && caso.oQueHouve === oQueHouve && caso.guardaComida === dto.guardaComida && caso.instalacao === instalacao;
          if (!igual) throw outraNoLugar('CASO_JA_GRAVADO');
          return { id, repetido: true, texto: this.aberto(ja) };
        }

        const [escolhida] = horas ? [] : await lerQuedas(tx, u.tenantId, [loja.id], { ids: [quedaId], travar: true });
        if (!horas && !escolhida) throw naoAcheiAQueda();
        const caiuEm = horas?.caiuEm ?? escolhida.caiuEm;
        const mesma = deles.find((x) => x.caso.queda.id === quedaId);
        // A mesma falta de luz, com a hora dita por uma pessoa e vista pelo servidor, dá dois horários parecidos: um caso só.
        const perto = deles.find((x) => x.estado.momento !== 'fim' && Math.abs(x.caso.queda.caiuEm - caiuEm) < DIA_MS);
        const outro = mesma ?? perto;
        if (outro)
          throw conflito(
            outro.estado.momento === 'fim' ? 'O caso deste aparelho nesta queda já foi encerrado. Para continuar, abra aquele e desfaça o fim.' : 'Este aparelho já tem um caso aberto desta queda.',
            'CASO_ABERTO',
            { casoId: outro.caso.id },
          );

        const queda = horas ? await this.informarQueda(tx, u, loja, horas, agora) : escolhida;
        if (queda.resposta !== 'parou') await this.gravarResposta(tx, u, queda, 'parou', agora);
        const criado = linhas(
          await tx.execute(sql`
            insert into caso_de_luz (id, tenant_id, unidade_id, queda_id, aparelho_id, o_que_houve, guarda_comida, instalacao, criado_por, criado_por_nome, criado_em)
            values (${id}::uuid, ${u.tenantId}::uuid, ${loja.id}::uuid, ${queda.id}::uuid, ${aparelho.id}::uuid, ${oQueHouve}, ${dto.guardaComida}, ${instalacao}::text,
                    ${u.colaboradorId ?? null}::uuid, ${u.nome ?? null}::text, ${instante(agora)})
            on conflict (id) do nothing returning id`),
        );
        if (!criado.length) throw outraNoLugar('CASO_JA_GRAVADO');
        await naTrilha(this.auditoria, tx, u, {
          lojaId: loja.id,
          entidade: 'caso_de_luz',
          id,
          acao: 'abriu_caso_de_luz',
          detalhe: { aparelho: aparelho.nome, caiuEm: new Date(queda.caiuEm).toISOString(), origem: queda.origem },
        });
        return { id, repetido: false, texto: this.aberto(await this.achar(tx, u, lojas, id)) };
      }),
    );
  }

  private aberto(x: CasoComEstado): string {
    return `Caso aberto. ${comPonto(linhaDoCaso(x.estado, x.loja.hoje))}`;
  }

  private async informarQueda(tx: Executor, u: AuthUser, loja: LojaNaNuvem, h: HoraDaQueda, agora: number): Promise<QuedaLida> {
    const id = idDaQuedaInformada(loja.id, h.caiuEm);
    await tx.execute(sql`
      insert into queda_de_luz (id, tenant_id, unidade_id, origem, caiu_em, voltou_em, resposta, respondida_em, respondida_por, respondida_por_nome, criado_por, criado_por_nome, criado_em)
      values (${id}::uuid, ${u.tenantId}::uuid, ${loja.id}::uuid, 'pessoa', ${instante(h.caiuEm)}, ${h.voltouEm === null ? sql`null` : instante(h.voltouEm)}, 'parou', ${instante(agora)},
              ${u.colaboradorId ?? null}::uuid, ${u.nome ?? null}::text, ${u.colaboradorId ?? null}::uuid, ${u.nome ?? null}::text, ${instante(agora)})
      on conflict (id) do nothing`);
    // Outro aparelho da mesma queda pode ter vindo antes: a hora da volta que faltava entra agora, a que já estava fica.
    if (h.voltouEm !== null) await tx.execute(sql`update queda_de_luz set voltou_em = ${instante(h.voltouEm)} where id = ${id}::uuid and tenant_id = ${u.tenantId}::uuid and voltou_em is null`);
    const [q] = await lerQuedas(tx, u.tenantId, [loja.id], { ids: [id], travar: true });
    return q;
  }

  /** O que está escrito no caso: o que aconteceu, se guarda comida, o número da conta de luz, a comida perdida e a hora. Só o que mudou vem. */
  async mudar(u: AuthUser, unidade: string | null, id: string, dto: CasoMudadoDto, agora = Date.now()): Promise<Gravado> {
    const comHora = [dto.caiuDia, dto.caiuHora, dto.voltouDia, dto.voltouHora].some((v) => v !== undefined);
    const lojas = await lojasNaNuvem(this.db, u, unidade, agora);
    return repetirNoImpasse(() =>
      this.db.transaction(async (tx) => {
        // A queda sempre antes do caso: quem muda a hora segura as duas, nesta ordem.
        if (comHora) {
          const { caso, loja } = await this.achar(tx, u, lojas, id);
          await lerQuedas(tx, u.tenantId, [loja.id], { ids: [caso.queda.id], travar: true });
        }
        const { caso, loja, aparelho, estado } = await this.achar(tx, u, lojas, id, true);
        if (!mexeNoCaso(caso, podeMudar(u), u.colaboradorId)) throw proibido('Quem muda é quem abriu o caso, o gerente da loja ou o presidente.', 'SEM_ACESSO');

        const { queda } = caso;
        const horas = comHora ? conferirHoras(dto, queda, loja, agora) : queda;
        const novo = {
          oQueHouve: dto.oQueHouve === undefined ? caso.oQueHouve : cortar(dto.oQueHouve, 300),
          guardaComida: dto.guardaComida ?? caso.guardaComida,
          instalacao: dto.instalacao === undefined ? caso.instalacao : dto.instalacao === null ? null : cortar(dto.instalacao, 40),
          comida: dto.comida === undefined ? caso.comida : dto.comida.map((c) => c.toLowerCase()),
        };
        const mudaCaiu = horas.caiuEm !== queda.caiuEm;
        const mudaVoltou = horas.voltouEm !== queda.voltouEm;
        const mudaComida = !mesmaLista(novo.comida, caso.comida);
        const mudou = [
          ...(['oQueHouve', 'guardaComida', 'instalacao'] as const).filter((c) => novo[c] !== caso[c]),
          ...(mudaComida ? ['comida'] : []),
          ...(mudaCaiu ? ['caiuEm'] : []),
          ...(mudaVoltou ? ['voltouEm'] : []),
        ];
        if (!mudou.length) return { id, repetido: true, texto: 'Guardado.' };
        if (caso.versao !== dto.versao) throw casoMudou();
        if (estado.momento === 'fim') throw conflito('Este caso já acabou. Para mudar, desfaça o último passo.', 'CASO_ENCERRADO');
        // A da volta se corrige: o computador pode ter sido ligado bem depois de a luz voltar.
        if (queda.origem === 'servidor' && mudaCaiu) throw conflito('A hora em que a luz caiu veio do servidor da loja, e não se muda: é ela que vale como prova.', 'HORA_DO_SERVIDOR');
        if (mudaCaiu) await this.conferirPassosDaQueda(tx, u.tenantId, loja, queda.id, loja.relogio.dia(horas.caiuEm));
        if (mudaComida) {
          const achadas = await contarPerdas(tx, u.tenantId, loja.id, { ids: novo.comida, caiu: loja.relogio.dia(horas.caiuEm), hoje: loja.hoje, escolhidas: caso.comida });
          if (achadas !== novo.comida.length) recusar('Uma destas linhas não está mais no Desperdício desses dias. Confira a lista e escolha de novo.', 'PERDA_NAO_ENCONTRADA');
        }

        if (mudaCaiu || mudaVoltou)
          await tx.execute(sql`
            update queda_de_luz set caiu_em = ${instante(horas.caiuEm)}, voltou_em = ${horas.voltouEm === null ? sql`null` : instante(horas.voltouEm)}, versao = versao + 1
             where id = ${queda.id}::uuid and tenant_id = ${u.tenantId}::uuid`);
        await tx.execute(sql`
          update caso_de_luz set o_que_houve = ${novo.oQueHouve}, guarda_comida = ${novo.guardaComida}, instalacao = ${novo.instalacao}::text, comida = ${listaPg(novo.comida)}::uuid[], versao = versao + 1
           where id = ${id}::uuid and tenant_id = ${u.tenantId}::uuid`);
        const deUmaHoraAOutra = (antes: number | null, depois: number | null) => ({ antes: antes && new Date(antes).toISOString(), depois: depois && new Date(depois).toISOString() });
        await naTrilha(this.auditoria, tx, u, {
          lojaId: loja.id,
          entidade: 'caso_de_luz',
          id,
          acao: 'mudou_caso_de_luz',
          detalhe: {
            aparelho: aparelho.nome,
            mudou,
            ...(mudaCaiu ? { caiuEm: deUmaHoraAOutra(queda.caiuEm, horas.caiuEm) } : {}),
            ...(mudaVoltou ? { voltouEm: deUmaHoraAOutra(queda.voltouEm, horas.voltouEm) } : {}),
          },
        });
        return { id, repetido: false, texto: 'Guardado.' };
      }),
    );
  }

  /** A hora nova não pode ficar depois do que já foi anotado, neste caso e nos outros da mesma queda: a conta dos prazos sairia errada. */
  private async conferirPassosDaQueda(tx: Executor, tenantId: string, loja: LojaNaNuvem, quedaId: string, caiu: string): Promise<void> {
    const antes = (await lerCasos(tx, tenantId, [loja.id], { quedas: [quedaId] })).flatMap((c) => passosQueValem(c.passos)).filter((p) => p.dia! < caiu);
    if (antes.length) throw conflito(`Já há algo anotado em ${diaDito(antes[0].dia!, loja.hoje)}, antes desta hora. Confira o dia da queda.`, 'PASSO_ANTES_DA_QUEDA');
  }

  // ───────────────────────────────────────────── os passos ──────────────────────────

  /** O que aconteceu, com o dia: o pedido, a vistoria, a resposta, uma foto. Toda recusa sai antes de gravar. */
  async passo(u: AuthUser, unidade: string | null, id: string, dto: PassoDto, agora = Date.now()): Promise<Gravado> {
    const passoId = dto.id.toLowerCase();
    const p: PassoNoCorpo = {
      tipo: dto.tipo,
      dia: dto.dia,
      ...(dto.hora === undefined ? {} : { hora: dto.hora }),
      ...(dto.numero === undefined ? {} : { numero: cortar(dto.numero, 60) }),
      ...(dto.como === undefined ? {} : { como: dto.como }),
      ...(dto.valorCentavos === undefined ? {} : { valorCentavos: dto.valorCentavos }),
      ...(dto.nota === undefined ? {} : { nota: cortar(dto.nota, 300) }),
      ...(dto.fotoRef === undefined ? {} : { fotoRef: dto.fotoRef }),
    };
    const errada = formaErrada(p);
    if (errada) recusar(errada.texto, errada.code, errada.status);
    if (!ehDia(p.dia)) recusar('Este dia não existe no calendário.', 'DIA_INVALIDO');
    if (p.fotoRef !== undefined) p.fotoRef = fotoDaEmpresa(String(p.fotoRef), u.tenantId)!;
    if (SO_QUEM_MUDA.includes(p.tipo) && !podeMudar(u)) throw proibido('Quem anota a resposta, o pagamento e o fim é o gerente da loja ou o presidente.', 'SEM_ACESSO');
    const lojas = await lojasNaNuvem(this.db, u, unidade, agora);
    return repetirNoImpasse(() =>
      this.db.transaction(async (tx) => {
        const x = await this.achar(tx, u, lojas, id, true);
        const { caso, loja, aparelho, estado } = x;
        const ve = veValoresNa(u, loja);
        const ja = caso.passos.find((a) => a.id === passoId);
        if (ja && this.mesmoPasso(ja, p, u, ve)) return { id: passoId, repetido: true, texto: feitoDoPasso(p.tipo, estado, loja.hoje) };
        if (ja) throw outraNoLugar('PASSO_JA_GRAVADO');
        if (p.valorCentavos !== undefined && !ve) throw semValores();
        if (caso.versao !== dto.versao) throw casoMudou();
        const naoCabe = porQueNaoCabe(p, estado, loja.hoje);
        if (naoCabe) recusar(naoCabe.texto, naoCabe.code, naoCabe.status);
        await this.gravarPasso(tx, u, x, { ...p, id: passoId, desfazId: null }, agora);
        await naTrilha(this.auditoria, tx, u, {
          lojaId: loja.id,
          entidade: 'caso_de_luz',
          id: caso.id,
          acao: 'anotou_no_caso_de_luz',
          detalhe: { aparelho: aparelho.nome, passo: p.tipo, dia: p.dia, ...(p.como === undefined ? {} : { como: p.como }) },
        });
        return { id: passoId, repetido: false, texto: feitoDoPasso(p.tipo, (await this.achar(tx, u, lojas, id)).estado, loja.hoje) };
      }),
    );
  }

  /** Repetir é da mesma pessoa, com o mesmo conteúdo. Quem não vê valores não ouve que o valor é outro. */
  private mesmoPasso(ja: PassoLido, p: PassoNoCorpo, u: AuthUser, ve: boolean): boolean {
    const igual = (c: 'hora' | 'numero' | 'como' | 'nota' | 'fotoRef'): boolean => ja[c] === (p[c] ?? null);
    return (
      ja.tipo === p.tipo && ja.dia === p.dia && ja.por === (u.colaboradorId ?? null) && (['hora', 'numero', 'como', 'nota', 'fotoRef'] as const).every(igual) && (!ve || ja.valorCentavos === (p.valorCentavos ?? null))
    );
  }

  private async gravarPasso(tx: Executor, u: AuthUser, { caso, loja }: CasoComEstado, p: { id: string; tipo: string; desfazId: string | null } & Partial<Omit<PassoNoCorpo, 'tipo'>>, agora: number): Promise<void> {
    const criado = linhas(
      await tx.execute(sql`
        insert into caso_de_luz_passo (id, tenant_id, unidade_id, caso_id, tipo, dia, hora, numero, como, valor_centavos, nota, foto_ref, desfaz_id, por, por_nome, criado_em)
        values (${p.id}::uuid, ${u.tenantId}::uuid, ${loja.id}::uuid, ${caso.id}::uuid, ${p.tipo}, ${p.dia ?? null}::date, ${p.hora ?? null}::time, ${p.numero ?? null}::text, ${p.como ?? null}::text,
                ${p.valorCentavos ?? null}::bigint, ${p.nota ?? null}::text, ${p.fotoRef ?? null}::text, ${p.desfazId}::uuid, ${u.colaboradorId ?? null}::uuid, ${u.nome ?? null}::text, ${instante(agora)})
        on conflict (id) do nothing returning id`),
    );
    if (!criado.length) throw outraNoLugar('PASSO_JA_GRAVADO');
    await tx.execute(sql`update caso_de_luz set versao = versao + 1 where id = ${caso.id}::uuid and tenant_id = ${u.tenantId}::uuid`);
  }

  /** Desfaz o último passo, porque os prazos contam na ordem; a foto errada sai a qualquer hora. Quem anotou, o gerente ou o presidente. */
  async desfazer(u: AuthUser, unidade: string | null, id: string, dto: DesfazerPassoDto, agora = Date.now()): Promise<Gravado> {
    const linhaId = dto.id.toLowerCase();
    const passoId = dto.passoId.toLowerCase();
    const lojas = await lojasNaNuvem(this.db, u, unidade, agora);
    return repetirNoImpasse(() =>
      this.db.transaction(async (tx) => {
        const x = await this.achar(tx, u, lojas, id, true);
        const { caso, loja, aparelho, estado } = x;
        const feito = (e: CasoComEstado): string => `Desfeito. ${comPonto(linhaDoCaso(e.estado, loja.hoje))}`;
        const ja = caso.passos.find((a) => a.id === linhaId);
        if (ja?.tipo === 'desfez' && ja.desfazId === passoId && ja.por === (u.colaboradorId ?? null)) return { id: linhaId, repetido: true, texto: feito(x) };
        if (ja) throw outraNoLugar('PASSO_JA_GRAVADO');
        const alvo = caso.passos.find((a) => a.id === passoId);
        if (!alvo || alvo.tipo === 'desfez') throw naoAchei('Esta anotação não está mais aqui.', 'PASSO_NAO_ENCONTRADO');
        if (!desfazOPasso(alvo, podeMudar(u), u.colaboradorId)) throw proibido('Quem desfaz é quem anotou, o gerente da loja ou o presidente.', 'SEM_ACESSO');
        if (caso.versao !== dto.versao) throw casoMudou();
        if (!estado.valem.includes(alvo)) throw conflito('Esta anotação já foi desfeita.', 'JA_DESFEITO');
        if (alvo.tipo !== 'foto' && ultimoPasso(estado.valem) !== alvo)
          throw conflito(`Os passos se desfazem do último para o primeiro. Agora, o último é: ${tituloDoPasso(ultimoPasso(estado.valem)!)}.`, 'NAO_E_O_ULTIMO');
        await this.gravarPasso(tx, u, x, { id: linhaId, tipo: 'desfez', desfazId: alvo.id }, agora);
        await naTrilha(this.auditoria, tx, u, {
          lojaId: loja.id,
          entidade: 'caso_de_luz',
          id: caso.id,
          acao: 'desfez_no_caso_de_luz',
          detalhe: { aparelho: aparelho.nome, desfez: alvo.tipo, dia: alvo.dia },
        });
        return { id: linhaId, repetido: false, texto: feito(await this.achar(tx, u, lojas, id)) };
      }),
    );
  }
}
