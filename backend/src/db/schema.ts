import { sql } from 'drizzle-orm';
import {
  pgTable,
  uuid,
  text,
  boolean,
  integer,
  bigint,
  numeric,
  timestamp,
  date,
  time,
  jsonb,
  unique,
  smallint,
  primaryKey,
} from 'drizzle-orm/pg-core';

// Espelha as tabelas das migrations (Fase 0). Cresce por fatia,
// conforme cada módulo passa a ser implementado.

// Sessão de SUPORTE (F9, mig 170): técnico da distribuição acessa uma loja por
// tempo limitado, escopado e auditado. Cloud-only.
export const suporteSessao = pgTable('suporte_sessao', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  tecnicoId: uuid('tecnico_id').notNull(), // usuario_distribuicao.id
  tecnicoNome: text('tecnico_nome'),
  motivo: text('motivo'),
  ip: text('ip'),
  iniciadaEm: timestamp('iniciada_em', { withTimezone: true }).notNull().defaultNow(),
  expiraEm: timestamp('expira_em', { withTimezone: true }).notNull(),
  encerradaEm: timestamp('encerrada_em', { withTimezone: true }),
  encerradaPor: text('encerrada_por'), // 'expirou' | 'tecnico' | 'loja'
});

export const empresa = pgTable('empresa', {
  id: uuid('id').primaryKey().defaultRandom(),
  nome: text('nome').notNull(),
  cnpj: text('cnpj').unique(),
  ramo: text('ramo').notNull().default('food_service'),
  plano: text('plano').notNull().default('basico'),
  status: text('status').notNull().default('ativo'),
  // Trial da conta na nuvem (G-1): NULL = sem limite (legado/assinatura); data = fim do teste.
  trialAte: timestamp('trial_ate', { withTimezone: true }),
  // Distribuidor (DMS/revenda): só true acessa o /frota (emitir licença/ativação).
  isDistribuidor: boolean('is_distribuidor').notNull().default(false),
  // Consentimento de suporte (F9): true = a loja BLOQUEIA acesso de técnico (mig 170).
  suporteBloqueado: boolean('suporte_bloqueado').notNull().default(false),
  // F9 (D) — o presidente concede ACESSO TOTAL ao suporte (senão só o pacote mínimo
  // de config). Server-authoritative: lido pelo guard a cada request (mig 224).
  suporteAcessoTotal: boolean('suporte_acesso_total').notNull().default(false),
  // Assinatura Stripe (G-6b). O "válido até" fica no trial_ate (fim do período pago).
  stripeCustomerId: text('stripe_customer_id'),
  stripeSubscriptionId: text('stripe_subscription_id'),
  assinaturaStatus: text('assinatura_status'), // active|trialing|past_due|canceled|null
  // Janela (dias) que o SERVIDOR LOCAL puxa das transacionais pesadas da nuvem no sync
  // espelhado (mig 175). Config no Financeiro (presidente). Nuvem mantém histórico integral.
  mirrorDias: integer('mirror_dias').notNull().default(60),
  // Hora (fuso SP) em que o dia é considerado FECHADO para o snapshot de estoque do CMV
  // (mig 250). O snapshot fotografa o dia ANTERIOR; a hora só dá tempo para o sync da
  // loja chegar. Padrão 06:00, editável pelo presidente.
  snapshotHora: time('snapshot_hora').notNull().default('06:00'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
});

export const unidade = pgTable('unidade', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  nome: text('nome').notNull(),
  tipo: text('tipo').notNull().default('filial'), // matriz | filial
  endereco: text('endereco'),
  timezone: text('timezone').notNull().default('America/Sao_Paulo'),
  // Diferença de caixa (em reais) acima da qual o fechamento gera ocorrência.
  limiteDiferencaCaixa: numeric('limite_diferenca_caixa').notNull().default('5'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
});

export const entitlement = pgTable(
  'entitlement',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => empresa.id, { onDelete: 'cascade' }),
    modulo: text('modulo').notNull(),
    ativo: boolean('ativo').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    uqTenantModulo: unique().on(t.tenantId, t.modulo),
  }),
);

export const funcao = pgTable('funcao', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  nome: text('nome').notNull(),
  categoria: text('categoria').notNull().default('execucao'),
  setorId: uuid('setor_id'), // setor PRIMÁRIO (onboarding/geração de etiqueta)
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
});

// Função ↔ setor N:N (uma função pode servir vários setores). Ver migration 102.
export const funcaoSetor = pgTable('funcao_setor', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  funcaoId: uuid('funcao_id')
    .notNull()
    .references(() => funcao.id, { onDelete: 'cascade' }),
  setorId: uuid('setor_id')
    .notNull()
    .references(() => setor.id, { onDelete: 'cascade' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const colaborador = pgTable('colaborador', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  nome: text('nome').notNull(),
  fotoRef: text('foto_ref'),
  unidadeId: uuid('unidade_id'), // loja do colaborador (escopo do mural, etc.)
  funcaoId: uuid('funcao_id').references(() => funcao.id),
  telefone: text('telefone'), // contato (ex.: entregador em rota)
  vinculo: text('vinculo').notNull().default('clt'),
  jornadaTipo: text('jornada_tipo').notNull().default('outro'), // 5x2|6x1|5x1|12x36|4x3|horista|outro
  pinHash: text('pin_hash'),
  email: text('email'),
  // Apelido de login (mig 141): único DENTRO da empresa, então o atendente entra
  // sem precisar de e-mail. O e-mail segue valendo para quem já usa.
  usuario: text('usuario'),
  senhaHash: text('senha_hash'),
  // Igual a `senhaHash` enquanto a senha é provisória (mig 593, `common/senha-provisoria.ts`). Segredo: nunca sai da API.
  senhaProvisoriaHash: text('senha_provisoria_hash'),
  status: text('status').notNull().default('ativo'), // ativo | bloqueado
  perfilAcessoId: uuid('perfil_acesso_id'), // perfil de acesso (RBAC configurável)
  appHabilitado: boolean('app_habilitado').notNull().default(false), // libera o PIN do app do colaborador
  // RBAC de modo (mig 176): pode logar no MODO NUVEM (app online). No edge todos
  // entram; a nuvem é uso do presidente, que libera quem mais pode acessar online.
  podeNuvem: boolean('pode_nuvem').notNull().default(false),
  matricula: text('matricula'),
  consentimentoLgpd: boolean('consentimento_lgpd').notNull().default(false),
  dataConsentimento: date('data_consentimento'),
  uiPrefs: jsonb('ui_prefs').notNull().default({}), // prefs de UI (shell)
  // Desligamento (mig 135) — status ganha 'desligado' quando efetivado
  desligamentoTipo: text('desligamento_tipo'), // sem_justa_causa|justa_causa|pedido_demissao|acordo|experiencia
  avisoInicio: date('aviso_inicio'), // início do aviso prévio trabalhado
  avisoOpcao: text('aviso_opcao'), // '2h' | '7dias'
  avisoFim: date('aviso_fim'), // fim do aviso (30d + proporcional, teto 90)
  desligamentoData: date('desligamento_data'),
  desligamentoMotivo: text('desligamento_motivo'),
  desligamentoPorId: uuid('desligamento_por_id'),
  desligadoEm: timestamp('desligado_em', { withTimezone: true }),
  pontoEnviadoEm: timestamp('ponto_enviado_em', { withTimezone: true }),
  pontoEnviadoContadorId: uuid('ponto_enviado_contador_id'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
});

// N:N colaborador↔função: um operador cobre várias funções; uma função tem 0..N.
export const colaboradorFuncao = pgTable('colaborador_funcao', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  colaboradorId: uuid('colaborador_id')
    .notNull()
    .references(() => colaborador.id, { onDelete: 'cascade' }),
  funcaoId: uuid('funcao_id')
    .notNull()
    .references(() => funcao.id, { onDelete: 'cascade' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// Os dados pessoais do colaborador (mig 576, SÓ NUVEM — não existe no servidor da loja e não sincroniza): CPF (11 dígitos),
// sexo ('M' | 'F'; nulo = não informado) e nascimento. Só o presidente e o gerente leem, pela rota @CloudOnly
// `colaboradores/:id/dados-pessoais` (`dados-pessoais.service.ts`).
export const colaboradorDadosPessoais = pgTable('colaborador_dados_pessoais', {
  colaboradorId: uuid('colaborador_id')
    .primaryKey()
    .references(() => colaborador.id, { onDelete: 'cascade' }),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  cpf: text('cpf'),
  sexo: text('sexo'),
  dataNascimento: date('data_nascimento'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// A regra de trabalho de cada pessoa que a escala confere (mig 577, nuvem E loja): o SINAL derivado dos dados pessoais,
// gravado só pela nuvem e que DESCE ao servidor da loja. O `id` é o do colaborador (o sync anda pelo `id`). Sem linha =
// `domingoQuinzenal` falso = não informado.
export const colaboradorRegraTrabalho = pgTable('colaborador_regra_trabalho', {
  id: uuid('id')
    .primaryKey()
    .references(() => colaborador.id, { onDelete: 'cascade' }),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  domingoQuinzenal: boolean('domingo_quinzenal').notNull().default(false),
  // Mig 582 (frente 2 da contratação): "Menor de 18" pela data de nascimento que veio no link da admissão (a data fica só na
  // nuvem; a nuvem recalcula todo dia) e "admissão pendente" (falta o contrato, o ASO apto ou o recibo do eSocial). A Escala
  // bloqueia o menor no turno entre 22h e 5h e qualquer alocação de quem tem a admissão pendente.
  menor18: boolean('menor_18').notNull().default(false),
  admissaoPendente: boolean('admissao_pendente').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// Perfil de acesso (RBAC configurável): o presidente edita as permissões e associa
// ao colaborador. `nivel` casa com a categoria da hierarquia; `login_web` decide se
// o perfil entra por e-mail+senha (execução = só PIN). `permissoes` é o pacote de toggles.
export const perfilAcesso = pgTable('perfil_acesso', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  nome: text('nome').notNull(),
  nivel: text('nivel').notNull(), // presidente | gerente | supervisao | execucao
  loginWeb: boolean('login_web').notNull().default(false),
  permissoes: jsonb('permissoes').notNull().default({}),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// Módulos ativáveis (CLAUDE.md): presidente liga/desliga por rede (unidade_id nulo)
// ou por loja. Desativar corta o acesso (checado no servidor) + audita.
export const moduloAtivacao = pgTable('modulo_ativacao', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id'), // null = padrão da rede
  modulo: text('modulo').notNull(), // app_colaborador | kds | terminal_ponto | bot
  ativo: boolean('ativo').notNull().default(true),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const setor = pgTable('setor', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id')
    .notNull()
    .references(() => unidade.id, { onDelete: 'cascade' }),
  nome: text('nome').notNull(),
  icone: text('icone'),
  cor: text('cor'), // cor própria do setor (cabeçalho da grade de escala)
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
});

export const turno = pgTable('turno', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id')
    .notNull()
    .references(() => unidade.id, { onDelete: 'cascade' }),
  setorId: uuid('setor_id'),
  nome: text('nome').notNull(),
  horaInicio: time('hora_inicio').notNull(),
  horaFim: time('hora_fim').notNull(),
  pausaInicio: time('pausa_inicio'), // intervalo intrajornada (timeline + CLT)
  pausaFim: time('pausa_fim'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
});

// Espelha a tabela pré-existente (fundação) + coluna `nome` da migration 011.
export const janelaPico = pgTable('janela_pico', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id')
    .notNull()
    .references(() => unidade.id, { onDelete: 'cascade' }),
  setorId: uuid('setor_id'), // override por setor (pós-MVP); null = unidade toda
  nome: text('nome'),
  diaSemana: integer('dia_semana'), // 0=domingo .. 6=sábado; null = todos
  diaSemanaFim: integer('dia_semana_fim'), // fim do intervalo (inclusive); null = dia único
  horaInicio: time('hora_inicio').notNull(),
  horaFim: time('hora_fim').notNull(),
  intensidade: text('intensidade'), // baixa|media|alta (uso futuro)
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
});

export const etiqueta = pgTable('etiqueta', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id')
    .notNull()
    .references(() => unidade.id, { onDelete: 'cascade' }),
  setorId: uuid('setor_id')
    .notNull()
    .references(() => setor.id, { onDelete: 'cascade' }),
  funcaoId: uuid('funcao_id')
    .notNull()
    .references(() => funcao.id),
  sigla: text('sigla').notNull(),
  contador: integer('contador').notNull().default(1),
  cor: text('cor'),
  icone: text('icone'),
  titularPadraoColaboradorId: uuid('titular_padrao_colaborador_id').references(
    () => colaborador.id,
  ),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
});

export const escalaAlocacao = pgTable('escala_alocacao', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id')
    .notNull()
    .references(() => unidade.id, { onDelete: 'cascade' }),
  data: date('data').notNull(),
  turnoId: uuid('turno_id')
    .notNull()
    .references(() => turno.id),
  etiquetaId: uuid('etiqueta_id')
    .notNull()
    .references(() => etiqueta.id, { onDelete: 'cascade' }),
  colaboradorId: uuid('colaborador_id').references(() => colaborador.id),
  tipo: text('tipo').notNull().default('titular'),
  status: text('status').notNull().default('ativa'),
  observacao: text('observacao'),
  // Escala recorrente: regra que gerou a alocação + overrides de horário/pausa do dia.
  regraId: uuid('regra_id'),
  horaInicioOverride: time('hora_inicio_override'),
  horaFimOverride: time('hora_fim_override'),
  pausaInicioOverride: time('pausa_inicio_override'),
  pausaFimOverride: time('pausa_fim_override'),
  // Presença: prevista | presente | falta_justificada | falta_injustificada.
  presenca: text('presenca').notNull().default('prevista'),
  comprovanteRef: text('comprovante_ref'),
  presencaObs: text('presenca_obs'),
  presencaEm: timestamp('presenca_em', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
});

// O turno da Escala oferecido aos intermitentes (mig 589, frente 3 da contratação; nuvem E loja): um por linha da Escala,
// só com as CONTAGENS ("sem resposta" = avisados − pode − nãoPode). Só a nuvem grava (a oferta e as respostas) e a tabela
// DESCE ao servidor da loja, que mostra as contagens no turno. Os nomes e as respostas de cada um ficam só na nuvem
// (`turno_oferecido_aviso`, mig 590).
export const turnoOferecido = pgTable('turno_oferecido', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id')
    .notNull()
    .references(() => unidade.id, { onDelete: 'cascade' }),
  escalaAlocacaoId: uuid('escala_alocacao_id')
    .notNull()
    .references(() => escalaAlocacao.id, { onDelete: 'cascade' }),
  oferecidoEm: timestamp('oferecido_em', { withTimezone: true }).notNull().defaultNow(),
  oferecidoPor: uuid('oferecido_por'),
  oferecidoPorNome: text('oferecido_por_nome'),
  avisados: integer('avisados').notNull().default(0),
  pode: integer('pode').notNull().default(0),
  naoPode: integer('nao_pode').notNull().default(0),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// Regra de recorrência da escala (o "evento recorrente"). Ver migration 101.
export const escalaRegra = pgTable('escala_regra', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id')
    .notNull()
    .references(() => unidade.id, { onDelete: 'cascade' }),
  colaboradorId: uuid('colaborador_id')
    .notNull()
    .references(() => colaborador.id, { onDelete: 'cascade' }),
  etiquetaId: uuid('etiqueta_id')
    .notNull()
    .references(() => etiqueta.id, { onDelete: 'cascade' }),
  turnoId: uuid('turno_id')
    .notNull()
    .references(() => turno.id),
  jornadaTipo: text('jornada_tipo').notNull(),
  folgasSemana: jsonb('folgas_semana').notNull().default('[]'),
  dataInicio: date('data_inicio').notNull(),
  dataFim: date('data_fim').notNull(),
  feriadosFechar: boolean('feriados_fechar').notNull().default(true),
  ativo: boolean('ativo').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
});

// Dias importantes: feriado/férias/evento. unidade null = rede toda;
// colaborador preenchido = férias/folga de uma pessoa; data_fim = período.
export const diaEspecial = pgTable('dia_especial', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id').references(() => unidade.id, { onDelete: 'cascade' }),
  colaboradorId: uuid('colaborador_id').references(() => colaborador.id, {
    onDelete: 'cascade',
  }),
  data: date('data').notNull(),
  dataFim: date('data_fim'),
  tipo: text('tipo').notNull().default('evento'), // feriado|ferias|evento|folga|outro
  nome: text('nome').notNull(),
  descricao: text('descricao'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
});

export const tarefaDef = pgTable('tarefa_def', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id')
    .notNull()
    .references(() => unidade.id, { onDelete: 'cascade' }),
  setorId: uuid('setor_id'),
  funcaoId: uuid('funcao_id'), // função-alvo da tarefa (cadastro por setor+função)
  origem: text('origem').notNull().default('avulsa'),
  checklistId: uuid('checklist_id'),
  titulo: text('titulo').notNull(),
  descricao: text('descricao'),
  etiquetaId: uuid('etiqueta_id').references(() => etiqueta.id),
  colaboradorOverrideId: uuid('colaborador_override_id').references(
    () => colaborador.id,
  ),
  recorrenciaTipo: text('recorrencia_tipo').notNull().default('avulsa'),
  recorrenciaConfig: jsonb('recorrencia_config'),
  horario: time('horario'), // horário inicial (opcional)
  horarioFim: time('horario_fim'), // horário final (opcional, mig 235)
  prioridade: text('prioridade'), // alta | media | baixa (mig 235)
  criadoPorId: uuid('criado_por_id'), // quem criou (mig 235) — base da permissão de editar/excluir
  criadoPorNivel: text('criado_por_nivel'), // nível de quem criou no ato (presidente|gerente|supervisao|execucao)
  janelaTurnoId: uuid('janela_turno_id'),
  proibidaNoPico: boolean('proibida_no_pico').notNull().default(false),
  antecipavel: boolean('antecipavel').notNull().default(false),
  popId: uuid('pop_id'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
});

export const tarefaInstancia = pgTable('tarefa_instancia', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id')
    .notNull()
    .references(() => unidade.id, { onDelete: 'cascade' }),
  tarefaDefId: uuid('tarefa_def_id').references(() => tarefaDef.id),
  data: date('data').notNull(),
  etiquetaId: uuid('etiqueta_id').references(() => etiqueta.id),
  funcaoId: uuid('funcao_id'), // snapshot da função-alvo
  setorId: uuid('setor_id'), // snapshot do setor (opcional)
  colaboradorResolvidoId: uuid('colaborador_resolvido_id').references(
    () => colaborador.id,
  ),
  estado: text('estado').notNull().default('pendente'),
  motivo: text('motivo'),
  fotoRef: text('foto_ref'),
  fotos: jsonb('fotos').notNull().default('[]'), // comprovação (até 3); expurgo em 30d
  // A tabela tem também `fotos_marcas` (mig 654: a impressão de cada foto). Fica FORA daqui de propósito: quem lê a tarefa inteira devolve a linha à
  // tela, e a resposta de hoje não muda. Quem a usa lê e grava por SQL (`modules/camera-e-foto/marcas-da-tarefa.ts`).
  dataExpurgo: date('data_expurgo'), // LGPD: expurgo das fotos da tarefa
  concluidoPorId: uuid('concluido_por_id').references(() => colaborador.id),
  concluidoEm: timestamp('concluido_em', { withTimezone: true }),
  conclusaoEmMassa: boolean('conclusao_em_massa').notNull().default(false),
  justificativaPico: text('justificativa_pico'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
});

export const checklist = pgTable('checklist', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id')
    .notNull()
    .references(() => unidade.id, { onDelete: 'cascade' }),
  setorId: uuid('setor_id'),
  nome: text('nome').notNull(),
  versao: integer('versao').notNull().default(1),
  estado: text('estado').notNull().default('rascunho'),
  autorId: uuid('autor_id').references(() => colaborador.id),
  aprovadorId: uuid('aprovador_id').references(() => colaborador.id),
  aprovadoEm: timestamp('aprovado_em', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
});

export const checklistItem = pgTable('checklist_item', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  checklistId: uuid('checklist_id')
    .notNull()
    .references(() => checklist.id, { onDelete: 'cascade' }),
  ordem: integer('ordem').notNull().default(0),
  descricao: text('descricao').notNull(),
  procedimento: text('procedimento'),
  fotoRef: text('foto_ref'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const pop = pgTable('pop', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  checklistId: uuid('checklist_id')
    .notNull()
    .references(() => checklist.id, { onDelete: 'cascade' }),
  versao: integer('versao').notNull(),
  conteudoSnapshot: jsonb('conteudo_snapshot'),
  publicadoEm: timestamp('publicado_em', { withTimezone: true }).notNull().defaultNow(),
  pdfRef: text('pdf_ref'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const documentoControlado = pgTable('documento_controlado', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id').references(() => unidade.id, {
    onDelete: 'cascade',
  }),
  tipo: text('tipo').notNull(),
  titulo: text('titulo').notNull(),
  escopo: text('escopo'),
  versao: integer('versao').notNull().default(1),
  estado: text('estado').notNull().default('rascunho'),
  conteudo: jsonb('conteudo'),
  publicadoEm: timestamp('publicado_em', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
});

export const ciencia = pgTable('ciencia', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  colaboradorId: uuid('colaborador_id')
    .notNull()
    .references(() => colaborador.id, { onDelete: 'cascade' }),
  documentoId: uuid('documento_id')
    .notNull()
    .references(() => documentoControlado.id, { onDelete: 'cascade' }),
  versao: integer('versao').notNull(),
  data: timestamp('data', { withTimezone: true }).notNull().defaultNow(),
  assinaturaRef: text('assinatura_ref'),
});

export const desperdicio = pgTable('desperdicio', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id'),
  setorId: uuid('setor_id'),
  colaboradorId: uuid('colaborador_id'),
  descricao: text('descricao').notNull(),
  itemId: uuid('item_id'),
  custoUnitario: numeric('custo_unitario'),
  quantidade: numeric('quantidade'),
  unidadeMedida: text('unidade_medida'),
  motivo: text('motivo'),
  fotoRef: text('foto_ref'),
  // Ponto de registro (mig 251): o equipamento `ponto_baixa` onde o desperdício foi lido.
  equipamentoId: uuid('equipamento_id'),
  // Quem registrou — do LOGIN. `colaboradorId` é o "responsável informado", separado.
  registradoPorId: uuid('registrado_por_id'),
  data: date('data').notNull().default(sql`current_date`),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
  // O lote ESCOLHIDO na perda (mig 570, EST-R1-95): o preferido, não os que o PVPS completou — a repetição da mesma
  // intenção compara por ele. null = perda sem lote escolhido (FEFO), ou registrada antes da coluna.
  loteId: uuid('lote_id'),
  // De onde a anotação veio (mig 673): null = à mão; 'sobra_do_dia' = a resposta da pergunta do fim do dia.
  origem: text('origem'),
});

export const vistoria = pgTable('vistoria', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id'),
  setorId: uuid('setor_id'),
  colaboradorId: uuid('colaborador_id'),
  tipo: text('tipo').notNull().default('padrao'),
  data: date('data').notNull().default(sql`current_date`),
  observacao: text('observacao'),
  fotoRef: text('foto_ref'),
  status: text('status').notNull().default('concluida'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
});

export const itemEstoque = pgTable('item_estoque', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id'),
  nome: text('nome').notNull(),
  unidadeMedida: text('unidade_medida').notNull().default('un'),
  estoqueMinimo: numeric('estoque_minimo').notNull().default('0'),
  custoMedio: numeric('custo_medio').notNull().default('0'),
  validade: date('validade'), // data de validade opcional do insumo (mig 149)
  validadeAbertoDias: integer('validade_aberto_dias'), // dias de validade após aberto (mig 182)
  // P1 de "Pedidos e recebimento" (mig 504): o recebimento exige a validade (a data, "sem validade" ou "não sei") só neste.
  validadeObrigatoria: boolean('validade_obrigatoria').notNull().default(false),
  diasSeguranca: integer('dias_seguranca').notNull().default(2),
  classeAbc: text('classe_abc'),
  categoria: text('categoria'), // texto livre (compat); ver categoriaItemId
  // Fornecedor PRINCIPAL (compat). A lista completa fica em item_fornecedor (mig 178).
  fornecedorId: uuid('fornecedor_id').references(() => fornecedor.id),
  categoriaItemId: uuid('categoria_item_id').references(() => categoriaItem.id),
  setorId: uuid('setor_id'), // setor de estoque PRINCIPAL onde o insumo fica guardado (mig 178)
  // Demais setores onde ele também fica (mig 307): [setor_id, ...]. Sem o principal.
  setoresExtras: jsonb('setores_extras').$type<string[]>().notNull().default([]),
  // Como o produto é COMPRADO (mig 311): entra na lista de compras, no pedido e na conferência.
  // NULL = usa `nome` (que segue sendo o da ficha técnica, da contagem e dos relatórios).
  nomeComercial: text('nome_comercial'),
  // Marcas do produto (mig 311): ["Marca Alfa", "Marca Beta"]. O estoque continua um só.
  marcas: jsonb('marcas').$type<string[]>().notNull().default([]),
  // FEITO NA LOJA (mig 314): a ficha técnica que produz este produto. O custo dele dentro das outras
  // fichas vem dela. Sem FK (sincroniza nos dois sentidos); ficha excluída = sem ligação.
  fichaId: uuid('ficha_id'),
  // Alérgenos pelo rótulo (mig 454): { conferido, contem[], podeConter[], gluten, lactose }; null = ninguém conferiu.
  // A regra (o produto herda pela ficha): `common/alergenos.ts`.
  alergenos: jsonb('alergenos'),
  // Contém álcool (mig 628): 'sim' | 'nao' | null. null = NINGUÉM DISSE, e nunca "sem álcool" (`common/avisos-do-prato.ts`).
  alcool: text('alcool'),
  // O retrato do rótulo conferido (mig 628): marcas, fornecedores, quando, quem e a troca que pede outra conferência
  // (`common/rotulo-do-insumo.ts`).
  rotulo: jsonb('rotulo'),
  // Destilado (mig 635): 'sim' | 'nao' | null. null = ninguém disse, e o produto entra como sempre. 'sim' só entra no estoque com a chave da
  // nota (`common/destilado.ts`). `destiladoEm`: desde quando.
  destilado: text('destilado'),
  destiladoEm: timestamp('destilado_em', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
});

// Custo médio, estoque mínimo e dias de segurança POR LOJA (mig 257). Coluna nula = vale o
// do cadastro (`item_estoque`). O id é md5(item_id || unidade_id) — ver common/custo-loja.ts.
export const itemEstoqueUnidade = pgTable('item_estoque_unidade', {
  id: uuid('id').primaryKey(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  itemId: uuid('item_id')
    .notNull()
    .references(() => itemEstoque.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id').notNull(),
  custoMedio: numeric('custo_medio'),
  estoqueMinimo: numeric('estoque_minimo'),
  diasSeguranca: integer('dias_seguranca'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
});

// Fornecedores de um insumo (N:N — mig 178). item_estoque.fornecedor_id segue como principal.
export const itemFornecedor = pgTable('item_fornecedor', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  itemId: uuid('item_id')
    .notNull()
    .references(() => itemEstoque.id, { onDelete: 'cascade' }),
  fornecedorId: uuid('fornecedor_id')
    .notNull()
    .references(() => fornecedor.id, { onDelete: 'cascade' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// Categoria de insumo (cadastro próprio). Usada p/ filtro/agrupamento no estoque.
export const categoriaItem = pgTable('categoria_item', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  nome: text('nome').notNull(),
  cor: text('cor'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
});

// Conversões personalizadas: 1 <unidadeDe> = <fator> <unidadePara>.
export const itemConversao = pgTable('item_conversao', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  itemId: uuid('item_id')
    .notNull()
    .references(() => itemEstoque.id, { onDelete: 'cascade' }),
  unidadeDe: text('unidade_de').notNull(),
  fator: numeric('fator').notNull(),
  unidadePara: text('unidade_para').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// ----- Contagem de estoque (E2) -----
export const contagemLista = pgTable('contagem_lista', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id').references(() => unidade.id, { onDelete: 'cascade' }),
  nome: text('nome').notNull(),
  recorrencia: text('recorrencia').notNull().default('semanal'), // diaria|semanal|mensal|avulsa
  diaSemana: integer('dia_semana'),
  diaMes: integer('dia_mes'),
  hora: time('hora'),
  delegadoId: uuid('delegado_id').references(() => colaborador.id, { onDelete: 'set null' }),
  enviarKds: boolean('enviar_kds').notNull().default(true),
  enviarDashboard: boolean('enviar_dashboard').notNull().default(true),
  ativo: boolean('ativo').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
});

export const contagemListaItem = pgTable('contagem_lista_item', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  listaId: uuid('lista_id')
    .notNull()
    .references(() => contagemLista.id, { onDelete: 'cascade' }),
  itemId: uuid('item_id')
    .notNull()
    .references(() => itemEstoque.id, { onDelete: 'cascade' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(), // mig 243
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(), // cursor do sync (mig 243)
});

export const contagemExecucao = pgTable('contagem_execucao', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  listaId: uuid('lista_id')
    .notNull()
    .references(() => contagemLista.id, { onDelete: 'cascade' }),
  data: date('data').notNull().default(sql`current_date`),
  status: text('status').notNull().default('aberta'), // aberta|concluida
  delegadoId: uuid('delegado_id').references(() => colaborador.id, { onDelete: 'set null' }),
  criadaPorId: uuid('criada_por_id').references(() => colaborador.id, { onDelete: 'set null' }),
  concluidaEm: timestamp('concluida_em', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(), // cursor do sync (mig 243)
});

export const contagemItem = pgTable('contagem_item', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  execucaoId: uuid('execucao_id')
    .notNull()
    .references(() => contagemExecucao.id, { onDelete: 'cascade' }),
  itemId: uuid('item_id')
    .notNull()
    .references(() => itemEstoque.id, { onDelete: 'cascade' }),
  saldoSistema: numeric('saldo_sistema').notNull().default('0'),
  contado: numeric('contado'),
  // Quanto foi contado de CADA marca do produto (mig 312): {"Marca Alfa": 3, "Marca Beta": 2}.
  // `contado` é a soma e é ele que ajusta o estoque — que continua um só por produto.
  porMarca: jsonb('por_marca').$type<Record<string, number> | null>(),
  // QUANDO este item foi contado (mig 244). O ajuste usa o saldo deste instante, não o
  // da abertura — o inventário roda durante o expediente e item que vende muda no meio.
  contadoEm: timestamp('contado_em', { withTimezone: true }),
  // A leitura guardada que NÃO ajustou e pede recontagem (mig 537, EST-R5-02): o motivo, para o reenvio devolver o mesmo aviso.
  recontarMotivo: text('recontar_motivo'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(), // cursor do sync (mig 243)
  // O saldo ESPERADO no instante da leitura — a base que o fechamento usou (mig 569, EST-R1-92): o histórico compara com ela, não
  // com o saldo da abertura. `null` = linha gravada antes da coluna (o histórico cai no `saldo_sistema`, a régua de antes).
  saldoEsperado: numeric('saldo_esperado'),
});

// ----- Lista de compras (E3) -----
export const compraLista = pgTable('compra_lista', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id').references(() => unidade.id, { onDelete: 'cascade' }),
  nome: text('nome').notNull(),
  fornecedorId: uuid('fornecedor_id').references(() => fornecedor.id, { onDelete: 'set null' }),
  dataRecebimento: date('data_recebimento'),
  // Data de pagamento (mig 247) — definida na criação; a conferência pode sobrescrever.
  vencimento: date('vencimento'),
  delegadoId: uuid('delegado_id').references(() => colaborador.id, { onDelete: 'set null' }),
  enviarKds: boolean('enviar_kds').notNull().default(true),
  enviarDashboard: boolean('enviar_dashboard').notNull().default(true),
  status: text('status').notNull().default('aberta'), // aberta|recebida|cancelada
  recebidaEm: timestamp('recebida_em', { withTimezone: true }),
  // A lista de onde esta nasceu — "gerar lista com o que faltou" (mig 312). Sem FK: sincroniza nos dois sentidos.
  origemListaId: uuid('origem_lista_id'),
  // Quando e por onde (whatsapp | email) a pessoa marcou o pedido como enviado ao fornecedor (mig 313).
  enviadoEm: timestamp('enviado_em', { withTimezone: true }),
  enviadoCanal: text('enviado_canal'),
  notaRef: text('nota_ref'), // número/identificação da nota que veio com a entrega (mig 313)
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
});

export const compraItem = pgTable('compra_item', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  listaId: uuid('lista_id')
    .notNull()
    .references(() => compraLista.id, { onDelete: 'cascade' }),
  itemId: uuid('item_id')
    .notNull()
    .references(() => itemEstoque.id, { onDelete: 'cascade' }),
  quantidade: numeric('quantidade').notNull().default('0'),
  custoUnitario: numeric('custo_unitario'),
  // Conferência do que de fato chegou (mig 246). `qtdRecebida` null = ainda não
  // conferida; antes o estoque entrava sempre pela quantidade PEDIDA.
  qtdRecebida: numeric('qtd_recebida'),
  validade: date('validade'),
  // Escolha explícita de "não tem validade" — diferente de campo em branco.
  validadeIndefinida: boolean('validade_indefinida').notNull().default(false),
  // "Não sei" no recebimento (mig 504): entrou no estoque e a validade espera alguém informar.
  validadePendente: boolean('validade_pendente').notNull().default(false),
  loteCodigo: text('lote_codigo'), // código do lote do fabricante
  marca: text('marca'), // marca escolhida para este item da lista (mig 311); texto como estava na compra
  marcaAlternativa: text('marca_alternativa'), // 2ª opção de marca, se a 1ª faltar (mig 312)
  marcaRecebida: text('marca_recebida'), // a marca que de fato veio, dita na conferência (mig 312)
  // O valor unitário que estava no PEDIDO, guardado quando a conferência informa outro pela nota
  // (mig 313): `custoUnitario` passa a ser o da nota. NULL = o valor não mudou na conferência.
  custoPedido: numeric('custo_pedido'),
  // "De onde veio" (P2 de "Pedidos e recebimento", mig 505): o fornecedor ou o mercado desta linha. NULL = o do pedido.
  fornecedorId: uuid('fornecedor_id'),
  divergencia: text('divergencia').notNull().default('ok'), // common/divergencia.ts
  fotoRef: text('foto_ref'), // a foto do que veio diferente (mig 635)
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(), // mig 243
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(), // cursor do sync (mig 243)
});

export const tipoOcorrencia = pgTable('tipo_ocorrencia', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  nome: text('nome').notNull(),
  sinal: text('sinal').notNull(),
  pontos: integer('pontos').notNull().default(0),
  ativo: boolean('ativo').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
});

export const ocorrencia = pgTable('ocorrencia', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  colaboradorId: uuid('colaborador_id')
    .notNull()
    .references(() => colaborador.id, { onDelete: 'cascade' }),
  tipoId: uuid('tipo_id'),
  autorId: uuid('autor_id'),
  sinal: text('sinal').notNull(),
  pontos: integer('pontos').notNull().default(0),
  gravidade: text('gravidade').notNull().default('leve'),
  descricao: text('descricao'),
  fotoRef: text('foto_ref'),
  setorId: uuid('setor_id'),
  status: text('status').notNull().default('vigente'),
  data: date('data').notNull().default(sql`current_date`),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const movimentoEstoque = pgTable('movimento_estoque', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  itemId: uuid('item_id')
    .notNull()
    .references(() => itemEstoque.id, { onDelete: 'cascade' }),
  // Loja a que o movimento pertence (mig 253) — separação total por loja. Quando o código
  // não passa, o gatilho `trg_movimento_estoque_unidade` resolve pela ORIGEM (comanda,
  // lista, nota, desperdício, contagem, ordem), depois pelo insumo exclusivo, depois pela
  // loja única da empresa. É o gatilho que garante a loja também nos movimentos que o
  // servidor local ainda envia sem ela, até receber o `.zip`.
  unidadeId: uuid('unidade_id'),
  tipo: text('tipo').notNull(),
  quantidade: numeric('quantidade').notNull(),
  custoUnitario: numeric('custo_unitario'),
  motivo: text('motivo'),
  // venda|estorno|desperdicio|producao|compra_item|recebimento_item|contagem_item|saldo_contado|ajuste (planilha)|
  // correcao_nota (migs 510/550)|correcao_estorno e correcao (mig 554: a correção pela tela — `ref_id` = a linha corrigida)
  refTipo: text('ref_tipo'),
  refId: uuid('ref_id'),
  // Correção pela tela (mig 554): a linha ORIGINAL que esta corrige (estorno ou lançamento novo) e quem liberou com a senha.
  corrigeId: uuid('corrige_id'),
  autorizadoPor: uuid('autorizado_por'),
  data: date('data').notNull().default(sql`current_date`),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// Equipamento (device): KDS ou Terminal de Ponto. Base de device-auth (WebSocket),
// do NSR por equipamento (Portaria 671) e dos módulos ativáveis por unidade.
export const equipamento = pgTable('equipamento', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id'),
  tipo: text('tipo').notNull(), // kds | terminal_ponto | servidor_local | impressora
  nome: text('nome').notNull(),
  token: text('token').notNull().unique(),
  mac: text('mac'),
  padrao: boolean('padrao').notNull().default(false),
  ativo: boolean('ativo').notNull().default(true),
  fingerprint: text('fingerprint'), // impressão da máquina do dispositivo (anti-clone, mig 155)
  lastPushSeq: integer('last_push_seq'), // último seq de push aceito (anti-omissão de sync, mig 154)
  lastPushTs: timestamp('last_push_ts', { withTimezone: true }), // maior ts de push visto (anti-rollback de relógio, mig 157)
  escopo: text('escopo').notNull().default('producao'), // KDS: producao | avisos | entrega
  papel: text('papel'), // impressora: producao | cupom (compat; roteamento usa os flags abaixo — mig 167)
  fazCupom: boolean('faz_cupom').notNull().default(false), // imprime a via do cliente (cupom) — mig 167
  // Este terminal (PDV ou totem) emite NFC-e? NULO = segue a loja; FALSE = não emite (mig 288).
  // Só presidente/gerente altera, com auditoria.
  emiteNfce: boolean('emite_nfce'),
  fazProducao: boolean('faz_producao').notNull().default(false), // imprime produção (cozinha/setores) — mig 167
  fazEtiqueta: boolean('faz_etiqueta').notNull().default(false), // imprime etiquetas de validade (RDC 216) — mig 179
  linguagemEtiqueta: text('linguagem_etiqueta').notNull().default('escpos'), // escpos | zpl | epl (etiquetadora) — mig 180
  setorId: uuid('setor_id'), // KDS/impressora vinculado a um setor de produção
  conexao: text('conexao').notNull().default('rede'), // impressora: 'rede' (IP:porta) | 'local' (USB/Windows)
  host: text('host'), // IP da impressora de rede (conexao='rede')
  porta: integer('porta'), // porta ESC/POS (padrão 9100)
  dispositivo: text('dispositivo'), // nome da impressora no Windows (conexao='local')
  // Máquina do agente de impressão dona desta impressora USB (mig 267). Aprendida na 1ª
  // impressão confirmada; a fila só entrega o job USB para ela.
  agenteMaquina: text('agente_maquina'),
  // Estação de impressão que imprime esta impressora (mig 324). NULL = o servidor da loja (ou, sem
  // servidor, o agente de sempre). Sem FK: equipamento sincroniza nos dois sentidos.
  estacaoId: uuid('estacao_id'),
  // Página de código da impressora para sair COM acento (mig 269): cp860 | cp850; null = sem acento.
  codepage: text('codepage'),
  largura: integer('largura').notNull().default(80), // 58 | 80 (mm) — impressora
  setoresAtendidos: jsonb('setores_atendidos').notNull().default('[]'), // [setor_id,...] (impressora)
  vias: integer('vias').notNull().default(1), // nº de vias (impressora) — legado/fallback
  viasCliente: integer('vias_cliente'), // nº de vias do cupom do cliente (mig 168); null = herda `vias`
  viasProducao: integer('vias_producao'), // nº de vias da produção (mig 168); null = herda `vias`
  // Forma da via de produção (mig 335): 'itens' (só os desta impressora) | 'completo' (o pedido inteiro, os desta em destaque).
  formaProducao: text('forma_producao').notNull().default('itens'),
  // Tela de senhas (mig 337): o tamanho das letras DESTA TV, em % — { pronto, preparando, titulos } (60–160; vazio = 100).
  telaTamanhos: jsonb('tela_tamanhos'),
  impressoraPadraoId: uuid('impressora_padrao_id'), // terminal PDV: impressora de cupom amarrada
  // KDS — impressão guiada por etapa (mig 129): o ticket só sai quando o pedido
  // AVANÇA para `imprimeNoStatus` neste KDS, indo para `impressoraDestinoId`.
  imprimeAoAvancar: boolean('imprime_ao_avancar').notNull().default(false),
  imprimeNoStatus: text('imprime_no_status').notNull().default('pronto'),
  impressoraDestinoId: uuid('impressora_destino_id'),
  proximoKdsId: uuid('proximo_kds_id'), // roteamento entre KDS ao avançar (mig 159, Fase E)

  pdvMainId: uuid('pdv_main_id'), // sub-PDV salão (tipo='salao'): caixa principal a que pertence (mig 133)

  // Pareamento do PC (mig 142): código de uso único → segredo do device.
  pareamentoCodigo: text('pareamento_codigo'),
  pareamentoExpiraEm: timestamp('pareamento_expira_em', { withTimezone: true }),
  segredoHash: text('segredo_hash'), // só o hash; o valor sai uma vez para o PC
  pareadoEm: timestamp('pareado_em', { withTimezone: true }),
  ultimoUsoEm: timestamp('ultimo_uso_em', { withTimezone: true }),
  revogadoEm: timestamp('revogado_em', { withTimezone: true }), // PC roubado/trocado

  ultimoPing: timestamp('ultimo_ping', { withTimezone: true }),
  // Credencial de INTEGRAÇÃO (mig 290, ERR-108): o `servidor_local` cujo token é o do GoGeM.
  // Marcado pela própria chamada do GoGeM à nuvem (`X-Integrador: gogem`); é por ele que o aviso
  // de cancelamento e o "Publicar no GoGeM" escolhem o token — nunca "um servidor_local qualquer".
  integrador: text('integrador'),
  integradorVistoEm: timestamp('integrador_visto_em', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const pontoMarcacao = pgTable('ponto_marcacao', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id'),
  equipamentoId: uuid('equipamento_id'),
  colaboradorId: uuid('colaborador_id')
    .notNull()
    .references(() => colaborador.id, { onDelete: 'cascade' }),
  nsr: bigint('nsr', { mode: 'number' }).notNull(),
  tipo: text('tipo').notNull(),
  marcadoEm: timestamp('marcado_em', { withTimezone: true }).notNull().defaultNow(),
  origem: text('origem').notNull().default('web'),
  registradoPorId: uuid('registrado_por_id'),
  hash: text('hash'),
  obs: text('obs'),
  fotoRef: text('foto_ref'),
  consentimentoLgpd: boolean('consentimento_lgpd').notNull().default(false),
  dataExpurgo: date('data_expurgo'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const pontoAjuste = pgTable('ponto_ajuste', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  colaboradorId: uuid('colaborador_id')
    .notNull()
    .references(() => colaborador.id, { onDelete: 'cascade' }),
  data: date('data').notNull(),
  tipo: text('tipo').notNull(), // desconsideracao|abono|atestado|justificativa
  marcacaoId: uuid('marcacao_id'),
  minutos: integer('minutos'),
  justificativa: text('justificativa').notNull(),
  // Ninguém grava mais aqui desde o leitor de documentos (LD-9): a foto do atestado não entra. A coluna fica pelo histórico.
  atestadoRef: text('atestado_ref'),
  autorId: uuid('autor_id'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// Fechamento mensal de ponto (Épico #2 / espelho de ponto — RH). Um registro por
// (tenant, competência = 1º dia do mês fechado). O job mensal detecta pendências
// (batida faltando/incompleta) e materializa aqui; alimenta o alerta em
// Gerenciamento de ponto e o encaminhamento do espelho ao contador. Mig 164.
export const pontoFechamento = pgTable('ponto_fechamento', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  competencia: date('competencia').notNull(), // 1º dia do mês fechado
  status: text('status').notNull().default('pendente'), // pendente|ok|enviado
  totalColaboradores: integer('total_colaboradores').notNull().default(0),
  totalPendencias: integer('total_pendencias').notNull().default(0),
  pendencias: jsonb('pendencias').notNull().default('[]'), // [{colaboradorId,nome,dias:[{data,motivo}]}]
  pdfRef: text('pdf_ref'),
  enviadoEm: timestamp('enviado_em', { withTimezone: true }),
  enviadoContadorId: uuid('enviado_contador_id'),
  enviadoPorId: uuid('enviado_por_id'),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// Título financeiro (a pagar/receber) — obrigação/direito com vencimento.
export const tituloFinanceiro = pgTable('titulo_financeiro', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id'),
  tipo: text('tipo').notNull(), // pagar | receber
  descricao: text('descricao').notNull(),
  categoria: text('categoria'),
  fornecedorId: uuid('fornecedor_id'),
  valor: numeric('valor').notNull().default('0'),
  vencimento: date('vencimento'),
  recorrencia: text('recorrencia').notNull().default('nenhuma'), // nenhuma|semanal|quinzenal|mensal
  status: text('status').notNull().default('aberto'), // aberto|pago|cancelado
  origem: text('origem').notNull().default('manual'), // recebimento|manual|venda
  origemId: uuid('origem_id'),
  fotoRef: text('foto_ref'),
  criadoPorId: uuid('criado_por_id'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(), // cursor do sync (mig 243)
});

// Lançamento de caixa — ledger append-only do dinheiro. Estorno = lançamento inverso.
export const lancamentoCaixa = pgTable('lancamento_caixa', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id'),
  tituloId: uuid('titulo_id'),
  tipo: text('tipo').notNull(), // entrada | saida
  valor: numeric('valor').notNull(),
  data: date('data').notNull().default(sql`current_date`),
  categoria: text('categoria'),
  forma: text('forma'), // dinheiro|pix|cartao|transferencia
  descricao: text('descricao'),
  estornoDe: uuid('estorno_de'),
  sessaoId: uuid('sessao_id'),
  comandaId: uuid('comanda_id'), // venda que originou (p/ estorno no cancelamento)
  criadoPorId: uuid('criado_por_id'),
  conferencia: jsonb('conferencia'), // só no Pix transferido: { viuComprovante, donoConfirmou } (mig 638)
  tipoSangriaId: uuid('tipo_sangria_id'), // só na sangria: o tipo escolhido no caixa (mig 640); a correção de `sangria_correcao` vence
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// Os tipos de sangria da empresa (mig 640): gasto ou guardado, o grupo e se pede o texto. Só a nuvem escreve; desce para a loja.
export const tipoSangria = pgTable('tipo_sangria', {
  id: uuid('id').primaryKey(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  nome: text('nome').notNull(),
  contaComoGasto: boolean('conta_como_gasto').notNull().default(true),
  grupo: text('grupo').notNull().default(''),
  pedeDescricao: boolean('pede_descricao').notNull().default(false),
  ordem: integer('ordem').notNull().default(0),
  ativo: boolean('ativo').notNull().default(true),
  versao: integer('versao').notNull().default(1),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// O tipo dito depois para uma sangria (mig 640): o `id` É o do lançamento do caixa. Só a nuvem escreve; desce para a loja.
export const sangriaCorrecao = pgTable('sangria_correcao', {
  id: uuid('id').primaryKey(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  tipoSangriaId: uuid('tipo_sangria_id').notNull(),
  versao: integer('versao').notNull().default(1),
  porId: uuid('por_id'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// Sessão de caixa (abertura → fechamento cego). Fase J/J5.
export const caixaSessao = pgTable('caixa_sessao', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id'),
  terminalId: uuid('terminal_id'), // terminal de PDV (equipamento tipo='pdv') dono da sessão; null p/ delivery
  origem: text('origem').notNull().default('pdv'), // pdv | delivery (gaveta separada)
  status: text('status').notNull().default('aberta'), // aberta | fechada
  turnoNumero: integer('turno_numero'), // nº do turno (sequencial por dia)
  valorAbertura: numeric('valor_abertura').notNull().default('0'),
  abertaEm: timestamp('aberta_em', { withTimezone: true }).notNull().defaultNow(),
  abertaPorId: uuid('aberta_por_id'),
  valorInformado: numeric('valor_informado'),
  valorEsperado: numeric('valor_esperado'),
  diferenca: numeric('diferenca'),
  valoresInformados: jsonb('valores_informados'), // contado por forma {dinheiro,cartao,pix,...}
  esperadoPorForma: jsonb('esperado_por_forma'),
  diferencaPorForma: jsonb('diferenca_por_forma'),
  fechadaEm: timestamp('fechada_em', { withTimezone: true }),
  fechadaPorId: uuid('fechada_por_id'),
  obs: text('obs'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(), // sync v2 (LWW)
});

export const formaPagamento = pgTable('forma_pagamento', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  nome: text('nome').notNull(),
  tipo: text('tipo').notNull().default('outro'), // dinheiro|pix|credito|debito|vr|outro
  ativo: boolean('ativo').notNull().default(true),
  ordem: integer('ordem').notNull().default(0),
  cardapio: boolean('cardapio').notNull().default(false), // aparece no cardápio digital
  tiposPedido: jsonb('tipos_pedido').notNull().default('["delivery","retirada","balcao"]'),
  taxaExtra: numeric('taxa_extra'), // taxa extra R$ (null = não informado)
  obs: text('obs'),
  bandeiras: jsonb('bandeiras').notNull().default('[]'), // bandeiras de cartão aceitas
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const comandaPagamento = pgTable('comanda_pagamento', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  comandaId: uuid('comanda_id')
    .notNull()
    .references(() => comanda.id, { onDelete: 'cascade' }),
  forma: text('forma').notNull(),
  formaPagamentoId: uuid('forma_pagamento_id'),
  valor: numeric('valor').notNull().default('0'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const fornecedor = pgTable('fornecedor', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  nome: text('nome').notNull(),
  cnpj: text('cnpj'),
  contato: text('contato'),
  telefone: text('telefone'),
  email: text('email'),
  obs: text('obs'),
  leadTimeDias: integer('lead_time_dias').notNull().default(2),
  prazoPagamentoDias: integer('prazo_pagamento_dias').notNull().default(28),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
});

// Snapshot de estoque (fechamento) — CMV real O(1). Ver logica-negocio §1.3.
export const estoqueSnapshot = pgTable('estoque_snapshot', {
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id'),
  itemId: uuid('item_id')
    .notNull()
    .references(() => itemEstoque.id, { onDelete: 'cascade' }),
  data: date('data').notNull(),
  saldo: numeric('saldo').notNull().default('0'),
  custoMedio: numeric('custo_medio').notNull().default('0'),
});

// Feriados por tenant/unidade (jornada §3).
export const feriado = pgTable('feriado', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id'),
  data: date('data').notNull(),
  nome: text('nome').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const recebimento = pgTable('recebimento', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id'),
  fornecedorId: uuid('fornecedor_id'),
  data: date('data').notNull().default(sql`current_date`),
  vencimento: date('vencimento'),
  notaRef: text('nota_ref'),
  notaFotoRef: text('nota_foto_ref'),
  status: text('status').notNull().default('aberto'),
  obs: text('obs'),
  conferidoEm: timestamp('conferido_em', { withTimezone: true }),
  conferidoPorId: uuid('conferido_por_id'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
});

export const recebimentoItem = pgTable('recebimento_item', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  recebimentoId: uuid('recebimento_id')
    .notNull()
    .references(() => recebimento.id, { onDelete: 'cascade' }),
  itemId: uuid('item_id')
    .notNull()
    .references(() => itemEstoque.id),
  qtdEsperada: numeric('qtd_esperada').notNull().default('0'),
  qtdRecebida: numeric('qtd_recebida').notNull().default('0'),
  custoUnitario: numeric('custo_unitario'),
  divergencia: text('divergencia').notNull().default('ok'),
  validade: date('validade'),
  // A escolha da validade na nota avulsa (mig 530, EST-R3-01): "sem validade" e "não sei" (a validade fica pendente no lote).
  validadeIndefinida: boolean('validade_indefinida').notNull().default(false),
  validadePendente: boolean('validade_pendente').notNull().default(false),
  fotoRef: text('foto_ref'),
  obs: text('obs'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(), // cursor do sync (mig 243)
});

export const lote = pgTable('lote', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  itemId: uuid('item_id')
    .notNull()
    .references(() => itemEstoque.id, { onDelete: 'cascade' }),
  recebimentoId: uuid('recebimento_id'),
  // Identidade e escopo do lote (mig 246). Sem `codigo` não dá para separar
  // mercadoria numa troca/recall sem abrir embalagem, que é a razão do lote existir.
  compraItemId: uuid('compra_item_id'),
  codigo: text('codigo'),
  fornecedorId: uuid('fornecedor_id'),
  unidadeId: uuid('unidade_id'),
  validadeIndefinida: boolean('validade_indefinida').notNull().default(false),
  validadePendente: boolean('validade_pendente').notNull().default(false), // "não sei" no recebimento (mig 504)
  validade: date('validade'),
  quantidade: numeric('quantidade').notNull().default('0'),
  custoUnitario: numeric('custo_unitario'),
  entrada: date('entrada').notNull().default(sql`current_date`),
  esgotado: boolean('esgotado').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
});

// De qual LOTE saiu cada baixa (mig 248). APPEND-ONLY: o saldo do lote é
// `lote.quantidade` (o que entrou, imutável) menos a soma daqui. Positivo = consumiu,
// negativo = devolveu (estorno). Um saldo mutável em `lote` perderia baixa concorrente
// no LWW do sync — mesma razão pela qual o saldo do estoque é a soma do ledger.
export const movimentoLote = pgTable('movimento_lote', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  movimentoId: uuid('movimento_id').notNull(),
  loteId: uuid('lote_id').notNull(),
  quantidade: numeric('quantidade').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const fichaTecnica = pgTable('ficha_tecnica', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id'),
  setorId: uuid('setor_id'),
  popId: uuid('pop_id'),
  nome: text('nome').notNull(),
  categoria: text('categoria').notNull().default('base'),
  rendimento: numeric('rendimento').notNull().default('1'),
  rendimentoUnidade: text('rendimento_unidade'),
  porcaoTamanho: numeric('porcao_tamanho'), // rende N porções = rendimento / porcaoTamanho (mig 130)
  porcaoUnidade: text('porcao_unidade'),
  validade: text('validade'),
  validadeDias: integer('validade_dias'), // etiqueta: shelf-life do manipulado (mig 136)
  validadeAbertoDias: integer('validade_aberto_dias'), // etiqueta: validade após aberto (mig 136)
  precoVenda: numeric('preco_venda'),
  metaCmv: numeric('meta_cmv').notNull().default('31.5'),
  // Margem de perda em % (mig 318), somada ao custo INTEIRO da ficha (balcão e delivery). Vazio = sem
  // margem. Só custo: a baixa de estoque não muda (a perda na quantidade é o fator de correção).
  margemPerda: numeric('margem_perda'),
  // Conversões do RENDIMENTO (mig 319): [{ unidadeDe: 'saco', fator: 1.5, unidadePara: 'kg' }]. A linha de
  // outra ficha que usa esta como sub-receita é gravada na unidade do rendimento (`fichas.service`).
  conversoes: jsonb('conversoes').$type<{ unidadeDe: string; fator: number; unidadePara: string }[]>().notNull().default([]),
  // O tipo da comida e o prazo do fabricante, para conferir o prazo da etiqueta (mig 628; `etiqueta-validade/prazo-da-etiqueta.ts`).
  etiqueta: jsonb('etiqueta'),
  ativo: boolean('ativo').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
});

export const fichaIngrediente = pgTable('ficha_ingrediente', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  fichaId: uuid('ficha_id')
    .notNull()
    .references(() => fichaTecnica.id, { onDelete: 'cascade' }),
  itemId: uuid('item_id'),
  subFichaId: uuid('sub_ficha_id'), // ingrediente = outra ficha (sub-receita)
  insumoNome: text('insumo_nome').notNull(),
  quantidade: numeric('quantidade').notNull().default('0'),
  unidade: text('unidade'),
  fatorCorrecao: numeric('fator_correcao').notNull().default('1'),
  custoUnitario: numeric('custo_unitario').notNull().default('0'),
  // Linha só contabilizada em pedido EXTERNO (delivery): embalagens etc. (mig 147).
  somenteDelivery: boolean('somente_delivery').notNull().default(false),
  // Linha só contabilizada na venda de BALCÃO, mesa e totem: a embalagem do balcão (mig 317).
  // Nunca junto com `somenteDelivery` — a regra de quem entra em qual venda: `common/embalagem-da-ficha.ts`.
  somenteBalcao: boolean('somente_balcao').notNull().default(false),
  ordem: integer('ordem').notNull().default(0),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  // Cursor do sync + exclusão que PROPAGA para o edge (mig 242). A ficha é salva por
  // "apaga tudo e reinsere": sem deleted_at o edge ficaria com os ingredientes antigos
  // para sempre e baixaria insumo a mais.
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
});

// ===== Ordem de produção (mig 130) — pedido de produção interna a partir de ficha.
// O PLANO; a execução (baixa insumos + entrada do produzido) é o `produzir()`,
// disparado na conclusão com a quantidade REAL.
export const ordemProducao = pgTable('ordem_producao', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id'),
  fichaId: uuid('ficha_id')
    .notNull()
    .references(() => fichaTecnica.id, { onDelete: 'cascade' }),
  itemSaidaId: uuid('item_saida_id'),
  quantidadePlanejada: numeric('quantidade_planejada').notNull().default('1'),
  quantidadeProduzida: numeric('quantidade_produzida'),
  unidade: text('unidade').notNull().default('un'),
  dataProducao: date('data_producao').notNull(),
  horaInicio: time('hora_inicio'),
  horaFim: time('hora_fim'),
  setorId: uuid('setor_id'),
  funcaoId: uuid('funcao_id'),
  colaboradorId: uuid('colaborador_id'),
  // planejada | liberada | em_producao | concluida_total | concluida_parcial
  // | nao_concluida | aguardando_lancamento | pendencia_critica | cancelada
  status: text('status').notNull().default('planejada'),
  iniciadaEm: timestamp('iniciada_em', { withTimezone: true }),
  concluidaEm: timestamp('concluida_em', { withTimezone: true }),
  concluidaPorId: uuid('concluida_por_id'), // assinatura digital (PIN)
  motivo: text('motivo'),
  obs: text('obs'),
  refId: uuid('ref_id'), // idempotência do produzir()
  // Encomenda de atacado (mig 185): amarra a ordem à venda que a originou.
  comandaId: uuid('comanda_id'),
  origem: text('origem'), // ex.: 'encomenda_atacado'
  dataEntrega: date('data_entrega'), // data combinada de entrega/retirada
  canais: jsonb('canais').notNull().default('[]'), // ["app","kds","linha_tempo","impressao"]
  kdsEquipamentoId: uuid('kds_equipamento_id'),
  impressoraId: uuid('impressora_id'),
  tarefaInstanciaId: uuid('tarefa_instancia_id'),
  tarefaDefId: uuid('tarefa_def_id'), // recorrência (mig 130, fase 3)
  criadoPorId: uuid('criado_por_id'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
});

// ===== Catálogo de produtos (Fase J) — o que se vende no PDV =====
export const categoriaProduto = pgTable('categoria_produto', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  nome: text('nome').notNull(),
  parentId: uuid('parent_id'), // null = categoria; preenchido = subcategoria
  ordem: integer('ordem').notNull().default(0),
  ativo: boolean('ativo').notNull().default(true),
  imagemRef: text('imagem_ref'), // foto da categoria (Fase 1 catálogo)
  descricao: text('descricao'),
  // Janelas de disponibilidade [{ dias:[0..6], inicio:'HH:MM', fim:'HH:MM' }]; vazio = sempre.
  disponibilidade: jsonb('disponibilidade').notNull().default('[]'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(), // LWW no sync bidirecional (P3)
  deletedAt: timestamp('deleted_at', { withTimezone: true }), // soft-delete p/ sync (P3)
});

export const produto = pgTable('produto', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id'),
  codigo: text('codigo'), // SKU / índice p/ integrações
  nome: text('nome').notNull(),
  descricao: text('descricao'),
  categoriaId: uuid('categoria_id'),
  fichaId: uuid('ficha_id'), // baixa por explosão (null = sem baixa)
  // Item de estoque de revenda (industrializado): fonte de custo (custo médio) e
  // baixa direta na venda. null = não é revenda vinculada (mig 148).
  itemId: uuid('item_id'),
  // Unidade escolhida na ligação (mig 309): null = a do estoque. `itemFator` = quanto da unidade
  // do ESTOQUE sai a cada unidade vendida (fardo de 12 vendido por unidade → 1/12).
  itemUnidade: text('item_unidade'),
  itemFator: numeric('item_fator').notNull().default('1'),
  tipo: text('tipo').notNull().default('simples'), // simples | variavel | combo
  unidadeMedida: text('unidade_medida').notNull().default('un'),
  // O "Preço no balcão" (mig 609, P-1): PDV, comanda e mesa, QR da mesa, garçom e totem.
  precoVenda: numeric('preco_venda').notNull().default('0'),
  // O "Preço no cardápio digital" (mig 609, P-2/P-3): o cardápio digital (sem mesa), o atendente do WhatsApp e a entrega lançada à
  // mão. null = o mesmo do balcão. Regra em `common/preco-do-canal.ts`.
  precoCardapio: numeric('preco_cardapio', { precision: 12, scale: 2 }),
  // Fonte de custo (prioridade): preco_custo (override) → ficha → item de estoque.
  precoCusto: numeric('preco_custo'), // null = usa custo da ficha / custo médio
  controlaEstoque: boolean('controla_estoque').notNull().default(true),
  validadeDias: integer('validade_dias'),
  // Etiquetas de validade (mig 136) — fonte do rótulo RDC 216
  controlaValidade: boolean('controla_validade').notNull().default(false),
  validadeFechadoDias: integer('validade_fechado_dias'), // shelf-life fechado
  validadeAbertoDias: integer('validade_aberto_dias'), // validade após aberto (≤30)
  vaiParaProducao: boolean('vai_para_producao').notNull().default(true),
  setorProducaoId: uuid('setor_producao_id'), // roteamento KDS (fallback do setor)
  tempoPreparoMin: integer('tempo_preparo_min'), // p/ cores do KDS
  // Loja / cardápio (Fase L1)
  precoPromocional: numeric('preco_promocional'),
  selos: jsonb('selos').notNull().default('[]'),
  // Ajuste à mão dos alérgenos (mig 454, A3): só soma ao que vem da ficha; no produto sem ficha é a marcação. null = sem ajuste.
  alergenosAjuste: jsonb('alergenos_ajuste'),
  // Contém álcool, no próprio produto (mig 628): sem ficha, é a resposta dele; com ficha, só o 'sim' soma. null = NINGUÉM DISSE, e
  // nunca "sem álcool". Quem precisa da resposta do prato lê `lerAlergenosDoCardapio` (a ficha entra na conta), não esta coluna.
  alcool: text('alcool'),
  // É bebida alcoólica (mig 666), a resposta da pessoa: true = é; false = não é, inclusive a comida com álcool; null = NINGUÉM DISSE.
  // Quem decide lê `lerBebidas` (`cardapio/bebida-do-cardapio.ts`), que soma a marca do prato inteiro; nunca esta coluna sozinha.
  bebidaAlcoolica: boolean('bebida_alcoolica'),
  // Cru ou mal passado (mig 628): leva o asterisco e a frase no pé do cardápio. null = ninguém disse.
  cru: boolean('cru'),
  // O tipo da comida e o prazo do fabricante, para conferir o prazo da etiqueta (mig 628; `etiqueta-validade/prazo-da-etiqueta.ts`).
  etiqueta: jsonb('etiqueta'),
  // Canais de integração (delivery) em que o produto está pausado/oculto (mig 150).
  // Ex.: ['ifood','99food']. Vazio = disponível em todos os canais ativos.
  canaisPausados: jsonb('canais_pausados').notNull().default('[]'),
  // iFood pelo Orzuni (mig 369): o preço NO iFood (null = o Regem não mexe no preço de lá) e se o
  // produto está no cardápio do iFood. Só gravados com o direito `ifood_pelo_orzuni` ligado.
  precoIfood: numeric('preco_ifood', { precision: 12, scale: 2 }),
  noIfood: boolean('no_ifood').notNull().default(false),
  // A 99 (mig 401): o preço NA 99 (null = o Regem não mexe no preço de lá) e se o produto está no
  // cardápio da 99. Só gravados com o direito `precos_na_99` ligado.
  preco99: numeric('preco_99', { precision: 12, scale: 2 }),
  na99: boolean('na_99').notNull().default(false),
  disponivelCardapio: boolean('disponivel_cardapio').notNull().default(true),
  pausadoEstoque: boolean('pausado_estoque').notNull().default(false), // auto-pausa por estoque
  pausaMotivo: text('pausa_motivo'), // motivo do "esgotado" (aparece no aviso geral)
  permiteNegativo: boolean('permite_negativo').notNull().default(false), // reativado sem estoque (contagem negativa)
  disponivelBalcao: boolean('disponivel_balcao').notNull().default(true), // canal PDV
  destaque: boolean('destaque').notNull().default(false), // upsell "peça também"
  atacadoAtivo: boolean('atacado_ativo').notNull().default(false), // liga faixas de atacado (mig 184)
  vendaMultiplo: integer('venda_multiplo'),
  duracaoMin: integer('duracao_min'),
  gtin: text('gtin'),
  cstPis: text('cst_pis'),
  aliqPis: numeric('aliq_pis'),
  cstCofins: text('cst_cofins'),
  aliqCofins: numeric('aliq_cofins'),
  // Fiscais (Fase G) — Simples usa csosn; Normal usa cstIcms.
  ncm: text('ncm'),
  cfop: text('cfop'),
  cest: text('cest'),
  origem: text('origem').default('0'),
  csosn: text('csosn').default('102'),
  cstIcms: text('cst_icms'),
  unidadeTrib: text('unidade_trib'),
  aliqIcms: numeric('aliq_icms'),
  // IBS/CBS (mig 601): a classificação escolhida pela loja (cClassTrib, 6 dígitos). null = a sugestão pela família
  // (`fiscal/ibscbs-simples.ts`).
  ibscbsCClassTrib: text('ibscbs_cclass_trib'),
  imagemRef: text('imagem_ref'),
  ativo: boolean('ativo').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
});

// Pausa por falta de estoque POR LOJA (mig 260). Uma linha por (produto, loja); id =
// md5(produto_id || unidade_id). `produto.pausado_estoque` = pausado em TODAS as lojas.
export const produtoPausaEstoque = pgTable('produto_pausa_estoque', {
  id: uuid('id').primaryKey(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  produtoId: uuid('produto_id')
    .notNull()
    .references(() => produto.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id').notNull(),
  pausado: boolean('pausado').notNull().default(false),
  motivo: text('motivo'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
});

// "Peça também": sugestões vinculadas ao produto (cadastro). Prioridade sobre a
// sugestão automática (mais vendidos) no cardápio público.
export const produtoSugestao = pgTable('produto_sugestao', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  produtoId: uuid('produto_id')
    .notNull()
    .references(() => produto.id, { onDelete: 'cascade' }),
  sugeridoId: uuid('sugerido_id')
    .notNull()
    .references(() => produto.id, { onDelete: 'cascade' }),
  ordem: integer('ordem').notNull().default(0),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// "Também aparece em" (mig 610): as OUTRAS categorias em que o produto aparece — a principal continua em
// `produto.categoria_id`. O mesmo produto (código, preço, estoque, pausa); id pela chave (`idCategoriaExtra`), sincroniza nos
// dois sentidos, tirar = `deletedAt`. Regras em `modules/produto/categorias-extras.ts`.
export const produtoCategoriaExtra = pgTable('produto_categoria_extra', {
  id: uuid('id').primaryKey(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  produtoId: uuid('produto_id')
    .notNull()
    .references(() => produto.id, { onDelete: 'cascade' }),
  categoriaId: uuid('categoria_id')
    .notNull()
    .references(() => categoriaProduto.id, { onDelete: 'cascade' }),
  ordem: integer('ordem').notNull().default(0),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
});

export const produtoVariacao = pgTable('produto_variacao', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  produtoId: uuid('produto_id')
    .notNull()
    .references(() => produto.id, { onDelete: 'cascade' }),
  nome: text('nome').notNull(),
  codigo: text('codigo'),
  precoVenda: numeric('preco_venda').notNull().default('0'), // o preço da variação no balcão
  // O preço da variação no cardápio digital (mig 609). null = o do balcão da variação (`common/preco-do-canal.ts`).
  precoCardapio: numeric('preco_cardapio', { precision: 12, scale: 2 }),
  fatorFicha: numeric('fator_ficha').notNull().default('1'),
  atributos: jsonb('atributos').notNull().default('{}'), // grade: {tamanho, cor} (L4)
  ativo: boolean('ativo').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(), // cursor do sync (mig 242)
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
});

export const produtoComboItem = pgTable('produto_combo_item', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  comboProdutoId: uuid('combo_produto_id')
    .notNull()
    .references(() => produto.id, { onDelete: 'cascade' }),
  componenteProdutoId: uuid('componente_produto_id')
    .notNull()
    .references(() => produto.id, { onDelete: 'cascade' }),
  quantidade: numeric('quantidade').notNull().default('1'),
  // A tabela não tinha timestamp NENHUM — sem cursor não há como sincronizar (mig 242).
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
});

// ===== Vendas & comandas (Fase J) =====
// Mesa (Fase F2) — agrupa comandas; dono = colaborador/PDV que abriu.
export const mesa = pgTable('mesa', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id'),
  numero: text('numero').notNull(),
  nome: text('nome'),
  status: text('status').notNull().default('aberta'), // aberta | fechada
  modo: text('modo').notNull().default('mesa'), // mesa (1 comanda) | comandas (por cliente)
  donoId: uuid('dono_id'), // PDV/colaborador que abriu (roteia o garçom)
  equipamentoId: uuid('equipamento_id'), // ponto de salão (sub-PDV) que abriu a mesa (mig 133)
  abertaEm: timestamp('aberta_em', { withTimezone: true }).notNull().defaultNow(),
  abertaPorId: uuid('aberta_por_id'),
  fechadaEm: timestamp('fechada_em', { withTimezone: true }),
  fechadaPorId: uuid('fechada_por_id'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const comanda = pgTable('comanda', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id'),
  mesa: text('mesa'),
  senha: integer('senha'), // senha sequencial central (Fase F4) — via do cliente
  senhaPrefixo: text('senha_prefixo'), // origem da senha (mig 275): B balcão, D delivery
  mesaId: uuid('mesa_id'), // agrupador (Fase F2) — comanda pertence a uma mesa
  identificador: text('identificador'), // cliente/pulseira/nº da comanda na mesa
  cliente: text('cliente'),
  status: text('status').notNull().default('aberta'), // aberta|fechada|cancelada
  idempotencyKey: text('idempotency_key'), // dedup de venda balcão (offline-first)
  cpf: text('cpf'), // CPF na nota (venda de totem/externa — L-VEN-1)
  consumo: text('consumo'), // 'local' (comer aqui) | 'viagem' — totem/externa (mig 151)
  taxaServicoPct: numeric('taxa_servico_pct').notNull().default('0'),
  abertaEm: timestamp('aberta_em', { withTimezone: true }).notNull().defaultNow(),
  fechadaEm: timestamp('fechada_em', { withTimezone: true }),
  abertaPorId: uuid('aberta_por_id'),
  obs: text('obs'),
  total: numeric('total'), // snapshot do total (cupom)
  forma: text('forma'), // forma de pagamento (cupom)
  origemEquipamentoId: uuid('origem_equipamento_id'), // ponto de salão que abriu (cabeçalho cozinha, mig 133)
  canceladaEm: timestamp('cancelada_em', { withTimezone: true }),
  canceladaPorId: uuid('cancelada_por_id'),
  motivoCancelamento: text('motivo_cancelamento'),
  estoqueReaproveitado: boolean('estoque_reaproveitado'), // cancelamento: null=n/a, true=reaproveitado, false=perda (mig 128)
  // O pedido de cancelamento em aberto (mig 626): quem não cancela sozinho pede, um gestor autoriza ou recusa.
  cancelamentoPedidoEm: timestamp('cancelamento_pedido_em', { withTimezone: true }),
  cancelamentoPedidoPorId: uuid('cancelamento_pedido_por_id'),
  cancelamentoPedidoMotivo: text('cancelamento_pedido_motivo'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(), // sync v2 (LWW)
});

export const comandaItem = pgTable('comanda_item', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  comandaId: uuid('comanda_id')
    .notNull()
    .references(() => comanda.id, { onDelete: 'cascade' }),
  produtoId: uuid('produto_id'),
  variacaoId: uuid('variacao_id'),
  fichaId: uuid('ficha_id'),
  descricao: text('descricao').notNull(),
  quantidade: numeric('quantidade').notNull().default('1'),
  precoUnitario: numeric('preco_unitario').notNull().default('0'),
  observacao: text('observacao'), // obs por item (Fase F4): "sem sal", "bem passado"
  origemEquipamentoId: uuid('origem_equipamento_id'), // ponto de salão que lançou (cabeçalho cozinha, mig 133)
  criadoPorId: uuid('criado_por_id'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(), // LWW sync (mig 121; gatilho mig 095)
});

export const guia = pgTable('guia', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id'),
  setorId: uuid('setor_id'),
  funcaoId: uuid('funcao_id'),
  codigo: text('codigo'),
  titulo: text('titulo').notNull(),
  descricao: text('descricao'), // objetivo
  alcance: text('alcance'),
  responsavelExecuta: text('responsavel_executa'),
  responsavelSupervisiona: text('responsavel_supervisiona'),
  materiais: text('materiais'),
  revisaoMeses: integer('revisao_meses').default(12),
  logoRef: text('logo_ref'),
  formato: text('formato').notNull().default('listado'), // listado | ilustrado
  estiloIlustracao: text('estilo_ilustracao'), // profissional, dinamico, …
  ramo: text('ramo'),
  frequencia: text('frequencia').notNull().default('diaria'),
  estado: text('estado').notNull().default('rascunho'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
});

export const guiaPasso = pgTable('guia_passo', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  guiaId: uuid('guia_id')
    .notNull()
    .references(() => guia.id, { onDelete: 'cascade' }),
  ordem: integer('ordem').notNull().default(0),
  descricao: text('descricao').notNull(),
  mediaRef: text('media_ref'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// audit_log: criada na 002 e estendida na 010 (actor_perfil, tipo, origem). Append-only.
export const auditLog = pgTable('audit_log', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id'),
  actorTipo: text('actor_tipo').notNull().default('usuario'),
  actorId: uuid('actor_id'),
  actorPerfil: text('actor_perfil'),
  tipo: text('tipo'),
  acao: text('acao').notNull(),
  entidadeTipo: text('entidade_tipo'),
  entidadeId: uuid('entidade_id'),
  detalhe: jsonb('detalhe'),
  origem: text('origem').notNull().default('web'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  // Cadeia à prova de adulteração (mig 153): seq monotônico por tenant + hash
  // encadeado (hash = sha256(prev_hash | registro canônico)). Remover/alterar um
  // registro quebra a cadeia — detectável por `verificarCadeia`.
  seq: integer('seq'),
  prevHash: text('prev_hash'),
  hash: text('hash'),
  // Quem escreveu (mig 586): 'nuvem' ou 'loja-<id da instalação>'. O seq conta dentro da corrente; nula = linha de antes.
  cadeia: text('cadeia'),
});

// ── Mural & Clima (migration 026) ────────────────────────────────────────────
export const comunicado = pgTable('comunicado', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id'),
  setorId: uuid('setor_id'),
  autorColaboradorId: uuid('autor_colaborador_id').references(() => colaborador.id),
  titulo: text('titulo').notNull(),
  corpo: text('corpo'),
  audiencia: text('audiencia').notNull().default('loja'), // 'loja' | 'setor'
  fixado: boolean('fixado').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
});

export const comunicadoLeitura = pgTable(
  'comunicado_leitura',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => empresa.id, { onDelete: 'cascade' }),
    comunicadoId: uuid('comunicado_id')
      .notNull()
      .references(() => comunicado.id, { onDelete: 'cascade' }),
    colaboradorId: uuid('colaborador_id')
      .notNull()
      .references(() => colaborador.id, { onDelete: 'cascade' }),
    lidoEm: timestamp('lido_em', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({ uqLeitura: unique().on(t.comunicadoId, t.colaboradorId) }),
);

export const climaPesquisa = pgTable('clima_pesquisa', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id'),
  titulo: text('titulo').notNull(),
  aberta: boolean('aberta').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
});

// Resposta ANÔNIMA: sem colaborador_id de propósito (LGPD).
export const climaResposta = pgTable('clima_resposta', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  pesquisaId: uuid('pesquisa_id')
    .notNull()
    .references(() => climaPesquisa.id, { onDelete: 'cascade' }),
  humor: integer('humor').notNull(), // 1..5
  comentario: text('comentario'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// Participação: só marca QUE respondeu (contagem + trava voto duplo), sem tocar no conteúdo.
export const climaParticipacao = pgTable(
  'clima_participacao',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => empresa.id, { onDelete: 'cascade' }),
    pesquisaId: uuid('pesquisa_id')
      .notNull()
      .references(() => climaPesquisa.id, { onDelete: 'cascade' }),
    colaboradorId: uuid('colaborador_id')
      .notNull()
      .references(() => colaborador.id, { onDelete: 'cascade' }),
    respondeuEm: timestamp('respondeu_em', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({ uqParticipacao: unique().on(t.pesquisaId, t.colaboradorId) }),
);

// ── Bot de Suporte (migration 027) ───────────────────────────────────────────
export const botRegra = pgTable('bot_regra', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id'),
  tipo: text('tipo').notNull(),
  gatilhos: text('gatilhos').notNull(), // palavras-chave separadas por vírgula
  resposta: text('resposta').notNull(),
  escala: text('escala').notNull().default('nunca'), // nunca|sempre|condicional
  escalaCondicao: text('escala_condicao'),
  ativa: boolean('ativa').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
});

export const alertaEstoque = pgTable('alerta_estoque', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id'),
  tipo: text('tipo').notNull(), // ponto_pedido | validade
  titulo: text('titulo').notNull(),
  detalhe: text('detalhe'),
  prioridade: text('prioridade').notNull().default('alta'), // alta | danger
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
  resolvidoEm: timestamp('resolvido_em', { withTimezone: true }),
  resolvidoPor: uuid('resolvido_por'),
});

export const botAtendimento = pgTable('bot_atendimento', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  colaboradorId: uuid('colaborador_id').references(() => colaborador.id),
  pergunta: text('pergunta').notNull(),
  regraId: uuid('regra_id').references(() => botRegra.id, { onDelete: 'set null' }),
  escalado: boolean('escalado').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// ── Opção reutilizável do catálogo (Fase 2, migration 114) ────────────────────
// tipo: simples (produto simples) | ficha (preparado c/ ficha) | insumo (comprado pronto).
export const opcao = pgTable('opcao', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  nome: text('nome').notNull(),
  codigoPdv: text('codigo_pdv'),
  // Preço do complemento NO iFood (mig 369): um por opção = por código PDV. null = o Regem não mexe.
  precoIfood: numeric('preco_ifood', { precision: 12, scale: 2 }),
  // A 99 (mig 401, fase F3 da Gestão do catálogo): o preço do complemento NA 99 e a pausa por canal
  // ('ifood', '99food'), como `produto.canais_pausados`. Ninguém grava nelas antes da F3.
  preco99: numeric('preco_99', { precision: 12, scale: 2 }),
  canaisPausados: jsonb('canais_pausados').notNull().default('[]'),
  descricao: text('descricao'),
  imagemRef: text('imagem_ref'),
  tipo: text('tipo').notNull().default('simples'), // simples | ficha | insumo
  precoCusto: numeric('preco_custo').notNull().default('0'),
  controlaEstoque: boolean('controla_estoque').notNull().default(false),
  fichaId: uuid('ficha_id'),
  itemId: uuid('item_id'),
  // Unidade escolhida na ligação com o insumo (mig 309): null = a do estoque. A quantidade que
  // sai do estoque vai para `complemento_opcao.quantidade` na materialização.
  itemUnidade: text('item_unidade'),
  produtoRefId: uuid('produto_ref_id'),
  padraoMarcada: boolean('padrao_marcada').notNull().default(false), // pré-selecionada (ex.: Talheres? Sim) — mig 126
  ativo: boolean('ativo').notNull().default(true), // invisível = false
  esgotado: boolean('esgotado').notNull().default(false), // pausa/esgotado
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }), // soft-delete p/ sync (P3)
});

// ── Complemento reutilizável (etapa) do catálogo (Fase 3, migration 115) ──────
export const complemento = pgTable('complemento', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  nome: text('nome').notNull(),
  regra: text('regra').notNull().default('uma'), // uma | varias_sem_repeticao | varias_com_repeticao
  obrigatorio: boolean('obrigatorio').notNull().default(false),
  min: integer('min').notNull().default(0),
  max: integer('max'),
  canais: jsonb('canais').notNull().default('["delivery","balcao","mesa_publico","mesa_interno"]'),
  ativo: boolean('ativo').notNull().default(true),
  imprimeEtiqueta: boolean('imprime_etiqueta').notNull().default(false), // gera etiqueta do item (mig 168, Fase 5)
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }), // soft-delete p/ sync (P3)
});

export const complementoItem = pgTable('complemento_item', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  complementoId: uuid('complemento_id').notNull(),
  opcaoId: uuid('opcao_id').notNull(),
  preco: numeric('preco').notNull().default('0'),
  padraoMarcada: boolean('padrao_marcada').notNull().default(false), // pré-selecionada — mig 126
  ordem: integer('ordem').notNull().default(0),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(), // LWW sync (P3)
  deletedAt: timestamp('deleted_at', { withTimezone: true }), // soft-delete p/ sync (P3)
});

// Produto ↔ complemento reutilizável (etapas do produto), materializado no motor. (Fase 4)
export const produtoComplemento = pgTable('produto_complemento', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  produtoId: uuid('produto_id').notNull(),
  complementoId: uuid('complemento_id').notNull(),
  ordem: integer('ordem').notNull().default(0),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(), // LWW sync (P3)
  deletedAt: timestamp('deleted_at', { withTimezone: true }), // soft-delete p/ sync (P3)
});

// ── Complementos de produto (opcionais/adicionais) — migration 032 ────────────
export const complementoGrupo = pgTable('complemento_grupo', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  produtoId: uuid('produto_id').notNull(),
  nome: text('nome').notNull(),
  tipo: text('tipo').notNull(), // remover | adicionar
  min: integer('min').notNull().default(0),
  max: integer('max'),
  obrigatorio: boolean('obrigatorio').notNull().default(false),
  ordem: integer('ordem').notNull().default(0),
  origemComplementoId: uuid('origem_complemento_id'), // materializado do complemento reutilizável (Fase 4)
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(), // LWW/push sync (P3)
  deletedAt: timestamp('deleted_at', { withTimezone: true }), // soft-delete p/ sync ao edge (P2)
});

export const complementoOpcao = pgTable('complemento_opcao', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  grupoId: uuid('grupo_id').notNull(),
  nome: text('nome').notNull(),
  precoDelta: numeric('preco_delta').notNull().default('0'),
  produtoRefId: uuid('produto_ref_id'), // 'escolha': opção que é um produto (ex.: bebida)
  fichaIngredienteId: uuid('ficha_ingrediente_id'), // 'remover': ingrediente a NÃO baixar
  itemId: uuid('item_id'), // 'adicionar': item de estoque a baixar
  quantidade: numeric('quantidade').notNull().default('1'),
  // mig 126 — discriminador no MOTOR: sem codigo_pdv => informativa (nota, sem estoque/preço).
  codigoPdv: text('codigo_pdv'),
  controlaEstoque: boolean('controla_estoque').notNull().default(false),
  padraoMarcada: boolean('padrao_marcada').notNull().default(false),
  ordem: integer('ordem').notNull().default(0),
  origemOpcaoId: uuid('origem_opcao_id'), // materializado da opção reutilizável (Fase 4)
  // mig 552 — a identidade da opção no canal de origem (Cardápio Web: `cardapio_web:<grupo>:<opção>`): só o importador grava; a
  // venda do canal casa por ela antes do código PDV (INT-R1-51).
  origemExterna: text('origem_externa'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(), // LWW/push sync (P3)
  deletedAt: timestamp('deleted_at', { withTimezone: true }), // soft-delete p/ sync ao edge (P2)
});

export const comandaItemComplemento = pgTable('comanda_item_complemento', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  comandaItemId: uuid('comanda_item_id').notNull(),
  opcaoId: uuid('opcao_id'),
  tipo: text('tipo').notNull(),
  nome: text('nome').notNull(),
  precoDelta: numeric('preco_delta').notNull().default('0'),
  fichaIngredienteId: uuid('ficha_ingrediente_id'),
  itemId: uuid('item_id'),
  produtoRefId: uuid('produto_ref_id'), // combo por etapa (L5): produto a explodir
  quantidade: numeric('quantidade').notNull().default('1'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// ===== Produção (Fase F1) — roteamento + pedidos duráveis =====
// Destinos de produção por produto (N:N) — cada destino é um equipamento (KDS/impressora).
export const produtoDestinoProducao = pgTable('produto_destino_producao', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  produtoId: uuid('produto_id')
    .notNull()
    .references(() => produto.id, { onDelete: 'cascade' }),
  equipamentoId: uuid('equipamento_id')
    .notNull()
    .references(() => equipamento.id, { onDelete: 'cascade' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// Padrão do setor — herdado quando o produto não define destino próprio.
export const setorDestinoProducao = pgTable('setor_destino_producao', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  setorId: uuid('setor_id')
    .notNull()
    .references(() => setor.id, { onDelete: 'cascade' }),
  equipamentoId: uuid('equipamento_id')
    .notNull()
    .references(() => equipamento.id, { onDelete: 'cascade' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// Destino próprio de COMPLEMENTO (etapa) e OPÇÃO (mig 127). Vazio = herda do produto.
export const complementoDestinoProducao = pgTable('complemento_destino_producao', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  complementoId: uuid('complemento_id')
    .notNull()
    .references(() => complemento.id, { onDelete: 'cascade' }),
  equipamentoId: uuid('equipamento_id')
    .notNull()
    .references(() => equipamento.id, { onDelete: 'cascade' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const opcaoDestinoProducao = pgTable('opcao_destino_producao', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  opcaoId: uuid('opcao_id')
    .notNull()
    .references(() => opcao.id, { onDelete: 'cascade' }),
  equipamentoId: uuid('equipamento_id')
    .notNull()
    .references(() => equipamento.id, { onDelete: 'cascade' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// Pedido de produção durável — um por (comanda, destino). PDV é dono do ciclo.
export const producaoPedido = pgTable('producao_pedido', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id'),
  comandaId: uuid('comanda_id'),
  destinoEquipamentoId: uuid('destino_equipamento_id'),
  destinoTipo: text('destino_tipo').notNull().default('kds'), // kds | impressora
  setorId: uuid('setor_id'),
  numero: integer('numero'),
  senha: integer('senha'), // senha da comanda/venda (Fase F4) — exibida no KDS/entrega
  origem: text('origem').notNull().default('balcao'), // balcao|mesa|comanda|garcom|delivery
  plataforma: text('plataforma'), // origem externa (ex.: "Cardápio", "iFood")
  // Origem da senha (mig 275): B balcão, D delivery. Cada origem numera a PRÓPRIA
  // sequência — com um contador só, os dois lados chegam ao mesmo número quando a
  // internet da loja cai (o PDV segue no balcão, a nuvem segue no delivery).
  senhaPrefixo: text('senha_prefixo'),
  senhaPlataforma: text('senha_plataforma'), // senha/nº do pedido na plataforma
  mesa: text('mesa'),
  // 'local' (comer aqui) | 'viagem' — copiada da comanda quando o pedido nasce (mig 310): é daqui
  // que o cartão da cozinha e a via impressa leem. NULL = não informado.
  consumo: text('consumo'),
  status: text('status').notNull().default('recebido'), // recebido|preparo|pronto|entregue|cancelado
  tempoPreparoMin: integer('tempo_preparo_min'),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
  iniciadoEm: timestamp('iniciado_em', { withTimezone: true }),
  prontoEm: timestamp('pronto_em', { withTimezone: true }),
  entregueEm: timestamp('entregue_em', { withTimezone: true }),
  canceladoEm: timestamp('cancelado_em', { withTimezone: true }),
  canceladoPorId: uuid('cancelado_por_id'),
  obs: text('obs'),
  // Por quais estações (KDS) o cartão já passou: [{ kds, pronto, forcado? }] (mig 334, Cozinha em estações, entrega 2).
  estacoes: jsonb('estacoes').default('[]'),
  // Pedido ALTERADO (mig 362): quando a mudança chegou a este cartão e o "Visto" da cozinha. O aviso grande fica
  // enquanto `vistoEm` for nulo ou mais velho que `alteradoEm`.
  alteradoEm: timestamp('alterado_em', { withTimezone: true }),
  vistoEm: timestamp('visto_em', { withTimezone: true }),
  vistoPor: text('visto_por'),
  // O QUE o Visto confirmou (mig 536, auditoria do KDS, rodada 4 — KDS-R1-02): 'alteracao' (com a hora da alteração vista em
  // `vistoRevisao`) ou 'cancelado'. Vazio = Visto de antes da 536, que vale pela hora (`common/visto-do-kds.ts`).
  vistoEvento: text('visto_evento'),
  vistoRevisao: timestamp('visto_revisao', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(), // sync v2 (LWW)
});

export const producaoPedidoItem = pgTable('producao_pedido_item', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  pedidoId: uuid('pedido_id')
    .notNull()
    .references(() => producaoPedido.id, { onDelete: 'cascade' }),
  comandaItemId: uuid('comanda_item_id'),
  descricao: text('descricao').notNull(),
  quantidade: numeric('quantidade').notNull().default('1'),
  complementosTexto: text('complementos_texto'),
  observacao: text('observacao'), // obs do item (Fase F4)
  status: text('status').notNull().default('ok'), // ok | alterado | removido | novo (entrou numa alteração, mig 362)
  // Quando o item entrou (NOVO) ou saiu (TIRAR) por uma alteração do pedido (mig 362): o tirado fica no cartão, riscado,
  // até o "Visto".
  mudouEm: timestamp('mudou_em', { withTimezone: true }),
  // O tempo de preparo do item quando ele entrou no cartão (mig 536, KDS-R4-05): a alteração recalcula o prazo do cartão pelo
  // MAIOR dos itens vivos sem depender do catálogo de depois. Vazio = item de antes da 536 (vale o do produto).
  tempoPreparoMin: integer('tempo_preparo_min'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(), // LWW sync (mig 121; gatilho mig 095)
});

// Job de impressão térmica (Fase F3) — puxado pelo worker do edge (servidor_local).
export const impressaoJob = pgTable('impressao_job', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id'),
  equipamentoId: uuid('equipamento_id'),
  pedidoId: uuid('pedido_id'),
  comandaId: uuid('comanda_id'), // venda de origem (mig 177) — idempotência do materializador do edge
  via: text('via').notNull().default('producao'), // producao | conferencia
  conteudo: text('conteudo').notNull(),
  status: text('status').notNull().default('pendente'), // pendente | enviando | impresso | erro
  tentativas: integer('tentativas').notNull().default(0),
  erro: text('erro'),
  // Reserva atômica anti-duplo-print (mig 221, P0): o worker seta 'enviando' + claim_ate antes
  // de imprimir; outro worker/poll só re-pega se a lease (claim_ate) venceu.
  claimPor: text('claim_por'),
  claimAte: timestamp('claim_ate', { withTimezone: true }),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
  impressoEm: timestamp('impresso_em', { withTimezone: true }),
  // Vias deste documento nesta impressora (mig 327, regra do documento); vazio = as da impressora.
  vias: integer('vias'),
});

// Marcador edge-local (mig 177): comandas que o materializador de impressão do edge
// já processou — evita reimprimir a cada ciclo. NÃO entra no sync (edge-only).
export const impressaoEdgeFeito = pgTable('impressao_edge_feito', {
  comandaId: uuid('comanda_id').primaryKey(),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
});

// Limiares de cor do KDS por unidade (minutos): <=verde, <=amarelo, acima=vermelho.
export const kdsCorConfig = pgTable('kds_cor_config', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id'),
  verdeAteMin: integer('verde_ate_min').notNull().default(5),
  amareloAteMin: integer('amarelo_ate_min').notNull().default(10),
  usaPreparo: boolean('usa_preparo').notNull().default(true), // etapa "preparo" opcional
  usaEntregue: boolean('usa_entregue').notNull().default(true), // etapa "entregue" opcional
  // Período da senha (diario | semanal | nunca; mig 332). Mora aqui porque este ajuste sincroniza: o contador
  // (`senha_contador`) é de cada máquina e não sincroniza. Vazio = o período do próprio contador.
  senhaPeriodo: text('senha_periodo'),
  // Tela de senhas (mig 337), da loja: minutos da senha em Pronto (0 = até o balcão entregar) e o aviso sonoro.
  // Vazio = herda (loja → empresa → padrão 10 min e aviso ligado), campo a campo.
  telaProntoMin: integer('tela_pronto_min'),
  telaSom: boolean('tela_som'),
  // Som do KDS no pedido alterado (mig 362): 'uma' | '1min' | '2min'. Vazio = herda (loja → empresa → padrão '1min').
  alteradoSom: text('alterado_som'),
  // A Rota da cozinha (mig 410), só na linha da EMPRESA: {"<loja>": [{nome, kds:[ids]}]}; sem a chave = pela ordem do "vai para".
  rota: jsonb('rota'),
  // Os códigos do teclado do KDS (mig 599), só na linha da EMPRESA: {dividir, porItem, …}; ausente = o padrão
  // (`common/codigos-do-kds.ts`), vazio = desligado.
  codigos: jsonb('codigos'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// O que o painel manda uma tela de KDS mostrar (mig 338): hoje, o mapa dos entregadores (Delivery › Mapa ao vivo).
// Uma linha por KDS — o `id` É o do equipamento —, fora do `equipamento` porque o uso do aparelho grava lá e o sync
// desfaria a escolha (ERR-235). Nunca se apaga: tirar do KDS grava `mostraMapa = false`.
export const kdsTelaAjuste = pgTable('kds_tela_ajuste', {
  id: uuid('id')
    .primaryKey()
    .references(() => equipamento.id, { onDelete: 'cascade' }),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  mostraMapa: boolean('mostra_mapa').notNull().default(false),
  // Os avisos que este KDS recebe (mig 408): {loja, farol, pausa, estoque, chegou, gestao}; nulo = o padrão do tipo de tela
  // (`common/avisos-do-kds.ts`). Só a gaveta do KDS grava esta coluna.
  avisos: jsonb('avisos'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// Motor de alertas do KDS (mig 158) — cadastrados pelo presidente/C&O/gerente,
// exibidos no RODAPÉ do KDS. tipo=agendado (horários+dias) | condicional (limiar).
export const kdsAlertaConfig = pgTable('kds_alerta_config', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id'),
  titulo: text('titulo').notNull(),
  detalhe: text('detalhe'),
  prioridade: text('prioridade').notNull().default('alta'), // danger|alta|info|ok
  tipo: text('tipo').notNull().default('agendado'), // agendado | condicional
  horarios: jsonb('horarios').notNull().default('[]'), // ["11:00","15:00"]
  diasSemana: jsonb('dias_semana').notNull().default('[0,1,2,3,4,5,6]'), // 0=dom..6=sáb
  condicao: jsonb('condicao'), // { fonte, operador, limiar }
  duracaoSeg: integer('duracao_seg').notNull().default(60),
  // Os KDS que recebem (mig 409): nulo = todos os KDS da loja do alerta; e se ele fica até o "Ciente" (em vez do tempo).
  kdsIds: jsonb('kds_ids'),
  ateCiente: boolean('ate_ciente').notNull().default(false),
  ativo: boolean('ativo').notNull().default(true),
  criadoPor: uuid('criado_por'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// Os avisos que foram ao rodapé do KDS, GUARDADOS (onda 3 da auditoria do KDS, mig 412): o "Ciente" de uma tela vale
// para todas, a tela recarregada recupera o urgente, o histórico de 90 dias e o Farol na cozinha. Ver `alerta-kds.service`.
export const alertaKds = pgTable('alerta_kds', {
  id: uuid('id').primaryKey(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id'),
  tipo: text('tipo').notNull().default('loja'), // loja | farol | pausa | estoque | chegou | gestao
  origem: text('origem'),
  titulo: text('titulo').notNull(),
  detalhe: text('detalhe'),
  prioridade: text('prioridade').notNull().default('alta'), // danger | alta | info | ok
  duracaoSeg: integer('duracao_seg').notNull().default(60),
  fica: boolean('fica').notNull().default(false),
  kdsIds: uuid('kds_ids').array(),
  ref: text('ref'),
  lado: text('lado').notNull().default('nuvem'), // nuvem | loja — onde nasceu
  entregarNaLoja: boolean('entregar_na_loja').notNull().default(false),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
  cienteEm: timestamp('ciente_em', { withTimezone: true }),
  cientePorId: uuid('ciente_por_id'),
  cientePorNome: text('ciente_por_nome'),
  cienteKdsId: uuid('ciente_kds_id'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// Contador central de senha por unidade (Fase F4) — atômico, com reset.
export const senhaContador = pgTable('senha_contador', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id'),
  valor: integer('valor').notNull().default(0),
  periodo: text('periodo').notNull().default('diario'), // diario | semanal | nunca
  ultimoReset: date('ultimo_reset').notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// ===== Fiscal (Fase G) — NFC-e modelo 65 =====
export const fiscalConfig = pgTable('fiscal_config', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id'),
  ativo: boolean('ativo').notNull().default(false),
  ambiente: text('ambiente').notNull().default('2'), // 1 produção | 2 homologação
  regime: text('regime').notNull().default('simples'), // simples | normal
  crt: integer('crt').notNull().default(1),
  // Série da LOJA (servidor local). A da nuvem é `serieNuvem`. Os contadores vivem em
  // `fiscal_serie` (mig 278) — `proximoNumero` aqui ficou só como histórico do contador
  // único que existia antes, e não é mais usado para reservar número.
  serie: integer('serie').notNull().default(1),
  serieNuvem: integer('serie_nuvem').notNull().default(2),
  proximoNumero: integer('proximo_numero').notNull().default(1),
  cnpj: text('cnpj'),
  razaoSocial: text('razao_social'),
  nomeFantasia: text('nome_fantasia'),
  ie: text('ie'),
  uf: text('uf'),
  codigoUf: integer('codigo_uf'),
  codigoMunicipio: integer('codigo_municipio'),
  endereco: text('endereco'),
  // Endereço completo do emitente: o grupo `enderEmit` do leiaute 4.00 exige bairro e
  // número, e o município é campo próprio (antes o XML levava a UF no lugar dele).
  municipio: text('municipio'),
  bairro: text('bairro'),
  numero: text('numero'),
  complemento: text('complemento'), // xCpl — ex.: "LOJA 02" (mig 279)
  cep: text('cep'),
  // URL de consulta do QR Code: varia por UF e por ambiente. Preenchida pela DISTRIBUIÇÃO.
  urlQrcodeProd: text('url_qrcode_prod'),
  urlQrcodeHomolog: text('url_qrcode_homolog'),
  // URL de "consulta pela chave de acesso" (<urlChave>) — OUTRA, diferente da do QR (mig 280).
  urlChaveProd: text('url_chave_prod'),
  urlChaveHomolog: text('url_chave_homolog'),
  // Piso a partir do qual o consumidor tem de ser identificado (mig 285). NULO = usar o padrão
  // da UF — a regra nacional W16-40 diz "R$ 10.000,00 ou outro valor definido pela UF", então
  // isto é configuração, nunca literal no código (no RJ são R$ 2.000).
  limiteIdentificacao: numeric('limite_identificacao'),
  // Pedido não presencial SEM documento do cliente: 'presencial' (emite declarando operação
  // presencial, com a taxa de entrega em outras despesas) | 'nao_emitir'.
  deliverySemCpf: text('delivery_sem_cpf').notNull().default('presencial'),
  // Contingência: imprimir a 2ª via de papel ("VIA DO ESTABELECIMENTO")? Padrão FALSE — o
  // restaurante entrega só a via do cliente, e a guarda é o XML que já fica em `nota_fiscal`
  // (MOC 7.0, Anexo IV, §4, alternativa da guarda eletrônica; mig 287).
  contingenciaViaEstabelecimento: boolean('contingencia_via_estabelecimento').notNull().default(false),
  // Texto do `infAdFisco` (mig 288). No RJ é o FECP (Lei 8.405/19), obrigatório inclusive para
  // declarar a NÃO incidência — e quem sabe se incide é o contador da loja.
  infoFisco: text('info_fisco'),
  // Como a taxa de serviço entra na NFC-e (mig 288): item_nao_tributado | item_tributado |
  // fora_da_nota. NULO = ainda não escolhido (o Simples depende do contador).
  taxaServicoNfce: text('taxa_servico_nfce'),
  cscId: text('csc_id'),
  cscToken: text('csc_token'),
  certRef: text('cert_ref'),
  // IBS/CBS da loja do Simples (mig 601; regras em `fiscal/ibscbs-simples.ts`): o regime (sn_sem_regular | sn_com_regular), a
  // atividade do Simples (cAtivSN), a RBT12 do PGDAS-D informada para UMA competência (AAAA-MM) e a FOTO da alíquota da
  // competência — escrita só pela nuvem (rotina do começo do mês e o salvar), desce à loja pelo sync.
  ibscbsRegime: text('ibscbs_regime').notNull().default('sn_sem_regular'),
  ibscbsAtivSn: text('ibscbs_ativ_sn').notNull().default('01'),
  ibscbsRbt12Pgdas: numeric('ibscbs_rbt12_pgdas', { precision: 15, scale: 2 }),
  ibscbsRbt12PgdasComp: text('ibscbs_rbt12_pgdas_comp'),
  ibscbsAliquota: jsonb('ibscbs_aliquota'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// CERTIFICADO A1 E CSC — SÓ CIFRADOS, E FORA DO SINCRONISMO (mig 279).
// Cada lado cifra com a sua `SEGREDOS_CHAVE` (common/cifra-segredo.ts), então o valor
// cifrado de um banco não abre no outro — uma loja comprometida não expõe as demais. Os
// campos `cert_*` sem "cifrado" são dados PÚBLICOS do certificado, para a tela mostrar.
// NUNCA devolver as colunas `*_cifrado`/`*_cifrada` por rota nenhuma.
export const fiscalCredencial = pgTable('fiscal_credencial', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id'),
  certPfxCifrado: text('cert_pfx_cifrado'),
  certSenhaCifrada: text('cert_senha_cifrada'),
  certTitular: text('cert_titular'),
  certCnpj: text('cert_cnpj'),
  certSerial: text('cert_serial'),
  certValidoDe: timestamp('cert_valido_de', { withTimezone: true }),
  certValidoAte: timestamp('cert_valido_ate', { withTimezone: true }),
  cscIdHomolog: text('csc_id_homolog'),
  cscHomologCifrado: text('csc_homolog_cifrado'),
  cscIdProd: text('csc_id_prod'),
  cscProdCifrado: text('csc_prod_cifrado'),
  // Token do webservice do IBPT (mig 292) — OPCIONAL, do lojista. Cifrado como o CSC; a tela vê
  // só os 4 últimos e a situação da última verificação (ok | invalido | erro).
  ibptTokenCifrado: text('ibpt_token_cifrado'),
  ibptTokenFinal: text('ibpt_token_final'),
  ibptStatus: text('ibpt_status'),
  ibptMensagem: text('ibpt_mensagem'),
  ibptVerificadoEm: timestamp('ibpt_verificado_em', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// CONTADOR DA NUMERAÇÃO, POR ORIGEM (mig 278).
// `origem` é ONDE o código roda: 'loja' (servidor local) ou 'nuvem'. Séries distintas são
// expressamente permitidas (Ajuste SINIEF 19/16, cl. 4ª, §1º) e não se comunicam ao Fisco.
// Com um contador só, nuvem e loja separadas pela queda do link emitiriam duas notas com o
// MESMO número — mesma chave, rejeição por duplicidade. Esta tabela NÃO sincroniza: cada
// lado é dono do seu contador (ver docs/cupom-fiscal.md §5, decisões D2 e D3).
export const fiscalSerie = pgTable('fiscal_serie', {
  id: uuid('id').primaryKey(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id'),
  origem: text('origem').notNull(), // loja | nuvem
  serie: integer('serie').notNull(),
  proximoNumero: integer('proximo_numero').notNull().default(1),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// EVENTOS da NFC-e (mig 284). Hoje só o 110112 — cancelamento por substituição, que desfaz a
// duplicidade quando a nota dada como inexistente aparece autorizada depois de já termos
// emitido outra pela mesma venda. `tp_evento` deixa a tabela servir aos próximos eventos.
export const fiscalEvento = pgTable('fiscal_evento', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  unidadeId: uuid('unidade_id'),
  notaId: uuid('nota_id'),
  chave: text('chave').notNull(),
  tpEvento: text('tp_evento').notNull(),
  nSeq: integer('n_seq').notNull().default(1),
  justificativa: text('justificativa'),
  chaveRef: text('chave_ref'),
  status: text('status').notNull().default('pendente'), // pendente|registrado|rejeitado
  cstat: text('cstat'),
  motivo: text('motivo'),
  protocolo: text('protocolo'),
  ambiente: text('ambiente').notNull().default('2'),
  xml: text('xml'),
  solicitadoPorId: uuid('solicitado_por_id'),
  registradoEm: timestamp('registrado_em', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// Pedidos de INUTILIZAÇÃO de numeração (mig 282). Número que não virou nota deixa buraco na
// sequência, e a lei manda pedir a inutilização até o 10º dia do mês seguinte (Ajuste SINIEF
// 19/16, cl. 16ª). O `xml` guarda o procInutNFe — pedido + protocolo, que é o comprovante.
export const fiscalInutilizacao = pgTable('fiscal_inutilizacao', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  unidadeId: uuid('unidade_id'),
  ano: integer('ano').notNull(),
  modelo: text('modelo').notNull().default('65'),
  serie: integer('serie').notNull(),
  numeroInicial: integer('numero_inicial').notNull(),
  numeroFinal: integer('numero_final').notNull(),
  justificativa: text('justificativa').notNull(),
  status: text('status').notNull().default('pendente'), // pendente|homologada|rejeitada
  cstat: text('cstat'),
  motivo: text('motivo'),
  protocolo: text('protocolo'),
  ambiente: text('ambiente').notNull().default('2'),
  xml: text('xml'),
  solicitadoPorId: uuid('solicitado_por_id'),
  homologadaEm: timestamp('homologada_em', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const notaFiscal = pgTable('nota_fiscal', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id'),
  comandaId: uuid('comanda_id'),
  modelo: text('modelo').notNull().default('65'),
  serie: integer('serie').notNull(),
  numero: integer('numero').notNull(),
  chave: text('chave'),
  ambiente: text('ambiente').notNull().default('2'),
  status: text('status').notNull().default('pendente'), // pendente|autorizada|rejeitada|cancelada|contingencia
  // true = a "autorização" veio do transmissor SIMULADO, sem passar pela SEFAZ. Nota
  // simulada nunca é documento fiscal, e o cupom dela sai com tarja.
  simulada: boolean('simulada').notNull().default(false),
  protocolo: text('protocolo'),
  motivo: text('motivo'),
  // Código de situação da ÚLTIMA resposta da SEFAZ (mig 281). É ele que diz se o número
  // pode voltar para a fila: rejeição comum sim, duplicidade e denegação não.
  cstat: text('cstat'),
  consultadaEm: timestamp('consultada_em', { withTimezone: true }),
  tentativasConsulta: integer('tentativas_consulta').notNull().default(0),
  // Quantas vezes já tentamos transmitir a nota emitida em CONTINGÊNCIA (mig 286). Ela não
  // sai da fila até ser autorizada — número de contingência não pode ser inutilizado.
  tentativasTransmissao: integer('tentativas_transmissao').notNull().default(0),
  qrcode: text('qrcode'),
  xml: text('xml'),
  valorTotal: numeric('valor_total').notNull().default('0'),
  emitidaPorId: uuid('emitida_por_id'),
  emitidaEm: timestamp('emitida_em', { withTimezone: true }),
  canceladaEm: timestamp('cancelada_em', { withTimezone: true }),
  canceladaPorId: uuid('cancelada_por_id'),
  justificativaCancelamento: text('justificativa_cancelamento'),
  // Como a operação foi declarada (mig 285): 1 = presencial, 4 = entrega a domicílio. Sem isto
  // ninguém consegue depois separar as notas que saíram pelo caminho conforme das que saíram
  // declaradas como presenciais por falta do CPF do cliente.
  indPres: text('ind_pres'),
  semDocumentoCliente: boolean('sem_documento_cliente').notNull().default(false),
  // Valor aproximado dos tributos (Lei 12.741, mig 291) calculado NA EMISSÃO pela tabela do IBPT:
  // { federal, estadual, municipal, total, fonte, chave, versao }. A reimpressão usa isto — com a
  // tabela do mês seguinte a mesma nota sairia com outro valor. null = saiu sem (sem tabela vigente).
  tributosAprox: jsonb('tributos_aprox'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// TABELA DO IBPT (Lei 12.741/2012, mig 291) — dado da DISTRIBUIÇÃO, sem empresa: não passa pelo
// sync. A Regem envia o arquivo no console da distribuição; o servidor da loja baixa da nuvem a do
// estado dele (`ibpt.service.ts`). Uma versão por mês, com vigências sobrepostas.
export const ibptVersao = pgTable(
  'ibpt_versao',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    // Dono (mig 292): nulo = tabela da DISTRIBUIÇÃO (enviada no console); preenchido = tabela
    // PRÓPRIA da empresa, trazida pelo token do IBPT do lojista.
    tenantId: uuid('tenant_id').references(() => empresa.id, { onDelete: 'cascade' }),
    uf: text('uf').notNull(),
    versao: text('versao').notNull(),
    chave: text('chave').notNull(),
    fonte: text('fonte').notNull(),
    vigenciaInicio: date('vigencia_inicio').notNull(),
    vigenciaFim: date('vigencia_fim').notNull(),
    linhas: integer('linhas').notNull().default(0),
    importadaEm: timestamp('importada_em', { withTimezone: true }).notNull().defaultNow(),
    importadaPor: text('importada_por'),
  },
  // Único por (dono, uf, versão, chave) — índice de expressão `uq_ibpt_versao_dono` (mig 292),
  // com o dono nulo contado como um só.
);

export const ibptAliquota = pgTable('ibpt_aliquota', {
  versaoId: uuid('versao_id')
    .notNull()
    .references(() => ibptVersao.id, { onDelete: 'cascade' }),
  ncm: text('ncm').notNull(),
  ex: text('ex').notNull().default(''),
  nacionalFederal: numeric('nacional_federal').notNull(),
  importadosFederal: numeric('importados_federal').notNull(),
  estadual: numeric('estadual').notNull(),
  municipal: numeric('municipal').notNull(),
});

// CONTINGÊNCIA OFF-LINE (mig 286) — estado POR PONTO DE EMISSÃO.
//
// A loja pode estar sem internet enquanto a nuvem emite normalmente, e cada lado tem a sua
// série: um estado só para os dois desligaria a emissão normal de quem está bem. A chave é a
// mesma da `fiscal_serie` (tenant, unidade, origem).
//
// ⚠️ NÃO sincroniza (entra em DESCARTAVEL no `sync-daemon.mjs`): o estado é de QUEM está sem
// SEFAZ. Sincronizar por última-escrita faria a nuvem desligar a contingência da loja que
// continua sem internet.
export const fiscalContingencia = pgTable('fiscal_contingencia', {
  id: uuid('id').primaryKey(), // derivado da chave de negócio (uuidDeChave)
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id'),
  origem: text('origem').notNull(), // loja | nuvem
  ativa: boolean('ativa').notNull().default(false),
  // Vão no XML: dhCont (B28) e xJust (B29) — faltando qualquer um, a SEFAZ rejeita com 557.
  dhCont: timestamp('dh_cont', { withTimezone: true }),
  justificativa: text('justificativa'),
  // O erro técnico de verdade (timeout, DNS, TLS). NÃO vai no XML — é para o log e o suporte.
  motivoTecnico: text('motivo_tecnico'),
  entrouEm: timestamp('entrou_em', { withTimezone: true }),
  saiuEm: timestamp('saiu_em', { withTimezone: true }),
  // Última vez que perguntamos à SEFAZ se voltou. O caixa não espera rede para imprimir.
  ultimaVerificacao: timestamp('ultima_verificacao', { withTimezone: true }),
  notasEmitidas: integer('notas_emitidas').notNull().default(0),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// FILA DE SAÍDA dos avisos para sistemas integrados (mig 289) — o primeiro é o GoGeM: venda do
// totem cancelada no Regem → o GoGeM estorna o cartão/PIX. Gravada na MESMA transação do
// cancelamento; um job reenvia com recuo até o destino confirmar.
//
// ⚠️ NÃO sincroniza (é fila desta máquina: quem gravou é quem envia). No `sync-daemon.mjs` é
// FILA_DE_SAIDA — o que ainda não foi entregue TRAVA a reinstalação.
export const avisoIntegracao = pgTable('aviso_integracao', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id'),
  destino: text('destino').notNull(), // 'gogem'
  tipo: text('tipo').notNull(), // 'pedido_cancelado'
  chave: text('chave').notNull(), // idempotência do aviso — único por (tenant, destino, tipo, chave)
  corpo: jsonb('corpo').notNull(), // exatamente o que vai no POST
  referenciaTipo: text('referencia_tipo'), // 'comanda' | 'pedido_externo'
  referenciaId: uuid('referencia_id'),
  // pendente | enviando | aguardando_integracao | entregue | recusado
  status: text('status').notNull().default('pendente'),
  tentativas: integer('tentativas').notNull().default(0),
  proximaTentativaEm: timestamp('proxima_tentativa_em', { withTimezone: true }).notNull().defaultNow(),
  ultimoStatusHttp: integer('ultimo_status_http'),
  ultimaResposta: jsonb('ultima_resposta'),
  ultimoErro: text('ultimo_erro'),
  entregueEm: timestamp('entregue_em', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// ===== Delivery / canais externos (Fase H) =====
export const deliveryConfig = pgTable('delivery_config', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id'),
  ativo: boolean('ativo').notNull().default(false),
  autoAceitar: boolean('auto_aceitar').notNull().default(false),
  merchantId: text('merchant_id'),
  // Visibilidade das colunas do kanban: { chegada, producao, rota, finalizado }.
  colunas: jsonb('colunas')
    .notNull()
    .default('{"chegada":true,"producao":true,"pronto":true,"rota":true,"finalizado":true}'),
  // Horas que um pedido finalizado (concluído/cancelado) fica visível no quadro (mig 137).
  finalizadoHoras: integer('finalizado_horas').notNull().default(5),
  // Layout do cupom (via do cliente) nas térmicas — toggles + cabeçalho/rodapé.
  // Vazio = comportamento padrão. Ver renderViaCliente (mig 131).
  cupomLayout: jsonb('cupom_layout').notNull().default('{}'),
  // Perfis de cupom (mig 161, Fase 1): overrides por perfil (caixa/entregador/producao)
  // — { caixa: { campos: [{key,visivel,negrito,alinhamento}...] }, ... }. Vazio = padrão
  // (CUPOM_PERFIS_PADRAO). Cabeçalho/rodapé continuam livres (cupom_layout).
  cupomPerfis: jsonb('cupom_perfis').notNull().default('{}'),
  // Onde cada documento sai (mig 327): { balcao, delivery, entregador } com as impressoras e as vias
  // de cada uma. Documento sem regra = como sempre. Ver `common/regras-impressao.ts`.
  impressaoRegras: jsonb('impressao_regras').notNull().default('{}'),
  // Adiar a via de produção até o pedido avançar no KDS (mig 169, Fase 6): em vez
  // de imprimir no registro, imprime só ao avançar num KDS com imprime_ao_avancar.
  adiarProducaoAteKds: boolean('adiar_producao_ate_kds').notNull().default(false),
  // QR de despacho: ligado, o entregador lê o QR do cupom e despacha sozinho;
  // desligado, o AVANÇAR abre o modal de seleção de entregador (mig 165).
  qrDespacho: boolean('qr_despacho').notNull().default(false),
  // Imprimir o QR de despacho já na 1ª via do caixa dos pedidos EXTERNOS (delivery):
  // ligado (padrão), a comanda do caixa sai com o QR — o entregador escaneia direto
  // dela, dispensando o cupom do entregador separado (mig 211, aditiva, edge lê).
  imprimirQrComanda: boolean('imprimir_qr_comanda').notNull().default(true),
  // Mapa dos entregadores no KDS (mig 293): localização de pessoas — desligado por padrão, só o
  // gestor liga; ligado, cada tela de KDS escolhe no ⚙ se mostra os pedidos ou o mapa.
  kdsMapaEntregadores: boolean('kds_mapa_entregadores').notNull().default(false),
  // Pausa temporária (reativa sozinha ao passar de pausado_ate).
  pausadoAte: timestamp('pausado_ate', { withTimezone: true }),
  pausaMotivo: text('pausa_motivo'),
  // Faixas de tempo de preparo (min–max) por tipo.
  prepBalcaoMin: integer('prep_balcao_min').notNull().default(15),
  prepBalcaoMax: integer('prep_balcao_max').notNull().default(25),
  prepDeliveryMin: integer('prep_delivery_min').notNull().default(45),
  prepDeliveryMax: integer('prep_delivery_max').notNull().default(55),
  setorId: uuid('setor_id'), // setor de produção do delivery (opcional)
  // Os ajustes da TRIAGEM da Central (mig 534; `common/triagem.ts` › `ajustesDaTriagem`): null = os padrões do protótipo.
  triagem: jsonb('triagem'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// A pausa dos pedidos por canal e por loja (mig 392): uma linha por empresa, loja e canal, com o id da chave
// (`idPausaDoCanal`). `ate` nulo ou no passado = aberto. Regras em `common/pausa-do-canal.ts`.
export const pausaCanal = pgTable('pausa_canal', {
  id: uuid('id').primaryKey(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id'),
  canal: text('canal').notNull(), // cardapio | ifood | food99
  ate: timestamp('ate', { withTimezone: true }),
  motivo: text('motivo'),
  motivoTexto: text('motivo_texto'),
  pausadoEm: timestamp('pausado_em', { withTimezone: true }),
  pausadoPor: uuid('pausado_por'),
  pausadoPorNome: text('pausado_por_nome'),
  externoSituacao: text('externo_situacao'),
  externoId: text('externo_id'),
  externoErro: text('externo_erro'),
  // Só a 99 (mig 540; INT-R1-22): a modalidade escolhida ('duracao' | 'fim_do_dia') e o fim para o qual ela vale — diferente
  // do `ate` = não vale (`common/pausa-do-canal.ts` › `modalidadeDaLinha99`).
  modalidade: text('modalidade'),
  modalidadeAte: timestamp('modalidade_ate', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const pedidoExterno = pgTable('pedido_externo', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id'),
  canal: text('canal').notNull().default('ifood'),
  externalId: text('external_id'),
  clientRef: text('client_ref'), // idempotência do pedido público (UUID do cliente)
  displayId: text('display_id'),
  clienteNome: text('cliente_nome'),
  clienteTelefone: text('cliente_telefone'),
  clienteTelefone2: text('cliente_telefone2'),
  tipo: text('tipo').notNull().default('entrega'),
  endereco: text('endereco'),
  enderecoRua: text('endereco_rua'),
  enderecoNumero: text('endereco_numero'),
  enderecoReferencia: text('endereco_referencia'),
  enderecoBairro: text('endereco_bairro'),
  // Observação GERAL do pedido (mig 346): "interfone ruim, ligar ao chegar". Nasce só na nuvem (cardápio online e robô);
  // uma linha, até 300 letras (limpa no serviço — `textoDaObservacao`).
  observacao: text('observacao'),
  // Endereço fiscal da entrega (mig 285): o grupo `enderDest` da NFC-e exige município e UF, que
  // o endereço de delivery não guardava. Nulo = usa o município do emitente.
  enderecoCidade: text('endereco_cidade'),
  enderecoMunicipioIbge: integer('endereco_municipio_ibge'),
  enderecoUf: text('endereco_uf'),
  enderecoCep: text('endereco_cep'),
  // CPF/CNPJ que o cliente informou PARA A NOTA (mig 285). Só dígitos.
  documentoCliente: text('documento_cliente'),
  itens: jsonb('itens').notNull().default('[]'),
  total: numeric('total').notNull().default('0'),
  formaPagamento: text('forma_pagamento'),
  status: text('status').notNull().default('novo'),
  comandaId: uuid('comanda_id'),
  clienteId: uuid('cliente_id'), // cliente identificado (link mágico) — histórico

  raw: jsonb('raw'),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
  confirmadoEm: timestamp('confirmado_em', { withTimezone: true }),
  prontoEm: timestamp('pronto_em', { withTimezone: true }),
  despachadoEm: timestamp('despachado_em', { withTimezone: true }),
  concluidoEm: timestamp('concluido_em', { withTimezone: true }),
  canceladoEm: timestamp('cancelado_em', { withTimezone: true }),
  motivoCancelamento: text('motivo_cancelamento'),
  // Checkout da Loja (Fase L3)
  taxaEntrega: numeric('taxa_entrega').notNull().default('0'),
  cupom: text('cupom'),
  desconto: numeric('desconto').notNull().default('0'),
  trocoPara: numeric('troco_para'),
  // Valores separados por ORIGEM (mig 241). `total`/`desconto` acima seguem com o
  // significado antigo p/ não quebrar consumidor; estes respondem o que faltava:
  // quanto foi vendido, quem bancou cada desconto e quanto o cliente pagou.
  valorBruto: numeric('valor_bruto'), // itens a preço cheio, antes de desconto
  descontoLoja: numeric('desconto_loja').notNull().default('0'), // sai do bolso da loja
  descontoMarketplace: numeric('desconto_marketplace').notNull().default('0'), // volta no repasse
  // [{origem,rotulo,valor,alvo,quemBanca,campanha?,patrocinador?,alvoId?,naNota?}] — detalhe p/ relatório por programa
  descontos: jsonb('descontos'),
  // [{codigo,rotulo,valor,prepago,troco,bandeira}] — abre pagamento dividido e troco por método
  pagamentos: jsonb('pagamentos'),
  taxaEntregaDono: text('taxa_entrega_dono'), // 'loja' (receita) | 'marketplace' (custo) | null
  valorPagoCliente: numeric('valor_pago_cliente'), // o que bate com o comprovante do cliente
  // Gorjeta do garçom / taxa de serviço do pagamento online: o cliente paga, mas NÃO é
  // receita de produto. Somar isso ao faturamento infla a margem.
  taxasExtras: numeric('taxas_extras').notNull().default('0'),
  taxasExtrasDetalhe: jsonb('taxas_extras_detalhe'), // [{tipo,rotulo,valor}]
  pago: boolean('pago').notNull().default(false),
  statusPagamento: text('status_pagamento').notNull().default('na_entrega'), // na_entrega|aguardando|aprovado|orcamento
  gatewayPaymentId: text('gateway_payment_id'), // id do pagamento no gateway (Mercado Pago) p/ webhook
  gatewayProvider: text('gateway_provider'), // 'mercadopago' | null — qual API o webhook consulta

  agendamento: timestamp('agendamento', { withTimezone: true }), // serviços (L4)
  profissional: text('profissional'),
  cnpj: text('cnpj'), // indústria (faturamento)
  bandeira: text('bandeira'), // forma de cartão escolhida (rótulo livre)
  numero: integer('numero'), // sequencial do dia (o "#284" do card)
  entregadorId: uuid('entregador_id'), // atribuído no despacho
  entregadorNome: text('entregador_nome'),
  entregadorTelefone: text('entregador_telefone'), // snapshot no despacho
  despachoToken: text('despacho_token'), // QR do entregador (mig 162, Fase 4)
  autoAceiteFalhou: boolean('auto_aceite_falhou').notNull().default(false),
  alterado: boolean('alterado').notNull().default(false),
  alteradoEm: timestamp('alterado_em', { withTimezone: true }),
  // Pedido IGUAL em até 30 min (mig 360): o pedido igual mais antigo do mesmo cliente. Nasce na gravação e não muda
  // mais; a confirmação "São dois pedidos" mora em `pedido_repetido_ok` (ver `pedido-repetido/pedido-repetido.ts`).
  repetidoDe: uuid('repetido_de'),
  deletedAt: timestamp('deleted_at', { withTimezone: true }), // soft-delete p/ contrato do sync 'ambos' (mig 125); na prática só cancela por status
  estoqueReaproveitado: boolean('estoque_reaproveitado'), // cancelamento: null=n/a, true=reaproveitado (estorna baixa), false=perda (mig 128)
  // Hub PDV "Retirada / Encomendas" (mig 132)
  pagoOnline: boolean('pago_online').notNull().default(false), // já pago no online (só entregar)
  retiradaTipo: text('retirada_tipo'), // retirada | encomenda | null(entrega/local)
  // Sinal (entrada) da encomenda (mig 188) — cobrado via PIX reaproveitando gateway_payment_id.
  sinalPct: numeric('sinal_pct'),
  sinalValor: numeric('sinal_valor'),
  sinalStatus: text('sinal_status'), // null/'nao' | pendente | pago | reembolsado | perdido
  cancelavelAte: timestamp('cancelavel_ate', { withTimezone: true }), // limite p/ cancelar com reembolso
  avisadoCancelamentoEm: timestamp('avisado_cancelamento_em', { withTimezone: true }), // lembrete de prazo enviado (mig 189)
  // Pedido agendado (mig 455): quando o cliente foi avisado de que entrou em preparo (uma vez só; gravação condicional).
  agendadoPreparoAvisadoEm: timestamp('agendado_preparo_avisado_em', { withTimezone: true }),
  recorrenciaId: uuid('recorrencia_id'), // ocorrência gerada por uma recorrência (mig 190)
  caixaSessaoId: uuid('caixa_sessao_id'), // caixa (turno) onde o a-pagar entrou
  atendenteId: uuid('atendente_id'), // quem cobrou/entregou no balcão
  entregueEm: timestamp('entregue_em', { withTimezone: true }),
  entregadorFechamentoId: uuid('entregador_fechamento_id'), // pedido já acertado no fechamento (mig 207, cloud-only)
  codigoEntrega: text('codigo_entrega'), // código de 4 díg. do cliente p/ confirmar entrega própria (mig 209, cloud-only)
  saidaId: uuid('saida_id'), // saída/roteiro multi-parada (mig 210, cloud-only)
  ordemParada: integer('ordem_parada'), // ordem da parada na saída (1..N)
  reservadoEm: timestamp('reservado_em', { withTimezone: true }), // batch do entregador antes de "Iniciar" (mig 223)
  rastreioToken: text('rastreio_token'), // token público do link de rastreio do cliente (mig 210, cloud-only)
  avisadoProntoEm: timestamp('avisado_pronto_em', { withTimezone: true }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(), // sync v2 (LWW)
});

// Notificação IN-APP de mudança de status do pedido, para o cliente do CARDÁPIO (mig 237).
// Usada quando o principal está na API OFICIAL e o cliente NÃO iniciou conversa no WhatsApp
// (não podemos/queremos iniciar): em vez de mandar WhatsApp, o aviso aparece no histórico
// de pedidos dele no cardápio (+ botão de rastreio). CLOUD-ONLY: o pedido vem da nuvem e é
// lá que o cliente acompanha (o edge não serve o cardápio do cliente).
export const pedidoNotificacao = pgTable('pedido_notificacao', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  pedidoExternoId: uuid('pedido_externo_id').notNull(),
  clienteId: uuid('cliente_id').notNull(), // a quem mostrar (link mágico do cardápio)
  evento: text('evento').notNull(), // confirmado|pronto_retirada|saiu_entrega|entregue|cancelado|atrasado
  titulo: text('titulo').notNull(),
  texto: text('texto').notNull(),
  rastreioUrl: text('rastreio_url'), // botão "acompanhar entrega" quando houver
  lida: boolean('lida').notNull().default(false),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
});

// O ENTREGADOR DO PEDIDO DE MARKETPLACE como o canal vê (mig 294) — uma linha por pedido, escrita só
// pela NUVEM e que só DESCE para o servidor da loja (separada de `pedido_externo`, que sincroniza por
// última-escrita da linha inteira). Logística da 99: o que o webhook `deliveryStatus` conta (status,
// entregador, chegada prevista na loja). Entrega da loja pela 99: o controle do nosso "saiu para
// entrega" (`selfdelivery/dispatch`) e os limites de tempo que o rastreio reenvia.
export const pedidoLogistica = pgTable('pedido_logistica', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  pedidoId: uuid('pedido_id').notNull(),
  canal: text('canal').notNull(),
  modo: text('modo').notNull(), // 'logistica_canal' | 'propria_canal'
  status: integer('status'),
  entregadorNome: text('entregador_nome'),
  entregadorTelefone: text('entregador_telefone'),
  chegadaLojaPrevista: timestamp('chegada_loja_prevista', { withTimezone: true }),
  eventoEm: timestamp('evento_em', { withTimezone: true }),
  despachoEnviadoEm: timestamp('despacho_enviado_em', { withTimezone: true }),
  despachoErro: text('despacho_erro'),
  despachoTentativas: integer('despacho_tentativas').notNull().default(0),
  limiteColeta: timestamp('limite_coleta', { withTimezone: true }),
  limiteEntrega: timestamp('limite_entrega', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// "Cheguei" na retirada (mig 354): UMA linha por pedido (`id` = id do pedido). Só a NUVEM escreve (cardápio online e
// WhatsApp) e a tabela só DESCE para a loja — à parte de `pedido_externo` pelo mesmo motivo da `pedido_logistica`.
export const pedidoChegada = pgTable('pedido_chegada', {
  id: uuid('id').primaryKey(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id'),
  chegouEm: timestamp('chegou_em', { withTimezone: true }).notNull(),
  deNovoEm: timestamp('de_novo_em', { withTimezone: true }),
  onde: text('onde'), // 'balcao' | 'porta' | null
  obs: text('obs'),
  origem: text('origem').notNull(), // 'cardapio' | 'whatsapp'
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// A RETIRADA QUE NINGUÉM BUSCA (mig 629). A espera de cada pedido pronto (o `id` É o id do pedido): só a nuvem escreve, só desce.
export const retiradaEspera = pgTable('retirada_espera', {
  id: uuid('id').primaryKey(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id'),
  avisadoEm: timestamp('avisado_em', { withTimezone: true }),
  avisoSaiu: boolean('aviso_saiu'), // null = o canal avisa pelo app dele, ou ainda saindo
  guardadoAte: timestamp('guardado_ate', { withTimezone: true }),
  adiadoPor: text('adiado_por'), // 'cliente' | 'loja' | null
  respondeu: text('respondeu'), // 'a_caminho' | 'nao_vou' | null
  respondeuEm: timestamp('respondeu_em', { withTimezone: true }),
  casoEm: timestamp('caso_em', { withTimezone: true }),
  prontoAvisadoEm: timestamp('pronto_avisado_em', { withTimezone: true }), // o "ficou pronto" da retirada do Anota AI (mig 652)
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// A marca do pedido cancelado porque o cliente não veio (o `id` É o id do pedido): só de inclusão, sobe e desce.
export const retiradaNaoBuscada = pgTable('retirada_nao_buscada', {
  id: uuid('id').primaryKey(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id'),
  telefoneChave: text('telefone_chave'),
  clienteId: uuid('cliente_id'),
  numero: text('numero'),
  total: numeric('total').notNull().default('0'),
  canal: text('canal'),
  em: timestamp('em', { withTimezone: true }).notNull().defaultNow(),
  porId: uuid('por_id'),
  porNome: text('por_nome'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// A decisão de uma pessoa sobre um cliente numa loja (o `id` é a chave empresa + loja + telefone): sobe e desce.
export const retiradaCliente = pgTable('retirada_cliente', {
  id: uuid('id').primaryKey(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id'),
  telefoneChave: text('telefone_chave').notNull(),
  situacao: text('situacao').notNull(), // 'liberado' | 'bloqueado'
  motivo: text('motivo'),
  em: timestamp('em', { withTimezone: true }).notNull().defaultNow(),
  porId: uuid('por_id'),
  porNome: text('por_nome'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// "São dois pedidos" (mig 360): a confirmação da equipe de que o pedido marcado como possível repetido vale. UMA por
// pedido, só de inclusão, com o id pela chave do pedido (`idDaConfirmacao`) — sobe e desce sem conflito.
export const pedidoRepetidoOk = pgTable('pedido_repetido_ok', {
  id: uuid('id').primaryKey(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id'),
  pedidoId: uuid('pedido_id').notNull(),
  porId: uuid('por_id'),
  porNome: text('por_nome'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// PEDIDO ALTERADO (mig 362): o histórico das alterações do pedido de canal — uma linha por alteração, com o id vindo de
// quem pede (idempotência). À parte de `pedido_externo` (que sincroniza pela linha inteira), como a `pedido_repetido_ok`.
// Regras em `modules/pedido-alterado/pedido-alterado.ts`.
export const pedidoAlteracao = pgTable('pedido_alteracao', {
  id: uuid('id').primaryKey(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id'),
  pedidoId: uuid('pedido_id').notNull(),
  comandaId: uuid('comanda_id'),
  origem: text('origem').notNull().default('equipe'), // equipe | robo
  situacao: text('situacao').notNull().default('aplicada'), // aplicada | pedida (nuvem → servidor da loja) | recusada
  motivo: text('motivo'),
  porId: uuid('por_id'),
  porNome: text('por_nome'),
  pedido: jsonb('pedido'), // o que foi pedido (adicionar, remover, endereço, troco)
  mudanca: jsonb('mudanca').notNull().default({}), // { itens: [{ acao, descricao, quantidade, valor }], endereco }
  antes: jsonb('antes'), // { total, taxaEntrega, trocoPara, cashback, endereco }
  depois: jsonb('depois'),
  vias: jsonb('vias'), // [{ impressora, via }]
  pedidoDoCliente: text('pedido_do_cliente'), // o que o cliente pediu (robô)
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// A TRAVA DO PEDIDO ENQUANTO O CLIENTE ALTERA (mig 517): uma linha por mudança do robô (id = o da mudança). Vale com
// `situacao = 'ativa'` e `ate` no futuro: "Pronto", "Despachar" e "Saiu" recusam. À parte de `pedido_externo` (que
// sincroniza pela linha inteira). Regras em `modules/pedido-trava/pedido-trava.ts`.
export const pedidoTrava = pgTable('pedido_trava', {
  id: uuid('id').primaryKey(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id'),
  pedidoId: uuid('pedido_id').notNull(),
  quer: text('quer').notNull().default(''),
  ate: timestamp('ate', { withTimezone: true }).notNull(),
  situacao: text('situacao').notNull().default('ativa'), // ativa | confirmada | desistiu | vencida | liberada | descartada
  motivo: text('motivo'),
  porId: uuid('por_id'),
  porNome: text('por_nome'),
  encerradaEm: timestamp('encerrada_em', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// Registro dos envios do pedido (mig 305): o que o Regem mandou ao canal e ao cliente a cada
// mudança de status, se deu certo e o motivo quando não deu. NÃO sincroniza: cada servidor
// (nuvem / loja) guarda o que ele mesmo tentou. Não guarda corpo, token nem telefone.
export const pedidoEnvio = pgTable('pedido_envio', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id'),
  pedidoId: uuid('pedido_id').notNull(), // pedido_externo.id (FK com cascade no banco)
  destino: text('destino').notNull(), // canal | cliente_whatsapp | cliente_cardapio | nuvem
  acao: text('acao').notNull(),
  resultado: text('resultado').notNull(), // enviado | falhou | nao_enviado
  motivo: text('motivo'),
  httpStatus: integer('http_status'),
  duracaoMs: integer('duracao_ms'),
  servidor: text('servidor').notNull().default('nuvem'), // nuvem | loja
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
});

// Split de pagamento do pedido de delivery/retirada/encomenda (mig 230). 1 linha por
// forma — espelha comanda_pagamento, mas ligado ao pedido_externo. Quando o pedido é
// pago em forma única, pode ter 0 linhas (usa pedido_externo.forma_pagamento) ou 1 linha.
export const pedidoExternoPagamento = pgTable('pedido_externo_pagamento', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  pedidoExternoId: uuid('pedido_externo_id')
    .notNull()
    .references(() => pedidoExterno.id, { onDelete: 'cascade' }),
  forma: text('forma').notNull(),
  formaPagamentoId: uuid('forma_pagamento_id'),
  valor: numeric('valor').notNull().default('0'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// Cliente do cardápio (link mágico assinado): perfil por telefone, endereços
// salvos e histórico (via pedido_externo.cliente_id). LGPD: consentimento.
export const cliente = pgTable('cliente', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  nome: text('nome'),
  // nullable (mig 204): cliente de canal-proxy (iFood) não tem nº real → identidade
  // por (origem, origemId), não por telefone.
  telefone: text('telefone'),
  // CPF informado pelo próprio cliente quando pede a nota (mig 285). Serve para não perguntar
  // de novo a cada pedido — quem decide se quer cupom fiscal é sempre ele.
  cpf: text('cpf'),
  origem: text('origem'), // null = base própria (telefone); ex.: 'ifood'
  origemId: text('origem_id'), // id do cliente no canal de origem
  consentimentoLgpd: boolean('consentimento_lgpd').notNull().default(false),
  // Agregados de CRM (mig 194) — recência/frequência/valor materializados p/
  // segmentação rápida; mantidos pelo ingest (todos os canais) + backfill. Uso interno.
  primeiroPedidoEm: timestamp('primeiro_pedido_em', { withTimezone: true }),
  ultimoPedidoEm: timestamp('ultimo_pedido_em', { withTimezone: true }),
  totalPedidos: integer('total_pedidos').notNull().default(0),
  totalGasto: numeric('total_gasto').notNull().default('0'),
  optOutMarketing: boolean('opt_out_marketing').notNull().default(false),
  // Procedência da importação (mig 271): { fonte, segmento, pedidos, diasInatividade,
  // importadoEm } — só em cliente criado por importação (ex.: base da Anota Aí).
  importacao: jsonb('importacao'),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
  atualizadoEm: timestamp('atualizado_em', { withTimezone: true }).notNull().defaultNow(),
});

// OTP do cliente (confirmação de telefone via WhatsApp — webhook n8n).
export const clienteOtp = pgTable('cliente_otp', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  telefone: text('telefone').notNull(),
  codigo: text('codigo'), // legado (nullable) — não gravamos mais o texto puro
  codigoHash: text('codigo_hash'), // SHA-256 do código (o que confere no confirmar)
  expiraEm: timestamp('expira_em', { withTimezone: true }).notNull(),
  tentativas: integer('tentativas').notNull().default(0),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
});

export const clienteEndereco = pgTable('cliente_endereco', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  clienteId: uuid('cliente_id')
    .notNull()
    .references(() => cliente.id, { onDelete: 'cascade' }),
  apelido: text('apelido'),
  cep: text('cep'),
  logradouro: text('logradouro'),
  numero: text('numero'),
  complemento: text('complemento'),
  bairro: text('bairro'),
  bairroId: uuid('bairro_id'), // área de atendimento (cardapio_bairro) → frete
  cidade: text('cidade'),
  referencia: text('referencia'),
  lat: numeric('lat'), // geolocalização (frete por raio)
  lng: numeric('lng'),
  principal: boolean('principal').notNull().default(false),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
});

// Link curto por cliente (slug) — URL do robô sem token JWT longo.
export const clienteLink = pgTable('cliente_link', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  clienteId: uuid('cliente_id')
    .notNull()
    .references(() => cliente.id, { onDelete: 'cascade' }),
  slug: text('slug').notNull().unique(),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
});

// ===== Campanhas de WhatsApp por segmento (F5) — uso interno do lojista, só nuvem =====
export const campanha = pgTable('campanha', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  criadoPor: uuid('criado_por'),
  segmento: text('segmento').notNull(),
  mensagem: text('mensagem').notNull(),
  intervaloSeg: integer('intervalo_seg').notNull().default(7), // pausa entre envios (anti-ban)
  tetoDia: integer('teto_dia'), // limite de envios/dia (null = sem teto)
  total: integer('total').notNull().default(0),
  enviados: integer('enviados').notNull().default(0),
  falhas: integer('falhas').notNull().default(0),
  status: text('status').notNull().default('enviando'), // enviando | concluida | pausada
  instanciaTipo: text('instancia_tipo').notNull().default('loja'), // loja | marketing (F5b)
  // Marketing rico (mig 226): tipo, conteúdo, agendamento, cupom vinculado.
  tipo: text('tipo').notNull().default('avulsa'), // avulsa|frete_gratis|cupom|recuperacao|campeoes|aniversario|peca_de_novo|vip|fim_de_semana
  link: text('link'),
  imagemRef: text('imagem_ref'),
  diasSemana: jsonb('dias_semana'), // [0..6] (0=dom) ou null = todos
  horaInicio: time('hora_inicio'),
  horaFim: time('hora_fim'),
  tetoSemana: integer('teto_semana'),
  tetoMes: integer('teto_mes'),
  cupomCodigo: text('cupom_codigo'),
  // O prêmio do Clube que cada destinatário ganha (mig 477, A1d): o disparo cria o direito e o clique leva ao link pessoal.
  clubePremioId: uuid('clube_premio_id'),
  agendada: boolean('agendada').notNull().default(false),
  iniciaEm: timestamp('inicia_em', { withTimezone: true }),
  terminaEm: timestamp('termina_em', { withTimezone: true }),
  // Campanha via API oficial (mig 227): template aprovado + mapa de variáveis {{n}}->campo.
  templateNome: text('template_nome'),
  templateIdioma: text('template_idioma'),
  templateVars: jsonb('template_vars'),
  // Teste A/B + cliques (mig 228)
  mensagemB: text('mensagem_b'), // variante B (null = sem A/B)
  cliques: integer('cliques').notNull().default(0),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
  atualizadoEm: timestamp('atualizado_em', { withTimezone: true }).notNull().defaultNow(),
});
export const campanhaEnvio = pgTable('campanha_envio', {
  id: uuid('id').primaryKey().defaultRandom(),
  campanhaId: uuid('campanha_id')
    .notNull()
    .references(() => campanha.id, { onDelete: 'cascade' }),
  tenantId: uuid('tenant_id').notNull(),
  clienteId: uuid('cliente_id'),
  telefone: text('telefone').notNull(),
  status: text('status').notNull().default('pendente'), // pendente | enviado | falha | pulado
  erro: text('erro'),
  enviadoEm: timestamp('enviado_em', { withTimezone: true }),
  // A/B + clique (mig 228)
  variante: text('variante'), // 'A' | 'B' | null
  clicou: boolean('clicou').notNull().default(false),
  clicadoEm: timestamp('clicado_em', { withTimezone: true }),
});

// Lista de EXCLUSÃO de marketing por telefone (mig 226) — cobre quem não é cliente
// cadastrado. Complementa cliente.opt_out_marketing. Entrada por palavra-chave
// (SAIR/PARAR), manual ou link. @cloud-only.
export const marketingOptout = pgTable('marketing_optout', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  telefone: text('telefone').notNull(),
  clienteId: uuid('cliente_id'),
  motivo: text('motivo'), // 'palavra_chave' | 'manual' | 'link' | 'perfil'
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
});

// HISTÓRICO do consentimento de marketing (mig 300): um evento por linha, só inserção — aceite,
// recusa, saída e volta, com origem e o texto mostrado. O estado de um número é o último evento
// dele. A lista que BLOQUEIA o envio continua sendo `marketing_optout`. @cloud-only.
export const marketingConsentimento = pgTable('marketing_consentimento', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  clienteId: uuid('cliente_id'),
  telefone: text('telefone').notNull(),
  telefoneChave: text('telefone_chave').notNull(),
  acao: text('acao').notNull(), // 'aceite' | 'recusa' | 'saida' | 'volta'
  origem: text('origem').notNull(), // cardapio_checkout | cardapio_perfil | whatsapp | painel | integracao | lista_inicial
  texto: text('texto'),
  autorId: uuid('autor_id'),
  em: timestamp('em', { withTimezone: true }).notNull().defaultNow(),
});

// Templates da API oficial (mig 227) — gestão local + espelho do status da Meta.
// @cloud-only. Marketing fora da janela de 24h exige template MARKETING aprovado.
export const whatsappTemplate = pgTable('whatsapp_template', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  nome: text('nome').notNull(), // nome técnico (minúsculas/underscore)
  categoria: text('categoria').notNull().default('MARKETING'), // MARKETING | UTILITY | AUTHENTICATION
  idioma: text('idioma').notNull().default('pt_BR'),
  cabecalho: text('cabecalho'), // header de TEXTO (opcional; aceita 1 variável {{1}})
  cabecalhoFormato: text('cabecalho_formato'), // null/text | image | video | document (mig 239)
  cabecalhoMidiaRef: text('cabecalho_midia_ref'), // URL da mídia do cabeçalho (image/video/document)
  cabecalhoExemplo: text('cabecalho_exemplo'), // exemplo do {{1}} do header TEXT (mig 240 — a Meta exige)
  corpo: text('corpo').notNull(), // body com {{1}}, {{2}}…
  rodape: text('rodape'), // footer (opcional)
  exemplo: jsonb('exemplo'), // valores de exemplo das variáveis
  // Botões + carrossel (mig 229)
  botoes: jsonb('botoes'), // [{tipo:'url'|'copy_code'|'quick_reply'|'optout', texto, url?}]
  formato: text('formato').notNull().default('padrao'), // 'padrao' | 'carrossel'
  cards: jsonb('cards'), // carrossel: [{imagemRef, corpo, botoes:[...]}]
  status: text('status').notNull().default('rascunho'), // rascunho|pendente|aprovado|rejeitado|pausado
  metaId: text('meta_id'),
  motivoRejeicao: text('motivo_rejeicao'),
  // Utilidade: gatilho de status que dispara este modelo (confirmado|em_preparo|
  // pronto_retirada|saiu_entrega|entregue|cancelado|atrasado|atendimento). null = não é
  // de status (ex.: marketing). Usado pelo roteador de avisos ao cliente na API oficial.
  evento: text('evento'),
  // Oferta por tempo limitado (LTO da Meta — mig 240). Guardamos a DURAÇÃO, não a data:
  // a Meta quer o instante de expiração no ENVIO, então mandamos `agora + ltoHoras`.
  // Assim o modelo aprovado serve p/ qualquer campanha, sem reaprovar quando a data muda.
  ltoAtivo: boolean('lto_ativo').notNull().default(false),
  ltoTexto: text('lto_texto'), // rótulo da oferta (máx. 16 — limite da Meta)
  ltoHoras: integer('lto_horas'), // validade em horas; null = padrão do código (3h)
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
  atualizadoEm: timestamp('atualizado_em', { withTimezone: true }).notNull().defaultNow(),
});

// Funil de visita do cardápio (F4) — eventos ANÔNIMOS (sessão gerada no cliente,
// sem PII) p/ medir conversão. Só nuvem; por tenant. Alto volume → expurgo por retenção.
export const cardapioEvento = pgTable('cardapio_evento', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  token: text('token').notNull(),
  sessao: text('sessao').notNull(),
  tipo: text('tipo').notNull(), // view_menu | add_carrinho | checkout | pagamento | pedido
  meta: jsonb('meta'),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
});

// App do Entregador (E0) — token de push (FCM) do aparelho do entregador. Só nuvem.
export const entregadorDispositivo = pgTable('entregador_dispositivo', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  colaboradorId: uuid('colaborador_id').notNull(),
  fcmToken: text('fcm_token').notNull(),
  plataforma: text('plataforma'), // android | ios
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
  atualizadoEm: timestamp('atualizado_em', { withTimezone: true }).notNull().defaultNow(),
});

// App do Entregador (E4 auto) — cache das coords do pedido + flag do alerta de chegada.
export const entregadorChegada = pgTable('entregador_chegada', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  pedidoId: uuid('pedido_id').notNull().unique(),
  lat: numeric('lat'),
  lng: numeric('lng'),
  avisada: boolean('avisada').notNull().default(false),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
});

// App do Entregador (E2) — pings de GPS durante entrega ativa. Só nuvem.
export const entregadorLocalizacao = pgTable('entregador_localizacao', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  colaboradorId: uuid('colaborador_id').notNull(),
  lat: numeric('lat').notNull(),
  lng: numeric('lng').notNull(),
  precisao: numeric('precisao'),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
});

// Rastreio "latest-only" (mig 222): 1 linha por entregador, UPSERTada a cada ping — substitui o
// INSERT-por-ping da entregador_localizacao (que crescia). Todos os usos leem só a última posição.
export const entregadorPosicao = pgTable('entregador_posicao', {
  colaboradorId: uuid('colaborador_id').primaryKey(),
  tenantId: uuid('tenant_id').notNull(),
  lat: numeric('lat').notNull(),
  lng: numeric('lng').notNull(),
  precisao: numeric('precisao'),
  atualizadoEm: timestamp('atualizado_em', { withTimezone: true }).notNull().defaultNow(),
});

// Fila de entregadores por unidade (mig 223, Frente 2). Só o 1º 'aguardando' puxa pedido; ao
// iniciar as entregas vira 'em_entrega'; ao concluir todas, re-entra na fila.
export const entregadorFila = pgTable('entregador_fila', {
  colaboradorId: uuid('colaborador_id').primaryKey(),
  tenantId: uuid('tenant_id').notNull(),
  unidadeId: uuid('unidade_id'),
  status: text('status').notNull().default('aguardando'), // aguardando | em_entrega
  entrouEm: timestamp('entrou_em', { withTimezone: true }).notNull().defaultNow(),
  atualizadoEm: timestamp('atualizado_em', { withTimezone: true }).notNull().defaultNow(),
});

// App do Entregador (E5) — modelo de pagamento por loja (1 por tenant). Só nuvem.
// modelo: diaria_taxas | so_diaria | so_taxas | so_taxa_fixa | diaria_taxas_fixas
export const entregadorConfig = pgTable('entregador_config', {
  tenantId: uuid('tenant_id').primaryKey(),
  modelo: text('modelo').notNull().default('diaria_taxas'),
  diariaCentavos: integer('diaria_centavos').notNull().default(0),
  taxaEntregaCentavos: integer('taxa_entrega_centavos').notNull().default(0),
  taxaFixaCentavos: integer('taxa_fixa_centavos').notNull().default(0),
  baseTaxa: text('base_taxa').notNull().default('real'), // real (taxa do pedido) | fixa (mig 207)
  periodicidade: text('periodicidade').notNull().default('dia'), // dia | semana | quinzena (mig 207)
  maxPedidosEntregador: integer('max_pedidos_entregador').notNull().default(1), // lote da saída multi-parada (mig 210)
  raioChegadaM: integer('raio_chegada_m').notNull().default(70), // geofence do aviso de chegada
  documentosTravam: boolean('documentos_travam').notNull().default(false), // documento do motofrete vencido: só avisa × trava (mig 594)
  atualizadoEm: timestamp('atualizado_em', { withTimezone: true }).notNull().defaultNow(),
});

// Saída / roteiro (mig 210) — lote de pedidos atribuído a um entregador numa viagem,
// com paradas em ordem otimizada. Só nuvem.
export const entregadorSaida = pgTable('entregador_saida', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  colaboradorId: uuid('colaborador_id').notNull(),
  status: text('status').notNull().default('em_rota'), // montando | em_rota | concluida
  totalParadas: integer('total_paradas').notNull().default(0),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
  concluidaEm: timestamp('concluida_em', { withTimezone: true }),
});

// App do Entregador (E5) — fechamento de pagamento por entregador/dia (append-only).
export const entregadorFechamento = pgTable('entregador_fechamento', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  colaboradorId: uuid('colaborador_id').notNull(),
  dataRef: text('data_ref').notNull(), // YYYY-MM-DD (dia de referência)
  modelo: text('modelo').notNull(),
  entregas: integer('entregas').notNull().default(0),
  diariaCentavos: integer('diaria_centavos').notNull().default(0),
  taxasCentavos: integer('taxas_centavos').notNull().default(0),
  totalCentavos: integer('total_centavos').notNull().default(0),
  periodoInicio: date('periodo_inicio'), // fechamento por período (mig 207)
  periodoFim: date('periodo_fim'),
  baseTaxa: text('base_taxa'), // real | fixa (mig 207)
  lancamentoCaixaId: uuid('lancamento_caixa_id'), // a sangria gerada no pagamento (mig 207)
  criadoPor: uuid('criado_por'),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
});

// App do Entregador (E5) — perfil de pagamento POR entregador (colaborador).
// Sobrepõe o padrão da loja (entregadorConfig). Só nuvem.
export const entregadorPerfilPagamento = pgTable('entregador_perfil_pagamento', {
  tenantId: uuid('tenant_id').notNull(),
  colaboradorId: uuid('colaborador_id').primaryKey(),
  modelo: text('modelo').notNull().default('diaria_taxas'),
  diariaCentavos: integer('diaria_centavos').notNull().default(0),
  taxaEntregaCentavos: integer('taxa_entrega_centavos').notNull().default(0),
  taxaFixaCentavos: integer('taxa_fixa_centavos').notNull().default(0),
  baseTaxa: text('base_taxa').notNull().default('real'), // real | fixa (mig 207)
  periodicidade: text('periodicidade').notNull().default('dia'), // dia | semana | quinzena (mig 207)
  atualizadoEm: timestamp('atualizado_em', { withTimezone: true }).notNull().defaultNow(),
});

// App do Entregador (Fase 4) — preferência do PRÓPRIO entregador (opt-in): compartilhar
// o nome/contato dele no aviso de chegada ao cliente. Só nuvem. Default = não compartilha.
export const entregadorPreferencia = pgTable('entregador_preferencia', {
  colaboradorId: uuid('colaborador_id').primaryKey(),
  tenantId: uuid('tenant_id').notNull(),
  compartilhaContato: boolean('compartilha_contato').notNull().default(false),
  atualizadoEm: timestamp('atualizado_em', { withTimezone: true }).notNull().defaultNow(),
});

// ===== Licença / revenda / frota (edge appliance) =====
export const revenda = pgTable('revenda', {
  id: uuid('id').primaryKey().defaultRandom(),
  nome: text('nome').notNull(),
  ativo: boolean('ativo').notNull().default(true),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
});

// Ativação/licença por loja: o token que a revenda emite; base do lease assinado.
export const ativacao = pgTable('ativacao', {
  id: uuid('id').primaryKey().defaultRandom(),
  revendaId: uuid('revenda_id'),
  tenantId: uuid('tenant_id'),
  tokenHash: text('token_hash').notNull().unique(),
  ramo: text('ramo').notNull().default('food_service'),
  plano: text('plano').notNull().default('basico'),
  modulos: jsonb('modulos').notNull().default('[]'),
  trial: boolean('trial').notNull().default(false),
  validadeAte: timestamp('validade_ate', { withTimezone: true }),
  status: text('status').notNull().default('emitido'), // emitido | ativado | suspenso | revogado
  deviceFingerprint: text('device_fingerprint'),
  // Controle de instalação anti-clone (F3, mig 220) — CLOUD-ONLY (ativacao não sincroniza):
  reauthAtivo: boolean('reauth_ativo').notNull().default(false), // trava opt-in
  reauthMetodo: text('reauth_metodo').notNull().default('email'), // 'email' | 'totp'
  reauthTotpSecret: text('reauth_totp_secret'), // base32 do app; null = não enrolado
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
  ativadoEm: timestamp('ativado_em', { withTimezone: true }),
  atualizadoEm: timestamp('atualizado_em', { withTimezone: true }).notNull().defaultNow(),
});

// Pedidos de re-autorização de instalação (F3, mig 220) — mover o edge p/ máquina nova
// exige 2º fator (código e-mail OU TOTP). CLOUD-ONLY.
export const reautorizacaoEdge = pgTable('reautorizacao_edge', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  unidadeId: uuid('unidade_id'),
  fingerprintNovo: text('fingerprint_novo').notNull(),
  metodo: text('metodo').notNull().default('email'), // 'email' | 'totp'
  codigoHash: text('codigo_hash'),
  expiraEm: timestamp('expira_em', { withTimezone: true }),
  tentativas: integer('tentativas').notNull().default(0),
  status: text('status').notNull().default('pendente'), // pendente | aprovada | expirada
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
  confirmadoEm: timestamp('confirmado_em', { withTimezone: true }),
});

// Token de integração POR LOJA: tabela `integracao_token_loja` (mig 295, SÓ NUVEM), lida por
// SQL em `modules/integracao-api/integracao-token.service.ts`. A antiga `integracao_token`
// declarada aqui (sem migration no git e sem uso no código) saiu na trilha C — não reaproveitar
// o nome: ela pode existir na nuvem com as colunas velhas.

// Cadastro pendente de verificação de e-mail (landing). A conta real só nasce após
// confirmar o código de 6 dígitos → e-mail inválido não queima o CNPJ (mig 193).
export const cadastroPendente = pgTable('cadastro_pendente', {
  id: uuid('id').primaryKey().defaultRandom(),
  email: text('email').notNull(),
  cnpj: text('cnpj').notNull(),
  codigoHash: text('codigo_hash').notNull(),
  payload: jsonb('payload').notNull(),
  tentativas: integer('tentativas').notNull().default(0),
  expiraEm: timestamp('expira_em', { withTimezone: true }).notNull(),
  reenviadoEm: timestamp('reenviado_em', { withTimezone: true }),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
});

// Telemetria da frota: heartbeat do edge → painel da revenda.
export const edgeHeartbeat = pgTable('edge_heartbeat', {
  id: uuid('id').primaryKey().defaultRandom(),
  ativacaoId: uuid('ativacao_id'),
  tenantId: uuid('tenant_id'),
  unidadeId: uuid('unidade_id'), // saúde POR LOJA (matriz≠filial) — mig 219
  versao: text('versao'),
  estado: text('estado'),
  ultimoSync: timestamp('ultimo_sync', { withTimezone: true }),
  discoLivreMb: integer('disco_livre_mb'),
  clientes: integer('clientes'),
  fingerprint: text('fingerprint'), // hash do MachineGuid — base do controle de instalação (F3)
  saude: jsonb('saude'), // status dos 5 serviços + uptime + restore + impressora + ram — mig 219
  erro: text('erro'),
  recebidoEm: timestamp('recebido_em', { withTimezone: true }).notNull().defaultNow(),
});

// ===== TEF — pagamento integrado (Fase I) =====
export const tefConfig = pgTable('tef_config', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id'),
  ativo: boolean('ativo').notNull().default(false),
  provedor: text('provedor').notNull().default('mock'), // mock | sitef | paygo | stone
  terminalId: text('terminal_id'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const pagamentoTef = pgTable('pagamento_tef', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id'),
  comandaId: uuid('comanda_id'),
  valor: numeric('valor').notNull().default('0'),
  forma: text('forma').notNull().default('credito'), // credito | debito | pix
  parcelas: integer('parcelas').notNull().default(1),
  status: text('status').notNull().default('pendente'), // pendente | processando (o agente reservou, FIN-R2-27) | aprovado | negado | cancelado
  nsu: text('nsu'),
  autorizacao: text('autorizacao'),
  bandeira: text('bandeira'),
  provedor: text('provedor'),
  mensagem: text('mensagem'),
  criadoPorId: uuid('criado_por_id'),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
  processadoEm: timestamp('processado_em', { withTimezone: true }),
  canceladoEm: timestamp('cancelado_em', { withTimezone: true }),
  // A reserva do agente por LOTE (FIN-R3-02, mig 523): o lote que o agente grava antes de pedir, quando reservou e quando
  // confirmou o recebimento. A reserva sem confirmação há 2 min volta para a fila.
  reservaLote: text('reserva_lote'),
  reservadoEm: timestamp('reservado_em', { withTimezone: true }),
  reservaConfirmadaEm: timestamp('reserva_confirmada_em', { withTimezone: true }),
  // A PARCELA DA VENDA desta cobrança (FIN-R10-01, mig 535): a chave da venda e a posição da parte, lidas da chave da cobrança
  // (`<venda>:p<parte>:<tentativa>`). Uma cobrança apta (em curso ou aprovada) por parcela — duas abas não cobram duas vezes.
  chaveVenda: text('chave_venda'),
  parcela: integer('parcela'),
});

// ===== Cardápio digital / QR (Fase J) =====
export const cardapioConfig = pgTable('cardapio_config', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id'),
  token: text('token').notNull().unique(),
  ativo: boolean('ativo').notNull().default(false),
  modo: text('modo').notNull().default('mesa'), // mesa | retirada | totem
  nomePublico: text('nome_publico'),
  tema: text('tema').notNull().default('claro'), // claro | escuro | auto (Etapa 5)
  menuTheme: text('menu_theme').notNull().default('classic'), // template (galeria|balcao|oferta|fluxo); valor antigo = padrão, ver `cardapio/menu-themes.ts`
  // Personalização do tema (botão "Editar tema"): { corPrimaria, mostrarDestaques,
  // mostrarBanner, mostrarUltimos, bannerIntervalo }. Vazio = defaults no código.
  temaConfig: jsonb('tema_config').notNull().default('{}'),
  // Loja / tema (Fase L2)
  ramo: text('ramo').notNull().default('food'), // food|varejo|industria|servicos
  logoEmoji: text('logo_emoji'),
  subtitulo: text('subtitulo'),
  aberto: boolean('aberto').notNull().default(true),
  tempoEntregaMin: integer('tempo_entrega_min'),
  tempoRetiradaMin: integer('tempo_retirada_min'), // estimativa de preparo p/ retirada
  pedidoMinimo: numeric('pedido_minimo'),
  avaliacao: numeric('avaliacao'),
  freteGratisAcima: numeric('frete_gratis_acima'),
  pagamentos: jsonb('pagamentos').notNull().default('[]'),
  // PIX: gateway primário (o outro é fallback). null = mercadopago (mig 173).
  pixGatewayPrioritario: text('pix_gateway_prioritario'), // 'mercadopago' | 'pagseguro' | null
  fidelidadeAtiva: boolean('fidelidade_ativa').notNull().default(false),
  whatsapp: text('whatsapp'),
  parcelasMax: integer('parcelas_max'), // varejo (L4)
  autoKds: boolean('auto_kds').notNull().default(true), // envia pedido direto ao KDS
  formasCartao: jsonb('formas_cartao').notNull().default('[]'), // rótulos de cartão aceitos
  // Loja / contatos (Fase config)
  logoRef: text('logo_ref'),
  documento: text('documento'), // cpf/cnpj
  responsavelNome: text('responsavel_nome'),
  responsavelContato: text('responsavel_contato'),
  contatoLoja: text('contato_loja'),
  instagram: text('instagram'),
  site: text('site'),
  // Endereço da loja
  endCep: text('end_cep'),
  endRua: text('end_rua'),
  endNumero: text('end_numero'),
  endBairro: text('end_bairro'),
  endCidade: text('end_cidade'),
  endEstado: text('end_estado'),
  endReferencia: text('end_referencia'),
  endComplemento: text('end_complemento'),
  endLat: numeric('end_lat'),
  endLng: numeric('end_lng'),
  // Área de atendimento: 'bairro' | 'raio' (exclusivos) + faixas de raio
  areaModo: text('area_modo').notNull().default('bairro'),
  raios: jsonb('raios').notNull().default('[]'), // [{ateKm, taxa}]
  // Tipos de pedido (independentes)
  tipoDelivery: boolean('tipo_delivery').notNull().default(true),
  tipoRetirada: boolean('tipo_retirada').notNull().default(false),
  tipoLocal: boolean('tipo_local').notNull().default(false),
  // Horários de funcionamento (jsonb). horarioUnico=true: `horarios` vale p/ os dois
  // tipos; false: retirada/local usa `horariosRetirada` (mig 160).
  horarios: jsonb('horarios').notNull().default('[]'),
  horariosRetirada: jsonb('horarios_retirada').notNull().default('[]'),
  horarioUnico: boolean('horario_unico').notNull().default(true),
  // Até que horas o BALCÃO vende em cada noite (mig 652), no formato de `horarios`: só o atendente virtual usa; vazio = não fala dele.
  horariosBalcao: jsonb('horarios_balcao').notNull().default('[]'),
  // A frase de cautela dos alérgenos (mig 454, A9): null = a padrão de `common/alergenos.ts`.
  alergenosCautela: text('alergenos_cautela'),
  // Robô de auto atendimento (mensagens; IA depois)
  roboAtivo: boolean('robo_ativo').notNull().default(false),
  roboSaudacao: text('robo_saudacao'),
  roboAusencia: text('robo_ausencia'),
  roboPrompt: text('robo_prompt'), // base de conhecimento (futuro LLM)
  roboMensagens: jsonb('robo_mensagens').notNull().default('[]'), // [{gatilho, resposta}]
  roboPausados: jsonb('robo_pausados').notNull().default('[]'), // números com robô pausado (humano assumiu) — mig 138
  evolutionInstancia: text('evolution_instancia'), // instância WhatsApp (chave do bot multi-tenant)
  marketingInstancia: text('marketing_instancia'), // 2º WhatsApp p/ campanhas (F5b) — só envio, sem bot
  evolutionNumero: text('evolution_numero'), // número conectado (quando pareado)
  // Provedor de WhatsApp DESTA loja (mig 214). 'evolution' = pareamento por QR (nao
  // oficial); 'cloud' = API oficial da Meta. Default mantem toda loja existente como
  // esta. As colunas wa_cloud_* so valem quando provedor='cloud'.
  provedor: text('provedor').notNull().default('evolution'), // evolution | cloud
  // Phone Number ID da Meta: CHAVE MULTI-TENANT do webhook (a URL de callback e uma so
  // para todas as lojas; quem desambigua e o metadata.phone_number_id do payload).
  waCloudPhoneId: text('wa_cloud_phone_id'),
  waCloudWabaId: text('wa_cloud_waba_id'), // WABA dona do numero (Cenario B: e do lojista)
  waCloudNumero: text('wa_cloud_numero'), // numero em si, para exibir na tela
  waRetencaoDias: integer('wa_retencao_dias'), // retenção do histórico WhatsApp Cloud em dias (mig 234; null/0 = ilimitado)
  waMsgLimit: integer('wa_msg_limit'), // limite de conversas iniciadas/24h (cache do webhook business_capability_update; mig 238)
  waMsgLimitEm: timestamp('wa_msg_limit_em', { withTimezone: true }), // quando o limite foi atualizado pela última vez
  // Regras de estorno/empilhamento de desconto (mig 125) — a loja configura.
  cancelamentoEstornaCashback: boolean('cancelamento_estorna_cashback').notNull().default(true),
  cupomBloqueiaComResgate: boolean('cupom_bloqueia_com_resgate').notNull().default(false),
  cupomMaxCashbackCent: integer('cupom_max_cashback_cent'), // null = sem limite
  fidelidadeIntervaloHoras: integer('fidelidade_intervalo_horas').notNull().default(3),
  // Código de entrega (mig 348): desligado, o pedido NOVO nasce sem código (gatilho no banco); os em andamento seguem.
  usarCodigoEntrega: boolean('usar_codigo_entrega').notNull().default(true),
  // "Cheguei" na retirada (mig 354): nasce desligado. Perguntar onde, avisar em todas as telas e avisar de novo (3/5/10).
  chegueiAtivo: boolean('cheguei_ativo').notNull().default(false),
  chegueiPerguntarOnde: boolean('cheguei_perguntar_onde').notNull().default(true),
  chegueiTodasTelas: boolean('cheguei_todas_telas').notNull().default(true),
  chegueiDeNovoMin: integer('cheguei_de_novo_min').notNull().default(5),
  // Pedido IGUAL em até 30 min (mig 360): nasce ligado, 30 min (decisão 1 do dono, 03/11/2026).
  pedidoRepetidoAtivo: boolean('pedido_repetido_ativo').notNull().default(true),
  pedidoRepetidoMin: integer('pedido_repetido_min').notNull().default(30),
  // A retirada que ninguém busca (mig 629): o aviso, o caso e o bloqueio nascem desligados; o contador do cartão vale sempre.
  retiradaAvisaCliente: boolean('retirada_avisa_cliente').notNull().default(false),
  retiradaAbreCaso: boolean('retirada_abre_caso').notNull().default(false),
  retiradaPrazo1Min: integer('retirada_prazo1_min').notNull().default(10),
  retiradaPrazo2Min: integer('retirada_prazo2_min').notNull().default(20),
  retiradaContaDe: text('retirada_conta_de').notNull().default('prometida'), // 'prometida' | 'pronto'
  retiradaBloqueia: boolean('retirada_bloqueia').notNull().default(false),
  retiradaBloqueiaCom: integer('retirada_bloqueia_com').notNull().default(3),
  retiradaBloqueadoPagaAntes: boolean('retirada_bloqueado_paga_antes').notNull().default(false),
  // Os pedidos do Anota AI (mig 652): o "ficou pronto" da retirada pelo WhatsApp e a conferência do endereço. Nascem desligados.
  anotaaiAvisaPronto: boolean('anotaai_avisa_pronto').notNull().default(false),
  anotaaiConfereArea: boolean('anotaai_confere_area').notNull().default(false),
  // A pausa dos pedidos, F2 (mig 393): o painel avisa N min antes de reabrir (0 = não avisa) com o som escolhido.
  pausaAvisoMin: integer('pausa_aviso_min').notNull().default(5),
  pausaSom: text('pausa_som').notNull().default('bipe'),
  // F3 (mig 394): a mensagem pronta ao cliente durante a pausa ({nome} {motivo} {volta}); nulo = o texto padrão.
  pausaMensagem: text('pausa_mensagem'),
  // F4 (mig 396): o cliente que insiste (ou não entendeu) recebe a resposta do robô em áudio, 1× por pausa, só no WhatsApp.
  pausaAudio: boolean('pausa_audio').notNull().default(true),
  // Modo Encomenda (mig 186) — OPT-IN: pedido para data futura + regras.
  encomendaAtiva: boolean('encomenda_ativa').notNull().default(false),
  encomendaAntecedenciaHoras: integer('encomenda_antecedencia_horas').notNull().default(24),
  encomendaHorizonteDias: integer('encomenda_horizonte_dias').notNull().default(30),
  encomendaCorte: time('encomenda_corte'), // hora de corte — FIM da janela (opcional)
  encomendaCorteInicio: time('encomenda_corte_inicio'), // INÍCIO da janela de corte (mig 231)
  encomendaCapacidadeDia: integer('encomenda_capacidade_dia'), // máx./dia (null = ilimitado)
  // Sinal + cancelamento da encomenda — regra BASE (mig 187). Faixas por qtd em
  // encomenda_regra_sinal sobrepõem esta base.
  encomendaExigeSinal: boolean('encomenda_exige_sinal').notNull().default(false),
  encomendaSinalPct: numeric('encomenda_sinal_pct'), // % do sinal (base)
  encomendaCancelHoras: integer('encomenda_cancel_horas'), // horas p/ cancelar com reembolso (base)
  // Pedido agendado (mig 455, D4 — `common/pedido-agendado.ts`): ligado (nasce desligado), antecedência mínima com a loja
  // aberta, até quantos dias à frente e o limite por janela de 15 min (null = sem limite).
  agendadoAtivo: boolean('agendado_ativo').notNull().default(false),
  agendadoAntecedenciaMin: integer('agendado_antecedencia_min').notNull().default(45),
  agendadoDias: integer('agendado_dias').notNull().default(1),
  agendadoLimiteJanela: integer('agendado_limite_janela').default(4),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// ===== Números de WhatsApp por PAPEL × PROVEDOR (mig 225) =====
// Substitui (sem remover) as colunas de WhatsApp de cardapio_config. 1 número por
// (loja, papel): 'principal' (chatbot só responde) e 'marketing' (disparo). O mesmo
// número pode ocupar os 2 papéis (2 linhas). @cloud-only — o edge não envia WhatsApp.
export const whatsappNumero = pgTable('whatsapp_numero', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id'), // null = configuração da rede/tenant
  papel: text('papel').notNull(), // 'principal' | 'marketing'
  provedor: text('provedor').notNull().default('evolution'), // 'evolution' | 'cloud'
  numero: text('numero'), // E.164 p/ exibir
  instancia: text('instancia'), // instância Evolution (null no cloud)
  phoneId: text('phone_id'), // phone_number_id do Cloud (null no evolution)
  wabaId: text('waba_id'), // WABA id do Cloud (null no evolution)
  status: text('status').notNull().default('desconectado'), // desconectado|conectando|conectado|erro
  verificado: boolean('verificado').notNull().default(false),
  termoAceito: text('termo_aceito'), // versão do termo aceito
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// ===== Sinal da encomenda — regras por faixa de quantidade (mig 187) =====
export const encomendaRegraSinal = pgTable('encomenda_regra_sinal', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id'),
  minItens: integer('min_itens').notNull().default(1),
  maxItens: integer('max_itens'), // null = sem teto
  exigeSinal: boolean('exige_sinal').notNull().default(true),
  sinalPct: numeric('sinal_pct').notNull().default('50'),
  cancelHoras: integer('cancel_horas'), // prazo de cancelamento com reembolso (horas)
  ordem: integer('ordem').notNull().default(0),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// ===== Recorrência leve de encomenda (mig 190) =====
export const encomendaRecorrencia = pgTable('encomenda_recorrencia', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id'),
  clienteId: uuid('cliente_id'),
  tipo: text('tipo').notNull().default('retirada'), // retirada | entrega
  endereco: jsonb('endereco'), // snapshot do endereço (entrega)
  formaPagamento: text('forma_pagamento'),
  itens: jsonb('itens').notNull().default('[]'), // snapshot dos itens
  dias: jsonb('dias').notNull().default('[]'), // dias da semana [0..6]
  hora: text('hora'), // 'HH:MM'
  inicio: date('inicio'),
  fim: date('fim'), // null = sem fim
  antecedenciaDias: integer('antecedencia_dias').notNull().default(2),
  status: text('status').notNull().default('ativa'), // ativa | pausada | cancelada
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// ===== Faixa de preço por volume (B2B, Fase L1) =====
export const produtoFaixaPreco = pgTable('produto_faixa_preco', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  produtoId: uuid('produto_id')
    .notNull()
    .references(() => produto.id, { onDelete: 'cascade' }),
  qtdMin: integer('qtd_min').notNull().default(1),
  preco: numeric('preco').notNull().default('0'), // legado (mig 042); não usado no modo %
  descontoPct: numeric('desconto_pct'), // % de desconto da faixa (mig 184)
  ordem: integer('ordem').notNull().default(0),
});

// ===== Loja checkout (Fase L3) =====
export const cardapioBairro = pgTable('cardapio_bairro', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id'),
  nome: text('nome').notNull(),
  taxa: numeric('taxa').notNull().default('0'),
  ativo: boolean('ativo').notNull().default(true),
  ordem: integer('ordem').notNull().default(0),
});

// Área de entrega DESENHADA NO MAPA (mig 425): `cardapio_config.area_modo = 'mapa'`. Onde duas se cruzam, vale a de menor
// `ordem`; fora de todas (ou só em área pausada), o pedido de entrega não sai (`cardapio/area-de-entrega.ts`).
export const cardapioAreaEntrega = pgTable('cardapio_area_entrega', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id'),
  nome: text('nome').notNull(),
  poligono: jsonb('poligono').notNull(), // [[lat, lng], ...] — 3 a 300 pontos
  taxa: numeric('taxa', { precision: 10, scale: 2 }).notNull().default('0'),
  tempoMin: integer('tempo_min'),
  tempoMax: integer('tempo_max'),
  pedidoMinimo: numeric('pedido_minimo', { precision: 10, scale: 2 }),
  freteGratisAcima: numeric('frete_gratis_acima', { precision: 10, scale: 2 }),
  cor: text('cor'),
  ativo: boolean('ativo').notNull().default(true),
  ordem: integer('ordem').notNull().default(0),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
  atualizadoEm: timestamp('atualizado_em', { withTimezone: true }).notNull().defaultNow(),
});

// ===== Integrações com apps externos (credenciais por canal) =====
export const integracao = pgTable('integracao', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id'),
  canal: text('canal').notNull(), // ifood | ubereats | rappi | 99food | outro
  ativo: boolean('ativo').notNull().default(false),
  merchantId: text('merchant_id'),
  clientId: text('client_id'),
  clientSecret: text('client_secret'), // secret — não retorna no GET
  token: text('token'), // secret — não retorna no GET
  config: jsonb('config').notNull().default('{}'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// ===== Chamados de atendimento (handoff robô → humano) =====
export const atendimentoChamado = pgTable('atendimento_chamado', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id'),
  tipo: text('tipo').notNull().default('humano'), // mudanca | erro | humano | outro
  cliente: text('cliente'),
  telefone: text('telefone'),
  pedidoNumero: text('pedido_numero'),
  pedidoId: uuid('pedido_id'), // pedido ligado (cancelamento/alteração pelo cardápio)
  mensagem: text('mensagem'),
  // 'normal' | 'urgente' (mig 343): cliente irritado → o robô abre urgente; a tela põe na frente, em vermelho.
  prioridade: text('prioridade').notNull().default('normal'),
  status: text('status').notNull().default('aberto'), // aberto | resolvido
  decisao: text('decisao'), // aceito | recusado | null (veredito do cancelamento)
  resolvidoPorId: uuid('resolvido_por_id'),
  resolvidoEm: timestamp('resolvido_em', { withTimezone: true }),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
  // Caso de fila (mig 350, central de atendimento): quem pegou (NULL = na fila), quando pegou, desde quando espera o
  // cliente (NULL = não espera), de onde veio e até quando a loja tem de responder (disputa do iFood, pedido da 99).
  responsavelId: uuid('responsavel_id'),
  pegoEm: timestamp('pego_em', { withTimezone: true }),
  aguardandoDesde: timestamp('aguardando_desde', { withTimezone: true }),
  canal: text('canal'), // whatsapp | cardapio | anotaai | ifood | 99food (NULL = chamado antigo)
  prazoEm: timestamp('prazo_em', { withTimezone: true }),
  // O que a plataforma mandou e o que a loja respondeu (mig 351: disputa do iFood, pedido da 99) e o id do caso NA
  // plataforma (único por empresa e canal — o mesmo evento não abre outro caso).
  detalhe: jsonb('detalhe'),
  externoId: text('externo_id'),
  // A TRIAGEM (mig 534; `common/triagem.ts`): o nível de base (1 Imediato … 5 Não urgente — gravado ao abrir ou à mão; null =
  // caso de antes), o que a IA propôs e por quê, os sinais conferidos, desde quando o relógio do alvo conta e a última
  // mudança à mão. O nível de AGORA (a espera, o prazo) é calculado na leitura — nada regrava a linha a cada minuto.
  nivel: smallint('nivel'),
  nivelIa: smallint('nivel_ia'),
  nivelIaMotivo: text('nivel_ia_motivo'),
  sinais: jsonb('sinais'),
  nivelDesde: timestamp('nivel_desde', { withTimezone: true }),
  nivelManual: jsonb('nivel_manual'),
});

// ===== Banners do cardápio digital =====
export const banner = pgTable('banner', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id'),
  imagemRef: text('imagem_ref').notNull(),
  titulo: text('titulo'),
  link: text('link'),
  ordem: integer('ordem').notNull().default(0),
  ativo: boolean('ativo').notNull().default(true),
  // O período opcional em que o banner aparece no cardápio (mig 482; dias da operação, vazio = sem limite).
  apareceDe: date('aparece_de'),
  apareceAte: date('aparece_ate'),
  // O texto que o Regem escreve por cima da imagem, a descrição para leitor de tela e a marca de imagem feita com IA (mig 485).
  textoTitulo: text('texto_titulo'),
  textoChamada: text('texto_chamada'),
  descricao: text('descricao'),
  feitoComIa: boolean('feito_com_ia').notNull().default(false),
  // O GIF feito a partir da imagem (mig 487); a `imagemRef` segue sendo a parada, para quem pediu menos movimento.
  imagemAnimadaRef: text('imagem_animada_ref'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const cupom = pgTable('cupom', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id'),
  codigo: text('codigo').notNull(),
  tipo: text('tipo').notNull().default('percentual'), // percentual | valor | fretegratis
  valor: numeric('valor').notNull().default('0'),
  tetoDesconto: numeric('teto_desconto'), // teto R$ do desconto percentual (null = sem teto)
  minimo: numeric('minimo'),
  ativo: boolean('ativo').notNull().default(true),
  validade: date('validade'),
  // Condicionais de uso (opcionais)
  somenteNovos: boolean('somente_novos').notNull().default(false), // só cliente sem pedido anterior
  maxPorCliente: integer('max_por_cliente'), // nº máx. de usos por cliente (null = ilimitado)
  minDiasSemCompra: integer('min_dias_sem_compra'), // cliente há > N dias sem comprar
  // Janela de validade + limite global + nome amigável (mig 232)
  validoDe: date('valido_de'), // início da validade (validade = fim)
  maxUsos: integer('max_usos'), // limite GLOBAL de usos (null = ilimitado)
  nome: text('nome'), // nome amigável (label "Nome / Código")
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// Uso do cupom por cliente (enforce max_por_cliente + histórico).
export const cupomUso = pgTable('cupom_uso', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  cupomId: uuid('cupom_id')
    .notNull()
    .references(() => cupom.id, { onDelete: 'cascade' }),
  clienteId: uuid('cliente_id'),
  telefone: text('telefone'),
  pedidoId: uuid('pedido_id'),
  usadoEm: timestamp('usado_em', { withTimezone: true }).notNull().defaultNow(),
});

// ===== Fidelidade (L5) =====
// Definição do plano: regra (qualificador) + meta + prêmio + prazo.
export const fidelidadePlano = pgTable('fidelidade_plano', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id'),
  nome: text('nome').notNull(),
  ativo: boolean('ativo').notNull().default(true),
  status: text('status').notNull().default('ativo'), // ativo | finalizando | encerrado
  qualificadorTipo: text('qualificador_tipo').notNull().default('qualquer'), // qualquer | categoria | produto
  qualificadorId: uuid('qualificador_id'), // categoria_produto.id ou produto.id (legado; compat)
  qualificadorIds: jsonb('qualificador_ids').notNull().default('[]'), // multi-categoria/produto (mig 233)
  pontosMeta: integer('pontos_meta').notNull().default(10),
  recompensaTipo: text('recompensa_tipo').notNull().default('percentual_proximo'), // percentual_proximo | percentual_produtos | valor_fixo
  recompensaValor: numeric('recompensa_valor').notNull().default('0'),
  recompensaProdutos: jsonb('recompensa_produtos').notNull().default('[]'),
  prazoResgateDias: integer('prazo_resgate_dias'), // null = indeterminado
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
});

// Saldo de pontos por plano por cliente (telefone).
export const fidelidadeCliente = pgTable('fidelidade_cliente', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  planoId: uuid('plano_id'),
  clienteId: uuid('cliente_id'),
  telefone: text('telefone').notNull(),
  nome: text('nome'),
  pontos: integer('pontos').notNull().default(0),
  atualizadoEm: timestamp('atualizado_em', { withTimezone: true }).notNull().defaultNow(),
});

// Dedupe: um pedido pontua no máx. 1 vez por plano.
export const fidelidadePonto = pgTable('fidelidade_ponto', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  planoId: uuid('plano_id')
    .notNull()
    .references(() => fidelidadePlano.id, { onDelete: 'cascade' }),
  telefone: text('telefone').notNull(),
  clienteId: uuid('cliente_id'),
  pedidoId: uuid('pedido_id'),
  estornado: boolean('estornado').notNull().default(false), // pedido cancelado
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
});

// Prêmio conquistado / resgatado (base do relatório).
export const fidelidadeResgate = pgTable('fidelidade_resgate', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  planoId: uuid('plano_id')
    .notNull()
    .references(() => fidelidadePlano.id, { onDelete: 'cascade' }),
  telefone: text('telefone').notNull(),
  clienteId: uuid('cliente_id'),
  ganhoEm: timestamp('ganho_em', { withTimezone: true }).notNull().defaultNow(),
  prazoEm: timestamp('prazo_em', { withTimezone: true }),
  resgatadoEm: timestamp('resgatado_em', { withTimezone: true }),
  pedidoId: uuid('pedido_id'), // pedido em que o prêmio foi USADO
  geradoPorPedidoId: uuid('gerado_por_pedido_id'), // pedido que GEROU o prêmio (rollback no cancelamento, mig 125)
  status: text('status').notNull().default('disponivel'), // disponivel | resgatado | usado | expirado
  // Quantos pontos o prêmio CUSTOU — a meta do plano quando ele foi gerado (PROMO-R1-30, mig 563). O saldo desconta este
  // número, não a meta de hoje: editar a meta vale só para os próximos prêmios. Nulo = linha antiga (vale a meta do plano).
  pontosCusto: integer('pontos_custo'),
  atualizadoEm: timestamp('atualizado_em', { withTimezone: true }).notNull().defaultNow(),
});

// Ajuste manual de pontos (mig 274): o gerente soma ou tira pontos na mão. Virou
// LANÇAMENTO em vez de escrita direta no saldo — assim entra na conta do recálculo,
// sincroniza com a nuvem e fica o histórico de quem mexeu no saldo do cliente.
export const fidelidadeAjuste = pgTable('fidelidade_ajuste', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  planoId: uuid('plano_id')
    .notNull()
    .references(() => fidelidadePlano.id, { onDelete: 'cascade' }),
  telefone: text('telefone').notNull(),
  clienteId: uuid('cliente_id'),
  delta: integer('delta').notNull(), // + adiciona | − retira
  motivo: text('motivo'),
  criadoPorId: uuid('criado_por_id'),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
  atualizadoEm: timestamp('atualizado_em', { withTimezone: true }).notNull().defaultNow(),
});

// ===== Cashback (concorre com Fidelidade) =====
export const cashbackPlano = pgTable('cashback_plano', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id'),
  tipo: text('tipo').notNull(), // valor | pontos
  ativo: boolean('ativo').notNull().default(true),
  status: text('status').notNull().default('ativo'), // ativo | finalizando | encerrado
  percentual: numeric('percentual'), // tipo valor
  base: text('base').notNull().default('total'), // total | sem_frete
  regras: jsonb('regras').notNull().default('[]'), // tipo pontos: [{ reais, pontos }]
  prazoResgateDias: integer('prazo_resgate_dias'),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
});

// Valor em pontos de cada produto (resgate no tipo pontos).
export const cashbackProdutoValor = pgTable('cashback_produto_valor', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  planoId: uuid('plano_id')
    .notNull()
    .references(() => cashbackPlano.id, { onDelete: 'cascade' }),
  produtoId: uuid('produto_id').notNull(),
  pontos: integer('pontos').notNull().default(0),
});

// Saldo do cliente por tipo (valor R$ ou pontos).
export const cashbackSaldo = pgTable('cashback_saldo', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  telefone: text('telefone').notNull(),
  clienteId: uuid('cliente_id'),
  tipo: text('tipo').notNull(), // valor | pontos
  saldo: numeric('saldo').notNull().default('0'),
  expiraEm: timestamp('expira_em', { withTimezone: true }),
  atualizadoEm: timestamp('atualizado_em', { withTimezone: true }).notNull().defaultNow(),
});

// Razão (ledger) — integridade/estorno.
export const cashbackMovimento = pgTable('cashback_movimento', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  telefone: text('telefone').notNull(),
  clienteId: uuid('cliente_id'),
  tipo: text('tipo').notNull(), // valor | pontos
  delta: numeric('delta').notNull(), // + crédito | - resgate/estorno
  origem: text('origem').notNull(), // credito | resgate | estorno | expiracao
  planoId: uuid('plano_id'),
  pedidoId: uuid('pedido_id'),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
});

// Vale de produto resgatado por pontos (abate no próximo pedido).
export const cashbackVale = pgTable('cashback_vale', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  telefone: text('telefone').notNull(),
  clienteId: uuid('cliente_id'),
  produtoId: uuid('produto_id'),
  descricao: text('descricao'),
  valor: numeric('valor').notNull().default('0'), // desconto equivalente
  status: text('status').notNull().default('disponivel'), // disponivel | usado
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
  pedidoId: uuid('pedido_id'),
});

// ─── Pedidos de manutenção (mig 134) — equipamento com defeito / lâmpada etc. ───
export const pedidoManutencao = pgTable('pedido_manutencao', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id'),
  equipamentoId: uuid('equipamento_id'), // opcional: aponta p/ equipamento cadastrado
  equipamentoRef: text('equipamento_ref'), // texto livre quando não há cadastro
  aparelhoId: uuid('aparelho_id'), // mig 627: o aparelho do cadastro único (`aparelho`); o de cima é o dos computadores
  titulo: text('titulo').notNull(),
  descricao: text('descricao'),
  fotos: jsonb('fotos').notNull().default('[]'), // refs de mídia (máx 3)
  prioridade: text('prioridade').notNull().default('normal'), // baixa|normal|alta|critica
  status: text('status').notNull().default('aberto'), // aberto|em_andamento|concluido_parcial|concluido|cancelado
  criadoPorId: uuid('criado_por_id'),
  responsavelId: uuid('responsavel_id'), // gerente delegado pelo C&O
  delegadoEm: timestamp('delegado_em', { withTimezone: true }),
  prazo15d: date('prazo_15d'), // criado + 15 dias
  alerta15dEm: timestamp('alerta_15d_em', { withTimezone: true }),
  decisao15d: text('decisao_15d'), // manter | concluir | excluir
  resolvidoEm: timestamp('resolvido_em', { withTimezone: true }),
  resolvidoPorId: uuid('resolvido_por_id'),
  motivo: text('motivo'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
});

// ─── Contador do tenant (mig 135) — destino do relatório de ponto no desligamento ─
export const contador = pgTable('contador', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  nome: text('nome').notNull(),
  whatsapp: text('whatsapp').notNull(),
  email: text('email'),
  ativo: boolean('ativo').notNull().default(true),
  cadastradoPorId: uuid('cadastrado_por_id'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// ─── Etiquetas de validade (mig 136) — RDC 216: manipulados/insumos abertos ───
export const etiquetaTemplate = pgTable('etiqueta_template', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id'),
  nome: text('nome').notNull().default('Padrão'),
  // [{campo:'produto',visivel:true,negrito:true}, ...]
  // campos: loja, produto, unidade, fabricacao, compra, status, validade, responsavel, lote
  campos: jsonb('campos').notNull().default('[]'),
  tamanho: text('tamanho').notNull().default('40x40'), // 40x40 | 60x40 | 40x25 (mm)
  codigoTipo: text('codigo_tipo').notNull().default('code128'), // nenhum | ean13 | code128 | qr
  modelo: text('modelo').notNull().default('classico'), // classico | moderno (mig 306)
  padrao: boolean('padrao').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const etiquetaValidade = pgTable('etiqueta_validade', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id'),
  produtoId: uuid('produto_id'),
  fichaId: uuid('ficha_id'),
  itemId: uuid('item_id'), // insumo de origem (mig 182) — p/ recalcular validade ao abrir
  loteId: uuid('lote_id'), // lote de origem (mig 246) — recall alcança o que já foi aberto
  substituidaPorId: uuid('substituida_por_id'), // etiqueta nova que a sobrepôs (mig 183)
  templateId: uuid('template_id'),
  descricao: text('descricao').notNull(), // snapshot do nome
  unidadeMedida: text('unidade_medida'),
  tipo: text('tipo').notNull().default('novo'), // novo (fechado) | usado (aberto)
  status: text('status').notNull().default('fechado'), // fechado | em_uso | baixado | vencido
  fabricacao: date('fabricacao'),
  compra: date('compra'),
  abertura: timestamp('abertura', { withTimezone: true }),
  validade: date('validade').notNull(),
  codigo: text('codigo'), // payload do código de barras/QR
  impressaEm: timestamp('impressa_em', { withTimezone: true }),
  baixadoEm: timestamp('baixado_em', { withTimezone: true }),
  baixadoPorId: uuid('baixado_por_id'),
  virouPerda: boolean('virou_perda'),
  desperdicioId: uuid('desperdicio_id'),
  criadoPorId: uuid('criado_por_id'),
  // A chave da última LEITURA do código que mudou a etiqueta (mig 530, EST-R3-04): a mesma leitura repetida devolve o que a 1ª fez.
  leituraChave: text('leitura_chave'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
  // A conversão do produto de REVENDA guardada na geração (mig 570, EST-R1-80): a etiqueta do produto ligado a um insumo
  // (`produto.item_id`) guarda o insumo em `item_id` e aqui quanto da unidade do estoque sai a cada unidade da etiqueta (o
  // `produto.item_fator` daquela hora). null = a etiqueta não é de revenda (a quantidade da perda já é a do insumo).
  itemFator: numeric('item_fator'),
});

// Acerto de contas do sub-PDV de salão (mig 143).
// O sub-PDV funciona como app de garçom: abre a mesa, lança os itens (que já vão
// para a produção) e recebe o pagamento ali. O valor NÃO entra sozinho no caixa —
// fica pendente até o garçom levar o dinheiro ao caixa responsável, que confere e
// dá baixa. Mesmo fluxo do entregador que volta com a comanda e o dinheiro.
export const acertoSubpdv = pgTable('acerto_subpdv', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  unidadeId: uuid('unidade_id'),
  comandaId: uuid('comanda_id'),
  mesaId: uuid('mesa_id'),
  subPdvId: uuid('sub_pdv_id'), // quem fechou (ponto de salão)
  caixaDestinoId: uuid('caixa_destino_id'), // a quem deve prestar contas
  valorCentavos: integer('valor_centavos').notNull().default(0),
  forma: text('forma'),
  recebidoCentavos: integer('recebido_centavos'), // o que o caixa conferiu
  diferencaCentavos: integer('diferenca_centavos').notNull().default(0),
  status: text('status').notNull().default('pendente'), // pendente | baixado | cancelado
  fechadoPorId: uuid('fechado_por_id'),
  fechadoEm: timestamp('fechado_em', { withTimezone: true }).notNull().defaultNow(),
  baixadoPorId: uuid('baixado_por_id'),
  baixadoEm: timestamp('baixado_em', { withTimezone: true }),
  caixaSessaoId: uuid('caixa_sessao_id'),
  observacao: text('observacao'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// Histórico das conversas de WhatsApp na API OFICIAL (mig 215, @cloud-only).
// A Meta não guarda histórico — entrega o evento uma vez e esquece. Sem esta tabela
// a loja migrada para o oficial perderia o chat do /delivery, que é onde o atendente
// assume a conversa. No Evolution isso não é preciso: ele mesmo guarda.
export const whatsappMensagem = pgTable('whatsapp_mensagem', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  telefone: text('telefone').notNull(), // só dígitos (cliente)
  direcao: text('direcao').notNull(), // entrada | saida
  tipo: text('tipo').notNull().default('text'),
  texto: text('texto'),
  midiaId: text('midia_id'), // id da mídia na Meta (baixável pelo proxy)
  wamid: text('wamid'), // id da mensagem na Meta — único por tenant (idempotência)
  status: text('status'), // só saída: accepted | sent | delivered | read | failed
  nomeContato: text('nome_contato'),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
});

// Robô calado numa conversa porque um humano assumiu (mig 342, @cloud-only). Uma linha por número
// (pela chave do telefone). `ate` nulo = só volta quando alguém retomar. Regras em
// modules/whatsapp/robo-pausa.ts.
export const roboPausa = pgTable('robo_pausa', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  telefone: text('telefone').notNull(),
  telefoneChave: text('telefone_chave').notNull(),
  ate: timestamp('ate', { withTimezone: true }),
  motivo: text('motivo').notNull(), // manual | atendente | app | retomado
  por: uuid('por'),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
  atualizadoEm: timestamp('atualizado_em', { withTimezone: true }).notNull().defaultNow(),
});

// Ajustes do robô de atendimento que não são do cardápio (mig 342, @cloud-only).
export const roboConfig = pgTable('robo_config', {
  tenantId: uuid('tenant_id')
    .primaryKey()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  pausaMinutos: integer('pausa_minutos').notNull().default(60), // 0 = até alguém retomar
  // Aviso automático de atraso ao cliente (mig 347): nasce desligado; a tolerância é além do tempo prometido.
  avisoAtraso: boolean('aviso_atraso').notNull().default(false),
  avisoAtrasoToleranciaMin: integer('aviso_atraso_tolerancia_min').notNull().default(10),
  // Lembrete do pedido que ficou pela metade no robô (mig 349): nasce desligado.
  lembreteCarrinho: boolean('lembrete_carrinho').notNull().default(false),
  // "O robô faz mudanças simples" no pedido já feito (mig 363): nasce LIGADO (decisão 3A); desligado → a equipe.
  mudaPedido: boolean('muda_pedido').notNull().default(true),
  // O cliente da 99 pelo WhatsApp da loja (mig 388): nasce desligado — rastreio, "chegando", "sem contato" e a posição.
  // O "já mandei" de cada aviso mora em `pedido_aviso_99` (mig 388; lida e gravada em SQL — DeliveryService).
  cliente99Whatsapp: boolean('cliente_99_whatsapp').notNull().default(false),
  // "Ler as fotos que o cliente manda" e "Mandar print de ajuda" (mig 442, grupo "Fotos do cliente"): nascem desligados.
  fotosLer: boolean('fotos_ler').notNull().default(false),
  printAjuda: boolean('print_ajuda').notNull().default(false),
  atualizadoEm: timestamp('atualizado_em', { withTimezone: true }).notNull().defaultNow(),
  atualizadoPor: uuid('atualizado_por'),
});

// As fotos do cliente lidas pela IA (mig 442, @cloud-only): uma linha por cliente e dia da loja — o limite (até 5 por
// dia, reservado na mesma instrução que confere o teto) e a ÚLTIMA descrição, que o caso aberto em seguida mostra em
// "O que a foto mostra". Só a descrição em texto, nunca a foto. Regras em `common/foto-do-cliente.ts`.
export const roboFotoLida = pgTable(
  'robo_foto_lida',
  {
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => empresa.id, { onDelete: 'cascade' }),
    telefoneChave: text('telefone_chave').notNull(),
    dia: date('dia').notNull(),
    lidas: smallint('lidas').notNull().default(0),
    ultimaTipo: text('ultima_tipo'),
    ultimaDescricao: text('ultima_descricao'),
    ultimaEm: timestamp('ultima_em', { withTimezone: true }),
  },
  (t) => ({ pk: primaryKey({ columns: [t.tenantId, t.telefoneChave, t.dia] }) }),
);

// "Já avisei este pedido do atraso" (mig 347, @cloud-only): gravado ANTES do envio — o aviso sai uma vez só.
export const pedidoAvisoAtraso = pgTable('pedido_aviso_atraso', {
  pedidoId: uuid('pedido_id').primaryKey(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  enviadoEm: timestamp('enviado_em', { withTimezone: true }).notNull().defaultNow(),
});

// O pedido montado pelo robô na conversa (mig 344, @cloud-only — Fase 5, F3). Um ABERTO por cliente (chave do
// telefone). Regras em modules/cardapio/robo-pedido.ts e robo-pedido.service.ts.
export const roboCarrinho = pgTable('robo_carrinho', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  telefone: text('telefone').notNull(),
  telefoneChave: text('telefone_chave').notNull(),
  clienteNome: text('cliente_nome'),
  itens: jsonb('itens').notNull().default('[]'),
  entrega: jsonb('entrega'),
  pagamento: jsonb('pagamento'),
  versao: integer('versao').notNull().default(0),
  status: text('status').notNull().default('aberto'), // aberto | registrado | cancelado
  pedidoId: uuid('pedido_id'),
  // mig 345 (F5): a versão cujo resumo para conferir o cliente recebeu; "só isso" (itens fechados); a observação geral.
  resumoVersao: integer('resumo_versao'),
  // mig 361: a versão para a qual o Regem perguntou do PEDIDO IGUAL (o "sim" só vale para ela).
  repetidoVersao: integer('repetido_versao'),
  // mig 431 (16/11, o documento do dono): a versão cujo resumo o CLIENTE confirmou — o toque em "Pode registrar", o "1" ou
  // um sim claro, anotado pelo Regem ao RECEBER a mensagem (antes da IA). Registrar exige = versao.
  confirmadoVersao: integer('confirmado_versao'),
  itensFechados: boolean('itens_fechados').notNull().default(false),
  observacao: text('observacao'),
  // mig 349: quando o lembrete do pedido parado saiu (gravado ANTES do envio — sai uma vez só).
  lembradoEm: timestamp('lembrado_em', { withTimezone: true }),
  // mig 363: a mudança do pedido JÁ FEITO que o cliente está conferindo (robo-mudanca.ts). Nulo = nenhuma.
  mudanca: jsonb('mudanca'),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
  atualizadoEm: timestamp('atualizado_em', { withTimezone: true }).notNull().defaultNow(),
});

// ===== O gasto do WhatsApp oficial (mig 445, @cloud-only; protótipo `mockups/regem-whatsapp-gasto.html`, 18/11/2026) =====
// O que a Meta informa (`pricing_analytics`), por dia no fuso da loja, conta, número, categoria e tipo de preço.
export const whatsappGasto = pgTable(
  'whatsapp_gasto',
  {
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => empresa.id, { onDelete: 'cascade' }),
    wabaId: text('waba_id').notNull(),
    numero: text('numero').notNull().default(''),
    dia: date('dia').notNull(),
    categoria: text('categoria').notNull(),
    tipo: text('tipo').notNull(),
    mensagens: integer('mensagens').notNull().default(0),
    custo: numeric('custo', { precision: 14, scale: 4 }).notNull().default('0'),
    lidoEm: timestamp('lido_em', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({ pk: primaryKey({ columns: [t.tenantId, t.wabaId, t.numero, t.dia, t.categoria, t.tipo] }) }),
);

// O gasto por dia e por modelo (`template_analytics`): o "De onde veio" da tela.
export const whatsappGastoModelo = pgTable(
  'whatsapp_gasto_modelo',
  {
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => empresa.id, { onDelete: 'cascade' }),
    wabaId: text('waba_id').notNull(),
    dia: date('dia').notNull(),
    modeloId: text('modelo_id').notNull(),
    modeloNome: text('modelo_nome').notNull(),
    categoria: text('categoria'),
    mensagens: integer('mensagens').notNull().default(0),
    custo: numeric('custo', { precision: 14, scale: 4 }).notNull().default('0'),
    lidoEm: timestamp('lido_em', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({ pk: primaryKey({ columns: [t.tenantId, t.wabaId, t.dia, t.modeloId] }) }),
);

// A situação da leitura de cada conta oficial: a última que deu certo, a última tentativa e o motivo da falha.
export const whatsappGastoLeitura = pgTable(
  'whatsapp_gasto_leitura',
  {
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => empresa.id, { onDelete: 'cascade' }),
    wabaId: text('waba_id').notNull(),
    lidoEm: timestamp('lido_em', { withTimezone: true }),
    tentouEm: timestamp('tentou_em', { withTimezone: true }),
    erro: text('erro'),
    moeda: text('moeda'),
    historicoAte: date('historico_ate'),
    modelosLidosEm: timestamp('modelos_lidos_em', { withTimezone: true }),
    fonteDoCusto: text('fonte_do_custo'),
    modelosErro: text('modelos_erro'),
  },
  (t) => ({ pk: primaryKey({ columns: [t.tenantId, t.wabaId] }) }),
);

// ===== Vencimentos, as regras por cidade (mig 605, @cloud-only) =====
// Da DISTRIBUIÇÃO: sem empresa e sem loja. Uma regra por papel e por lugar (Brasil, estado ou cidade pelo código do IBGE),
// com o prazo, a folga sugerida, a norma e o dia em que foi conferida. Quem escreve é o console (`modules/vencimento-regras`).
export const vencimentoRegra = pgTable('vencimento_regra', {
  id: uuid('id').primaryKey().defaultRandom(),
  tipo: text('tipo').notNull(),
  abrangencia: text('abrangencia').notNull(), // brasil | estado | cidade
  uf: text('uf'),
  codigoMunicipio: integer('codigo_municipio'),
  municipio: text('municipio'),
  prazoTipo: text('prazo_tipo').notNull(), // meses | dia_fixo | ultimo_dia_util | sem_validade | texto
  prazoMeses: integer('prazo_meses'),
  prazoDia: integer('prazo_dia'),
  prazoMes: integer('prazo_mes'),
  prazoTexto: text('prazo_texto'),
  folgaDias: integer('folga_dias'),
  norma: text('norma').notNull(),
  normaUrl: text('norma_url'),
  observacao: text('observacao'),
  conferidaEm: date('conferida_em'),
  conferidaPor: uuid('conferida_por'),
  conferidaPorNome: text('conferida_por_nome'),
  ativa: boolean('ativa').notNull().default(true),
  versao: integer('versao').notNull().default(1),
  criadoPorNome: text('criado_por_nome'),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
  atualizadoPorNome: text('atualizado_por_nome'),
  atualizadoEm: timestamp('atualizado_em', { withTimezone: true }).notNull().defaultNow(),
});

// ===== Vencimentos e cofre de documentos (mig 602, @cloud-only; protótipo `mockups/regem-vencimentos.html`, 21/12/2026) =====
// Os papéis da loja com as duas datas (a do papel e o último dia seguro = vence_em - folga_dias) e a trilha de cada um.
// O arquivo (bytea, até 10 MB) só pelo SQL do serviço (`modules/vencimentos`): aqui não há tipo de bytea.
export const vencimentoPapel = pgTable('vencimento_papel', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id')
    .notNull()
    .references(() => unidade.id, { onDelete: 'cascade' }),
  tipo: text('tipo').notNull(),
  categoria: text('categoria').notNull(),
  nome: text('nome').notNull(),
  numero: text('numero'),
  orgao: text('orgao'),
  observacao: text('observacao'),
  colaboradorId: uuid('colaborador_id'),
  venceEm: date('vence_em'),
  folgaDias: integer('folga_dias').notNull().default(0),
  quemCuidaId: uuid('quem_cuida_id'),
  quemAbre: text('quem_abre').notNull().default('loja'),
  situacao: text('situacao').notNull().default('guardado'),
  andamentoDesde: timestamp('andamento_desde', { withTimezone: true }),
  andamentoPor: uuid('andamento_por'),
  andamentoPorNome: text('andamento_por_nome'),
  // O auto de infração com a defesa entregue ou a multa paga (mig 617).
  encerradoComo: text('encerrado_como'),
  encerradoDia: date('encerrado_dia'),
  encerradoProtocolo: text('encerrado_protocolo'),
  encerradoEm: timestamp('encerrado_em', { withTimezone: true }),
  encerradoPor: uuid('encerrado_por'),
  encerradoPorNome: text('encerrado_por_nome'),
  arquivoNome: text('arquivo_nome'),
  arquivoMime: text('arquivo_mime'),
  arquivoBytes: integer('arquivo_bytes'),
  arquivoSha256: text('arquivo_sha256'),
  manutencaoId: uuid('manutencao_id'),
  substituiId: uuid('substitui_id'),
  substituidoEm: timestamp('substituido_em', { withTimezone: true }),
  criadoPor: uuid('criado_por'),
  criadoPorNome: text('criado_por_nome'),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
  atualizadoEm: timestamp('atualizado_em', { withTimezone: true }).notNull().defaultNow(),
  apagadoEm: timestamp('apagado_em', { withTimezone: true }),
  apagadoPor: uuid('apagado_por'),
});

export const vencimentoEvento = pgTable('vencimento_evento', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  papelId: uuid('papel_id')
    .notNull()
    .references(() => vencimentoPapel.id, { onDelete: 'cascade' }),
  acao: text('acao').notNull(),
  quemId: uuid('quem_id'),
  quemNome: text('quem_nome'),
  perfil: text('perfil'),
  detalhe: jsonb('detalhe').notNull().default({}),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
});

// AS MEDIDAS DA COZINHA (mig 622; `modules/cozinha`). Sincronizam nos dois sentidos com o servidor da loja, com o id de quem anota.
// `aparelho` = o cadastro único dos equipamentos da cozinha (a ficha da Manutenção entra nele; computador, tela e impressora são da
// `equipamento`). A medida, a versão das horas e a decisão só se acrescentam.
export const aparelho = pgTable('aparelho', {
  id: uuid('id').primaryKey(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id').notNull(),
  nome: text('nome').notNull(),
  tipo: text('tipo').notNull(), // a cozinha mede: frio | gelo | quente | balcao_frio; a Manutenção usa outros
  emUso: boolean('em_uso').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
  // A ficha (mig 627, `modules/manutencao`). A garantia é calculada da compra e dos meses, nunca gravada.
  marcaModelo: text('marca_modelo'),
  serie: text('serie'),
  compradoEm: date('comprado_em'),
  garantiaMeses: integer('garantia_meses'), // zero = sem garantia; nulo = ninguém disse
  btu: integer('btu'), // só o ar-condicionado
  etiquetaRef: text('etiqueta_ref'),
  veioDe: uuid('veio_de'), // mudou de loja: a linha dele na loja de antes
});

export const cozinhaConfig = pgTable('cozinha_config', {
  id: uuid('id').primaryKey(), // idConfigDaLoja('cozinha_config', …)
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id').notNull(),
  ligada: boolean('ligada').notNull().default(false),
  horasFrio: jsonb('horas_frio').notNull().default(['10:00', '17:00']),
  expostoMinutos: integer('exposto_minutos').notNull().default(120),
  deNovoMinutos: integer('de_novo_minutos').notNull().default(30),
  frioMax: numeric('frio_max', { precision: 4, scale: 1 }),
  guardarDias: integer('guardar_dias').notNull().default(180),
  oleoProdutos: jsonb('oleo_produtos').notNull().default([]),
  oleoInsumoId: uuid('oleo_insumo_id'),
  amostra: boolean('amostra').notNull().default(false),
  // Cardápio, etiqueta e entrega (mig 628).
  avisarEtiqueta: boolean('avisar_etiqueta').notNull().default(true),
  frasePacote: boolean('frase_pacote').notNull().default(false),
  pacoteImpressoraId: uuid('pacote_impressora_id'),
  mudadoPor: uuid('mudado_por'),
  mudadoPorNome: text('mudado_por_nome'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const cozinhaRotina = pgTable('cozinha_rotina', {
  id: uuid('id').primaryKey(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id').notNull(),
  aparelhoId: uuid('aparelho_id').notNull(),
  desde: timestamp('desde', { withTimezone: true }).notNull(),
  horas: jsonb('horas').notNull().default([]), // já resolvidas; vazia = não se mede
  limite: numeric('limite', { precision: 4, scale: 1 }), // o da loja, com o número dentro; nulo = o da regra do dia
  folgas: jsonb('folgas').notNull().default([]), // 0 = domingo
  horasProprias: jsonb('horas_proprias'),
  limiteProprio: numeric('limite_proprio', { precision: 4, scale: 1 }),
  servicoDe: text('servico_de'),
  servicoAte: text('servico_ate'),
  por: uuid('por'),
  porNome: text('por_nome'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const cozinhaMedida = pgTable('cozinha_medida', {
  id: uuid('id').primaryKey(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id').notNull(),
  aparelhoId: uuid('aparelho_id'),
  esfriamentoId: uuid('esfriamento_id'),
  valor: numeric('valor', { precision: 5, scale: 1 }).notNull(),
  lido: numeric('lido', { precision: 5, scale: 1 }),
  limite: numeric('limite', { precision: 4, scale: 1 }),
  limiteExclui: boolean('limite_exclui').notNull().default(false),
  fora: boolean('fora').notNull().default(false),
  medidoEm: timestamp('medido_em', { withTimezone: true }).notNull(),
  horaDoAparelho: boolean('hora_do_aparelho').notNull().default(false),
  margemMs: integer('margem_ms'),
  origem: text('origem').notNull().default('tela'), // tela | kds | foto | mister
  por: uuid('por'),
  porNome: text('por_nome'),
  registradoPor: uuid('registrado_por'),
  fotoRef: text('foto_ref'),
  corrigeId: uuid('corrige_id'),
  motivo: text('motivo'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const cozinhaDecisao = pgTable('cozinha_decisao', {
  id: uuid('id').primaryKey(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id').notNull(),
  aparelhoId: uuid('aparelho_id'),
  esfriamentoId: uuid('esfriamento_id'),
  medidaId: uuid('medida_id'), // a primeira medida da vez em que saiu da faixa
  destino: text('destino'), // segue | separei | descartei
  nota: text('nota'),
  por: uuid('por'),
  porNome: text('por_nome'),
  registradoPor: uuid('registrado_por'), // a pessoa da sessão: no KDS, quem decidiu é escolhido na lista
  em: timestamp('em', { withTimezone: true }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const cozinhaOleo = pgTable('cozinha_oleo', {
  id: uuid('id').primaryKey(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id').notNull(),
  tipo: text('tipo').notNull(), // trocou | filtrou | nada
  em: timestamp('em', { withTimezone: true }).notNull(),
  porcoes: numeric('porcoes', { precision: 12, scale: 3 }), // desde a troca de antes, contadas na hora
  insumoId: uuid('insumo_id'),
  quantidade: numeric('quantidade', { precision: 12, scale: 3 }),
  movimentoId: uuid('movimento_id'),
  por: uuid('por'),
  porNome: text('por_nome'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const cozinhaEsfriamento = pgTable('cozinha_esfriamento', {
  id: uuid('id').primaryKey(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id').notNull(),
  nome: text('nome').notNull(),
  saiuEm: timestamp('saiu_em', { withTimezone: true }).notNull(),
  alvo: numeric('alvo', { precision: 4, scale: 1 }).notNull(),
  minutos: integer('minutos').notNull(),
  por: uuid('por'),
  porNome: text('por_nome'),
  canceladoEm: timestamp('cancelado_em', { withTimezone: true }),
  canceladoPor: uuid('cancelado_por'),
  canceladoPorNome: text('cancelado_por_nome'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const cozinhaAmostra = pgTable('cozinha_amostra', {
  id: uuid('id').primaryKey(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id').notNull(),
  colhidaEm: timestamp('colhida_em', { withTimezone: true }).notNull(),
  guardarAte: timestamp('guardar_ate', { withTimezone: true }).notNull(),
  gramas: integer('gramas').notNull(),
  pratos: jsonb('pratos').notNull().default([]),
  por: uuid('por'),
  porNome: text('por_nome'),
  descartadaEm: timestamp('descartada_em', { withTimezone: true }),
  descartadaPor: uuid('descartada_por'),
  descartadaPorNome: text('descartada_por_nome'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// A MANUTENÇÃO PREVENTIVA (mig 627; `modules/manutencao`). Sincroniza nos dois sentidos, com o id de quem anota. O registro e a parada
// só se acrescentam; a próxima data é calculada, nunca gravada.
export const manutencaoConfig = pgTable('manutencao_config', {
  id: uuid('id').primaryKey(), // idConfigDaLoja('manutencao_config', …)
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id').notNull(),
  lembrar: boolean('lembrar').notNull().default(false),
  folgaEquipe: integer('folga_equipe').notNull().default(3),
  prazoCurto: text('prazo_curto').notNull().default('propor'), // propor | avisar
  gerenteVeValor: boolean('gerente_ve_valor').notNull().default(false),
  tarefas: jsonb('tarefas').notNull().default([]), // os nomes das tarefas de todo dia
  mudadoPor: uuid('mudado_por'),
  mudadoPorNome: text('mudado_por_nome'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const manutencaoServico = pgTable('manutencao_servico', {
  id: uuid('id').primaryKey(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id').notNull(),
  aparelhoId: uuid('aparelho_id'), // nulo = não é aparelho (a caixa de gordura, o óleo usado)
  chave: text('chave').notNull(), // a da lista de sugestões; outro = escrito pela pessoa
  nome: text('nome').notNull(),
  que: text('que').notNull(),
  prazoN: integer('prazo_n'),
  prazoUnidade: text('prazo_unidade'), // dia | mes
  origem: text('origem'), // manual | cidade | referencia | loja; sem origem não há prazo
  origemTexto: text('origem_texto'),
  origemUrl: text('origem_url'),
  empresa: boolean('empresa').notNull().default(false),
  empresaNome: text('empresa_nome'),
  folga: integer('folga'),
  ultimaEm: date('ultima_em'), // contada no cadastro, antes de haver registro
  quandoEncher: boolean('quando_encher').notNull().default(false),
  cabe: numeric('cabe', { precision: 10, scale: 2 }),
  tem: numeric('tem', { precision: 10, scale: 2 }),
  temDia: date('tem_dia'),
  temEm: timestamp('tem_em', { withTimezone: true }),
  porDia: numeric('por_dia', { precision: 10, scale: 2 }),
  papelTipo: text('papel_tipo'),
  papelId: uuid('papel_id'), // vencimento_papel, só na nuvem: sem chave
  emUso: boolean('em_uso').notNull().default(true),
  por: uuid('por'),
  porNome: text('por_nome'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const manutencaoRegistro = pgTable('manutencao_registro', {
  id: uuid('id').primaryKey(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id').notNull(),
  servicoId: uuid('servico_id').notNull(),
  tipo: text('tipo').notNull(), // feito | falha | desfez
  dia: date('dia').notNull(),
  quemFez: text('quem_fez'),
  valorCentavos: integer('valor_centavos'),
  fotoRef: text('foto_ref'),
  nota: text('nota'),
  desfazId: uuid('desfaz_id'),
  em: timestamp('em', { withTimezone: true }).notNull(),
  por: uuid('por'),
  porNome: text('por_nome'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const aparelhoParada = pgTable('aparelho_parada', {
  id: uuid('id').primaryKey(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id').notNull(),
  aparelhoId: uuid('aparelho_id').notNull(),
  tipo: text('tipo').notNull(), // parou | voltou
  dia: date('dia').notNull(),
  nota: text('nota'),
  em: timestamp('em', { withTimezone: true }).notNull(),
  por: uuid('por'),
  porNome: text('por_nome'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// A prova da entrada de cada destilado (mig 635): a chave da nota, o lacre, o rótulo com o lote e as duas pessoas que abriram a caixa. Nasce onde
// a mercadoria foi recebida e viaja nos dois sentidos. `movimento_id` é a primeira linha da entrada no razão, antes de qualquer correção.
export const destiladoEntrada = pgTable('destilado_entrada', {
  id: uuid('id').primaryKey(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id'),
  itemId: uuid('item_id').notNull(),
  movimentoId: uuid('movimento_id').notNull(),
  origem: text('origem').notNull(), // compra | recebimento
  origemId: uuid('origem_id').notNull(),
  linhaId: uuid('linha_id').notNull(), // compra_item ou recebimento_item
  chave: text('chave').notNull(),
  lote: text('lote').notNull(),
  fotoLacreRef: text('foto_lacre_ref').notNull(),
  fotoRotuloRef: text('foto_rotulo_ref').notNull(),
  pessoa1Id: uuid('pessoa1_id').notNull(),
  pessoa2Id: uuid('pessoa2_id').notNull(),
  conferidaEm: timestamp('conferida_em', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  conferidaPor: uuid('conferida_por'),
  desfeitaEm: timestamp('desfeita_em', { withTimezone: true }), // o recebimento foi desfeito: a mesma nota pode entrar de novo
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
});

// O cardápio de papel (mig 616): cada folha que a loja baixou, com as opções e os preços que ela escreveu. Só nuvem.
export const cardapioPapel = pgTable('cardapio_papel', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  tipo: text('tipo').notNull(),
  chave: text('chave').notNull(),
  opcoes: jsonb('opcoes').notNull(),
  precos: jsonb('precos').notNull(),
  geradoPor: uuid('gerado_por'),
  geradoPorNome: text('gerado_por_nome'),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
  dispensadoEm: timestamp('dispensado_em', { withTimezone: true }),
  dispensadoPor: uuid('dispensado_por'),
});

// ===== Leitor de documentos (mig 617, @cloud-only; protótipo `mockups/regem-leitor-de-documentos.html`, 24/12/2026) =====
// O que o Regem leu de cada papel (a ficha), as datas com a conta de cada uma, a caixa do presidente, o consumo por mês e os
// ajustes da leitura. O arquivo que espera na caixa (bytea) só pelo SQL do serviço (`modules/vencimentos/leitor`).
export const vencimentoFicha = pgTable('vencimento_ficha', {
  papelId: uuid('papel_id')
    .primaryKey()
    .references(() => vencimentoPapel.id, { onDelete: 'cascade' }),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  familia: text('familia'),
  versao: integer('versao').notNull(),
  campos: jsonb('campos').notNull().default([]),
  perguntas: jsonb('perguntas').notNull().default([]),
  pedePor: text('pede_por').array().notNull().default([]),
  conferidas: jsonb('conferidas').notNull().default([]),
  suspeito: boolean('suspeito').notNull().default(false),
  mandaFazer: boolean('manda_fazer').notNull().default(false),
  paginas: integer('paginas'),
  paginasLidas: integer('paginas_lidas').array(),
  origem: text('origem').notNull().default('ia'),
  aditivoDe: uuid('aditivo_de').references(() => vencimentoPapel.id, { onDelete: 'set null' }),
  criadoPor: uuid('criado_por'),
  criadoPorNome: text('criado_por_nome'),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
  atualizadoEm: timestamp('atualizado_em', { withTimezone: true }).notNull().defaultNow(),
});

export const vencimentoData = pgTable('vencimento_data', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  papelId: uuid('papel_id')
    .notNull()
    .references(() => vencimentoPapel.id, { onDelete: 'cascade' }),
  chave: text('chave').notNull(),
  nome: text('nome').notNull(),
  dia: date('dia').notNull(),
  conta: text('conta'),
  folgaDias: integer('folga_dias'),
  decide: boolean('decide').notNull().default(false),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
});

export const vencimentoMandado = pgTable('vencimento_mandado', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id')
    .notNull()
    .references(() => unidade.id, { onDelete: 'cascade' }),
  tipo: text('tipo'),
  arquivoNome: text('arquivo_nome'),
  arquivoMime: text('arquivo_mime'),
  arquivoBytes: integer('arquivo_bytes'),
  arquivoSha256: text('arquivo_sha256').notNull(),
  situacao: text('situacao').notNull().default('esperando'),
  papelId: uuid('papel_id').references(() => vencimentoPapel.id, { onDelete: 'set null' }),
  porOnde: text('por_onde').notNull().default('web'),
  mandadoPor: uuid('mandado_por'),
  mandadoPorNome: text('mandado_por_nome'),
  resolvidoEm: timestamp('resolvido_em', { withTimezone: true }),
  resolvidoPor: uuid('resolvido_por'),
  resolvidoPorNome: text('resolvido_por_nome'),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
  leitura: jsonb('leitura'),
  lidoEm: timestamp('lido_em', { withTimezone: true }),
  lendoEm: timestamp('lendo_em', { withTimezone: true }),
  tentativas: integer('tentativas').notNull().default(0),
  juntoDe: uuid('junto_de'),
});

export const vencimentoConsumo = pgTable('vencimento_consumo', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id')
    .notNull()
    .references(() => unidade.id, { onDelete: 'cascade' }),
  tipo: text('tipo').notNull(),
  mes: date('mes').notNull(),
  dias: integer('dias').notNull(),
  leituraDe: date('leitura_de'),
  leituraAte: date('leitura_ate'),
  consumo: numeric('consumo', { precision: 14, scale: 3 }).notNull(),
  medida: text('medida').notNull(),
  valor: numeric('valor', { precision: 12, scale: 2 }),
  papelId: uuid('papel_id').references(() => vencimentoPapel.id, { onDelete: 'set null' }),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
  atualizadoEm: timestamp('atualizado_em', { withTimezone: true }).notNull().defaultNow(),
});

export const vencimentoLeituraAjuste = pgTable('vencimento_leitura_ajuste', {
  tenantId: uuid('tenant_id')
    .primaryKey()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  lerInteiro: boolean('ler_inteiro').notNull().default(true),
  precoAcima: integer('preco_acima').notNull().default(10),
  avisoAluguelMeses: integer('aviso_aluguel_meses').notNull().default(18),
  avisoSeguroDias: integer('aviso_seguro_dias').notNull().default(60),
  consumoAcima: integer('consumo_acima').default(15),
  gerenteManda: boolean('gerente_manda').notNull().default(true),
  atualizadoEm: timestamp('atualizado_em', { withTimezone: true }).notNull().defaultNow(),
  atualizadoPor: uuid('atualizado_por'),
  atualizadoPorNome: text('atualizado_por_nome'),
});

// O afastamento de uma pessoa (LD-9, a mesma 617): quem, o primeiro dia e quantos dias — nunca o motivo nem a foto do papel.
export const pontoAfastamento = pgTable('ponto_afastamento', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id').references(() => unidade.id, { onDelete: 'set null' }),
  colaboradorId: uuid('colaborador_id')
    .notNull()
    .references(() => colaborador.id, { onDelete: 'cascade' }),
  primeiroDia: date('primeiro_dia').notNull(),
  dias: integer('dias').notNull(),
  diasAbonados: integer('dias_abonados').notNull().default(0),
  anotadoPor: uuid('anotado_por'),
  anotadoPorNome: text('anotado_por_nome'),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
});

// ===== O pedido pronto, o preço, o envio e a cotação (mig 623, @cloud-only; protótipo `mockups/regem-compras-e-fornecedores.html`) =====
// O que a pessoa disse, o rascunho que ela viu, o que saiu ao fornecedor e o preço público do mercado. O consumo, o saldo e as notas não se
// copiam: saem dos movimentos na hora da conta (`modules/compras-prontas`). O que cada coluna quer dizer está no cabeçalho da migration.
export const compraAjuste = pgTable('compra_ajuste', {
  tenantId: uuid('tenant_id')
    .primaryKey()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  deixarPronto: boolean('deixar_pronto').notNull().default(true),
  janelaSemanas: smallint('janela_semanas').notNull().default(4), // 2 | 4 | 8
  contarEventos: boolean('contar_eventos').notNull().default(true),
  avisarAcimaPontos: smallint('avisar_acima_pontos').notNull().default(5), // 3 | 5 | 10
  altasSeguidas: smallint('altas_seguidas').notNull().default(3), // 3 | 5 | 0 = não avisar
  tetoDiaCentavos: bigint('teto_dia_centavos', { mode: 'number' }).notNull().default(0), // por loja; 0 = sem teto
  gerenteManda: boolean('gerente_manda').notNull().default(true),
  mandarPor: text('mandar_por').notNull().default('email'), // email | whatsapp | so_email
  responderEm: text('responder_em').notNull().default('4h'), // 2h | 4h | 1d
  cotarCom: smallint('cotar_com').notNull().default(3), // 2 | 3
  cobrarDeCentavos: integer('cobrar_de_centavos').notNull().default(2000), // 0 | 2000 | 5000: abaixo disso, a diferença espera a próxima (mig 635)
  pedirLicenca: boolean('pedir_licenca').notNull().default(true),
  ultimoNumero: integer('ultimo_numero').notNull().default(0), // o contador dos rascunhos da empresa: só cresce
  versao: integer('versao').notNull().default(0), // 0 = ninguém salvou ajuste ainda
  quemId: uuid('quem_id'),
  quemNome: text('quem_nome'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const compraFornecedor = pgTable('compra_fornecedor', {
  fornecedorId: uuid('fornecedor_id')
    .primaryKey()
    .references(() => fornecedor.id, { onDelete: 'cascade' }),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  dias: smallint('dias').array().notNull().default([]), // 0 = domingo … 6 = sábado
  entregaAs: time('entrega_as'),
  pedeAte: time('pede_ate'),
  versao: integer('versao').notNull().default(1), // a dos dias de entrega; 0 = só o aceite foi anotado
  quemId: uuid('quem_id'),
  quemNome: text('quem_nome'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  aceiteEm: date('aceite_em'), // o dia em que aceitou receber pelo WhatsApp da loja
  aceiteChave: text('aceite_chave'), // em qual número (common/telefone-chave.ts)
  aceitePor: uuid('aceite_por'),
  aceitePorNome: text('aceite_por_nome'),
  vende: text('vende'), // alimento | outro; vazio = ninguém disse (mig 635)
  criterio: text('criterio'), // por que a loja compra dele
  fichaVersao: integer('ficha_versao').notNull().default(0),
  entregaAsDesde: timestamp('entrega_as_desde', { withTimezone: true }), // quando a hora combinada mudou; vazio = a primeira
});

export const compraInsumo = pgTable('compra_insumo', {
  itemId: uuid('item_id')
    .primaryKey()
    .references(() => itemEstoque.id, { onDelete: 'cascade' }),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  mercadoFonte: text('mercado_fonte'), // semanal | ceasa | nenhum
  mercadoChave: text('mercado_chave'),
  mercadoNome: text('mercado_nome'),
  mercadoEm: timestamp('mercado_em', { withTimezone: true }),
  mercadoPor: uuid('mercado_por'),
  mercadoPorNome: text('mercado_por_nome'),
  umSoAte: date('um_so_ate'),
  umSoEm: timestamp('um_so_em', { withTimezone: true }),
  umSoPor: uuid('um_so_por'),
  umSoPorNome: text('um_so_por_nome'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const compraCotacao = pgTable('compra_cotacao', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id')
    .notNull()
    .references(() => unidade.id, { onDelete: 'cascade' }),
  itemId: uuid('item_id')
    .notNull()
    .references(() => itemEstoque.id, { onDelete: 'cascade' }),
  situacao: text('situacao').notNull().default('aberta'), // aberta | virou_pedido | encerrada | venceu
  versao: integer('versao').notNull().default(1),
  quantidade: numeric('quantidade').notNull(), // na unidade do estoque de quando ela nasceu
  unidade: text('unidade').notNull(),
  medida: text('medida').notNull(), // em que se pergunta o preço
  medidaFator: numeric('medida_fator').notNull(), // quantas unidades do estoque a medida traz
  chave: uuid('chave').notNull(),
  criadaEm: timestamp('criada_em', { withTimezone: true }).notNull().defaultNow(),
  criadaPor: uuid('criada_por'),
  criadaPorNome: text('criada_por_nome'),
  venceEm: timestamp('vence_em', { withTimezone: true }).notNull(),
  fechadaEm: timestamp('fechada_em', { withTimezone: true }),
  fechadaPor: uuid('fechada_por'),
  fechadaPorNome: text('fechada_por_nome'),
});

export const compraRascunho = pgTable('compra_rascunho', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id')
    .notNull()
    .references(() => unidade.id, { onDelete: 'cascade' }),
  fornecedorId: uuid('fornecedor_id').references(() => fornecedor.id, { onDelete: 'cascade' }),
  tipo: text('tipo').notNull().default('pedido'), // pedido | cotacao | cobranca | licenca
  numero: integer('numero').notNull(),
  situacao: text('situacao').notNull().default('aberto'), // aberto | virou_pedido | enviado | passou | sem_itens | descartado
  versao: integer('versao').notNull().default(1),
  entregaEm: date('entrega_em'),
  entregaAs: time('entrega_as'),
  seguinteEm: date('seguinte_em'),
  limiteDia: date('limite_dia'),
  limiteHora: time('limite_hora'),
  totalCentavos: bigint('total_centavos', { mode: 'number' }).notNull().default(0),
  contaEm: timestamp('conta_em', { withTimezone: true }).notNull().defaultNow(),
  mexidoEm: timestamp('mexido_em', { withTimezone: true }),
  mexidoPor: uuid('mexido_por'),
  mexidoPorNome: text('mexido_por_nome'),
  pediuEm: timestamp('pediu_em', { withTimezone: true }), // passa do teto: esperando o presidente
  pediuPor: uuid('pediu_por'),
  pediuPorNome: text('pediu_por_nome'),
  compraListaId: uuid('compra_lista_id').references(() => compraLista.id, { onDelete: 'set null' }),
  cotacaoId: uuid('cotacao_id').references(() => compraCotacao.id, { onDelete: 'set null' }),
  dados: jsonb('dados').notNull().default({}),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
  fechadoEm: timestamp('fechado_em', { withTimezone: true }),
  fechadoPor: uuid('fechado_por'),
  fechadoPorNome: text('fechado_por_nome'),
});

export const compraRascunhoItem = pgTable(
  'compra_rascunho_item',
  {
    rascunhoId: uuid('rascunho_id')
      .notNull()
      .references(() => compraRascunho.id, { onDelete: 'cascade' }),
    itemId: uuid('item_id')
      .notNull()
      .references(() => itemEstoque.id, { onDelete: 'cascade' }),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => empresa.id, { onDelete: 'cascade' }),
    unidadeId: uuid('unidade_id')
      .notNull()
      .references(() => unidade.id, { onDelete: 'cascade' }),
    embalagens: numeric('embalagens').notNull().default('0'),
    quantidade: numeric('quantidade').notNull().default('0'), // na unidade do estoque
    embalagensDaConta: numeric('embalagens_da_conta').notNull().default('0'),
    precoCentavos: bigint('preco_centavos', { mode: 'number' }),
    marca: text('marca'),
    conta: jsonb('conta').notNull(),
    vale: boolean('vale').notNull().default(true),
    mexidoEm: timestamp('mexido_em', { withTimezone: true }),
    mexidoPorNome: text('mexido_por_nome'),
  },
  (t) => ({ pk: primaryKey({ columns: [t.rascunhoId, t.itemId] }) }),
);

export const compraRascunhoLoja = pgTable('compra_rascunho_loja', {
  unidadeId: uuid('unidade_id')
    .primaryKey()
    .references(() => unidade.id, { onDelete: 'cascade' }),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  refeitoEm: timestamp('refeito_em', { withTimezone: true }),
  proximaEm: timestamp('proxima_em', { withTimezone: true }).notNull().defaultNow(),
  falhas: smallint('falhas').notNull().default(0),
});

export const compraEnvio = pgTable('compra_envio', {
  id: uuid('id').primaryKey(), // nasce antes do envio: é a chave de repetição que vai ao provedor do e-mail
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id')
    .notNull()
    .references(() => unidade.id, { onDelete: 'cascade' }),
  rascunhoId: uuid('rascunho_id')
    .notNull()
    .references(() => compraRascunho.id, { onDelete: 'cascade' }),
  fornecedorId: uuid('fornecedor_id')
    .notNull()
    .references(() => fornecedor.id, { onDelete: 'cascade' }),
  tentativa: uuid('tentativa').notNull(),
  versao: integer('versao').notNull(),
  canal: text('canal').notNull(), // email | whatsapp
  para: text('para').notNull(),
  paraChave: text('para_chave'),
  email: text('email'), // o contato do cadastro naquela hora
  telefone: text('telefone'),
  contato: text('contato'),
  assunto: text('assunto').notNull(),
  texto: text('texto').notNull(),
  valorCentavos: bigint('valor_centavos', { mode: 'number' }),
  dia: date('dia').notNull(),
  situacao: text('situacao').notNull().default('mandando'), // mandando | mandado | nao_saiu | nao_sei | nao_entregue
  motivo: text('motivo'),
  provedorId: text('provedor_id'),
  reservadoEm: timestamp('reservado_em', { withTimezone: true }).notNull().defaultNow(),
  terminouEm: timestamp('terminou_em', { withTimezone: true }),
  fechouEm: timestamp('fechou_em', { withTimezone: true }), // o pedido nasceu e está como enviado; nulo num mandado = a rotina completa
  responderAte: timestamp('responder_ate', { withTimezone: true }),
  respondidoEm: timestamp('respondido_em', { withTimezone: true }),
  respostas: jsonb('respostas').notNull().default([]),
  quemId: uuid('quem_id'),
  quemNome: text('quem_nome'),
});

// O que chegou diferente do pedido ou da nota (mig 635, só nuvem), uma por linha recebida. O retrato do recebimento acompanha a correção enquanto
// ninguém cobrou; a conta, a resposta e o abatimento são de quem conferiu. O que cada coluna quer dizer está no cabeçalho da migration.
export const compraDiferenca = pgTable('compra_diferenca', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id')
    .notNull()
    .references(() => unidade.id, { onDelete: 'cascade' }),
  fornecedorId: uuid('fornecedor_id').references(() => fornecedor.id, { onDelete: 'cascade' }),
  itemId: uuid('item_id')
    .notNull()
    .references(() => itemEstoque.id, { onDelete: 'cascade' }),
  origem: text('origem').notNull(), // compra | recebimento
  documentoId: uuid('documento_id').notNull(),
  linhaId: uuid('linha_id').notNull(),
  dia: date('dia').notNull(),
  conferidaEm: timestamp('conferida_em', { withTimezone: true }).notNull(),
  conferidaPor: uuid('conferida_por'),
  notaRef: text('nota_ref'),
  motivo: text('motivo').notNull(),
  pedido: numeric('pedido'),
  chegou: numeric('chegou').notNull(),
  custo: numeric('custo'),
  validade: date('validade'),
  fotoRef: text('foto_ref'),
  nota: numeric('nota'), // quanto a nota cobrou
  notaDe: text('nota_de'), // recebimento | sefaz | pessoa
  naoServe: numeric('nao_serve'),
  precoDito: boolean('preco_dito').notNull().default(false),
  fornecedorDito: boolean('fornecedor_dito').notNull().default(false),
  fotoDita: boolean('foto_dita').notNull().default(false),
  quantidade: numeric('quantidade'),
  valorCentavos: bigint('valor_centavos', { mode: 'number' }),
  falta: text('falta'), // nota | quantas | preco | fornecedor
  rascunhoId: uuid('rascunho_id').references(() => compraRascunho.id, { onDelete: 'set null' }), // a cobrança aberta que a leva
  cobrancaId: uuid('cobranca_id').references(() => compraRascunho.id, { onDelete: 'set null' }), // a última que saiu
  mudou: jsonb('mudou'),
  falouEm: timestamp('falou_em', { withTimezone: true }),
  falouPor: uuid('falou_por'),
  respostaDiz: text('resposta_diz'), // desconto | proxima
  respostaTexto: text('resposta_texto'),
  respostaDia: date('resposta_dia'),
  respostaLidaEm: timestamp('resposta_lida_em', { withTimezone: true }),
  respostaPor: uuid('resposta_por'),
  respostaDe: text('resposta_de'), // envio | colada
  contaId: uuid('conta_id'),
  abatidoCentavos: bigint('abatido_centavos', { mode: 'number' }),
  acertadaEm: timestamp('acertada_em', { withTimezone: true }),
  acertadaPor: uuid('acertada_por'),
  acertadaComo: text('acertada_como'), // abatida | pessoa | so_o_que_chegou
  acertadaTexto: text('acertada_texto'),
  versao: integer('versao').notNull().default(1),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
});

// A licença sanitária que o fornecedor mandou (mig 635, só nuvem). Vale a mais nova que ninguém tirou.
export const compraLicenca = pgTable('compra_licenca', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  fornecedorId: uuid('fornecedor_id')
    .notNull()
    .references(() => fornecedor.id, { onDelete: 'cascade' }),
  numero: text('numero'),
  validade: date('validade'), // vazio = sem prazo escrito
  fotoRef: text('foto_ref').notNull(),
  guardadaEm: timestamp('guardada_em', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  guardadaPor: uuid('guardada_por'),
  tiradaEm: timestamp('tirada_em', { withTimezone: true }),
  tiradaPor: uuid('tirada_por'),
});

export const compraPin = pgTable(
  'compra_pin',
  {
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => empresa.id, { onDelete: 'cascade' }),
    colaboradorId: uuid('colaborador_id')
      .notNull()
      .references(() => colaborador.id, { onDelete: 'cascade' }),
    alvo: text('alvo').notNull(),
    erros: integer('erros').notNull().default(0),
    errosEm: timestamp('erros_em', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({ pk: primaryKey({ columns: [t.tenantId, t.colaboradorId, t.alvo] }) }),
);

export const conabPreco = pgTable(
  'conab_preco',
  {
    uf: text('uf').notNull(),
    fonte: text('fonte').notNull(), // semanal | ceasa
    nivel: text('nivel').notNull(), // atacado | varejo
    chave: text('chave').notNull(),
    semana: date('semana').notNull(),
    data: date('data').notNull(),
    nome: text('nome').notNull(),
    unidade: text('unidade').notNull(),
    preco: numeric('preco', { precision: 12, scale: 4 }).notNull(),
  },
  (t) => ({ pk: primaryKey({ columns: [t.uf, t.fonte, t.nivel, t.chave, t.semana] }) }),
);

export const conabLeitura = pgTable('conab_leitura', {
  fonte: text('fonte').primaryKey(),
  tentouEm: timestamp('tentou_em', { withTimezone: true }),
  lidoEm: timestamp('lido_em', { withTimezone: true }),
  erro: text('erro'),
  etag: text('etag'),
  modificadoEm: text('modificado_em'),
  ufs: text('ufs').array().notNull().default([]),
});

// O caixa dos próximos dias (mig 648, só nuvem): o que a pessoa disse. A conta sai sempre da mesma função, e não fica guardada.
export const caixaDiasAjuste = pgTable('caixa_dias_ajuste', {
  tenantId: uuid('tenant_id')
    .primaryKey()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  dias: smallint('dias').notNull().default(90), // 30 | 60 | 90
  avisarAntes: smallint('avisar_antes').notNull().default(10), // 7 | 10 | 15
  minimoCentavos: bigint('minimo_centavos', { mode: 'number' }).notNull().default(300000),
  soSeFaltarCentavos: bigint('so_se_faltar_centavos', { mode: 'number' }).notNull().default(300000), // 300000 | 500000 | 1000000
  costume: boolean('costume').notNull().default(true),
  perguntarRetirada: boolean('perguntar_retirada').notNull().default(true),
  avisarJuro: boolean('avisar_juro').notNull().default(true),
  lembrarRegistrato: boolean('lembrar_registrato').notNull().default(true),
  registratoEm: date('registrato_em'),
  registratoPor: uuid('registrato_por'),
  registratoPorNome: text('registrato_por_nome'),
  protegeEm: date('protege_em'),
  protegePor: uuid('protege_por'),
  protegePorNome: text('protege_por_nome'),
  versao: integer('versao').notNull().default(1),
  mudadoPor: uuid('mudado_por'),
  mudadoPorNome: text('mudado_por_nome'),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const caixaDiasSaldo = pgTable('caixa_dias_saldo', {
  id: uuid('id').primaryKey(), // nasce na tela
  ordem: bigint('ordem', { mode: 'number' }).generatedAlwaysAsIdentity(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  centavos: bigint('centavos', { mode: 'number' }).notNull(),
  dia: date('dia').notNull(),
  por: uuid('por'),
  porNome: text('por_nome'),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
});

export const caixaDiasPrevisao = pgTable(
  'caixa_dias_previsao',
  {
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => empresa.id, { onDelete: 'cascade' }),
    feitaEm: date('feita_em').notNull(),
    saldoEm: date('saldo_em').notNull(),
    saldoDe: text('saldo_de').notNull(), // extrato | digitado
    saldos: bigint('saldos', { mode: 'number' }).array().notNull(), // o fim de cada dia, a partir de `feita_em`
    criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({ pk: primaryKey({ columns: [t.tenantId, t.feitaEm] }) }),
);

export const caixaDiasData = pgTable('caixa_dias_data', {
  id: uuid('id').primaryKey(), // nasce na tela
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id').references(() => unidade.id, { onDelete: 'cascade' }),
  chave: text('chave').notNull(),
  deOnde: text('de_onde').notNull(), // lancada | recorrente | todo_mes | costume | pedido
  nome: text('nome').notNull(),
  fornecedorId: uuid('fornecedor_id'),
  de: date('de').notNull(),
  para: date('para').notNull(),
  centavos: bigint('centavos', { mode: 'number' }).notNull(),
  totalCentavos: bigint('total_centavos', { mode: 'number' }).notNull(),
  criadoPor: uuid('criado_por'),
  criadoPorNome: text('criado_por_nome'),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
  desfeitaEm: timestamp('desfeita_em', { withTimezone: true }),
  desfeitaPor: uuid('desfeita_por'),
  desfeitaPorNome: text('desfeita_por_nome'),
});

export const caixaDiasProposta = pgTable('caixa_dias_proposta', {
  id: uuid('id').primaryKey(), // nasce na tela
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  deQuem: text('de_quem').notNull(),
  valorCentavos: bigint('valor_centavos', { mode: 'number' }).notNull(),
  vezes: smallint('vezes').notNull(),
  juroMesMilesimos: integer('juro_mes_milesimos').notNull(), // 2300 = 2,30% ao mês
  seguroCentavos: bigint('seguro_centavos', { mode: 'number' }), // nulo = não veio na proposta
  tarifaCentavos: bigint('tarifa_centavos', { mode: 'number' }),
  impostoCentavos: bigint('imposto_centavos', { mode: 'number' }),
  criadoPor: uuid('criado_por'),
  criadoPorNome: text('criado_por_nome'),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
  tiradaEm: timestamp('tirada_em', { withTimezone: true }),
  tiradaPor: uuid('tirada_por'),
  tiradaPorNome: text('tirada_por_nome'),
});

export const caixaDiasRetirada = pgTable('caixa_dias_retirada', {
  lancamentoId: uuid('lancamento_id').primaryKey(), // banco_lancamento
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  oQueE: text('o_que_e').notNull(), // pro_labore | lucro | adiantamento | conta_da_empresa
  quemId: uuid('quem_id').references(() => colaborador.id, { onDelete: 'set null' }),
  quem: text('quem'),
  versao: integer('versao').notNull().default(1),
  por: uuid('por'),
  porNome: text('por_nome'),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// Os juros para empresas que o Banco Central publica: dado público, igual para todas (sem `tenant_id`).
export const bcJuro = pgTable('bc_juro', {
  tipo: text('tipo').primaryKey(), // antecipar | giro | garantida | especial
  codigo: text('codigo').notNull(),
  de: date('de'),
  ate: date('ate'),
  anoCentesimos: integer('ano_centesimos'), // 1646 = 16,46% ao ano
  bancos: integer('bancos'),
  lidaEm: timestamp('lida_em', { withTimezone: true }),
  tentouEm: timestamp('tentou_em', { withTimezone: true }),
  erro: text('erro'),
});

// O dólar de venda do PTAX, do Banco Central (mig 672, @cloud-only): uma linha só, dado público (sem `tenant_id`). Quem lê: `modules/ia/dolar.rotina.ts`.
export const bcDolar = pgTable('bc_dolar', {
  moeda: text('moeda').primaryKey(), // USD
  venda: numeric('venda', { precision: 10, scale: 5 }), // 5.67680 = R$ 5,6768 por dólar
  dia: date('dia'),
  lidaEm: timestamp('lida_em', { withTimezone: true }),
  tentouEm: timestamp('tentou_em', { withTimezone: true }),
  erro: text('erro'),
});

// ===== O lucro de cada prato (mig 645, @cloud-only; protótipo `mockups/regem-lucro-do-prato-e-taxas.html`) =====
// O preço, o custo, as taxas e as vendas não se copiam: a conta sai deles na hora (`modules/lucro-do-prato`). `prato` é o id do produto, ou
// `produto:variação`. O que cada tabela guarda está no cabeçalho da migration.
export const lucroAjuste = pgTable('lucro_ajuste', {
  tenantId: uuid('tenant_id')
    .primaryKey()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  avisarPrejuizo: boolean('avisar_prejuizo').notNull().default(true),
  limiteCusto: smallint('limite_custo').notNull().default(10), // 5 | 10 | 15 por cento
  mostrarTipos: boolean('mostrar_tipos').notNull().default(true),
  inflacao: text('inflacao').notNull().default('cidade'), // cidade | pais | o código IBGE da região
  gerenteVe: boolean('gerente_ve').notNull().default(false),
  versao: integer('versao').notNull().default(0), // 0 = ninguém salvou ajuste ainda
  quemId: uuid('quem_id'),
  quemNome: text('quem_nome'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  // O vale, a maquininha e as contas de consumo (mig 659).
  conferirVales: boolean('conferir_vales').notNull().default(true),
  reclamarDesde: integer('reclamar_desde').notNull().default(2000), // 0 | 2000 | 5000 centavos
  avisarAntecipacao: boolean('avisar_antecipacao').notNull().default(true),
  consumoAcima: smallint('consumo_acima').notNull().default(20), // 10 | 20 | 30 por cento, por dia
  aguaSemanal: boolean('agua_semanal').notNull().default(false),
  somarQuedas: boolean('somar_quedas').notNull().default(true),
});

// Cada vez que alguém mudou preços por aqui. `volta_de`: esta é a volta de outra.
export const lucroMudanca = pgTable('lucro_mudanca', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  chave: uuid('chave').notNull(), // única na empresa: a repetição do toque devolve a mesma
  voltaDe: uuid('volta_de'), // outra lucro_mudanca
  quemId: uuid('quem_id'),
  quemNome: text('quem_nome'),
  feitaEm: timestamp('feita_em', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
});

// O preço gravado antes e depois, em centavos; nulo é o que estava em branco.
export const lucroMudancaItem = pgTable(
  'lucro_mudanca_item',
  {
    mudancaId: uuid('mudanca_id')
      .notNull()
      .references(() => lucroMudanca.id, { onDelete: 'cascade' }),
    produtoId: uuid('produto_id')
      .notNull()
      .references(() => produto.id, { onDelete: 'cascade' }),
    lugar: text('lugar').notNull(), // balcao | cardapio | ifood | 99food
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => empresa.id, { onDelete: 'cascade' }),
    deCentavos: integer('de_centavos'),
    paraCentavos: integer('para_centavos'),
    voltaId: uuid('volta_id').references(() => lucroMudanca.id, { onDelete: 'set null' }),
  },
  (t) => ({ pk: primaryKey({ columns: [t.mudancaId, t.produtoId, t.lugar] }) }),
);

export const lucroAdiado = pgTable(
  'lucro_adiado',
  {
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => empresa.id, { onDelete: 'cascade' }),
    prato: text('prato').notNull(),
    ate: date('ate').notNull(),
    quemId: uuid('quem_id'),
    quemNome: text('quem_nome'),
    em: timestamp('em', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => ({ pk: primaryKey({ columns: [t.tenantId, t.prato] }) }),
);

export const lucroCustoBase = pgTable(
  'lucro_custo_base',
  {
    unidadeId: uuid('unidade_id')
      .notNull()
      .references(() => unidade.id, { onDelete: 'cascade' }),
    prato: text('prato').notNull(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => empresa.id, { onDelete: 'cascade' }),
    insumos: jsonb('insumos').notNull(), // { insumo: { custo, notas, antes? } }
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => ({ pk: primaryKey({ columns: [t.unidadeId, t.prato] }) }),
);

export const lucroCustoMudou = pgTable('lucro_custo_mudou', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id')
    .notNull()
    .references(() => unidade.id, { onDelete: 'cascade' }),
  prato: text('prato').notNull(),
  dia: date('dia').notNull(),
  canal: text('canal').notNull(), // balcao | delivery
  deCentavos: integer('de_centavos').notNull(),
  paraCentavos: integer('para_centavos').notNull(),
  causas: jsonb('causas').notNull().default([]),
  perdeEm: text('perde_em').array().notNull().default([]),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  conferidoEm: timestamp('conferido_em', { withTimezone: true }),
  conferidoPor: uuid('conferido_por'),
  conferidoPorNome: text('conferido_por_nome'),
});

// A inflação de comer fora em 12 meses (IBGE), em centésimos de por cento. Dado de fora, sem empresa.
export const lucroInflacao = pgTable('lucro_inflacao', {
  lugar: text('lugar').primaryKey(), // o código do IBGE; 1 = Brasil
  mes: text('mes').notNull(), // AAAA-MM
  centesimos: integer('centesimos').notNull(),
  lidoEm: timestamp('lido_em', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
});

export const lucroPin = pgTable(
  'lucro_pin',
  {
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => empresa.id, { onDelete: 'cascade' }),
    colaboradorId: uuid('colaborador_id')
      .notNull()
      .references(() => colaborador.id, { onDelete: 'cascade' }),
    alvo: text('alvo').notNull(),
    erros: integer('erros').notNull().default(0),
    errosEm: timestamp('erros_em', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({ pk: primaryKey({ columns: [t.tenantId, t.colaboradorId, t.alvo] }) }),
);

// ===== O vale, a maquininha e as contas de consumo (mig 659, @cloud-only; protótipo `mockups/regem-lucro-do-prato-e-taxas.html`) =====
// A taxa e o repasse são da conciliação (mig 619); o consumo de cada mês, do leitor de documentos (mig 617); a mensagem que sai, das compras
// (mig 623). O que cada tabela guarda está no cabeçalho da migration.
export const lucroReclamacao = pgTable('lucro_reclamacao', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id')
    .notNull()
    .references(() => unidade.id, { onDelete: 'cascade' }),
  mes: date('mes').notNull(), // o dia 1º
  operadora: text('operadora').notNull(),
  operadoraChave: text('operadora_chave').notNull(),
  rascunhoId: uuid('rascunho_id').references(() => compraRascunho.id, { onDelete: 'set null' }),
  versao: integer('versao').notNull().default(1),
  esperaLeituraEm: timestamp('espera_leitura_em', { withTimezone: true }),
  numeros: jsonb('numeros').notNull().default({}),
  enviadaEm: timestamp('enviada_em', { withTimezone: true }),
  enviadaPor: uuid('enviada_por'),
  enviadaPorNome: text('enviada_por_nome'),
  responderAte: date('responder_ate'),
  desfecho: text('desfecho'), // resolveu | nao_resolveu
  desfechoEm: timestamp('desfecho_em', { withTimezone: true }),
  desfechoPor: uuid('desfecho_por'),
  desfechoPorNome: text('desfecho_por_nome'),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
});

export const lucroIluminacao = pgTable(
  'lucro_iluminacao',
  {
    unidadeId: uuid('unidade_id')
      .notNull()
      .references(() => unidade.id, { onDelete: 'cascade' }),
    mes: date('mes').notNull(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => empresa.id, { onDelete: 'cascade' }),
    centavos: integer('centavos').notNull(),
    quemId: uuid('quem_id'),
    quemNome: text('quem_nome'),
    em: timestamp('em', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => ({ pk: primaryKey({ columns: [t.unidadeId, t.mes] }) }),
);

export const lucroInternet = pgTable('lucro_internet', {
  unidadeId: uuid('unidade_id')
    .primaryKey()
    .references(() => unidade.id, { onDelete: 'cascade' }),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  mensalCentavos: integer('mensal_centavos'),
  fidelidadeAte: date('fidelidade_ate'),
  versao: integer('versao').notNull().default(1),
  quemId: uuid('quem_id'),
  quemNome: text('quem_nome'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
});

export const lucroInternetQueda = pgTable('lucro_internet_queda', {
  id: uuid('id').primaryKey(), // do servidor e do último sinal: a mesma queda é uma linha só
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id')
    .notNull()
    .references(() => unidade.id, { onDelete: 'cascade' }),
  servidorId: uuid('servidor_id').references(() => equipamento.id, { onDelete: 'set null' }),
  caiuEm: timestamp('caiu_em', { withTimezone: true }).notNull(),
  voltouEm: timestamp('voltou_em', { withTimezone: true }),
  conclusao: text('conclusao'), // internet | computador | sem_saber; nulo enquanto não voltou
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
});

// As duas leituras do relógio da água, em centésimos de m³. A foto não fica guardada.
export const lucroRelogio = pgTable('lucro_relogio', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id')
    .notNull()
    .references(() => unidade.id, { onDelete: 'cascade' }),
  motivo: text('motivo').notNull(), // conta | semana | pessoa
  mes: date('mes'), // só na 'conta'
  dia: date('dia').notNull(),
  situacao: text('situacao').notNull().default('aberto'), // aberto | feito | cancelado
  versao: integer('versao').notNull().default(1),
  pedidoPor: uuid('pedido_por'),
  pedidoPorNome: text('pedido_por_nome'),
  pedidoEm: timestamp('pedido_em', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  fechouCentesimos: integer('fechou_centesimos'),
  fechouEm: timestamp('fechou_em', { withTimezone: true }),
  fechouPor: uuid('fechou_por'),
  fechouPorNome: text('fechou_por_nome'),
  abriuCentesimos: integer('abriu_centesimos'),
  abriuEm: timestamp('abriu_em', { withTimezone: true }),
  abriuPor: uuid('abriu_por'),
  abriuPorNome: text('abriu_por_nome'),
  resolvidoEm: timestamp('resolvido_em', { withTimezone: true }),
  resolvidoPor: uuid('resolvido_por'),
  resolvidoPorNome: text('resolvido_por_nome'),
});

// ===== A loja certa em todos os aplicativos (mig 646, @cloud-only; protótipo `mockups/regem-lojas-nos-aplicativos.html`) =====
// O cadastro e o cardápio de cada aplicativo não se copiam (`modules/lojas-nos-aplicativos`). O que cada tabela guarda está no cabeçalho da
// migration.
export const aplicativoAjuste = pgTable('aplicativo_ajuste', {
  tenantId: uuid('tenant_id')
    .primaryKey()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  lojaFechada: boolean('loja_fechada').notNull().default(true),
  semEstoque: boolean('sem_estoque').notNull().default(true),
  voltou: boolean('voltou').notNull().default(true),
  limitePreco: integer('limite_preco').notNull().default(0), // 0 | 100 | 200 centavos
  horario: boolean('horario').notNull().default(true),
  fotoVende: smallint('foto_vende').default(30), // 30 | 60 em 30 dias; nulo = não conferir
  // Os cancelamentos para contestar (mig 661).
  contestarDe: integer('contestar_de').notNull().default(0), // 0 | 3000 | 5000 centavos
  contestarLembrar: smallint('contestar_lembrar').notNull().default(1), // 1 | 2 | 3 dias antes do prazo
  contestarAcordo: boolean('contestar_acordo').notNull().default(true),
  versao: integer('versao').notNull().default(0), // 0 = ninguém salvou ajuste ainda
  quemId: uuid('quem_id'),
  quemNome: text('quem_nome'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
});

export const aplicativoAchado = pgTable('aplicativo_achado', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id')
    .notNull()
    .references(() => unidade.id, { onDelete: 'cascade' }),
  aplicativo: text('aplicativo').notNull(), // ifood | 99food | gogem | regemboard
  assunto: text('assunto').notNull(),
  alvo: text('alvo').notNull(), // o id do produto | a data do dia especial | loja | semana — um só vivo por loja, aplicativo e assunto
  produtoId: uuid('produto_id').references(() => produto.id, { onDelete: 'cascade' }),
  situacao: text('situacao').notNull().default('aberto'), // aberto | espera | proposito | mudei | resolvido
  visto: jsonb('visto').notNull().default({}),
  leituraEm: timestamp('leitura_em', { withTimezone: true }).notNull(),
  abertoEm: timestamp('aberto_em', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  quietoAte: date('quieto_ate'),
  quietoEm: timestamp('quieto_em', { withTimezone: true }),
  quietoPor: uuid('quieto_por'),
  quietoPorNome: text('quieto_por_nome'),
  mudeiEm: timestamp('mudei_em', { withTimezone: true }),
  mudeiPor: uuid('mudei_por'),
  mudeiPorNome: text('mudei_por_nome'),
  acao: text('acao'), // o que foi pedido ao aplicativo e espera a resposta dele
  acaoEm: timestamp('acao_em', { withTimezone: true }),
  acaoPor: uuid('acao_por'),
  acaoPorNome: text('acao_por_nome'),
  resolvidoEm: timestamp('resolvido_em', { withTimezone: true }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
});

export const aplicativoLeitura = pgTable(
  'aplicativo_leitura',
  {
    unidadeId: uuid('unidade_id')
      .notNull()
      .references(() => unidade.id, { onDelete: 'cascade' }),
    aplicativo: text('aplicativo').notNull(), // regem | ifood | 99food
    fonte: text('fonte').notNull(), // loja | horario | vendas
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => empresa.id, { onDelete: 'cascade' }),
    lidoEm: timestamp('lido_em', { withTimezone: true }),
    dados: jsonb('dados'),
    tentadoEm: timestamp('tentado_em', { withTimezone: true }),
    erroEm: timestamp('erro_em', { withTimezone: true }),
  },
  (t) => ({ pk: primaryKey({ columns: [t.unidadeId, t.aplicativo, t.fonte] }) }),
);

export const aplicativoPin = pgTable(
  'aplicativo_pin',
  {
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => empresa.id, { onDelete: 'cascade' }),
    colaboradorId: uuid('colaborador_id')
      .notNull()
      .references(() => colaborador.id, { onDelete: 'cascade' }),
    alvo: text('alvo').notNull(),
    erros: integer('erros').notNull().default(0),
    errosEm: timestamp('erros_em', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({ pk: primaryKey({ columns: [t.tenantId, t.colaboradorId, t.alvo] }) }),
);

// ===== Cancelamentos para contestar (mig 661, @cloud-only) =====
// Só o que a pessoa disse de cada pedido. O motivo, o prazo, a prova e o texto se calculam do que já está gravado
// (`modules/lojas-nos-aplicativos/cancelamentos`). O que cada coluna guarda está no cabeçalho da migration.
export const aplicativoContestacao = pgTable('aplicativo_contestacao', {
  pedidoId: uuid('pedido_id')
    .primaryKey()
    .references(() => pedidoExterno.id, { onDelete: 'cascade' }),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id')
    .notNull()
    .references(() => unidade.id, { onDelete: 'cascade' }),
  motivoDito: text('motivo_dito'), // logistica | naorecebeu | cliente | automatico | cinza
  largadoEm: timestamp('largado_em', { withTimezone: true }),
  contestadoEm: date('contestado_em'),
  protocolo: text('protocolo'),
  valorCentavos: integer('valor_centavos'), // o total do pedido no dia em que foi contestado
  resposta: text('resposta'), // aceitou | nao_aceitou
  respostaMotivo: text('resposta_motivo'),
  respondidoEm: timestamp('respondido_em', { withTimezone: true }),
  voltouEm: date('voltou_em'),
  versao: integer('versao').notNull().default(1),
  quemId: uuid('quem_id'),
  quemNome: text('quem_nome'),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
});

// ===== A bebida alcoólica pela internet (mig 661, @cloud-only) =====
// O que a empresa escolheu para o cardápio digital a partir de 18/03/2027 (`common/bebida-pela-internet.ts`). Sem linha = ninguém escolheu.
export const bebidaInternet = pgTable('bebida_internet', {
  tenantId: uuid('tenant_id')
    .primaryKey()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  escolha: text('escolha').notNull(), // tirar | retirada | seguir
  escolhidaEm: timestamp('escolhida_em', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  versao: integer('versao').notNull().default(1),
  quemId: uuid('quem_id'),
  quemNome: text('quem_nome'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
});

// ===== Regras do salão =====
// Migs 649 (@cloud-only) e 658 (desce à loja); protótipo `mockups/regem-salao-e-treino.html`.
export const salaoConfig = pgTable('salao_config', {
  unidadeId: uuid('unidade_id')
    .primaryKey()
    .references(() => unidade.id, { onDelete: 'cascade' }),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  // "O que a loja faz": as cinco respostas juntas, ou nenhuma.
  bebida: boolean('bebida'),
  musica: boolean('musica'),
  varanda: boolean('varanda'),
  quilo: boolean('quilo'),
  ingresso: boolean('ingresso'),
  lotacao: integer('lotacao'),
  fotoMeses: smallint('foto_meses').notNull().default(3), // 3 | 6
  avisarPreco: boolean('avisar_preco').notNull().default(true),
  avisarNaComanda: boolean('avisar_na_comanda').notNull().default(true),
  listaDaNoite: text('lista_da_noite').notNull().default('vespera'), // vespera | dois_dias
  baixarSom: text('baixar_som').notNull().default('22:00'),
  recolherVaranda: text('recolher_varanda').notNull().default('00:45'),
  reformaEm: date('reforma_em'),
  itens: jsonb('itens').notNull().default([]), // [{ id, tipo: couvert | minima | multa | nada }]
  avisarCobrancas: text('avisar_cobrancas').notNull().default('semana'), // dia | semana | tela (mig 663)
  cursoDias: smallint('curso_dias').notNull().default(60), // 60 | 30 | 15
  conferirEscala: boolean('conferir_escala').notNull().default(true),
  versao: integer('versao').notNull().default(1),
  mudadoPor: uuid('mudado_por'),
  mudadoPorNome: text('mudado_por_nome'),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
});

export const salaoPlacaFoto = pgTable('salao_placa_foto', {
  id: uuid('id').primaryKey(), // nasce na tela: a mesma tentativa é uma linha só
  ordem: bigint('ordem', { mode: 'number' }).generatedAlwaysAsIdentity(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id')
    .notNull()
    .references(() => unidade.id, { onDelete: 'cascade' }),
  placa: text('placa').notNull(),
  fotoRef: text('foto_ref'), // nulo: saiu pelo prazo, ou alguém a tirou
  dia: date('dia').notNull(),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  por: uuid('por'),
  porNome: text('por_nome'),
  velhaEm: timestamp('velha_em', { withTimezone: true }),
  velhaMotivo: text('velha_motivo'),
  velhaPor: uuid('velha_por'),
  velhaPorNome: text('velha_por_nome'),
  tiradaEm: timestamp('tirada_em', { withTimezone: true }),
  tiradaPor: uuid('tirada_por'),
  tiradaPorNome: text('tirada_por_nome'),
});

export const salaoNoite = pgTable('salao_noite', {
  id: uuid('id').primaryKey(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id')
    .notNull()
    .references(() => unidade.id, { onDelete: 'cascade' }),
  dia: date('dia').notNull(),
  tocaDe: text('toca_de').notNull(), // HH:MM da loja; o fim antes do começo é da madrugada seguinte
  tocaAte: text('toca_ate').notNull(),
  abre: text('abre').notNull(),
  fecha: text('fecha').notNull(),
  couvertCentavos: integer('couvert_centavos'), // nulo: sem couvert
  naPortaId: uuid('na_porta_id').references(() => colaborador.id, { onDelete: 'set null' }),
  versao: integer('versao').notNull().default(1),
  criadoPor: uuid('criado_por'),
  criadoPorNome: text('criado_por_nome'),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  desmarcadaEm: timestamp('desmarcada_em', { withTimezone: true }),
  desmarcadaPor: uuid('desmarcada_por'),
  desmarcadaPorNome: text('desmarcada_por_nome'),
  naoTeve: boolean('nao_teve').notNull().default(false),
});

export const salaoCurso = pgTable('salao_curso', {
  id: uuid('id').primaryKey(),
  ordem: bigint('ordem', { mode: 'number' }).generatedAlwaysAsIdentity(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  colaboradorId: uuid('colaborador_id')
    .notNull()
    .references(() => colaborador.id, { onDelete: 'cascade' }),
  dia: date('dia').notNull(), // vale 12 meses
  fotoRef: text('foto_ref'), // o certificado (mig 663)
  por: uuid('por'),
  porNome: text('por_nome'),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  desfeitoEm: timestamp('desfeito_em', { withTimezone: true }),
  desfeitoPor: uuid('desfeito_por'),
  desfeitoPorNome: text('desfeito_por_nome'),
});

export const salaoCobranca = pgTable('salao_cobranca', {
  id: uuid('id').primaryKey(),
  ordem: bigint('ordem', { mode: 'number' }).generatedAlwaysAsIdentity(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id')
    .notNull()
    .references(() => unidade.id, { onDelete: 'cascade' }),
  tipo: text('tipo').notNull(), // minima | couvert | balcao | multa | precos | sem_pedir
  chave: text('chave').notNull(),
  nome: text('nome').notNull(),
  situacao: text('situacao').notNull(), // resolvida | naoera
  motivo: text('motivo'),
  ate: timestamp('ate', { withTimezone: true }).notNull(), // vale para as contas fechadas até aqui
  contas: integer('contas').notNull().default(0),
  por: uuid('por'),
  porNome: text('por_nome'),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  desfeitaEm: timestamp('desfeita_em', { withTimezone: true }),
  desfeitaPor: uuid('desfeita_por'),
  desfeitaPorNome: text('desfeita_por_nome'),
});

// O que a tela de lançar precisa para avisar (mig 658): a nuvem deriva, só desce à loja. Uma linha por loja (`idConfigDaLoja`).
export const salaoNaConta = pgTable('salao_na_conta', {
  id: uuid('id').primaryKey(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id')
    .notNull()
    .references(() => unidade.id, { onDelete: 'cascade' }),
  ligado: boolean('ligado').notNull().default(false),
  regras: jsonb('regras').notNull().default({}),
  produtos: jsonb('produtos').notNull().default({}),
  noites: jsonb('noites').notNull().default([]),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// ===== quem teve problema e o registro do mês ===== (mig 662, @cloud-only; protótipo `mockups/regem-avaliacoes-e-clientes.html`)
// Quem teve problema sai do pedido, da nota e do caso a cada leitura; aqui fica só o que alguém fez. As contas em `modules/avaliacoes-resposta/problemas/`.
export const avaliacaoProblema = pgTable('avaliacao_problema', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id').references(() => unidade.id, { onDelete: 'cascade' }),
  pedidoId: uuid('pedido_id').notNull(),
  conferencia: text('conferencia'), // saiu_sem | saiu_certo | ninguem_lembra
  conferidaEm: timestamp('conferida_em', { withTimezone: true }),
  conferidaPor: uuid('conferida_por'),
  conferidaPorNome: text('conferida_por_nome'),
  dispensa: text('dispensa'), // falei | nao_foi_erro | outro
  dispensadaEm: timestamp('dispensada_em', { withTimezone: true }),
  dispensadaPor: uuid('dispensada_por'),
  dispensadaPorNome: text('dispensada_por_nome'),
  fotoPedidaEm: timestamp('foto_pedida_em', { withTimezone: true }),
  esperaEm: timestamp('espera_em', { withTimezone: true }),
  presidenteEm: timestamp('presidente_em', { withTimezone: true }),
  presidentePor: uuid('presidente_por'),
  presidentePorNome: text('presidente_por_nome'),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  versao: integer('versao').notNull().default(1),
});

export const avaliacaoDesculpa = pgTable('avaliacao_desculpa', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id').references(() => unidade.id, { onDelete: 'cascade' }),
  pedidoId: uuid('pedido_id'),
  casoId: uuid('caso_id'), // o prêmio mandado pelo botão do Atendimento entra na mesma conta
  clienteId: uuid('cliente_id'),
  chaveTelefone: text('chave_telefone'),
  tentativa: uuid('tentativa').notNull(),
  situacao: text('situacao').notNull().default('mandando'), // mandando | mandada | incerta | falhou (só esta não conta no limite)
  texto: text('texto'),
  compensacao: text('compensacao').notNull().default('nada'), // nada | premio | cupom
  premioId: uuid('premio_id'),
  produtoId: uuid('produto_id'),
  direitoId: uuid('direito_id'),
  cupomId: uuid('cupom_id'),
  brindeNome: text('brinde_nome'),
  valorCentavos: integer('valor_centavos').notNull().default(0),
  valeAte: date('vale_ate'),
  via: text('via'), // conversa | modelo
  custoMilesimos: integer('custo_milesimos').notNull().default(0),
  wamid: text('wamid'),
  falha: text('falha'),
  dia: date('dia').notNull(),
  dadaEm: timestamp('dada_em', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  dadaPor: uuid('dada_por'),
  dadaPorNome: text('dada_por_nome'),
});

// Os quatro limites são nulos até o presidente dizer quanto a loja pode dar.
export const avaliacaoAjuste = pgTable('avaliacao_ajuste', {
  tenantId: uuid('tenant_id')
    .primaryKey()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  limiteCasoCentavos: integer('limite_caso_centavos'),
  limiteClienteDias: integer('limite_cliente_dias'),
  limiteDiaCentavos: integer('limite_dia_centavos'),
  limiteMesCentavos: integer('limite_mes_centavos'),
  limiteEm: timestamp('limite_em', { withTimezone: true }),
  limitePor: uuid('limite_por'),
  limitePorNome: text('limite_por_nome'),
  lerGoogle: boolean('ler_google').notNull().default(true),
  avisarAte: smallint('avisar_ate').notNull().default(2),
  tom: text('tom').notNull().default('proximo'),
  quemManda: text('quem_manda').notNull().default('gerente'),
  soConversaAberta: boolean('so_conversa_aberta').notNull().default(true),
  resumoSemanal: boolean('resumo_semanal').notNull().default(true),
  atualizadoEm: timestamp('atualizado_em', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  atualizadoPor: uuid('atualizado_por'),
  versao: integer('versao').notNull().default(1),
});

export const avaliacaoReclamacao = pgTable('avaliacao_reclamacao', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id')
    .notNull()
    .references(() => unidade.id, { onDelete: 'cascade' }),
  tentativa: uuid('tentativa').notNull(),
  lugar: text('lugar').notNull(), // reclame_aqui | consumidor | balcao | telefone | outro
  chegouEm: timestamp('chegou_em', { withTimezone: true }).notNull(),
  oQue: text('o_que').notNull(),
  feito: text('feito'),
  resolvidaDia: date('resolvida_dia'),
  criadaEm: timestamp('criada_em', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  criadaPor: uuid('criada_por'),
  criadaPorNome: text('criada_por_nome'),
  mudadaEm: timestamp('mudada_em', { withTimezone: true }),
  mudadaPor: uuid('mudada_por'),
  mudadaPorNome: text('mudada_por_nome'),
  tiradaEm: timestamp('tirada_em', { withTimezone: true }),
  versao: integer('versao').notNull().default(1),
});

// Do Google, só o que é da loja: o dia, o assunto e o que ela fez. O texto e a nota dele somem em 30 dias.
export const avaliacaoRegistro = pgTable('avaliacao_registro', {
  avaliacaoId: uuid('avaliacao_id').primaryKey(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id')
    .notNull()
    .references(() => unidade.id, { onDelete: 'cascade' }),
  chegouEm: timestamp('chegou_em', { withTimezone: true }).notNull(),
  motivo: text('motivo').notNull(),
  resolvidaDia: date('resolvida_dia'),
  /** 'respondida', 'falei' ou 'nao_respondeu'. */
  como: text('como'),
  guardadaEm: timestamp('guardada_em', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
});

export const avaliacaoMotivoDecisao = pgTable('avaliacao_motivo_decisao', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id').references(() => unidade.id, { onDelete: 'cascade' }),
  motivo: text('motivo').notNull(),
  decisao: text('decisao').notNull(), // avisada | agora_nao
  notas: integer('notas').notNull(),
  dia: date('dia').notNull(),
  olharAte: date('olhar_ate').notNull(),
  em: timestamp('em', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  por: uuid('por'),
  porNome: text('por_nome'),
  /** O recado vai a quem cuida da loja, pelo Mister. */
  recado: boolean('recado').notNull().default(false),
});

// ===== campanhas com teto ===== (mig 650, @cloud-only; protótipo `mockups/regem-campanhas-e-vagas.html`)
// O dinheiro do teto é em décimos de milésimo de real (`_dm`): uma mensagem custa R$ 0,3217. As contas em `modules/campanhas-com-teto/`.
export const campanhaTeto = pgTable('campanha_teto', {
  tenantId: uuid('tenant_id')
    .primaryKey()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  tetoCentavos: integer('teto_centavos'), // nulo: ninguém escolheu, e nada muda nas campanhas de sempre
  propostasPorSemana: smallint('propostas_por_semana').notNull().default(1),
  pctSemReceber: smallint('pct_sem_receber').notNull().default(10),
  olhouEm: timestamp('olhou_em', { withTimezone: true }), // a vez da rotina: uma procura por dia
  olharFalhou: boolean('olhar_falhou').notNull().default(false),
  versao: integer('versao').notNull().default(1),
  mudouEm: timestamp('mudou_em', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  mudouPor: uuid('mudou_por'),
  mudouPorNome: text('mudou_por_nome'),
});

export const campanhaTetoMes = pgTable(
  'campanha_teto_mes',
  {
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => empresa.id, { onDelete: 'cascade' }),
    mes: date('mes').notNull(), // o dia 1º
    tetoDm: bigint('teto_dm', { mode: 'number' }).notNull(),
    usadoDm: bigint('usado_dm', { mode: 'number' }).notNull().default(0),
    marcadoDm: bigint('marcado_dm', { mode: 'number' }).notNull().default(0),
    ajusteDm: bigint('ajuste_dm', { mode: 'number' }).notNull().default(0), // o que a Meta informou além da nossa conta
    metaAte: timestamp('meta_ate', { withTimezone: true }),
    metaDm: bigint('meta_dm', { mode: 'number' }),
    chegouEm: timestamp('chegou_em', { withTimezone: true }),
  },
  (t) => ({ pk: primaryKey({ columns: [t.tenantId, t.mes] }) }),
);

export const campanhaTetoReserva = pgTable('campanha_teto_reserva', {
  campanhaId: uuid('campanha_id')
    .primaryKey()
    .references(() => campanha.id, { onDelete: 'cascade' }),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  mes: date('mes').notNull(),
  precoDm: integer('preco_dm').notNull(),
  faltam: integer('faltam').notNull(),
});

export const campanhaGasto = pgTable('campanha_gasto', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  mes: date('mes').notNull(),
  origem: text('origem').notNull(), // campanha | automatica
  envioId: uuid('envio_id').notNull(), // uma linha por mensagem: é o que impede cobrar duas vezes
  campanhaId: uuid('campanha_id').references(() => campanha.id, { onDelete: 'set null' }),
  tipo: text('tipo').notNull(),
  chaveTelefone: text('chave_telefone'),
  oferta: boolean('oferta').notNull(),
  cobranca: text('cobranca').notNull(), // marketing | utilidade | nada (a que sai pelo QR Code)
  precoDm: integer('preco_dm').notNull(),
  gastoEm: timestamp('gasto_em', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  devolvidoEm: timestamp('devolvido_em', { withTimezone: true }),
});

export const campanhaProposta = pgTable('campanha_proposta', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id').references(() => unidade.id, { onDelete: 'cascade' }), // nula: todas as lojas
  numero: integer('numero').notNull(),
  motivo: text('motivo').notNull(), // dia_fraco | sobra | data | escrita | pedida
  chave: text('chave'),
  situacao: text('situacao').notNull().default('esperando'), // esperando | segurada | marcada | nao_saiu | desistida | dispensada | passou
  nome: text('nome').notNull(),
  mensagem: text('mensagem').notNull(),
  saiEm: timestamp('sai_em', { withTimezone: true }).notNull(),
  produtoId: uuid('produto_id').references(() => produto.id, { onDelete: 'set null' }),
  variacaoId: uuid('variacao_id'), // o tamanho cujo preço a mensagem diz
  publico: jsonb('publico').notNull(),
  porque: jsonb('porque').notNull().default({}),
  conta: jsonb('conta'),
  soMaiores: boolean('so_maiores').notNull().default(false),
  lei: jsonb('lei'),
  criadaEm: timestamp('criada_em', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  criadaPor: uuid('criada_por'),
  criadaPorNome: text('criada_por_nome'),
  pedidaEm: timestamp('pedida_em', { withTimezone: true }),
  pedidaPor: uuid('pedida_por'),
  pedidaPorNome: text('pedida_por_nome'),
  decididaEm: timestamp('decidida_em', { withTimezone: true }),
  decididaPor: uuid('decidida_por'),
  decididaPorNome: text('decidida_por_nome'),
  porqueNao: text('porque_nao'), // nao_gostei | hora | por_fora
  naoAntesDe: date('nao_antes_de'),
  envioPedido: uuid('envio_pedido'),
  campanhaId: uuid('campanha_id').references(() => campanha.id, { onDelete: 'set null' }),
  parou: jsonb('parou'), // por que não saiu: o preço mudou ou o prato saiu do cardápio
  versao: integer('versao').notNull().default(1),
});

export const campanhaPin = pgTable(
  'campanha_pin',
  {
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => empresa.id, { onDelete: 'cascade' }),
    colaboradorId: uuid('colaborador_id')
      .notNull()
      .references(() => colaborador.id, { onDelete: 'cascade' }),
    alvo: text('alvo').notNull(),
    erros: integer('erros').notNull().default(0),
    errosEm: timestamp('erros_em', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({ pk: primaryKey({ columns: [t.tenantId, t.colaboradorId, t.alvo] }) }),
);

// ===== Os contratos da loja (mig 660, só nuvem) =====
// O contrato e a apólice são papéis de Vencimentos; aqui mora o que a conta precisa a mais. Protótipo `mockups/regem-caixa-e-contratos.html`.
export const contratoLoja = pgTable('contrato_loja', {
  id: uuid('id').primaryKey(), // nasce na tela, ou é o do papel de onde ele saiu
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id').references(() => unidade.id, { onDelete: 'cascade' }), // nula: vale para todas as lojas
  tipo: text('tipo').notNull(), // aluguel | seguro | servico | emprestado | marca | proposta
  ramo: text('ramo'), // só do serviço: internet | seguranca | pragas | outro
  nome: text('nome').notNull(),
  comQuem: text('com_quem'),
  papelId: uuid('papel_id').references(() => vencimentoPapel.id, { onDelete: 'set null' }),
  fornecedorId: uuid('fornecedor_id').references(() => fornecedor.id, { onDelete: 'set null' }),
  valorCentavos: bigint('valor_centavos', { mode: 'number' }),
  diaDoMes: smallint('dia_do_mes'),
  comecaEm: date('comeca_em'),
  acabaEm: date('acaba_em'),
  conferidoEm: timestamp('conferido_em', { withTimezone: true }),
  conferidoPor: uuid('conferido_por'),
  conferidoPorNome: text('conferido_por_nome'),
  papelFim: date('papel_fim'), // o fim que o papel dizia quando a pessoa conferiu
  certificadoAte: date('certificado_ate'), // só da segurança
  dados: jsonb('dados').notNull().default({}),
  versao: integer('versao').notNull().default(1),
  encerradoEm: timestamp('encerrado_em', { withTimezone: true }),
  encerradoPor: uuid('encerrado_por'),
  encerradoPorNome: text('encerrado_por_nome'),
  criadoPor: uuid('criado_por'),
  criadoPorNome: text('criado_por_nome'),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
});

export const contratoLojaReajuste = pgTable('contrato_loja_reajuste', {
  id: uuid('id').primaryKey(), // nasce na tela
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  contratoId: uuid('contrato_id')
    .notNull()
    .references(() => contratoLoja.id, { onDelete: 'cascade' }),
  mes: date('mes').notNull(), // o dia 1º do mês do boleto
  baseCentavos: bigint('base_centavos', { mode: 'number' }).notNull(),
  veioCentavos: bigint('veio_centavos', { mode: 'number' }).notNull(),
  certoCentavos: bigint('certo_centavos', { mode: 'number' }).notNull(),
  indice: text('indice').notNull(),
  indiceCentesimos: integer('indice_centesimos').notNull(), // 626 = 6,26%
  indiceMes: date('indice_mes').notNull(),
  fonte: text('fonte').notNull(),
  por: uuid('por'),
  porNome: text('por_nome'),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  desfeitoEm: timestamp('desfeito_em', { withTimezone: true }),
  desfeitoPor: uuid('desfeito_por'),
  desfeitoPorNome: text('desfeito_por_nome'),
});

export const contratoLojaQueda = pgTable('contrato_loja_queda', {
  id: uuid('id').primaryKey(), // nasce na tela
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  contratoId: uuid('contrato_id')
    .notNull()
    .references(() => contratoLoja.id, { onDelete: 'cascade' }),
  dia: date('dia').notNull(),
  das: time('das').notNull(),
  ate: time('ate').notNull(), // antes de `das`: passou da meia-noite
  por: uuid('por'),
  porNome: text('por_nome'),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  tiradaEm: timestamp('tirada_em', { withTimezone: true }),
  tiradaPor: uuid('tirada_por'),
  tiradaPorNome: text('tirada_por_nome'),
});

export const contratoLojaRecado = pgTable('contrato_loja_recado', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  contratoId: uuid('contrato_id').references(() => contratoLoja.id, { onDelete: 'cascade' }), // nulo: a compra do caixa
  qual: text('qual').notNull(), // boleto | perguntas | certificado | quedas | cancelar | devolver | compra
  sobre: text('sobre').notNull(),
  fornecedorId: uuid('fornecedor_id')
    .notNull()
    .references(() => fornecedor.id, { onDelete: 'cascade' }),
  rascunhoId: uuid('rascunho_id')
    .notNull()
    .references(() => compraRascunho.id, { onDelete: 'cascade' }),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
});

export const contratoLojaPasta = pgTable('contrato_loja_pasta', {
  id: uuid('id').primaryKey().defaultRandom(), // também o `de_id` do papel avulso
  ordem: bigint('ordem', { mode: 'number' }).generatedAlwaysAsIdentity(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  contratoId: uuid('contrato_id')
    .notNull()
    .references(() => contratoLoja.id, { onDelete: 'cascade' }),
  itens: text('itens').array().notNull(),
  nomes: text('nomes').notNull(),
  chave: uuid('chave').notNull(),
  mandadoPor: uuid('mandado_por'),
  mandadoPorNome: text('mandado_por_nome'),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
});

export const contratoLojaEvento = pgTable('contrato_loja_evento', {
  id: uuid('id').primaryKey().defaultRandom(),
  ordem: bigint('ordem', { mode: 'number' }).generatedAlwaysAsIdentity(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  contratoId: uuid('contrato_id')
    .notNull()
    .references(() => contratoLoja.id, { onDelete: 'cascade' }),
  acao: text('acao').notNull(),
  detalhe: jsonb('detalhe').notNull().default({}),
  por: uuid('por'),
  porNome: text('por_nome'),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
});

export const contratoLojaAjuste = pgTable('contrato_loja_ajuste', {
  tenantId: uuid('tenant_id')
    .primaryKey()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  primeiroAviso: smallint('primeiro_aviso').notNull().default(90), // 90 | 60 | 30, do seguro e dos serviços
  conferirReajuste: boolean('conferir_reajuste').notNull().default(true),
  versao: integer('versao').notNull().default(1),
  mudadoPor: uuid('mudado_por'),
  mudadoPorNome: text('mudado_por_nome'),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
});

export const contratoLojaPin = pgTable(
  'contrato_loja_pin',
  {
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => empresa.id, { onDelete: 'cascade' }),
    colaboradorId: uuid('colaborador_id')
      .notNull()
      .references(() => colaborador.id, { onDelete: 'cascade' }),
    alvo: text('alvo').notNull(), // pasta
    erros: integer('erros').notNull().default(0),
    errosEm: timestamp('erros_em', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({ pk: primaryKey({ columns: [t.tenantId, t.colaboradorId, t.alvo] }) }),
);

// ===== vagas em ordem ===== (mig 664, @cloud-only; protótipo `mockups/regem-campanhas-e-vagas.html`)
// A ordem das fichas não é gravada: ela é a conta de três respostas, refeita a cada leitura. As contas em `modules/vagas-em-ordem/`.
export const vagaAberta = pgTable('vaga_aberta', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id')
    .notNull()
    .references(() => unidade.id, { onDelete: 'cascade' }),
  funcao: text('funcao').notNull(), // o código da função na Página de vagas
  dias: text('dias').array().notNull(),
  entrada: text('entrada').notNull(), // HH:MM
  saida: text('saida').notNull(),
  texto: text('texto'), // o que a loja guardou no lugar do texto pronto
  abertaEm: timestamp('aberta_em', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  abertaPor: uuid('aberta_por'),
  abertaPorNome: text('aberta_por_nome'),
  fechadaEm: timestamp('fechada_em', { withTimezone: true }),
  versao: integer('versao').notNull().default(1),
  mudouEm: timestamp('mudou_em', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
});

export const entrevistaConvite = pgTable('entrevista_convite', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id')
    .notNull()
    .references(() => unidade.id, { onDelete: 'cascade' }),
  candidatoId: uuid('candidato_id').notNull(), // candidato(id)
  vagaId: uuid('vaga_id').references(() => vagaAberta.id, { onDelete: 'set null' }),
  codigoHash: text('codigo_hash').notNull(), // o código do link só existe com quem o recebeu
  venceEm: timestamp('vence_em', { withTimezone: true }).notNull(),
  pedido: uuid('pedido').notNull(), // a chave do toque
  saiuPor: text('saiu_por'), // regem | a_mao
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  criadoPor: uuid('criado_por'),
  criadoPorNome: text('criado_por_nome'),
  escolheuEm: timestamp('escolheu_em', { withTimezone: true }),
  naoPodeEm: timestamp('nao_pode_em', { withTimezone: true }),
  encerradoEm: timestamp('encerrado_em', { withTimezone: true }),
  lembrouVespera: timestamp('lembrou_vespera', { withTimezone: true }),
  lembrouNoDia: timestamp('lembrou_no_dia', { withTimezone: true }),
  lembreteAMao: boolean('lembrete_a_mao').notNull().default(false),
});

export const entrevistaHorario = pgTable('entrevista_horario', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id')
    .notNull()
    .references(() => unidade.id, { onDelete: 'cascade' }),
  inicio: timestamp('inicio', { withTimezone: true }).notNull(),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  criadoPor: uuid('criado_por'),
  criadoPorNome: text('criado_por_nome'),
  conviteId: uuid('convite_id').references(() => entrevistaConvite.id, { onDelete: 'set null' }), // de quem é; nulo: livre
  tomadoEm: timestamp('tomado_em', { withTimezone: true }),
  canceladoEm: timestamp('cancelado_em', { withTimezone: true }),
});

export const vagaAjuste = pgTable('vaga_ajuste', {
  tenantId: uuid('tenant_id')
    .primaryKey()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  peso: text('peso').notNull().default('iguais'), // iguais | experiencia | horario
  diasSemResposta: smallint('dias_sem_resposta').notNull().default(3), // 2 | 3 | 5
  lembrete: text('lembrete').notNull().default('os_dois'), // vespera | duas_horas | os_dois
  versao: integer('versao').notNull().default(1),
  mudouEm: timestamp('mudou_em', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  mudouPor: uuid('mudou_por'),
  mudouPorNome: text('mudou_por_nome'),
});

// ===== O treino da equipe (mig 663, só nuvem) =====
// Protótipo `mockups/regem-salao-e-treino.html`, fases ST3 a ST5.
export const treinoConfig = pgTable('treino_config', {
  unidadeId: uuid('unidade_id')
    .primaryKey()
    .references(() => unidade.id, { onDelete: 'cascade' }),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  porSemana: smallint('por_semana').notNull().default(2), // 1 a 3 aulas por pessoa
  porErro: smallint('por_erro').notNull().default(5), // 3 | 5 | 8 erros iguais no mês
  versao: integer('versao').notNull().default(1),
  mudadoPor: uuid('mudado_por'),
  mudadoPorNome: text('mudado_por_nome'),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
});

export const treinoAula = pgTable('treino_aula', {
  id: uuid('id').primaryKey(), // nasce na tela, ou sai do motivo quando é a rotina que propõe
  ordem: bigint('ordem', { mode: 'number' }).generatedAlwaysAsIdentity(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id')
    .notNull()
    .references(() => unidade.id, { onDelete: 'cascade' }),
  origem: text('origem').notNull(), // cozinha | documento | guia
  procedimentoId: text('procedimento_id').notNull(),
  procedimento: text('procedimento').notNull(),
  procedimentoMarca: text('procedimento_marca').notNull(),
  versaoEm: timestamp('versao_em', { withTimezone: true }).notNull(),
  motivo: text('motivo').notNull(), // gente | erro | pedido
  erro: text('erro'), // taxa_no_balcao | sem_pedir | comanda_perdida | faltou_item
  erroQuantos: integer('erro_quantos'),
  funcoes: uuid('funcoes').array().notNull().default(sql`'{}'`), // vazio: a equipe toda
  novos: boolean('novos').notNull().default(true),
  // O texto entra inteiro ou não entra: sem ele, a aula é só a proposta.
  nome: text('nome'),
  passos: text('passos').array(),
  passoCerto: smallint('passo_certo'),
  pergunta: text('pergunta'),
  certa: text('certa'),
  erradas: text('erradas').array(),
  escritaPor: text('escrita_por'), // ia | pessoa
  iaEscrevendo: boolean('ia_escrevendo').notNull().default(false),
  iaEm: timestamp('ia_em', { withTimezone: true }),
  iaTentativas: smallint('ia_tentativas').notNull().default(0),
  versao: integer('versao').notNull().default(1),
  criadaPor: uuid('criada_por'),
  criadaPorNome: text('criada_por_nome'),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  mandadaEm: timestamp('mandada_em', { withTimezone: true }),
  mandadaPor: uuid('mandada_por'),
  mandadaPorNome: text('mandada_por_nome'),
  apagadaEm: timestamp('apagada_em', { withTimezone: true }),
  apagadaPor: uuid('apagada_por'),
  apagadaPorNome: text('apagada_por_nome'),
});

// Quem recebe e quando fez. Quem errou a pergunta não é guardado em lugar nenhum.
export const treinoQuem = pgTable(
  'treino_quem',
  {
    aulaId: uuid('aula_id')
      .notNull()
      .references(() => treinoAula.id, { onDelete: 'cascade' }),
    colaboradorId: uuid('colaborador_id')
      .notNull()
      .references(() => colaborador.id, { onDelete: 'cascade' }),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => empresa.id, { onDelete: 'cascade' }),
    novaDesde: date('nova_desde'),
    feitoEm: timestamp('feito_em', { withTimezone: true }),
    lembradoEm: timestamp('lembrado_em', { withTimezone: true }),
    criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => ({ pk: primaryKey({ columns: [t.aulaId, t.colaboradorId] }) }),
);

export const salaoSom = pgTable('salao_som', {
  id: uuid('id').primaryKey(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id')
    .notNull()
    .references(() => unidade.id, { onDelete: 'cascade' }),
  reclamouEm: timestamp('reclamou_em', { withTimezone: true }).notNull(),
  por: uuid('por'),
  porNome: text('por_nome'),
  baixouEm: timestamp('baixou_em', { withTimezone: true }),
  baixouPor: uuid('baixou_por'),
  baixouPorNome: text('baixou_por_nome'),
  desfeitoEm: timestamp('desfeito_em', { withTimezone: true }),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
});

export const salaoRecado = pgTable('salao_recado', {
  id: uuid('id').primaryKey(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id')
    .notNull()
    .references(() => unidade.id, { onDelete: 'cascade' }),
  numero: integer('numero').notNull(), // da empresa, pelo contador das compras
  tipo: text('tipo').notNull(), // lista | cobrancas | pergunta | curso
  sobre: text('sobre').notNull(),
  paraId: uuid('para_id')
    .notNull()
    .references(() => colaborador.id, { onDelete: 'cascade' }),
  texto: text('texto').notNull(),
  marca: text('marca').notNull(),
  criadoPor: uuid('criado_por'),
  criadoPorNome: text('criado_por_nome'),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  mandadoEm: timestamp('mandado_em', { withTimezone: true }),
  mandadoPor: uuid('mandado_por'),
  mandadoPorNome: text('mandado_por_nome'),
  vistoEm: timestamp('visto_em', { withTimezone: true }),
});

// ===== O que o Mister pode fazer sem perguntar (mig 651, só nuvem) =====
// Protótipo `mockups/regem-mister-autorizacoes.html`, fases SQ1 e SQ2.
// A frase assinada com o PIN: o que foi assinado não muda (há um gatilho), e mudar ou renovar é outra linha da mesma raiz.
export const misterAutorizacao = pgTable('mister_autorizacao', {
  id: uuid('id').primaryKey(), // nasce na tela: a mesma tentativa é uma linha só
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  raizId: uuid('raiz_id').notNull(),
  tipo: text('tipo').notNull(), // o catálogo fechado: `mister/autorizacoes/catalogo.ts`
  lojas: uuid('lojas').array().notNull(), // as que existiam na assinatura
  limite: smallint('limite').notNull(),
  por: text('por').notNull(), // dia | mes
  valorCentavos: bigint('valor_centavos', { mode: 'number' }), // só nas que mexem com dinheiro: nenhuma hoje
  dias: smallint('dias').notNull(), // 30 | 60 | 90
  de: date('de').notNull(),
  ate: date('ate').notNull(),
  frase: text('frase').notNull(),
  fica: text('fica').notNull(),
  marca: text('marca').notNull(), // a impressão da frase que a tela mostrou
  porta: smallint('porta').notNull(), // a versão da ação no código
  assinadaPor: uuid('assinada_por').notNull(),
  assinadaEm: timestamp('assinada_em', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  fim: text('fim'), // parou | mudou | renovou | falhas | nao_era | acesso | ligacao | porta
  fimEm: timestamp('fim_em', { withTimezone: true }),
  fimPor: uuid('fim_por'),
  fimMotivo: text('fim_motivo'),
  versao: integer('versao').notNull().default(1),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
});

// A loja em que alguém parou uma autorização que vale em mais de uma.
export const misterAutorizacaoFora = pgTable(
  'mister_autorizacao_fora',
  {
    autorizacaoId: uuid('autorizacao_id')
      .notNull()
      .references(() => misterAutorizacao.id, { onDelete: 'cascade' }),
    unidadeId: uuid('unidade_id')
      .notNull()
      .references(() => unidade.id, { onDelete: 'cascade' }),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => empresa.id, { onDelete: 'cascade' }),
    saiuPor: uuid('saiu_por').notNull(),
    motivo: text('motivo'),
    saiuEm: timestamp('saiu_em', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => ({ pk: primaryKey({ columns: [t.autorizacaoId, t.unidadeId] }) }),
);

// Cada uso, com o fato do registro do Regem. O mesmo fato é usado uma vez só (índice único por empresa, tipo e fato).
export const misterAutorizacaoUso = pgTable('mister_autorizacao_uso', {
  id: uuid('id').primaryKey().defaultRandom(),
  ordem: bigint('ordem', { mode: 'number' }).generatedAlwaysAsIdentity(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  autorizacaoId: uuid('autorizacao_id')
    .notNull()
    .references(() => misterAutorizacao.id, { onDelete: 'cascade' }),
  raizId: uuid('raiz_id').notNull(),
  tipo: text('tipo').notNull(),
  unidadeId: uuid('unidade_id')
    .notNull()
    .references(() => unidade.id, { onDelete: 'cascade' }),
  fato: text('fato').notNull(),
  fatoEm: timestamp('fato_em', { withTimezone: true }).notNull(),
  dia: date('dia').notNull(), // o dia da loja: é por ele que o limite conta
  oQue: text('o_que').notNull(),
  dados: jsonb('dados').notNull().default({}),
  situacao: text('situacao').notNull().default('reservado'), // reservado | saindo | feito | falhou | sem_resposta | nao_saiu | nao_desta_vez
  resultado: text('resultado'),
  propostaId: uuid('proposta_id'),
  pedidoPlanoId: uuid('pedido_plano_id'),
  saiuEm: timestamp('saiu_em', { withTimezone: true }),
  fechadoEm: timestamp('fechado_em', { withTimezone: true }),
  naoEra: text('nao_era'), // estoque_errado | nao_queria | outro
  naoEraEm: timestamp('nao_era_em', { withTimezone: true }),
  naoEraPor: uuid('nao_era_por'),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
});

export const misterAutorizacaoOferta = pgTable('mister_autorizacao_oferta', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  tipo: text('tipo').notNull(),
  unidadeId: uuid('unidade_id').references(() => unidade.id, { onDelete: 'cascade' }),
  de: text('de').notNull(), // mister | gerente
  pedidaPor: uuid('pedida_por'),
  porque: text('porque'),
  situacao: text('situacao').notNull().default('aberta'), // aberta | agora_nao | nunca | assinada
  voltaEm: date('volta_em'),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  respondidaEm: timestamp('respondida_em', { withTimezone: true }),
  respondidaPor: uuid('respondida_por'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
});

export const misterAutorizacaoAjuste = pgTable('mister_autorizacao_ajuste', {
  tenantId: uuid('tenant_id')
    .primaryKey()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  oferecer: boolean('oferecer').notNull().default(true),
  oferecerVezes: smallint('oferecer_vezes').notNull().default(6), // 5 | 6 | 10
  agoraNao: smallint('agora_nao').notNull().default(30), // 30 | 90 dias; 0 = não oferecer mais
  avisarAntes: smallint('avisar_antes').notNull().default(1), // 1 | 2 dias
  contar: text('contar').notNull().default('resumo'), // resumo | hora | os_dois
  gerentePara: boolean('gerente_para').notNull().default(true),
  diasNova: smallint('dias_nova').notNull().default(90), // 30 | 60 | 90
  versao: integer('versao').notNull().default(1),
  mudadoPor: uuid('mudado_por'),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
});

// O limite de cancelamentos do atendente (`robo_config.cancela_por_dia`): os pedidos que já ocupam lugar no dia, por loja.
export const atendenteCancelaDia = pgTable('atendente_cancela_dia', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id').references(() => unidade.id, { onDelete: 'cascade' }),
  dia: date('dia').notNull(),
  pedidos: uuid('pedidos').array().notNull().default(sql`'{}'`),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
});

// ===== A loja nos assistentes de IA, e o Regem na IA do dono (mig 655, só nuvem) =====
// Protótipo `mockups/regem-ia-do-dono.html`, fases VI1 e VI3.
// Quantos chegaram ao cardápio por um assistente: um número por dia, loja e assistente. Nada de pessoa nem de pedido.
export const assistenteChegada = pgTable('assistente_chegada', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id').references(() => unidade.id, { onDelete: 'cascade' }),
  dia: date('dia').notNull(),
  assistente: text('assistente').notNull(), // a lista fechada: `assistentes-de-ia/chegada.regras.ts`
  visitas: integer('visitas').notNull().default(1),
});

// O cardápio que a loja tirou dos assistentes e das buscas. Sem a linha, eles leem.
export const assistenteVitrine = pgTable('assistente_vitrine', {
  cardapioId: uuid('cardapio_id')
    .primaryKey()
    .references(() => cardapioConfig.id, { onDelete: 'cascade' }),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  leem: boolean('leem').notNull().default(true),
  mudadoPor: uuid('mudado_por'),
  mudadoEm: timestamp('mudado_em', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
});

// O que o gerente pediu ao presidente: corrigir um item da loja dele, ou ligar a IA dele.
export const assistentePedido = pgTable('assistente_pedido', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  tipo: text('tipo').notNull(), // item | ligacao
  unidadeId: uuid('unidade_id')
    .notNull()
    .references(() => unidade.id, { onDelete: 'cascade' }),
  pedidoPor: uuid('pedido_por').notNull(),
  alvo: text('alvo').notNull(),
  situacao: text('situacao').notNull().default('aberto'), // aberto | feito | agora_nao
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  respondidoEm: timestamp('respondido_em', { withTimezone: true }),
  respondidoPor: uuid('respondido_por'),
});

export const iaDonoAjuste = pgTable('ia_dono_ajuste', {
  tenantId: uuid('tenant_id')
    .primaryKey()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  valeDias: smallint('vale_dias').notNull().default(90), // 30 | 90 | 180
  limiteHora: smallint('limite_hora').notNull().default(60), // 30 | 60 | 120
  venda99: boolean('venda_99').notNull().default(false),
  versao: integer('versao').notNull().default(1),
  mudadoPor: uuid('mudado_por'),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
});

// Cada IA ligada. Dono, loja, IA e endereço não mudam, e a desligada não volta (há um gatilho).
export const iaDonoLigacao = pgTable('ia_dono_ligacao', {
  id: uuid('id').primaryKey(), // nasce na tela: a mesma tentativa é uma ligação só
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  ia: text('ia').notNull(), // claude | chatgpt
  colaboradorId: uuid('colaborador_id')
    .notNull()
    .references(() => colaborador.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id').references(() => unidade.id, { onDelete: 'cascade' }), // nula = todas as lojas
  assuntos: text('assuntos').array().notNull(), // vendas | pedidos | estoque | contas
  marca: text('marca').notNull(), // a impressão do endereço, que só aparece na criação
  desde: date('desde').notNull(),
  ate: date('ate').notNull(),
  valeDias: smallint('vale_dias').notNull(),
  ligadaPor: uuid('ligada_por').notNull(),
  ligadaEm: timestamp('ligada_em', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  entrouEm: timestamp('entrou_em', { withTimezone: true }),
  ultimaEm: timestamp('ultima_em', { withTimezone: true }),
  usos: timestamp('usos', { withTimezone: true }).array().notNull().default(sql`'{}'`), // as consultas da última hora
  parouEm: timestamp('parou_em', { withTimezone: true }),
  parouPor: text('parou_por'), // limite | codigo
  parouCom: smallint('parou_com'),
  parouLimite: smallint('parou_limite'),
  desligadaEm: timestamp('desligada_em', { withTimezone: true }),
  desligadaPor: uuid('desligada_por'),
  desligadaPorque: text('desligada_porque'), // pessoa | acesso
  versao: integer('versao').notNull().default(1),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
});

export const iaDonoCodigo = pgTable('ia_dono_codigo', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  ligacaoId: uuid('ligacao_id')
    .notNull()
    .references(() => iaDonoLigacao.id, { onDelete: 'cascade' }),
  marca: text('marca').notNull(),
  desafio: text('desafio').notNull(),
  volta: text('volta').notNull(),
  venceEm: timestamp('vence_em', { withTimezone: true }).notNull(),
  usadoEm: timestamp('usado_em', { withTimezone: true }),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
});

export const iaDonoToken = pgTable('ia_dono_token', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  ligacaoId: uuid('ligacao_id')
    .notNull()
    .references(() => iaDonoLigacao.id, { onDelete: 'cascade' }),
  familia: uuid('familia').notNull(),
  marca: text('marca').notNull(),
  venceEm: timestamp('vence_em', { withTimezone: true }).notNull(),
  marcaRenova: text('marca_renova').notNull(),
  renovaAte: timestamp('renova_ate', { withTimezone: true }).notNull(),
  trocadoEm: timestamp('trocado_em', { withTimezone: true }),
  encerradoEm: timestamp('encerrado_em', { withTimezone: true }),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
});

// "O que ela leu": o que o Regem buscou e o que saiu. O texto que a IA mandou nunca é gravado. 90 dias.
export const iaDonoConsulta = pgTable('ia_dono_consulta', {
  id: uuid('id').primaryKey().defaultRandom(),
  ordem: bigint('ordem', { mode: 'number' }).generatedAlwaysAsIdentity(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  ligacaoId: uuid('ligacao_id')
    .notNull()
    .references(() => iaDonoLigacao.id, { onDelete: 'cascade' }),
  em: timestamp('em', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  assunto: text('assunto').notNull(), // vendas | pedidos | estoque | contas | outro
  titulo: text('titulo').notNull(),
  desfecho: text('desfecho').notNull().default('lendo'), // lendo | ok | parte | nao | parada | falhou
  motivo: text('motivo'), // a lista fechada: `ia-do-dono/consulta.contas.ts`
  saiu: jsonb('saiu').notNull().default(sql`'[]'::jsonb`),
  linhas: integer('linhas').notNull().default(0),
  fora: text('fora').array().notNull().default(sql`'{}'`),
  quantas: smallint('quantas'),
  limite: smallint('limite'),
});

// ===== Quanto preparar (mig 653, @cloud-only; protótipo `mockups/regem-quanto-preparar.html`) =====
// A venda, a receita, o saldo e as ordens não se copiam: a conta sai deles (`modules/quanto-preparar`). O que cada tabela guarda está no
// cabeçalho da migration.
export const preparoAjuste = pgTable('preparo_ajuste', {
  tenantId: uuid('tenant_id')
    .primaryKey()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  prontaAs: text('pronta_as').notNull().default('14:00'), // 11:00 | 14:00 | 16:00
  chuvaEDatas: boolean('chuva_e_datas').notNull().default(true),
  folga: smallint('folga'), // 5 | 10 | 15 por cento em tudo; nula = a de cada item
  freezer: boolean('freezer').notNull().default(true),
  versao: integer('versao').notNull().default(0), // 0 = ninguém salvou ajuste ainda
  quemId: uuid('quem_id'),
  quemNome: text('quem_nome'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
});

// O que a pessoa disse de um item numa loja. `tem_*` só vale para o dia `tem_dia`.
export const preparoItem = pgTable(
  'preparo_item',
  {
    unidadeId: uuid('unidade_id')
      .notNull()
      .references(() => unidade.id, { onDelete: 'cascade' }),
    itemId: uuid('item_id')
      .notNull()
      .references(() => itemEstoque.id, { onDelete: 'cascade' }),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => empresa.id, { onDelete: 'cascade' }),
    folga: smallint('folga'), // 0 a 50 por cento
    prontoAte: text('pronto_ate'), // HH:MM
    pacote: numeric('pacote', { precision: 14, scale: 3 }), // o que se guarda congelado, na unidade do item
    quemId: uuid('quem_id'),
    quemNome: text('quem_nome'),
    temQuanto: numeric('tem_quanto', { precision: 14, scale: 3 }),
    temSaiu: numeric('tem_saiu', { precision: 14, scale: 3 }),
    temDia: date('tem_dia'),
    temEm: timestamp('tem_em', { withTimezone: true }),
    temPorId: uuid('tem_por_id'),
    temPorNome: text('tem_por_nome'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => ({ pk: primaryKey({ columns: [t.unidadeId, t.itemId] }) }),
);

export const preparoDia = pgTable('preparo_dia', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id')
    .notNull()
    .references(() => unidade.id, { onDelete: 'cascade' }),
  itemId: uuid('item_id').references(() => itemEstoque.id, { onDelete: 'cascade' }), // nulo = a loja inteira
  dia: date('dia').notNull(),
  tipo: text('tipo').notNull(), // fora | acabou | contar
  motivo: text('motivo').notNull(),
  hora: text('hora'), // só 'acabou'
  origem: text('origem').notNull().default('pessoa'), // pessoa | estoque | pausa
  sabidoEm: date('sabido_em').notNull(),
  quemId: uuid('quem_id'),
  quemNome: text('quem_nome'),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
});

// A previsão de um item num dia, feita antes da venda. Nunca se refaz por cima.
export const preparoPrevisao = pgTable(
  'preparo_previsao',
  {
    unidadeId: uuid('unidade_id')
      .notNull()
      .references(() => unidade.id, { onDelete: 'cascade' }),
    itemId: uuid('item_id')
      .notNull()
      .references(() => itemEstoque.id, { onDelete: 'cascade' }),
    dia: date('dia').notNull(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => empresa.id, { onDelete: 'cascade' }),
    versao: smallint('versao').notNull(), // a da conta
    unidade: text('unidade').notNull(),
    dias: smallint('dias').notNull(),
    media: numeric('media', { precision: 16, scale: 4 }).notNull(),
    chuva: numeric('chuva', { precision: 16, scale: 4 }),
    data: numeric('data', { precision: 16, scale: 4 }),
    previsto: numeric('previsto', { precision: 16, scale: 4 }).notNull(),
    folga: smallint('folga').notNull(),
    gravadaEm: timestamp('gravada_em', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => ({ pk: primaryKey({ columns: [t.unidadeId, t.itemId, t.dia] }) }),
);

// A conta do dia já feita: dado que se refaz.
export const preparoLoja = pgTable('preparo_loja', {
  unidadeId: uuid('unidade_id')
    .primaryKey()
    .references(() => unidade.id, { onDelete: 'cascade' }),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  dia: date('dia').notNull(),
  versao: smallint('versao').notNull(),
  marca: text('marca').notNull(),
  conta: jsonb('conta').notNull(),
  feitaEm: timestamp('feita_em', { withTimezone: true }).notNull(),
});

// ===== Entregador de fora (mig 656, @cloud-only; protótipo `mockups/regem-entregador-de-fora.html`) =====
// Quem está na rua, a hora prometida e o que o da casa custa não se copiam (`modules/entregador-de-fora`). O que cada tabela guarda está no
// cabeçalho da migration.
export const entregaForaAjuste = pgTable('entrega_fora_ajuste', {
  tenantId: uuid('tenant_id')
    .primaryKey()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  esperaMin: smallint('espera_min').notNull().default(0), // 0 | 5 | 8
  oferecerPix: boolean('oferecer_pix').notNull().default(true),
  tetoPedido: integer('teto_pedido').notNull().default(1500), // centavos: 1200 | 1500 | 2000
  tetoDia: integer('teto_dia').notNull().default(6000), // centavos, de cada loja: 4000 | 6000 | 10000
  juntar: boolean('juntar').notNull().default(true),
  escolha: text('escolha').notNull().default('barato'), // barato | primeiro
  versao: integer('versao').notNull().default(0), // 0 = ninguém salvou ajuste ainda
  quemId: uuid('quem_id'),
  quemNome: text('quem_nome'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
});

export const entregaForaServico = pgTable(
  'entrega_fora_servico',
  {
    unidadeId: uuid('unidade_id')
      .notNull()
      .references(() => unidade.id, { onDelete: 'cascade' }),
    servico: text('servico').notNull(), // ifood | lalamove
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => empresa.id, { onDelete: 'cascade' }),
    ligado: boolean('ligado').notNull().default(false),
    resposta: text('resposta').notNull().default('nao_conferido'), // nao_conferido | pronto | sem_servico | nao_respondeu
    motivo: text('motivo'),
    conferidoEm: timestamp('conferido_em', { withTimezone: true }),
    quemId: uuid('quem_id'),
    quemNome: text('quem_nome'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => ({ pk: primaryKey({ columns: [t.unidadeId, t.servico] }) }),
);

// O preço que um serviço deu, ou o motivo de não ter dado. Nada do cliente.
export const entregaForaPreco = pgTable('entrega_fora_preco', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id')
    .notNull()
    .references(() => unidade.id, { onDelete: 'cascade' }),
  servico: text('servico').notNull(),
  pedidos: uuid('pedidos').array().notNull(),
  cotacaoId: text('cotacao_id'),
  centavos: integer('centavos'),
  valeAte: timestamp('vale_ate', { withTimezone: true }),
  lojaEm: timestamp('loja_em', { withTimezone: true }),
  chegaEm: timestamp('chega_em', { withTimezone: true }),
  recusa: text('recusa'),
  motivo: text('motivo'),
  pedidoEm: timestamp('pedido_em', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
});

// O gerente pediu ao presidente, ou a loja vai esperar alguém da casa. Um aberto por pedido.
export const entregaForaRecado = pgTable('entrega_fora_recado', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id')
    .notNull()
    .references(() => unidade.id, { onDelete: 'cascade' }),
  pedidoId: uuid('pedido_id')
    .notNull()
    .references(() => pedidoExterno.id, { onDelete: 'cascade' }),
  tipo: text('tipo').notNull(), // pedir | esperar
  precoId: uuid('preco_id'),
  centavos: integer('centavos'),
  colaboradorId: uuid('colaborador_id').references(() => colaborador.id, { onDelete: 'cascade' }),
  chegaEm: timestamp('chega_em', { withTimezone: true }),
  quemId: uuid('quem_id'),
  quemNome: text('quem_nome'),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  fimEm: timestamp('fim_em', { withTimezone: true }),
  fim: text('fim'), // chamou | nao | saiu | trocou
  fimPor: uuid('fim_por'),
});

// A situação sai das horas de cada passo (`corrida.ts`), nunca de um campo à parte.
export const entregaForaCorrida = pgTable('entrega_fora_corrida', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id')
    .notNull()
    .references(() => unidade.id, { onDelete: 'cascade' }),
  servico: text('servico').notNull(),
  chave: uuid('chave').notNull(), // a intenção de quem tocou
  dia: date('dia').notNull(), // o da loja
  cotacaoId: text('cotacao_id').notNull(),
  aprovadoCentavos: integer('aprovado_centavos').notNull(),
  centavos: integer('centavos').notNull(),
  cobranca: text('cobranca').notNull().default('valor'), // valor | nada | a_conferir
  taxaCentavos: integer('taxa_centavos').notNull().default(0), // o que o cliente pagou de entrega
  prevLojaEm: timestamp('prev_loja_em', { withTimezone: true }),
  prevChegaEm: timestamp('prev_chega_em', { withTimezone: true }).notNull(),
  prometidoEm: timestamp('prometido_em', { withTimezone: true }),
  externoId: text('externo_id'),
  quemId: uuid('quem_id'),
  quemNome: text('quem_nome'),
  pedidaPorNome: text('pedida_por_nome'),
  entregadorNome: text('entregador_nome'), // só o primeiro nome
  entregadorVeiculo: text('entregador_veiculo'),
  codigoVolta: text('codigo_volta'),
  motivo: text('motivo'),
  atencao: text('atencao'),
  porFalta: boolean('por_falta').notNull().default(false),
  cancelouPorNome: text('cancelou_por_nome'),
  cancelarEm: timestamp('cancelar_em', { withTimezone: true }), // a última vez que o Regem pediu o cancelamento
  pediuEm: timestamp('pediu_em', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  registradaEm: timestamp('registrada_em', { withTimezone: true }),
  semRespostaEm: timestamp('sem_resposta_em', { withTimezone: true }),
  recusouEm: timestamp('recusou_em', { withTimezone: true }),
  aceitouEm: timestamp('aceitou_em', { withTimezone: true }),
  naLojaEm: timestamp('na_loja_em', { withTimezone: true }),
  pegouEm: timestamp('pegou_em', { withTimezone: true }),
  noClienteEm: timestamp('no_cliente_em', { withTimezone: true }),
  entregouEm: timestamp('entregou_em', { withTimezone: true }),
  voltandoEm: timestamp('voltando_em', { withTimezone: true }),
  voltouEm: timestamp('voltou_em', { withTimezone: true }),
  cancelandoEm: timestamp('cancelando_em', { withTimezone: true }),
  cancelouEm: timestamp('cancelou_em', { withTimezone: true }),
  ninguemEm: timestamp('ninguem_em', { withTimezone: true }),
  fimEm: timestamp('fim_em', { withTimezone: true }),
  aFazer: text('a_fazer').array().notNull().default(sql`'{}'`), // saiu | entregue | voltou | acabou_sem_levar
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
});

export const entregaForaCorridaPedido = pgTable(
  'entrega_fora_corrida_pedido',
  {
    corridaId: uuid('corrida_id')
      .notNull()
      .references(() => entregaForaCorrida.id, { onDelete: 'cascade' }),
    pedidoId: uuid('pedido_id')
      .notNull()
      .references(() => pedidoExterno.id, { onDelete: 'cascade' }),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => empresa.id, { onDelete: 'cascade' }),
    viva: boolean('viva').notNull().default(true),
    rastreioUrl: text('rastreio_url'), // a página do serviço, que o cliente abre
  },
  (t) => ({ pk: primaryKey({ columns: [t.corridaId, t.pedidoId] }) }),
);

export const entregaForaEvento = pgTable(
  'entrega_fora_evento',
  {
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => empresa.id, { onDelete: 'cascade' }),
    eventoId: text('evento_id').notNull(),
    corridaId: uuid('corrida_id')
      .notNull()
      .references(() => entregaForaCorrida.id, { onDelete: 'cascade' }),
    nome: text('nome').notNull(),
    em: timestamp('em', { withTimezone: true }),
    recebidoEm: timestamp('recebido_em', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => ({ pk: primaryKey({ columns: [t.tenantId, t.eventoId] }) }),
);

export const entregaForaPin = pgTable(
  'entrega_fora_pin',
  {
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => empresa.id, { onDelete: 'cascade' }),
    colaboradorId: uuid('colaborador_id')
      .notNull()
      .references(() => colaborador.id, { onDelete: 'cascade' }),
    alvo: text('alvo').notNull(),
    erros: integer('erros').notNull().default(0),
    errosEm: timestamp('erros_em', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({ pk: primaryKey({ columns: [t.tenantId, t.colaboradorId, t.alvo] }) }),
);

// ===== conferir pela foto e pelo caixa ===== (mig 654; protótipo `mockups/regem-camera-e-foto.html`, fases OL1 e OL2)
// `foto_certa` desce à loja; as outras quatro são só da nuvem. As contas moram em `modules/camera-e-foto/`.
export const fotoCerta = pgTable('foto_certa', {
  id: uuid('id').primaryKey(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id')
    .notNull()
    .references(() => unidade.id, { onDelete: 'cascade' }),
  tarefaDefId: uuid('tarefa_def_id').notNull(), // sem chave estrangeira: pode chegar à loja antes da tarefa
  tarefa: text('tarefa').notNull(), // o título: a tarefa de todo dia nasce de novo a cada dia, e é a mesma por ele
  versao: integer('versao').notNull().default(1),
  nome: text('nome').notNull(),
  tipo: text('tipo').notNull(), // prato | vitrine | limpeza | salao
  url: text('url').notNull(),
  pontos: jsonb('pontos').notNull().default([]), // de 1 a 5 frases
  compara: boolean('compara').notNull().default(false), // as duas derivadas pela nuvem, das chaves e dos ajustes
  recusaRepetida: boolean('recusa_repetida').notNull().default(false),
  valeDesde: timestamp('vale_desde', { withTimezone: true }).notNull().defaultNow(),
  saiuEm: timestamp('saiu_em', { withTimezone: true }), // nula = a que vale
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const fotoConferida = pgTable('foto_conferida', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id')
    .notNull()
    .references(() => unidade.id, { onDelete: 'cascade' }),
  fotoCertaId: uuid('foto_certa_id')
    .notNull()
    .references(() => fotoCerta.id, { onDelete: 'cascade' }),
  tarefaDefId: uuid('tarefa_def_id').notNull(),
  tarefaInstanciaId: uuid('tarefa_instancia_id')
    .notNull()
    .references(() => tarefaInstancia.id, { onDelete: 'cascade' }),
  foto: text('foto').notNull(),
  dia: date('dia').notNull(),
  tiradaEm: timestamp('tirada_em', { withTimezone: true }).notNull(),
  arquivo: text('arquivo'),
  situacao: text('situacao').notNull().default('espera'), // espera | lida | repetida | sem_leitura
  respostas: jsonb('respostas'), // sim | nao | nao_da_para_ver, um por ponto
  temGente: boolean('tem_gente'),
  repetidaDe: date('repetida_de'),
  tentativas: smallint('tentativas').notNull().default(0),
  proximaEm: timestamp('proxima_em', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  pega: uuid('pega'),
  pegaAte: timestamp('pega_ate', { withTimezone: true }),
  motivo: text('motivo'),
  lidaEm: timestamp('lida_em', { withTimezone: true }),
  decidido: text('decidido'), // leu_errado | mudou
  decididoEm: timestamp('decidido_em', { withTimezone: true }),
  outraTarefaId: uuid('outra_tarefa_id'),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
});

export const fotoRecado = pgTable('foto_recado', {
  id: uuid('id').primaryKey(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id')
    .notNull()
    .references(() => unidade.id, { onDelete: 'cascade' }),
  fotoCertaId: uuid('foto_certa_id')
    .notNull()
    .references(() => fotoCerta.id, { onDelete: 'cascade' }),
  faltam: jsonb('faltam').notNull().default([]),
  quando: text('quando').notNull(), // agora | turno
  saiEm: timestamp('sai_em', { withTimezone: true }).notNull(),
  saiuEm: timestamp('saiu_em', { withTimezone: true }),
  alertaId: uuid('alerta_id'),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
});

// O turno que cancelou muito mais do que o comum. Não diz quem estava no caixa, em lugar nenhum.
export const caixaCaso = pgTable('caixa_caso', {
  id: uuid('id').primaryKey(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id')
    .notNull()
    .references(() => unidade.id, { onDelete: 'cascade' }),
  sessaoId: uuid('sessao_id'),
  tipo: text('tipo').notNull(), // cancela | sangria
  caixa: text('caixa').notNull().default(''),
  dia: date('dia').notNull(),
  iguais: jsonb('iguais').notNull().default([]),
  linhas: jsonb('linhas').notNull().default([]),
  regra: smallint('regra').notNull(),
  conversa: jsonb('conversa'),
  toques: jsonb('toques').notNull().default({}),
  versao: integer('versao').notNull().default(1),
  turnoFechadoEm: timestamp('turno_fechado_em', { withTimezone: true }).notNull(),
  lidoEm: timestamp('lido_em', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  fechadoEm: timestamp('fechado_em', { withTimezone: true }),
  total: integer('total').notNull().default(0),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
});

export const cameraFotoAjuste = pgTable('camera_foto_ajuste', {
  tenantId: uuid('tenant_id')
    .primaryKey()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  caixaLigado: boolean('caixa_ligado').notNull().default(false),
  caixaLigadoEm: timestamp('caixa_ligado_em', { withTimezone: true }),
  aPartirDe: smallint('a_partir_de').notNull().default(4),
  cienciaDocumentoId: uuid('ciencia_documento_id'),
  impactoRef: text('impacto_ref'),
  impactoNome: text('impacto_nome'),
  impactoEm: timestamp('impacto_em', { withTimezone: true }),
  compararFoto: boolean('comparar_foto').notNull().default(true),
  pedirOutra: boolean('pedir_outra').notNull().default(true),
  quandoAcabando: text('quando_acabando').notNull().default('prato_vitrine'), // prato_vitrine | parar
  leitura: text('leitura'), // pronta | sem_ligacao | nao_chegou
  leituraEm: timestamp('leitura_em', { withTimezone: true }),
  versao: integer('versao').notNull().default(1),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
});

// ===== o recorte do balcão e as câmeras pelo Farol ===== (mig 667; fase OL3)
// Só da nuvem. A imagem (`conteudo`, cifrada) não está aqui de propósito: só `modules/camera-e-foto/recortes.service.ts` a lê, na rota do presidente.
export const caixaRecorte = pgTable('caixa_recorte', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id')
    .notNull()
    .references(() => unidade.id, { onDelete: 'cascade' }),
  casoId: uuid('caso_id')
    .notNull()
    .references(() => caixaCaso.id, { onDelete: 'cascade' }),
  linhaId: uuid('linha_id').notNull(),
  em: timestamp('em', { withTimezone: true }).notNull(),
  situacao: text('situacao').notNull().default('pedido'), // pedido | pronto | sem_recorte
  tentativa: smallint('tentativa').notNull().default(1),
  farolId: uuid('farol_id'),
  noFarol: boolean('no_farol').notNull().default(false),
  motivo: text('motivo'),
  camera: text('camera'),
  canal: smallint('canal'),
  instante: timestamp('instante', { withTimezone: true }),
  relogioS: integer('relogio_s'),
  relogioEm: timestamp('relogio_em', { withTimezone: true }),
  mime: text('mime'),
  bytes: integer('bytes'),
  largura: integer('largura'),
  altura: integer('altura'),
  sha256: text('sha256'),
  pedidoEm: timestamp('pedido_em', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  sozinhoEm: timestamp('sozinho_em', { withTimezone: true }), // mig 670; nula: o presidente pediu
  prontoEm: timestamp('pronto_em', { withTimezone: true }),
  abertoEm: timestamp('aberto_em', { withTimezone: true }),
  abertoPor: uuid('aberto_por'),
  noMaximo: date('no_maximo').notNull(),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
});

export const cameraLeitura = pgTable('camera_leitura', {
  unidadeId: uuid('unidade_id')
    .primaryKey()
    .references(() => unidade.id, { onDelete: 'cascade' }),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  lidoEm: timestamp('lido_em', { withTimezone: true }),
  cameras: jsonb('cameras').notNull().default([]),
  programaLigado: boolean('programa_ligado'),
  programaVistoEm: timestamp('programa_visto_em', { withTimezone: true }),
  mandaRecorte: boolean('manda_recorte'),
  falha: text('falha'),
  tentouEm: timestamp('tentou_em', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
});

export const caixaRecorteAjuste = pgTable('caixa_recorte_ajuste', {
  tenantId: uuid('tenant_id')
    .primaryKey()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  guardaDias: smallint('guarda_dias').notNull().default(30), // 15 | 30 | 60
  pedeSozinho: boolean('pede_sozinho').notNull().default(false), // mig 670
  pedeSozinhoEm: timestamp('pede_sozinho_em', { withTimezone: true }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
});

// ===== o lixo e a doação ===== (mig 673, nas duas pontas; protótipo `mockups/regem-quanto-preparar.html`, aba "O lixo")
// `lixo_resposta` e `doacao_alimento` nascem na loja ou na nuvem; as outras três só a nuvem escreve, e descem. As contas moram em `modules/lixo/`.
export const lixoAjuste = pgTable('lixo_ajuste', {
  id: uuid('id').primaryKey(), // o da empresa
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  perguntar: boolean('perguntar').notNull().default(true),
  diasAntes: integer('dias_antes').notNull().default(2), // 1 | 2 | 3
  doar: boolean('doar').notNull().default(true),
  naLoja: boolean('na_loja').notNull().default(false),
  versao: integer('versao').notNull().default(1),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const lixoResposta = pgTable('lixo_resposta', {
  id: uuid('id').primaryKey(), // da loja, do dia e do item
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id').notNull(),
  dia: date('dia').notNull(),
  itemId: uuid('item_id'), // null = não sobrou nada no dia inteiro
  fim: text('fim').notNull(), // lixo | guardado | nada
  quantidade: numeric('quantidade'),
  unidadeMedida: text('unidade_medida'),
  palpite: numeric('palpite'),
  desperdicioId: uuid('desperdicio_id'),
  respondidoPorId: uuid('respondido_por_id'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const doacaoAlimento = pgTable('doacao_alimento', {
  id: uuid('id').primaryKey(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id').notNull(),
  dia: date('dia').notNull(),
  itemId: uuid('item_id').notNull(),
  itemNome: text('item_nome').notNull(),
  loteId: uuid('lote_id'),
  quantidade: numeric('quantidade').notNull(),
  unidadeMedida: text('unidade_medida'),
  custoUnitario: numeric('custo_unitario'),
  quemLevou: text('quem_levou').notNull(), // o banco de alimentos ou a entidade
  naValidade: boolean('na_validade').notNull(),
  naTemperatura: boolean('na_temperatura').notNull(),
  registradoPorId: uuid('registrado_por_id'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const lotePrimeiro = pgTable('lote_primeiro', {
  id: uuid('id').primaryKey(), // o do lote
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id').notNull(),
  itemId: uuid('item_id').notNull(),
  naoPreparar: boolean('nao_preparar').notNull().default(false),
  vale: boolean('vale').notNull().default(true),
  pedidoPorId: uuid('pedido_por_id'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const lixoMudanca = pgTable('lixo_mudanca', {
  id: uuid('id').primaryKey(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => empresa.id, { onDelete: 'cascade' }),
  unidadeId: uuid('unidade_id').notNull(),
  itemId: uuid('item_id').notNull(),
  tipo: text('tipo').notNull(), // teste | motivo
  situacao: text('situacao').notNull(), // teste | ficou | voltou | sabe
  menos: numeric('menos'),
  fazia: numeric('fazia'), // o que a loja fazia nesse dia da semana; null = não se sabe
  diaSemana: smallint('dia_semana'), // 0 = domingo; null = todo dia
  desde: date('desde').notNull(),
  ate: date('ate'),
  texto: text('texto'),
  porId: uuid('por_id'),
  versao: integer('versao').notNull().default(1),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});
