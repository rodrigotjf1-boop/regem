// Perfis de cupom (construtor de cupons). Cada perfil é uma lista ORDENADA de campos;
// cada campo pode ser mostrado/ocultado, ficar em negrito e ter alinhamento
// (esquerda/centro/direita). O cabeçalho e o rodapé continuam de preenchimento livre
// (não são campos daqui). O editor mexe nesses campos; o render respeita
// ordem/alinhamento/negrito (ver renderCupomPerfil).
//
// A config da loja vive em **delivery_config.cupom_perfis** (jsonb) e guarda:
//   - por perfil PADRÃO: só as DIFERENÇAS (override por campo); `perfilEfetivo` funde.
//   - `_custom`: lista de perfis PERSONALIZADOS (definição completa, criados pelo lojista).
//
// Fase 3a — expansão para o conjunto completo de perfis + custom. O WIRING de cada
// perfil ao seu render/gatilho (produção balcão/delivery, cliente totem, sangria/
// suprimento/fechamento) é a Fase 3b; aqui ficam só as DEFINIÇÕES + edição.

export type AlinhamentoCupom = 'esquerda' | 'centro' | 'direita';

export interface CampoCupom {
  key: string; // identificador estável do campo (ou pseudo: _espaco | _tracejado — Fase 4)
  label: string; // rótulo no editor
  visivel: boolean;
  negrito: boolean;
  alinhamento: AlinhamentoCupom;
  fixo?: boolean; // não pode ser ocultado (ex.: itens do corpo)
  tamanho?: 'normal' | 'grande'; // legado (Fase 4) — 'grande' == escala 2; lido como fallback
  escala?: number; // magnificação da fonte 1..4 (1 = normal); térmica só faz múltiplos inteiros
  mini?: boolean; // fonte pequena embutida (Font B) — régua "Pequena"/"Média"
  // Estilo próprio das sublinhas do campo "itens" (destacar na cozinha). Ausente = herda o do campo.
  comp?: { negrito?: boolean; escala?: number; mini?: boolean }; // complementos
  obs?: { negrito?: boolean; escala?: number; mini?: boolean }; // observação
  agrupado?: boolean; // Fase 4 — junta com o campo ANTERIOR na mesma linha (esq | dir)
}

// Pseudo-campos de LAYOUT (Fase 4): não são dados, são elementos de espaçamento.
export const PSEUDO_CAMPOS: Record<string, string> = {
  _espaco: 'Linha em branco',
  _tracejado: 'Linha divisória',
};

// Grupo do perfil (organiza as abas do editor e ajuda a escolher a base do custom).
export type GrupoPerfil = 'cliente' | 'producao' | 'caixa';

export interface PerfilCupom {
  id: string; // 'caixa' | 'entregador' | ... | 'custom_<n>'
  nome: string;
  descricao: string;
  grupo: GrupoPerfil;
  custom?: boolean; // true = perfil criado pelo lojista
  campos: CampoCupom[];
  // S5 — impressoras (equipamento.id) DIRECIONADAS a este perfil. Vazio/ausente =
  // roteamento padrão (impressoras com faz_cupom). As vias saem de cada impressora.
  impressoras?: string[];
  // O CUPOM INTEIRO MAIOR (pedido do dono, 16/11/2026: "aumentar o cupom do caixa em 30%; os de produção estão muito
  // pequenos, aumentar 150%"): quantos passos da régua de tamanhos (`NIVEIS_DA_FONTE`) cada linha sobe — 0 a 2, até o
  // Grande. A térmica só amplia em passos inteiros: 1 passo = Normal → Média (~+40%); 2 = Normal → Grande (o dobro).
  aumento?: number;
}

/**
 * A régua de tamanhos REAIS da térmica — a MESMA do editor (`perfis-cupom.tsx › NIVEIS_FONTE`): a fonte pequena embutida
 * (Font B = `mini`) combinada com a ampliação inteira. Pequena, Normal, Média (~+40%), Grande (2×), Enorme (3×).
 */
export const NIVEIS_DA_FONTE: ReadonlyArray<{ mini: boolean; escala: number }> = [
  { mini: true, escala: 1 },
  { mini: false, escala: 1 },
  { mini: true, escala: 2 },
  { mini: false, escala: 2 },
  { mini: false, escala: 3 },
];
export const AUMENTO_MAXIMO = 2;
/** O degrau mais alto a que o aumento leva: o Grande (2×, 24 colunas na bobina de 80 mm). */
export const NIVEL_MAXIMO_DO_AUMENTO = 3;

/** O degrau da régua de um estilo (a mesma conta do editor). */
export function nivelDaFonte(mini: boolean, escala: number): number {
  if (escala >= 3) return 4;
  if (escala === 2) return mini ? 2 : 3;
  return mini ? 0 : 1;
}

/**
 * O estilo com o cupom aumentado `passos` degraus — no máximo até o GRANDE (2×: 24 colunas na bobina de 80 mm). O que já é
 * Grande ou maior fica como está: o aumento serve às linhas pequenas (a loja que gravou tudo em "Normal" — a de 16/11), o
 * padrão do Regem (que já traz os itens da produção em Grande) não vira Enorme, e o adicional em Média não passa o item. O
 * aumento nunca diminui nada.
 */
