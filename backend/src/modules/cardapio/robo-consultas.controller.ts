import { Controller, Get, Headers, Optional, Query } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { CloudOnly } from '../../common/cloud-only.decorator';
import { CABECALHO_SEGREDO_ROBO, segredoDaChamada } from '../../common/segredo-robo';
import { CardapioService } from './cardapio.service';
import { buscarNoCardapio, pontoDaLocalizacao, resumoDaLoja, taxaDoBairro, taxaDoEndereco } from './robo-consultas';
import { categoriasPorPapel, procurarNoCardapio } from './robo-busca';
import { comMaisPedidos, maisPedidosDoMenu } from './robo-mais-pedidos';
import { bebidaNaBusca } from './robo-bebida';
import { bandeirasDoTipo, pagamentosDoMenu } from './robo-bandeiras';
import { formasDePagarPorTipo } from './robo-pedido';
import { aplicarNoResumo } from './situacao-da-loja';
import { aplicativoPerguntado, respostaDoAplicativo, type AplicativoPerguntado, type NoAplicativo } from './situacao-no-aplicativo';
import { SituacaoNoAplicativoService } from './situacao-no-aplicativo.service';
import { situacaoAgoraParaAsInstrucoes } from './situacao-agora';
import { balcaoNoResumo } from './balcao';
import { fluxoComFerramentas26, instrucoesDoChat, instrucoesDoDirect, instrucoesDoMessenger, instrucoesDosComentarios, instrucoesDoRobo } from './robo-instrucoes';
import { ehChaveDeTeste, ehChaveDoChat, ehChaveDoComentario, ehChaveDoDirect, ehChaveDoMessenger } from '../../common/conversa-do-robo';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS CONSULTAS DO ROBÔ (n8n) — Fase 2 do robô de WhatsApp. Resumo da loja, busca no cardápio e taxa por bairro, da
// MESMA fonte do cardápio online (`menu`). Senha do robô no cabeçalho `x-regem-robo-segredo`; a loja pela chave que
// o n8n recebeu (instância da Evolution ou phoneNumberId da API oficial). Só na nuvem.
@Controller('publico/bot')
@CloudOnly()
export class RoboConsultasController {
  constructor(
    private readonly service: CardapioService,
    // A loja no iFood ou na 99 conferida na hora (05/12/2026). Opcional: sem ela, o `noAplicativo` diz "não deu para conferir".
    @Optional() private readonly situacaoNoAplicativo?: SituacaoNoAplicativoService,
  ) {}

  private async cardapio(segredo: string, instancia?: string, phoneNumberId?: string) {
    const token = await this.service.tokenDaLojaDoRobo(segredo, instancia, phoneNumberId);
    return { token, menu: await this.service.menu(token) };
  }

