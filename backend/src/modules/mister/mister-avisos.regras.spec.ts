import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  AVISOS_DA_DISTRIBUICAO,
  RELATORIO_NAO_SAIU_DIAS,
  RELATORIO_NAO_SAIU_H,
  SEGREDO_ABERTO_H,
  TIPOS_DA_DISTRIBUICAO,
  ehAvisoDaDistribuicao,
  motivoDoRelatorioQueNaoSaiu,
  situacaoDoRelatorioQueNaoSaiu,
  situacaoDoSegredo,
  DESTINOS,
  MARCOS_DO_CERTIFICADO,
  TIPOS_DE_AVISO,
  situacaoDaValidadePendente,
  situacaoDoPedidoAtrasado,
  diaDoAvisoDeAtraso,
  botoesDoPedidoAtrasado,
  lerBotaoDoPedidoAtrasado,
  PONTE_ATALHO,
  PONTE_ICONE,
  PONTE_MENU_ABRIR_99,
  PONTE_MENU_ABRIR_IFOOD,
  PONTE_MENU_SAIR,
  TIPO_DA_REGRA_DO_VIGIA,
  conferirRegras,
  destinosAceitos,
  dentroDaJanelaDoWhatsapp,
  deveEscalar,
  marcoDoCertificado,
  mudouDeMarco,
  regraQueVale,
  situacaoDa99SemLogin,
  situacaoDaChave,
  situacaoDaNotaSemResposta,
  situacaoDoCaixa,
  situacaoDoCertificadoDaLoja,
  emailDoChatQueNaoEnvia,
  situacaoDoChatMudo,
  situacaoDoChatQueNaoEnvia,
  situacaoDoChatSemResposta,
  situacaoDoIfoodSemResposta,
  situacaoDoPedidoParado,
  situacaoDoVigia,
  textoDoAviso,
  textoDoDesfecho,
  textoDoLembrete,
  ANTECEDENCIAS_DO_BOLETO,
  boletoNoPrazoDoAviso,
  botoesDoAvisoDoBoleto,
  diaDoAvisoDoBoleto,
  situacaoDoBoleto,
  QUANDO_DO_PONTO,
  ONDE_AJUSTAR_NA_SECULLUM,
  faltaNoTurno,
  leituraCobreAFalta,
  PREFIXO_DA_PERGUNTA,
  botoesDoServidorSemSinal,
  OFERTA_DA_PAUSA,
  botoesDaSenhaDaSecullum,
  situacaoDaSenhaDaSecullum,
  pontoNoTempoDoAviso,
  situacoesDoPonto,
  ONDE_VER_O_GASTO,
  chaveDaFranquia,
  chaveDoGasto,
  conferirValoresDoGasto,
  emReais,
  situacaoDaFranquia,
  situacaoDoGasto,
  valoresQueAvisam,
  diasPorExtenso,
  naHoraDosAvisosDeCandidato,
  oQueOCandidatoQuer,
  pendenciasNoAviso,
  situacaoDaPreEntrevistaConcluida,
  situacaoDoCandidatoQuerPessoa,
  situacaoDoTurnoEmAberto,
  situacaoDoTurnoSemGente,
  TIPOS_DE_CANDIDATO,
  type TurnoSemGenteDoAviso,
} from './mister-avisos.regras';
import { ehAvisoObrigatorio } from './mister-travas';
import { avisoDaPeca, TIPOS_DAS_PECAS } from './pecas/pecas';
import { REGRAS_DO_VIGIA } from '../vigia/vigia.regras';
import { diasParaVencer } from '../fiscal/certificado';
import { POLLER_ERRO_APOS_MS } from '../../common/falhas-do-poller';
import type { ChatMudo } from '../ponte-chat/canal-mudo';
import { TIPOS_DA_AGENDA } from './mister-avisos-agenda';
import { TIPOS_DAS_COMPRAS } from './mister-avisos-compras';
import { GUIA_DE_USO } from './mister-guia-de-uso';

// Os avisos do Mister (mig 419): o padrão aprovado pelo dono em 14/11/2026, a conferência do que a tela salva, de onde vem
// cada situação e os textos.