export function subirNivelDaFonte(mini: boolean, escala: number, passos: number): { mini: boolean; escala: number } {
  const n = Math.max(0, Math.min(AUMENTO_MAXIMO, Math.floor(Number(passos) || 0)));
  const de = nivelDaFonte(mini, escala);
  if (!n || escala >= 4 || de >= NIVEL_MAXIMO_DO_AUMENTO) return { mini, escala };
  const para = Math.min(NIVEL_MAXIMO_DO_AUMENTO, de + n);
  return para > de ? { ...NIVEIS_DA_FONTE[para] } : { mini, escala };
}

/** O aumento gravado (0 a 2), ou undefined quando não veio um número válido. */
export function aumentoGravado(v: unknown): number | undefined {
  const n = Number(v);
  return v !== null && v !== undefined && v !== '' && Number.isFinite(n) ? Math.max(0, Math.min(AUMENTO_MAXIMO, Math.floor(n))) : undefined;
}

// Normaliza a fonte para uma escala inteira 1..4 (source of truth), aceitando o
// legado `tamanho: 'grande'` (== 2). Devolve undefined quando é a fonte normal.
export function escalaFonte(o: { escala?: any; tamanho?: any }): number | undefined {
  const n = Number(o?.escala);
  if (Number.isFinite(n) && n >= 2) return Math.min(4, Math.floor(n));
  if (o?.tamanho === 'grande') return 2;
  return undefined;
}

// Sanea um subestilo (complementos/observação): negrito + escala 2..4 + mini.
export function subEstilo(x: any): { negrito?: boolean; escala?: number; mini?: boolean } | undefined {
  if (!x || typeof x !== 'object') return undefined;
  const out: { negrito?: boolean; escala?: number; mini?: boolean } = {};
  if (x.negrito) out.negrito = true;
  const e = Number(x.escala);
  if (Number.isFinite(e) && e >= 2) out.escala = Math.min(4, Math.floor(e));
  if (x.mini) out.mini = true;
  return Object.keys(out).length ? out : undefined;
}

const C = (
  key: string,
  label: string,
  o: Partial<Omit<CampoCupom, 'key' | 'label'>> = {},
): CampoCupom => ({
  key,
  label,
  visivel: o.visivel ?? true,
  negrito: o.negrito ?? false,
  alinhamento: o.alinhamento ?? 'esquerda',
  ...(o.fixo ? { fixo: true } : {}),
  ...(escalaFonte(o) ? { escala: escalaFonte(o)! } : {}),
  ...(o.mini ? { mini: true } : {}),
  ...(subEstilo(o.comp) ? { comp: subEstilo(o.comp) } : {}),
  ...(subEstilo(o.obs) ? { obs: subEstilo(o.obs) } : {}),
  ...(o.agrupado ? { agrupado: true } : {}),
});

// ── Catálogo MESTRE de campos (rótulo por chave) — usado pelo builder de perfil
// custom ("puxar qualquer campo") e como fonte de labels. Toda chave usada nos
// perfis abaixo existe aqui. ────────────────────────────────────────────────────
export const CAMPOS_CATALOGO: { key: string; label: string; grupo: GrupoPerfil }[] = [
  // Cabeçalho / identificação
  { key: 'nomeLoja', label: 'Nome da loja', grupo: 'cliente' },
  { key: 'tipoFiscal', label: 'Fiscal ou informativo', grupo: 'cliente' },
  { key: 'dataHora', label: 'Data e hora', grupo: 'cliente' },
  { key: 'ticket', label: 'Nº do ticket (controle)', grupo: 'cliente' },
  { key: 'senha', label: 'Senha', grupo: 'cliente' },
  { key: 'operador', label: 'Operador', grupo: 'cliente' },
  { key: 'vendaBalcao', label: 'Venda balcão', grupo: 'cliente' },
  { key: 'origemPedido', label: 'Origem (balcão/mesa/totem)', grupo: 'cliente' },
  { key: 'tipoPedido', label: 'Tipo do pedido (DELIVERY / RETIRADA)', grupo: 'producao' },
  { key: 'mesa', label: 'Mesa / balcão', grupo: 'producao' },
  { key: 'emitidoDe', label: 'Emitido de (sub-PDV salão)', grupo: 'producao' },
  { key: 'plataforma', label: 'Plataforma (nº do pedido na plataforma)', grupo: 'cliente' },
  { key: 'pedidoRegem', label: 'Nº do pedido no Regem', grupo: 'cliente' },
  // Cliente / entrega
  { key: 'cliente', label: 'Nome do cliente', grupo: 'cliente' },
  { key: 'endereco', label: 'Endereço + complemento/referência', grupo: 'cliente' },
  { key: 'observacao', label: 'Observação do pedido', grupo: 'cliente' },
  { key: 'telefone', label: 'Telefone', grupo: 'cliente' },
  // Corpo
  { key: 'itens', label: 'Itens (qtd + produto + complementos + obs.)', grupo: 'cliente' },
  // Financeiro
  { key: 'subtotal', label: 'Subtotal', grupo: 'cliente' },
  { key: 'taxaEntrega', label: 'Taxa de entrega', grupo: 'cliente' },
  { key: 'desconto', label: 'Desconto', grupo: 'cliente' },
  { key: 'totalGeral', label: 'Total geral', grupo: 'cliente' },
  { key: 'cobrarCliente', label: 'COBRAR DO CLIENTE', grupo: 'cliente' },
  { key: 'pagamento', label: 'Forma de pagamento (troco se dinheiro)', grupo: 'cliente' },
  { key: 'troco', label: 'Troco (dinheiro: valor e quanto levar)', grupo: 'cliente' },
  { key: 'bandeiras', label: 'Bandeiras', grupo: 'cliente' },
  { key: 'documento', label: 'Pedir documento (só com bebida alcoólica)', grupo: 'cliente' },
  { key: 'pacote', label: 'Pacote da entrega (o que contém e o lacre)', grupo: 'cliente' },
  { key: 'avisoFiscal', label: 'Aviso fiscal / dados fiscais', grupo: 'cliente' },
  { key: 'qrcode', label: 'QR code (entregador/pesquisa/link)', grupo: 'cliente' },
  // Movimentos de caixa (sangria/suprimento/fechamento)
  { key: 'tipoMovimento', label: 'Tipo do movimento (SANGRIA/SUPRIMENTO)', grupo: 'caixa' },
  { key: 'valorMovimento', label: 'Valor do movimento', grupo: 'caixa' },
  { key: 'motivo', label: 'Motivo / observação', grupo: 'caixa' },
  { key: 'autorizadoPor', label: 'Autorizado por', grupo: 'caixa' },
  { key: 'atendente', label: 'Atendente (quem fez)', grupo: 'caixa' },
  { key: 'destinoInsumos', label: 'Insumos: perda ou reaproveitados', grupo: 'caixa' },
  { key: 'turno', label: 'Turno', grupo: 'caixa' },
  { key: 'terminal', label: 'Terminal / PDV', grupo: 'caixa' },
  { key: 'aberturaValor', label: 'Valor de abertura', grupo: 'caixa' },
  { key: 'totalPorForma', label: 'Por forma de pagamento (esperado, contado e diferença)', grupo: 'caixa' },
  { key: 'recebidosOutroDia', label: 'Pedidos de dias anteriores recebidos no turno', grupo: 'caixa' },
  { key: 'foraDoCaixa', label: 'Recebido fora do caixa (Pix transferido)', grupo: 'caixa' },
  { key: 'sangriasTotal', label: 'Total de sangrias', grupo: 'caixa' },
  { key: 'suprimentosTotal', label: 'Total de suprimentos', grupo: 'caixa' },
  { key: 'esperado', label: 'Valor esperado', grupo: 'caixa' },
  { key: 'informado', label: 'Valor informado (conferência)', grupo: 'caixa' },
  { key: 'diferenca', label: 'Diferença', grupo: 'caixa' },
  { key: 'assinatura', label: 'Linha de assinatura', grupo: 'caixa' },
];

