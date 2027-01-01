// O QUE O REGEM USA DE CADA INTEGRAÇÃO — o inventário da vigilância de dependências (F3, parte 2 do
// docs/plano-mister.md; protótipo mockups/regem-dependencias-e-qualidade.html, coluna "Usamos").
//
// É dado da DISTRIBUIÇÃO, no código. O teste `integracoes-em-uso.spec.ts` lê o código e acusa:
//  • versão da Graph API da Meta escrita no código que não é a deste inventário (ou fora dos arquivos listados);
//  • modelo de IA usado no código que não está aqui ou não tem preço na tabela do "IA e uso";
//  • endereço de API listado aqui que o código não usa mais (inventário velho).
// Assim, mudar uma versão passa por aqui — e a tela de Dependências (parte 2) mostra o que está em uso de verdade.
//
// Situação em 14/11/2026: o WhatsApp (e o número do Mister) estão na Graph API v25.0; o Instagram e o Messenger, na v27.0.
// Funciona — cada produto da Meta aceita a versão dele —, mas alinhar o WhatsApp pede testar o envio e os webhooks com a
// Meta antes (fica como tarefa da vigilância).

export type TipoDeIntegracao = 'mensagens' | 'marketplaces' | 'pagamentos' | 'fiscal' | 'ia' | 'plataforma';

export interface IntegracaoEmUso {
  id: string;
  nome: string;
  tipo: TipoDeIntegracao;
  /** O que o Regem usa dela, em palavras de quem opera. */
  usamos: string;
  /** Versão da API presa no código (Graph API da Meta). */
  versao?: string;
  /** Os arquivos (a partir de `backend/src`) onde a versão está escrita. */
  arquivosDaVersao?: string[];
  /** Os modelos usados (Anthropic). */
  modelos?: string[];
  /** O endereço base que o código chama — o teste confere que ele ainda aparece no código. */
  base?: string;
  /**
   * A linha principal em uso de um programa que a API não roda (Electron da ponte do chat). Só a linha: a correção dentro
   * dela vem pelo Dependabot, e o teste das fontes confere a linha com o `ponte-chat/package.json`.
   */
  linhaEmUso?: number;
  /** A versão exata em uso de uma ferramenta que não está no CI (o Flutter que gerou os APKs publicados). */
  versaoEmUso?: string;
}