describe('Mister — os avisos: o padrão aprovado em 14/11', () => {
  it('nove avisos, na ordem do protótipo, cada um com os destinos da tabela aprovada — e o do boleto (versão 3) por último', () => {
    const tabela = Object.fromEntries(TIPOS_DE_AVISO.map((t) => [t.tipo, { ...t.padrao }]));
    expect(TIPOS_DE_AVISO.map((t) => t.tipo)).toEqual([
      'impressora',
      'pedido_parado',
      'caixa_24h',
      'canal_desconectado',
      'servidor_sem_sinal',
      'servidor_tecnico',
      'nota_sem_resposta',
      'certificado',
      // Fiscal do restaurante, FR4: ao presidente, no grupo "Fiscal".
      'fiscal_trava',
      'fiscal_contador',
      'fiscal_datas',
      'chave_ia',
      // O que o Mister pode fazer sem perguntar, SQ1 (31/12): só ao presidente, e não é obrigatório; a tela só o mostra com `MISTER_AUTORIZACOES`.
      'autorizacao_parou',
      // SQ3: a véspera, a que acaba, o pedido do gerente, a oferta e o recado que imita um registro. Também comuns, e só com a chave.
      'autorizacao_vespera',
      'autorizacao_acabando',
      'autorizacao_pedido',
      'autorizacao_oferta',
      'autorizacao_recado',
      'boleto_vencendo',
      'ponto_esquecido',
      'ponto_do_mes',
      // G2 do gasto do WhatsApp oficial (18/11/2026): no fim; a tela os põe no grupo "Documentos e dinheiro".
      'gasto_whatsapp',
      'franquia_atendimento',
      // P1 de "Pedidos e recebimento" (25/11): a validade pendente, ao gerente; a tela o põe em "Na loja".
      'validade_pendente',
      // P3 de "Pedidos e recebimento" (25/11): o pedido atrasado, ao gerente, também em "Na loja".
      'pedido_atrasado',
      // H2b dos dias especiais (27/11): o feriado sem resposta, ao presidente e ao gerente, DESLIGADO, em "Na loja".
      'feriado_chegando',
      // PC11c (P49, D-PC-44): o grupo "Marketing (Liame)" no fim — quatro do Liame e o quinto do Regem.
      'marketing_conta_desconectada',
      'marketing_publicacao_falhou',
      'marketing_aprovacao_vencendo',
      'marketing_plano_acabando',
      'marketing_liame_parou',
      // Frente 1 da contratação (18/12): os três de "Pessoas e ponto", ao gerente.
      'pre_entrevista_concluida',
      'candidato_quer_pessoa',
      'turno_em_aberto_repete',
      // Frente 3 da contratação (19/12): o turno oferecido sem gente, ao gerente e, se ninguém resolver, ao presidente.
      'turno_sem_gente',
      // Vagas em ordem, CV5 (31/12): a ficha sem resposta e o horário escolhido, à gerência; a tela só o mostra com `VAGAS_EM_ORDEM`.
      'vagas_fichas',
      // C6 do AG0 (18/12): os dois lembretes do trabalho, ao presidente, DESLIGADOS, em "Pessoas e ponto".
      'det_semanal',
      'consignado_do_mes',
      // Parte 2 do ponto oficial (19/12): a senha da Secullum, ao presidente (só ele religa), ligado, em "Pessoas e ponto".
      'ponto_oficial_parou',
      // Saúde e segurança, SS1 (27/12): o exame, o treino e a peça de alguém; a tela só o mostra com `SAUDE_E_SEGURANCA`.
      'saude_lembrete',
      // Saúde e segurança, SS3 (29/12): o prazo de comunicar um acidente, ligado e comum; a tela só o mostra com `SAUDE_E_SEGURANCA`.
      'saude_acidente',
      // Prazos das pessoas e gorjeta, D5 (28/12): ligados e comuns, também o último dia seguro; a tela só os mostra com `PRAZOS_DAS_PESSOAS`.
      'prazo_da_equipe',
      'prazo_dia_seguro',
      'gorjeta_do_mes',
      // Pacote do contador, P5 (30/12): ligados e comuns; a tela só os mostra com `PACOTE_DO_CONTADOR`.
      'pacote_do_mes',
      'pacote_escritorio',
      'pacote_da_loja',
      // As lojas nos aplicativos, AP5 (30/12): ligados e comuns, também a data da bebida; a tela só os mostra com `LOJAS_NOS_APLICATIVOS`.
      'aplicativo_loja_fechada',
      'aplicativo_produto',
      'aplicativo_diferenca',
      'aplicativo_contestar',
      'bebida_pela_internet',
      // Avaliações e quem teve problema, RC5 (31/12): ligados e comuns; a tela só os mostra com `AVALIACOES_COM_RESPOSTA`.
      'avaliacao_nova',
      'avaliacao_motivo',
      'cliente_desculpa',
      'desculpa_limite',
      'avaliacao_semana',
      // AG5 (20/12): a rotina da loja que saiu do normal, ao presidente, DESLIGADOS.
      'venda_abaixo',
      'caixa_repete',
      // Vencimentos V1 (21/12): o último dia seguro — o da lei é obrigatório; ao presidente e ao gerente.
      'vencimento_da_lei',
      'vencimento_dia_seguro',
      // Manutenção preventiva, M1 (27/12): a limpeza ou a revisão que chegou à hora; em "Na loja". Quem liga é a loja, no ajuste da área.
      'manutencao_na_hora',
      // A parte da nuvem da manutenção, M4 (29/12): a queda e o prazo da distribuidora, os orçamentos, e consertar ou trocar. Comuns e ligados.
      'manutencao_luz',
      'manutencao_orcamento',
      'manutencao_conta',
      // Segurança dos alimentos, S5 (29/12): a medida, o produto recolhido, o cliente que passou mal, a regra nova e o cadastro; a tela só os
      // mostra com `SEGURANCA_DOS_ALIMENTOS`. As regras deles estão em `mister-avisos-cozinha.spec.ts`.
      'cozinha_medida',
      'cozinha_recolhido',
      'cozinha_passou_mal',
      'cozinha_regra_nova',
      'cozinha_cadastro',
      // Notas de compra pela SEFAZ, fase N3 (24/12): o último dia seguro é obrigatório; a diferença vai ao gerente, o resto ao presidente.
      'nota_compra_prontas',
      'nota_compra_diferenca',
      'nota_compra_faltou',
      'nota_compra_desconhecido',
      'nota_compra_dia_seguro',
      // Contas a pagar, fase C3 (25/12): o corte e a conta do fornecedor que mudou são obrigatórios; a tela só os mostra com `CONTAS_CONFERIDAS`.
      'conta_aviso_de_corte',
      'conta_fornecedor_mudou',
      'conta_segurada',
      'conta_fornecedor_pediu',
      'conta_nao_chegou',
      'conta_no_extrato',
      'conta_golpe_do_pix',
      // Leitor de documentos, LD3 e LD4 (25/12): o papel que espera na caixa do presidente e o consumo; a tela só os mostra com `LEITOR_DE_PAPEIS`.
      'papel_mandado',
      'consumo_fora_do_normal',
      // Dados pessoais da loja, CD1 (26/12): a parte da gerência num pedido de dados, e o que já é do presidente. CD2 e CD3 (27/12): o caso de
      // vazamento, e as câmeras e a folha a conferir.
      'dados_parte_da_loja',
      'dados_pedido_pronto',
      'dados_caso',
      'dados_cameras',
      'dados_folha',
      // Quando o fiscal chega, QF1 e QF2 (27/12): só ao presidente, e nenhum é obrigatório; a tela só os mostra com `FISCALIZACAO`.
      'fiscal_na_loja',
      'papel_do_fiscal',
      // Conciliação, fase CN5 (25/12): só ao presidente, e o repasse retido é obrigatório; a tela só os mostra com `CONCILIACAO`.
      'conciliacao_nao_caiu',
      'conciliacao_taxa',
      'conciliacao_golpe',
      'conciliacao_retido',
      'conciliacao_mes',
      'conciliacao_lembrete',
      // Agenda de impostos, O3 (25/12): o último dia seguro é obrigatório; a tela só os mostra com `AGENDA_OBRIGACOES`.
      'obrigacao_dia_seguro',
      'obrigacao_sem_guia',
      'obrigacao_vence',
      'obrigacao_declaracao',
      'obrigacao_janela',
      'obrigacao_caixa',
      'obrigacao_decimo',
      'obrigacao_pedido',
      // Caixa dos próximos dias, CX2 (30/12): só ao presidente, e não é obrigatório; a tela só o mostra com `CAIXA_90_DIAS`.
      'caixa_dias',
      // Contratos da loja, CX5 (31/12): nenhum é obrigatório; a tela só os mostra com `CONTRATOS_DA_LOJA`.
      'aluguel_prazo',
      'contrato_data',
      // Regras do salão e treino da equipe, ST5 (31/12): nenhum é obrigatório; a tela só os mostra com `REGRAS_DO_SALAO`, e o da aula, com `TREINO_DA_EQUIPE`.
      'salao_show',
      'salao_cobrancas',
      'salao_som',
      'salao_curso',
      'aula_esperando',
      // As conversas da AG13 (01/01/2027): nenhum é obrigatório; a tela só os mostra com a chave da peça. Quanto preparar, QP4: `QUANTO_PREPARAR`.
      'preparo_lista',
      'preparo_vai_acabar',
      'preparo_semana',
      // A câmera e a foto, OL4: `PADRAO_POR_FOTO`; o do caixa, só ao presidente, com `CAIXA_CONFERIDO`.
      'foto_certa',
      'foto_outra',
      'foto_semana',
      'caixa_fora_do_comum',
      // A câmera sem imagem, com a mesma chave do caixa: ao gerente, e ao presidente se a empresa marcar.
      'camera_sem_imagem',
      // A IA do dono ligada ao Regem, VI3 e VI4: só ao presidente, e nenhum dos dois é obrigatório; a tela só os mostra com `IA_DO_DONO`.
      'ia_ligada_parou',
      'ia_ligada_vencendo',
      // O entregador de fora, EF4 (01/01): os dois primeiros só ao presidente, a corrida também ao gerente. Nenhum é obrigatório; a tela só os mostra com `ENTREGADOR_DE_FORA`.
      'pedido_sem_quem_leve',
      'pediram_de_fora',
      'corrida_de_fora',
      // O que vai para o lixo, QP3 (01/01): ao gerente, e ao presidente se ele quiser. Nenhum é obrigatório; a tela só os mostra com `QUANTO_PREPARAR`.
      'lixo_vence',
      'lixo_sobrou',
      // O que os outros sistemas viram, AG5 (01/01): ao gerente da loja, e a campanha só ao presidente. Nenhum é obrigatório; a tela só os mostra com `SUGESTOES_DE_FORA` e a ligação com a permissão.
      'item_fora_do_ar',
      'totem_parado',
      'tv_parada',
      'campanha_espera',
      // Campanhas com teto, CV1 (30/12): só ao presidente, e não é obrigatório; a tela só o mostra com `CAMPANHAS_COM_TETO`.
      'campanhas_teto',
      // CV5 (31/12): a campanha pronta que espera por ele, e a verba do anúncio que acaba antes. Só ao presidente, e nenhum é obrigatório.
      'campanha_proposta',
      'anuncio_verba',
      // Certidões e caixas do governo, fase G3 (26/12): só ao presidente, e nenhum é obrigatório; a tela só os mostra com `CERTIDOES_E_CAIXAS`.
      'governo_certidao',
      'governo_caixa',
      'governo_justica',
      // Compras e fornecedores, fase F5 (28/12): nenhum é obrigatório; a tela só os mostra com `COMPRAS_PRONTAS`.
      'compra_pedido',
      'compra_preco',
      'compra_diferenca',
      'compra_resposta',
      'compra_atraso',
      'compra_licenca',
      // Lucro de cada prato, LP-7 (29/12): só ao presidente, e não é obrigatório; a tela só o mostra com `LUCRO_DO_PRATO`.
      'prato_custo',
      // Uma voz só (30/12): os casos do Atendimento pelo Mister, desligados de fábrica; nenhum é obrigatório.
      'caso_decisao',
      'caso_sem_dono',
      // LP5 (31/12): as taxas, as contas de consumo e o relógio da água. Nenhum é obrigatório.
      'taxa_a_mais',
      'consumo_subiu',
      'relogio_agua',
    ]);
    // A taxa e a conta têm valor: são do presidente. As fotos do relógio são de quem está na loja.
    for (const [t, grupo, destinos] of [
      ['taxa_a_mais', 'Documentos e dinheiro', ['presidente']], ['consumo_subiu', 'Documentos e dinheiro', ['presidente']], ['relogio_agua', 'Na loja', ['gerente']],
    ] as const)
      expect(TIPOS_DE_AVISO.find((x) => x.tipo === t)).toMatchObject({ grupo, padrao: { ligado: true, destinos, escalaMin: null, escalaPara: [], parametro: null }, jaFunciona: true });
    for (const t of ['caso_decisao', 'caso_sem_dono'] as const) {
      expect(TIPOS_DE_AVISO.find((x) => x.tipo === t)).toMatchObject({ grupo: 'Na loja', padrao: { ligado: false, destinos: ['presidente', 'gerente'], escalaMin: null, escalaPara: [], parametro: null }, jaFunciona: true });
      expect(ehAvisoObrigatorio(t)).toBe(false);
    }
    // AG13: cada aviso das peças sai ligado e comum, para quem a peça diz, e a tela só aceita esses destinos.
    for (const t of TIPOS_DAS_PECAS) {
      const a = avisoDaPeca(t);
      expect(TIPOS_DE_AVISO.find((x) => x.tipo === t)).toMatchObject({
        grupo: a.grupo, titulo: a.titulo, padrao: { ligado: true, destinos: a.deFabrica, escalaMin: null, escalaPara: [], parametro: a.parametro?.deFabrica ?? null }, jaFunciona: true,
      });
      expect([t, destinosAceitos(t), ehAvisoObrigatorio(t)]).toEqual([t, [...a.aceita], false]);
    }
    // CF-3 e CF-15: a cobrança e o crédito são do presidente; o resto, também do gerente que manda na loja dele. LP-14: o custo do prato, só dele.
    for (const t of TIPOS_DAS_COMPRAS)
      expect(TIPOS_DE_AVISO.find((x) => x.tipo === t)).toMatchObject({
        grupo: 'Documentos e dinheiro',
        padrao: { ligado: true, destinos: ['compra_diferenca', 'prato_custo'].includes(t) ? ['presidente'] : ['presidente', 'gerente'], escalaMin: null, escalaPara: [], parametro: null },
        jaFunciona: true,
      });
    // CD-13: a gerência faz a parte dela; apagar e entregar são do presidente. Nenhum é obrigatório: o prazo da lei é o `vencimento_da_lei`.
    for (const [t, destinos] of [
      ['dados_parte_da_loja', ['gerente']], ['dados_pedido_pronto', ['presidente']], ['dados_caso', ['presidente']], ['dados_cameras', ['gerente']], ['dados_folha', ['presidente']],
    ] as const)
      expect(TIPOS_DE_AVISO.find((x) => x.tipo === t)).toMatchObject({ grupo: 'Documentos e dinheiro', padrao: { ligado: true, destinos, escalaMin: null, escalaPara: [], parametro: null }, jaFunciona: true });
    // AO-15: o imposto da empresa fica com o presidente. Todos ligados, e só a ele.
    for (const t of TIPOS_DA_AGENDA)
      expect(TIPOS_DE_AVISO.find((x) => x.tipo === t)).toMatchObject({ grupo: 'Documentos e dinheiro', padrao: { ligado: true, destinos: ['presidente'], escalaMin: null, escalaPara: [], parametro: null }, jaFunciona: true });
    expect(TIPOS_DE_AVISO.find((x) => x.tipo === 'manutencao_na_hora')).toMatchObject({
      grupo: 'Na loja',
      padrao: { ligado: true, destinos: ['presidente', 'gerente'], escalaMin: null, escalaPara: [], parametro: null },
      jaFunciona: true,
    });
    // M4: a conta "consertar ou trocar" é só do presidente. Nenhum é obrigatório.
    for (const [t, destinos] of [['manutencao_luz', ['presidente', 'gerente']], ['manutencao_orcamento', ['presidente', 'gerente']], ['manutencao_conta', ['presidente']]] as const) {
      expect(TIPOS_DE_AVISO.find((x) => x.tipo === t)).toMatchObject({ grupo: 'Na loja', padrao: { ligado: true, destinos, escalaMin: null, escalaPara: [], parametro: null }, jaFunciona: true });
      expect(ehAvisoObrigatorio(t)).toBe(false);
    }
    // LD-6 e LD-8: o papel mandado é só do presidente; o consumo vai também ao gerente. Nenhum é obrigatório.
    for (const [t, destinos] of [['papel_mandado', ['presidente']], ['consumo_fora_do_normal', ['presidente', 'gerente']]] as const)
      expect(TIPOS_DE_AVISO.find((x) => x.tipo === t)).toMatchObject({ grupo: 'Documentos e dinheiro', padrao: { ligado: true, destinos, escalaMin: null, escalaPara: [], parametro: null }, jaFunciona: true });
    // CB-3, CB-5 e CB-13: liberar, dar baixa e o golpe são só do presidente; o corte, a conta que mudou e a que não chegou, também do gerente.
    for (const t of ['conta_aviso_de_corte', 'conta_fornecedor_mudou', 'conta_nao_chegou'])
      expect(TIPOS_DE_AVISO.find((x) => x.tipo === t)).toMatchObject({ grupo: 'Documentos e dinheiro', padrao: { ligado: true, destinos: ['presidente', 'gerente'], escalaMin: null, escalaPara: [], parametro: null }, jaFunciona: true });
    for (const t of ['conta_segurada', 'conta_fornecedor_pediu', 'conta_no_extrato', 'conta_golpe_do_pix'])
      expect(TIPOS_DE_AVISO.find((x) => x.tipo === t)).toMatchObject({ grupo: 'Documentos e dinheiro', padrao: { ligado: true, destinos: ['presidente'], escalaMin: null, escalaPara: [], parametro: null }, jaFunciona: true });
    expect(TIPOS_DE_AVISO.find((x) => x.tipo === 'ponto_oficial_parou')).toMatchObject({
      grupo: 'Pessoas e ponto',
      titulo: 'A senha da Secullum mudou',
      padrao: { ligado: true, destinos: ['presidente'], escalaMin: null, escalaPara: [], parametro: null },
      jaFunciona: true,
    });
    // Saúde e segurança: ao gerente da loja e ao presidente. Quem o liga é o ajuste "Lembrar dos exames, treinos e equipamentos", que nasce desligado.
    expect(TIPOS_DE_AVISO.find((x) => x.tipo === 'saude_lembrete')).toMatchObject({
      grupo: 'Pessoas e ponto',
      padrao: { ligado: true, destinos: ['presidente', 'gerente'], escalaMin: null, escalaPara: [], parametro: null },
      jaFunciona: true,
    });
    // O prazo do acidente, que o desenho não deixa desligar, também espera o sim do dono: nasce ligado, e não depende daquele ajuste.
    expect(TIPOS_DE_AVISO.find((x) => x.tipo === 'saude_acidente')).toMatchObject({
      grupo: 'Pessoas e ponto',
      padrao: { ligado: true, destinos: ['presidente', 'gerente'], escalaMin: null, escalaPara: [], parametro: null },
      jaFunciona: true,
    });
    // DP-15: os dois que o desenho não deixa desligar esperam o sim do dono. A gorjeta é só do presidente (DP-14).
    for (const [t, destinos] of [['prazo_da_equipe', ['presidente', 'gerente']], ['prazo_dia_seguro', ['presidente', 'gerente']], ['gorjeta_do_mes', ['presidente']]] as const)
      expect(TIPOS_DE_AVISO.find((x) => x.tipo === t)).toMatchObject({ grupo: 'Pessoas e ponto', padrao: { ligado: true, destinos, escalaMin: null, escalaPara: [], parametro: null }, jaFunciona: true });
    for (const t of ['pre_entrevista_concluida', 'candidato_quer_pessoa', 'turno_em_aberto_repete'])
      expect(TIPOS_DE_AVISO.find((x) => x.tipo === t)).toMatchObject({
        grupo: 'Pessoas e ponto',
        padrao: { ligado: true, destinos: ['gerente'], escalaMin: null, escalaPara: [], parametro: null },
        jaFunciona: true,
      });
    // O protótipo (aba "Convocação", seção 7, A:300): "Vai para: WhatsApp do gerente da loja · se ninguém resolver: WhatsApp do
    // presidente" — os 120 min do "se ninguém resolver" são proposta.
    expect(TIPOS_DE_AVISO.find((x) => x.tipo === 'turno_sem_gente')).toEqual({
      tipo: 'turno_sem_gente',
      grupo: 'Pessoas e ponto',
      titulo: 'Turno sem gente',
      descricao:
        'O turno oferecido que chega ao último dia de convocar sem ninguém, ou que fica sem a pessoa depois da recusa. Diz o turno, ' +
        'quem disse que pode e o que ainda dá para fazer.',
      padrao: { ligado: true, destinos: ['gerente'], escalaMin: 120, escalaPara: ['presidente'], parametro: null },
      jaFunciona: true,
    });
    // D-PC-44: todos ao WhatsApp do presidente de fábrica, ligados; o quinto também ao suporte da DMS.
    for (const t of ['marketing_conta_desconectada', 'marketing_publicacao_falhou', 'marketing_aprovacao_vencendo', 'marketing_plano_acabando'])
      expect(TIPOS_DE_AVISO.find((x) => x.tipo === t)).toMatchObject({
        grupo: 'Marketing (Liame)',
        padrao: { ligado: true, destinos: ['presidente'], escalaMin: null, escalaPara: [], parametro: null },
      });
    expect(TIPOS_DE_AVISO.find((x) => x.tipo === 'marketing_liame_parou')).toMatchObject({
      grupo: 'Marketing (Liame)',
      titulo: 'O Liame parou de mandar o resumo',
      padrao: { ligado: true, destinos: ['presidente', 'dms'], escalaMin: null, escalaPara: [], parametro: null },
    });
    expect(TIPOS_DE_AVISO.find((t) => t.tipo === 'feriado_chegando')).toMatchObject({
      grupo: 'Na loja',
      titulo: 'Feriado chegando',
      padrao: { ligado: false, destinos: ['presidente', 'gerente'], escalaMin: null, escalaPara: [], parametro: null },
    });
    // M3e parte 2: o arquivo do ponto do mês, ao presidente (o protótipo: "Vai para: WhatsApp do presidente"), sem parâmetro.
    expect(TIPOS_DE_AVISO.find((t) => t.tipo === 'ponto_do_mes')).toMatchObject({
      grupo: 'Pessoas e ponto',
      titulo: 'Arquivo do ponto do mês',
      padrao: { ligado: true, destinos: ['presidente'], escalaMin: null, escalaPara: [], parametro: null },
    });
    // A mensagem do arquivo do ponto vai com a pasta, não com o sinal de alerta.
    expect(textoDoAviso({ tipo: 'ponto_do_mes', titulo: 'Ponto de outubro · Mister Burger (1 a 31/10)', detalhe: 'x' })).toBe('📁 Ponto de outubro · Mister Burger (1 a 31/10).\n\nx');
    expect(textoDoAviso({ tipo: 'impressora', titulo: 'A impressora parou', detalhe: null })).toBe('⚠️ A impressora parou.');
    expect(TIPOS_DE_AVISO.find((t) => t.tipo === 'gasto_whatsapp')).toMatchObject({
      grupo: 'Documentos e dinheiro',
      padrao: { ligado: false, destinos: ['presidente'], escalaMin: null, escalaPara: [], parametro: null, valores: [] },
    });
    expect(TIPOS_DE_AVISO.find((t) => t.tipo === 'franquia_atendimento')).toMatchObject({
      grupo: 'Documentos e dinheiro',
      padrao: { ligado: true, destinos: ['presidente'], escalaMin: null, escalaPara: [], parametro: null },
    });
    // M3e: o ponto esquecido, ao gerente, com o resumo no dia seguinte (parâmetro 0).
    expect(TIPOS_DE_AVISO.find((t) => t.tipo === 'ponto_esquecido')).toMatchObject({
      grupo: 'Pessoas e ponto',
      padrao: { ligado: true, destinos: ['gerente'], escalaMin: null, escalaPara: [], parametro: 0 },
    });
    expect(TIPOS_DE_AVISO.find((t) => t.tipo === 'boleto_vencendo')).toMatchObject({
      grupo: 'Documentos e dinheiro',
      padrao: { ligado: true, destinos: ['presidente'], escalaMin: null, escalaPara: [], parametro: 3 },
    });
    expect(tabela.impressora).toEqual({ ligado: true, destinos: ['tela'], escalaMin: 5, escalaPara: ['gerente'], parametro: null });
    expect(tabela.pedido_parado).toEqual({ ligado: false, destinos: ['kds', 'tela', 'gerente'], escalaMin: null, escalaPara: [], parametro: 20 });
    expect(tabela.caixa_24h.destinos).toEqual(['gerente']);
    expect(tabela.canal_desconectado.destinos).toEqual(['gerente', 'tela']);
    expect(tabela.servidor_sem_sinal.destinos).toEqual(['gerente', 'dms']);
    expect(tabela.servidor_tecnico).toMatchObject({ destinos: ['dms'], escalaMin: 120, escalaPara: ['gerente'] });
    expect(tabela.nota_sem_resposta.destinos).toEqual(['atendimento', 'presidente']);
    expect(tabela.certificado.destinos).toEqual(['presidente']);
    expect(tabela.chave_ia.destinos).toEqual(['presidente']);
    for (const t of TIPOS_DE_AVISO) for (const d of [...t.padrao.destinos, ...t.padrao.escalaPara]) expect(DESTINOS).toContain(d);
  });
  it('sem escolha da empresa vale o padrão (uma cópia: mudar a regra devolvida não muda o padrão)', () => {
    const r = regraQueVale('impressora', null);
    r.destinos.push('kds');
    expect(regraQueVale('impressora', undefined).destinos).toEqual(['tela']);
  });
  it('a escolha salva vale, e destino desconhecido (de outra versão) fica de fora', () => {
    expect(regraQueVale('caixa_24h', { ligado: false, destinos: ['presidente', 'fax' as any], escalaMin: null, escalaPara: [] })).toEqual({
      ligado: false,
      destinos: ['presidente'],
      escalaMin: null,
      escalaPara: [],
      parametro: null,
    });
    // O parâmetro só existe no pedido parado.
    expect(regraQueVale('caixa_24h', { ligado: true, destinos: ['gerente'], parametro: 30 }).parametro).toBeNull();
    // OL4: a partir de quantas fotos diferentes o aviso sai. O número que a peça não conhece vale o de fábrica, e não se grava.
    const daFoto = (parametro: number | null) => ({ tipo: 'foto_certa', ligado: true, destinos: ['gerente'], escalaMin: null, escalaPara: [], parametro });
    expect([1, 3, 2, null].map((n) => regraQueVale('foto_certa', daFoto(n) as never).parametro)).toEqual([1, 3, 3, 3]);
    expect(conferirRegras({ regras: [daFoto(1)] })).toEqual([{ tipo: 'foto_certa', regra: { ligado: true, destinos: ['gerente'], escalaMin: null, escalaPara: [], parametro: 1 } }]);
    for (const torto of [2, null]) expect(conferirRegras({ regras: [daFoto(torto)] })).toEqual({ erro: 'O aviso da foto diferente sai na primeira ou na terceira foto.' });
    // O do caixa não tem outro destino: nem a gerência, nem a tela da loja.
    for (const destino of ['gerente', 'tela', 'atendimento'])
      expect(conferirRegras({ regras: [{ tipo: 'caixa_fora_do_comum', ligado: true, destinos: ['presidente', destino], escalaMin: null, escalaPara: [] }] })).toHaveProperty('erro');
    expect(regraQueVale('pedido_parado', { ligado: true, destinos: ['kds'], parametro: 30 }).parametro).toBe(30);
  });
  it('todas as regras do vigia que viram aviso existem no vigia', () => {
    for (const r of Object.keys(TIPO_DA_REGRA_DO_VIGIA)) expect(REGRAS_DO_VIGIA as readonly string[]).toContain(r);
    for (const r of REGRAS_DO_VIGIA) expect(TIPO_DA_REGRA_DO_VIGIA[r]).toBeDefined();
  });
});