/**
 * O PAPEL QUE NÃO É A NOTA diz isso ao cliente, em maiúsculas e com destaque (Ato Conjunto RFB/CGIBS nº 12/2026, art. 20,
 * em vigor desde 14/12/2026). É o campo `avisoFiscal` dos perfis do cliente (balcão, totem, delivery): fixo (não some) e,
 * no papel, sempre em negrito e na linha dele (`renderCupomPerfil` — o perfil gravado pela loja não tira o destaque).
 * Escrito com acento: a térmica com a página de código (mig 269) imprime "NÃO É"; sem ela, o `edge/escpos.mjs` tira o
 * acento ("NAO E DOCUMENTO FISCAL") — nunca sai caractere trocado.
 */
export const AVISO_NAO_FISCAL = 'NÃO É DOCUMENTO FISCAL';

// ── CLIENTE — via do cliente (venda de balcão) ────────────────────────────────
const CAIXA: PerfilCupom = {
  id: 'caixa',
  nome: 'Cliente — balcão',
  descricao: 'Cupom da venda de balcão entregue ao cliente.',
  grupo: 'cliente',
  aumento: 1, // 16/11/2026: o cupom do caixa um passo maior (Normal → Média, ~+40%)
  campos: [
    C('senha', 'Senha', { negrito: true, alinhamento: 'centro' }),
    C('tipoFiscal', 'Fiscal ou informativo', { alinhamento: 'centro' }),
    C('nomeLoja', 'Nome da loja', { negrito: true, alinhamento: 'centro' }),
    C('dataHora', 'Data e hora da compra'),
    C('ticket', 'Nº do ticket (controle)'),
    C('vendaBalcao', 'Venda balcão'),
    C('operador', 'Operador'),
    C('itens', 'Itens (qtd + produto + complementos + obs.)', { fixo: true }),
    C('subtotal', 'Subtotal'),
    C('desconto', 'Desconto'),
    C('totalGeral', 'Total geral', { negrito: true }),
    C('pagamento', 'Forma de pagamento (troco se dinheiro)'),
    C('avisoFiscal', 'Aviso fiscal / dados fiscais', { negrito: true, alinhamento: 'centro', fixo: true }),
  ],
};

// ── CLIENTE — totem (autoatendimento) ─────────────────────────────────────────
const CLIENTE_TOTEM: PerfilCupom = {
  id: 'cliente_totem',
  nome: 'Cliente — totem',
  descricao: 'Cupom do autoatendimento (totem) entregue ao cliente.',
  grupo: 'cliente',
  campos: [
    C('senha', 'Senha', { negrito: true, alinhamento: 'centro' }),
    C('nomeLoja', 'Nome da loja', { negrito: true, alinhamento: 'centro' }),
    C('dataHora', 'Data e hora'),
    C('ticket', 'Nº do ticket (controle)'),
    C('origemPedido', 'Origem (totem)', { alinhamento: 'centro' }),
    C('itens', 'Itens (qtd + produto + complementos + obs.)', { fixo: true }),
    C('subtotal', 'Subtotal'),
    C('desconto', 'Desconto'),
    C('totalGeral', 'Total geral', { negrito: true }),
    C('pagamento', 'Forma de pagamento'),
    C('avisoFiscal', 'Aviso fiscal / dados fiscais', { negrito: true, alinhamento: 'centro', fixo: true }),
  ],
};