  @Get('loja')
  @Throttle({ default: { ttl: 60000, limit: 240 } })
  async loja(
    @Query('instancia') instancia?: string,
    @Query('phoneNumberId') phoneNumberId?: string,
    @Query('secret') secret?: string,
    @Headers(CABECALHO_SEGREDO_ROBO) segredo?: string,
    // A bandeira que o cliente perguntou (o `bandeira` do consultar_loja; vazio = não perguntou) — 03/12/2026.
    @Query('bandeira') bandeira?: string,
    // O aplicativo que o cliente perguntou se está aberto (o `aplicativo` do consultar_loja: iFood ou 99; vazio = não
    // perguntou) — 05/12/2026, `situacao-no-aplicativo.ts`. Só com ele o Regem confere o aplicativo na hora.
    @Query('aplicativo') aplicativo?: string,
  ) {
    const { token, menu } = await this.cardapio(segredoDaChamada(segredo, secret), instancia, phoneNumberId);
    const resumo = resumoDaLoja(menu, this.service.linkDoCardapio(token));
    const perguntado = aplicativoPerguntado(aplicativo);
    // A loja está atendendo AGORA (15/11): o horário do cardápio é dado fixo — confere a 99, a pausa do Regem e o servidor
    // da loja; fechada pelos aplicativos dentro do horário = `abertaAgora` false (`situacao-da-loja.ts`).
    const [conferida, agora, avisoDeChegada, formasDoCadastro, noAplicativo, avisoNoInicio, balcao] = await Promise.all([
      this.service.situacaoConferida(token, resumo.abertaAgora && !resumo.pausadaPelaLoja),
      // O tempo de espera AGORA (26/11, `tempo-de-espera.ts`): com a cozinha mais lenta que o normal, a faixa de agora junto
      // do tempo configurado; sem isso, nada (vale o configurado).
      this.service.tempoDeEsperaAgora(token),
      // O aviso "chegando" (F6 da 10ª rodada, 03/12): a loja usa o app do entregador e tem por onde mandar. Falha: nada.
      this.service.avisoDeChegadaDaLoja(token),
      // As formas com as bandeiras marcadas (03/12/2026, `robo-bandeiras.ts`). Falha: null — sem as bandeiras.
      this.service.formasDePagamentoDoRobo(token),
      // A loja no aplicativo perguntado, conferida na hora (05/12/2026). Sem pergunta, nada; falha = "não deu para conferir".
      perguntado ? this.noAplicativo(token, perguntado) : Promise.resolve(null),
      // O "Avisar no início" (F2b do tempo estimado, mig 561): a loja ligou e a cozinha está na alta demanda agora. Falha: false.
      this.service.avisoNoInicioAgora(token),
      // O balcão depois dos pedidos (mig 652): o horário dele e se está vendendo agora. Sem cadastro ou sem ler: null.
      this.service.balcaoDoRobo(token),
    ]);
    // + as formas de pagar de cada tipo, como saem no fechamento ("Cartão na retirada — débito ou crédito na maquininha" — B2 da
    // avaliação, 02/12/2026), e as bandeiras de cada forma de cartão e de vale, com a resposta para a perguntada.
    const formas = formasDePagarPorTipo(menu);
    const bandeirasDe = (tipo: 'entrega' | 'retirada') => bandeirasDoTipo(formasDoCadastro, pagamentosDoMenu(menu), tipo, String(bandeira ?? '').slice(0, 40));
    const comAgora = {
      ...resumo,
      atende: {
        ...resumo.atende,
        entrega: resumo.atende.entrega
          ? {
              ...resumo.atende.entrega,
              formasDePagar: formas.entrega,
              ...bandeirasDe('entrega'),
              ...(agora.entrega ? { tempoAgora: agora.entrega } : {}),
              ...(avisoDeChegada ? { avisoDeChegada } : {}),
            }
          : resumo.atende.entrega,
        retirada: resumo.atende.retirada
          ? {
              ...resumo.atende.retirada,
              formasDePagar: formas.retirada,
              ...bandeirasDe('retirada'),
              ...(agora.retirada ? { tempoAgora: agora.retirada } : {}),
            }
          : resumo.atende.retirada,
      },
    };
    // + as categorias por papel (bebidas, sobremesas, porções): o que oferecer no fim do pedido (F2).
    const aplicado = aplicarNoResumo(comAgora, conferida);
    return {
      ...aplicado,
      categoriasParaOferecer: categoriasPorPapel(menu),
      ...(noAplicativo ? { noAplicativo } : {}),
      ...(balcao ? { balcao: balcaoNoResumo(balcao) } : {}),
      // Só com a loja aberta agora (o horário e a conferência): o aviso é do começo de um pedido que pode ser feito agora.
      ...(avisoNoInicio && aplicado.abertaAgora === true ? { avisoNoInicio: true } : {}),
    };
  }

  /** O `noAplicativo`: a loja no iFood ou na 99 agora. Nunca derruba o `consultar_loja` — falhou, "não deu para conferir". */
  private async noAplicativo(token: string, p: AplicativoPerguntado): Promise<NoAplicativo> {
    try {
      const loja = await this.service.lojaDoCardapio(token);
      if (loja && this.situacaoNoAplicativo) return await this.situacaoNoAplicativo.responder(loja.tenantId, loja.unidadeId, p);
    } catch {
      /* cai no "não deu para conferir" */
    }
    return respostaDoAplicativo(p, null, new Date());
  }

  // Com texto: a busca da F2 (robo-busca.ts) — os que LEVAM (ficha > descrição > nome), onde entra como ADICIONAL (com o
  // preço), os combos e o link direto do produto. Sem texto: as categorias com os itens (o "o que tem aí?"), como antes.
  // As duas levam os mais pedidos da loja nos últimos 30 dias, quando há o dado (`robo-mais-pedidos.ts` — 03/12/2026).
  @Get('cardapio')
  @Throttle({ default: { ttl: 60000, limit: 240 } })
  async cardapioBusca(
    @Query('busca') busca?: string,
    @Query('instancia') instancia?: string,
    @Query('phoneNumberId') phoneNumberId?: string,
    @Query('secret') secret?: string,
    @Headers(CABECALHO_SEGREDO_ROBO) segredo?: string,
  ) {
    const { token, menu } = await this.cardapio(segredoDaChamada(segredo, secret), instancia, phoneNumberId);
    const texto = String(busca ?? '').slice(0, 80);
    const maisPedidos = this.service.maisVendidosDoRobo(token).then((v) => maisPedidosDoMenu(menu, v));
    if (!texto.trim()) return comMaisPedidos(buscarNoCardapio(menu, ''), await maisPedidos);
    const dados = await this.service.dadosDaBuscaDoRobo(token);
    // A bebida que saiu do cardápio digital não aparece aqui: sem o motivo, o atendente diria que a loja não tem (AP4).
    const bebida = bebidaNaBusca(menu, texto);
    const achados = comMaisPedidos(
      procurarNoCardapio(menu, texto, { ...dados, linkDoProduto: (id) => this.service.linkDoProduto(token, id) }),
      await maisPedidos,
    );
    return bebida ? { ...achados, bebidaAlcoolica: bebida } : achados;
  }