describe('Mister — os avisos: o que a tela manda salvar', () => {
  const ok = { tipo: 'impressora', ligado: true, destinos: ['tela', 'kds'], escalaMin: 15, escalaPara: ['presidente'] };
  it('a regra inteira de cada tipo que mudou', () => {
    expect(conferirRegras({ regras: [ok, { tipo: 'pedido_parado', ligado: true, destinos: ['kds'], escalaMin: null, escalaPara: [], parametro: 30 }] })).toEqual([
      { tipo: 'impressora', regra: { ligado: true, destinos: ['tela', 'kds'], escalaMin: 15, escalaPara: ['presidente'], parametro: null } },
      { tipo: 'pedido_parado', regra: { ligado: true, destinos: ['kds'], escalaMin: null, escalaPara: [], parametro: 30 } },
    ]);
    // Sem escala, o "para quem" é descartado.
    expect(conferirRegras({ regras: [{ ...ok, escalaMin: null }] })).toEqual([{ tipo: 'impressora', regra: { ligado: true, destinos: ['tela', 'kds'], escalaMin: null, escalaPara: [], parametro: null } }]);
    // Desligado pode ficar sem destino.
    expect(conferirRegras({ regras: [{ tipo: 'impressora', ligado: false, destinos: [], escalaMin: null, escalaPara: [] }] })).not.toHaveProperty('erro');
  });
  it('cada recusa tem a sua frase', () => {
    const erro = (regras: any) => (conferirRegras({ regras }) as { erro: string }).erro;
    expect(erro([])).toBe('Nada para salvar.');
    expect(erro([{ ...ok, tipo: 'outro' }])).toBe('Aviso desconhecido.');
    expect(erro([ok, ok])).toBe('O mesmo aviso veio duas vezes.');
    expect(erro([{ ...ok, ligado: 'sim' }])).toContain('fica ligado ou desligado');
    expect(erro([{ ...ok, destinos: ['tela', 'pombo'] }])).toBe('Destino desconhecido.');
    expect(erro([{ ...ok, destinos: [] }])).toContain('Escolha pelo menos um destino');
    expect(erro([{ ...ok, escalaMin: 7 }])).toContain('inválido');
    expect(erro([{ ...ok, escalaPara: ['tela'] }])).toContain('só cabe o WhatsApp');
    expect(erro([{ ...ok, escalaPara: [] }])).toBe('Escolha quem fica sabendo se ninguém resolver.');
    expect(erro([{ tipo: 'pedido_parado', ligado: true, destinos: ['kds'], escalaMin: null, escalaPara: [], parametro: 25 }])).toContain('15, 20 ou 30');
    expect(conferirRegras(null)).toEqual({ erro: 'Nada para salvar.' });
  });
  it('os do leitor de papéis só vão a quem abre o papel, e não passam a outra pessoa', () => {
    const regra = { ligado: true, destinos: ['presidente'], escalaMin: null, escalaPara: [], parametro: null };
    const salva = (tipo: string, x: Record<string, unknown> = {}) => conferirRegras({ regras: [{ tipo, ...regra, ...x }] }) as any;
    expect(salva('papel_mandado')).toEqual([{ tipo: 'papel_mandado', regra }]);
    expect(salva('consumo_fora_do_normal', { destinos: ['presidente', 'gerente'] })).not.toHaveProperty('erro');
    expect(salva('papel_mandado', { destinos: ['presidente', 'gerente'] }).erro).toBe('"Papel que o gerente mandou a você" vai só pelo WhatsApp do presidente, sem "se ninguém resolver".');
    expect(salva('consumo_fora_do_normal', { destinos: ['tela'] }).erro).toContain('vai só pelo WhatsApp do presidente ou do gerente da loja');
    expect(salva('papel_mandado', { escalaMin: 15, escalaPara: ['presidente'] }).erro).toContain('sem "se ninguém resolver"');
    // Desligar é uma escolha da loja.
    expect(salva('papel_mandado', { ligado: false, destinos: [] })).not.toHaveProperty('erro');
    expect([destinosAceitos('papel_mandado'), destinosAceitos('consumo_fora_do_normal')]).toEqual([['presidente'], ['presidente', 'gerente']]);
    // O da manutenção (M1): ao presidente e ao gerente, um dos dois ou nenhum. A tela, o KDS e o Atendimento não recebem.
    expect(destinosAceitos('manutencao_na_hora')).toEqual(['presidente', 'gerente']);
    expect(salva('manutencao_na_hora', { destinos: ['gerente'] })).toEqual([{ tipo: 'manutencao_na_hora', regra: { ...regra, destinos: ['gerente'] } }]);
    expect(salva('manutencao_na_hora', { ligado: false, destinos: [] })).not.toHaveProperty('erro');
    for (const x of [{ destinos: ['tela'] }, { destinos: ['presidente', 'kds'] }, { destinos: ['atendimento'] }, { destinos: ['dms'] }, { escalaMin: 15, escalaPara: ['presidente'] }])
      expect(salva('manutencao_na_hora', x).erro).toBe('"Manutenção na hora ou atrasada" vai só pelo WhatsApp do presidente ou do gerente da loja, sem "se ninguém resolver".');
    // Os da parte da nuvem (M4), também; a conta fica só com o presidente.
    expect(['manutencao_luz', 'manutencao_orcamento', 'manutencao_conta'].map((t) => destinosAceitos(t as any))).toEqual([['presidente', 'gerente'], ['presidente', 'gerente'], ['presidente']]);
    for (const t of ['manutencao_luz', 'manutencao_orcamento']) {
      expect(salva(t, { destinos: ['gerente'] })).not.toHaveProperty('erro');
      for (const x of [{ destinos: ['tela'] }, { destinos: ['presidente', 'kds'] }, { destinos: ['atendimento'] }, { escalaMin: 15, escalaPara: ['presidente'] }])
        expect(salva(t, x).erro).toMatch(/ vai só pelo WhatsApp do presidente ou do gerente da loja, sem "se ninguém resolver"\.$/);
    }
    expect(salva('manutencao_conta', { ligado: false, destinos: [] })).not.toHaveProperty('erro');
    expect(salva('manutencao_conta', { destinos: ['presidente', 'gerente'] }).erro).toBe('"Consertar ou trocar um aparelho" vai só pelo WhatsApp do presidente, sem "se ninguém resolver".');
    // Os das compras: a cobrança e o crédito só ao presidente; os outros, a um dos dois ou aos dois.
    for (const t of TIPOS_DAS_COMPRAS) {
      const so = ['compra_diferenca', 'prato_custo'].includes(t);
      expect(destinosAceitos(t)).toEqual(so ? ['presidente'] : ['presidente', 'gerente']);
      expect(salva(t)).toEqual([{ tipo: t, regra }]);
      expect('erro' in salva(t, { destinos: ['gerente'] })).toBe(so);
      expect(salva(t, { ligado: false, destinos: [] })).not.toHaveProperty('erro');
      for (const x of [{ destinos: ['tela'] }, { destinos: ['presidente', 'kds'] }, { escalaMin: 15, escalaPara: ['presidente'] }])
        expect(salva(t, x).erro).toContain(so ? 'vai só pelo WhatsApp do presidente, sem' : 'vai só pelo WhatsApp do presidente ou do gerente da loja, sem');
    }
    // Os casos do Atendimento: a um dos dois ou aos dois, e a fila já tem a escada dela.
    for (const t of ['caso_decisao', 'caso_sem_dono'] as const) {
      expect(destinosAceitos(t)).toEqual(['presidente', 'gerente']);
      expect(salva(t, { destinos: ['gerente'] })).not.toHaveProperty('erro');
      for (const x of [{ destinos: ['tela'] }, { destinos: ['atendimento'] }, { escalaMin: 15, escalaPara: ['presidente'] }])
        expect(salva(t, x).erro).toMatch(/ vai só pelo WhatsApp do presidente ou do gerente da loja, sem "se ninguém resolver"\.$/);
    }
    // Os da agenda de impostos seguem a mesma régua (AO-15).
    for (const t of TIPOS_DA_AGENDA) {
      expect(destinosAceitos(t)).toEqual(['presidente']);
      expect(salva(t)).toEqual([{ tipo: t, regra }]);
      expect(salva(t, { destinos: ['presidente', 'gerente'] }).erro).toContain('vai só pelo WhatsApp do presidente, sem "se ninguém resolver".');
      expect(salva(t, { escalaMin: 15, escalaPara: ['presidente'] }).erro).toContain('sem "se ninguém resolver"');
    }
  });
  it('os dos dados da loja não vão à tela do salão; o pronto, o caso e a folha são só do presidente', () => {
    const regra = { ligado: true, destinos: ['gerente'], escalaMin: null, escalaPara: [], parametro: null };
    const salva = (tipo: string, x: Record<string, unknown> = {}) => conferirRegras({ regras: [{ tipo, ...regra, ...x }] }) as any;
    expect(salva('dados_parte_da_loja')).toEqual([{ tipo: 'dados_parte_da_loja', regra }]);
    expect(salva('dados_parte_da_loja', { destinos: ['presidente', 'gerente'] })).not.toHaveProperty('erro');
    expect(salva('dados_parte_da_loja', { destinos: ['atendimento'] }).erro).toBe(
      '"Pedido de dados que espera a gerência" vai só pelo WhatsApp do presidente ou do gerente da loja, sem "se ninguém resolver".',
    );
    expect(salva('dados_pedido_pronto').erro).toBe('"Pedido de dados pronto para o presidente" vai só pelo WhatsApp do presidente, sem "se ninguém resolver".');
    expect(salva('dados_pedido_pronto', { destinos: ['presidente'], escalaMin: 15, escalaPara: ['gerente'] }).erro).toContain('sem "se ninguém resolver"');
    expect(salva('dados_parte_da_loja', { ligado: false, destinos: [] })).not.toHaveProperty('erro');
    expect([destinosAceitos('dados_pedido_pronto'), destinosAceitos('dados_parte_da_loja')]).toEqual([['presidente'], ['presidente', 'gerente']]);
    // CD2 e CD3: o caso e a folha, só o presidente; as câmeras, a quem cuida delas.
    expect(salva('dados_caso').erro).toBe('"Sumiu um aparelho ou vazou um dado" vai só pelo WhatsApp do presidente, sem "se ninguém resolver".');
    expect(salva('dados_folha', { destinos: ['presidente', 'gerente'] }).erro).toContain('vai só pelo WhatsApp do presidente, sem');
    expect(salva('dados_cameras', { destinos: ['tela'] }).erro).toContain('vai só pelo WhatsApp do presidente ou do gerente da loja, sem');
    expect([salva('dados_cameras'), salva('dados_cameras', { destinos: ['presidente'] }), salva('dados_caso', { ligado: false, destinos: [] })].map((r) => 'erro' in r)).toEqual([false, false, false]);
  });
  it.each([['saude_lembrete', 'Exame, treino ou equipamento da equipe'], ['saude_acidente', 'Prazo para comunicar um acidente']] as const)(
    'o da saúde e segurança não vai à tela do salão nem ao KDS, e a marca seguinte é quem cobra: %s', (tipo, titulo) => {
      const regra = { ligado: true, destinos: ['presidente', 'gerente'], escalaMin: null, escalaPara: [], parametro: null };
      const salva = (x: Record<string, unknown> = {}) => conferirRegras({ regras: [{ tipo, ...regra, ...x }] }) as any;
      const recusa = `"${titulo}" vai só pelo WhatsApp do presidente ou do gerente da loja, sem "se ninguém resolver".`;
      expect(salva()).toEqual([{ tipo, regra }]);
      expect(salva({ destinos: ['presidente'] })).not.toHaveProperty('erro');
      expect(salva({ ligado: false, destinos: [] })).not.toHaveProperty('erro');
      for (const destino of ['tela', 'kds', 'atendimento']) expect(salva({ destinos: ['gerente', destino] }).erro).toBe(recusa);
      expect(salva({ destinos: ['gerente'], escalaMin: 15, escalaPara: ['presidente'] }).erro).toBe(recusa);
      expect(destinosAceitos(tipo)).toEqual(['presidente', 'gerente']);
    },
  );
  it('os dos prazos das pessoas também não, e a gorjeta é só do presidente; os três se desligam', () => {
    const regra = { ligado: true, destinos: ['presidente'], escalaMin: null, escalaPara: [], parametro: null };
    const salva = (tipo: string, x: Record<string, unknown> = {}) => conferirRegras({ regras: [{ tipo, ...regra, ...x }] }) as any;
    for (const tipo of ['prazo_da_equipe', 'prazo_dia_seguro', 'gorjeta_do_mes']) {
      const titulo = TIPOS_DE_AVISO.find((x) => x.tipo === tipo)!.titulo;
      const daGerencia = tipo !== 'gorjeta_do_mes';
      const recusa = `"${titulo}" vai só pelo WhatsApp do presidente${daGerencia ? ' ou do gerente da loja' : ''}, sem "se ninguém resolver".`;
      expect(salva(tipo)).toEqual([{ tipo, regra }]);
      expect(salva(tipo, { ligado: false, destinos: [] })).toEqual([{ tipo, regra: { ...regra, ligado: false, destinos: [] } }]);
      for (const x of [{ destinos: ['tela'] }, { destinos: ['presidente', 'kds'] }, { escalaMin: 15, escalaPara: ['presidente'] }]) expect(salva(tipo, x).erro).toBe(recusa);
      expect(salva(tipo, { destinos: ['presidente', 'gerente'] }).erro).toBe(daGerencia ? undefined : recusa);
    }
    expect([destinosAceitos('prazo_dia_seguro'), destinosAceitos('gorjeta_do_mes')]).toEqual([['presidente', 'gerente'], ['presidente']]);
  });
  it('os das lojas nos aplicativos vão só pelo WhatsApp, sem "se ninguém resolver": preço, foto, horário e a bebida só ao presidente. Os cinco se desligam', () => {
    for (const [tipo, padrao, aceitos] of [
      ['aplicativo_loja_fechada', ['presidente', 'gerente'], ['presidente', 'gerente']], ['aplicativo_produto', ['gerente'], ['presidente', 'gerente']], ['aplicativo_diferenca', ['presidente'], ['presidente']],
      ['aplicativo_contestar', ['presidente'], ['presidente', 'gerente']], ['bebida_pela_internet', ['presidente'], ['presidente']],
    ] as const) {
      const regra = { ligado: true, destinos: [...padrao], escalaMin: null, escalaPara: [], parametro: null };
      const salva = (x: Record<string, unknown> = {}) => conferirRegras({ regras: [{ tipo, ...regra, ...x }] }) as any;
      const t = TIPOS_DE_AVISO.find((x) => x.tipo === tipo)!;
      const recusa = `"${t.titulo}" vai só pelo WhatsApp do presidente${aceitos.length > 1 ? ' ou do gerente da loja' : ''}, sem "se ninguém resolver".`;
      expect([t.padrao.ligado, t.padrao.destinos, destinosAceitos(tipo), ehAvisoObrigatorio(tipo)]).toEqual([true, padrao, aceitos, false]);
      expect(salva()).toEqual([{ tipo, regra }]);
      expect(salva({ ligado: false, destinos: [] })).not.toHaveProperty('erro');
      expect(salva({ destinos: ['gerente'] }).erro).toBe(aceitos.length > 1 ? undefined : recusa);
      for (const x of [{ destinos: ['presidente', 'tela'] }, { destinos: ['kds'] }, { escalaMin: 15, escalaPara: ['presidente'] }]) expect(salva(x).erro).toBe(recusa);
    }
  });
  it('os das avaliações e de quem teve problema vão só pelo WhatsApp, sem "se ninguém resolver": o limite e a semana, só ao presidente. Os cinco se desligam', () => {
    for (const [tipo, padrao, aceitos] of [
      ['avaliacao_nova', ['gerente'], ['presidente', 'gerente']], ['avaliacao_motivo', ['presidente', 'gerente'], ['presidente', 'gerente']], ['cliente_desculpa', ['gerente'], ['presidente', 'gerente']],
      ['desculpa_limite', ['presidente'], ['presidente']], ['avaliacao_semana', ['presidente'], ['presidente']],
    ] as const) {
      const regra = { ligado: true, destinos: [...padrao], escalaMin: null, escalaPara: [], parametro: null };
      const salva = (x: Record<string, unknown> = {}) => conferirRegras({ regras: [{ tipo, ...regra, ...x }] }) as any;
      const t = TIPOS_DE_AVISO.find((x) => x.tipo === tipo)!;
      const recusa = `"${t.titulo}" vai só pelo WhatsApp do presidente${aceitos.length > 1 ? ' ou do gerente da loja' : ''}, sem "se ninguém resolver".`;
      expect([t.padrao.ligado, t.padrao.destinos, destinosAceitos(tipo), ehAvisoObrigatorio(tipo)]).toEqual([true, padrao, aceitos, false]);
      expect(salva()).toEqual([{ tipo, regra }]);
      expect(salva({ ligado: false, destinos: [] })).not.toHaveProperty('erro');
      expect(salva({ destinos: ['gerente'] }).erro).toBe(aceitos.length > 1 ? undefined : recusa);
      for (const x of [{ destinos: ['presidente', 'tela'] }, { destinos: ['kds'] }, { escalaMin: 15, escalaPara: ['presidente'] }]) expect(salva(x).erro).toBe(recusa);
    }
  });
  it('os do pacote do contador têm um destino só: o do mês e o do escritório, o presidente; o da loja, o gerente dela. Os três se desligam', () => {
    for (const [tipo, quem, outro, frase] of [
      ['pacote_do_mes', 'presidente', 'gerente', 'do presidente'], ['pacote_escritorio', 'presidente', 'gerente', 'do presidente'], ['pacote_da_loja', 'gerente', 'presidente', 'do gerente da loja'],
    ] as const) {
      const regra = { ligado: true, destinos: [quem], escalaMin: null, escalaPara: [], parametro: null };
      const salva = (x: Record<string, unknown> = {}) => conferirRegras({ regras: [{ tipo, ...regra, ...x }] }) as any;
      const t = TIPOS_DE_AVISO.find((x) => x.tipo === tipo)!;
      const recusa = `"${t.titulo}" vai só pelo WhatsApp ${frase}, sem "se ninguém resolver".`;
      expect([t.padrao.ligado, t.padrao.destinos, destinosAceitos(tipo), ehAvisoObrigatorio(tipo)]).toEqual([true, [quem], [quem], false]);
      expect(salva()).toEqual([{ tipo, regra }]);
      expect(salva({ ligado: false, destinos: [] })).not.toHaveProperty('erro');
      for (const x of [{ destinos: [outro] }, { destinos: [quem, 'tela'] }, { escalaMin: 15, escalaPara: ['presidente'] }]) expect(salva(x).erro).toBe(recusa);
    }
  });
});