// ── DELIVERY — via geral do pedido de canal (sai no caixa e vai com o entregador) ─────────────────────────────────────
// Padrão do Regem (pedido do dono, 22/10/2026): número do pedido e nome do cliente em destaque, endereço em destaque
// intermediário, total do tamanho da senha, troco em negrito. Também é o modelo da retirada pedida num canal.
// Pedido do dono, 28/10/2026: "PEDIDO #10" (o número do painel do delivery, por onde se procura o pedido) em destaque, o
// número no canal logo abaixo e menor ("iFood 6214"), e sem a senha — eram identificações demais. A senha fica disponível.
const ENTREGADOR: PerfilCupom = {
  id: 'entregador',
  nome: 'Cliente — delivery',
  descricao:
    'Via geral do pedido de delivery e de retirada (sai no caixa e vai com o entregador): cliente, endereço, valores, pagamento e troco.',
  grupo: 'cliente',
  campos: [
    // A SENHA no alto, e logo abaixo dela o canal e o nº do pedido no canal (pedidos do dono, 16/11 e 20/12/2026: "9 -
    // DELIVERY" e, embaixo, "iFood 6214"). Primeiro da lista: a loja que gravou o perfil antes dela a recebe no alto.
    C('senha', 'Senha (com o canal e o nº do pedido no canal logo abaixo)', { negrito: true, alinhamento: 'centro', escala: 2 }),
    C('nomeLoja', 'Nome da loja', { negrito: true, alinhamento: 'centro' }),
    C('pedidoRegem', 'Nº do pedido (o do painel do delivery)', { negrito: true, alinhamento: 'centro', escala: 2 }),
    C('plataforma', 'Canal e nº do pedido no canal (quando a senha não aparece)', { alinhamento: 'centro' }),
    C('tipoPedido', 'Tipo do pedido (DELIVERY / RETIRADA)', { negrito: true, alinhamento: 'centro' }),
    C('dataHora', 'Data e hora do pedido', { alinhamento: 'centro' }),
    C('ticket', 'Nº do ticket (controle)', { visivel: false }),
    C('cliente', 'Nome do cliente', { negrito: true, escala: 2 }),
    C('telefone', 'Telefone', { negrito: true }),
    C('endereco', 'Endereço completo + complemento/referência', { negrito: true, mini: true, escala: 2 }),
    // A observação GERAL do pedido (mig 346): "interfone ruim, ligar ao chegar" — logo abaixo do endereço.
    C('observacao', 'Observação do pedido', { negrito: true }),
    C('itens', 'Itens (qtd + descrição + adicionais + obs.)', { fixo: true, comp: { negrito: true }, obs: { negrito: true } }),
    C('subtotal', 'Subtotal'),
    C('taxaEntrega', 'Taxa de entrega'),
    C('desconto', 'Descontos'),
    C('totalGeral', 'Total geral', { negrito: true, escala: 2 }),
    C('cobrarCliente', 'COBRAR DO CLIENTE', { negrito: true, alinhamento: 'centro' }),
    C('pagamento', 'Forma de pagamento'),
    C('troco', 'Troco (dinheiro: valor e quanto levar)', { negrito: true }),
    C('bandeiras', 'Bandeiras'),
    // "Pedir documento com foto", só no pedido que leva bebida alcoólica (`documento-da-via.ts`). Quem liga e desliga é Cadastros › Cardápio ›
    // Bebida alcoólica; sem bebida, o campo não imprime nada. Aqui a loja escolhe só o lugar e o tamanho.
    C('documento', 'Pedir documento (só com bebida alcoólica)', { negrito: true, alinhamento: 'centro', mini: true, escala: 2, fixo: true }),
    // O que o pacote contém e as duas frases (mig 628). Quem liga e desliga é Configurações › Cozinha e alimentos; desligado, o campo
    // não imprime nada. Aqui a loja escolhe só o lugar e o tamanho.
    C('pacote', 'Pacote da entrega (o que contém e o lacre)', { negrito: true, alinhamento: 'centro', fixo: true }),
    C('avisoFiscal', 'Aviso fiscal / dados fiscais', { negrito: true, alinhamento: 'centro', fixo: true }),
    C('qrcode', 'QR do entregador (avança p/ em rota)', { alinhamento: 'centro' }),
  ],
};

// Itens da VIA DE PRODUÇÃO no padrão do Regem: quantidade e produto grandes e em negrito, adicionais e itens de combo em
// negrito (letra média), observação em negrito — para não passarem batidos na cozinha e na embalagem.
const ITENS_PRODUCAO = (): CampoCupom =>
  C('itens', 'Itens (qtd + descrição + adicionais + combo + obs.)', {
    fixo: true,
    negrito: true,
    escala: 2,
    comp: { negrito: true, mini: true, escala: 2 },
    obs: { negrito: true },
  });

