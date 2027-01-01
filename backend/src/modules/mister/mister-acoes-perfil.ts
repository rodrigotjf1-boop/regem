import { pode, podeAcessar, temUmaDe, type Permissoes } from '../../auth/permissoes';
import { contasConferidasLigada } from '../../common/contas-conferidas';
import { TIRA_DE_VENDA } from '../seguranca-alimentos/alimentos.comum';
import { ACOES, TEXTOS_DAS_ACOES, type AcaoDoMister, type DefinicaoDaAcao } from './mister-acoes';
import { TEXTOS_DA_COZINHA_NO_MISTER } from './mister-acoes-cozinha';
import { ehAcaoDosAplicativos, podeNosAplicativos, TEXTOS_DOS_APLICATIVOS_NO_MISTER } from './mister-acoes-aplicativos';
import { ehAcaoDaReputacao, podeNaReputacao, temValorNaReputacao, TEXTOS_DA_REPUTACAO_NO_MISTER } from './mister-acoes-reputacao';
import { ehAcaoFiscal, TEXTOS_DO_FISCAL_NO_MISTER } from './mister-acoes-fiscal';
import { ehAcaoDaFiscalizacao, podeNaFiscalizacao, temAFiscalizacao, TEXTOS_DA_FISCALIZACAO_NO_MISTER } from './mister-acoes-fiscalizacao';
import { ehAcaoDoGoverno, TEXTOS_DO_GOVERNO_NO_MISTER } from './mister-acoes-governo';
import { ehAcaoDoPacote, ehDoEnvio, podeNoPacote, TEXTOS_DO_PACOTE_NO_MISTER } from './mister-acoes-pacote';
import { ehAcaoDosPrazos, soDoPresidenteNosPrazos, TEXTOS_DOS_PRAZOS_NO_MISTER } from './mister-acoes-prazos';
import { ehAcaoDaConciliacao, TEXTOS_DA_CONCILIACAO_NO_MISTER } from './mister-acoes-recebiveis';
import { ehAcaoDaRetirada, TEXTOS_DA_RETIRADA } from './mister-acoes-retirada';
import { ehAcaoDoSalao, QUEM_CUIDA_DO_SALAO, TEXTOS_DO_SALAO_NO_MISTER, veOSalao } from './mister-acoes-salao';
import { ehAcaoDoAcidente, QUEM_CUIDA_DA_SAUDE, TEXTOS_DA_SAUDE_NO_MISTER, veASaude } from './mister-acoes-saude';
import { MOTIVO_DO_PIN, motivoDoPerfil, type MotivoDaFerramenta } from './mister-motivo';
import { ehAcaoDaPeca, podeNaPeca, semAcessoNaPeca } from './pecas/pecas';

// A CONFERÊNCIA DO PERFIL das ações do Mister (o que a rota da tela pede), pura: o serviço das ações (`preparar`) e a avaliação
// usam a MESMA. Versão 10, C6: a recusa volta com o motivo e os caminhos (`mister-motivo.ts`).

/** De quem pede, só o que a conferência usa. */
export interface PerfilDaAcao {
  nivel: string;
  presa?: string | null;
  verValores: boolean;
  permissoes?: Permissoes | null;
}

/** A frase de quem não tem a permissão da ação (a mesma da rota da tela). */
export const semPermissaoDe = (p: DefinicaoDaAcao['permissao']) =>
  p === 'financeiro'
    ? TEXTOS_DAS_ACOES.semPermissaoConta
    : p === 'estoque'
    ? TEXTOS_DAS_ACOES.semPermissaoEstoque
    : p === 'cupons'
    ? TEXTOS_DAS_ACOES.semPermissaoCupons
    : p === 'cadastros'
    ? TEXTOS_DAS_ACOES.semPermissaoCadastros
    : p === 'escalas'
    ? TEXTOS_DAS_ACOES.semPermissaoEscalas
    : p === 'pdv'
    ? TEXTOS_DAS_ACOES.semPermissaoCaixa
    : p === 'ponto'
    ? TEXTOS_DAS_ACOES.semPermissaoPonto
    : p === 'notas_compra'
    ? TEXTOS_DAS_ACOES.semPermissaoNotas
    : p === 'vencimentos'
    ? TEXTOS_DAS_ACOES.semPermissaoVencimentos
    : p === 'fora_de_venda'
    ? TEXTOS_DA_COZINHA_NO_MISTER.semPermissaoDeTirar
    : p === 'manutencao'
    ? TEXTOS_DAS_ACOES.semPermissaoManutencao
    : p === 'meu_dia'
    ? TEXTOS_DAS_ACOES.semPermissaoTarefas
    : p === 'loja'
      ? TEXTOS_DAS_ACOES.semPermissaoLoja
      : p === 'checklist'
        ? TEXTOS_DAS_ACOES.semPermissaoChecklist
        : TEXTOS_DAS_ACOES.semPermissao;