describe('Mister — os avisos: de onde vem a situação e os textos', () => {
  it('o incidente do vigia vira aviso com a loja no texto, e a regra sem tipo não avisa', () => {
    const i = { tenantId: 't', unidadeId: 'u', chave: 'srv:1:impressora:9', evidencia: { impressora: 'Cozinha' } };
    expect(situacaoDoVigia({ ...i, regra: 'impressora_parada' }, 'Loja Centro')).toEqual({
      tenantId: 't',
      unidadeId: 'u',
      tipo: 'impressora',
      chave: 'vigia:impressora_parada:srv:1:impressora:9',
      titulo: 'Loja Centro · impressora Cozinha parada',
      detalhe: 'Confira se ela está ligada, com papel e no cabo ou na rede.',
    });
    // F4.4: o motivo do vigia vai nos dados (é ele que diz se reiniciar a impressão serve); outro valor não entra.
    expect(situacaoDoVigia({ ...i, regra: 'impressora_parada', evidencia: { nome: 'Cozinha', motivo: 'sem_responder' } }, 'Loja Centro')).toMatchObject({ dados: { motivo: 'sem_responder' } });
    expect(situacaoDoVigia({ ...i, regra: 'impressora_parada', evidencia: { nome: 'Cozinha', motivo: 'aviso' } }, 'Loja Centro')).toMatchObject({ dados: { motivo: 'aviso' } });
    expect(situacaoDoVigia({ ...i, regra: 'impressora_parada', evidencia: { motivo: 'qualquer' } }, 'Loja Centro')).not.toHaveProperty('dados');
    expect(situacaoDoVigia({ ...i, regra: 'servidor_sem_sinal', chave: 'srv:1' }, 'Loja Centro')).toMatchObject({ tipo: 'servidor_sem_sinal', titulo: 'Loja Centro · servidor sem sinal' });
    expect(situacaoDoVigia({ ...i, regra: 'disco_baixo', chave: 'srv:1' }, 'Loja Centro')).toMatchObject({ tipo: 'servidor_tecnico', titulo: 'Loja Centro · o disco do servidor está quase cheio' });
    expect(situacaoDoVigia({ ...i, regra: 'regra_nova' }, 'Loja Centro')).toBeNull();
  });
  it('o caixa: em horas até 2 dias, depois em dias; com quem abriu', () => {
    expect(situacaoDoCaixa({ tenantId: 't', unidadeId: 'u', id: 'c1', horas: 30, abertoPor: 'Carlos', origem: 'pdv' }, 'Loja Centro')).toMatchObject({
      tipo: 'caixa_24h',
      chave: 'caixa:c1',
      titulo: 'Loja Centro · caixa do balcão aberto há 30 horas (aberto por Carlos)',
    });
    expect(situacaoDoCaixa({ tenantId: 't', unidadeId: null, id: 'c2', horas: 2400, abertoPor: null, origem: 'delivery' }, 'Burger').titulo).toBe('Burger · caixa do delivery aberto há 100 dias');
  });
  it('a chave de IA: só as situações que param a IA viram aviso', () => {
    expect(situacaoDaChave({ tenantId: 't', situacao: 'sem_credito' })).toMatchObject({ tipo: 'chave_ia', chave: 'chave_ia', titulo: 'A IA do Mister parou: a chave de IA está sem crédito' });
    expect(situacaoDaChave({ tenantId: 't', situacao: 'ok' })).toBeNull();
  });
  it('o texto do aviso e o do desfecho', () => {
    expect(textoDoAviso({ titulo: 'Loja Centro · servidor sem sinal', detalhe: 'Confira o computador.' })).toBe('⚠️ Loja Centro · servidor sem sinal.\n\nConfira o computador.');
    expect(textoDoDesfecho({ titulo: 'Loja Centro · servidor sem sinal' }, 9)).toBe('✅ Resolvido: Loja Centro · servidor sem sinal. Durou 9 min.');
    expect(textoDoDesfecho({ titulo: 'X' }, 135)).toBe('✅ Resolvido: X. Durou 2 h 15 min.');
  });
  it('o "se ninguém resolver" sai uma vez, depois do tempo, e só com alguém para avisar', () => {
    const r = regraQueVale('impressora', null); // 5 min → gerente
    const aberto = new Date('2026-11-14T20:00:00Z');
    expect(deveEscalar({ abertoEm: aberto, escaladoEm: null }, r, aberto.getTime() + 4 * 60_000)).toBe(false);
    expect(deveEscalar({ abertoEm: aberto, escaladoEm: null }, r, aberto.getTime() + 5 * 60_000)).toBe(true);
    expect(deveEscalar({ abertoEm: aberto, escaladoEm: new Date() }, r, aberto.getTime() + 60 * 60_000)).toBe(false);
    expect(deveEscalar({ abertoEm: aberto, escaladoEm: null }, regraQueVale('caixa_24h', null), aberto.getTime() + 999 * 60_000)).toBe(false);
  });
  it('a janela de 24 horas do WhatsApp', () => {
    const agora = Date.parse('2026-11-14T20:00:00Z');
    expect(dentroDaJanelaDoWhatsapp(new Date(agora - 23 * 3_600_000), agora)).toBe(true);
    expect(dentroDaJanelaDoWhatsapp(new Date(agora - 24 * 3_600_000), agora)).toBe(false);
    expect(dentroDaJanelaDoWhatsapp(null, agora)).toBe(false);
  });
});

describe('Mister — o boleto perto de vencer (M3a parte 4)', () => {
  const b = (dias: number, o: Partial<Parameters<typeof situacaoDoBoleto>[0]> = {}) =>
    situacaoDoBoleto({
      tenantId: 't',
      unidadeId: null,
      tituloId: 'tit',
      documentoId: 'doc',
      beneficiario: 'Distribuidora Sabor',
      valorCentavos: 128490,
      vencimento: '2026-11-25',
      linhaDigitavel: '00191.23454 67890.123457 67890.123457 7 16410000128490',
      dias,
      ...o,
    });
  it('o dia do aviso vira às 9h da loja (antes, ainda é o dia anterior)', () => {
    expect(diaDoAvisoDoBoleto(new Date('2026-11-22T11:59:00Z'))).toBe('2026-11-21'); // 8h59 em Brasília
    expect(diaDoAvisoDoBoleto(new Date('2026-11-22T12:00:00Z'))).toBe('2026-11-22'); // 9h00
    expect(diaDoAvisoDoBoleto(new Date('2026-11-23T02:30:00Z'))).toBe('2026-11-22'); // 23h30 do dia 22 em Brasília (na nuvem, já é 23 em UTC)
    expect(diaDoAvisoDoBoleto(new Date('2026-11-23T10:00:00Z'))).toBe('2026-11-22'); // 7h do dia 23: ainda o 22
  });
  it('o título, a linha e os marcos (antes, no dia, venceu); a chave é a da conta', () => {
    expect(b(3)).toMatchObject({ chave: 'boleto:tit', titulo: 'Boleto vence em 3 dias (25/11) · Distribuidora Sabor · R$ 1.284,90', dados: { marco: 'antes', documentoId: 'doc' } });
    expect(b(1).titulo).toContain('vence amanhã (25/11)');
    expect(b(0)).toMatchObject({ titulo: expect.stringContaining('vence hoje (25/11)'), dados: { marco: 'dia' } });
    expect(b(-1)).toMatchObject({ titulo: expect.stringContaining('venceu em 25/11 e não foi marcado como pago'), dados: { marco: 'vencido' } });
    expect(b(2).detalhe).toContain('Linha digitável: 00191.23454 67890.123457 67890.123457 7 16410000128490');
    expect(b(2, { linhaDigitavel: null, beneficiario: null }).detalhe).toContain('entrou sem a linha digitável');
    expect(b(2, { beneficiario: null }).titulo).toBe('Boleto vence em 2 dias (25/11) · boleto · R$ 1.284,90');
  });
  it('a antecedência da empresa e o vencido até 30 dias', () => {
    expect(ANTECEDENCIAS_DO_BOLETO).toEqual([3, 1, 0]);
    expect([4, 3, 1, 0].map((d) => boletoNoPrazoDoAviso(d, 3))).toEqual([false, true, true, true]);
    expect([2, 1, 0].map((d) => boletoNoPrazoDoAviso(d, 1))).toEqual([false, true, true]);
    expect([1, 0, -1].map((d) => boletoNoPrazoDoAviso(d, 0))).toEqual([false, true, true]);
    expect([-30, -31].map((d) => boletoNoPrazoDoAviso(d, 3))).toEqual([true, false]);
    expect(boletoNoPrazoDoAviso(3, null)).toBe(true);
  });
  it('o botão "Já paguei" leva o documento; sem documento, nenhum', () => {
    expect(botoesDoAvisoDoBoleto('d1')).toEqual([
      { id: 'doc:pago:d1', titulo: 'Já paguei' },
      { id: 'doc:pdf:d1', titulo: 'Ver o PDF' },
    ]);
    expect(botoesDoAvisoDoBoleto(undefined)).toEqual([]);
  });
  it('a regra: a antecedência salva vale; fora da lista, o padrão; a conferência recusa o que não é 3, 1 ou 0', () => {
    expect(regraQueVale('boleto_vencendo', { ligado: true, destinos: ['presidente'], escalaMin: null, escalaPara: [], parametro: 0 }).parametro).toBe(0);
    expect(regraQueVale('boleto_vencendo', { ligado: true, destinos: ['presidente'], escalaMin: null, escalaPara: [], parametro: 7 }).parametro).toBe(3);
    expect(regraQueVale('boleto_vencendo', { ligado: true, destinos: ['presidente'], escalaMin: null, escalaPara: [], parametro: null }).parametro).toBe(3);
    const base = { tipo: 'boleto_vencendo', ligado: true, destinos: ['presidente'], escalaMin: null, escalaPara: [] };
    expect(conferirRegras({ regras: [{ ...base, parametro: 1 }] })).toEqual([{ tipo: 'boleto_vencendo', regra: { ligado: true, destinos: ['presidente'], escalaMin: null, escalaPara: [], parametro: 1 } }]);
    for (const p of [2, null, undefined, '', 'tres'])
      expect(conferirRegras({ regras: [{ ...base, parametro: p }] })).toEqual({ erro: expect.stringContaining('quando avisar do boleto') });
  });
});

describe('Mister — os avisos, parte 2: fiscal', () => {
  const agora = new Date('2026-11-14T15:00:00Z');
  const em = (dias: number, horas = 1) => new Date(agora.getTime() + dias * 86_400_000 + horas * 3_600_000);

  it('os nove avisos da tabela aprovada já funcionam (o pedido parado entrou por último, desligado)', () => {
    expect(TIPOS_DE_AVISO.filter((t) => !t.jaFunciona).map((t) => t.tipo)).toEqual([]);
    expect(TIPOS_DE_AVISO.find((t) => t.tipo === 'pedido_parado')!.padrao.ligado).toBe(false);
  });

  it('o marco do certificado nas bordas: 60, 30, 15, 7 e 1 dia, e vencido abaixo de zero', () => {
    expect(MARCOS_DO_CERTIFICADO).toEqual([60, 30, 15, 7, 1]);
    const casos: [number, string | null][] = [
      [61, null],
      [60, '60'],
      [31, '60'],
      [30, '30'],
      [16, '30'],
      [15, '15'],
      [8, '15'],
      [7, '7'],
      [2, '7'],
      [1, '1'],
      [0, '1'],
      [-1, 'vencido'],
      [-400, 'vencido'],
    ];
    for (const [dias, marco] of casos) expect([dias, marcoDoCertificado(dias)]).toEqual([dias, marco]);
    expect(marcoDoCertificado(NaN)).toBeNull();
  });

  it('a conta dos dias é a MESMA da tela do certificado (`diasParaVencer`, V74): o marco sai dela, inclusive nas meias horas', () => {
    for (const [d, h] of [[61, -1], [60, 23], [30, 0.5], [7, 23.5], [1, 0], [0, 0.1], [0, -0.1], [-2, 0]] as [number, number][]) {
      const validoAte = em(d, h);
      const s = situacaoDoCertificadoDaLoja({ tenantId: 't', unidadeId: null, credencialId: 'c', validoAte }, 'Burger', agora);
      const daTela = diasParaVencer(validoAte, agora);
      expect([d, h, s?.dados?.marco ?? null]).toEqual([d, h, marcoDoCertificado(daTela)]);
      if (s) expect(s.dados?.dias).toBe(daTela);
    }
  });

  it('o certificado: título com a data (não muda todo dia), os dias no detalhe, o caminho do guia, e vencido', () => {
    const s = situacaoDoCertificadoDaLoja({ tenantId: 't', unidadeId: 'u', credencialId: 'c1', validoAte: em(10) }, 'Loja Centro', agora)!;
    expect(s).toMatchObject({ tipo: 'certificado', chave: 'certificado:c1', titulo: 'Loja Centro · certificado digital da nota vence em 24/11', dados: { marco: '15', dias: 10, venceEm: '24/11' } });
    expect(s.detalhe).toBe('Faltam 10 dias. Sem certificado válido, nenhuma nota fiscal sai, nem em contingência. Renove com a certificadora e envie o novo em Financeiro › Configuração, em "Certificado A1 (.pfx)".');
    expect(situacaoDoCertificadoDaLoja({ tenantId: 't', unidadeId: 'u', credencialId: 'c1', validoAte: em(9) }, 'Loja Centro', agora)!.titulo).toBe(s.titulo.replace('24/11', '23/11'));
    expect(situacaoDoCertificadoDaLoja({ tenantId: 't', unidadeId: 'u', credencialId: 'c1', validoAte: em(1) }, 'L', agora)!.detalhe).toMatch(/^Vence amanhã\./);
    expect(situacaoDoCertificadoDaLoja({ tenantId: 't', unidadeId: 'u', credencialId: 'c1', validoAte: em(0) }, 'L', agora)!.detalhe).toMatch(/^Vence hoje\./);
    const vencido = situacaoDoCertificadoDaLoja({ tenantId: 't', unidadeId: 'u', credencialId: 'c1', validoAte: em(-3) }, 'L', agora)!;
    expect(vencido).toMatchObject({ titulo: 'L · certificado digital da nota venceu em 11/11', dados: { marco: 'vencido' } });
    expect(vencido.detalhe).toMatch(/^Nenhuma nota fiscal sai, nem em contingência, até o certificado novo\./);
    expect(situacaoDoCertificadoDaLoja({ tenantId: 't', unidadeId: 'u', credencialId: 'c1', validoAte: em(90) }, 'L', agora)).toBeNull();
  });

  it('o certificado da busca das notas de compra (mig 612): avisa também com a emissão desligada, a mesma chave e o mesmo título', () => {
    const c = { tenantId: 't', unidadeId: 'u', credencialId: 'c1', validoAte: em(10) };
    const soEmissao = situacaoDoCertificadoDaLoja(c, 'Loja Centro', agora)!;
    const soNotas = situacaoDoCertificadoDaLoja(c, 'Loja Centro', agora, { emite: false, buscaNotas: true })!;
    expect(soNotas).toMatchObject({ tipo: 'certificado', chave: soEmissao.chave, titulo: soEmissao.titulo, dados: soEmissao.dados });
    expect(soNotas.detalhe).toBe('Faltam 10 dias. Sem certificado válido, o Regem não busca as notas de compra na SEFAZ nem responde a elas. Renove com a certificadora e envie o novo em Financeiro › Configuração, em "Certificado A1 (.pfx)".');
    const as2 = situacaoDoCertificadoDaLoja(c, 'Loja Centro', agora, { emite: true, buscaNotas: true })!;
    expect(as2.detalhe).toMatch(/^Faltam 10 dias\. Sem certificado válido, nenhuma nota fiscal sai, nem em contingência, e o Regem não busca as notas de compra na SEFAZ\. /);
    const vencido = situacaoDoCertificadoDaLoja({ ...c, validoAte: em(-3) }, 'L', agora, { emite: false, buscaNotas: true })!;
    expect(vencido.detalhe).toMatch(/^O Regem não busca as notas de compra na SEFAZ nem responde a elas até o certificado novo\./);
    // Sem a emissão e sem a busca, nenhum aviso (a consulta já filtra; a regra também).
    expect(situacaoDoCertificadoDaLoja(c, 'L', agora, { emite: false, buscaNotas: false })).toBeNull();
  });

  it('a nota sem resposta: número, série, as tentativas e o caminho do guia com o botão', () => {
    const s = situacaoDaNotaSemResposta({ tenantId: 't', unidadeId: 'u', id: 'n1', numero: 77, serie: 2, tentativas: 12, emitidaEm: new Date('2026-11-13T23:10:00Z') }, 'Loja Centro');
    expect(s).toEqual({
      tenantId: 't',
      unidadeId: 'u',
      tipo: 'nota_sem_resposta',
      chave: 'nota:n1',
      titulo: 'Loja Centro · nota fiscal nº 77 (série 2) sem resposta da SEFAZ',
      detalhe: 'Emitida em 13/11 às 20:10; o Regem consultou 12 vezes e parou. Consulte de novo em Financeiro › Notas fiscais, em "Consultar na SEFAZ"; se continuar sem resposta, fale com o suporte.',
      dados: { numero: 77, serie: 2, tentativas: 12 },
    });
    expect(situacaoDaNotaSemResposta({ tenantId: 't', unidadeId: null, id: 'n2', numero: 1, serie: 1, tentativas: 12, emitidaEm: null }, 'L').detalhe).toMatch(/^O Regem consultou 12 vezes/);
  });

  it('o lembrete: só quando o marco do aviso aberto mudou', () => {
    expect(textoDoLembrete({ titulo: 'L · certificado digital da nota vence em 24/11', detalhe: 'Faltam 7 dias.' })).toBe('🔔 Lembrete: L · certificado digital da nota vence em 24/11.\n\nFaltam 7 dias.');
    expect(mudouDeMarco({ marco: '7', marcoAnterior: '15' })).toBe(true);
    expect(mudouDeMarco({ marco: 'vencido', marcoAnterior: '1' })).toBe(true);
    expect(mudouDeMarco({ marco: '7', marcoAnterior: '7' })).toBe(false);
    // Aviso sem marco (os outros tipos) nunca lembra.
    expect(mudouDeMarco({ horas: 30 })).toBe(false);
    expect(mudouDeMarco(null)).toBe(false);
  });
});