// Campos comuns da via de produção (cozinha) — sem valores/endereço/pagamento. O nome do cliente aparece quando o pedido
// tem um (o totem costuma pedir; a venda do PDV não tem e só sai a senha).
const CAMPOS_PRODUCAO = (): CampoCupom[] => [
  C('senha', 'Senha', { negrito: true, alinhamento: 'centro', escala: 2 }),
  C('mesa', 'Mesa / balcão', { negrito: true, alinhamento: 'centro' }),
  C('cliente', 'Nome do cliente', { negrito: true, alinhamento: 'centro', escala: 2 }),
  C('nomeLoja', 'Nome da loja', { visivel: false, alinhamento: 'centro' }),
  C('dataHora', 'Data e hora do pedido'),
  C('ticket', 'Nº do ticket (controle)', { visivel: false }),
  C('emitidoDe', 'Emitido de (sub-PDV salão)'),
  ITENS_PRODUCAO(),
];

// ── PRODUÇÃO — balcão (cozinha, pedidos de balcão/mesa) ────────────────────────
const PRODUCAO_BALCAO: PerfilCupom = {
  id: 'producao_balcao',
  nome: 'Produção — balcão',
  descricao: 'Via de produção do balcão/mesa: o pedido inteiro, só com o que importa — sem valores e sem pagamento.',
  grupo: 'producao',
  aumento: 2, // 16/11/2026: as vias de produção dois passos maiores (Normal → Grande, o dobro)
  campos: CAMPOS_PRODUCAO(),
};

// ── PRODUÇÃO — delivery (pedidos de canal: entrega e retirada) ─────────────────────────────────────────────────────
// Vai colada na embalagem: o entregador associa pelo número do pedido e pelo nome — o cabeçalho de identificação.
// Pedido do dono, 28/10/2026: "PEDIDO #10" em destaque — o número do PAINEL (`pedido_externo.numero`, que a via agora
// recebe; antes só havia o da cozinha, outro contador, e por isso o campo nascia desligado) —, o do canal logo abaixo e
// menor, e a senha pequena no fim: é ela que o cartão do KDS mostra, e por ela a cozinha liga o papel ao cartão.
const PRODUCAO_DELIVERY: PerfilCupom = {
  id: 'producao_delivery',
  nome: 'Produção — delivery',
  descricao:
    'Via de produção do pedido de canal: o pedido inteiro com a identificação (nº do pedido, canal, nome) para anexar à embalagem — sem endereço, valores e pagamento.',
  grupo: 'producao',
  aumento: 2,
  campos: [
    C('pedidoRegem', 'Nº do pedido (o do painel do delivery)', { negrito: true, alinhamento: 'centro', escala: 2 }),
    C('plataforma', 'Canal e nº do pedido no canal', { alinhamento: 'centro' }),
    C('tipoPedido', 'Tipo do pedido (DELIVERY / RETIRADA)', { negrito: true, alinhamento: 'centro' }),
    C('cliente', 'Nome do cliente', { negrito: true, alinhamento: 'centro', escala: 2 }),
    C('senha', 'Senha (a do cartão do KDS)', { alinhamento: 'centro', mini: true }),
    C('nomeLoja', 'Nome da loja', { visivel: false, alinhamento: 'centro' }),
    C('dataHora', 'Data e hora do pedido'),
    C('ticket', 'Nº do ticket (controle)', { visivel: false }),
    ITENS_PRODUCAO(),
  ],
};

// ── PRODUÇÃO (legado — mantido p/ compat do editor/override antigo) ────────────
const PRODUCAO: PerfilCupom = {
  id: 'producao',
  nome: 'Produção (geral)',
  descricao: 'Perfil de produção genérico (compatibilidade).',
  grupo: 'producao',
  aumento: 2,
  campos: [
    C('nomeLoja', 'Nome da loja', { negrito: true, alinhamento: 'centro' }),
    C('dataHora', 'Data e hora do pedido'),
    C('ticket', 'Nº do ticket (controle)'),
    C('plataforma', 'Plataforma (nº do pedido na plataforma)'),
    C('pedidoRegem', 'Nº do pedido no Regem'),
    C('cliente', 'Nome do cliente', { negrito: true }),
    C('itens', 'Itens (qtd + descrição + complementos + obs.)', { fixo: true }),
  ],
};

// ── CAIXA — sangria (retirada de dinheiro) ────────────────────────────────────
// Pedido do dono (22/10/2026): motivo, valor, data e hora, responsável e — quando o perfil pede a senha — quem liberou.
const SANGRIA: PerfilCupom = {
  id: 'sangria',
  nome: 'Caixa — sangria',
  descricao: 'Comprovante de retirada de dinheiro do caixa: valor, motivo, quem fez e quem liberou (quando o perfil pede senha).',
  grupo: 'caixa',
  campos: [
    C('nomeLoja', 'Nome da loja', { negrito: true, alinhamento: 'centro' }),
    C('tipoMovimento', 'SANGRIA', { negrito: true, alinhamento: 'centro' }),
    C('dataHora', 'Data e hora'),
    C('terminal', 'Terminal / PDV'),
    C('turno', 'Turno'),
    C('operador', 'Operador'),
    C('valorMovimento', 'Valor retirado', { negrito: true }),
    C('motivo', 'Motivo'),
    C('autorizadoPor', 'Autorizado por', { negrito: true }),
    C('assinatura', 'Linha de assinatura', { alinhamento: 'centro' }),
  ],
};