/** A MESMA conta do `PermissoesGuard`: o estoque e a escala são CRUD (as rotas pedem `criar`/`editar`), os outros são chaves simples. */
const temAPermissao = (perm: Permissoes | undefined | null, p: Exclude<DefinicaoDaAcao['permissao'], 'conferencia_fiscal' | 'conciliacao' | 'governo' | 'dados_da_loja' | 'prazos' | 'saude_trabalho' | 'fiscalizacao' | 'pacote_contador' | 'aplicativos' | 'salao' | 'reputacao' | 'pecas'>, crud: DefinicaoDaAcao['crud'] = 'editar') =>
  // As chaves com ações (ver, criar, editar, excluir) conferem a ação da rota; as outras, o acesso. O ponto entrou na etapa 5
  // (24/11): incluir pede ponto.criar e desconsiderar, ponto.editar — sem isso, quem só vê o ponto ajustava pela conversa.
  // Tirar de venda (S5) é de quem tem uma das áreas da rota da tela.
  p === 'fora_de_venda' ? temUmaDe(perm, TIRA_DE_VENDA) : p === 'estoque' || p === 'escalas' || p === 'ponto' ? pode(perm, p, crud ?? 'editar') : p === 'vencimentos' || p === 'notas_compra' ? false : podeAcessar(perm, p);

/** A permissão da ação: a da rota e, no preço, "Ver valores em R$" (o `exigirVerValores` da rota). O presidente pode tudo. */
export const podeFazer = (e: { nivel: string; permissoes?: Permissoes | null }, def: (typeof ACOES)[AcaoDoMister]) =>
  e.nivel === 'presidente' ||
  // Fiscal do restaurante (FR-3), conciliação (CN-13) e o governo (CG-12): são só do presidente; nenhum perfil de gerente libera.
  (def.permissao !== 'conferencia_fiscal' &&
    def.permissao !== 'conciliacao' &&
    def.permissao !== 'governo' &&
    // Vencimentos, e os dados e as câmeras da loja: a rota é do presidente e do gerente (`@Roles`), sem chave de perfil; o que cada um vê fica no serviço
    // (VD-2 e CD-13).
    (def.permissao === 'vencimentos' || def.permissao === 'dados_da_loja'
      ? e.nivel === 'gerente'
      : // Prazos das pessoas (D5): a rota pede o Gerenciamento de ponto; decidir, falar com a contabilidade e fechar a gorjeta são do presidente.
        def.permissao === 'prazos'
      ? e.nivel === 'gerente' && !soDoPresidenteNosPrazos(def.id) && podeAcessar(e.permissoes, 'ponto_gerencial')
      : def.permissao === 'saude_trabalho'
      ? veASaude(e)
      : // Quando o fiscal chega (QF4): a rota é do presidente e do gerente; o que mexe no papel ou na pasta é só do presidente (QF-11).
        def.permissao === 'fiscalizacao'
      ? podeNaFiscalizacao(e, def.id)
      : def.permissao === 'pacote_contador'
      ? podeNoPacote(e, def.id)
      : def.permissao === 'aplicativos'
      ? podeNosAplicativos(e, def.id)
      : def.permissao === 'salao'
      ? veOSalao(e)
      : def.permissao === 'reputacao'
      ? podeNaReputacao(e, def.id)
      : def.permissao === 'pecas'
      ? podeNaPeca(e, def.id)
      : temAPermissao(e.permissoes, def.permissao, def.crud) && (!def.pedeVerValores || !!e.permissoes?.ver_financeiro)));

/** Quem pode, dito na recusa: o presidente, ou o gerente com a permissão da tela. */
const QUEM_PODE_PELA_PERMISSAO = 'o presidente, ou um gerente com essa permissão no perfil';