describe('Mister — os avisos, parte 2: o canal desconectado', () => {
  const agora = new Date('2026-11-14T15:00:00Z');
  const ha = (ms: number) => new Date(agora.getTime() - ms);
  const base = { tenantId: 't', unidadeId: 'u', integracaoId: 'ig1' };

  it('o iFood sem responder: só depois do MESMO tempo em que a telemetria trata como erro (antes é falha passageira)', () => {
    expect(POLLER_ERRO_APOS_MS).toBe(5 * 60_000);
    expect(situacaoDoIfoodSemResposta({ ...base, desde: ha(POLLER_ERRO_APOS_MS - 1000), motivo: 'sem_resposta' }, 'Loja Centro', agora)).toBeNull();
    const s = situacaoDoIfoodSemResposta({ ...base, desde: ha(POLLER_ERRO_APOS_MS), motivo: 'sem_resposta' }, 'Loja Centro', agora)!;
    expect(s).toMatchObject({
      tipo: 'canal_desconectado',
      chave: 'canal:ifood:ig1',
      titulo: 'Loja Centro · pedidos do iFood sem chegar ao Regem desde 14/11 às 11:55',
      dados: { canal: 'ifood', minutos: 5, motivo: 'sem_resposta' },
    });
    expect(s.detalhe).toBe(
      'Há 5 min o iFood não responde. Enquanto isso, aceite os pedidos pelo Gestor de Pedidos do iFood. Se continuar, confira a ligação em Delivery › Configurações, em "Integrações" ou fale com o suporte.',
    );
    // Data inválida não vira aviso.
    expect(situacaoDoIfoodSemResposta({ ...base, desde: new Date('x'), motivo: null }, 'L', agora)).toBeNull();
  });

  it('o motivo em português, e o tempo em horas quando passa de uma', () => {
    const motivo = (m: string | null) => situacaoDoIfoodSemResposta({ ...base, desde: ha(95 * 60_000), motivo: m }, 'L', agora)!.detalhe;
    expect(motivo('sem_token')).toMatch(/^Há 1 h 35 min o iFood não liberou o acesso do Regem\./);
    expect(motivo('http_401')).toContain('o iFood recusou o acesso do Regem');
    expect(motivo('http_403')).toContain('o iFood recusou o acesso do Regem');
    expect(motivo('http_500')).toContain('o iFood respondeu com erro');
    expect(motivo(null)).toContain('o iFood respondeu com erro');
  });

  it('a 99 sem login: só com código de recusa (o -1 é rede, não recusa), com o botão do guia', () => {
    expect(situacaoDa99SemLogin({ ...base, errno: -1 }, 'L')).toBeNull();
    expect(situacaoDa99SemLogin({ ...base, errno: 0 }, 'L')).toBeNull();
    expect(situacaoDa99SemLogin({ ...base, errno: NaN }, 'L')).toBeNull();
    const s = situacaoDa99SemLogin({ ...base, errno: 10101 }, 'Loja Centro')!;
    expect(s).toMatchObject({ tipo: 'canal_desconectado', chave: 'canal:99:ig1', titulo: 'Loja Centro · a 99 recusou o login do Regem', dados: { canal: '99', errno: 10101 } });
    expect(s.detalhe).toBe(
      'Sem o login, o Regem não confirma os pedidos da 99 nem avisa a saída para entrega (código 10101). Conecte de novo em Delivery › Configurações, em "Integrações", no botão "Conectar com 99Food".',
    );
    // O botão citado é um dos que o guia confere contra a tela.
    expect(GUIA_DE_USO.find((x) => x.id === 'ligar-ifood-99')!.botoes).toEqual(expect.arrayContaining(['Integrações', 'Conectar com 99Food']));
  });

  it('o chat do iFood sem resposta: um aviso por loja, o motivo no título (sem hora nem contagem) e o que fazer no detalhe', () => {
    const base = { tenantId: 't1', unidadeId: 'u1', ponte: 'Servidor com ponte', maquina: 'DESKTOP-SERVIDOR', pedidos: 1 };
    const semLogin = situacaoDoChatSemResposta({ ...base, motivo: 'sem_login' }, 'Loja Centro');
    expect(semLogin).toMatchObject({
      tenantId: 't1',
      unidadeId: 'u1',
      tipo: 'canal_desconectado',
      chave: 'chat:ifood:u1',
      titulo: 'Loja Centro · chat do iFood sem resposta: a ponte do chat "Servidor com ponte" está sem login no iFood',
      dados: { canal: 'ifood', chat: true, motivo: 'sem_login', pedidos: 1 },
    });
    expect(semLogin.detalhe).toBe(
      'No computador da ponte (DESKTOP-SERVIDOR), clique com o botão direito no ícone "Regem · Ponte do chat", perto do relógio, depois em "Abrir o Gestor do iFood", ' +
        'e entre com o login da loja nessa janela (o login feito em outro navegador não vale). Se a janela estiver em branco, não é o login: no mesmo ícone, ' +
        'clique em "Sair da ponte" e abra de novo o "Regem Ponte do chat" pelo atalho da Área de trabalho. Até lá, responda os clientes pelo Gestor de Pedidos do iFood. ' +
        'Há 1 pedido do iFood em andamento.',
    );
    // a página que não abriu (ERR-2103): nada de mandar entrar com o login
    const semPagina = situacaoDoChatSemResposta({ ...base, motivo: 'pagina_nao_abriu' }, 'Loja Centro');
    expect(semPagina).toMatchObject({
      chave: 'chat:ifood:u1',
      titulo: 'Loja Centro · chat do iFood sem resposta: a página do iFood não abriu na ponte do chat "Servidor com ponte"',
      dados: { motivo: 'pagina_nao_abriu' },
    });
    expect(semPagina.detalhe).toBe(
      'Não é o login: a ponte tenta abrir a página de novo sozinha, sem parar. Se demorar, no computador da ponte (DESKTOP-SERVIDOR), ' +
        'clique com o botão direito no ícone "Regem · Ponte do chat", perto do relógio, depois em "Sair da ponte" e abra de novo o "Regem Ponte do chat" pelo atalho da Área de trabalho. ' +
        'Até lá, responda os clientes pelo Gestor de Pedidos do iFood. Há 1 pedido do iFood em andamento.',
    );
    const semSinal = situacaoDoChatSemResposta({ ...base, unidadeId: null, maquina: null, ponte: '', motivo: 'sem_sinal', pedidos: 0 }, 'Burger do Zé');
    // a ponte sem loja atende a empresa inteira: a chave é a da empresa; sem nome nem máquina, o texto não deixa buraco
    expect(semSinal).toMatchObject({ unidadeId: null, chave: 'chat:ifood:empresa', titulo: 'Burger do Zé · chat do iFood sem resposta: a ponte do chat parou de dar sinal' });
    expect(semSinal.detalhe).toBe(
      'O computador da ponte está desligado, sem internet ou com o programa fechado. Ligue o computador e abra o "Regem Ponte do chat" pelo atalho da Área de trabalho. ' +
        'Até lá, responda os clientes pelo Gestor de Pedidos do iFood.',
    );
    // o título não muda enquanto dura (o desfecho o repete): nem hora, nem número
    expect(semLogin.titulo).not.toMatch(/\d/);
    expect(situacaoDoChatSemResposta({ ...base, motivo: 'sem_login', pedidos: 9 }, 'Loja Centro').titulo).toBe(semLogin.titulo);
  });

  it('os nomes que o aviso do chat cita existem no programa da ponte e no instalador (V65)', () => {
    const raiz = join(__dirname, '..', '..', '..', '..');
    const ponte = readFileSync(join(raiz, 'ponte-chat', 'src', 'main.js'), 'utf8');
    expect(ponte).toContain(`{ label: '${PONTE_MENU_ABRIR_IFOOD}', click: () => abrirGestor() }`);
    expect(ponte).toContain(`{ label: '${PONTE_MENU_ABRIR_99}', click: () => abrir99()`);
    expect(ponte).toContain(`{ label: '${PONTE_MENU_SAIR}', click: () => sair() }`);
    expect(ponte).toContain(`bandeja.setToolTip(\`${PONTE_ICONE}\\n`);
    // o clique comum abre a janela do estado: o menu com estes itens é o do botão direito
    expect(ponte).toContain("bandeja.on('click', () => abrirEstado());");
    expect(ponte).toContain('bandeja.setContextMenu(');
    const instalador = readFileSync(join(raiz, 'backend', 'edge', 'regem-edge.iss'), 'utf8');
    expect(instalador).toContain(`Name: "{commondesktop}\\${PONTE_ATALHO}"`);
    // e a descrição do tipo, na tela Mister › Avisos, fala do chat
    const descricao = TIPOS_DE_AVISO.find((t) => t.tipo === 'canal_desconectado')?.descricao;
    expect(descricao).toContain('o chat do iFood ficou sem ninguém respondendo');
    expect(descricao).toContain('as mensagens do Regem pararam de sair pelo chat do iFood ou da 99');
    // … e do canal pausado que continua recebendo pedidos (ERR-1939)
    expect(descricao).toContain('um canal pausado continua recebendo pedidos');
  });

  // ERR-1942 (24/12/2026): a ponte ligada e logada, e nada do que o Regem manda sai — 15 noites sem ninguém saber.
  const MUDO: ChatMudo = {
    tenantId: 't1',
    unidadeId: 'u1',
    canal: 'ifood',
    falhas: 32,
    desde: new Date('2026-12-09T22:41:00Z'), // 19:41 em Brasília
    erro: 'o resumo do pedido não abriu',
    empresa: 'Burger do Zé',
    loja: 'Loja Centro',
    ponte: 'Servidor com ponte',
    maquina: 'DESKTOP-SERVIDOR',
    versao: '0.8.0',
    lojaAvisada: false,
  };

  it('o chat que parou de ENVIAR, para a loja: o que está acontecendo no título (sem hora nem contagem) e o que fazer no detalhe', () => {
    const s = situacaoDoChatMudo(MUDO);
    expect(s).toEqual({
      tenantId: 't1',
      unidadeId: 'u1',
      tipo: 'canal_desconectado',
      chave: 'chat-mudo:ifood:u1',
      titulo: 'Loja Centro · chat do iFood parou de enviar as mensagens do Regem',
      detalhe:
        'Responda os clientes pelo Gestor de Pedidos do iFood: o que o robô e os avisos automáticos escrevem não sai, e as conversas sem resposta entram em Atendimento. ' +
        'Volta sozinho quando uma mensagem sair. O suporte da DMS também recebeu este aviso.',
      dados: { canal: 'ifood', chat: true, motivo: 'mudo', falhas: 32 },
    });
    // o título não muda enquanto dura, e o porquê técnico não vai à loja
    expect(s.titulo).not.toMatch(/\d/);
    expect(situacaoDoChatMudo({ ...MUDO, falhas: 570, desde: new Date(), erro: null }).titulo).toBe(s.titulo);
    expect(JSON.stringify(s)).not.toContain('o resumo do pedido não abriu');
    expect(situacaoDoChatMudo({ ...MUDO, unidadeId: null, loja: 'Burger do Zé' })).toMatchObject({ unidadeId: null, chave: 'chat-mudo:ifood:empresa' });
  });

  it('na 99 com uma janela aberta na frente do chat, a loja mesma resolve: qual janela, em que PC e por onde fechar', () => {
    const comTitulo = situacaoDoChatMudo({ ...MUDO, canal: '99food', erro: 'há uma caixa da 99 aberta na frente do botão do chat: "Como foi a sua semana?" [Enviar | Fechar]' });
    expect(comTitulo.titulo).toBe('Loja Centro · chat da 99 parou de enviar as mensagens do Regem');
    expect(comTitulo.detalhe).toBe(
      'Há uma janela da 99 aberta na frente do chat ("Como foi a sua semana?"): no computador da ponte (DESKTOP-SERVIDOR), clique com o botão direito no ícone "Regem · Ponte do chat", perto do relógio, ' +
        'depois em "Abrir a 99 (conta principal)", e feche essa janela. Até lá, responda os clientes pelo portal da 99: o que o robô e os avisos automáticos escrevem não sai, ' +
        'e as conversas sem resposta entram em Atendimento. Volta sozinho quando uma mensagem sair. O suporte da DMS também recebeu este aviso.',
    );
    // a ponte antiga (0.8.0) só diz que há algo na frente; sem o nome do PC, o texto não deixa buraco
    const semTitulo = situacaoDoChatMudo({ ...MUDO, canal: '99food', maquina: null, erro: 'há algo na frente do botão do chat (div.modal)' });
    expect(semTitulo.detalhe).toMatch(/^Há uma janela da 99 aberta na frente do chat: no computador da ponte, clique com o botão direito no ícone/);
    // outro motivo na 99: nada de mandar fechar janela
    expect(situacaoDoChatMudo({ ...MUDO, canal: '99food', erro: 'a ponte não confirmou o envio' }).detalhe).toMatch(/^Responda os clientes pelo portal da 99:/);
    // e no iFood a janela da 99 não existe
    expect(situacaoDoChatMudo({ ...MUDO, erro: 'há algo na frente do botão do chat (div.modal)' }).detalhe).toMatch(/^Responda os clientes pelo Gestor de Pedidos do iFood:/);
  });

  it('para a DMS: o título diz tudo (canal, desde quando, o motivo da ponte e a versão), sem o separador da lista do console', () => {
    const s = situacaoDoChatQueNaoEnvia(MUDO);
    expect(s).toMatchObject({
      tenantId: 't1',
      unidadeId: 'u1',
      tipo: 'chat_nao_envia',
      chave: 'chat-mudo:ifood:u1',
      titulo: 'Chat do iFood sem enviar desde 09/12 às 19:41: o resumo do pedido não abriu (ponte 0.8.0)',
      dados: { canal: 'ifood', empresa: 'Burger do Zé', loja: 'Loja Centro', falhas: 32, versao: '0.8.0', motivo: 'o resumo do pedido não abriu' },
    });
    expect(s.detalhe).toBe(
      '32 mensagens do Regem não saíram desde a última que saiu, pelo PC da ponte "Servidor com ponte". Confira se a tela do Gestor de Pedidos mudou ' +
        '(o programa é a pasta ponte-chat do Regem) ou se há algo aberto na frente. Os clientes estão sendo passados para a equipe da loja.',
    );
    // o motivo com o separador, e comprido demais: curto e sem " · "
    const longo = situacaoDoChatQueNaoEnvia({ ...MUDO, canal: '99food', erro: `há uma caixa da 99 aberta na frente do botão do chat: "Aviso · novidade" [${'botão | '.repeat(40)}]` });
    expect(longo.titulo).not.toContain(' · ');
    expect(longo.titulo).toContain('"Aviso, novidade"');
    expect(longo.titulo.length).toBeLessThan(200);
    expect(longo.detalhe).toContain('Confira se a tela do portal da 99 mudou');
    // sem motivo nenhum: a ponte nem pegou a fila; sem ponte nem versão, o texto não deixa buraco
    const semPegar = situacaoDoChatQueNaoEnvia({ ...MUDO, erro: null, versao: null, ponte: '' });
    expect(semPegar.titulo).toBe('Chat do iFood sem enviar desde 09/12 às 19:41: a ponte está ligada e logada, mas não pega a fila');
    expect(semPegar.detalhe).toMatch(/^32 mensagens do Regem não saíram desde a última que saiu\. Confira/);
  });

  it('o e-mail à Diretoria: a empresa e a loja no assunto, um para todos os que abriram, o texto escapado e o link do console', () => {
    const link = 'https://app.exemplo.com/distribuicao';
    const um = emailDoChatQueNaoEnvia([situacaoDoChatQueNaoEnvia({ ...MUDO, empresa: 'Zé & Filhos <Burger>' })], link);
    expect(um.assunto).toBe('Regem: o chat do iFood parou de enviar em Zé & Filhos <Burger> (Loja Centro)');
    expect(um.html).toContain('<strong>Zé &amp; Filhos &lt;Burger&gt; (Loja Centro)</strong>');
    expect(um.html).not.toContain('<Burger>');
    expect(um.html).toContain(`<a href="${link}">Abrir o console</a>`);
    expect(um.texto).toContain('Chat do iFood sem enviar desde 09/12 às 19:41: o resumo do pedido não abriu (ponte 0.8.0)');
    expect(um.texto).toContain(`Abrir o console: ${link}`);
    // a loja com o nome da empresa não repete; sem nome nenhum, não deixa buraco
    expect(emailDoChatQueNaoEnvia([situacaoDoChatQueNaoEnvia({ ...MUDO, loja: 'Burger do Zé' })], link).assunto).toBe('Regem: o chat do iFood parou de enviar em Burger do Zé');
    expect(emailDoChatQueNaoEnvia([situacaoDoChatQueNaoEnvia({ ...MUDO, empresa: '', loja: '' })], link).assunto).toBe('Regem: o chat do iFood parou de enviar em empresa sem nome');
    // vários na mesma volta: um e-mail, com todos
    const dois = emailDoChatQueNaoEnvia([situacaoDoChatQueNaoEnvia(MUDO), situacaoDoChatQueNaoEnvia({ ...MUDO, canal: '99food', empresa: 'Pizzaria da Bia', loja: 'Matriz' })], link);
    expect(dois.assunto).toBe('Regem: 2 chats de iFood e 99 pararam de enviar');
    for (const onde of ['Burger do Zé (Loja Centro)', 'Pizzaria da Bia (Matriz)']) {
      expect(dois.html).toContain(`<strong>${onde}</strong>`);
      expect(dois.texto).toContain(`• ${onde}`);
    }
  });
});

