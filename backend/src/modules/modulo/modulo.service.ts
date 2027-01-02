import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { empresa, moduloAtivacao, unidade } from '../../db/schema';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { AuthUser } from '../../auth/auth-user';
import { podeAcessar } from '../../auth/permissoes';
import { RAMO_DA_EMPRESA_COM_BOLETIM } from '../pulso/pulso.regras';
import { MARCA_DO_PONTO_OFICIAL } from '../../common/ponto-na-secullum';
import { comprasProntasLigada } from '../../common/compras-prontas';
import { avaliacoesComResposta } from '../../common/avaliacoes-com-resposta';
import { campanhasComTeto } from '../../common/campanhas-com-teto';
import { vagasEmOrdem } from '../../common/vagas-em-ordem';
import { segurancaDosAlimentosDisponivel } from '../../common/seguranca-dos-alimentos';
import { regrasDoSalaoDisponivel } from '../../common/regras-do-salao';
import { treinoDaEquipeDisponivel } from '../../common/treino-da-equipe';
import { iaDoDonoAberta } from '../../common/ia-do-dono';
import { caixaConferidoDisponivel } from '../../common/caixa-conferido';
import { padraoPorFotoDisponivel } from '../../common/padrao-por-foto';
import { lucroDoPratoLigado } from '../../common/lucro-do-prato';
import { entregadorDeForaLigado } from '../../common/entregador-de-fora';
import { quantoPrepararLigado } from '../../common/quanto-preparar';
import { lerLixoAqui } from '../sobra-do-dia/lixo-ajuste';
import { misterAutorizacoesLigado } from '../../common/mister-autorizacoes';
import { pacoteDisponivel } from '../pacote-contador/pacote.comum';
import { prazosParaEla } from '../prazos-pessoas/prazos-pessoas.comum';
import { saudeESegurancaDisponivel } from '../saude-trabalho/saude-trabalho.comum';

// Módulos ativáveis do produto. `padrao` = estado quando nada foi configurado (sem `padrao`, o módulo nasce LIGADO).
export const MODULOS: { chave: string; label: string; emoji: string; padrao?: boolean }[] = [
  { chave: 'app_colaborador', label: 'App do Colaborador', emoji: '📱' },
  { chave: 'kds', label: 'KDS de Alertas', emoji: '🖥️' },
  { chave: 'terminal_ponto', label: 'Terminal de Ponto', emoji: '🕐' },
  { chave: 'bot', label: 'Bot de Suporte', emoji: '🤖' },
  // Mesas e comandas (09/10/2026): a loja que só vende no balcão desliga — some o menu, as rotas de
  // mesa recusam e a venda do balcão não aceita mesa. Corte do garçom e do QR da mesa: PR seguinte.
  { chave: 'mesas', label: 'Mesas e comandas', emoji: '🍽️' },
  // Vagas e candidatos (mig 389): a página pública de vagas e Pessoas › Candidatos. Desligado: some o menu, as rotas da
  // loja recusam e a página pública responde "não encontrada". A página em si nasce desligada (a loja liga quando quiser).
  { chave: 'vagas', label: 'Vagas e candidatos', emoji: '🧑‍🍳' },
  // Mister (protótipo `mockups/regem-mister.html`, aprovado em 13/11/2026): o administrador virtual — o item "Mister" do
  // menu do presidente, com a chave de IA da empresa e o uso dela (mig 415). É o único módulo que NASCE DESLIGADO: o
  // presidente liga em Visão C&O quando quiser; antes disso o menu não aparece para ninguém.
  { chave: 'mister', label: 'Mister', emoji: '✨', padrao: false },
  // Perfil do cliente (docs/plano-perfil-cliente.md, D10, mig 459): o cálculo do perfil dos clientes diretos (gosto,
  // ritmo, valor, reclamações) e a ficha em Delivery › Clientes. NASCE DESLIGADO: é tratamento de dado pessoal por
  // legítimo interesse — quem decide ligar é a loja (a controladora), pelo presidente.
  { chave: 'perfil_cliente', label: 'Perfil do cliente', emoji: '🧭', padrao: false },
  // Contratação (frente 2, mig 582): o "Contratar" com o vínculo intermitente, a admissão pelo link seguro, o contrato e o
  // registro no eSocial. NASCE DESLIGADO: ligado, o "Contratar" da ficha segue o fluxo novo (a admissão); desligado, o de
  // antes (o cadastro direto). O presidente liga em Visão C&O.
  { chave: 'contratacao', label: 'Contratação', emoji: '📝', padrao: false },
];
const CHAVES = new Set(MODULOS.map((m) => m.chave));
// O estado do módulo quando ninguém escolheu nada (nem a rede, nem a loja). Chave fora da lista = ligado, como sempre foi.
const PADRAO = new Map(MODULOS.map((m) => [m.chave, m.padrao !== false]));
const padraoDe = (modulo: string): boolean => PADRAO.get(modulo) ?? true;

