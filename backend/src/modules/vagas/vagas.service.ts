import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { sql, SQL } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuthUser } from '../../auth/auth-user';
import { podeAcessar } from '../../auth/permissoes';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { ColaboradorService } from '../colaborador/colaborador.service';
import { ModuloService } from '../modulo/modulo.service';
import { ehServidorLocal } from '../../common/modo';
import { hojeISO, somarDias } from '../../common/data';
import { FUSO_SQL, instanteDe } from '../../common/fuso-sql';
import { sqlUnidade } from '../../common/filtro-unidade';
import { geocode } from '../../common/geocode';
import { pontoDaLoja as pontoDaLojaNoMapa } from '../../common/ponto-da-loja';
import { formasDaChaveTelefone, chaveTelefone } from '../../common/telefone-chave';
import { WhatsappProvedorService } from '../whatsapp/whatsapp-provedor.service';
import { WhatsappCloudService } from '../whatsapp/whatsapp-cloud.service';
import { WhatsappService } from '../whatsapp/whatsapp.service';
import { contratarComVinculo, MODULO_CONTRATACAO, type DepsDoContratar } from '../admissao/contratar';
import { soDaFicha } from '../dados-da-loja/a-pessoa';
import { apagarPeloMapa } from '../dados-da-loja/apagar-pelo-mapa';
import { linhasDaLimpeza } from '../dados-da-loja/mapa-dos-dados';
import { comoPedirOsDados } from '../dados-da-loja/os-ajustes';
import { pendenciasDoCandidato } from './pendencias';
import { entraNaNoite, telefoneMascarado, travadoPelaIdade } from './decisao/decisao';
import { lerDadosDoRetorno, linkDaLinha } from './decisao/decisao.service';
import {
  DE_DO_AVISO,
  DIAS_ENTRE_AVISOS,
  FalhaDeDistancia,
  FichaLida,
  MAX_TENTATIVAS_DE_DISTANCIA,
  MESES_DO_BANCO,
  PERIODOS_DAS_ABERTURAS,
  PaginaDeVagas,
  VERSAO_BANCO_FICHA,
  VERSAO_COMUNICACAO,
  VERSAO_GUARDA,
  buscasDoEndereco,
  conducaoDaPessoa,
  contratadoDaFicha,
  detalheDaVaga,
  gerarProtocolo,
  kmDeMetros,
  lerFicha,
  lerOrigem,
  lerPagina,
  lerSituacaoDaMao,
  mensagemDoAviso,
  perguntaOndeParou,
  motivoDeNaoAvisar,
  origemQueConta,
  origensDasFichas,
  paginaDaLinha,
  slug,
  termoDaComunicacao,
  termoDaGuarda,
} from './vagas';
import { vagasEmOrdem } from '../../common/vagas-em-ordem';
import { fecharAsQueSairam, marcadaAMao, soltarOConvite } from '../vagas-em-ordem/ganchos-das-vagas';
import { sitesDaVaga } from '../vagas-em-ordem/texto-da-vaga';
import { MODULO_VAGAS } from './pagina-para-o-robo';
import { numeroDaPergunta } from './pre-entrevista/perguntas';

/* eslint-disable @typescript-eslint/no-explicit-any */

// VAGAS E CANDIDATOS (F1, mig 389). Só NUVEM: a página pública e as fichas moram lá (o módulo nem sobe no servidor da
// loja). Toda consulta filtra a empresa à mão — a rota pública não tem empresa no login (a RLS não ajuda aqui).

const linhas = (r: any): any[] => r?.rows ?? r ?? [];
/** Lista de texto para coluna `text[]` (V31/ERR-104: array JS no `sql` vira lista de parâmetros, não array). */
const arrTexto = (lista: string[]): SQL =>
  lista.length ? sql`array[${sql.join(lista.map((x) => sql`${x}`), sql`, `)}]::text[]` : sql`'{}'::text[]`;

/**
 * "Parou na Nª pergunta": pelo passo gravado na conversa (`numeroDaPergunta`, a regra da pré-entrevista); sem a conversa
 * (expurgada antes da ficha), pelas respostas gravadas na ficha. Nunca abaixo da 1ª.
 */
const parouNaPergunta = (passo: unknown, c: Record<string, any>): number =>
  passo ? Math.max(1, numeroDaPergunta(passo, vagasEmOrdem())) : perguntaOndeParou(c, vagasEmOrdem());

// O nome do módulo mora em `pagina-para-o-robo.ts` (o cardápio usa sem importar este serviço); aqui segue exportado.
export { MODULO_VAGAS };

/** A rotina da distância espera isto entre duas tentativas da mesma ficha, e pega no máximo este lote por volta. */
const ESPERA_ENTRE_TENTATIVAS_MIN = 10;
const LOTE_DA_DISTANCIA = 10;
/** O Nominatim aberto pede no máximo uma busca por segundo. */
const PAUSA_DO_NOMINATIM_MS = 1100;
const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));

// As marcas de origem que a loja ganha ao criar a página (pedido do dono, 10/11/2026: Instagram, anúncios e salão; a tela
// deixa criar outras e apagar estas).
export const QR_INICIAIS: { codigo: string; nome: string }[] = [
  { codigo: 'instagram', nome: 'Instagram (bio e posts)' },
  { codigo: 'anuncios', nome: 'Anúncios de vaga' },
  { codigo: 'salao', nome: 'Salão' },
];