  @Get('taxa')
  @Throttle({ default: { ttl: 60000, limit: 240 } })
  async taxa(
    @Query('bairro') bairro?: string,
    @Query('instancia') instancia?: string,
    @Query('phoneNumberId') phoneNumberId?: string,
    @Query('secret') secret?: string,
    @Headers(CABECALHO_SEGREDO_ROBO) segredo?: string,
    // Item 4 (27/11): na loja por distância ou por área no mapa, o endereço (rua e número) ou a localização do WhatsApp
    // ("[localização] lat,lng") passam pela MESMA conta do cardápio e do `definir_entrega` — sem montar pedido.
    @Query('rua') rua?: string,
    @Query('numero') numero?: string,
    @Query('localizacao') localizacao?: string,
  ) {
    const { token, menu } = await this.cardapio(segredoDaChamada(segredo, secret), instancia, phoneNumberId);
    const porPonto = menu?.loja?.areaModo === 'raio' || menu?.loja?.areaModo === 'mapa';
    const ponto = pontoDaLocalizacao(localizacao);
    const r = String(rua ?? '').trim().slice(0, 120);
    const n = String(numero ?? '').trim().slice(0, 20);
    if (porPonto && (ponto || (r && n))) {
      const cfg = await this.service.resolver(token);
      // O bairro que o cliente disse entra na busca da rua e, sem a rua no mapa, decide a área (ERR-1873).
      const b = String(bairro ?? '').trim().slice(0, 80);
      const t = await this.service.taxaDeEntrega(cfg, ponto ? { lat: ponto.lat, lng: ponto.lng } : { rua: r, numero: n, bairro: b || undefined }, 0);
      return taxaDoEndereco(menu, t, b || null);
    }
    // Área no mapa e só o bairro ("entregam no bairro X?" — ERR-1873): o bairro INTEIRO numa área (22/12/2026: o bairro
    // cortado pelas áreas não vale), ou a lista de bairros da loja, responde; sem os dois, pede a rua ou a localização —
    // nunca "não entregamos" só pelo bairro.
    const soBairro = String(bairro ?? '').trim().slice(0, 80);
    if (menu?.loja?.areaModo === 'mapa' && soBairro) {
      const cfg = await this.service.resolver(token);
      const achou = await this.service.areaPeloBairro(cfg, soBairro);
      const t = {
        taxaCheia: achou.taxa,
        alemDaUltimaFaixa: false,
        semLocalizacao: !achou.peloBairro,
        km: null,
        area: achou.area,
        peloBairro: achou.peloBairro,
        // O bairro cortado pelas áreas (22/12/2026): "só parte do bairro" na resposta.
        coberturaDoBairro: achou.cobertura,
      };
      return taxaDoEndereco(menu, t, soBairro, { soOBairro: true });
    }
    return taxaDoBairro(menu, String(bairro ?? '').slice(0, 80), { localizacao: !!ponto, rua: !!r });
  }