// Ponte entre o nome do módulo aqui e o do PLANO contratado (`ativacao.modulos`),
// que usa 'ponto' onde aqui é 'terminal_ponto'. Sem isso o Terminal de Ponto
// pareceria fora do plano em toda empresa.
// `null` = módulo que NÃO é vendido à parte (faz parte do produto): o plano não o limita. Sem isso,
// toda empresa com plano registrado veria 'mesas' como "fora do plano" — a lista do plano não o cita.
const NO_PLANO: Record<string, string | null> = {
  app_colaborador: 'app_colaborador',
  kds: 'kds',
  terminal_ponto: 'ponto',
  bot: 'bot',
  mesas: null,
  vagas: null,
  mister: null,
  perfil_cliente: null,
  contratacao: null,
};
// O plano contratado deixa este módulo de fora?
function foraDoPlano(plano: Set<string> | null, modulo: string): boolean {
  if (!plano) return false;
  const noPlano = modulo in NO_PLANO ? NO_PLANO[modulo] : modulo;
  return noPlano !== null && !plano.has(noPlano);
}
// Os módulos do plano a partir de `ativacao.modulos` (lista vazia ou ausente = sem limite) — a MESMA leitura no `ativo` e no lote.
function conjuntoDoPlano(mods: unknown): Set<string> | null {
  if (!Array.isArray(mods) || !mods.length) return null;
  return new Set(mods.map((m: any) => String(m)));
}