// ── CAIXA — suprimento (entrada de dinheiro) ──────────────────────────────────
// Pedido do dono (22/10/2026): "no suprimento somente valor, horário e quem fez". O resto fica disponível, desligado.
const SUPRIMENTO: PerfilCupom = {
  id: 'suprimento',
  nome: 'Caixa — suprimento',
  descricao: 'Comprovante de entrada de dinheiro no caixa: valor, horário e quem fez.',
  grupo: 'caixa',
  campos: [
    C('nomeLoja', 'Nome da loja', { negrito: true, alinhamento: 'centro' }),
    C('tipoMovimento', 'SUPRIMENTO', { negrito: true, alinhamento: 'centro' }),
    C('dataHora', 'Data e hora'),
    C('terminal', 'Terminal / PDV', { visivel: false }),
    C('turno', 'Turno', { visivel: false }),
    C('operador', 'Operador'),
    C('valorMovimento', 'Valor adicionado', { negrito: true }),
    C('motivo', 'Motivo', { visivel: false }),
    C('autorizadoPor', 'Autorizado por', { visivel: false }),
    C('assinatura', 'Linha de assinatura', { visivel: false, alinhamento: 'centro' }),
  ],
};

// ── CAIXA — fechamento (conferência da sessão) ────────────────────────────────
const FECHAMENTO: PerfilCupom = {
  id: 'fechamento',
  nome: 'Caixa — fechamento',
  descricao: 'Resumo do fechamento do caixa: esperado, contado e diferença por forma (a forma em branco sai "não conferido").',
  grupo: 'caixa',
  campos: [
    C('nomeLoja', 'Nome da loja', { negrito: true, alinhamento: 'centro' }),
    C('tipoMovimento', 'FECHAMENTO DE CAIXA', { negrito: true, alinhamento: 'centro' }),
    C('dataHora', 'Data e hora'),
    C('terminal', 'Terminal / PDV'),
    C('turno', 'Turno'),
    C('operador', 'Operador'),
    C('aberturaValor', 'Valor de abertura'),
    C('totalPorForma', 'Por forma de pagamento (esperado, contado e diferença)', { fixo: true }),
    // Os pedidos de dias anteriores recebidos no turno (frente do caixa, 22/12/2026): o perfil personalizado ganha o campo
    // logo depois do "por forma" (`perfilEfetivo`).
    C('recebidosOutroDia', 'Pedidos de dias anteriores recebidos no turno'),
    // O Pix transferido do turno, que não entra na contagem (27/12/2026): o perfil personalizado também ganha o campo.
    C('foraDoCaixa', 'Recebido fora do caixa (Pix transferido)'),
    C('sangriasTotal', 'Total de sangrias'),
    C('suprimentosTotal', 'Total de suprimentos'),
    C('esperado', 'Valor esperado (das formas contadas)', { negrito: true }),
    C('informado', 'Valor contado'),
    C('diferenca', 'Diferença (e o não conferido)', { negrito: true }),
    C('assinatura', 'Linha de assinatura', { alinhamento: 'centro' }),
  ],
};

// ── CAIXA — cancelamento (comprovante de quem cancelou e de quem liberou) ─────────────────────────────────────────
// Pedido do dono (22/10/2026): "cancelamento com o motivo, o atendente e quem deu autorização, com pedido, horário,
// motivo e se foi perda ou reaproveitou". Sai no cancelamento do pedido de canal (painel do Delivery, retirada no PDV)
// e da venda do balcão.
const CANCELAMENTO: PerfilCupom = {
  id: 'cancelamento',
  nome: 'Caixa — cancelamento',
  descricao: 'Comprovante do cancelamento: pedido, horário, motivo, quem cancelou, quem liberou e o destino dos insumos.',
  grupo: 'caixa',
  campos: [
    C('nomeLoja', 'Nome da loja', { negrito: true, alinhamento: 'centro' }),
    C('tipoMovimento', 'CANCELAMENTO', { negrito: true, alinhamento: 'centro', escala: 2 }),
    C('senha', 'Senha', { negrito: true, alinhamento: 'centro' }),
    C('plataforma', 'Canal e nº do pedido', { negrito: true, alinhamento: 'centro' }),
    C('pedidoRegem', 'Nº do pedido no Regem', { alinhamento: 'centro' }),
    C('mesa', 'Mesa / balcão', { visivel: false }),
    C('dataHora', 'Data e hora do cancelamento'),
    C('motivo', 'Motivo', { negrito: true }),
    C('atendente', 'Atendente (quem cancelou)'),
    C('autorizadoPor', 'Autorizado por', { negrito: true }),
    C('destinoInsumos', 'Insumos: perda ou reaproveitados', { negrito: true }),
    C('totalGeral', 'Total do pedido', { visivel: false }),
    C('assinatura', 'Linha de assinatura', { visivel: false, alinhamento: 'centro' }),
  ],
};

export const CUPOM_PERFIS_PADRAO: Record<string, PerfilCupom> = {
  caixa: CAIXA,
  cliente_totem: CLIENTE_TOTEM,
  entregador: ENTREGADOR,
  producao_balcao: PRODUCAO_BALCAO,
  producao_delivery: PRODUCAO_DELIVERY,
  producao: PRODUCAO,
  sangria: SANGRIA,
  suprimento: SUPRIMENTO,
  fechamento: FECHAMENTO,
  cancelamento: CANCELAMENTO,
};

const KEYS_VALIDAS = new Set(CAMPOS_CATALOGO.map((c) => c.key));