describe('Mister — o pedido parado', () => {
  const pedido = { id: 'p1', tenantId: 't', unidadeId: 'u', canal: 'ifood', numero: 284, displayId: '4821', parametro: 20 };

  it('as três etapas, com o pedido citado como no quadro do Delivery e um aviso por pedido e etapa', () => {
    expect(situacaoDoPedidoParado({ ...pedido, status: 'novo' }, 'Loja Centro')).toEqual({
      tenantId: 't',
      unidadeId: 'u',
      tipo: 'pedido_parado',
      chave: 'pedido:p1:novo',
      titulo: 'Loja Centro · pedido #284 · iFood 4821 sem aceite há mais de 20 min',
      detalhe: 'Aceite ou recuse em Delivery › Painel, em "AVANÇAR".',
      dados: { pedidoId: 'p1', etapa: 'novo', parametro: 20 },
    });
    expect(situacaoDoPedidoParado({ ...pedido, status: 'confirmado' }, 'Loja Centro')).toMatchObject({
      chave: 'pedido:p1:confirmado',
      titulo: 'Loja Centro · pedido #284 · iFood 4821 aceito há mais de 20 min e ainda consta em produção',
      detalhe: expect.stringMatching(/^Se já saiu, atualize em .*"AVANÇAR"\. Se não saiu, confira na cozinha\.$/),
    });
    expect(situacaoDoPedidoParado({ ...pedido, status: 'pronto', parametro: 30 }, 'Loja Centro')).toMatchObject({
      chave: 'pedido:p1:pronto',
      titulo: 'Loja Centro · pedido #284 · iFood 4821 pronto há mais de 30 min sem sair para a entrega',
      detalhe: 'Confira o entregador e despache em Delivery › Painel, em "Despachar".',
    });
    // O pedido do nosso cardápio, sem número do canal.
    expect(situacaoDoPedidoParado({ ...pedido, canal: 'cardapio', displayId: null, status: 'novo' }, 'L').titulo).toBe('L · pedido #284 · Cardápio sem aceite há mais de 20 min');
    // Os botões citados são dos que o guia confere contra a tela.
    expect(GUIA_DE_USO.find((x) => x.id === 'aceitar-avancar')!.botoes).toEqual(expect.arrayContaining(['AVANÇAR', 'Despachar']));
  });
});

describe('os avisos SÓ DA DISTRIBUIÇÃO (decisão 4 do protótipo Sentinela e Mentor)', () => {
  it('o segredo tirado vai só ao suporte da DMS, com a regra fixa, e não é um tipo que a loja configura', () => {
    expect(TIPOS_DA_DISTRIBUICAO).toEqual(['segredo_na_resposta', 'relatorio_nao_saiu', 'enxurrada_de_avisos', 'chat_nao_envia']);
    expect(AVISOS_DA_DISTRIBUICAO.enxurrada_de_avisos.destinos).toEqual(['dms']);
    // ERR-1942: o chat que parou de enviar — o porquê técnico vai só à DMS (a loja recebe o dela, com o que fazer)
    expect(AVISOS_DA_DISTRIBUICAO.chat_nao_envia).toEqual({ ligado: true, destinos: ['dms'], escalaMin: null, escalaPara: [], parametro: null });
    expect(TIPOS_DE_AVISO.map((t) => t.tipo)).not.toContain('chat_nao_envia');
    expect(AVISOS_DA_DISTRIBUICAO.segredo_na_resposta).toEqual({ ligado: true, destinos: ['dms'], escalaMin: null, escalaPara: [], parametro: null });
    expect(TIPOS_DE_AVISO.map((t) => t.tipo)).not.toContain('segredo_na_resposta');
    expect(ehAvisoDaDistribuicao('segredo_na_resposta')).toBe(true);
    expect(ehAvisoDaDistribuicao('impressora')).toBe(false);
    expect(SEGREDO_ABERTO_H).toBe(24);
  });
  it('o aviso diz a hora e as consultas — nunca o segredo; um por pergunta', () => {
    const s = situacaoDoSegredo({ tenantId: 't', perguntaId: 'p1', quando: '16/11 03:12', consultas: ['canais_e_integracoes', ''] });
    expect(s).toEqual({
      tenantId: 't', unidadeId: null, tipo: 'segredo_na_resposta', chave: 'segredo:p1', titulo: 'Segredo tirado da resposta do Mister',
      detalhe: 'Em 16/11 03:12, o filtro de saída trocou a resposta inteira pela frase fixa (consultas: canais_e_integracoes). O segredo não foi enviado nem guardado. Veja em Console › Mister › Segurança.',
      dados: { consultas: ['canais_e_integracoes'] },
    });
    expect(situacaoDoSegredo({ tenantId: 't', perguntaId: 'p2', quando: '16/11 03:12', consultas: [] }).detalhe).toContain('pela frase fixa. O segredo');
  });
  it('o relatório do Mister que não saiu por falha vai só ao suporte da DMS — a loja não configura nem vê', () => {
    expect(AVISOS_DA_DISTRIBUICAO.relatorio_nao_saiu).toEqual({ ligado: true, destinos: ['dms'], escalaMin: null, escalaPara: [], parametro: null });
    expect(TIPOS_DE_AVISO.map((t) => t.tipo)).not.toContain('relatorio_nao_saiu');
    expect(ehAvisoDaDistribuicao('relatorio_nao_saiu')).toBe(true);
    expect(RELATORIO_NAO_SAIU_H).toBe(24);
    expect(RELATORIO_NAO_SAIU_DIAS).toBe(8);
  });
  it('o aviso do relatório diz qual, de quando e por quê — um por relatório e período, nunca o texto nem quem recebe', () => {
    const s = situacaoDoRelatorioQueNaoSaiu({ tenantId: 't', tipo: 'resumo_semana', referencia: '2026-12-07', pessoas: 2, motivo: 'cortada', quando: '14/12 08:05' });
    expect(s).toEqual({
      tenantId: 't', unidadeId: null, tipo: 'relatorio_nao_saiu', chave: 'relatorio:resumo_semana:2026-12-07',
      titulo: 'Resumo da semana de 07/12 a 13/12 não saiu: o texto passou do limite de saída da IA, mesmo na nova tentativa com menos esforço',
      detalhe: '2 pessoas ficaram sem o relatório; a última tentativa foi em 14/12 08:05 (motivo gravado: cortada). Nem o texto nem quem recebe vão neste aviso.',
      dados: { relatorio: 'resumo_semana', referencia: '2026-12-07', motivo: 'cortada', pessoas: 2 },
    });
    // O título é o que o Console › Avisos mostra: sem o separador da lista.
    expect(s.titulo).not.toContain(' · ');
    const dia = situacaoDoRelatorioQueNaoSaiu({ tenantId: 't', tipo: 'resumo_dia', referencia: '2026-12-15', pessoas: 1, motivo: 'envio: 131047', quando: '16/12 07:00' });
    expect(dia.titulo).toBe('Resumo do dia de 15/12 não saiu: o WhatsApp não entregou (131047)');
    expect(dia.detalhe.startsWith('1 pessoa ficou sem o relatório')).toBe(true);
    expect(dia.chave).toBe('relatorio:resumo_dia:2026-12-15');
  });
  it('o motivo gravado vira frase para o suporte; o desconhecido vai como está, curto', () => {
    expect(motivoDoRelatorioQueNaoSaiu('nao_fechou')).toBe('a IA não fechou o texto (as voltas ou o prazo acabaram)');
    expect(motivoDoRelatorioQueNaoSaiu('erro')).toBe('erro ao montar o relatório (o detalhe está no log da API)');
    expect(motivoDoRelatorioQueNaoSaiu('convite: modelo pausado')).toBe('o convite pelo modelo não saiu (modelo pausado)');
    expect(motivoDoRelatorioQueNaoSaiu('outra_coisa')).toBe('motivo "outra_coisa"');
    expect(motivoDoRelatorioQueNaoSaiu(null)).toBe('sem motivo anotado');
  });
});

describe('Mister — o ponto esquecido (M3e, conversa 19 da versão 3)', () => {
  // 16/11/2026 (segunda) às 10:30 de Brasília = 13:30 UTC.
  const AGORA = new Date('2026-11-16T13:30:00Z');
  const turno = (o: Record<string, unknown>) => ({
    alocacaoId: 'a1',
    tenantId: 't',
    unidadeId: 'u',
    loja: 'Loja Centro',
    nome: 'Bruno Dias',
    data: '2026-11-15',
    inicio: '18:00',
    fim: '02:00',
    // 15/11 18:00 e 16/11 02:00 de Brasília.
    inicioEm: new Date('2026-11-15T21:00:00Z'),
    fimEm: new Date('2026-11-16T05:00:00Z'),
    entradas: 1,
    saidas: 0,
    ...o,
  });
  it('o que falta: a entrada depois do início; a saída depois do fim (com a entrada); com as duas, nada', () => {
    const t = turno({});
    expect(faltaNoTurno(t, new Date('2026-11-16T05:20:00Z').getTime(), 30)).toBeNull(); // 02:20: ainda nos 30 min
    expect(faltaNoTurno(t, new Date('2026-11-16T05:31:00Z').getTime(), 30)).toBe('saida');
    expect(faltaNoTurno({ ...t, entradas: 0 }, new Date('2026-11-15T21:31:00Z').getTime(), 30)).toBe('entrada');
    expect(faltaNoTurno({ ...t, saidas: 1 }, AGORA.getTime(), 0)).toBeNull();
  });
  it('o resumo do dia seguinte (a partir das 10h): os turnos de ONTEM de cada loja numa lista, com onde ajustar', () => {
    const r = situacoesDoPonto(
      [turno({}), turno({ alocacaoId: 'a2', nome: 'Lia Rocha', entradas: 0, inicio: '18:00' }), turno({ alocacaoId: 'a3', nome: 'Caio', saidas: 1 })],
      AGORA,
    );
    const resumo = r.find((s) => (s.dados as any).modo === 'resumo')!;
    expect(resumo).toMatchObject({
      tipo: 'ponto_esquecido',
      chave: 'ponto:u:2026-11-15',
      titulo: 'Loja Centro · ponto esquecido ontem, 15/11',
      dados: { modo: 'resumo', dia: '2026-11-15', faltas: 2 },
    });
    expect(resumo.detalhe).toBe('• Bruno Dias, sem a saída (turno até 02:00)\n• Lia Rocha, sem a entrada (turno das 18:00)\n\nO ajuste é em Pessoas › Gerenciamento de ponto.');
    // Antes das 10h ainda não há resumo; o turno a turno segue (até 12 h depois do fim).
    const cedo = situacoesDoPonto([turno({})], new Date('2026-11-16T12:00:00Z'));
    expect(cedo.map((s) => (s.dados as any).modo)).toEqual(['turno']);
    expect(cedo[0]).toMatchObject({ chave: 'ponto:a1:saida', titulo: 'Loja Centro · Bruno Dias sem a saída do ponto (turno até 02:00)', dados: { atrasoMin: 420 } }); // 09:00 contra o fim às 02:00
    // 12 horas depois do fim, o turno a turno some.
    expect(situacoesDoPonto([turno({})], new Date('2026-11-16T17:01:00Z')).filter((s) => (s.dados as any).modo === 'turno')).toEqual([]);
  });
  it('PS-11: na loja da Secullum a falta só abre com a leitura que a cobre ("não li" nunca vira "esqueceu"), e o ajuste é na Secullum', () => {
    const t = turno({ entradas: 0, naSecullum: true }); // 15/11 18:00 → 16/11 02:00 (Brasília), sem a entrada
    // A régua: a entrada pede a leitura depois do início + a folga; a saída, depois do fim + a folga; a loja do Regem sempre cobre.
    expect(leituraCobreAFalta({ ...t, lidoAte: null }, 'entrada', 30)).toBe(false);
    expect(leituraCobreAFalta({ ...t, lidoAte: new Date('2026-11-15T21:29:00Z') }, 'entrada', 30)).toBe(false);
    expect(leituraCobreAFalta({ ...t, lidoAte: new Date('2026-11-15T21:30:00Z') }, 'entrada', 30)).toBe(true);
    expect(leituraCobreAFalta({ ...t, lidoAte: new Date('2026-11-16T05:00:00Z') }, 'saida', 0)).toBe(true);
    expect(leituraCobreAFalta({ ...t, lidoAte: new Date('2026-11-16T04:59:00Z') }, 'saida', 0)).toBe(false);
    expect(leituraCobreAFalta(turno({ entradas: 0 }), 'entrada', 30)).toBe(true);
    // Sem a leitura que cubra: nenhum aviso (nem o turno a turno, nem o resumo).
    expect(situacoesDoPonto([{ ...t, lidoAte: new Date('2026-11-15T20:00:00Z') }], AGORA)).toEqual([]);
    expect(situacoesDoPonto([{ ...t, lidoAte: null }], AGORA)).toEqual([]);
    // Com a leitura em dia: o resumo de ontem abre, com o ajuste na Secullum.
    const r = situacoesDoPonto([{ ...t, lidoAte: new Date('2026-11-16T13:00:00Z') }], AGORA);
    const resumo = r.find((s) => (s.dados as any).modo === 'resumo')!;
    expect(resumo.detalhe).toBe(`• Bruno Dias, sem a entrada (turno das 18:00)\n\n${ONDE_AJUSTAR_NA_SECULLUM}`);
    // O turno a turno também diz onde ajustar (a saída que falta, depois do fim).
    const doTurno = situacoesDoPonto([turno({ naSecullum: true, lidoAte: new Date('2026-11-16T11:00:00Z') })], new Date('2026-11-16T12:00:00Z'));
    expect(doTurno).toEqual([expect.objectContaining({ chave: 'ponto:a1:saida', detalhe: ONDE_AJUSTAR_NA_SECULLUM })]);
  });
  it('parte 2 do ponto oficial: a senha da Secullum — um aviso por episódio (a chave leva o começo), a frase da conversa 5 e o botão que só pergunta', () => {
    const s = situacaoDaSenhaDaSecullum({ tenantId: 't1', desde: '2026-12-19T11:17:00.000000Z' });
    expect(s).toEqual({
      tenantId: 't1',
      unidadeId: null,
      tipo: 'ponto_oficial_parou',
      chave: 'secullum-senha:2026-12-19T11:17:00.000000Z',
      titulo: 'O ponto parou de chegar porque a senha da Secullum mudou',
      detalhe: 'Peça a quem cuida da Secullum para religar.',
      dados: { desde: '2026-12-19T11:17:00.000000Z' },
    });
    // A mesma recusa repetida (o mesmo começo) = a mesma chave: o aviso aberto não se repete; outro episódio = outra chave.
    expect(situacaoDaSenhaDaSecullum({ tenantId: 't1', desde: '2026-12-19T11:17:00.000000Z' }).chave).toBe(s.chave);
    expect(situacaoDaSenhaDaSecullum({ tenantId: 't1', desde: '2026-12-20T09:00:00.000000Z' }).chave).not.toBe(s.chave);
    // A frase do protótipo (conversa 5), sem nada de "como religar" escrito à mão: isso é da IA.
    expect(textoDoAviso(s)).toBe('⚠️ O ponto parou de chegar porque a senha da Secullum mudou.\n\nPeça a quem cuida da Secullum para religar.');
    expect(botoesDaSenhaDaSecullum()).toEqual([{ id: 'perg:religar-secullum', titulo: 'Como religar?' }]);
    expect(botoesDaSenhaDaSecullum()[0].id.startsWith(PREFIXO_DA_PERGUNTA)).toBe(true);
    expect(botoesDaSenhaDaSecullum()[0].titulo.length).toBeLessThanOrEqual(20); // o limite da Meta
  });
  it('o servidor sem sinal oferece a pausa dos canais por um botão que só pergunta', () => {
    expect(botoesDoServidorSemSinal()).toEqual([{ id: 'perg:pausar-os-canais', titulo: 'Pausar os canais' }]);
    expect(botoesDoServidorSemSinal()[0].id.startsWith(PREFIXO_DA_PERGUNTA)).toBe(true);
    expect(botoesDoServidorSemSinal()[0].titulo.length).toBeLessThanOrEqual(20); // o limite da Meta
    expect(OFERTA_DA_PAUSA).toMatch(/^Se a loja está sem energia/); // a condição vem antes: pausar é decisão da pessoa
  });
  it('a regra da empresa escolhe: o resumo (0) ou o turno a turno pelo tempo (30, 60)', () => {
    expect(QUANDO_DO_PONTO).toEqual([0, 30, 60]);
    expect(pontoNoTempoDoAviso({ modo: 'resumo' }, 0)).toBe(true);
    expect(pontoNoTempoDoAviso({ modo: 'resumo' }, 30)).toBe(false);
    expect(pontoNoTempoDoAviso({ modo: 'turno', atrasoMin: 45 }, 30)).toBe(true);
    expect(pontoNoTempoDoAviso({ modo: 'turno', atrasoMin: 45 }, 60)).toBe(false);
    expect(pontoNoTempoDoAviso({ modo: 'turno', atrasoMin: 45 }, 0)).toBe(false);
    // A tela: o tempo fora da lista é recusado; o salvo fora da lista volta ao padrão.
    expect(conferirRegras({ regras: [{ tipo: 'ponto_esquecido', ligado: true, destinos: ['gerente'], escalaMin: null, escalaPara: [], parametro: 15 }] })).toEqual({
      erro: 'Escolha quando avisar do ponto esquecido: no dia seguinte às 10h, 30 minutos depois ou 1 hora depois.',
    });
    expect(regraQueVale('ponto_esquecido', { ligado: true, destinos: ['gerente'], parametro: 99 }).parametro).toBe(0);
    expect(regraQueVale('ponto_esquecido', { ligado: true, destinos: ['gerente'], parametro: 60 }).parametro).toBe(60);
  });
});