@Injectable()
export class ModuloService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
  ) {}

  private async rows(q: any): Promise<any[]> {
    const r: any = await this.db.execute(q);
    return r.rows ?? r;
  }

  // Módulos que a empresa CONTRATOU (plano/licença). É o teto: o que não está no
  // plano não pode ser ligado nem aparece no menu, nem para o presidente — não é
  // restrição de perfil, é algo que a loja não comprou. Sem ativação registrada,
  // não limitamos (instalações antigas e ambiente de teste seguem como antes).
  private async doPlano(tenantId: string, db: DrizzleDB = this.db): Promise<Set<string> | null> {
    const r: any = await db.execute(sql`
      select modulos from ativacao
      where tenant_id = ${tenantId} and status = 'ativado'
      order by atualizado_em desc nulls last limit 1
    `);
    return conjuntoDoPlano((r?.rows ?? r)?.[0]?.modulos);
  }

  // Um módulo está ativo para uma unidade se: estiver no plano contratado E
  // (houver override da loja → usa ele; senão o padrão da rede; senão o padrão do módulo —
  // ligado, menos o que nasce desligado). Trava real de acesso.
  // `db`: quem lê dentro de uma transação passa a dela (V136 — a venda, achado lateral do DES-R1-27); sem ele, o banco do serviço.
  async ativo(tenantId: string, unidadeId: string | null, modulo: string, db: DrizzleDB = this.db): Promise<boolean> {
    const plano = await this.doPlano(tenantId, db);
    if (foraDoPlano(plano, modulo)) return false;
    if (unidadeId) {
      const [loja] = await db
        .select({ ativo: moduloAtivacao.ativo })
        .from(moduloAtivacao)
        .where(
          and(
            eq(moduloAtivacao.tenantId, tenantId),
            eq(moduloAtivacao.unidadeId, unidadeId),
            eq(moduloAtivacao.modulo, modulo),
          ),
        );
      if (loja) return loja.ativo;
    }
    const [rede] = await db
      .select({ ativo: moduloAtivacao.ativo })
      .from(moduloAtivacao)
      .where(
        and(
          eq(moduloAtivacao.tenantId, tenantId),
          isNull(moduloAtivacao.unidadeId),
          eq(moduloAtivacao.modulo, modulo),
        ),
      );
    return rede ? rede.ativo : padraoDe(modulo);
  }

  /**
   * O `ativo` de VÁRIAS lojas numa consulta só (DES-R1-18, auditoria de Desempenho R1): o plano contratado e as linhas da rede
   * e DESTAS lojas vêm juntos (o leitor filtra — a da loja ou a sem loja, V59) e a precedência é a mesma do `ativo`: fora do
   * plano = desligado; senão a linha da loja; senão a da rede; senão o padrão do módulo. Devolve o estado de cada loja pedida,
   * com a chave como veio; lista vazia = nenhuma consulta. Antes, quem precisava de várias lojas chamava o `ativo` loja por
   * loja (2 a 3 consultas cada).
   * `db`: quem lê dentro de uma transação passa a dela (V136 — a venda lê o KDS da loja por aqui, no savepoint dela); sem ele,
   * o banco do serviço.
   */
  async ativoNasLojas(
    tenantId: string,
    unidadeIds: string[],
    modulo: string,
    db: DrizzleDB = this.db,
  ): Promise<Map<string, boolean>> {
    const out = new Map<string, boolean>();
    const ids = [...new Set(unidadeIds.filter((id) => !!id))];
    if (!ids.length) return out;
    const r: any = await db.execute(sql`
      select (select a.modulos from ativacao a
               where a.tenant_id = ${tenantId} and a.status = 'ativado'
               order by a.atualizado_em desc nulls last limit 1) as plano,
             m.unidade_id::text as "unidadeId", m.ativo
        from (select 1) um
        left join modulo_ativacao m
          on m.tenant_id = ${tenantId} and m.modulo = ${modulo}
         and (m.unidade_id is null or m.unidade_id in (${sql.join(
           ids.map((id) => sql`${id}::uuid`),
           sql`, `,
         )}))`);
    const lidas: any[] = r?.rows ?? r;
    if (foraDoPlano(conjuntoDoPlano(lidas[0]?.plano), modulo)) {
      for (const id of ids) out.set(id, false);
      return out;
    }
    let rede: boolean | undefined;
    const daLoja = new Map<string, boolean>();
    for (const l of lidas) {
      if (l.ativo === null || l.ativo === undefined) continue; // a linha do `left join` quando não há escolha nenhuma
      if (l.unidadeId === null || l.unidadeId === undefined) rede = !!l.ativo;
      else daLoja.set(String(l.unidadeId).toLowerCase(), !!l.ativo);
    }
    for (const id of ids) out.set(id, daLoja.get(id.toLowerCase()) ?? rede ?? padraoDe(modulo));
    return out;
  }

  // Estado completo para a tela do presidente: rede + overrides por loja.
  async estado(tenantId: string) {
    const unidades = await this.rows(sql`
      select id, nome from unidade
      where tenant_id = ${tenantId} and deleted_at is null order by nome`);
    const linhas = await this.db
      .select()
      .from(moduloAtivacao)
      .where(eq(moduloAtivacao.tenantId, tenantId));

    const rede: Record<string, boolean> = {};
    const porUnidade: Record<string, Record<string, boolean>> = {};
    for (const m of MODULOS) rede[m.chave] = padraoDe(m.chave); // o padrão do módulo (ligado, menos o que nasce desligado)
    for (const l of linhas) {
      // Só os módulos da lista: a marca do ponto oficial (`ponto_oficial`, PS-4) mora nesta tabela, mas não é módulo da tela.
      if (!CHAVES.has(l.modulo)) continue;
      if (l.unidadeId == null) rede[l.modulo] = l.ativo;
      else {
        porUnidade[l.unidadeId] ??= {};
        porUnidade[l.unidadeId][l.modulo] = l.ativo;
      }
    }
    return { modulos: MODULOS, unidades, rede, porUnidade };
  }

  // Estado resolvido para a unidade do usuário logado (apps checam ao abrir).
  async meus(user: AuthUser) {
    const out: Record<string, boolean> = {};
    for (const m of MODULOS) out[m.chave] = await this.ativo(user.tenantId, user.unidadeId ?? null, m.chave);
    // Notícias do ramo não é módulo contratado: o item do menu só existe para o ramo que tem boletim (o servidor confere).
    const [e] = await this.db.select({ ramo: empresa.ramo }).from(empresa).where(eq(empresa.id, user.tenantId));
    out.noticias_ramo = e?.ramo === RAMO_DA_EMPRESA_COM_BOLETIM;
    // O pedido pronto e os preços também não são módulo: a chave liga a parte inteira, e só com ela existe Configurações › Compras.
    out.compras_prontas = comprasProntasLigada();
    // O ponto oficial (PS-3/PS-4): a loja da pessoa bate o ponto na Secullum — o menu mostra Gerenciamento de ponto mesmo sem o
    // Terminal de Ponto. Sem loja fixa (o presidente), alguma loja da empresa. Não é módulo: é a marca que a ligação grava.
    const r: any = await this.db.execute(sql`
      select exists (select 1 from modulo_ativacao
                      where tenant_id = ${user.tenantId}::uuid and modulo = ${MARCA_DO_PONTO_OFICIAL} and ativo
                        ${user.unidadeId ? sql`and unidade_id = ${user.unidadeId}::uuid` : sql``}) as ok`);
    out.ponto_oficial = !!(r?.rows ?? r)?.[0]?.ok;
    // Prazos das pessoas (mig 625) não é módulo: a chave só vem com a frente ligada e para quem tem o item no menu. Sem isso, a resposta
    // é a de sempre, sem chave nova.
    if (['presidente', 'gerente'].includes(user.categoria) && (await prazosParaEla(this.db, user))) out.prazos_pessoas = true;
    // A saúde e segurança (mig 632), do mesmo jeito.
    if (['presidente', 'gerente'].includes(user.categoria) && saudeESegurancaDisponivel()) out.saude_seguranca = true;
    // A equipe da cozinha, os recolhidos e o "passei mal" (mig 637), do mesmo jeito: com ela, a aba "Equipe e procedimentos" existe.
    if (['presidente', 'gerente'].includes(user.categoria) && segurancaDosAlimentosDisponivel()) out.seguranca_alimentos = true;
    // As regras do salão (mig 649), do mesmo jeito: com ela, a parte "Salão" de Checklist & registros existe.
    if (['presidente', 'gerente'].includes(user.categoria) && regrasDoSalaoDisponivel()) out.regras_do_salao = true;
    // As aulas de 2 minutos (mig 663), do mesmo jeito: com elas, a parte "Treinos" mostra as aulas.
    if (['presidente', 'gerente'].includes(user.categoria) && treinoDaEquipeDisponivel()) out.treino_equipe = true;
    // A conferência pela foto e pelo caixa (mig 654): com a primeira, a parte "Fotos" de Checklist & registros existe. A do caixa só vem para o
    // presidente: na tela dos outros, nada diz que ela existe.
    if (['presidente', 'gerente'].includes(user.categoria) && padraoPorFotoDisponivel()) out.padrao_por_foto = true;
    if (user.categoria === 'presidente' && caixaConferidoDisponivel()) out.caixa_conferido = true;
    // As avaliações com resposta (mig 647): com ela, Delivery › Avaliações abre a lista de todos os lugares; sem ela, a do cardápio.
    if ((user.categoria === 'presidente' || podeAcessar(user.permissoes, 'delivery')) && avaliacoesComResposta()) out.avaliacoes_com_resposta = true;
    // As campanhas com teto (mig 650): com ela, Delivery › Marketing ganha as abas "Propostas" e "Resultados".
    if ((user.categoria === 'presidente' || podeAcessar(user.permissoes, 'delivery')) && campanhasComTeto()) out.campanhas_com_teto = true;
    // O que o Mister pode fazer sem perguntar (mig 651): com ela, a parte "Autorizações" do Mister existe.
    if (['presidente', 'gerente'].includes(user.categoria) && misterAutorizacoesLigado()) out.mister_autorizacoes = true;
    // As vagas em ordem (mig 664): com ela, Pessoas › Candidatos abre na vaga aberta, com a ordem das fichas e os horários de entrevista.
    if (['presidente', 'gerente'].includes(user.categoria) && podeAcessar(user.permissoes, 'candidatos') && vagasEmOrdem()) out.vagas_em_ordem = true;
    // O pacote do contador (mig 631) é uma aba de Contas a pagar, e o gerente de fábrica não tem a permissão "financeiro", que mostra esse
    // item: o que falta da loja dele ganha um item próprio. Quem chega por Contas a pagar não precisa de dois.
    if (user.categoria === 'gerente' && !podeAcessar(user.permissoes, 'financeiro') && pacoteDisponivel()) out.pacote_contador = true;
    // As contas de consumo (mig 659), do mesmo jeito: é o gerente que manda as duas fotos do relógio da água.
    if (user.categoria === 'gerente' && !podeAcessar(user.permissoes, 'financeiro') && lucroDoPratoLigado()) out.contas_consumo = true;
    // A IA do dono (mig 655) mora em Aplicativos conectados, que é do presidente: com a porta aberta, o gerente chega ali só para pedir a dele.
    if (user.categoria === 'gerente' && iaDoDonoAberta()) out.ia_do_dono = true;
    // Quanto preparar (mig 653): com ele, Tarefas › Pedidos de produção ganha "Preparo de hoje", "Previsto e real" e "Ajustes".
    if ((user.categoria === 'presidente' || podeAcessar(user.permissoes, 'producao_kds')) && quantoPrepararLigado()) out.quanto_preparar = true;
    // O lixo (mig 673): com a chave, Estoque › Desperdício ganha "O que vai para o lixo", da gestão; a pergunta do fim do dia e a doação aparecem para
    // quem registra desperdício, também no computador do Regem na loja quando a empresa liga. Sem uma e sem o outro, a resposta é a de sempre.
    if (podeAcessar(user.permissoes, 'desperdicio') || user.categoria === 'presidente') {
      if (['presidente', 'gerente'].includes(user.categoria) && quantoPrepararLigado()) out.o_lixo = true;
      if ((await lerLixoAqui(this.db, user.tenantId)).existe) out.sobra_do_dia = true;
    }
    // O entregador de fora (mig 656): com ele, o Painel do Delivery ganha "Chamar de fora", Entregadores ganha "De fora", e os relatórios e os
    // ajustes, as partes dele.
    if ((user.categoria === 'presidente' || podeAcessar(user.permissoes, 'delivery')) && entregadorDeForaLigado()) out.entregador_de_fora = true;
    return out;
  }

  /**
   * PS-5 (parte 2 do ponto oficial): a loja que saiu da Secullum com "continua sem marcar" fica com a marca `ponto_oficial`
   * DESLIGADA (`ativo = false`) e o Terminal de Ponto desligado; o ponto do Regem volta quando o presidente religa o Terminal de
   * Ponto aqui (Visão C&O › Módulos do produto — o caminho que já existe). Depois de ligar, as lojas com essa marca em que o
   * terminal ficou ligado de fato (a mesma precedência do `ativo`) perdem a marca. Devolve as lojas religadas.
   */
  private async religarPontoDoRegem(tenantId: string): Promise<string[]> {
    const marcadas = (
      await this.rows(sql`
        select unidade_id::text as "unidadeId" from modulo_ativacao
         where tenant_id = ${tenantId}::uuid and modulo = ${MARCA_DO_PONTO_OFICIAL} and not ativo and unidade_id is not null`)
    ).map((l) => String(l.unidadeId));
    if (!marcadas.length) return [];
    const ligado = await this.ativoNasLojas(tenantId, marcadas, 'terminal_ponto');
    const religar = marcadas.filter((u) => ligado.get(u) === true);
    if (!religar.length) return [];
    await this.db.execute(sql`
      delete from modulo_ativacao
       where tenant_id = ${tenantId}::uuid and modulo = ${MARCA_DO_PONTO_OFICIAL} and not ativo
         and unidade_id = any(${`{${religar.join(',')}}`}::uuid[])`);
    return religar;
  }

  // Liga/desliga um módulo por rede (unidadeId nulo) ou loja. Upsert + auditoria.
  async setar(
    ator: AuthUser,
    dto: { unidadeId?: string | null; modulo: string; ativo: boolean },
  ) {
    if (!CHAVES.has(dto.modulo)) throw new BadRequestException('Módulo inválido.');
    // Não dá para LIGAR o que não foi contratado — senão o toggle contornaria o
    // plano. Desligar é sempre permitido.
    if (dto.ativo) {
      const plano = await this.doPlano(ator.tenantId);
      if (foraDoPlano(plano, dto.modulo)) {
        throw new BadRequestException(
          'Este módulo não faz parte do plano contratado. Fale com o seu consultor para incluí-lo.',
        );
      }
    }
    const unidadeId = dto.unidadeId ?? null;

    if (unidadeId) {
      const [uni] = await this.db
        .select({ id: unidade.id })
        .from(unidade)
        .where(and(eq(unidade.id, unidadeId), eq(unidade.tenantId, ator.tenantId)));
      if (!uni) throw new BadRequestException('Unidade inválida.');
    }

    const cond = and(
      eq(moduloAtivacao.tenantId, ator.tenantId),
      eq(moduloAtivacao.modulo, dto.modulo),
      unidadeId
        ? eq(moduloAtivacao.unidadeId, unidadeId)
        : isNull(moduloAtivacao.unidadeId),
    );
    const [existente] = await this.db.select().from(moduloAtivacao).where(cond);
    if (existente) {
      await this.db
        .update(moduloAtivacao)
        .set({ ativo: dto.ativo, updatedAt: new Date() })
        .where(eq(moduloAtivacao.id, existente.id));
    } else {
      await this.db
        .insert(moduloAtivacao)
        .values({ tenantId: ator.tenantId, unidadeId, modulo: dto.modulo, ativo: dto.ativo });
    }

    // PS-5: religar o Terminal de Ponto tira a marca das lojas que saíram da Secullum com "continua sem marcar".
    const religadas = dto.modulo === 'terminal_ponto' && dto.ativo ? await this.religarPontoDoRegem(ator.tenantId) : [];

    await this.auditoria.registrar({
      tenantId: ator.tenantId,
      atorId: ator.colaboradorId,
      atorPerfil: ator.categoria,
      tipo: 'modulos',
      acao: dto.ativo ? 'modulo_ativado' : 'modulo_desativado',
      unidadeId: unidadeId ?? undefined,
      entidadeTipo: 'modulo',
      detalhe: { modulo: dto.modulo, escopo: unidadeId ? 'loja' : 'rede', ...(religadas.length ? { pontoDoRegemReligado: religadas } : {}) },
    });
    return { ok: true };
  }
}