// Funde o perfil PADRÃO com o override salvo da loja; a ORDEM segue o override quando presente. Campos desconhecidos no
// override são ignorados.
//  - Campo que a loja GRAVOU vale como gravado. O editor manda o campo inteiro e omite o tamanho "Normal" e as sublinhas
//    sem estilo: ausente = normal. (Antes, ausente caía no padrão — inofensivo enquanto todo padrão era normal; com a
//    senha e os itens grandes no padrão do Regem, quem escolhesse "Normal" voltaria ao grande sem poder diminuir.)
//  - Campo novo do padrão, que a loja ainda não viu, entra com o estilo do padrão LOGO DEPOIS do campo que o precede no
//    padrão (antes ia para o fim: o troco saía depois do QR).
//  - Perfil sem campos gravados (nunca editado, ou "Redefinir padrão") = o padrão do Regem inteiro.
export function perfilEfetivo(
  id: string,
  override?: { campos?: Partial<CampoCupom>[]; impressoras?: string[]; aumento?: number } | null,
): PerfilCupom {
  const padrao = CUPOM_PERFIS_PADRAO[id];
  if (!padrao) throw new Error(`Perfil de cupom desconhecido: ${id}`);
  // O cupom inteiro maior (16/11/2026): o gravado pela loja vale (até 0 = "como está"); sem nada gravado, o do padrão.
  const aumento = aumentoGravado(override?.aumento);
  const base: PerfilCupom = aumento === undefined ? padrao : { ...padrao, aumento };
  // S5 — impressoras direcionadas ao perfil (sobrepõe o roteamento padrão faz_cupom).
  const imprs = Array.isArray(override?.impressoras)
    ? override!.impressoras!.filter((x): x is string => typeof x === 'string')
    : undefined;
  const ov = Array.isArray(override?.campos) ? override!.campos! : null;
  if (!ov) return imprs ? { ...base, impressoras: imprs } : base;
  const porKey = new Map(base.campos.map((c) => [c.key, c]));
  const vistos = new Set<string>();
  const campos: CampoCupom[] = [];
  for (const o of ov) {
    // Pseudo-campo de layout inserido pelo usuário (Fase 4): linha branca/tracejada.
    if (o.key && PSEUDO_CAMPOS[o.key]) {
      campos.push(
        C(o.key, PSEUDO_CAMPOS[o.key], {
          alinhamento: o.alinhamento,
          negrito: o.negrito,
          escala: escalaFonte(o),
          mini: o.mini as any,
          agrupado: o.agrupado as any,
        }),
      );
      continue;
    }
    const b = o.key ? porKey.get(o.key) : undefined;
    if (!b || vistos.has(b.key)) continue; // campo inexistente (ou repetido) no override — ignora
    vistos.add(b.key);
    // O tamanho e as sublinhas valem como gravados (ausente = normal) — ver o comentário da função.
    const escM = escalaFonte(o);
    const compM = subEstilo(o.comp);
    const obsM = subEstilo(o.obs);
    campos.push({
      key: b.key,
      label: b.label,
      ...(b.fixo ? { fixo: true } : {}),
      visivel: b.fixo ? true : o.visivel ?? b.visivel, // itens não somem
      negrito: o.negrito ?? b.negrito,
      alinhamento: o.alinhamento ?? b.alinhamento,
      ...(escM ? { escala: escM } : {}),
      ...(o.mini ? { mini: true } : {}),
      ...(compM ? { comp: compM } : {}),
      ...(obsM ? { obs: obsM } : {}),
      ...(o.agrupado != null ? { agrupado: !!o.agrupado } : b.agrupado ? { agrupado: true } : {}),
    });
  }
  // Campo novo do padrão: logo depois do campo que o precede no padrão — e das linhas de layout (branco/divisória) que a
  // loja pôs logo depois dele; sem nenhum anterior, no começo.
  base.campos.forEach((b, i) => {
    if (vistos.has(b.key)) return;
    let pos = -1;
    for (let j = i - 1; j >= 0 && pos < 0; j--) pos = campos.findIndex((c) => c.key === base.campos[j].key);
    if (pos >= 0) while (pos + 1 < campos.length && PSEUDO_CAMPOS[campos[pos + 1].key]) pos++;
    campos.splice(pos + 1, 0, b);
    vistos.add(b.key);
  });
  return { ...base, campos, ...(imprs ? { impressoras: imprs } : {}) };
}

// Normaliza a definição de um perfil CUSTOM salvo (saneia campos/labels/ids).
export function perfilCustom(def: any): PerfilCupom | null {
  if (!def || typeof def !== 'object') return null;
  const id = String(def.id ?? '').trim();
  if (!id.startsWith('custom_')) return null;
  const campos: CampoCupom[] = Array.isArray(def.campos)
    ? def.campos
        .filter((c: any) => c && (KEYS_VALIDAS.has(c.key) || PSEUDO_CAMPOS[c.key]))
        .map((c: any) =>
          C(c.key, CAMPOS_CATALOGO.find((x) => x.key === c.key)?.label ?? PSEUDO_CAMPOS[c.key] ?? c.key, {
            visivel: c.visivel !== false,
            negrito: !!c.negrito,
            alinhamento: (['esquerda', 'centro', 'direita'].includes(c.alinhamento) ? c.alinhamento : 'esquerda') as AlinhamentoCupom,
            escala: escalaFonte(c),
            mini: !!c.mini,
            comp: subEstilo(c.comp),
            obs: subEstilo(c.obs),
            agrupado: !!c.agrupado,
          }),
        )
    : [];
  return {
    id,
    nome: String(def.nome ?? 'Personalizado').slice(0, 40),
    descricao: String(def.descricao ?? 'Cupom personalizado').slice(0, 120),
    grupo: (['cliente', 'producao', 'caixa'].includes(def.grupo) ? def.grupo : 'cliente') as GrupoPerfil,
    custom: true,
    campos,
    ...(Array.isArray(def.impressoras)
      ? { impressoras: def.impressoras.filter((x: any) => typeof x === 'string') }
      : {}),
    ...(aumentoGravado(def.aumento) ? { aumento: aumentoGravado(def.aumento) } : {}),
  };
}