// G2 do protótipo `mockups/regem-whatsapp-gasto.html` (aprovado em 18/11/2026; mig 445/446): os alertas de gasto do
// WhatsApp oficial pelo Mister — os valores, a regra, o salvar, os textos e quem avisa.
describe('Mister — o gasto do WhatsApp oficial (G2)', () => {
  const ERRO_DO_VALOR = 'Cada valor do alerta de gasto vai de R$ 1,00 a R$ 100.000,00.';
  it('os valores do alerta: de R$ 1 a R$ 100.000 (duas casas), sem repetir, até 10, em ordem', () => {
    expect(conferirValoresDoGasto([400, 100, '200'])).toEqual([100, 200, 400]);
    expect(conferirValoresDoGasto([100.456])).toEqual([100.46]);
    expect(conferirValoresDoGasto(null)).toEqual([]);
    expect(conferirValoresDoGasto(undefined)).toEqual([]);
    expect(conferirValoresDoGasto('100')).toEqual({ erro: 'Os valores do alerta de gasto vêm numa lista.' });
    expect(conferirValoresDoGasto([0.5])).toEqual({ erro: ERRO_DO_VALOR });
    expect(conferirValoresDoGasto([100001])).toEqual({ erro: ERRO_DO_VALOR });
    expect(conferirValoresDoGasto(['abc'])).toEqual({ erro: ERRO_DO_VALOR });
    expect(conferirValoresDoGasto([''])).toEqual({ erro: ERRO_DO_VALOR });
    expect(conferirValoresDoGasto([100, 100.001])).toEqual({ erro: 'O valor R$ 100,00 está repetido no alerta de gasto.' });
    expect(conferirValoresDoGasto(Array.from({ length: 11 }, (_, i) => i + 1))).toEqual({ erro: 'O alerta de gasto aceita até 10 valores.' });
    expect(emReais(1284.9)).toBe('R$ 1.284,90');
    expect(emReais(12.5, 'USD')).toBe('USD 12,50');
  });

  it('a regra que vale: os valores só no gasto, em ordem — o valor estragado no banco não derruba a regra', () => {
    expect(regraQueVale('gasto_whatsapp', null)).toEqual({ ligado: false, destinos: ['presidente'], escalaMin: null, escalaPara: [], parametro: null, valores: [] });
    expect(regraQueVale('gasto_whatsapp', { ligado: true, destinos: ['presidente'], valores: [400, 100] }).valores).toEqual([100, 400]);
    expect(regraQueVale('gasto_whatsapp', { ligado: true, destinos: ['presidente'], valores: [0] }).valores).toEqual([]);
    expect(regraQueVale('franquia_atendimento', null)).toEqual({ ligado: true, destinos: ['presidente'], escalaMin: null, escalaPara: [], parametro: null });
    expect('valores' in regraQueVale('impressora', null)).toBe(false);
  });

  it('salvar: só os destinos de dinheiro, sem "se ninguém resolver"; o gasto ligado pede pelo menos um valor', () => {
    const r = (x: Record<string, unknown>) =>
      conferirRegras({ regras: [{ tipo: 'gasto_whatsapp', ligado: true, destinos: ['presidente'], escalaMin: null, escalaPara: [], valores: [200, 100], ...x }] });
    expect(r({})).toEqual([{ tipo: 'gasto_whatsapp', regra: { ligado: true, destinos: ['presidente'], escalaMin: null, escalaPara: [], parametro: null, valores: [100, 200] } }]);
    expect(r({ destinos: ['presidente', 'tela', 'dms', 'gerente'] })).toEqual([expect.objectContaining({ tipo: 'gasto_whatsapp' })]);
    expect(r({ destinos: ['kds'] })).toEqual({ erro: expect.stringContaining('o KDS e o Atendimento não recebem aviso de gasto') });
    expect(r({ escalaMin: 5, escalaPara: ['gerente'] })).toEqual({ erro: expect.stringContaining('não tem "se ninguém resolver"') });
    expect(r({ valores: [] })).toEqual({ erro: 'Ponha pelo menos um valor no alerta de gasto, ou desligue o aviso.' });
    expect(r({ ligado: false, valores: [] })).toEqual([{ tipo: 'gasto_whatsapp', regra: expect.objectContaining({ ligado: false, valores: [] }) }]);
    expect(r({ valores: [100, 100] })).toEqual({ erro: 'O valor R$ 100,00 está repetido no alerta de gasto.' });
    expect(conferirRegras({ regras: [{ tipo: 'franquia_atendimento', ligado: true, destinos: ['atendimento'], escalaMin: null, escalaPara: [] }] })).toEqual({
      erro: expect.stringContaining('não recebem aviso de gasto'),
    });
    // Os outros avisos não ganham valores.
    expect(conferirRegras({ regras: [{ tipo: 'caixa_24h', ligado: true, destinos: ['gerente'], escalaMin: null, escalaPara: [], valores: [1] }] })).toEqual([
      { tipo: 'caixa_24h', regra: { ligado: true, destinos: ['gerente'], escalaMin: null, escalaPara: [], parametro: null } },
    ]);
  });

  const G = { tenantId: 't1', mes: '2026-11', custo: 201.4, marketing: 160.21, utilidade: 36.19, atendimento: 5, quando: '18/11, 20:05', projecao: 339.6, moeda: 'BRL' };
  it('o aviso de um valor passado: quanto foi, de onde veio, a projeção, o próximo valor e onde ver', () => {
    const s = situacaoDoGasto(G, 200, [100, 200, 400]);
    expect(s).toMatchObject({ tipo: 'gasto_whatsapp', chave: 'gasto:2026-11:200.00', unidadeId: null, dados: { mes: '2026-11', valor: 200, custo: 201.4, proximo: 400 } });
    expect(textoDoAviso(s)).toBe(
      '⚠️ O gasto do WhatsApp oficial de novembro passou de R$ 200,00.\n\n' +
        'R$ 201,40 até agora (18/11, 20:05).\n' +
        'Marketing: R$ 160,21 · avisos do pedido: R$ 36,19 · atendimento: R$ 5,00.\n' +
        'Neste ritmo, o mês fecha perto de R$ 340,00.\n' +
        'Próximo alerta: R$ 400,00.\n' +
        'Veja no Regem, no menu WhatsApp, em "Uso e gasto".',
    );
    const ultimo = situacaoDoGasto({ ...G, custo: 402.9, projecao: null }, 400, [100, 200, 400]);
    expect(ultimo.detalhe).toContain('Este era o último alerta do mês. Para avisar acima disso, ponha mais um valor no Regem, no menu Mister, em "Avisos e relatórios".');
    expect(ultimo.detalhe).not.toContain('Neste ritmo');
    // O próximo pula o valor que o gasto também já passou.
    expect(situacaoDoGasto({ ...G, custo: 250 }, 100, [100, 200, 400]).dados).toMatchObject({ proximo: 400 });
    expect(situacaoDoGasto({ ...G, moeda: 'USD' }, 200, [200]).titulo).toBe('O gasto do WhatsApp oficial de novembro passou de USD 200,00');
  });

  it('quem avisa: os valores que o gasto passou e ainda não avisaram no mês — o aberto segue; o fechado não volta; mês novo recomeça', () => {
    const doMes = new Map<string, 'aberto' | 'resolvido'>([
      [chaveDoGasto('2026-11', 100), 'resolvido'],
      [chaveDoGasto('2026-11', 200), 'aberto'],
    ]);
    expect(valoresQueAvisam({ mes: '2026-11', custo: 250 }, [100, 200, 400], doMes)).toEqual([200]);
    expect(valoresQueAvisam({ mes: '2026-11', custo: 450 }, [100, 200, 400], doMes)).toEqual([200, 400]);
    expect(valoresQueAvisam({ mes: '2026-12', custo: 150 }, [100, 200, 400], doMes)).toEqual([100]);
    expect(valoresQueAvisam({ mes: '2026-11', custo: 99.99 }, [100], new Map())).toEqual([]);
  });

  it('a franquia: passou de 900, ou já das 1.000 na primeira leitura; a chave pelos 8 últimos dígitos (com e sem o nono)', () => {
    const s = situacaoDaFranquia({ tenantId: 't1', mes: '2026-11', numero: '552199992210', usadas: 900 });
    expect(s).toMatchObject({ tipo: 'franquia_atendimento', chave: 'franquia:2026-11:99992210', unidadeId: null, dados: { usadas: 900, final: '2210' } });
    expect(s.titulo).toBe('O número final 2210 já usou 900 das 1.000 mensagens de atendimento grátis de novembro');
    expect(s.detalhe).toContain('sem ela, a Meta para de entregar essas respostas até o dia 1º');
    expect(situacaoDaFranquia({ tenantId: 't1', mes: '2026-11', numero: '552199992210', usadas: 1010 }).titulo).toBe(
      'O número final 2210 já passou das 1.000 mensagens de atendimento grátis de novembro (1.010 até agora)',
    );
    expect(chaveDaFranquia('2026-11', '5521999992210')).toBe(chaveDaFranquia('2026-11', '552199992210'));
  });

  it('"no menu WhatsApp, em Uso e gasto" e "no menu Mister, em Avisos e relatórios": o menu e a tela têm o caminho (V65)', () => {
    const raiz = join(__dirname, '../../../../frontend/src');
    const shell = readFileSync(join(raiz, 'components/app-shell/shell.tsx'), 'utf8');
    const tela = readFileSync(join(raiz, 'app/whatsapp/page.tsx'), 'utf8');
    expect(ONDE_VER_O_GASTO).toBe('Veja no Regem, no menu WhatsApp, em "Uso e gasto".');
    expect(shell).toMatch(/href: '\/whatsapp', label: 'WhatsApp'/);
    expect(tela).toContain('href="/whatsapp/gasto"');
    expect(tela).toMatch(/>\s*Uso e gasto\s*</);
    expect(shell).toMatch(/href: '\/mister', label: 'Mister'/);
    expect(readFileSync(join(raiz, 'app/mister/page.tsx'), 'utf8')).toContain("avisos: 'Avisos e relatórios'");
  });
});

describe('o aviso da validade pendente (P1 de "Pedidos e recebimento", PR-2)', () => {
  it('ao gerente, em "Na loja", ligado de partida; a situação por pedido, com o dia como marco (lembra uma vez por dia)', () => {
    expect(TIPOS_DE_AVISO.find((t) => t.tipo === 'validade_pendente')).toMatchObject({
      grupo: 'Na loja',
      titulo: 'Validade pendente',
      padrao: { ligado: true, destinos: ['gerente'], escalaMin: null, escalaPara: [], parametro: null },
      jaFunciona: true,
    });
    const s = situacaoDaValidadePendente({
      tenantId: 't', unidadeId: 'u', listaId: 'l1', pedido: 'Nota 48.213', recebidaEm: '2026-11-23T21:00:00Z', itens: 5,
      nomes: ['Carne 56 g', 'Queijo', 'Tomate'], dia: '2026-11-25',
    });
    expect(s).toEqual({
      tenantId: 't',
      unidadeId: 'u',
      tipo: 'validade_pendente',
      chave: 'validade:l1',
      titulo: 'Falta a validade de 5 itens recebidos: Carne 56 g, Queijo, Tomate e mais 2 (Nota 48.213, recebido em 23/11)',
      detalhe: 'Responda a data (ex.: "a carne vence 02/12") ou informe em Estoque › Pedidos › Validade pendente.',
      dados: { marco: '2026-11-25', listaId: 'l1', itens: 5 },
    });
    expect(situacaoDaValidadePendente({ tenantId: 't', unidadeId: null, listaId: 'l2', pedido: 'Semanal', recebidaEm: null, itens: 1, nomes: ['Carne 56 g'], dia: '2026-11-25' }).titulo).toBe(
      'Falta a validade de 1 item recebido: Carne 56 g (Semanal)',
    );
  });
});

describe('o aviso do pedido atrasado (P3 de "Pedidos e recebimento", PR-6)', () => {
  it('ao gerente, em "Na loja", ligado de partida', () => {
    expect(TIPOS_DE_AVISO.find((t) => t.tipo === 'pedido_atrasado')).toMatchObject({
      grupo: 'Na loja',
      titulo: 'Pedido de fornecedor atrasado',
      padrao: { ligado: true, destinos: ['gerente'], escalaMin: null, escalaPara: [], parametro: null },
      jaFunciona: true,
    });
  });

  it('o dia do aviso vira às 10h da loja: a previsão de ontem só atrasa às 10h de hoje', () => {
    expect(diaDoAvisoDeAtraso(new Date('2026-11-25T12:59:00Z'))).toBe('2026-11-24'); // 09:59 em Brasília
    expect(diaDoAvisoDeAtraso(new Date('2026-11-25T13:00:00Z'))).toBe('2026-11-25'); // 10:00
    expect(diaDoAvisoDeAtraso(new Date('2026-11-26T02:30:00Z'))).toBe('2026-11-25'); // 23:30 do dia 25
  });

  it('a situação por pedido, com os dias de atraso no título e o dia como marco (lembra uma vez por dia)', () => {
    const s = situacaoDoPedidoAtrasado({ tenantId: 't', unidadeId: 'u', listaId: 'l1', pedido: 'Pedido da semana', fornecedor: 'Rucas', previsao: '2026-11-22', dia: '2026-11-24' });
    expect(s).toEqual({
      tenantId: 't',
      unidadeId: 'u',
      tipo: 'pedido_atrasado',
      chave: 'atraso:l1',
      titulo: 'Tem pedido de fornecedor em aberto para receber: Pedido da semana · Rucas (previsão 22/11, 2 dias de atraso)',
      detalhe: 'Quando chegar, receba em Estoque › Pedidos › Conferir e receber. Se a data mudou, toque em "Mudar a previsão".',
      dados: { marco: '2026-11-24', listaId: 'l1', previsao: '2026-11-22', diasDeAtraso: 2 },
    });
    expect(situacaoDoPedidoAtrasado({ tenantId: 't', unidadeId: null, listaId: 'l2', pedido: 'Compras do mercado', fornecedor: null, previsao: '2026-11-24', dia: '2026-11-25' }).titulo).toBe(
      'Tem pedido de fornecedor em aberto para receber: Compras do mercado (previsão 24/11, 1 dia de atraso)',
    );
    // Com o 📦 do protótipo, e não o ⚠️ dos outros avisos.
    expect(textoDoAviso(s).startsWith('📦 Tem pedido de fornecedor em aberto para receber: Pedido da semana · Rucas')).toBe(true);
  });

  it('"Já chegou" e "Mudar a previsão", com o pedido no id; outro id não é deste aviso', () => {
    const id = '0b0e8f3e-6d5c-4a9f-9a51-3c1f0e2d7a10';
    expect(botoesDoPedidoAtrasado(id)).toEqual([
      { id: `ped:chegou:${id}`, titulo: 'Já chegou' },
      { id: `ped:prev:${id}`, titulo: 'Mudar a previsão' },
    ]);
    expect(botoesDoPedidoAtrasado(undefined)).toEqual([]);
    expect(botoesDoPedidoAtrasado('nao-e-id')).toEqual([]);
    expect(lerBotaoDoPedidoAtrasado(`ped:chegou:${id}`)).toEqual({ acao: 'chegou', listaId: id });
    expect(lerBotaoDoPedidoAtrasado(`ped:prev:${id.toUpperCase()}`)).toEqual({ acao: 'prev', listaId: id });
    expect(lerBotaoDoPedidoAtrasado(`ped:apagar:${id}`)).toBeNull();
    expect(lerBotaoDoPedidoAtrasado(`doc:pago:${id}`)).toBeNull();
  });
});

