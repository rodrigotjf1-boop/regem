import { Inject, Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { sql, type SQL } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { idConfigDaLoja, uuidDeChave } from '../../common/id-deterministico';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { regraDoPacote } from '../delivery/bloco-do-pacote';
import { impressorasDoPacote } from '../delivery/pacote-da-via';
import { semAcento, sqlSemAcento } from '../whatsapp/conversa-na-tela';
import {
  ehExposto,
  HORAS_SUGERIDAS,
  limiteDoDia,
  minutosDe,
  naOrdemDoTurno,
  recusaDaFaixa,
  relogioDaLoja,
  temDeFicar,
  TIPOS_DE_EQUIPAMENTO,
  type TipoDeEquipamento,
} from './cozinha-contas';
import {
  type AjustesDaCozinha,
  type Aparelho,
  folgasDaSemana,
  lerAjustes,
  lerAparelhos,
  lerInsumo,
  lerSemana,
  lerUltimasRotinas,
  type ProprioDoEquipamento,
} from './cozinha-dados';
import { acertarRotinas, rotinaEsperada, SEM_ESCOLHA_PROPRIA } from './cozinha-rotina';
import { amostraDaRegra, NOME_DO_TIPO, textoDaNormaQueVem, textoDaRegra, textoDeGuardar, vezesPorDia } from './cozinha-textos';
import {
  conflito,
  cortar,
  type CozinhaMudou,
  EVENTO_DA_COZINHA,
  type Executor,
  linhas,
  listaPg,
  type LojaDaCozinha,
  lojaDaEscrita,
  lojaDaTela,
  lojasVisiveis,
  naoAchei,
  podeMudar,
  proibido,
  recusar,
  TEXTOS,
  travarALoja,
  ufDaLoja,
} from './cozinha.comum';
import type { AjustesDto, EquipamentoMudadoDto, EquipamentoNovoDto, LojaDto, ProcurarDto } from './dto/cozinha.dto';
import { normaQueVem, numeroDaRegra } from './regras-da-cozinha';

/** Entre uma hora de medir e a seguinte do mesmo equipamento: menos que isso as janelas das duas se misturam. */
const ENTRE_AS_HORAS_MIN = 60;
/** Quantos a busca dos ajustes mostra. */
const ACHADOS = 30;

/** A versão que a gaveta do equipamento leu: a do cadastro e a das escolhas próprias dele. Mudar as horas da loja não a muda. */
export const versaoDoEquipamento = (a: Pick<Aparelho, 'versao'>, p: ProprioDoEquipamento): string =>
  `${a.versao}-${uuidDeChave('cozinha_proprio', JSON.stringify([p.horasProprias, p.limiteProprio, p.servicoDe, p.servicoAte])).slice(0, 8)}`;

const proprioDe = (r: ProprioDoEquipamento | undefined | null): ProprioDoEquipamento =>
  r ? { horasProprias: r.horasProprias, limiteProprio: r.limiteProprio, servicoDe: r.servicoDe, servicoAte: r.servicoAte } : SEM_ESCOLHA_PROPRIA;

/** Duas horas a menos de uma hora uma da outra (a da noite e a da madrugada também)? */
function horasColadas(horas: readonly string[]): [string, string] | null {
  const h = naOrdemDoTurno(horas);
  for (let i = 0; i < h.length; i++)
    for (let k = i + 1; k < h.length; k++) {
      const d = Math.abs(minutosDe(h[i]) - minutosDe(h[k]));
      if (Math.min(d, 1440 - d) < ENTRE_AS_HORAS_MIN) return [h[i], h[k]];
    }
  return null;
}

/**
 * OS AJUSTES DAS MEDIDAS, por loja: a rotina (que nasce desligada — SA-2), as horas, a faixa que só aperta (SA-3), e o cadastro dos
 * equipamentos. É do gerente da loja e do presidente. Toda mudança confere a versão que a tela leu, com a loja segura; depois de gravar,
 * `acertarRotinas` cria a versão nova de cada equipamento — o que passou continua como era.
 */
@Injectable()
export class CozinhaAjustesService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
    private readonly eventos: EventEmitter2,
  ) {}

  async ler(u: AuthUser, unidade: string | null, q: LojaDto, agora = Date.now()) {
    this.exigirQuemMuda(u);
    const lojas = await lojasVisiveis(this.db, u, unidade);
    return this.estado(u, lojas, lojaDaTela(lojas, q.lojaId), agora);
  }

  private mudou(tenantId: string, unidadeId: string): void {
    this.eventos.emit(EVENTO_DA_COZINHA, { tenantId, unidadeId } satisfies CozinhaMudou);
  }

  private exigirQuemMuda(u: AuthUser): void {
    if (!podeMudar(u)) throw proibido('Só o gerente da loja e o presidente mudam os ajustes da cozinha.', 'SEM_ACESSO');
  }

  private async estado(u: AuthUser, lojas: readonly LojaDaCozinha[], loja: LojaDaCozinha, agora: number) {
    const [t, l] = [u.tenantId, loja.id];
    const relogio = relogioDaLoja(loja.fuso);
    const hoje = relogio.dia(agora);
    const uf = await ufDaLoja(this.db, t, l);
    const a = await lerAjustes(this.db, t, l);
    const aparelhos = await lerAparelhos(this.db, t, l);
    const ultimas = await lerUltimasRotinas(this.db, t, l);
    const folgas = folgasDaSemana(await lerSemana(this.db, t, l));
    const produtos = a.oleoProdutos.length
      ? linhas(
          await this.db.execute(sql`
            select p.id::text as id, p.nome from produto p
             where p.tenant_id = ${t}::uuid and p.id = any(${listaPg(a.oleoProdutos)}::uuid[]) and p.deleted_at is null order by lower(p.nome) collate "C", p.id`),
        ).map((p) => ({ id: String(p.id), nome: String(p.nome) }))
      : [];
    const impressoras = await impressorasDoPacote(this.db, t, l, a.pacoteImpressoraId);
    const minimo = numeroDaRegra('medir_vezes_por_dia', uf, hoje);
    const vem = normaQueVem(uf, hoje);
    const minimoQueVem = vem ? numeroDaRegra('medir_vezes_por_dia', uf, vem.norma.desde) : null;
    return {
      loja: { id: l, nome: loja.nome },
      lojas: lojas.map(({ id, nome }) => ({ id, nome })),
      hoje,
      aviso: textoDaNormaQueVem(uf, hoje),
      ajustes: {
        versao: a.versao,
        ligada: a.ligada,
        horasFrio: a.horasFrio,
        expostoMinutos: a.expostoMinutos,
        deNovoMinutos: a.deNovoMinutos,
        frioMax: a.frioMax,
        guardarDias: a.guardarDias,
        oleoProdutos: a.oleoProdutos.filter((id) => produtos.some((p) => p.id === id)),
        oleoInsumoId: a.oleoInsumoId,
        amostra: a.amostra,
        avisarEtiqueta: a.avisarEtiqueta,
        frasePacote: a.frasePacote,
        // A impressora excluída do cadastro não existe mais para a tela: sem ela, o bloco já sai na via do pedido.
        pacoteImpressoraId: impressoras.some((i) => i.id === a.pacoteImpressoraId) ? a.pacoteImpressoraId : null,
      },
      mudado: a.mudadoEm !== null && a.versao !== '0' ? { por: a.mudadoPor, dia: relogio.dia(a.mudadoEm), hora: relogio.hora(a.mudadoEm) } : null,
      opcoes: {
        vezes: ([1, 2, 3] as const).map((n) => ({ vezes: n, nome: vezesPorDia(HORAS_SUGERIDAS[n]), horas: [...HORAS_SUGERIDAS[n]] })),
        /** O mínimo de vezes por dia que a regra dali pede, hoje ou quando a nova começar. */
        minimoDeVezes: minimo?.valor ?? null,
        minimoQueVem: vem && minimoQueVem ? { vezes: minimoQueVem.valor, desde: vem.norma.desde } : null,
        geladeira: this.faixasDaGeladeira(uf, hoje),
        guardar: [180, 365, 1825].map((dias) => ({ dias, nome: textoDeGuardar(dias, uf, hoje).tempo })),
        guardarRegra: textoDeGuardar(a.guardarDias, uf, hoje).regra,
        /** A amostra que a regra dali pede; nula = o ajuste nem aparece. */
        amostra: amostraDaRegra(uf, hoje),
        /** O que a regra dali diz do pacote da entrega, e onde a etiqueta dele pode sair. */
        pacote: { ...regraDoPacote(uf, hoje), impressoras },
        tipos: TIPOS_DE_EQUIPAMENTO.map((id) => ({
          id,
          nome: NOME_DO_TIPO[id],
          exposto: ehExposto(id),
          temDeFicar: temDeFicar(id, limiteDoDia(id, uf, hoje, id === 'frio' ? a.frioMax : null)),
          regra: textoDaRegra(id, uf, hoje),
        })),
      },
      equipamentos: aparelhos.map((e) => {
        const p = proprioDe(ultimas.get(e.id));
        const { horas, limite } = rotinaEsperada({ tipo: e.tipo, emUso: true }, p, { ...a, ligada: true }, folgas);
        return {
          id: e.id,
          nome: e.nome,
          tipo: e.tipo,
          nomeDoTipo: NOME_DO_TIPO[e.tipo],
          emUso: e.emUso,
          versao: versaoDoEquipamento(e, p),
          horas,
          temDeFicar: temDeFicar(e.tipo, limiteDoDia(e.tipo, uf, hoje, limite)),
          horasProprias: p.horasProprias,
          limite: p.limiteProprio,
          servicoDe: p.servicoDe,
          servicoAte: p.servicoAte,
        };
      }),
      oleo: { produtos, insumo: await lerInsumo(this.db, t, l, a.oleoInsumoId) },
    };
  }

  /** As faixas da geladeira: a da regra e as mais apertadas. A do pescado leva o nome dela onde a regra dá o número. */
  private faixasDaGeladeira(uf: string | null, hoje: string) {
    const desde = normaQueVem(uf, hoje)?.norma.desde ?? hoje;
    const pescado = numeroDaRegra('frio_max_pescado', uf, hoje) ?? numeroDaRegra('frio_max_pescado', uf, desde);
    const regra = limiteDoDia('frio', uf, hoje, null);
    return [
      { valor: null as number | null, nome: temDeFicar('frio', regra), nota: 'O que a regra pede' as string | null },
      ...[4, 3, 2]
        .filter((n) => (n < regra.valor || regra.exclui) && recusaDaFaixa('frio', uf, hoje, n) === null)
        .map((n) => ({ valor: n as number | null, nome: `Até ${n} °C`, nota: pescado?.valor === n ? 'Com pescado' : null })),
    ];
  }

  /** O que a tela procura para marcar: os produtos que usam a fritadeira, ou o óleo no estoque. */
  async procurar(u: AuthUser, unidade: string | null, q: ProcurarDto) {
    this.exigirQuemMuda(u);
    const loja = lojaDaTela(await lojasVisiveis(this.db, u, unidade), q.lojaId);
    // A busca é texto: o que a pessoa digita nunca vira curinga.
    const texto = `%${semAcento(cortar(q.busca, 60)).replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const daLoja = sql`x.tenant_id = ${u.tenantId}::uuid and x.deleted_at is null and (x.unidade_id = ${loja.id}::uuid or x.unidade_id is null)`;
    const tem = (coluna: SQL): SQL => sql`${sqlSemAcento(coluna)} ilike ${texto}`;
    const achados = linhas(
      await this.db.execute(
        q.que === 'produto'
          ? sql`select x.id::text as id, x.nome, x.codigo as nota, x.unidade_medida as unidade from produto x
                 where ${daLoja} and x.ativo and (${tem(sql`x.nome`)} or ${tem(sql`x.codigo`)}) order by lower(x.nome) collate "C", x.id limit ${ACHADOS + 1}`
          : sql`select x.id::text as id, x.nome, x.nome_comercial as nota, x.unidade_medida as unidade from item_estoque x
                 where ${daLoja} and (${tem(sql`x.nome`)} or ${tem(sql`x.nome_comercial`)}) order by lower(x.nome) collate "C", x.id limit ${ACHADOS + 1}`,
      ),
    );
    return {
      itens: achados.slice(0, ACHADOS).map((x) => ({ id: String(x.id), nome: String(x.nome), nota: x.nota ? String(x.nota) : null, unidade: String(x.unidade ?? 'un') })),
      temMais: achados.length > ACHADOS,
    };
  }

  // ───────────────────────────────────────────── os ajustes da loja ─────────────────────────────

  async mudar(u: AuthUser, unidade: string | null, dto: AjustesDto, agora = Date.now()) {
    this.exigirQuemMuda(u);
    const { versao, lojaId, ...pedido } = dto;
    const mudancas = Object.fromEntries(Object.entries(pedido).filter(([, v]) => v !== undefined)) as Partial<Omit<AjustesDto, 'versao' | 'lojaId'>>;
    if (!Object.keys(mudancas).length) recusar('Nada mudou nos ajustes.', 'NADA_MUDOU');
    const loja = await lojaDaEscrita(this.db, u, unidade, lojaId);
    await repetirNoImpasse(() =>
      this.db.transaction(async (tx) => {
        await travarALoja(tx, loja.id);
        const uf = await ufDaLoja(tx, u.tenantId, loja.id);
        const antes = await lerAjustes(tx, u.tenantId, loja.id, true);
        if (antes.versao !== versao) throw conflito(TEXTOS.mudou, 'AJUSTES_MUDARAM');
        const depois: AjustesDaCozinha = { ...antes, ...mudancas, horasFrio: naOrdemDoTurno(mudancas.horasFrio ?? antes.horasFrio) };
        await this.conferirAjustes(tx, { tenantId: u.tenantId, loja, uf, hoje: relogioDaLoja(loja.fuso).dia(agora), antes, depois, mudancas });
        await tx.execute(sql`
          insert into cozinha_config (id, tenant_id, unidade_id, ligada, horas_frio, exposto_minutos, de_novo_minutos, frio_max, guardar_dias, oleo_produtos, oleo_insumo_id,
                                      amostra, avisar_etiqueta, frase_pacote, pacote_impressora_id, mudado_por, mudado_por_nome)
          values (${idConfigDaLoja('cozinha_config', u.tenantId, loja.id)}::uuid, ${u.tenantId}::uuid, ${loja.id}::uuid, ${depois.ligada}, ${JSON.stringify(depois.horasFrio)}::jsonb,
                  ${depois.expostoMinutos}, ${depois.deNovoMinutos}, ${depois.frioMax}::numeric, ${depois.guardarDias}, ${JSON.stringify(depois.oleoProdutos)}::jsonb,
                  ${depois.oleoInsumoId}::uuid, ${depois.amostra}, ${depois.avisarEtiqueta}, ${depois.frasePacote}, ${depois.pacoteImpressoraId}::uuid,
                  ${u.colaboradorId}::uuid, ${u.nome ?? null}::text)
          on conflict (tenant_id, unidade_id) do update set
            ligada = excluded.ligada, horas_frio = excluded.horas_frio, exposto_minutos = excluded.exposto_minutos, de_novo_minutos = excluded.de_novo_minutos,
            frio_max = excluded.frio_max, guardar_dias = excluded.guardar_dias, oleo_produtos = excluded.oleo_produtos, oleo_insumo_id = excluded.oleo_insumo_id,
            amostra = excluded.amostra, avisar_etiqueta = excluded.avisar_etiqueta, frase_pacote = excluded.frase_pacote,
            pacote_impressora_id = excluded.pacote_impressora_id, mudado_por = excluded.mudado_por, mudado_por_nome = excluded.mudado_por_nome, updated_at = now()`);
        await acertarRotinas(tx, { tenantId: u.tenantId, lojaId: loja.id, agora, quem: { id: u.colaboradorId, nome: u.nome ?? null } });
        await this.auditoria.registrarNaTransacao(tx, {
          tenantId: u.tenantId,
          atorId: u.colaboradorId,
          atorPerfil: u.categoria,
          tipo: 'checklist',
          acao: 'mudou_ajustes_da_cozinha',
          unidadeId: loja.id,
          entidadeTipo: 'cozinha_config',
          entidadeId: idConfigDaLoja('cozinha_config', u.tenantId, loja.id),
          detalhe: Object.fromEntries(Object.keys(mudancas).map((k) => [k, { antes: antes[k as keyof AjustesDaCozinha], depois: depois[k as keyof AjustesDaCozinha] }])),
        });
      }),
    );
    this.mudou(u.tenantId, loja.id);
    return this.estado(u, await lojasVisiveis(this.db, u, unidade), loja, agora);
  }

  private async conferirAjustes(
    tx: Executor,
    p: { tenantId: string; loja: LojaDaCozinha; uf: string | null; hoje: string; antes: AjustesDaCozinha; depois: AjustesDaCozinha; mudancas: Partial<Omit<AjustesDto, 'versao' | 'lojaId'>> },
  ): Promise<void> {
    const { tenantId, loja, uf, hoje, antes, depois, mudancas } = p;
    const liga = mudancas.ligada === true && !antes.ligada;
    if (mudancas.horasFrio) this.conferirHoras(depois.horasFrio);
    const minimo = numeroDaRegra('medir_vezes_por_dia', uf, hoje);
    if (minimo && (mudancas.horasFrio || liga) && depois.horasFrio.length < minimo.valor)
      recusar(`A regra de São Paulo pede pelo menos ${minimo.valor} medidas por dia.`, 'POUCAS_HORAS');
    if (mudancas.frioMax !== undefined && depois.frioMax !== null) {
      const recusa = recusaDaFaixa('frio', uf, hoje, depois.frioMax);
      if (recusa) recusar(recusa, 'FAIXA_RECUSADA');
    }
    if (mudancas.oleoProdutos?.length) {
      const novos = mudancas.oleoProdutos.filter((id) => !antes.oleoProdutos.includes(id));
      const vivos = linhas(
        await tx.execute(sql`
          select id::text as id from produto where tenant_id = ${tenantId}::uuid and id = any(${listaPg(mudancas.oleoProdutos)}::uuid[]) and deleted_at is null
             and (unidade_id = ${loja.id}::uuid or unidade_id is null)`),
      ).map((l) => String(l.id));
      if (novos.some((id) => !vivos.includes(id))) recusar('Um dos produtos marcados não existe mais no cardápio desta loja.', 'PRODUTO_INVALIDO');
      // O que foi excluído do cardápio depois de marcado sai da lista sem travar quem está salvando outra coisa.
      depois.oleoProdutos = mudancas.oleoProdutos.filter((id) => vivos.includes(id));
    }
    if (mudancas.oleoInsumoId && !(await lerInsumo(tx, tenantId, loja.id, mudancas.oleoInsumoId))) recusar('O óleo escolhido não está mais no estoque desta loja.', 'INSUMO_INVALIDO');
    if (mudancas.amostra === true && !antes.amostra && !amostraDaRegra(uf, hoje)) recusar('A regra do estado desta loja não pede a amostra.', 'AMOSTRA_SEM_REGRA');
    const impressora = mudancas.pacoteImpressoraId;
    if (impressora && impressora !== antes.pacoteImpressoraId && !(await impressorasDoPacote(tx, tenantId, loja.id, null)).some((i) => i.id === impressora.toLowerCase()))
      recusar('Esta impressora não está em uso nesta loja. Confira em Configurações › Equipamentos.', 'IMPRESSORA_INVALIDA');
    if (liga) {
      const ultimas = await lerUltimasRotinas(tx, tenantId, loja.id);
      const folgas = folgasDaSemana(await lerSemana(tx, tenantId, loja.id));
      const comHoras = (await lerAparelhos(tx, tenantId, loja.id)).filter((a) => a.emUso && rotinaEsperada(a, proprioDe(ultimas.get(a.id)), depois, folgas).horas.length > 0);
      if (!comHoras.length) throw conflito('Cadastre pelo menos um equipamento antes de ligar a rotina.', 'SEM_EQUIPAMENTO');
    }
  }

  private conferirHoras(horas: readonly string[]): void {
    const coladas = horasColadas(horas);
    if (coladas) recusar(`Deixe pelo menos 1 hora entre uma medida e outra: ${coladas[0]} e ${coladas[1]} estão perto demais.`, 'HORAS_COLADAS');
  }

  // ───────────────────────────────────────────── os equipamentos ───────────────────────────────

  /** O que a loja escolheu para o equipamento, conferido: a faixa só aperta, e a comida exposta diz quando o serviço começa e acaba. */
  private conferirProprio(tipo: TipoDeEquipamento, p: ProprioDoEquipamento, o: { uf: string | null; hoje: string; mudouAsHoras: boolean; mudouOLimite: boolean }): void {
    if ((p.servicoDe === null) !== (p.servicoAte === null)) recusar('Diga o começo e o fim do serviço.', 'FALTA_O_SERVICO');
    if (!ehExposto(tipo) && p.servicoDe) recusar('O começo e o fim do serviço são da comida exposta.', 'SERVICO_SEM_LUGAR');
    if (ehExposto(tipo) && !p.horasProprias && !p.servicoDe) recusar('Diga o começo e o fim do serviço, ou as horas de medir.', 'FALTA_O_SERVICO');
    if (p.servicoDe && p.servicoDe === p.servicoAte) recusar('O começo e o fim do serviço são a mesma hora.', 'FALTA_O_SERVICO');
    if (p.horasProprias && o.mudouAsHoras) {
      this.conferirHoras(p.horasProprias);
      const minimo = ehExposto(tipo) ? null : numeroDaRegra('medir_vezes_por_dia', o.uf, o.hoje);
      if (minimo && p.horasProprias.length < minimo.valor) recusar(`A regra de São Paulo pede pelo menos ${minimo.valor} medidas por dia.`, 'POUCAS_HORAS');
    }
    if (p.limiteProprio !== null && o.mudouOLimite) {
      const recusa = recusaDaFaixa(tipo, o.uf, o.hoje, p.limiteProprio);
      if (recusa) recusar(recusa, 'FAIXA_RECUSADA');
    }
  }

  private async conferirNome(tx: Executor, tenantId: string, lojaId: string, nome: string, menos: string): Promise<void> {
    const [l] = linhas(
      await tx.execute(sql`
        select 1 as ha from aparelho where tenant_id = ${tenantId}::uuid and unidade_id = ${lojaId}::uuid and deleted_at is null and em_uso and id <> ${menos}::uuid
           and lower(trim(nome)) = lower(${nome}) limit 1`),
    );
    if (l) throw conflito('Já existe um equipamento com este nome nesta loja.', 'NOME_REPETIDO');
  }

  async incluirEquipamento(u: AuthUser, unidade: string | null, dto: EquipamentoNovoDto, agora = Date.now()) {
    this.exigirQuemMuda(u);
    const loja = await lojaDaEscrita(this.db, u, unidade, dto.lojaId);
    const nome = cortar(dto.nome, 60);
    const proprio: ProprioDoEquipamento = {
      horasProprias: dto.horas ? naOrdemDoTurno(dto.horas) : null,
      limiteProprio: dto.limite ?? null,
      servicoDe: dto.servicoDe ?? null,
      servicoAte: dto.servicoAte ?? null,
    };
    await repetirNoImpasse(() =>
      this.db.transaction(async (tx) => {
        await travarALoja(tx, loja.id);
        const [ja] = linhas(await tx.execute(sql`select unidade_id::text as loja, nome, tipo from aparelho where id = ${dto.id}::uuid and tenant_id = ${u.tenantId}::uuid`));
        if (ja) {
          const gravado = proprioDe((await lerUltimasRotinas(tx, u.tenantId, loja.id)).get(dto.id));
          if (ja.loja === loja.id && ja.nome === nome && ja.tipo === dto.tipo && JSON.stringify(gravado) === JSON.stringify(proprio)) return;
          throw conflito(TEXTOS.outraNoLugar, 'EQUIPAMENTO_JA_CADASTRADO');
        }
        const uf = await ufDaLoja(tx, u.tenantId, loja.id);
        this.conferirProprio(dto.tipo, proprio, { uf, hoje: relogioDaLoja(loja.fuso).dia(agora), mudouAsHoras: true, mudouOLimite: true });
        await this.conferirNome(tx, u.tenantId, loja.id, nome, dto.id);
        await tx.execute(sql`
          insert into aparelho (id, tenant_id, unidade_id, nome, tipo, em_uso)
          values (${dto.id}::uuid, ${u.tenantId}::uuid, ${loja.id}::uuid, ${nome}, ${dto.tipo}, true)`);
        await acertarRotinas(tx, { tenantId: u.tenantId, lojaId: loja.id, agora, quem: { id: u.colaboradorId, nome: u.nome ?? null }, proprios: new Map([[dto.id.toLowerCase(), proprio]]) });
        await this.anotar(tx, u, loja.id, dto.id, 'incluiu_equipamento_da_cozinha', { nome, tipo: dto.tipo, ...proprio });
      }),
    );
    this.mudou(u.tenantId, loja.id);
    return this.estado(u, await lojasVisiveis(this.db, u, unidade), loja, agora);
  }

  async mudarEquipamento(u: AuthUser, unidade: string | null, id: string, dto: EquipamentoMudadoDto, agora = Date.now()) {
    this.exigirQuemMuda(u);
    const lojas = await lojasVisiveis(this.db, u, unidade);
    const [dono] = linhas(await this.db.execute(sql`select unidade_id::text as loja from aparelho where id = ${id}::uuid and tenant_id = ${u.tenantId}::uuid and deleted_at is null`));
    const loja = dono && lojas.find((l) => l.id === dono.loja);
    if (!loja) throw naoAchei(TEXTOS.naoAcheiEquipamento, 'EQUIPAMENTO_NAO_ENCONTRADO');
    await repetirNoImpasse(() =>
      this.db.transaction(async (tx) => {
        await travarALoja(tx, loja.id);
        await tx.execute(sql`select 1 from aparelho where id = ${id}::uuid for update`);
        const antes = (await lerAparelhos(tx, u.tenantId, loja.id)).find((a) => a.id === id);
        if (!antes) throw naoAchei(TEXTOS.naoAcheiEquipamento, 'EQUIPAMENTO_NAO_ENCONTRADO');
        const proprioAntes = proprioDe((await lerUltimasRotinas(tx, u.tenantId, loja.id)).get(id));
        if (versaoDoEquipamento(antes, proprioAntes) !== dto.versao) throw conflito(TEXTOS.mudou, 'EQUIPAMENTO_MUDOU');
        const nome = dto.nome === undefined ? antes.nome : cortar(dto.nome, 60);
        const tipo = dto.tipo ?? antes.tipo;
        const emUso = dto.emUso ?? antes.emUso;
        const trocouDeTipo = tipo !== antes.tipo;
        // Trocar o tipo recomeça as escolhas: as horas do balcão e a faixa da estufa não servem à geladeira.
        const base = trocouDeTipo ? SEM_ESCOLHA_PROPRIA : proprioAntes;
        const proprio: ProprioDoEquipamento = {
          horasProprias: dto.horas === undefined ? base.horasProprias : dto.horas && naOrdemDoTurno(dto.horas),
          limiteProprio: dto.limite === undefined ? base.limiteProprio : dto.limite,
          servicoDe: dto.servicoDe === undefined ? base.servicoDe : dto.servicoDe,
          servicoAte: dto.servicoAte === undefined ? base.servicoAte : dto.servicoAte,
        };
        const igual = nome === antes.nome && !trocouDeTipo && emUso === antes.emUso && JSON.stringify(proprio) === JSON.stringify(proprioAntes);
        if (igual) return;
        const uf = await ufDaLoja(tx, u.tenantId, loja.id);
        this.conferirProprio(tipo, proprio, {
          uf,
          hoje: relogioDaLoja(loja.fuso).dia(agora),
          mudouAsHoras: JSON.stringify(proprio.horasProprias) !== JSON.stringify(proprioAntes.horasProprias) || trocouDeTipo || (emUso && !antes.emUso),
          mudouOLimite: proprio.limiteProprio !== proprioAntes.limiteProprio || trocouDeTipo || (emUso && !antes.emUso),
        });
        if (emUso && (nome !== antes.nome || !antes.emUso)) await this.conferirNome(tx, u.tenantId, loja.id, nome, id);
        if (trocouDeTipo) {
          const [m] = linhas(await tx.execute(sql`select 1 as ha from cozinha_medida where aparelho_id = ${id}::uuid and tenant_id = ${u.tenantId}::uuid limit 1`));
          if (m) throw conflito('Este equipamento já tem medidas anotadas: o tipo não muda. Tire de uso e cadastre outro.', 'TIPO_EM_USO');
        }
        if (nome !== antes.nome || trocouDeTipo || emUso !== antes.emUso)
          await tx.execute(sql`update aparelho set nome = ${nome}, tipo = ${tipo}, em_uso = ${emUso}, updated_at = now() where id = ${id}::uuid and tenant_id = ${u.tenantId}::uuid`);
        await acertarRotinas(tx, { tenantId: u.tenantId, lojaId: loja.id, agora, quem: { id: u.colaboradorId, nome: u.nome ?? null }, proprios: new Map([[id, proprio]]) });
        await this.anotar(tx, u, loja.id, id, 'mudou_equipamento_da_cozinha', {
          antes: { nome: antes.nome, tipo: antes.tipo, emUso: antes.emUso, ...proprioAntes },
          depois: { nome, tipo, emUso, ...proprio },
        });
      }),
    );
    this.mudou(u.tenantId, loja.id);
    return this.estado(u, lojas, loja, agora);
  }

  private anotar(tx: Executor, u: AuthUser, lojaId: string, id: string, acao: string, detalhe: unknown): Promise<void> {
    return this.auditoria.registrarNaTransacao(tx, {
      tenantId: u.tenantId,
      atorId: u.colaboradorId,
      atorPerfil: u.categoria,
      tipo: 'checklist',
      acao,
      unidadeId: lojaId,
      entidadeTipo: 'aparelho',
      entidadeId: id,
      detalhe,
    });
  }
}