@Injectable()
export class VagasService {
  private readonly log = new Logger('Vagas');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
    private readonly modulos: ModuloService,
    // F4: "Contratar" cria o colaborador pelo MESMO cadastro de Cadastros › Colaboradores (RBAC de nível e auditoria).
    private readonly colaboradores: ColaboradorService,
    // Frente 1 da contratação: "A conversa" da ficha lê o WhatsApp da loja pela via dela (API oficial ou QR Code).
    @Optional() private readonly provedor?: WhatsappProvedorService,
    // Frente 2: o "Contratar" com o vínculo manda o link seguro ao WhatsApp da pessoa (o `WhatsappModule` já vem importado).
    @Optional() private readonly cloud?: WhatsappCloudService,
    @Optional() private readonly whatsapp?: WhatsappService,
  ) {}

  /** As dependências do "Contratar" com o vínculo (as mesmas do `AdmissaoService.deps()`). */
  private depsDaAdmissao(): DepsDoContratar {
    return {
      db: this.db,
      auditoria: this.auditoria,
      colaboradores: this.colaboradores,
      envio: this.cloud && this.whatsapp ? { cloud: this.cloud, whatsapp: this.whatsapp } : null,
      log: this.log,
    };
  }

  // ── a loja como o candidato vê (a mesma do cardápio online: Configurações › Loja) ──────────────────────────────
  async lojaPublica(tenantId: string, unidadeId: string) {
    const r: any = await this.db.execute(sql`
      select c.unidade_id is null as "daEmpresa", c.nome_publico as "nomePublico", c.logo_ref as "logoRef",
             c.logo_emoji as "logoEmoji", c.tema_config->>'corPrimaria' as "corPrimaria", c.whatsapp
        from cardapio_config c
       where c.tenant_id = ${tenantId} and (c.unidade_id is null or c.unidade_id = ${unidadeId}::uuid)`);
    const ls = linhas(r) as any[];
    const daLoja = ls.find((l) => !l.daEmpresa);
    const daEmpresa = ls.find((l) => l.daEmpresa);
    const campo = (k: string) => String(daLoja?.[k] ?? '').trim() || String(daEmpresa?.[k] ?? '').trim() || null;
    let nome = campo('nomePublico');
    if (!nome) {
      const n: any = await this.db.execute(sql`
        select (select u.nome from unidade u where u.id = ${unidadeId}::uuid and u.tenant_id = ${tenantId}) as unidade,
               (select e.nome from empresa e where e.id = ${tenantId}) as empresa`);
      const l = linhas(n)[0] ?? {};
      nome = String(l.unidade ?? '').trim() || String(l.empresa ?? '').trim() || 'a loja';
    }
    return { nome, logoRef: campo('logoRef'), logoEmoji: campo('logoEmoji'), corPrimaria: campo('corPrimaria'), whatsapp: campo('whatsapp') };
  }

  /** A página pelo código público — só ligada e com o módulo ligado na loja (senão, "não encontrada", sem dizer por quê). */
  private async paginaPorCodigo(codigo: string) {
    const cod = String(codigo ?? '').trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9-]{2,39}$/.test(cod)) throw new NotFoundException('Página de vagas não encontrada.');
    const [l] = linhas(await this.db.execute(sql`select * from vaga_pagina where codigo = ${cod}`));
    if (!l || l.ligada !== true) throw new NotFoundException('Página de vagas não encontrada.');
    if (!(await this.modulos.ativo(l.tenant_id, l.unidade_id, MODULO_VAGAS)))
      throw new NotFoundException('Página de vagas não encontrada.');
    return { linha: l, pagina: paginaDaLinha(l) };
  }

  /** O que a página pública mostra: só o que a loja escolheu publicar (nada de documento, contato interno ou fichas). */
  async paginaPublica(codigo: string) {
    const { linha, pagina } = await this.paginaPorCodigo(codigo);
    const loja = await this.lojaPublica(linha.tenant_id, linha.unidade_id);
    // Por onde pedir os dados da ficha (mig 624), como a loja escolheu. Falhou: a página só não mostra a linha.
    const pedir = await comoPedirOsDados(this.db, linha.tenant_id).catch((e: any) => {
      this.log.warn(`Página de vagas: por onde pedir os dados não foi lido (${e?.message ?? e}).`);
      return null;
    });
    return {
      pedirDados: pedir && { whatsapp: pedir.whatsapp ? loja.whatsapp : null, email: pedir.email },
      loja: { nome: loja.nome, logoRef: loja.logoRef, logoEmoji: loja.logoEmoji },
      cores: { principal: pagina.corPrincipal ?? loja.corPrimaria ?? null, destaque: pagina.corDestaque },
      pagina: {
        titulo: pagina.titulo,
        frase: pagina.frase,
        funcoes: pagina.funcoes.filter((f) => f.aberta).map(({ codigo: c, nome, salario, lideranca }) => ({ codigo: c, nome, salario, lideranca })),
        beneficios: pagina.beneficios,
        vagaFixa: pagina.vagaFixa,
        horista: pagina.horista,
        horarios: pagina.horarios,
        idadeMinima: pagina.idadeMinima,
        guardaMeses: pagina.guardaMeses,
        perguntas: pagina.perguntas,
      },
      termos: {
        guarda: termoDaGuarda(loja.nome, pagina.guardaMeses),
        comunicacao: termoDaComunicacao(loja.nome),
      },
    };
  }

  /**
   * Recebe a ficha da página pública. Única por loja e telefone: o reenvio com o mesmo WhatsApp ATUALIZA a ficha (e as
   * experiências e os cursos), sobe para o topo da lista e entra no histórico. Responde só o protocolo — nunca a ficha.
   */
  async receberFicha(codigo: string, dto: any): Promise<{ protocolo: string; reenvio: boolean }> {
    // Campo-isca: gente não vê, robô preenche. Responde como se tivesse recebido e não grava nada.
    if (dto && typeof dto === 'object' && String(dto.site ?? '').trim()) {
      this.log.warn(`Ficha recusada pelo campo-isca (página ${String(codigo).slice(0, 40)}).`);
      return { protocolo: gerarProtocolo(), reenvio: false };
    }
    const { linha, pagina } = await this.paginaPorCodigo(codigo);
    const hoje = hojeISO();
    const f = lerFicha(dto, pagina, hoje);
    // CI-14: o formulário antigo guardado no celular ainda manda o que a ficha não pede mais — ignorado, só anotado.
    if (f.ignorados.length) this.log.log(`Ficha da página ${String(codigo).slice(0, 40)}: campos do formulário antigo ignorados (${f.ignorados.join(', ')}).`);
    const origem = lerOrigem(dto?.origem);
    for (let tentativa = 0; tentativa < 4; tentativa++) {
      try {
        return await this.gravarFicha(linha.tenant_id, linha.unidade_id, pagina, f, origem, hoje);
      } catch (e: any) {
        // Protocolo repetido na empresa (raríssimo): sorteia outro. Qualquer outra falha sobe.
        if (e?.code === '23505' && String(e?.constraint ?? '').includes('protocolo')) continue;
        throw e;
      }
    }
    throw new ConflictException('Não conseguimos registrar agora. Tente de novo em instantes.');
  }

  private async gravarFicha(tenantId: string, unidadeId: string, pagina: PaginaDeVagas, f: FichaLida, origem: string | null, hoje: string) {
    return this.db.transaction(async (tx: any) => {
      // O termo de mensagens e o banco de talentos ANTES deste envio: o histórico diz "autorizou"/"desmarcou" e "entrou"/"saiu"
      // do banco só quando a escolha muda.
      const [antes] = linhas(await tx.execute(sql`
        select comunicacao_aceita_em is not null and comunicacao_cancelada_em is null as ativa,
               banco_aceito_em is not null and banco_cancelado_em is null as banco
          from candidato where tenant_id = ${tenantId} and unidade_id = ${unidadeId} and telefone = ${f.telefone}
           for update`));
      // CI-14: a ficha nova grava só o "18 anos ou mais?" e o bairro; o reenvio NÃO apaga o nascimento, o sexo e o endereço
      // de uma ficha antiga (ficam até o expurgo dela) — só não pede, não mostra e não atualiza.
      const r: any = await tx.execute(sql`
        insert into candidato (
          tenant_id, unidade_id, protocolo, nome, maior_de_18, telefone, email, bairro,
          meios_transporte, conducoes, uber_motivo, uber_obs, valor_ida, valor_volta,
          funcoes, setores, tipo_vaga, escala, dias, obs_horarios,
          experiencia, liderou, estuda, grau_estudo, escola, turno_estudo, cursos_situacao,
          trabalhando, comeca, respostas, origem,
          consentimento_em, consentimento_versao,
          comunicacao_aceita_em, comunicacao_versao,
          banco_aceito_em, banco_versao,
          expurgo_em
        ) values (
          ${tenantId}, ${unidadeId}, ${gerarProtocolo()}, ${f.nome}, ${f.maiorDe18}, ${f.telefone}, ${f.email}, ${f.bairro},
          ${arrTexto(f.meios)}, ${f.conducoes}, ${f.uberMotivo}, ${f.uberObs}, ${f.valorIda}, ${f.valorVolta},
          ${arrTexto(f.funcoes)}, ${arrTexto(f.setores)}, ${f.tipoVaga}, ${f.escala}, ${arrTexto(f.dias)}, ${f.obsHorarios},
          ${f.experiencia}, ${f.liderou}, ${f.estuda}, ${f.grauEstudo}, ${f.escola}, ${f.turnoEstudo}, ${f.cursosSituacao},
          ${f.trabalhando}, ${f.comeca}, ${JSON.stringify({ ...f.respostas, ...(f.origemDeclarada ? { origem_declarada: f.origemDeclarada } : {}) })}::jsonb, ${origem},
          clock_timestamp(), ${VERSAO_GUARDA},
          ${f.comunicacao ? sql`clock_timestamp()` : sql`null`}, ${f.comunicacao ? VERSAO_COMUNICACAO : null},
          ${f.banco ? sql`clock_timestamp()` : sql`null`}, ${f.banco ? VERSAO_BANCO_FICHA : null},
          -- A guarda da página; quem quis o banco de talentos fica pelo menos 12 meses (o maior dos dois).
          greatest((${hoje}::date + make_interval(months => ${pagina.guardaMeses}))::date,
                   ${f.banco ? sql`(${hoje}::date + make_interval(months => ${MESES_DO_BANCO}))::date` : sql`null::date`})
        )
        on conflict (tenant_id, unidade_id, telefone) do update set
          nome = excluded.nome, maior_de_18 = excluded.maior_de_18, email = excluded.email, bairro = excluded.bairro,
          -- O banco de talentos: a última escolha vale, como as mensagens. Marcou de novo e seguia no banco: fica o 1º aceite.
          banco_aceito_em = case when excluded.banco_aceito_em is null then candidato.banco_aceito_em
                                 when candidato.banco_aceito_em is not null and candidato.banco_cancelado_em is null
                                 then candidato.banco_aceito_em
                                 else excluded.banco_aceito_em end,
          banco_versao = case when excluded.banco_aceito_em is not null
                                   and (candidato.banco_aceito_em is null or candidato.banco_cancelado_em is not null)
                              then excluded.banco_versao else candidato.banco_versao end,
          banco_cancelado_em = case when excluded.banco_aceito_em is not null then null
                                    when candidato.banco_aceito_em is not null then coalesce(candidato.banco_cancelado_em, clock_timestamp())
                                    else candidato.banco_cancelado_em end,
          meios_transporte = excluded.meios_transporte, conducoes = excluded.conducoes, uber_motivo = excluded.uber_motivo,
          uber_obs = excluded.uber_obs, valor_ida = excluded.valor_ida, valor_volta = excluded.valor_volta,
          funcoes = excluded.funcoes, setores = excluded.setores, tipo_vaga = excluded.tipo_vaga, escala = excluded.escala,
          dias = excluded.dias, obs_horarios = excluded.obs_horarios,
          experiencia = excluded.experiencia, liderou = excluded.liderou, estuda = excluded.estuda,
          grau_estudo = excluded.grau_estudo, escola = excluded.escola, turno_estudo = excluded.turno_estudo,
          cursos_situacao = excluded.cursos_situacao, trabalhando = excluded.trabalhando, comeca = excluded.comeca,
          respostas = excluded.respostas, origem = coalesce(excluded.origem, candidato.origem),
          consentimento_em = excluded.consentimento_em, consentimento_versao = excluded.consentimento_versao,
          -- A última escolha vale: marcou de novo → (re)autoriza; desmarcou quem tinha autorizado → cancela.
          -- Seguia autorizado: fica a data da 1ª autorização; voltou a autorizar depois de cancelar: a data nova.
          comunicacao_aceita_em = case when excluded.comunicacao_aceita_em is null then candidato.comunicacao_aceita_em
                                       when candidato.comunicacao_aceita_em is not null and candidato.comunicacao_cancelada_em is null
                                       then candidato.comunicacao_aceita_em
                                       else excluded.comunicacao_aceita_em end,
          comunicacao_versao = coalesce(excluded.comunicacao_versao, candidato.comunicacao_versao),
          comunicacao_cancelada_em = case when excluded.comunicacao_aceita_em is not null then null
                                          when candidato.comunicacao_aceita_em is not null then coalesce(candidato.comunicacao_cancelada_em, clock_timestamp())
                                          else candidato.comunicacao_cancelada_em end,
          -- A guarda: a da ficha de agora, sem encurtar a do banco de talentos que segue valendo.
          expurgo_em = greatest(excluded.expurgo_em,
                                case when excluded.banco_aceito_em is not null
                                     then (${hoje}::date + make_interval(months => ${MESES_DO_BANCO}))::date end),
          recebido_em = clock_timestamp(), atualizado_em = clock_timestamp()
          -- CI-14: a distância até a loja não se mede mais na ficha nova (sem endereço); a de uma ficha antiga fica como está.
        returning id, protocolo, (xmax = 0) as novo, banco_aceito_em is not null and banco_cancelado_em is null as banco`);
      const c = linhas(r)[0];
      await tx.execute(sql`delete from candidato_experiencia where candidato_id = ${c.id}`);
      await tx.execute(sql`delete from candidato_curso where candidato_id = ${c.id}`);
      let ordem = 0;
      for (const x of f.experiencias)
        await tx.execute(sql`
          insert into candidato_experiencia (candidato_id, tenant_id, tipo, ordem, empresa, funcao, cargo, equipe, tempo, vinculo, atual, descricao)
          values (${c.id}, ${tenantId}, ${x.tipo}, ${ordem++}, ${x.empresa}, ${x.funcao}, ${x.cargo}, ${x.equipe}, ${x.tempo}, ${x.vinculo}, ${x.atual}, ${x.descricao})`);
      ordem = 0;
      for (const x of f.cursos)
        await tx.execute(sql`
          insert into candidato_curso (candidato_id, tenant_id, ordem, nome, onde, situacao)
          values (${c.id}, ${tenantId}, ${ordem++}, ${x.nome}, ${x.onde}, ${x.situacao})`);
      const deOnde = origem ? ` (origem: ${origem})` : '';
      await tx.execute(sql`
        insert into candidato_evento (candidato_id, tenant_id, tipo, texto)
        values (${c.id}, ${tenantId}, ${c.novo ? 'recebida' : 'reenviada'},
                ${c.novo ? `Ficha recebida pela página de vagas${deOnde}` : `Ficha reenviada pelo candidato${deOnde} — as respostas foram atualizadas`})`);
      const estavaAtiva = antes?.ativa === true;
      if (f.comunicacao !== estavaAtiva)
        await tx.execute(sql`
          insert into candidato_evento (candidato_id, tenant_id, tipo, texto)
          values (${c.id}, ${tenantId}, 'comunicacao',
                  ${f.comunicacao ? 'Autorizou receber mensagens e e-mails' : 'Cancelou o recebimento de mensagens e e-mails'})`);
      const bancoAntes = antes?.banco === true;
      if (c.banco !== bancoAntes)
        await tx.execute(sql`
          insert into candidato_evento (candidato_id, tenant_id, tipo, texto)
          values (${c.id}, ${tenantId}, 'banco',
                  ${c.banco ? `Quis ficar no banco de talentos por ${MESES_DO_BANCO} meses (ficha da página)` : 'Saiu do banco de talentos (ficha da página reenviada sem marcar)'})`);
      return { protocolo: c.protocolo as string, reenvio: !c.novo };
    });
  }

  // ── a lista e a ficha (tela da loja) ────────────────────────────────────────────────────────────────────────────
  /** As fichas da loja em uso (presidente na rede: todas), da mais nova à mais velha. Sem `limit`: o expurgo limita a base. */
  async lista(tenantId: string, unidade: string | null) {
    // CI-14 (frente 1 da contratação): a lista não leva idade, nascimento, sexo, endereço, CEP nem distância — antes da
    // decisão, nada disso chega à tela. As pendências saem prontas daqui (a mesma regra da gaveta e do Mister — V74).
    const r: any = await this.db.execute(sql`
      with pre as materialized (
        -- a conversa mais nova de cada ficha: quando começou e o passo em que está (a "Nª pergunta" sai dele)
        select distinct on (p.candidato_id) p.candidato_id, p.iniciada_em, p.passo
          from pre_entrevista p
         where p.tenant_id = ${tenantId} and p.candidato_id is not null
         order by p.candidato_id, p.iniciada_em desc, p.id desc
      )
      select c.id, c.protocolo, c.situacao, c.nome, c.telefone, c.funcoes, c.setores, c.tipo_vaga as "tipoVaga", c.escala, c.dias,
             c.turno, c.maior_de_18 as "maiorDe18", c.volta_noite as "voltaNoite", c.ctps_digital as "ctpsDigital",
             c.conta_banco as "contaBanco", c.adaptacao,
             c.meios_transporte as meios, c.conducoes, c.valor_ida::float8 as "valorIda", c.valor_volta::float8 as "valorVolta",
             c.experiencia, c.estuda, c.turno_estudo as "turnoEstudo", c.trabalhando, c.comeca, c.origem,
             (select q.nome from vaga_qr q where q.tenant_id = c.tenant_id and q.unidade_id = c.unidade_id and q.codigo = c.origem) as "origemNome",
             c.entrevista_em as "entrevistaEm", c.recebido_em as "recebidoEm", c.unidade_id as "unidadeId", u.nome as loja,
             c.comunicacao_aceita_em is not null and c.comunicacao_cancelada_em is null as comunicacao,
             c.banco_aceito_em is not null and c.banco_cancelado_em is null as "noBanco",
             c.pre_concluida_em as "preConcluidaEm", coalesce(pre.iniciada_em, c.criado_em) as "preIniciadaEm", pre.passo as "prePasso",
             c.pessoa_pedida_em is not null and (c.pessoa_respondida_em is null or c.pessoa_respondida_em < c.pessoa_pedida_em) as "pessoaPedida",
             c.decisao, c.vaga_id as "vagaId", v.funcao_nome as "vagaFuncao", v.escala as "vagaEscala", v.situacao as "vagaSituacao",
             vp.funcoes as "paginaFuncoes", c.criado_em as "criadoEm",
             c.bairro, c.tempo_ate_loja, c.gasto_dia, c.pre_respostas,
             (select count(*)::int from candidato_experiencia x where x.candidato_id = c.id and x.tipo = 'trabalho') as experiencias,
             exists (select 1 from candidato_experiencia x where x.candidato_id = c.id and x.vinculo = 'carteira') as "temCarteira",
             exists (select 1 from candidato_experiencia x where x.candidato_id = c.id and x.tipo = 'lideranca') as "jaLiderou"
        from candidato c
        join unidade u on u.id = c.unidade_id and u.tenant_id = c.tenant_id
        left join vaga v on v.id = c.vaga_id and v.tenant_id = c.tenant_id
        left join vaga_pagina vp on vp.tenant_id = c.tenant_id and vp.unidade_id = c.unidade_id
        left join pre on pre.candidato_id = c.id
       where c.tenant_id = ${tenantId} ${sqlUnidade('c.unidade_id', unidade)}
       order by c.recebido_em desc, c.id desc`);
    return linhas(r).map((l: any) => {
      const funcoesDaPagina = paginaDaLinha(l.paginaFuncoes ? { funcoes: l.paginaFuncoes } : null).funcoes;
      const primeira = Array.isArray(l.funcoes) ? l.funcoes[0] : null;
      const emPre = l.situacao === 'pre_entrevista';
      // Só o que a tela usa: a pré-entrevista em andamento sai com o contato mascarado e a pergunta em que parou.
      const {
        paginaFuncoes: _pf, telefone, criadoEm: _ce, bairro: _b, tempo_ate_loja: _t, gasto_dia: _g, pre_respostas: _pr,
        maiorDe18, voltaNoite, ctpsDigital, contaBanco, adaptacao, prePasso, ...resto
      } = l;
      return {
        ...resto,
        // Sem o nome (a pré-entrevista ainda no começo), a lista mostra só o contato mascarado — o número inteiro fica na ficha.
        telefone: l.nome ? telefone : null,
        funcaoNome: l.vagaFuncao ?? (primeira ? (funcoesDaPagina.find((f) => f.codigo === primeira)?.nome ?? primeira) : null),
        vagaClt: l.vagaId && l.vagaEscala ? { id: l.vagaId, funcao: l.vagaFuncao, escala: l.vagaEscala, aberta: l.vagaSituacao === 'aberta' } : null,
        contato: l.nome ? null : telefoneMascarado(telefone),
        parouNa: emPre
          ? parouNaPergunta(prePasso, {
              nome: l.nome, funcoes: l.funcoes, vaga_id: l.vagaId, experiencia: l.experiencia, pre_respostas: l.pre_respostas,
              dias: l.dias, turno: l.turno, maior_de_18: maiorDe18, tipo_vaga: l.tipoVaga, bairro: l.bairro,
              tempo_ate_loja: l.tempo_ate_loja, conducoes: l.conducoes, gasto_dia: l.gasto_dia, volta_noite: voltaNoite,
              ctps_digital: ctpsDigital, conta_banco: contaBanco, adaptacao,
            })
          : null,
        preCompleta: !!l.preConcluidaEm,
        pendencias: pendenciasDoCandidato({ maiorDe18, turno: l.turno, voltaNoite, ctpsDigital, tipoVaga: l.tipoVaga, contaBanco, adaptacao }),
      };
    });
  }

  /**
   * F5b — a condução dos aprovados: os aprovados e os contratados nos últimos 30 dias da loja em uso, cada um com o valor
   * de ida e volta que informou na ficha × os dias da escala (do colaborador, se contratado; da ficha, se aprovado). Quem
   * não informou o valor ou ainda não tem escala aparece, mas fora da soma, com o motivo. A conta mora em `vagas.ts`.
   */
  async conducao(tenantId: string, unidade: string | null) {
    const r: any = await this.db.execute(sql`
      select c.id, c.nome, c.situacao, c.funcoes, c.tipo_vaga as "tipoVaga", c.escala, c.dias, c.meios_transporte as meios,
             c.conducoes, c.uber_motivo as "uberMotivo", c.valor_ida::float8 as "valorIda", c.valor_volta::float8 as "valorVolta",
             c.gasto_dia::float8 as "gastoDia",
             col.jornada_tipo as "jornadaDoColaborador", ev.em as "contratadoEm", u.nome as loja
        from candidato c
        join unidade u on u.id = c.unidade_id
        left join colaborador col on col.id = c.colaborador_id and col.tenant_id = c.tenant_id
        left join lateral (
          select max(e.criado_em) as em from candidato_evento e
           where e.candidato_id = c.id and e.tipo = 'situacao' and e.para = 'contratado') ev on true
       where c.tenant_id = ${tenantId} ${sqlUnidade('c.unidade_id', unidade)}
         and (c.situacao = 'aprovado' or (c.situacao = 'contratado' and ev.em >= now() - interval '30 days'))
       order by c.situacao, c.nome, c.id`);
    const pessoas = linhas(r).map((p: any) => ({
      id: p.id,
      nome: p.nome,
      situacao: p.situacao,
      loja: p.loja,
      funcoes: p.funcoes ?? [],
      tipoVaga: p.tipoVaga,
      dias: p.dias ?? [],
      meios: p.meios ?? [],
      conducoes: p.conducoes,
      uberMotivo: p.uberMotivo,
      valorIda: p.valorIda,
      valorVolta: p.valorVolta,
      gastoDia: p.gastoDia,
      contratadoEm: p.contratadoEm,
      ...conducaoDaPessoa(p),
    }));
    const somadas = pessoas.filter((p) => p.porMes !== null);
    const soma = (f: (p: (typeof pessoas)[number]) => number) => Math.round(somadas.reduce((s, p) => s + f(p), 0) * 100) / 100;
    return { pessoas, porMes: soma((p) => p.porMes!), porDia: soma((p) => p.porDia!), somadas: somadas.length, foraDaSoma: pessoas.length - somadas.length };
  }

  private async daLoja(tx: any, tenantId: string, unidade: string | null, id: string, travar = false) {
    if (!/^[0-9a-f-]{36}$/i.test(String(id))) throw new NotFoundException('Ficha não encontrada.');
    const [c] = linhas(await (tx ?? this.db).execute(sql`
      select c.*, c.nascimento::text as nascimento_txt, c.expurgo_em::text as expurgo_txt,
             (select q.nome from vaga_qr q where q.tenant_id = c.tenant_id and q.unidade_id = c.unidade_id and q.codigo = c.origem) as origem_nome
        from candidato c where c.id = ${id}::uuid and c.tenant_id = ${tenantId} ${sqlUnidade('c.unidade_id', unidade)}
      ${travar ? sql`for update` : sql``}`));
    if (!c) throw new NotFoundException('Ficha não encontrada.');
    return c;
  }

  /**
   * A ficha inteira (com experiências, cursos e histórico). Frente 1 da contratação: as respostas da pré-entrevista, o
   * transporte só como informação, as pendências (a mesma regra da lista), o resumo pela IA quando a loja liga, o pedido de
   * falar com uma pessoa, a decisão (as vagas CLT abertas da loja e a trava da CI-17) e o retorno ao candidato. CI-14: nada
   * de idade, nascimento, sexo, endereço, CEP nem distância — só o bairro, no transporte.
   */
  async ficha(tenantId: string, unidade: string | null, id: string) {
    const c = await this.daLoja(null, tenantId, unidade, id);
    const [exps, cursos, eventos, decs, abertas, pg, ajuste, vagaDaFicha, conversaDaPre] = await Promise.all([
      this.db.execute(sql`select tipo, empresa, funcao, cargo, equipe, tempo, vinculo, atual, descricao from candidato_experiencia where candidato_id = ${c.id} order by tipo, ordem`),
      this.db.execute(sql`select nome, onde, situacao from candidato_curso where candidato_id = ${c.id} order by ordem`),
      this.db.execute(sql`select tipo, de, para, texto, autor_nome as "autorNome", criado_em as "criadoEm" from candidato_evento where candidato_id = ${c.id} order by criado_em, id`),
      this.db.execute(sql`
        select d.id, d.decisao, d.motivo, d.vaga_id as "vagaId", v.funcao_nome as "vagaFuncao", d.decidido_por_nome as "decididoPorNome",
               d.decidido_em as "decididoEm", d.retorno, d.retorno_em as "retornoEm", d.explicacao_pedida_em as "explicacaoPedidaEm",
               d.expurgo_em::text as "expurgoEm"
          from candidato_decisao d
          left join vaga v on v.id = d.vaga_id and v.tenant_id = d.tenant_id
         where d.tenant_id = ${c.tenant_id} and d.candidato_id = ${c.id}
         order by d.decidido_em desc, d.id desc
         limit 20`),
      this.db.execute(sql`
        select v.id, v.funcao_nome as funcao, v.escala, v.dias, v.primeiro_dia::text as "primeiroDia",
               to_char(v.entrada, 'HH24:MI') as entrada, to_char(v.saida, 'HH24:MI') as saida
          from vaga v
         where v.tenant_id = ${c.tenant_id} and v.unidade_id = ${c.unidade_id} and v.situacao = 'aberta'
         order by v.publicada_em desc, v.id`),
      this.db.execute(sql`select * from vaga_pagina where tenant_id = ${c.tenant_id} and unidade_id = ${c.unidade_id}`),
      this.db.execute(sql`select resumo_ia from contratacao_ajuste where tenant_id = ${c.tenant_id} and unidade_id = ${c.unidade_id}`),
      c.vaga_id
        ? this.db.execute(sql`
            select v.id, v.funcao_nome as funcao, v.escala, v.situacao, to_char(v.entrada, 'HH24:MI') as entrada, to_char(v.saida, 'HH24:MI') as saida
              from vaga v where v.id = ${c.vaga_id} and v.tenant_id = ${c.tenant_id}`)
        : Promise.resolve([]),
      // a conversa mais nova da ficha: quando começou e o passo (a "Nª pergunta")
      this.db.execute(sql`
        select p.passo, p.iniciada_em as "iniciadaEm" from pre_entrevista p
         where p.tenant_id = ${c.tenant_id} and p.candidato_id = ${c.id}
         order by p.iniciada_em desc, p.id desc limit 1`),
    ]);
    const pre = linhas(conversaDaPre)[0] ?? null;
    const pagina = paginaDaLinha(linhas(pg)[0]);
    const [loja] = linhas(await this.db.execute(sql`select nome from unidade where id = ${c.unidade_id} and tenant_id = ${c.tenant_id}`));
    const primeira = Array.isArray(c.funcoes) ? c.funcoes[0] : null;
    const vagaClt = linhas(vagaDaFicha)[0] ?? null;
    const resumoLigado = linhas(ajuste)[0]?.resumo_ia === true;
    const respostasDaTrava = { maiorDe18: c.maior_de_18, turno: c.turno, idadeMinima: pagina.idadeMinima };
    const decisoes = linhas(decs);
    const retornos = new Map((await lerDadosDoRetorno(this.db, c.tenant_id, decisoes.map((d: any) => d.id))).map((l) => [l.id, l]));
    // A decisão que vale: a gravada na ficha, sem outra pré-entrevista concluída depois dela (aí a ficha volta a ser decidida).
    const atual = c.decisao_id ? (decisoes.find((d: any) => d.id === c.decisao_id) ?? null) : null;
    const vale = !!atual && (!c.pre_concluida_em || new Date(c.pre_concluida_em).getTime() <= new Date(atual.decididoEm).getTime());
    return {
      id: c.id,
      protocolo: c.protocolo,
      situacao: c.situacao,
      // F4: o colaborador criado pelo Contratar (null antes).
      colaboradorId: c.colaborador_id ?? null,
      nome: c.nome,
      // A ficha da pré-entrevista sem o nome ainda: o contato mascarado (protótipo, a lista e a gaveta).
      contato: c.nome ? null : telefoneMascarado(c.telefone),
      telefone: c.telefone,
      email: c.email,
      unidadeId: c.unidade_id,
      loja: loja?.nome ?? null,
      // A vaga: a função (a da vaga CLT escolhida, ou a 1ª da ficha pelo nome da página) e o horário.
      funcaoNome: vagaClt?.funcao ?? (primeira ? (pagina.funcoes.find((f) => f.codigo === primeira)?.nome ?? primeira) : null),
      vagaClt: vagaClt ? { id: vagaClt.id, funcao: vagaClt.funcao, escala: vagaClt.escala, entrada: vagaClt.entrada, saida: vagaClt.saida, aberta: vagaClt.situacao === 'aberta' } : null,
      horarioDoIntermitente: pagina.horista && pagina.horarios.horista.ativa ? { inicio: pagina.horarios.horista.inicio, fim: pagina.horarios.horista.fim } : null,
      // As respostas da pré-entrevista (os códigos da mig 580; a tela põe os nomes).
      maiorDe18: c.maior_de_18,
      turno: c.turno,
      tempoAteLoja: c.tempo_ate_loja,
      voltaNoite: c.volta_noite,
      gastoDia: c.gasto_dia === null || c.gasto_dia === undefined ? null : Number(c.gasto_dia),
      ctpsDigital: c.ctps_digital,
      contaBanco: c.conta_banco,
      adaptacao: c.adaptacao,
      preRespostas: c.pre_respostas ?? {},
      preConcluidaEm: c.pre_concluida_em,
      preIniciadaEm: pre?.iniciadaEm ?? null,
      parouNa: c.situacao === 'pre_entrevista' ? parouNaPergunta(pre?.passo, c) : null,
      bairro: c.bairro,
      pendencias: pendenciasDoCandidato({
        maiorDe18: c.maior_de_18, turno: c.turno, voltaNoite: c.volta_noite, ctpsDigital: c.ctps_digital,
        tipoVaga: c.tipo_vaga, contaBanco: c.conta_banco, adaptacao: c.adaptacao,
      }),
      // O resumo pela IA: só com o ajuste da loja ligado (nasce desligado — menos de R$ 0,01 por ficha).
      resumo: { ligado: resumoLigado, texto: resumoLigado ? (c.pre_resumo ?? null) : null, em: resumoLigado ? (c.pre_resumo_em ?? null) : null },
      banco: { aceitoEm: c.banco_aceito_em, versao: c.banco_versao, canceladoEm: c.banco_cancelado_em },
      pessoa: {
        pedidaEm: c.pessoa_pedida_em,
        motivo: c.pessoa_pedida_motivo,
        respondidaEm: c.pessoa_respondida_em,
        aberta: !!c.pessoa_pedida_em && (!c.pessoa_respondida_em || new Date(c.pessoa_respondida_em) < new Date(c.pessoa_pedida_em)),
      },
      // A decisão: a que vale (não volta atrás) e o histórico, cada uma com o retorno e o link quando ele não saiu.
      decisaoVale: vale,
      decisoes: decisoes.map((d: any) => {
        const r = retornos.get(d.id);
        return { ...d, link: r ? linkDaLinha(r) : null };
      }),
      vagasAbertas: linhas(abertas).map((v: any) => ({
        ...v,
        travada: travadoPelaIdade({ ...respostasDaTrava, vagaNaNoite: entraNaNoite(v.entrada, v.saida) }),
      })),
      // CI-17: o intermitente travado para a menor de 18 (a vaga da noite ou a página que pede 18 anos).
      travaDoIntermitente: travadoPelaIdade({ ...respostasDaTrava, vagaNaNoite: false }),
      meios: c.meios_transporte,
      conducoes: c.conducoes,
      uberMotivo: c.uber_motivo,
      uberObs: c.uber_obs,
      valorIda: c.valor_ida === null ? null : Number(c.valor_ida),
      valorVolta: c.valor_volta === null ? null : Number(c.valor_volta),
      funcoes: c.funcoes,
      setores: c.setores,
      tipoVaga: c.tipo_vaga,
      escala: c.escala,
      dias: c.dias,
      obsHorarios: c.obs_horarios,
      experiencia: c.experiencia,
      liderou: c.liderou,
      estuda: c.estuda,
      grauEstudo: c.grau_estudo,
      escola: c.escola,
      turnoEstudo: c.turno_estudo,
      cursosSituacao: c.cursos_situacao,
      trabalhando: c.trabalhando,
      comeca: c.comeca,
      respostas: c.respostas ?? {},
      origem: c.origem,
      origemNome: c.origem_nome,
      entrevistaEm: c.entrevista_em,
      comunicacao: { aceitaEm: c.comunicacao_aceita_em, canceladaEm: c.comunicacao_cancelada_em },
      recebidoEm: c.recebido_em,
      expurgoEm: c.expurgo_txt,
      experiencias: linhas(exps),
      cursos: linhas(cursos),
      historico: linhas(eventos),
    };
  }

  private async evento(tx: any, c: any, user: AuthUser, tipo: string, texto: string, de: string | null = null, para: string | null = null) {
    await tx.execute(sql`
      insert into candidato_evento (candidato_id, tenant_id, tipo, de, para, texto, autor_id, autor_nome)
      values (${c.id}, ${c.tenant_id}, ${tipo}, ${de}, ${para}, ${texto}, ${user.colaboradorId ?? null}, ${user.nome ?? null})`);
  }

  async mudarSituacao(user: AuthUser, unidade: string | null, id: string, dto: any) {
    // Só o funil que a mão põe (V169): "Contratado" passa pelo Contratar (ele cria o colaborador — plano §11); "Aprovado" e
    // "Não seguiu", pela decisão com o PIN; "Em pré-entrevista" é da conversa.
    const nova = lerSituacaoDaMao(dto?.situacao);
    const antes = await this.db.transaction(async (tx: any) => {
      const c = await this.daLoja(tx, user.tenantId, unidade, id, true);
      if (c.situacao === nova) return null;
      // A ficha que já tem decisão, em pré-entrevista ou contratada não volta para o funil pela mão.
      if (c.situacao === 'pre_entrevista') throw new ConflictException('A pré-entrevista ainda não terminou: a ficha entra no funil quando ela responder tudo.');
      if (c.situacao === 'contratado' || c.situacao === 'aprovado' || c.situacao === 'reprovado')
        throw new ConflictException('Esta ficha já tem a decisão gravada: a situação não muda pela mão.');
      await tx.execute(sql`update candidato set situacao = ${nova}, atualizado_em = clock_timestamp() where id = ${c.id}`);
      // Quem vai para o banco de talentos sai da entrevista: o horário que escolheu volta para as outras pessoas.
      if (nova === 'banco' && vagasEmOrdem()) await soltarOConvite(tx, c.tenant_id, [c.id], new Date());
      await this.evento(tx, c, user, 'situacao', 'Situação alterada', c.situacao, nova);
      return { c, de: c.situacao as string };
    });
    if (antes)
      await this.auditoria.registrar({
        tenantId: user.tenantId, unidadeId: antes.c.unidade_id, atorId: user.colaboradorId, atorPerfil: user.categoria,
        tipo: 'pessoas', acao: 'candidato.situacao', entidadeTipo: 'candidato', entidadeId: antes.c.id,
        detalhe: { de: antes.de, para: nova }, origem: 'web',
      });
    return { ok: true, situacao: nova };
  }

  /**
   * O "Contratar" da ficha. Com o módulo "Contratação" LIGADO na loja da ficha (frente 2): o vínculo escolhido, as
   * conferências da prévia de novo no servidor, o colaborador e a admissão numa transação e o link seguro ao WhatsApp
   * (`admissao/contratar.ts`; só presidente ou gerente com a permissão "Admissões"). DESLIGADO: exatamente como antes (F4,
   * corpo vazio). O corpo com o vínculo numa loja onde o módulo acabou de ser desligado é recusado (409) — a tela estava velha
   * e nada é contratado por um caminho que a pessoa não viu.
   */
  async contratar(user: AuthUser, unidade: string | null, id: string, dto?: unknown) {
    const corpo = dto && typeof dto === 'object' && !Array.isArray(dto) ? (dto as Record<string, unknown>) : {};
    const ficha = await this.daLoja(this.db, user.tenantId, unidade, id, false);
    if (await this.modulos.ativo(user.tenantId, ficha.unidade_id ?? null, MODULO_CONTRATACAO))
      return contratarComVinculo(this.depsDaAdmissao(), user, unidade, id, corpo);
    if (Object.keys(corpo).length)
      throw new ConflictException('A admissão pelo Regem foi desligada nesta loja: recarregue a ficha.');
    return this.contratarSemVinculo(user, unidade, id);
  }

  /**
   * Contratar (F4): cria o colaborador com o que a ficha tem e liga a ficha a ele. Exige, além de "Candidatos", a
   * permissão de Cadastros — a MESMA de criar colaborador (V48: nenhuma porta lateral). A vez é de quem marca primeiro
   * (a ficha travada na transação); se o cadastro do colaborador recusar (o nível, por exemplo), a ficha volta à
   * situação de antes e a recusa sobe com o motivo do cadastro.
   */
  private async contratarSemVinculo(user: AuthUser, unidade: string | null, id: string) {
    if (user.categoria !== 'presidente' && !podeAcessar(user.permissoes, 'cadastros'))
      throw new ForbiddenException('Seu perfil de acesso não permite cadastrar colaborador (Cadastros). Quem muda o perfil é o presidente.');
    const vez = await this.db.transaction(async (tx: any) => {
      const c = await this.daLoja(tx, user.tenantId, unidade, id, true);
      if (c.situacao === 'contratado' || c.colaborador_id) throw new ConflictException('Esta ficha já foi contratada.');
      // A ficha da pré-entrevista ainda sem o fim (ou sem o nome) não vira colaborador.
      if (c.situacao === 'pre_entrevista' || !String(c.nome ?? '').trim())
        throw new ConflictException('A pré-entrevista ainda não terminou: contrate depois da última resposta e da decisão.');
      // Quem a decisão encerrou ("Não seguir") não se contrata por aqui.
      if (c.decisao === 'nao_seguir') throw new ConflictException('A decisão desta ficha foi "Não seguir": ela não se contrata por aqui.');
      await tx.execute(sql`update candidato set situacao = 'contratado', atualizado_em = clock_timestamp() where id = ${c.id}`);
      return c;
    });
    const [pagina] = linhas(await this.db.execute(sql`select * from vaga_pagina where tenant_id = ${vez.tenant_id} and unidade_id = ${vez.unidade_id}`));
    const funcoesDaLoja = linhas(await this.db.execute(sql`select id::text as id, nome from funcao where tenant_id = ${vez.tenant_id} and deleted_at is null`));
    const d = contratadoDaFicha(vez, paginaDaLinha(pagina).funcoes, funcoesDaLoja);
    let colaborador: any;
    try {
      colaborador = await this.colaboradores.create(
        user.tenantId,
        { nome: d.nome, telefone: d.telefone, vinculo: d.vinculo, jornadaTipo: d.jornadaTipo, unidadeId: vez.unidade_id, ...(d.funcaoId ? { funcaoId: d.funcaoId } : {}) } as any,
        user.categoria,
        unidade,
        user as any,
      );
    } catch (e) {
      await this.db
        .execute(sql`update candidato set situacao = ${vez.situacao}, atualizado_em = clock_timestamp() where id = ${vez.id} and situacao = 'contratado' and colaborador_id is null`)
        .catch((erro: any) => this.log.error(`contratar: a ficha ${vez.id} não voltou à situação de antes — ${erro?.message ?? erro}`));
      throw e;
    }
    await this.db.transaction(async (tx: any) => {
      await tx.execute(sql`update candidato set colaborador_id = ${colaborador.id}::uuid, atualizado_em = clock_timestamp() where id = ${vez.id}`);
      await this.evento(tx, vez, user, 'situacao', 'Contratado: colaborador criado em Cadastros › Colaboradores', vez.situacao, 'contratado');
    });
    await this.auditoria.registrar({
      tenantId: user.tenantId, unidadeId: vez.unidade_id, atorId: user.colaboradorId, atorPerfil: user.categoria,
      tipo: 'pessoas', acao: 'candidato.contratado', entidadeTipo: 'candidato', entidadeId: vez.id,
      detalhe: { de: vez.situacao, colaboradorId: colaborador.id, funcaoAchada: !!d.funcaoId }, origem: 'web',
    });
    return { ok: true, colaboradorId: String(colaborador.id), funcao: d.funcaoDaFicha, funcaoAchada: !!d.funcaoId, vinculo: d.vinculo, jornadaTipo: d.jornadaTipo };
  }

  async anotar(user: AuthUser, unidade: string | null, id: string, dto: any) {
    const texto = String(dto?.texto ?? '').trim().slice(0, 1000);
    if (!texto) throw new BadRequestException('Escreva a anotação.');
    await this.db.transaction(async (tx: any) => {
      const c = await this.daLoja(tx, user.tenantId, unidade, id, true);
      await this.evento(tx, c, user, 'anotacao', texto);
    });
    return { ok: true };
  }

  async marcarEntrevista(user: AuthUser, unidade: string | null, id: string, dto: any) {
    const quando = new Date(String(dto?.quando ?? ''));
    if (Number.isNaN(quando.getTime())) throw new BadRequestException('Escolha o dia e a hora da entrevista.');
    const r = await this.db.transaction(async (tx: any) => {
      const c = await this.daLoja(tx, user.tenantId, unidade, id, true);
      // A entrevista não tira a ficha da pré-entrevista nem desfaz uma decisão (V169): ali só a data é anotada.
      const muda = !['entrevista', 'aprovado', 'contratado', 'pre_entrevista', 'reprovado'].includes(c.situacao);
      if (vagasEmOrdem()) await marcadaAMao(tx, { id: c.id, tenantId: c.tenant_id, lojaId: c.unidade_id, entrevistaEm: c.entrevista_em }, quando, new Date());
      await tx.execute(sql`
        update candidato set entrevista_em = ${quando.toISOString()}::timestamptz,
               situacao = ${muda ? 'entrevista' : c.situacao}, atualizado_em = clock_timestamp()
         where id = ${c.id}`);
      if (muda) await this.evento(tx, c, user, 'situacao', 'Situação alterada', c.situacao, 'entrevista');
      await this.evento(tx, c, user, 'entrevista', 'Entrevista marcada', null, quando.toISOString());
      return c;
    });
    await this.auditoria.registrar({
      tenantId: user.tenantId, unidadeId: r.unidade_id, atorId: user.colaboradorId, atorPerfil: user.categoria,
      tipo: 'pessoas', acao: 'candidato.entrevista', entidadeTipo: 'candidato', entidadeId: r.id,
      detalhe: { quando: quando.toISOString() }, origem: 'web',
    });
    return { ok: true, entrevistaEm: quando.toISOString() };
  }

  /**
   * "Já respondi" (frente 1 da contratação): a pessoa da loja falou com o candidato que pediu uma pessoa (ou explicação da
   * decisão). Grava a hora — o aviso do Mister para de cobrar. Repetir (o duplo toque) devolve a mesma resposta (V149).
   */
  async pessoaRespondida(user: AuthUser, unidade: string | null, id: string) {
    const r = await this.db.transaction(async (tx: any) => {
      const c = await this.daLoja(tx, user.tenantId, unidade, id, true);
      if (!c.pessoa_pedida_em) throw new ConflictException('Este candidato não pediu para falar com uma pessoa.');
      const aberta = !c.pessoa_respondida_em || new Date(c.pessoa_respondida_em) < new Date(c.pessoa_pedida_em);
      if (!aberta) return { c, respondidaEm: c.pessoa_respondida_em, repetida: true };
      const [u] = linhas(await tx.execute(sql`
        update candidato set pessoa_respondida_em = clock_timestamp(), atualizado_em = clock_timestamp()
         where id = ${c.id} and tenant_id = ${c.tenant_id}
        returning pessoa_respondida_em`));
      await this.evento(tx, c, user, 'pessoa', c.pessoa_pedida_motivo === 'explicacao' ? 'Explicação da decisão dada pela loja' : 'Uma pessoa da loja respondeu');
      return { c, respondidaEm: u.pessoa_respondida_em, repetida: false };
    });
    if (!r.repetida)
      await this.auditoria.registrar({
        tenantId: user.tenantId, unidadeId: r.c.unidade_id, atorId: user.colaboradorId, atorPerfil: user.categoria,
        tipo: 'pessoas', acao: 'candidato.pessoa_respondida', entidadeTipo: 'candidato', entidadeId: r.c.id,
        detalhe: { motivo: r.c.pessoa_pedida_motivo }, origem: 'web',
      });
    return { ok: true, respondidaEm: r.respondidaEm };
  }

  /** As conversas do WhatsApp guardam 90 dias na ficha (CI-15). */
  static readonly DIAS_DA_CONVERSA = 90;

  /**
   * "A conversa" da ficha: as mensagens do WhatsApp da loja com o telefone do candidato, dos últimos 90 dias, só para ler
   * (responder é pelo WhatsApp da loja). Pela via da loja (API oficial ou QR Code). `lida: false` = não deu para ler agora —
   * a tela diz isso, nunca "sem mensagens" (V37).
   */
  async conversa(tenantId: string, unidade: string | null, id: string) {
    const c = await this.daLoja(null, tenantId, unidade, id);
    const chave = chaveTelefone(c.telefone);
    const formas = formasDaChaveTelefone(chave).filter((f) => f.startsWith('55') && f.length >= 12);
    if (!formas.length || !this.provedor) return { lida: formas.length > 0 ? false : true, guardaDias: VagasService.DIAS_DA_CONVERSA, mensagens: [] };
    let lista: any[];
    try {
      lista = await this.provedor.mensagens(tenantId, formas.map((f) => `${f}@s.whatsapp.net`).join(','));
    } catch (e: any) {
      this.log.warn(`conversa da ficha ${c.id}: não deu para ler o WhatsApp (${e?.message ?? e})`);
      return { lida: false, guardaDias: VagasService.DIAS_DA_CONVERSA, mensagens: [] };
    }
    const desde = Date.now() / 1000 - VagasService.DIAS_DA_CONVERSA * 86400;
    const mensagens = (Array.isArray(lista) ? lista : [])
      .filter((m: any) => Number(m?.timestamp) >= desde)
      .map((m: any) => ({ id: String(m.id ?? ''), deLoja: !!m.fromMe, texto: String(m.texto ?? ''), midia: m.midia ?? null, em: Number(m.timestamp) }));
    return { lida: true, guardaDias: VagasService.DIAS_DA_CONVERSA, mensagens };
  }

  /**
   * "Apagar dados" (LGPD): a ficha DESTA loja e tudo dela some, pelo mapa dos dados (a entrevista, os avisos de vaga e o aviso do Mister com o
   * nome); a auditoria guarda só que uma ficha foi apagada, por quem e quando. A ficha da outra loja e o cadastro de cliente ficam: a pessoa
   * inteira sai por Configurações › Dados e câmeras.
   */
  async apagar(user: AuthUser, unidade: string | null, id: string) {
    const c = await this.db.transaction(async (tx: any) => {
      const f = await this.daLoja(tx, user.tenantId, unidade, id, true);
      await apagarPeloMapa(tx, soDaFicha(user.tenantId, f.id), linhasDaLimpeza('candidato'));
      return f;
    });
    await this.auditoria.registrar({
      tenantId: user.tenantId, unidadeId: c.unidade_id, atorId: user.colaboradorId, atorPerfil: user.categoria,
      tipo: 'lgpd', acao: 'candidato.apagar', entidadeTipo: 'candidato', entidadeId: c.id,
      detalhe: { motivo: 'pedido na tela' }, origem: 'web',
    });
    return { ok: true };
  }

  // ── a página de vagas (ajustes da loja) ─────────────────────────────────────────────────────────────────────────
  // A página de vagas e os QR codes são de UMA loja. A loja em uso vazia é "todas as lojas" (presidente) OU a empresa de
  // loja única (o UnidadeUnicaInterceptor zera o filtro — V86): com uma loja só, é ela; com várias, pede para escolher.
  // A loja informada é conferida na empresa (um id que não é dela devolve 404, nunca erro de chave no banco).
  async lojaDosAjustes(tenantId: string, unidade: string | null): Promise<string> {
    if (unidade && !/^[0-9a-f-]{36}$/i.test(unidade)) throw new NotFoundException('Loja não encontrada.');
    const lojas = linhas(await this.db.execute(sql`
      select id from unidade
       where tenant_id = ${tenantId} and deleted_at is null ${unidade ? sql`and id = ${unidade}::uuid` : sql``}
       order by created_at limit 2`));
    if (unidade) {
      if (!lojas.length) throw new NotFoundException('Loja não encontrada.');
      return lojas[0].id;
    }
    if (lojas.length === 1) return lojas[0].id;
    if (!lojas.length) throw new BadRequestException({ message: 'Cadastre a loja antes de montar a página de vagas.', code: 'VAGAS_SEM_LOJA' });
    throw new BadRequestException({ message: 'Escolha a loja no seletor do topo para ajustar a página de vagas.', code: 'VAGAS_ESCOLHA_A_LOJA' });
  }

  async pagina(tenantId: string, unidade: string | null) {
    const u = await this.lojaDosAjustes(tenantId, unidade);
    const [l] = linhas(await this.db.execute(sql`select * from vaga_pagina where tenant_id = ${tenantId} and unidade_id = ${u}::uuid`));
    const loja = await this.lojaPublica(tenantId, u);
    return { codigo: l?.codigo ?? null, criada: !!l, pagina: paginaDaLinha(l), loja };
  }

  async salvarPagina(user: AuthUser, unidade: string | null, dto: any) {
    const u = await this.lojaDosAjustes(user.tenantId, unidade);
    const atual = await this.pagina(user.tenantId, u);
    const p = lerPagina(dto, atual.pagina);
    const base = slug(atual.loja.nome);
    let codigo = atual.codigo;
    for (let tentativa = 0; ; tentativa++) {
      const cod = codigo ?? (tentativa === 0 ? base : `${base.slice(0, 27)}-${gerarProtocolo().slice(0, 4).toLowerCase()}`);
      try {
        await this.db.transaction(async (tx: any) => {
          await tx.execute(sql`
            insert into vaga_pagina (tenant_id, unidade_id, codigo, ligada, titulo, frase, funcoes, beneficios, vaga_fixa, horista,
                                     horarios, idade_minima, guarda_meses, perguntas, cor_principal, cor_destaque)
            values (${user.tenantId}, ${u}, ${cod}, ${p.ligada}, ${p.titulo}, ${p.frase}, ${JSON.stringify(p.funcoes)}::jsonb,
                    ${JSON.stringify(p.beneficios)}::jsonb, ${p.vagaFixa}, ${p.horista}, ${JSON.stringify(p.horarios)}::jsonb,
                    ${p.idadeMinima}, ${p.guardaMeses}, ${JSON.stringify(p.perguntas)}::jsonb, ${p.corPrincipal}, ${p.corDestaque})
            on conflict (tenant_id, unidade_id) do update set
              ligada = excluded.ligada, titulo = excluded.titulo, frase = excluded.frase, funcoes = excluded.funcoes,
              beneficios = excluded.beneficios, vaga_fixa = excluded.vaga_fixa, horista = excluded.horista,
              horarios = excluded.horarios, idade_minima = excluded.idade_minima, guarda_meses = excluded.guarda_meses,
              perguntas = excluded.perguntas, cor_principal = excluded.cor_principal, cor_destaque = excluded.cor_destaque,
              atualizado_em = clock_timestamp()`);
          if (vagasEmOrdem()) await fecharAsQueSairam(tx, user.tenantId, u, p.funcoes.filter((f) => f.aberta).map((f) => f.codigo), new Date());
          if (!atual.criada)
            for (const q of QR_INICIAIS)
              await tx.execute(sql`
                insert into vaga_qr (tenant_id, unidade_id, codigo, nome) values (${user.tenantId}, ${u}, ${q.codigo}, ${q.nome})
                on conflict (tenant_id, unidade_id, codigo) do nothing`);
        });
        codigo = cod;
        break;
      } catch (e: any) {
        // O endereço público já é de outra loja: tenta com um final sorteado (só na criação).
        if (e?.code === '23505' && String(e?.constraint ?? '') === 'uq_vaga_pagina_codigo' && !atual.codigo && tentativa < 5) continue;
        throw e;
      }
    }
    await this.auditoria.registrar({
      tenantId: user.tenantId, unidadeId: u, atorId: user.colaboradorId, atorPerfil: user.categoria,
      tipo: 'pessoas', acao: atual.criada ? 'vagas.pagina.alterada' : 'vagas.pagina.criada', entidadeTipo: 'vaga_pagina', entidadeId: null,
      detalhe: { codigo, ligada: p.ligada, ...(atual.criada && atual.pagina.ligada !== p.ligada ? { ligadaAntes: atual.pagina.ligada } : {}) },
      origem: 'web',
    });
    return this.pagina(user.tenantId, u);
  }

  // ── F4b, parte 1: avisar o banco de talentos ─────────────────────────────────────────────────────────────────────

  /**
   * Quem do banco de talentos pode ser avisado de uma função ABERTA na Página de vagas da loja dos ajustes. Para cada
   * função aberta, quantos recebem (a faixa "Vaga aberta" usa); para a função escolhida (a pedida, senão a primeira com
   * gente para avisar), quem recebe — com o link `wa.me` e a mensagem pronta — e quem não recebe, com o motivo. A data do
   * último aviso e a da saída das mensagens vêm no dia da OPERAÇÃO (V46).
   */
  async avisoDoBanco(tenantId: string, unidade: string | null, funcaoPedida?: unknown) {
    const u = await this.lojaDosAjustes(tenantId, unidade);
    const [pg] = linhas(await this.db.execute(sql`select * from vaga_pagina where tenant_id = ${tenantId} and unidade_id = ${u}::uuid`));
    if (!pg) return { funcoes: [], funcao: null, dentro: [], fora: [] };
    const pagina = paginaDaLinha(pg);
    const loja = await this.lojaPublica(tenantId, u);
    const abertas = pagina.funcoes.filter((f) => f.aberta);
    const [banco, avisos] = await Promise.all([
      this.db.execute(sql`
        select c.id, c.nome, c.telefone, c.funcoes,
               to_char(c.comunicacao_aceita_em at time zone ${FUSO_SQL}, 'YYYY-MM-DD') as "aceitaEm",
               to_char(c.comunicacao_cancelada_em at time zone ${FUSO_SQL}, 'YYYY-MM-DD') as "canceladaEm"
          from candidato c
         where c.tenant_id = ${tenantId} and c.unidade_id = ${u}::uuid and c.situacao = 'banco'
         order by c.nome, c.id`),
      this.db.execute(sql`
        select e.candidato_id as id, e.para as funcao,
               to_char(max(e.criado_em) at time zone ${FUSO_SQL}, 'YYYY-MM-DD') as dia
          from candidato_evento e join candidato c on c.id = e.candidato_id
         where e.tenant_id = ${tenantId} and c.unidade_id = ${u}::uuid and c.situacao = 'banco'
           and e.tipo = 'comunicacao' and e.de = ${DE_DO_AVISO}
           and e.criado_em >= ${instanteDe(somarDias(hojeISO(), -(DIAS_ENTRE_AVISOS + 1)))}
         group by e.candidato_id, e.para`),
    ]);
    const hoje = hojeISO();
    const pessoas = linhas(banco) as any[];
    const avisado = new Map((linhas(avisos) as any[]).map((a) => [`${a.id}|${a.funcao}`, String(a.dia)]));
    const nomeDaFuncao = new Map(pagina.funcoes.map((f) => [f.codigo, f.nome]));
    const separar = (codigo: string) => {
      const dentro: any[] = [];
      const fora: any[] = [];
      for (const p of pessoas.filter((x) => (x.funcoes ?? []).includes(codigo))) {
        const motivo = motivoDeNaoAvisar({ aceitaEm: p.aceitaEm, canceladaEm: p.canceladaEm, avisadoEm: avisado.get(`${p.id}|${codigo}`) ?? null }, hoje);
        (motivo ? fora : dentro).push({ p, motivo });
      }
      return { dentro, fora };
    };
    const funcoes = abertas.map((f) => ({ codigo: f.codigo, nome: f.nome, detalhe: detalheDaVaga(pagina, f), dentro: separar(f.codigo).dentro.length }));
    const pedida = typeof funcaoPedida === 'string' ? funcoes.find((f) => f.codigo === funcaoPedida) : undefined;
    const escolhida = pedida ?? funcoes.find((f) => f.dentro > 0) ?? funcoes[0];
    if (!escolhida) return { funcoes, funcao: null, dentro: [], fora: [] };
    const { dentro, fora } = separar(escolhida.codigo);
    return {
      funcoes,
      funcao: escolhida.codigo,
      dentro: dentro.map(({ p }) => {
        const mensagem = mensagemDoAviso({ nome: p.nome, loja: loja.nome, funcao: escolhida.nome, detalhe: escolhida.detalhe });
        return {
          id: p.id,
          nome: p.nome,
          funcoes: ((p.funcoes ?? []) as string[]).map((c) => nomeDaFuncao.get(c) ?? c),
          autorizouEm: p.aceitaEm,
          mensagem,
          link: `https://wa.me/55${String(p.telefone ?? '').replace(/\D/g, '')}?text=${encodeURIComponent(mensagem)}`,
        };
      }),
      fora: fora.map(({ p, motivo }) => ({ id: p.id, nome: p.nome, motivo })),
    };
  }

  /**
   * "Marquei como avisado": guarda no histórico da ficha que a pessoa foi avisada da função. Só ficha do banco de talentos
   * desta loja que autorizou mensagens, com a função aberta na página. Repetido dentro dos 30 dias não grava de novo (a
   * ficha travada na transação: dois cliques não fazem duas linhas).
   */
  async marcarAvisado(user: AuthUser, unidade: string | null, dto: any): Promise<{ ok: true; jaAvisado: boolean }> {
    const u = await this.lojaDosAjustes(user.tenantId, unidade);
    const funcao = String(dto?.funcao ?? '');
    const [pg] = linhas(await this.db.execute(sql`select * from vaga_pagina where tenant_id = ${user.tenantId} and unidade_id = ${u}::uuid`));
    const f = pg ? paginaDaLinha(pg).funcoes.find((x) => x.codigo === funcao && x.aberta) : undefined;
    if (!f) throw new BadRequestException('Essa função não está aberta na Página de vagas.');
    return this.db.transaction(async (tx: any) => {
      const c = await this.daLoja(tx, user.tenantId, u, String(dto?.candidatoId ?? ''), true);
      if (c.situacao !== 'banco') throw new BadRequestException('Só quem está no banco de talentos recebe o aviso da vaga.');
      if (!c.comunicacao_aceita_em || c.comunicacao_cancelada_em) throw new BadRequestException('Essa pessoa não autorizou mensagens (ou pediu para sair).');
      if (!(c.funcoes ?? []).includes(funcao)) throw new BadRequestException('Essa pessoa não marcou essa função na ficha.');
      // A MESMA régua da leitura (V74): o dia do último aviso, no relógio da operação, + 30 dias.
      const [ultimo] = linhas(await tx.execute(sql`
        select to_char(max(criado_em) at time zone ${FUSO_SQL}, 'YYYY-MM-DD') as dia from candidato_evento
         where candidato_id = ${c.id} and tipo = 'comunicacao' and de = ${DE_DO_AVISO} and para = ${funcao}`));
      if (ultimo?.dia && motivoDeNaoAvisar({ aceitaEm: 'sim', canceladaEm: null, avisadoEm: String(ultimo.dia) }, hojeISO()))
        return { ok: true as const, jaAvisado: true };
      await this.evento(tx, c, user, 'comunicacao', `Avisada da vaga de ${f.nome} pelo WhatsApp de quem avisou`, DE_DO_AVISO, funcao);
      return { ok: true as const, jaAvisado: false };
    });
  }

  // ── F5a (mig 430): de onde vêm as fichas ─────────────────────────────────────────────────────────────────────────

  /**
   * Uma abertura da página pública: soma 1 no dia da operação e na origem que conta (um QR da loja, um canal do robô ou
   * "sem origem"). Uma gravação só (`on conflict`), sem ler antes — muitas aberturas ao mesmo tempo somam certo. Página
   * desligada ou módulo desligado: "não encontrada", como a página. O "uma por aparelho por dia" é o cookie da página.
   */
  async contarAbertura(codigo: string, dto: any): Promise<{ ok: true }> {
    const { linha } = await this.paginaPorCodigo(codigo);
    const pedida = lerOrigem(dto?.origem);
    const codigos = new Set<string>();
    if (pedida) {
      const [q] = linhas(await this.db.execute(sql`
        select codigo from vaga_qr where tenant_id = ${linha.tenant_id} and unidade_id = ${linha.unidade_id} and codigo = ${pedida}`));
      if (q) codigos.add(String(q.codigo));
    }
    const origem = origemQueConta(pedida, codigos, vagasEmOrdem() ? sitesDaVaga() : {});
    await this.db.execute(sql`
      insert into vaga_abertura (tenant_id, unidade_id, dia, origem, aberturas)
      values (${linha.tenant_id}, ${linha.unidade_id}, ${hojeISO()}::date, ${origem}, 1)
      on conflict (tenant_id, unidade_id, dia, origem)
      do update set aberturas = vaga_abertura.aberturas + 1, atualizado_em = clock_timestamp()`);
    return { ok: true };
  }

  /**
   * "De onde vêm as fichas" da loja dos ajustes, no período (7, 30 ou 90 dias contando hoje): quantos abriram a página e
   * quantos enviaram a ficha, por origem. As fichas contam pelo `recebido_em` no relógio da operação (V46). `contandoDesde`
   * = o primeiro dia com abertura gravada: antes dele só há fichas (a contagem das aberturas começou com a 430).
   */
  async aberturas(tenantId: string, unidade: string | null, diasPedidos: unknown) {
    const u = await this.lojaDosAjustes(tenantId, unidade);
    const dias = (PERIODOS_DAS_ABERTURAS as readonly number[]).includes(Number(diasPedidos)) ? Number(diasPedidos) : 30;
    const hoje = hojeISO();
    const desde = somarDias(hoje, -(dias - 1));
    const [qrs, ab, fi, comeco] = await Promise.all([
      this.db.execute(sql`select codigo, nome from vaga_qr where tenant_id = ${tenantId} and unidade_id = ${u}::uuid order by criado_em, codigo`),
      this.db.execute(sql`
        select origem, sum(aberturas)::int as n from vaga_abertura
         where tenant_id = ${tenantId} and unidade_id = ${u}::uuid and dia >= ${desde}::date and dia <= ${hoje}::date
         group by origem`),
      // A pré-entrevista em andamento ainda não é ficha; a que terminou conta pela hora em que terminou (ERR-1811).
      this.db.execute(sql`
        select c.origem, count(*)::int as n from candidato c
         where c.tenant_id = ${tenantId} and c.unidade_id = ${u}::uuid and c.situacao <> 'pre_entrevista'
           and coalesce(c.pre_concluida_em, c.recebido_em) >= ${instanteDe(desde)}
         group by c.origem`),
      this.db.execute(sql`select to_char(min(dia), 'YYYY-MM-DD') as dia from vaga_abertura where tenant_id = ${tenantId} and unidade_id = ${u}::uuid`),
    ]);
    const origens = origensDasFichas(linhas(qrs) as any[], linhas(ab) as any[], linhas(fi) as any[], vagasEmOrdem() ? sitesDaVaga() : {});
    return {
      dias,
      desde,
      contandoDesde: (linhas(comeco)[0]?.dia as string | null) ?? null,
      totais: { aberturas: origens.reduce((s, o) => s + o.aberturas, 0), fichas: origens.reduce((s, o) => s + o.fichas, 0) },
      origens,
    };
  }

  // ── QR codes / marcas de origem ─────────────────────────────────────────────────────────────────────────────────
  async qrs(tenantId: string, unidade: string | null) {
    const u = await this.lojaDosAjustes(tenantId, unidade);
    const r: any = await this.db.execute(sql`
      select q.id, q.codigo, q.nome,
             (select count(*)::int from candidato c where c.tenant_id = q.tenant_id and c.unidade_id = q.unidade_id and c.origem = q.codigo
                 and c.situacao <> 'pre_entrevista') as fichas
        from vaga_qr q
       where q.tenant_id = ${tenantId} and q.unidade_id = ${u}::uuid
       order by q.criado_em, q.codigo`);
    return linhas(r);
  }

  async criarQr(user: AuthUser, unidade: string | null, dto: any) {
    const u = await this.lojaDosAjustes(user.tenantId, unidade);
    const nome = String(dto?.nome ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
    if (nome.length < 2) throw new BadRequestException('Escreva o nome do lugar (ex.: Balcão).');
    const codigo = slug(nome).slice(0, 30).replace(/-+$/g, '');
    try {
      const [q] = linhas(await this.db.execute(sql`
        insert into vaga_qr (tenant_id, unidade_id, codigo, nome) values (${user.tenantId}, ${u}, ${codigo}, ${nome})
        returning id, codigo, nome`));
      return { ...q, fichas: 0 };
    } catch (e: any) {
      if (e?.code === '23505') throw new ConflictException('Já existe um QR com esse nome nesta loja.');
      throw e;
    }
  }

  async apagarQr(user: AuthUser, unidade: string | null, id: string) {
    const u = await this.lojaDosAjustes(user.tenantId, unidade);
    if (!/^[0-9a-f-]{36}$/i.test(String(id))) throw new NotFoundException('QR não encontrado.');
    const r = linhas(await this.db.execute(sql`
      delete from vaga_qr where id = ${id}::uuid and tenant_id = ${user.tenantId} and unidade_id = ${u}::uuid returning id`));
    if (!r.length) throw new NotFoundException('QR não encontrado.');
    return { ok: true };
  }

  // ── F2: a distância até a loja (mig 397) ─────────────────────────────────────────────────────────────────────────
  // O endereço vira ponto pelo Nominatim (o mesmo do delivery) e o NOSSO OSRM (de carro) mede a distância pela rua e o
  // tempo até o "Ponto da loja no mapa". Sem Google (dono, 10/11/2026). A medida sai numa rotina, depois de gravar a
  // ficha — o candidato nunca espera por ela — com até 3 tentativas; a ficha nunca trava sem ela.

  /** O bloco da distância que a ficha mostra. */
  private distanciaDaLinha(c: any) {
    return {
      km: c.distancia_km === null || c.distancia_km === undefined ? null : Number(c.distancia_km),
      minutos: c.minutos_carro ?? null,
      falha: (c.distancia_falha as FalhaDeDistancia | null) ?? null,
      medindo: !c.distancia_em && Number(c.distancia_tentativas ?? 0) < MAX_TENTATIVAS_DE_DISTANCIA,
      em: c.distancia_em ?? null,
    };
  }

  /** O "Ponto da loja no mapa" (Configurações › Loja): o da loja; sem ele, o da empresa (`common/ponto-da-loja.ts`). */
  private async pontoDaLoja(tenantId: string, unidadeId: string): Promise<{ lat: number; lng: number } | null> {
    return pontoDaLojaNoMapa(this.db, tenantId, unidadeId);
  }

  /** O ponto do endereço do candidato: da busca mais exata à mais larga, uma por segundo (regra do Nominatim). */
  protected async localizar(c: any): Promise<{ lat: number; lng: number } | null> {
    const buscas = buscasDoEndereco(c);
    for (let i = 0; i < buscas.length; i++) {
      if (i) await espera(PAUSA_DO_NOMINATIM_MS);
      const g = await geocode(buscas[i]);
      if (g) return g;
    }
    return null;
  }

  /** A rota de carro pelo OSRM da VPS (`OSRM_URL`, o mesmo do entregador e do frete). Fora / sem rota: null. */
  protected async rotaDeCarro(a: { lat: number; lng: number }, b: { lat: number; lng: number }): Promise<{ metros: number; segundos: number } | null> {
    const base = (process.env.OSRM_URL || '').replace(/\/$/, '');
    if (!base) return null;
    try {
      const url = `${base}/route/v1/driving/${a.lng},${a.lat};${b.lng},${b.lat}?overview=false`;
      const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
      if (!res.ok) return null;
      const j: any = await res.json();
      const rt = j?.routes?.[0];
      if (j?.code !== 'Ok' || !Number.isFinite(Number(rt?.distance))) return null;
      return { metros: Number(rt.distance), segundos: Number(rt.duration ?? 0) };
    } catch {
      return null;
    }
  }

  /**
   * Mede UMA ficha já reservada (a tentativa foi contada antes). Grava só se o endereço ainda é o mesmo que mediu — o
   * candidato pode ter reenviado com outro no meio (aí o reenvio zerou e a rotina mede o novo). Nunca lança.
   */
  private async medirUma(c: any): Promise<{ ok: true; km: number; minutos: number } | { ok: false; falha: FalhaDeDistancia }> {
    const resultado = await (async () => {
      const loja = await this.pontoDaLoja(c.tenant_id, c.unidade_id);
      if (!loja) return { ok: false as const, falha: 'sem_ponto_da_loja' as const };
      const ponto = await this.localizar(c);
      if (!ponto) return { ok: false as const, falha: 'endereco_nao_achado' as const };
      const rota = await this.rotaDeCarro(ponto, loja);
      if (!rota) return { ok: false as const, falha: 'mapa_fora' as const, ponto };
      return { ok: true as const, km: kmDeMetros(rota.metros), minutos: Math.max(1, Math.round(rota.segundos / 60)), ponto };
    })().catch((e) => {
      this.log.warn(`Distância da ficha ${c.id}: ${e?.message ?? e}`);
      return { ok: false as const, falha: 'mapa_fora' as const };
    });
    const mesmo = sql`and cep is not distinct from ${c.cep} and rua is not distinct from ${c.rua}
      and numero is not distinct from ${c.numero} and bairro is not distinct from ${c.bairro} and cidade is not distinct from ${c.cidade}`;
    try {
      if (resultado.ok)
        await this.db.execute(sql`
          update candidato set lat = ${resultado.ponto.lat}, lng = ${resultado.ponto.lng}, distancia_km = ${resultado.km},
                 minutos_carro = ${resultado.minutos}, distancia_em = clock_timestamp(), distancia_falha = null
           where id = ${c.id} ${mesmo}`);
      else
        await this.db.execute(sql`
          update candidato set distancia_falha = ${resultado.falha},
                 lat = ${'ponto' in resultado && resultado.ponto ? resultado.ponto.lat : null},
                 lng = ${'ponto' in resultado && resultado.ponto ? resultado.ponto.lng : null}
           where id = ${c.id} ${mesmo}`);
    } catch (e: any) {
      this.log.warn(`Distância da ficha ${c.id}: não gravou (${e?.message ?? e}).`);
    }
    return resultado.ok ? { ok: true, km: resultado.km, minutos: resultado.minutos } : { ok: false, falha: resultado.falha };
  }

  /** Reserva as próximas fichas sem distância (conta a tentativa ANTES de medir: duas voltas não pegam a mesma). */
  private async reservarSemDistancia(limite: number, id?: string) {
    return linhas(await this.db.execute(sql`
      update candidato c
         set distancia_tentativas = c.distancia_tentativas + 1, distancia_tentada_em = clock_timestamp()
       where c.id in (
         select x.id from candidato x
          -- CI-14: só a ficha ANTIGA, que ainda tem o endereço; a ficha nova (só o bairro) não se mede.
          where x.distancia_em is null and x.distancia_tentativas < ${MAX_TENTATIVAS_DE_DISTANCIA} and x.cidade is not null
            ${id ? sql`and x.id = ${id}::uuid` : sql`and (x.distancia_tentada_em is null or x.distancia_tentada_em < clock_timestamp() - make_interval(mins => ${ESPERA_ENTRE_TENTATIVAS_MIN}))`}
          order by x.distancia_tentada_em nulls first, x.recebido_em
          limit ${limite}
          for update skip locked)
      returning c.id, c.tenant_id, c.unidade_id, c.cep, c.rua, c.numero, c.bairro, c.cidade`));
  }

  private medindoAgora = false;
  // A cada minuto (só na nuvem): mede o que falta, uma ficha de cada vez (o Nominatim pede uma busca por segundo).
  @Cron('15 * * * * *')
  async distanciaDasFichas(): Promise<void> {
    if (ehServidorLocal() || this.medindoAgora) return;
    this.medindoAgora = true;
    try {
      const r = await this.medirPendentes();
      if (r.medidas || r.falhas) this.log.log(`Distância das fichas: ${r.medidas} medida(s), ${r.falhas} sem medida nesta volta.`);
    } catch (e: any) {
      this.log.error(`Distância das fichas falhou: ${e?.message ?? e}`);
    } finally {
      this.medindoAgora = false;
    }
  }

  /** Uma volta da rotina (exposta para o teste). */
  async medirPendentes(limite = LOTE_DA_DISTANCIA): Promise<{ medidas: number; falhas: number }> {
    const fila = await this.reservarSemDistancia(limite);
    let medidas = 0;
    let falhas = 0;
    for (let i = 0; i < fila.length; i++) {
      if (i) await espera(PAUSA_DO_NOMINATIM_MS);
      const r = await this.medirUma(fila[i]);
      if (r.ok) medidas++;
      else falhas++;
    }
    return { medidas, falhas };
  }

  /** "Medir de novo" na ficha: zera as tentativas e mede agora (a loja acabou de pôr o ponto no mapa, por exemplo). */
  async medirDeNovo(tenantId: string, unidade: string | null, id: string) {
    const c = await this.daLoja(null, tenantId, unidade, id);
    await this.db.execute(sql`
      update candidato set distancia_em = null, distancia_falha = null, distancia_tentativas = 0, distancia_tentada_em = null,
             distancia_km = null, minutos_carro = null
       where id = ${c.id} and tenant_id = ${tenantId}`);
    const [reservada] = await this.reservarSemDistancia(1, c.id);
    if (reservada) await this.medirUma(reservada);
    const depois = await this.daLoja(null, tenantId, unidade, id);
    return this.distanciaDaLinha(depois);
  }

  // ── expurgo diário (LGPD) ───────────────────────────────────────────────────────────────────────────────────────
  // 04:50 de Brasília. O módulo nem sobe no servidor da loja, e a rotina se guarda sozinha mesmo assim.
  @Cron('0 50 4 * * *', { timeZone: 'America/Sao_Paulo' })
  async expurgoDiario(): Promise<void> {
    if (ehServidorLocal()) return;
    try {
      const r = await this.expurgar();
      if (r.apagadas) this.log.log(`Expurgo das fichas vencidas: ${r.apagadas} apagada(s).`);
    } catch (e: any) {
      this.log.error(`Expurgo das fichas falhou: ${e?.code ? `[${e.code}] ` : ''}${e?.message ?? e}`, e?.stack);
    }
  }

  /** Apaga as fichas NÃO contratadas com o prazo vencido, em lotes (várias réplicas: `skip locked`). Idempotente. */
  async expurgar(opts: { tenantIds?: string[] } = {}): Promise<{ apagadas: number; preEntrevistas: number; decisoes: number }> {
    const hoje = hojeISO();
    const so = opts.tenantIds?.length ? sql`and tenant_id in (${sql.join(opts.tenantIds.map((t) => sql`${t}::uuid`), sql`, `)})` : sql``;
    const porEmpresa = new Map<string, { apagadas: number; preEntrevistas: number; decisoes: number }>();
    const contar = (tenantId: string, campo: 'apagadas' | 'preEntrevistas' | 'decisoes') => {
      const e = porEmpresa.get(tenantId) ?? { apagadas: 0, preEntrevistas: 0, decisoes: 0 };
      e[campo]++;
      porEmpresa.set(tenantId, e);
    };
    // Em lotes de 500 (sem travar a tabela inteira), cada tabela com o seu prazo (CI-15): a ficha pela guarda dela; o
    // andamento da pré-entrevista 90 dias depois da última resposta; a decisão 2 anos depois de tomada.
    const apagarEmLotes = async (instrucao: () => SQL, campo: 'apagadas' | 'preEntrevistas' | 'decisoes') => {
      let n = 0;
      for (;;) {
        const r = linhas(await this.db.execute(instrucao()));
        if (!r.length) break;
        n += r.length;
        for (const l of r) contar(l.tenant_id, campo);
        if (r.length < 500) break;
      }
      return n;
    };
    const apagadas = await apagarEmLotes(
      () => sql`
        delete from candidato where id in (
          select id from candidato
           where expurgo_em < ${hoje}::date and situacao <> 'contratado' ${so}
           order by expurgo_em limit 500 for update skip locked)
        returning tenant_id`,
      'apagadas',
    );
    const preEntrevistas = await apagarEmLotes(
      () => sql`
        delete from pre_entrevista where id in (
          select id from pre_entrevista
           where expurgo_em < ${hoje}::date ${so}
           order by expurgo_em limit 500 for update skip locked)
        returning tenant_id`,
      'preEntrevistas',
    );
    const decisoes = await apagarEmLotes(
      () => sql`
        delete from candidato_decisao where id in (
          select id from candidato_decisao
           where expurgo_em < ${hoje}::date ${so}
           order by expurgo_em limit 500 for update skip locked)
        returning tenant_id`,
      'decisoes',
    );
    for (const [tenantId, n] of porEmpresa)
      await this.auditoria.registrar({
        tenantId, atorTipo: 'sistema', tipo: 'lgpd', acao: 'candidato.expurgo', origem: 'sistema',
        entidadeTipo: 'candidato', entidadeId: null, detalhe: { ...n, ate: hoje },
      });
    return { apagadas, preEntrevistas, decisoes };
  }
}