describe('Mister — os avisos da contratação (frente 1): os textos e as travas', () => {
  const FICHA = {
    tenantId: '00000000-0000-4000-8000-000000000001',
    unidadeId: '00000000-0000-4000-8000-000000000002',
    candidatoId: '00000000-0000-4000-8000-000000000003',
    loja: 'Centro',
    nome: 'Carla Souza',
    funcao: 'Atendimento (salão)',
    tipoVaga: 'horista',
    turno: 'noite',
    dias: ['seg', 'ter', 'qua', 'qui', 'sex', 'sab', 'dom'],
    experiencia: 'sim',
    maiorDe18: true,
    voltaNoite: 'nao_tem',
    ctpsDigital: 'tem',
    contaBanco: true,
    adaptacao: null as string | null,
  };

  it('a pré-entrevista concluída: o texto do protótipo, sem telefone, endereço ou texto livre', () => {
    const s = situacaoDaPreEntrevistaConcluida({ ...FICHA, concluidaEm: '2026-12-18T22:10:05.123456Z' });
    expect(s).toMatchObject({ tipo: 'pre_entrevista_concluida', chave: `pre:${FICHA.candidatoId}:2026-12-18T22:10:05.123456Z`, titulo: 'Pré-entrevista concluída · loja Centro' });
    expect(s.detalhe).toBe(
      'Carla Souza · Atendimento (salão)\nQuer: intermitente, à noite, qualquer dia. Já trabalhou na função. Tem a Carteira de Trabalho Digital.\n⚠️ Pendência: sem ônibus na volta do turno da noite.\nA ficha está em Pessoas › Candidatos.',
    );
    expect(textoDoAviso({ tipo: s.tipo, titulo: s.titulo, detalhe: s.detalhe })).toMatch(/^📝 Pré-entrevista concluída · loja Centro\.\n\nCarla Souza/);
    // A adaptação pedida (pode ser de saúde) não vai no texto: só a pendência.
    const comAdaptacao = situacaoDaPreEntrevistaConcluida({ ...FICHA, voltaNoite: 'tem', adaptacao: 'cadeira por causa da coluna', concluidaEm: 'x' });
    expect(comAdaptacao.detalhe).not.toMatch(/coluna|cadeira/);
    expect(comAdaptacao.detalhe).toMatch(/⚠️ Pendência: pediu adaptação para a entrevista\./);
    // A vaga CLT escolhida aparece com a escala; o menor à noite vem primeiro (a que trava).
    const clt = situacaoDaPreEntrevistaConcluida({ ...FICHA, funcao: 'Auxiliar de cozinha', escalaDaVaga: '5x2', maiorDe18: false, concluidaEm: 'y' });
    expect(clt.detalhe.split('\n')[0]).toBe('Carla Souza · Auxiliar de cozinha (vaga CLT 5x2)');
    expect(clt.detalhe).toMatch(/⚠️ Pendências: menor de 18 anos: não pode trabalhar à noite; sem ônibus na volta do turno da noite\./);
    // A ficha sem as respostas não inventa nada.
    const vazia = situacaoDaPreEntrevistaConcluida({ ...FICHA, nome: null, funcao: null, tipoVaga: null, turno: null, dias: [], experiencia: null, ctpsDigital: null, voltaNoite: null, concluidaEm: 'z' });
    expect(vazia.detalhe).toBe('Candidato sem o nome\nA ficha está em Pessoas › Candidatos.');
    for (const x of [s, comAdaptacao, clt, vazia]) expect(`${x.titulo}\n${x.detalhe}`).not.toMatch(/\d{8,}|rua |bairro/i);
  });

  it('"o que quer" e os dias por extenso', () => {
    expect(diasPorExtenso(['ter', 'qua', 'qui', 'sex', 'sab'])).toBe('de ter. a sáb.');
    expect(diasPorExtenso(['sex', 'seg', 'ter', 'qua', 'qui'])).toBe('de segunda a sexta');
    expect(diasPorExtenso(['dom', 'sab'])).toBe('no fim de semana');
    expect(diasPorExtenso(['seg', 'qua', 'sex'])).toBe('seg., qua. e sex.');
    expect(diasPorExtenso(['qua'])).toBe('qua.');
    expect(diasPorExtenso([])).toBeNull();
    expect(diasPorExtenso(['feriado'])).toBeNull();
    expect(oQueOCandidatoQuer({ ...FICHA, tipoVaga: 'tanto', turno: 'tanto', dias: ['sab', 'dom'], experiencia: 'primeiro', ctpsDigital: 'nao_tem' })).toBe(
      'Quer: intermitente ou vaga fixa, de dia ou à noite, no fim de semana. Ainda não trabalhou na função.',
    );
    expect(pendenciasNoAviso({ ...FICHA, voltaNoite: 'tem' })).toBeNull();
  });

  it('o candidato que pediu uma pessoa: dentro, fora do horário e a explicação da decisão', () => {
    const dentro = situacaoDoCandidatoQuerPessoa({ ...FICHA, nome: 'Gustavo Pires', funcao: 'Auxiliar de cozinha', escalaDaVaga: '5x2', pedidaEm: '2026-12-18T15:00:00.000000Z', como: 'no_horario' });
    expect(dentro).toMatchObject({
      tipo: 'candidato_quer_pessoa',
      chave: `pessoa:${FICHA.candidatoId}:2026-12-18T15:00:00.000000Z`,
      titulo: 'Um candidato pediu para falar com uma pessoa · loja Centro',
    });
    expect(dentro.detalhe).toBe('Gustavo Pires · Auxiliar de cozinha (vaga CLT 5x2)\nA pessoa segue com o atendente enquanto espera. Este aviso não entra na fila dos pedidos.');
    expect(textoDoAviso({ tipo: dentro.tipo, titulo: dentro.titulo, detalhe: dentro.detalhe }).startsWith('🙋 Um candidato pediu')).toBe(true);
    const fora = situacaoDoCandidatoQuerPessoa({ ...FICHA, pedidaEm: 'a', como: 'fora_do_horario' });
    expect(fora.titulo).toBe('Fora do horário: um candidato pediu para falar com uma pessoa · loja Centro');
    expect(fora.detalhe).toMatch(/responde por aqui quando a equipe voltar/);
    const explicacao = situacaoDoCandidatoQuerPessoa({ ...FICHA, pedidaEm: 'b', como: 'explicacao' });
    expect(explicacao.titulo).toBe('Um candidato pediu a explicação da decisão · loja Centro');
    // Sem o evento (como = null): o texto de dentro do horário.
    expect(situacaoDoCandidatoQuerPessoa({ ...FICHA, pedidaEm: 'c', como: null }).titulo).toBe(dentro.titulo);
  });

  it('o turno em aberto que se repete: o texto do protótipo, uma chave por linha', () => {
    const s = situacaoDoTurnoEmAberto({
      tenantId: FICHA.tenantId,
      unidadeId: FICHA.unidadeId,
      turnoEmAbertoId: 'abc',
      loja: 'Centro',
      posto: 'Auxiliar de cozinha',
      dias: ['ter', 'qua', 'qui', 'sex', 'sab'],
      inicio: '10:00',
      fim: '19:00',
      semanas: 4,
    });
    expect(s).toMatchObject({ tipo: 'turno_em_aberto_repete', chave: 'turno:abc', titulo: 'Turno em aberto há 4 semanas · loja Centro' });
    expect(s.detalhe).toBe('Auxiliar de cozinha, de ter. a sáb., das 10h às 19h. Dá para abrir uma vaga CLT pela Escala.');
    expect(textoDoAviso({ tipo: s.tipo, titulo: s.titulo, detalhe: s.detalhe }).startsWith('📅 Turno em aberto há 4 semanas')).toBe(true);
    expect(situacaoDoTurnoEmAberto({ tenantId: 't', unidadeId: 'u', turnoEmAbertoId: 'x', loja: 'L', posto: 'P', dias: ['seg'], inicio: '18:30', fim: '23:00', semanas: 1 }).titulo).toBe(
      'Turno em aberto há 1 semana · loja L',
    );
  });

  it('a hora de abrir: das 8h à meia-noite da loja (ERR-1792)', () => {
    // 10:59 UTC = 07:59 em São Paulo; 11:00 UTC = 08:00; 02:59 UTC = 23:59.
    expect(naHoraDosAvisosDeCandidato(new Date('2026-12-18T10:59:00Z'))).toBe(false);
    expect(naHoraDosAvisosDeCandidato(new Date('2026-12-18T11:00:00Z'))).toBe(true);
    expect(naHoraDosAvisosDeCandidato(new Date('2026-12-19T02:59:00Z'))).toBe(true);
    expect(naHoraDosAvisosDeCandidato(new Date('2026-12-19T03:00:00Z'))).toBe(false);
  });

  it('os dos candidatos vão só pelo WhatsApp do presidente e do gerente; o do turno, a qualquer destino', () => {
    for (const tipo of ['pre_entrevista_concluida', 'candidato_quer_pessoa']) {
      expect(conferirRegras({ regras: [{ tipo, ligado: true, destinos: ['gerente', 'tela'], escalaMin: null, escalaPara: [] }] })).toEqual({
        erro: expect.stringMatching(/vai só pelo WhatsApp do presidente ou do gerente: o aviso leva o nome do candidato\./),
      });
      expect(conferirRegras({ regras: [{ tipo, ligado: true, destinos: ['presidente', 'gerente'], escalaMin: 30, escalaPara: ['presidente'] }] })).not.toHaveProperty('erro');
      // Uma regra salva de outro jeito (antes da trava) perde a tela, o KDS, o Atendimento e o suporte.
      expect(regraQueVale(tipo as any, { ligado: true, destinos: ['tela', 'kds', 'atendimento', 'dms', 'gerente'] } as any).destinos).toEqual(['gerente']);
    }
    expect(conferirRegras({ regras: [{ tipo: 'turno_em_aberto_repete', ligado: true, destinos: ['tela', 'gerente'], escalaMin: null, escalaPara: [] }] })).not.toHaveProperty('erro');
  });
});

// O "Turno sem gente" (frente 3 da contratação, fase 7; protótipo, aba "Convocação", seção 7 — A:291–301): os dois textos
// literais, as chaves, quando abre (o último dia de convocar pelo dia da LOJA) e quando não abre, e a trava dos destinos.
describe('Mister — o turno sem gente (frente 3 da contratação)', () => {
  const T: TurnoSemGenteDoAviso = {
    tenantId: 't1',
    unidadeId: 'u1',
    ofertaId: 'of1',
    loja: 'Centro',
    data: '2027-01-23',
    inicio: '19:00',
    fim: '03:00',
    funcao: 'Atendente de salão',
    hoje: '2027-01-20',
    naHora: true,
    podem: ['Ana Lima'],
    recusa: null,
    fuso: 'America/Sao_Paulo',
  };
  const RECUSA = { convocacaoId: 'cv1', situacao: 'nao_aceita' as const, nome: 'Ana Lima', sexo: 'F', respondidaEm: '2027-01-20T14:03:00.000Z' };

  it('(a) o último dia de convocar sem ninguém convocado: o texto do protótipo, literal (A:291–294)', () => {
    const s = situacaoDoTurnoSemGente(T)!;
    expect(s).toEqual({
      tenantId: 't1',
      unidadeId: 'u1',
      tipo: 'turno_sem_gente',
      titulo: 'Turno sem gente · loja Centro',
      chave: 'oferta:of1',
      detalhe:
        'sáb., 23/01, 19h às 3h · atendente de salão · ninguém convocado.\n1 pessoa disse que pode: Ana Lima.\n' +
        'Hoje é o último dia para convocar com 3 dias corridos.',
      dados: { ofertaId: 'of1', marco: 'ultimo_dia' },
    });
    // O texto que vai ao WhatsApp: o título (com o ponto do Mister) e o detalhe — "Abrir a Escala" é pendência da tela.
    expect(textoDoAviso({ tipo: s.tipo, titulo: s.titulo, detalhe: s.detalhe })).toBe(
      '⚠️ Turno sem gente · loja Centro.\n\nsáb., 23/01, 19h às 3h · atendente de salão · ninguém convocado.\n' +
        '1 pessoa disse que pode: Ana Lima.\nHoje é o último dia para convocar com 3 dias corridos.',
    );
    // Ninguém, duas e sete pessoas (o "e mais N" depois de cinco nomes).
    expect(situacaoDoTurnoSemGente({ ...T, podem: [] })!.detalhe).toContain('\nNinguém disse que pode.\n');
    expect(situacaoDoTurnoSemGente({ ...T, podem: ['Ana Lima', 'Igor Campos'] })!.detalhe).toContain(
      '\n2 pessoas disseram que podem: Ana Lima e Igor Campos.\n',
    );
    const sete = ['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7'];
    expect(situacaoDoTurnoSemGente({ ...T, podem: sete })!.detalhe).toContain('\n7 pessoas disseram que podem: A1, A2, A3, A4, A5 e mais 2.\n');
  });

  it('(a) só no último dia: antes dele e depois dele, nada (os 3 dias pelo dia da loja)', () => {
    expect(situacaoDoTurnoSemGente({ ...T, hoje: '2027-01-19' })).toBeNull();
    expect(situacaoDoTurnoSemGente({ ...T, hoje: '2027-01-21' })).toBeNull();
    expect(situacaoDoTurnoSemGente({ ...T, hoje: '2027-01-21', recusa: RECUSA })).toBeNull();
    // O horário da Escala com os segundos ("19:00:00") dá o mesmo texto.
    expect(situacaoDoTurnoSemGente({ ...T, inicio: '19:00:00', fim: '03:00:00' })!.detalhe).toMatch(/^sáb\., 23\/01, 19h às 3h · /);
  });

  it('(b) a recusa: o texto do protótipo, literal (A:295–298), a chave da convocação e o marco', () => {
    const s = situacaoDoTurnoSemGente({ ...T, podem: [], recusa: RECUSA })!;
    expect(s).toEqual({
      tenantId: 't1',
      unidadeId: 'u1',
      tipo: 'turno_sem_gente',
      titulo: 'Turno sem gente · loja Centro',
      chave: 'oferta:of1:recusa:cv1',
      detalhe:
        'sáb., 23/01, 19h às 3h · atendente de salão.\nA Ana não aceitou a convocação (11h03), e ninguém mais disse que pode. ' +
        'Hoje é o último dia para convocar com 3 dias corridos; depois, o turno segue em aberto na Escala.',
      dados: { ofertaId: 'of1', convocacaoId: 'cv1', marco: 'ultimo_dia' },
    });
    expect(textoDoAviso({ tipo: s.tipo, titulo: s.titulo, detalhe: s.detalhe }).startsWith('⚠️ Turno sem gente · loja Centro.\n\n')).toBe(true);
    // Fora do protótipo: a recusa antes do último dia, o silêncio no prazo, quem mais disse que pode, o sexo não informado.
    expect(situacaoDoTurnoSemGente({ ...T, hoje: '2027-01-18', podem: ['Igor Campos'], recusa: RECUSA })).toEqual({
      tenantId: 't1',
      unidadeId: 'u1',
      tipo: 'turno_sem_gente',
      titulo: 'Turno sem gente · loja Centro',
      chave: 'oferta:of1:recusa:cv1',
      detalhe:
        'sáb., 23/01, 19h às 3h · atendente de salão.\nA Ana não aceitou a convocação (11h03). Igor Campos também disse que pode. ' +
        'Dá para convocar até qua., 20/01; depois, o turno segue em aberto na Escala.',
      dados: { ofertaId: 'of1', convocacaoId: 'cv1', marco: 'antes' },
    });
    expect(situacaoDoTurnoSemGente({ ...T, podem: [], recusa: { ...RECUSA, situacao: 'sem_resposta', respondidaEm: null } })!.detalhe).toContain(
      '\nA Ana não respondeu à convocação no prazo, o que vale como recusa, e ninguém mais disse que pode. ',
    );
    expect(
      situacaoDoTurnoSemGente({ ...T, podem: ['Igor Campos', 'Bia Reis'], recusa: { ...RECUSA, nome: 'Davi', sexo: null } })!.detalhe,
    ).toContain('\nDavi não aceitou a convocação (11h03). Igor Campos e Bia Reis também disseram que podem. ');
    // De madrugada no último dia: o aviso aberto antes segue, mas o lembrete do último dia espera as 8h.
    expect(situacaoDoTurnoSemGente({ ...T, naHora: false, recusa: RECUSA })!.dados).toEqual({ ofertaId: 'of1', convocacaoId: 'cv1', marco: 'antes' });
  });

  it('o nome de quem disse que pode só pelo WhatsApp do presidente e do gerente (com "Admissões")', () => {
    expect(TIPOS_DE_CANDIDATO).toContain('turno_sem_gente');
    expect(
      conferirRegras({ regras: [{ tipo: 'turno_sem_gente', ligado: true, destinos: ['gerente', 'tela'], escalaMin: null, escalaPara: [] }] }),
    ).toEqual({
      erro: '"Turno sem gente" vai só pelo WhatsApp do presidente ou do gerente: o aviso leva o nome de quem disse que pode.',
    });
    expect(
      conferirRegras({ regras: [{ tipo: 'turno_sem_gente', ligado: true, destinos: ['gerente'], escalaMin: 120, escalaPara: ['presidente'] }] }),
    ).not.toHaveProperty('erro');
    expect(regraQueVale('turno_sem_gente', { ligado: true, destinos: ['tela', 'kds', 'gerente'] } as any).destinos).toEqual(['gerente']);
  });
});
