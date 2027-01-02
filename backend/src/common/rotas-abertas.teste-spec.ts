// A31 (toda rota nasce fechada): a rota da API sem guarda de entrada — o guarda que confere quem chama — só passa no
// `toda-rota-com-guarda.spec.ts` se estiver aqui, no grupo do motivo: onde a prova de quem chama acontece, ou por que a rota
// é aberta de propósito. Rota nova sem guarda reprova o teste até alguém pôr o guarda ou decidir, aqui, que ela é aberta.
// Os guardas vão pelo NOME da classe (assim esta lista não importa os módulos); guarda novo também reprova até ser classificado.

/** Os guardas que conferem quem chama: a sessão de pessoa, a da distribuição, o token de aparelho, de integração ou de tela. */
export const GUARDAS_DE_ENTRADA = [
  'JwtAuthGuard',
  'DistribuicaoGuard',
  'DistribuicaoCadastroGuard',
  'SyncTokenGuard',
  'FilaImpressaoGuard',
  'IntegracaoTokenGuard',
  'CredencialDoTotemGuard',
  'TotemTokenGuard',
  'KdsAparelhoGuard',
  'BandejaGuard',
  'PonteChatGuard',
  'TelaSenhasGuard',
  // A porta da IA do dono: o acesso que a IA ganhou na autorização, apresentado no endereço da ligação dele.
  'PortaDaIaGuard',
] as const;

/** Os guardas que só valem DEPOIS de um de entrada (leem o que ele montou: a pessoa, a loja, o aparelho), e os globais.
 *  Sozinhos, não fecham a rota. */
export const GUARDAS_DE_COMPLEMENTO = [
  'RolesGuard',
  'PermissoesGuard',
  'ModuloGuard',
  'DistribuidorGuard',
  'PerfilDistGuard',
  'EmpresaDaLojaGuard',
  'CfThrottlerGuard',
  'CloudOnlyGuard',
  // Página do escritório: a sessão, o ajuste da loja e a vez do dia, antes de o arquivo ser lido. A rota continua aberta, e o serviço confere a sessão de novo.
  'PodeMandarDeVolta',
  // O aplicativo do Mister: a sessão já conferida tem de ser a do aplicativo (a da tela não entra por ali).
  'SoDoAppDoMisterGuard',
] as const;

export type GrupoDeRotasAbertas = { motivo: string; rotas: readonly string[] };