  // As instruções do agente (a "mensagem do sistema") para o fluxo do n8n que pede — robo-instrucoes.ts. Uma por
  // conversa: o limite acompanha o das outras consultas.
  @Get('instrucoes')
  @Throttle({ default: { ttl: 60000, limit: 240 } })
  async instrucoes(
    @Query('fluxo') fluxo?: string,
    @Query('instancia') instancia?: string,
    @Query('phoneNumberId') phoneNumberId?: string,
    @Query('secret') secret?: string,
    @Headers(CABECALHO_SEGREDO_ROBO) segredo?: string,
    // A versão do fluxo do n8n (27/11): a 2.6 tem `promocoes_da_loja` e a taxa por endereço — só ela recebe o texto delas.
    @Query('versaoDoFluxo') versaoDoFluxo?: string,
  ) {
    const { token, menu } = await this.cardapio(segredoDaChamada(segredo, secret), instancia, phoneNumberId);
    const loja = (menu as any)?.loja?.nome ?? null;
    // O perfil do atendente virtual (mig 380): o do canal — o de fora do horário quando a equipe não está — e o jeito da
    // loja, logo depois da abertura. Falha ao ler = as instruções de hoje (o serviço nunca rejeita).
    // Os assuntos que não são pedido (mig 381): a seção do canal (fornecedor, vaga, parceria), quando a loja escolheu
    // algum. Falha ao ler = as instruções de hoje (o serviço nunca rejeita).
    // O Direct do Instagram (mig 378): a chave `ig:` recebe as instruções do Direct — sem as ferramentas de telefone.
    // A conversa de TESTE do atendente (mig 382): a chave `teste:` recebe as instruções do CANAL que o teste imita, com o
    // perfil dele — o de fora do horário com "simular fora do horário" (a mesma função do caminho de verdade, V74).
    // O que a loja ensinou (mig 382): a seção em TODOS os canais, quando há itens. Falha ao ler = as instruções de hoje.
    // O CHAT DO iFOOD E DA 99 (F5, mig 383): a chave `chat:` recebe as instruções do chat (a trava da plataforma, o pedido no
    // campo `pedido`), com o perfil do canal `chat`; os assuntos que não são pedido (F3) não se aplicam no chat. O teste do
    // chat (`teste:` com o canal `chat`) recebe as mesmas, dizendo que no teste não há pedido.
    // Os COMENTÁRIOS dos posts do Instagram (F6, mig 384): a chave `cm:` recebe as instruções dos comentários (públicos: curto,
    // sem link nem contato), com o perfil do canal `comentarios`; os assuntos que não são pedido (F3) não se aplicam.
    const semPid = !String(phoneNumberId ?? '').trim();
    const teste = semPid && ehChaveDeTeste(instancia) ? await this.service.testeDoRobo(instancia) : null;
    const chat = semPid && ehChaveDoChat(instancia) ? await this.service.chatDoRobo(instancia) : null;
    // O MESSENGER do Facebook (mig 386): a chave `fb:` recebe as instruções do Messenger (como as do Direct, sem as
    // ferramentas de telefone), com o perfil do canal `messenger` e os assuntos que não são pedido perguntando o contato.
    const comentario = semPid && ehChaveDoComentario(instancia);
    const messenger = semPid && ehChaveDoMessenger(instancia);
    const canal = teste
      ? teste.canal
      : chat
        ? 'chat'
        : comentario
          ? 'comentarios'
          : messenger
            ? 'messenger'
            : ehChaveDoDirect(instancia)
              ? 'direct'
              : 'whatsapp';
    const [jeito, assuntos, conhecimento, printAjuda, pedidoAgendado] = await Promise.all([
      this.service.jeitoDoAtendenteDoRobo(token, canal, { foraDoHorario: teste?.foraDoHorario === true }),
      canal === 'chat' || canal === 'comentarios' ? Promise.resolve('') : this.service.assuntosDoAtendenteDoRobo(token, canal),
      this.service.conhecimentoDoRobo(token),
      // O print de ajuda (mig 442, D3): só no WhatsApp (as instruções do Direct, do Messenger, do chat e dos comentários não o usam).
      canal === 'whatsapp' ? this.service.printDeAjudaDoRobo(token) : Promise.resolve(false),
      // O pedido agendado (mig 455, D4c): só no WhatsApp, onde o robô monta e registra o pedido.
      canal === 'whatsapp' ? this.service.agendadoDoRobo(token) : Promise.resolve(false),
    ]);
    if (canal === 'comentarios') return instrucoesDosComentarios({ loja, jeito, conhecimento }, fluxo);
    if (canal === 'chat') return instrucoesDoChat({ loja, jeito, conhecimento, plataforma: chat?.plataforma ?? 'ifood', teste: !!teste }, fluxo);
    if (canal === 'messenger') return instrucoesDoMessenger({ loja, jeito, assuntos, conhecimento }, fluxo);
    if (canal === 'direct') return instrucoesDoDirect({ loja, jeito, assuntos, conhecimento }, fluxo);
    // A situação da loja AGORA (27/11, ERR-629): o que está aberto e as formas de pagamento, lidos nesta mensagem com o
    // veredito conferido — a mesma do `consultar_loja`. Falhou a conferência: o bloco sai só com o cardápio (nunca derruba
    // as instruções).
    // A mesma entrada do `consultar_loja`: aberta pelo horário e sem a loja fechada à mão nem pausada (`resumoDaLoja`).
    const abertaParaConferir = !!(menu as any)?.abertaAgora && (menu as any)?.loja?.aberto !== false && !(menu as any)?.pausa;
    const [conferida, balcao] = await Promise.all([
      this.service.situacaoConferida(token, abertaParaConferir).catch(() => null),
      this.service.balcaoDoRobo(token),
    ]);
    const agora = situacaoAgoraParaAsInstrucoes(menu, conferida, new Date(), balcao);
    return instrucoesDoRobo(
      { loja, jeito, assuntos, conhecimento, printAjuda, pedidoAgendado, ferramentas26: fluxoComFerramentas26(versaoDoFluxo), agora },
      fluxo,
    );
  }
}