export const INTEGRACOES_EM_USO: IntegracaoEmUso[] = [
  {
    id: 'meta-whatsapp',
    nome: 'WhatsApp · API oficial da Meta',
    tipo: 'mensagens',
    usamos: 'mensagens, modelos de mensagem, webhooks, o número do Mister e o gasto da conta (pricing_analytics e template_analytics)',
    versao: 'v25.0',
    arquivosDaVersao: ['modules/whatsapp/whatsapp-cloud.service.ts', 'modules/mister/mister-numero.service.ts', 'modules/whatsapp/whatsapp-gasto.service.ts'],
  },
  {
    id: 'meta-instagram',
    nome: 'Instagram · Graph API',
    tipo: 'mensagens',
    usamos: 'Direct, comentários e marcações da conta da loja',
    versao: 'v27.0',
    arquivosDaVersao: ['modules/instagram/instagram.ts'],
  },
  {
    id: 'meta-messenger',
    nome: 'Messenger · Graph API',
    tipo: 'mensagens',
    usamos: 'mensagens da página da loja',
    versao: 'v27.0',
    arquivosDaVersao: ['modules/messenger/messenger.ts'],
  },
  {
    id: 'anthropic',
    nome: 'Anthropic · modelos de IA',
    tipo: 'ia',
    usamos: 'o Mister, o robô de atendimento, o copiloto, as marcações do Instagram e a leitura da foto que o cliente manda',
    modelos: ['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5'],
  },
  {
    id: 'ifood',
    nome: 'iFood · API do parceiro',
    tipo: 'marketplaces',
    usamos: 'pedidos, eventos (confirmar, despachar, cancelar), chat e evidências',
    base: 'https://merchant-api.ifood.com.br',
  },
  {
    id: 'mercadopago',
    nome: 'Mercado Pago · Pix',
    tipo: 'pagamentos',
    usamos: 'cobrança Pix, aviso de pagamento e estorno',
    base: 'https://api.mercadopago.com',
  },
  {
    id: 'pagbank',
    nome: 'PagBank · Pix',
    tipo: 'pagamentos',
    usamos: 'cobrança Pix e estorno',
    base: 'https://api.pagseguro.com',
  },
  {
    // Contratação, frente 2 (mig 584): a assinatura do contrato pela internet. Nasce desligada (o presidente liga em
    // Pessoas › Contratação › Ajustes) e só existe com a conta da DMS (env `ZAPSIGN_API_TOKEN`); sem ela, o papel.
    id: 'zapsign',
    nome: 'ZapSign · assinatura eletrônica',
    tipo: 'plataforma',
    usamos: 'o contrato da admissão e o termo de imagem assinados pela internet: criar o documento, consultar a situação e baixar o PDF assinado',
    base: 'https://api.zapsign.com.br',
  },
  {
    // Contratação, frente 2 (mig 585): o registro da admissão no eSocial no modo híbrido (CI-21) — o Regem manda só o
    // S-2190 e o S-2200, assinados com o e-CNPJ da DMS por procuração da empresa; o resto é da contabilidade. Nasce
    // desligado (a empresa liga com a procuração conferida e o teste na produção restrita). Leiaute S-1.3.
    id: 'esocial',
    nome: 'eSocial · webservices do governo',
    tipo: 'fiscal',
    usamos: 'o registro preliminar (S-2190) e a admissão (S-2200) por procuração: enviar o lote, consultar o protocolo e ler as ocorrências',
    versao: 'S-1.3',
    base: 'https://webservices.envio.esocial.gov.br',
  },
  {
    // As notas de compra pela SEFAZ (fase N1, mig 612): o Ambiente Nacional da NF-e, com o certificado A1 da empresa. Nasce
    // desligado (`NOTAS_SEFAZ=1` no serviço da nuvem e a loja ligada pelo presidente). NT 2014.002 (distribuição) e NT 2020.001
    // (manifestação do destinatário).
    id: 'sefaz-ambiente-nacional',
    nome: 'SEFAZ · Ambiente Nacional da NF-e',
    tipo: 'fiscal',
    usamos: 'as notas emitidas contra o CNPJ de cada loja (a distribuição e a consulta pela chave) e as respostas do destinatário (Ciência, Confirmação, Desconhecimento, Operação não realizada)',
    base: 'https://www1.nfe.fazenda.gov.br',
  },
  {
    // A leitura diária do Diário da Justiça (fase G1, mig 621): só consulta, de graça e sem cadastro, até 20 chamadas por minuto.
    // Nasce desligada (`CERTIDOES_E_CAIXAS=1` no serviço da nuvem) e só procura os nomes que o presidente confirmou.
    id: 'diario-da-justica',
    nome: 'CNJ · Diário de Justiça Eletrônico Nacional',
    tipo: 'plataforma',
    usamos: 'as publicações com o nome da empresa, pela consulta pública de comunicações processuais (só leitura)',
    base: 'https://comunicaapi.pje.jus.br',
  },
  {
    // O preço do mercado em Estoque › Preços (fase F1 de Compras, mig 623): arquivos públicos, sem chave. Nasce desligado
    // (`COMPRAS_PRONTAS=1`). O formato é conferido a cada leitura: se mudar, o preço guardado continua com a data dele.
    id: 'conab',
    nome: 'Conab · preços públicos por estado',
    tipo: 'plataforma',
    usamos: 'os dois arquivos abertos de preço (por semana e das Ceasas), lidos uma vez por dia para o Regem inteiro, só nos estados das lojas',
    base: 'https://portaldeinformacoes.conab.gov.br',
  },
  {
    // As avaliações com resposta (fases RC1 e RC2, mig 647). Nasce desligado (`GOOGLE_AVALIACOES=1` no serviço da nuvem, com a credencial da
    // DMS e o acesso aprovado pelo Google) e só o presidente liga cada loja, na página do próprio Google. Nada sai sem o PIN de quem publica.
    id: 'google-perfil-da-empresa',
    nome: 'Google · Perfil da Empresa',
    tipo: 'plataforma',
    usamos: 'as avaliações da loja no Google, guardadas por até 30 dias, e a resposta que a loja publica',
    versao: 'v4',
    base: 'https://mybusiness.googleapis.com',
  },
  {
    // O juro de cada tipo de crédito em Financeiro › Quanto custa o dinheiro (fase CX2, mig 648): dado aberto, sem chave. Nasce desligado
    // (`CAIXA_90_DIAS=1`). O formato é conferido a cada leitura: se mudar, o juro guardado continua com a semana dele, e some da tela com 60 dias.
    id: 'bc-taxa-de-juros',
    nome: 'Banco Central · taxas de juros por instituição',
    tipo: 'plataforma',
    usamos: 'a lista pública das taxas para empresa (ConsultaUnificada do serviço taxaJuros), quatro tipos de crédito, lidos uma vez por dia para o Regem inteiro — só leitura',
    base: 'https://olinda.bcb.gov.br',
  },
  {
    // O dólar com que Mister › IA e uso mostra em reais o que a IA custou (mig 672): dado aberto, sem chave. O formato é conferido a cada leitura: se
    // mudar, a cotação guardada continua com o dia dela, e a tela diz de que dia é.
    id: 'bc-dolar',
    nome: 'Banco Central · dólar PTAX',
    tipo: 'plataforma',
    usamos: 'a cotação de venda do dólar (CotacaoDolarPeriodo do serviço PTAX), lida uma vez por dia para o Regem inteiro — só leitura',
    base: 'https://olinda.bcb.gov.br',
  },
  {
    // O reajuste do ano em Gestão do catálogo › Lucro de cada prato (mig 645): a tabela pública 7060, sem chave. Nasce desligado
    // (`LUCRO_DO_PRATO=1`). O formato é conferido a cada leitura: se mudar, o número guardado continua com o mês dele.
    id: 'ibge',
    nome: 'IBGE · inflação de comer fora por cidade',
    tipo: 'plataforma',
    usamos: 'a inflação da alimentação fora de casa em 12 meses, do país e das regiões em que ela é calculada, lida uma vez por dia para o Regem inteiro',
    base: 'https://servicodados.ibge.gov.br',
  },
  {
    // O ponto oficial pela Secullum (fase P1, mig 588): o Regem SÓ LÊ, com o usuário que a loja criou na Secullum para isso.
    id: 'secullum',
    nome: 'Secullum · Ponto Web (integração externa)',
    tipo: 'plataforma',
    usamos:
      'o ponto oficial da loja: as batidas (FonteDados), o cartão tratado do dia (Batidas), os funcionários, as empresas e o cálculo do mês (Calcular, até 100 por hora por banco) — só leitura',
    base: 'https://pontowebintegracaoexterna.secullum.com.br',
  },
  {
    // A versão exata mora nos Dockerfiles e no CI (`versao-do-node.spec.ts`); o vigia compara o Node que a API roda
    // com a correção de segurança mais nova da linha dele (ERR-291).
    id: 'node',
    nome: 'Node.js · o motor da API, da tela e do servidor da loja',
    tipo: 'plataforma',
    usamos: 'a API e a tela na nuvem (as imagens Docker, na mesma versão exata do CI) e o servidor da loja (o Node que o instalador leva)',
  },
  {
    // Só as 3 linhas estáveis mais novas do Electron recebem correção (docs/tutorial/electron-timelines.md do Electron).
    // A troca de linha chega à loja com o próximo instalador da ponte.
    id: 'electron',
    nome: 'Electron · a ponte do chat no PC da loja',
    tipo: 'plataforma',
    usamos: 'o programa da ponte do chat do iFood e da 99 (`ponte-chat/`), que roda no PC da loja',
    linhaEmUso: 45,
  },
  {
    // Só a versão estável atual do Flutter recebe correção de segurança (a política de segurança do Flutter). Os apps não
    // estão no CI: ao gerar um APK, a versão do `flutter --version` do PC que gera vem para cá (RELEASES.md).
    id: 'flutter',
    nome: 'Flutter · o app de atendimento e o app do entregador',
    tipo: 'plataforma',
    usamos: 'os APKs e os pacotes da Play dos dois apps, gerados no PC da DMS',
    versaoEmUso: '3.50.3',
  },
];

/** A versão da Graph API presa no código, como o teste a acha: `graph.facebook.com/v25.0` ou `VERSAO_PADRAO = 'v27.0'`. */
export const VERSAO_DA_GRAPH_NO_CODIGO = /graph\.(?:facebook|instagram)\.com\/(v\d+\.\d+)|VERSAO_PADRAO\s*=\s*'(v\d+\.\d+)'/g;

/** Um modelo da Anthropic escrito no código. */
export const MODELO_NO_CODIGO = /'(claude-[a-z]+-\d+-\d+)'/g;