// ── IMP-R6-08 (auditoria da Impressão, rodada 6, 01/12/2026): UM perfil personalizado por vez, pelo id ──────────────────
// Os personalizados moram numa lista só (`_custom`). A tela relia a lista e mandava a lista INTEIRA de volta: duas abas, cada uma
// editando um perfil, com a 2ª leitura feita antes da gravação da 1ª — a 2ª devolvia o perfil da 1ª como era (A antigo + B2);
// e a lista lida antes de uma exclusão RECRIAVA o perfil excluído. Agora a tela manda a OPERAÇÃO (salvar este perfil / excluir
// este id) e o servidor a aplica sobre a lista ATUAL, na linha travada (`for update` do `setConfig`): as outras ficam como estão.
export type OperacaoNoPersonalizado =
  | { acao: 'salvar'; novo: boolean; perfil: Record<string, unknown> }
  | { acao: 'excluir'; id: string };

const CHAVES_DO_PERSONALIZADO = new Set(['id', 'nome', 'descricao', 'grupo', 'campos', 'impressoras', 'aumento']);
const ehIdDePersonalizado = (v: unknown): v is string => typeof v === 'string' && /^custom_\S{1,60}$/.test(v);

/** A operação que a tela mandou, conferida (só os campos que a tela manda — V158). Devolve a operação ou o motivo da recusa. */
export function lerOperacaoNoPersonalizado(v: unknown): OperacaoNoPersonalizado | { recusa: string } {
  const o = v as any;
  if (!o || typeof o !== 'object' || Array.isArray(o)) return { recusa: 'Operação no perfil inválida.' };
  if (o.acao === 'excluir') {
    if (Object.keys(o).some((k) => k !== 'acao' && k !== 'id')) return { recusa: 'Operação no perfil inválida.' };
    return ehIdDePersonalizado(o.id) ? { acao: 'excluir', id: o.id } : { recusa: 'Perfil personalizado inválido.' };
  }
  if (o.acao !== 'salvar' || Object.keys(o).some((k) => !['acao', 'novo', 'perfil'].includes(k)) || typeof o.novo !== 'boolean')
    return { recusa: 'Operação no perfil inválida.' };
  const p = o.perfil;
  if (!p || typeof p !== 'object' || Array.isArray(p) || Object.keys(p).some((k) => !CHAVES_DO_PERSONALIZADO.has(k)))
    return { recusa: 'Perfil personalizado inválido.' };
  if (!ehIdDePersonalizado(p.id) || !Array.isArray(p.campos) || p.campos.length > 200 || (p.impressoras !== undefined && !Array.isArray(p.impressoras)))
    return { recusa: 'Perfil personalizado inválido.' };
  if (JSON.stringify(p).length > 50_000) return { recusa: 'Perfil personalizado grande demais.' };
  if (!perfilCustom(p)) return { recusa: 'Perfil personalizado inválido.' };
  return { acao: 'salvar', novo: o.novo, perfil: p };
}

/**
 * Aplica a operação sobre a lista ATUAL dos personalizados (a da linha travada). Salvar troca SÓ o perfil do id (o novo entra no
 * fim; a repetição da mesma criação troca o que entrou); excluir tira só ele (o já excluído: nada a fazer). Salvar um perfil que
 * NÃO é novo e não está mais na lista (outra tela o excluiu) → `{ conflito }` — nunca o recria.
 */
export function aplicarNoPersonalizado(atuais: unknown, op: OperacaoNoPersonalizado): { lista: any[] } | { conflito: string } {
  const lista: any[] = Array.isArray(atuais) ? atuais.filter((x) => x && typeof x === 'object') : [];
  if (op.acao === 'excluir') return { lista: lista.filter((x) => x.id !== op.id) };
  const id = op.perfil.id;
  if (lista.some((x) => x.id === id)) return { lista: lista.map((x) => (x.id === id ? op.perfil : x)) };
  if (!op.novo) return { conflito: 'Este perfil foi excluído em outra tela — feche e confira a lista atualizada.' };
  return { lista: [...lista, op.perfil] };
}

// Lista TODOS os perfis efetivos: padrão (com override) + custom da loja.
export function listarPerfis(override?: Record<string, any> | null): PerfilCupom[] {
  const ov = (override ?? {}) as Record<string, any>;
  const padrao = Object.keys(CUPOM_PERFIS_PADRAO).map((id) => perfilEfetivo(id, ov[id]));
  const custom = Array.isArray(ov._custom)
    ? ov._custom.map(perfilCustom).filter((p): p is PerfilCupom => !!p)
    : [];
  return [...padrao, ...custom];
}