/** As rotas abertas de propósito, no formato do `rotasComGuardas` ("POST /api/v1/x/{id}"), agrupadas pelo motivo. */
export const ROTAS_ABERTAS: readonly GrupoDeRotasAbertas[] = [
  {
    motivo:
      'Porta de entrada de pessoa: confere a senha, o PIN ou o código de quem entra, com limite de tentativas. O sair encerra a sessão do token que vier.',
    rotas: [
      'POST /api/v1/atendimento/app/entrar',
      'POST /api/v1/auth/login',
      'POST /api/v1/auth/logout',
      'POST /api/v1/auth/pin',
      'POST /api/v1/auth/reenviar-codigo',
      'POST /api/v1/auth/register',
      'POST /api/v1/auth/verificar-cadastro',
      'POST /api/v1/distribuicao/login',
    ],
  },
  {
    motivo:
      'Entrada no aplicativo do Mister, fechada até `APP_DO_MISTER=1` e a empresa liberada: o código que chega ao WhatsApp já ligado da pessoa, com limite de tentativas, ou a assinatura da chave que só aquele celular tem. A resposta é a mesma para o número que existe e o que não existe.',
    rotas: [
      'POST /api/v1/publico/mister/app/codigo',
      'POST /api/v1/publico/mister/app/desafio',
      'POST /api/v1/publico/mister/app/entrar',
      'POST /api/v1/publico/mister/app/sessao',
    ],
  },
  {
    motivo:
      'Cria o primeiro usuário da distribuição com o segredo de instalação (cabeçalho `x-bootstrap-secret`); com um usuário criado, não cria mais.',
    rotas: [
      'POST /api/v1/distribuicao/bootstrap',
    ],
  },
  {
    motivo:
      'Pareamento de aparelho e ativação do servidor da loja: confere o código de uso único ou a chave da licença, conferidos no serviço, com limite por minuto.',
    rotas: [
      'POST /api/v1/provisionamento/ativar',
      'POST /api/v1/provisionamento/instalar',
      'POST /api/v1/provisionamento/reautorizar/confirmar',
      'POST /api/v1/provisionamento/reautorizar/solicitar',
      'POST /api/v1/provisionamento/reautorizar/verificar',
      'POST /api/v1/provisionamento/verificar',
      'POST /api/v1/publico/terminal/parear',
    ],
  },
  {
    motivo:
      'Repasse do totem à nuvem do GoGeM (`TotemNuvemController`): quem confere é ela, pelo `X-Device-Token` que o repasse leva; o pareamento vem antes do token.',
    rotas: [
      'ALL /api/v1/dispositivos/heartbeat',
      'ALL /api/v1/kiosk/latest',
      'ALL /api/v1/pagamentos/estorno',
      'ALL /api/v1/pagamentos/pix',
      'ALL /api/v1/pagamentos/pix/{id}',
      'ALL /api/v1/pagamentos/pix/{id}/cancelar',
      'ALL /api/v1/pagamentos/point',
      'ALL /api/v1/pagamentos/point/{id}',
      'ALL /api/v1/pagamentos/point/{id}/cancelar',
      'ALL /api/v1/pagamentos/status/{orderId}',
      'ALL /api/v1/publico/dispositivos/parear',
      'ALL /api/v1/telemetria/evento',
    ],
  },
  {
    motivo:
      'Robô de atendimento: a senha do robô no cabeçalho `x-regem-robo-segredo`, conferida no serviço (`common/segredo-robo.ts`); a loja pela chave do número.',
    rotas: [
      'GET /api/v1/publico/bot/cardapio',
      'GET /api/v1/publico/bot/cloud/midia',
      'GET /api/v1/publico/bot/instrucoes',
      'GET /api/v1/publico/bot/loja',
      'GET /api/v1/publico/bot/midia',
      'GET /api/v1/publico/bot/pedido',
      'GET /api/v1/publico/bot/pedido-status',
      'GET /api/v1/publico/bot/pedidos',
      'GET /api/v1/publico/bot/promocoes',
      'GET /api/v1/publico/bot/resolver',
      'GET /api/v1/publico/bot/taxa',
      'POST /api/v1/publico/bot/cloud/enviar',
      'POST /api/v1/publico/bot/cloud/template',
      'POST /api/v1/publico/bot/pedido/cancelar',
      'POST /api/v1/publico/bot/pedido/entrega',
      'POST /api/v1/publico/bot/pedido/itens',
      'POST /api/v1/publico/bot/pedido/nome',
      'POST /api/v1/publico/bot/pedido/pagamento',
      'POST /api/v1/publico/bot/pedido/recado-da-cozinha',
      'POST /api/v1/publico/bot/pedido/recado-da-entrega',
      'POST /api/v1/publico/bot/pedido/registrar',
      'POST /api/v1/publico/bot/pedido/resumo',
      'POST /api/v1/publico/bot/responder',
      'POST /api/v1/publico/bot/voz',
    ],
  },
  {
    motivo:
      'Aviso de plataforma: a assinatura ou o segredo dela conferido no recebimento (Meta, Evolution, Stripe, 99, Cardápio Web, Mercado Pago), o desafio de verificação da Meta, ou o pagamento consultado de novo no gateway (PagBank).',
    rotas: [
      'GET /api/v1/publico/instagram/webhook',
      'GET /api/v1/publico/messenger/webhook',
      'GET /api/v1/publico/whatsapp/cloud/webhook',
      'POST /api/v1/integracoes/99food/webhook',
      'POST /api/v1/integracoes/cardapio-web/webhook',
      'POST /api/v1/publico/cardapio/pagamento/mercadopago/webhook',
      'POST /api/v1/publico/cardapio/pagamento/pagbank/webhook',
      'POST /api/v1/publico/instagram/webhook',
      'POST /api/v1/publico/messenger/webhook',
      'POST /api/v1/publico/stripe/webhook',
      'POST /api/v1/publico/whatsapp/cloud/webhook',
      'POST /api/v1/publico/whatsapp/evolution/webhook',
    ],
  },
  {
    motivo:
      'Volta da autorização na plataforma: o `state` gerado na ida é conferido antes de gravar a ligação.',
    rotas: [
      'GET /api/v1/integracoes/cardapio-web/oauth/callback',
      'GET /api/v1/publico/instagram/retorno',
      'GET /api/v1/publico/messenger/retorno',
    ],
  },
  {
    motivo:
      'Autorização de aplicativo parceiro e DMS ID: a credencial do aplicativo e o código vão na chamada e são conferidos no serviço.',
    rotas: [
      'POST /api/v1/integracao/autorizacao/pedido',
      'POST /api/v1/integracao/autorizacao/token',
      'POST /api/v1/integracao/dms-id/ligacao',
    ],
  },
  {
    motivo:
      'Metadados públicos da porta de integração (RFC 9728) e o manifesto DMS: descrevem a porta, sem dado de loja.',
    rotas: [
      'GET /.well-known/dms-manifesto',
      'GET /.well-known/oauth-protected-resource/api/v1/integracao',
    ],
  },
  {
    motivo:
      'A IA do dono (fase VI3), fechada até `IA_DO_DONO=1`. A descoberta (RFC 9728 e 8414) só diz endereços, iguais para a ligação que existe e a que não existe. A troca confere o código, ou a renovação, com o PKCE, o endereço de volta e o recurso; quem chama é o servidor da IA, sem sessão.',
    rotas: [
      'GET /.well-known/oauth-authorization-server/api/v1/conector',
      'GET /.well-known/oauth-protected-resource/api/v1/conector/{codigo}',
      'POST /api/v1/conector/token',
    ],
  },
  {
    motivo:
      'Cardápio público da loja: a loja pelo token do cardápio no endereço. O que é do cliente (conta, pedidos, saldo, pontos, endereços, recorrências, resgates) só com o `clienteToken` que o Regem assina depois do código, conferido no serviço; o resto é o que a vitrine mostra.',
    rotas: [
      'DELETE /api/v1/publico/cardapio/{token}/cliente/endereco/{id}',
      'GET /api/v1/publico/cardapio/{token}',
      'GET /api/v1/publico/cardapio/{token}/agendado/janelas',
      'GET /api/v1/publico/cardapio/{token}/cashback',
      'GET /api/v1/publico/cardapio/{token}/cliente',
      'GET /api/v1/publico/cardapio/{token}/cliente/link/{slug}',
      'GET /api/v1/publico/cardapio/{token}/cliente/notificacoes',
      'GET /api/v1/publico/cardapio/{token}/cliente/presentes',
      'GET /api/v1/publico/cardapio/{token}/cliente/privacidade',
      'GET /api/v1/publico/cardapio/{token}/clube/regras',
      'GET /api/v1/publico/cardapio/{token}/cupons-disponiveis',
      'GET /api/v1/publico/cardapio/{token}/fidelidade/premios',
      'GET /api/v1/publico/cardapio/{token}/para-voce',
      'GET /api/v1/publico/cardapio/{token}/peca-tambem',
      'GET /api/v1/publico/cardapio/{token}/pedido/{id}',
      'GET /api/v1/publico/cardapio/{token}/pedidos',
      'GET /api/v1/publico/cardapio/{token}/pontos',
      'GET /api/v1/publico/cardapio/{token}/promos',
      'GET /api/v1/publico/cardapio/{token}/recorrencias',
      'GET /api/v1/publico/cardapio/{token}/ultimo-pedido',
      'POST /api/v1/publico/cardapio/{token}/atendimento',
      'POST /api/v1/publico/cardapio/{token}/cashback/resgatar',
      // O contador de quem chegou por um assistente de IA (mig 655): só um nome de uma lista fechada, nada de pessoa.
      'POST /api/v1/publico/cardapio/{token}/chegada-assistente',
      'POST /api/v1/publico/cardapio/{token}/cliente/aniversario',
      'POST /api/v1/publico/cardapio/{token}/cliente/aniversario/agora-nao',
      'POST /api/v1/publico/cardapio/{token}/cliente/clube/album',
      'POST /api/v1/publico/cardapio/{token}/cliente/clube/meta',
      'POST /api/v1/publico/cardapio/{token}/cliente/endereco',
      'POST /api/v1/publico/cardapio/{token}/cliente/endereco/{id}/principal',
      'POST /api/v1/publico/cardapio/{token}/cliente/esquecer',
      'POST /api/v1/publico/cardapio/{token}/cliente/identificar',
      'POST /api/v1/publico/cardapio/{token}/cliente/link',
      'POST /api/v1/publico/cardapio/{token}/cliente/notificacoes/lidas',
      'POST /api/v1/publico/cardapio/{token}/cliente/otp/confirmar',
      'POST /api/v1/publico/cardapio/{token}/cliente/otp/enviar',
      'POST /api/v1/publico/cardapio/{token}/cliente/pedido/{pedidoId}/solicitar-alteracao',
      'POST /api/v1/publico/cardapio/{token}/cliente/pedido/{pedidoId}/solicitar-cancelamento',
      'POST /api/v1/publico/cardapio/{token}/cliente/pedir-de-novo/{pedidoId}',
      'POST /api/v1/publico/cardapio/{token}/cliente/privacidade',
      'POST /api/v1/publico/cardapio/{token}/cliente/promocoes',
      'POST /api/v1/publico/cardapio/{token}/cupom',
      'POST /api/v1/publico/cardapio/{token}/entrega',
      'POST /api/v1/publico/cardapio/{token}/evento',
      'POST /api/v1/publico/cardapio/{token}/fidelidade/resgatar',
      'POST /api/v1/publico/cardapio/{token}/interacoes',
      'POST /api/v1/publico/cardapio/{token}/pedido',
      'POST /api/v1/publico/cardapio/{token}/pedido/{id}/cancelar',
      'POST /api/v1/publico/cardapio/{token}/pedido/{id}/cheguei',
      'POST /api/v1/publico/cardapio/{token}/pedido/{id}/horario',
      'POST /api/v1/publico/cardapio/{token}/pedido/{id}/pagar',
      'POST /api/v1/publico/cardapio/{token}/pedido/{id}/verificar-pagamento',
      'POST /api/v1/publico/cardapio/{token}/recorrencias/{id}/{acao}',
    ],
  },
  {
    motivo:
      'Página aberta por link: o token, o código ou o id no endereço é sorteado e não dá para adivinhar (acompanhar o pedido, a nota, o prêmio, a saída do entregador, o link do Mister — autorizar pede o PIN —, a vaga, a admissão, a página do trabalhador, a cópia dos dados da pessoa — abrir pede o código —, o clique da campanha, o horário da entrevista — a página não diz o nome da pessoa), com limite por minuto.',
    rotas: [
      'GET /api/v1/clube/premio/{codigo}',
      'GET /api/v1/publico/admissao/{codigo}',
      'GET /api/v1/publico/avaliacao/{id}',
      'GET /api/v1/publico/campanha/r/{id}',
      'GET /api/v1/publico/dados/{endereco}',
      'GET /api/v1/publico/despacho/{token}',
      'GET /api/v1/publico/entrevista/{codigo}',
      'GET /api/v1/publico/mister/link/{codigo}',
      'GET /api/v1/publico/mister/relatorio/{codigo}',
      'GET /api/v1/publico/mister/relatorio/{codigo}/pdf',
      'GET /api/v1/publico/pacote/{endereco}',
      'GET /api/v1/publico/pacote/{endereco}/arquivos/{id}',
      'GET /api/v1/publico/pacote/{endereco}/tudo',
      'GET /api/v1/publico/relacionamento/r/{id}',
      'GET /api/v1/publico/trabalhador/{codigo}',
      'GET /api/v1/publico/trabalhador/{codigo}/contas/{id}',
      'GET /api/v1/publico/trabalhador/{codigo}/contas/{id}/recibo',
      'GET /api/v1/publico/trabalhador/{codigo}/saude',
      'GET /api/v1/publico/vagas/{codigo}',
      'GET /api/v1/rastreio/{token}',
      'GET /api/v1/rastreio/{token}/avaliacao',
      'GET /api/v1/rastreio/{token}/meta',
      'GET /api/v1/rastreio/{token}/premio',
      'GET /api/v1/rastreio/{token}/selo',
      'POST /api/v1/clube/premio/{codigo}/revelar',
      'POST /api/v1/publico/admissao/{codigo}',
      'POST /api/v1/publico/admissao/{codigo}/documento',
      'POST /api/v1/publico/dados/{endereco}/abrir',
      'POST /api/v1/publico/despacho/{token}',
      'POST /api/v1/publico/entrevista/{codigo}',
      'POST /api/v1/publico/entrevista/{codigo}/nao-posso',
      'POST /api/v1/publico/mister/link/{codigo}/autorizar',
      'POST /api/v1/publico/mister/link/{codigo}/nao-autorizar',
      'POST /api/v1/publico/pacote/{endereco}/abrir',
      'POST /api/v1/publico/pacote/{endereco}/codigo',
      'POST /api/v1/publico/pacote/{endereco}/contato',
      'POST /api/v1/publico/pacote/{endereco}/guias',
      'POST /api/v1/publico/pacote/{endereco}/outro-link',
      'POST /api/v1/publico/pacote/{endereco}/pergunta',
      'POST /api/v1/publico/pacote/{endereco}/recebi',
      'POST /api/v1/publico/trabalhador/{codigo}/contas/{id}/confirmar',
      'POST /api/v1/publico/trabalhador/{codigo}/contas/{id}/duvida',
      'POST /api/v1/publico/trabalhador/{codigo}/convocacoes/{id}',
      'POST /api/v1/publico/trabalhador/{codigo}/ofertas/{id}',
      'POST /api/v1/publico/trabalhador/{codigo}/saude/{que}/{id}/confirmar',
      'POST /api/v1/publico/vagas/{codigo}/abertura',
      'POST /api/v1/publico/vagas/{codigo}/ficha',
      'POST /api/v1/rastreio/{token}/avaliacao',
      'POST /api/v1/rastreio/{token}/premio/revelar',
    ],
  },
  {
    motivo:
      'Imagem gravada no disco do servidor da loja, como o arquivo público da nuvem: o nome é sorteado e o caminho é conferido no serviço.',
    rotas: [
      'GET /api/v1/publico/midia/{tenant}/{arquivo}',
    ],
  },
  {
    motivo:
      'Infraestrutura: a saúde da API, o sinal e a versão para o servidor da loja, e a identidade da empresa antes do login (só o que a fachada já mostra).',
    rotas: [
      'GET /api/v1/edge/handshake',
      'GET /api/v1/edge/update-check',
      'GET /api/v1/health',
      'GET /api/v1/ping',
      'GET /api/v1/publico/workspace',
      'GET /api/v1/publico/workspace/local',
    ],
  },
  {
    motivo:
      'Erro da atualização do servidor da loja e erro de tela: só registra, com limite por minuto.',
    rotas: [
      'POST /api/v1/edge/telemetria-cliente',
      'POST /api/v1/edge/telemetria/erro',
    ],
  },
  {
    motivo:
      'Vigia de código: a chave do vigia no cabeçalho `X-Regem-Vigia-Token`, conferida no serviço.',
    rotas: [
      'GET /api/v1/vigia/erros',
      'GET /api/v1/vigia/memoria',
      'POST /api/v1/vigia/voltas',
    ],
  },
  {
    motivo:
      'O relato da política de segurança da tela: o navegador manda sozinho, sem login. Só conta a diretiva, a origem do que saiu e a primeira parte do caminho; limite por IP só desta rota e teto de linhas novas por dia.',
    rotas: [
      'POST /api/v1/csp/relato',
    ],
  },
];