/**
 * A recusa pelo perfil, na ordem da conferência de sempre — ou null quando o perfil faz. O dado da empresa inteira (saldo,
 * folha, custo de campanha) é do presidente da empresa inteira; o dinheiro pede o PIN da sessão em dia; Banco e repasses é só
 * do presidente, como a rota (V8-2).
 */
export function recusaPeloPerfil(e: PerfilDaAcao, acao: AcaoDoMister): { erro: string; motivo?: MotivoDaFerramenta } | null {
  const def = ACOES[acao];
  if (ehAcaoFiscal(acao) && e.nivel !== 'presidente') return { erro: TEXTOS_DO_FISCAL_NO_MISTER.soPresidente, motivo: motivoDoPerfil('o presidente') };
  if (ehAcaoDoGoverno(acao) && e.nivel !== 'presidente') return { erro: TEXTOS_DO_GOVERNO_NO_MISTER.soPresidente, motivo: motivoDoPerfil('o presidente') };
  if (ehAcaoDosPrazos(acao) && !podeFazer(e, def)) {
    const soEle = e.nivel === 'gerente' ? soDoPresidenteNosPrazos(acao) : null;
    return { erro: soEle ?? TEXTOS_DOS_PRAZOS_NO_MISTER.semAcesso, motivo: motivoDoPerfil(soEle ? 'o presidente' : QUEM_PODE_PELA_PERMISSAO) };
  }
  // Saúde e segurança (SS4): alguém se machucou, e a pressa vem antes do perfil. O motivo já traz o que fazer agora.
  if (ehAcaoDoAcidente(acao) && !podeFazer(e, def)) return { erro: TEXTOS_DA_SAUDE_NO_MISTER.acidenteSemAcesso, motivo: motivoDoPerfil(QUEM_CUIDA_DA_SAUDE) };
  // Quando o fiscal chega (QF4): ao gerente, só de quem é o papel. Nada diz se existe multa.
  if (ehAcaoDaFiscalizacao(acao) && !podeFazer(e, def)) {
    const { soPresidente, semAcesso } = TEXTOS_DA_FISCALIZACAO_NO_MISTER;
    return { erro: temAFiscalizacao(e) ? soPresidente : semAcesso, motivo: motivoDoPerfil('o presidente') };
  }
  // Pacote do contador (P5): o envio é do presidente, e o pacote leva dado da equipe: espera o PIN da sessão.
  if (ehAcaoDoPacote(acao)) {
    if (!podeFazer(e, def)) return ehDoEnvio(acao) ? { erro: TEXTOS_DO_PACOTE_NO_MISTER.soPresidente, motivo: motivoDoPerfil('o presidente') } : { erro: TEXTOS_DO_PACOTE_NO_MISTER.semPonto, motivo: motivoDoPerfil(QUEM_PODE_PELA_PERMISSAO) };
    if (e.nivel === 'presidente' && !e.verValores) return { erro: TEXTOS_DO_PACOTE_NO_MISTER.pinDaSessao, motivo: MOTIVO_DO_PIN };
  }
  // As avaliações e quem teve problema (RC5): só a desculpa com brinde traz valor, e é ela que espera o PIN da sessão.
  if (ehAcaoDaReputacao(acao)) {
    if (!podeFazer(e, def)) return { erro: TEXTOS_DA_REPUTACAO_NO_MISTER.semPermissao, motivo: motivoDoPerfil(QUEM_PODE_PELA_PERMISSAO) };
    if (e.nivel === 'presidente' && !e.verValores && temValorNaReputacao(acao)) return { erro: TEXTOS_DA_REPUTACAO_NO_MISTER.pinDaSessao, motivo: MOTIVO_DO_PIN };
  }
  // As lojas nos aplicativos (AP5): preço e foto são do presidente, e o que ele vê ali tem valor: espera o PIN da sessão.
  if (ehAcaoDosAplicativos(acao)) {
    const { soPresidente, semPermissao, pinDaSessao } = TEXTOS_DOS_APLICATIVOS_NO_MISTER;
    if (!podeFazer(e, def)) return acao === 'aplicativo_acertar' ? { erro: soPresidente, motivo: motivoDoPerfil('o presidente') } : { erro: semPermissao, motivo: motivoDoPerfil(QUEM_PODE_PELA_PERMISSAO) };
    if (e.nivel === 'presidente' && !e.verValores) return { erro: pinDaSessao, motivo: MOTIVO_DO_PIN };
  }
  if (ehAcaoDaConciliacao(acao)) {
    if (e.nivel !== 'presidente') return { erro: TEXTOS_DA_CONCILIACAO_NO_MISTER.soPresidente, motivo: motivoDoPerfil('o presidente') };
    // O pedido mostra o valor: espera o PIN da sessão.
    if (!e.verValores) return { erro: TEXTOS_DA_CONCILIACAO_NO_MISTER.pinDaSessao, motivo: MOTIVO_DO_PIN };
  }
  // A retirada de um sócio (CX5): só do presidente da empresa inteira, com o PIN da sessão, que a mensagem mostra o valor.
  if (ehAcaoDaRetirada(acao)) {
    if (e.nivel !== 'presidente' || e.presa) return { erro: TEXTOS_DA_RETIRADA.soPresidente, motivo: motivoDoPerfil('o presidente') };
    if (!e.verValores) return { erro: TEXTOS_DA_RETIRADA.pedeOPin, motivo: MOTIVO_DO_PIN };
  }
  // O salão e os treinos (ST5): de quem abre a tela. A supervisão vê e não grava, como lá.
  if (ehAcaoDoSalao(acao) && !podeFazer(e, def)) return { erro: TEXTOS_DO_SALAO_NO_MISTER.semAcesso, motivo: motivoDoPerfil(QUEM_CUIDA_DO_SALAO) };
  // As peças da pasta `pecas`: o motivo da área, e nada do que ela sabe.
  if (ehAcaoDaPeca(acao) && !podeFazer(e, def)) return semAcessoNaPeca(acao);
  if (def.soPresidente && e.nivel !== 'presidente') return { erro: TEXTOS_DAS_ACOES.dadoSoPresidente, motivo: motivoDoPerfil('o presidente') };
  if (def.soPresidente && e.presa) return { erro: TEXTOS_DAS_ACOES.dadoEmpresaInteira, motivo: motivoDoPerfil('o presidente da empresa inteira') };
  if (def.soPresidente && !e.verValores) return { erro: TEXTOS_DAS_ACOES.dadoPedePin, motivo: MOTIVO_DO_PIN };
  // Contas a pagar conferidas (CB-5): a baixa é só do presidente, qualquer que seja o perfil do gerente.
  if (acao === 'pagar_conta' && e.nivel !== 'presidente' && contasConferidasLigada()) return { erro: TEXTOS_DAS_ACOES.baixaSoPresidente, motivo: motivoDoPerfil('o presidente') };
  if (!podeFazer(e, def)) {
    const erro =
      def.id === 'mudar_horario'
        ? TEXTOS_DAS_ACOES.semPermissaoHorario
        : def.id === 'mudar_preco'
          ? TEXTOS_DAS_ACOES.semPermissaoPreco
          : def.id === 'lancar_conta'
            ? TEXTOS_DAS_ACOES.semPermissaoLancarConta
            : def.id === 'mudar_prazo_da_etiqueta'
              ? TEXTOS_DA_COZINHA_NO_MISTER.semPermissaoDoPrazo
              : semPermissaoDe(def.permissao);
    // Notas de compra (N3): responder à SEFAZ é só do presidente — nenhum perfil de gerente libera (NS-3).
    return { erro, motivo: motivoDoPerfil(def.permissao === 'notas_compra' ? 'o presidente' : QUEM_PODE_PELA_PERMISSAO) };
  }
  // Lote 10: quem autoriza dinheiro VÊ o valor. Com o PIN da sessão vencido, o link da sessão vai depois desta resposta.
  if ((acao === 'pagar_conta' || acao === 'lancar_conta' || acao === 'classificar_banco') && !e.verValores) return { erro: TEXTOS_DAS_ACOES.contaPedePin, motivo: MOTIVO_DO_PIN };
  if (acao === 'classificar_banco' && e.nivel !== 'presidente') return { erro: TEXTOS_DAS_ACOES.bancoSoPresidente, motivo: motivoDoPerfil('o presidente') };
  return null;
}
