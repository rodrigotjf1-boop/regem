// O QUE O REGEM RESPONDE ao app, nas formas do contrato (App F1). Quem decide o que a pessoa vê, o que pede o PIN e o que cada botão faz é
// o Regem; aqui só se lê. Campo que falta vira null, nunca zero: "sem dado" não é "nada vendido".

typedef Json = Map<String, dynamic>;

/// O id que vale como "todas as lojas da pessoa".
const kTodas = 'todas';

List<Json> _lista(Object? v) => v is List ? [for (final x in v) if (x is Json) x] : const [];
String? _texto(Object? v) => v is String && v.trim().isNotEmpty ? v : null;
int? _inteiro(Object? v) => v is num ? v.round() : null;
DateTime? _instante(Object? v) => v is String ? DateTime.tryParse(v) : null;
List<String> _textos(Object? v) => v is List ? [for (final x in v) if (x is String) x] : const [];

class Loja {
  final String id, nome;
  const Loja(this.id, this.nome);
  factory Loja.de(Json j) => Loja(j['id'] as String, j['nome'] as String? ?? '');
  Json paraGuardar() => {'id': id, 'nome': nome};
}

/// Uma empresa do número, com o registro deste celular nela.
class EmpresaNoCelular {
  final String aparelhoId, empresa, nivel, nivelNome;
  final List<Loja> lojas;
  const EmpresaNoCelular({required this.aparelhoId, required this.empresa, required this.nivel, required this.nivelNome, required this.lojas});
  factory EmpresaNoCelular.de(Json j) => EmpresaNoCelular(
        aparelhoId: j['aparelhoId'] as String,
        empresa: j['empresa'] as String? ?? '',
        nivel: j['nivel'] as String? ?? '',
        nivelNome: j['nivelNome'] as String? ?? '',
        lojas: [for (final l in _lista(j['lojas'])) Loja.de(l)],
      );
  Json paraGuardar() => {'aparelhoId': aparelhoId, 'empresa': empresa, 'nivel': nivel, 'nivelNome': nivelNome, 'lojas': [for (final l in lojas) l.paraGuardar()]};
}

class PedidoDoCodigo {
  final String pedido, telefone;
  final String finalDoNumero;
  final int valeSegundos, deNovoEmSegundos;
  final String? conversa;
  const PedidoDoCodigo({required this.pedido, required this.telefone, required this.finalDoNumero, required this.valeSegundos, required this.deNovoEmSegundos, this.conversa});
  factory PedidoDoCodigo.de(Json j, String telefone) => PedidoDoCodigo(
        pedido: j['pedido'] as String,
        telefone: telefone,
        finalDoNumero: j['final'] as String? ?? '',
        valeSegundos: _inteiro(j['valeSegundos']) ?? 600,
        deNovoEmSegundos: _inteiro(j['deNovoEmSegundos']) ?? 60,
        conversa: _texto(j['conversa']),
      );
}

class Ajustes {
  /// `null` = a última que a pessoa usou.
  final String? lojaAoAbrir;
  final List<String> favoritas;
  final String tema, letra;
  const Ajustes({this.lojaAoAbrir, this.favoritas = const [], this.tema = 'celular', this.letra = 'normal'});
  factory Ajustes.de(Json j) => Ajustes(
        lojaAoAbrir: _texto(j['lojaAoAbrir']),
        favoritas: _textos(j['favoritas']),
        tema: _texto(j['tema']) ?? 'celular',
        letra: _texto(j['letra']) ?? 'normal',
      );
}

class Eu {
  final String nome, nivel, nivelNome, empresa;
  final List<Loja> lojas;
  final bool podeTodas, verValores, pinPendente, misterNoAr;
  final DateTime? aceitouEm;
  final String versaoDoAceite;
  final String? politica, suporteUrl;
  final Ajustes ajustes;
  final String? aparelhoId;
  const Eu({
    required this.nome,
    required this.nivel,
    required this.nivelNome,
    required this.empresa,
    required this.lojas,
    required this.podeTodas,
    required this.verValores,
    required this.pinPendente,
    required this.misterNoAr,
    required this.aceitouEm,
    required this.versaoDoAceite,
    required this.politica,
    required this.suporteUrl,
    required this.ajustes,
    required this.aparelhoId,
  });
  factory Eu.de(Json j) => Eu(
        nome: j['nome'] as String? ?? '',
        nivel: j['nivel'] as String? ?? 'gerente',
        nivelNome: j['nivelNome'] as String? ?? '',
        empresa: j['empresa'] as String? ?? '',
        lojas: [for (final l in _lista(j['lojas'])) Loja.de(l)],
        podeTodas: j['podeTodas'] == true,
        verValores: j['verValores'] == true,
        pinPendente: j['pinPendente'] == true,
        misterNoAr: j['misterNoAr'] != false,
        aceitouEm: _instante(j['aceitouEm']),
        versaoDoAceite: _texto(j['versaoDoAceite']) ?? '1',
        politica: _texto(j['politica']),
        suporteUrl: _texto(j['suporteUrl']),
        ajustes: j['ajustes'] is Json ? Ajustes.de(j['ajustes'] as Json) : const Ajustes(),
        aparelhoId: j['aparelho'] is Json ? _texto((j['aparelho'] as Json)['id']) : null,
      );

  Eu com({Ajustes? ajustes, DateTime? aceitouEm}) => Eu(
        nome: nome,
        nivel: nivel,
        nivelNome: nivelNome,
        empresa: empresa,
        lojas: lojas,
        podeTodas: podeTodas,
        verValores: verValores,
        pinPendente: pinPendente,
        misterNoAr: misterNoAr,
        aceitouEm: aceitouEm ?? this.aceitouEm,
        versaoDoAceite: versaoDoAceite,
        politica: politica,
        suporteUrl: suporteUrl,
        ajustes: ajustes ?? this.ajustes,
        aparelhoId: aparelhoId,
      );

  /// Quem só vê uma loja não tem seletor, chips nem "Todas as lojas".
  bool get umaLojaSo => lojas.length <= 1;

  /// Pode olhar as lojas juntas? Quem diz é o Regem, e com uma loja só não há o que juntar.
  bool get podeJuntar => podeTodas && !umaLojaSo;

  /// "Todas as lojas" do presidente; o gerente de duas lojas lê "As 2 lojas".
  String get nomeDeTodas => nivel == 'presidente' ? 'Todas as lojas' : 'As ${lojas.length} lojas';

  String nomeDaLoja(String id) {
    if (id == kTodas) return nomeDeTodas;
    for (final l in lojas) {
      if (l.id == id) return l.nome;
    }
    return 'Loja';
  }

  bool temLoja(String? id) => id != null && (id == kTodas ? podeJuntar : lojas.any((l) => l.id == id));
}

enum SituacaoDaLeitura { ok, semDado, semValores, erro }

SituacaoDaLeitura _situacao(Object? v) => switch (v) {
      'ok' => SituacaoDaLeitura.ok,
      'sem_dado' => SituacaoDaLeitura.semDado,
      'sem_valores' => SituacaoDaLeitura.semValores,
      _ => SituacaoDaLeitura.erro, // o que o app não conhece não vira "tudo certo"
    };

class Comparacao {
  final String rotulo;
  final int? centavos, vendas, diferencaCentavos;
  const Comparacao(this.rotulo, this.centavos, this.vendas, this.diferencaCentavos);
}

class Vendas {
  final SituacaoDaLeitura situacao;
  final String frase;
  final String? ateAsHoras;
  final int? vendas, centavos;
  final Comparacao? comparacao;
  const Vendas({required this.situacao, required this.frase, this.ateAsHoras, this.vendas, this.centavos, this.comparacao});
  factory Vendas.de(Object? v) {
    if (v is! Json) return const Vendas(situacao: SituacaoDaLeitura.erro, frase: '');
    final c = v['comparacao'];
    return Vendas(
      situacao: _situacao(v['situacao']),
      frase: _texto(v['frase']) ?? '',
      ateAsHoras: _texto(v['ateAsHoras']),
      vendas: _inteiro(v['vendas']),
      centavos: _inteiro(v['centavos']),
      comparacao: c is Json ? Comparacao(_texto(c['rotulo']) ?? '', _inteiro(c['centavos']), _inteiro(c['vendas']), _inteiro(c['diferencaCentavos'])) : null,
    );
  }
}

enum SituacaoDoTurno { aberto, fechado, erro }

class Turno {
  final SituacaoDoTurno situacao;
  final int abertos;
  final DateTime? desde;
  final String frase;
  const Turno(this.situacao, this.abertos, this.desde, this.frase);
  factory Turno.de(Object? v) {
    if (v is! Json) return const Turno(SituacaoDoTurno.erro, 0, null, '');
    final s = switch (v['situacao']) { 'aberto' => SituacaoDoTurno.aberto, 'fechado' => SituacaoDoTurno.fechado, _ => SituacaoDoTurno.erro };
    return Turno(s, _inteiro(v['abertos']) ?? 0, _instante(v['desde']), _texto(v['frase']) ?? '');
  }
}

class Inicio {
  final DateTime lidoEm;
  final Loja? loja;
  final int pedeTotal;
  final List<CartaoParaVoce> pede;
  final Vendas vendas;
  final Turno turno;
  final List<String> sugestoes;
  const Inicio({required this.lidoEm, required this.loja, required this.pedeTotal, required this.pede, required this.vendas, required this.turno, required this.sugestoes});
  factory Inicio.de(Json j) {
    final p = j['pedeVoce'] is Json ? j['pedeVoce'] as Json : const <String, dynamic>{};
    final itens = [for (final c in _lista(p['itens'])) CartaoParaVoce.de(c)];
    return Inicio(
      lidoEm: _instante(j['lidoEm'])!,
      loja: j['loja'] is Json ? Loja.de(j['loja'] as Json) : null,
      pedeTotal: _inteiro(p['total']) ?? itens.length,
      pede: itens,
      vendas: Vendas.de(j['vendas']),
      turno: Turno.de(j['turno']),
      sugestoes: _textos(j['sugestoes']).take(3).toList(),
    );
  }
}

class LojaNoResumo {
  final Loja loja;
  final Vendas vendas;
  final int? pedeVoce;
  final bool turnoAberto;
  const LojaNoResumo(this.loja, this.vendas, this.pedeVoce, this.turnoAberto);
}

class ResumoDasLojas {
  final DateTime lidoEm;
  final List<LojaNoResumo> lojas;
  const ResumoDasLojas(this.lidoEm, this.lojas);
  factory ResumoDasLojas.de(Json j) => ResumoDasLojas(
        _instante(j['lidoEm'])!,
        [for (final l in _lista(j['lojas'])) LojaNoResumo(Loja.de(l), Vendas.de(l['vendas']), _inteiro(l['pedeVoce']), l['turnoAberto'] == true)],
      );
}

// ------------------------------------------------------------------ Para você

enum SituacaoDoCartao {
  espera('espera', 'Esperando você'),
  andamento('andamento', 'Em andamento'),
  feita('feita', 'Feitas'),
  guardado('guardado', 'Só aqui'),
  vencida('vencida', 'Sem resposta');

  final String chave, rotulo;
  const SituacaoDoCartao(this.chave, this.rotulo);
  static SituacaoDoCartao de(Object? v) => values.firstWhere((s) => s.chave == v, orElse: () => espera);
}

enum NivelDoBotao { toque, pin, aoPin, conversa }

class BotaoDoCartao {
  final String id, titulo;
  final NivelDoBotao nivel;
  const BotaoDoCartao(this.id, this.titulo, this.nivel);

  /// O que o toque faz, escrito embaixo do nome.
  String get legenda => switch (nivel) {
        NivelDoBotao.toque => 'um toque',
        NivelDoBotao.pin || NivelDoBotao.aoPin => '🔒 pede o PIN',
        NivelDoBotao.conversa => 'continua na conversa',
      };
}

/// Um link da resposta: só o endereço https vale.
class Ligacao {
  final String titulo;
  final Uri url;
  const Ligacao(this.titulo, this.url);
  static Ligacao? de(Object? v) {
    if (v is! Json) return null;
    final u = Uri.tryParse(v['url'] as String? ?? '');
    return u == null || u.scheme != 'https' ? null : Ligacao(_texto(v['titulo']) ?? 'Abrir', u);
  }
}

class CartaoParaVoce {
  final String id, fonte, titulo;
  final SituacaoDoCartao situacao;
  final String? area, loja, porque, ate, semResposta, nota;
  final bool obrigatorio, podeCiente, podeAgoraNao, podeCalar, podeRefazer, perguntaSeFezFalta;
  final String desde;
  final List<BotaoDoCartao> botoes;
  final Ligacao? link;
  const CartaoParaVoce({
    required this.id,
    required this.fonte,
    required this.titulo,
    required this.situacao,
    required this.area,
    required this.loja,
    required this.porque,
    required this.ate,
    required this.semResposta,
    required this.nota,
    required this.obrigatorio,
    required this.podeCiente,
    required this.podeAgoraNao,
    required this.podeCalar,
    required this.podeRefazer,
    required this.perguntaSeFezFalta,
    required this.desde,
    required this.botoes,
    required this.link,
  });
  factory CartaoParaVoce.de(Json j) => CartaoParaVoce(
        id: j['id'] as String,
        fonte: j['fonte'] as String? ?? '',
        titulo: j['titulo'] as String? ?? '',
        situacao: SituacaoDoCartao.de(j['situacao']),
        area: _texto(j['area']),
        loja: _texto(j['loja']),
        porque: _texto(j['porque']),
        ate: _texto(j['ate']),
        semResposta: _texto(j['semResposta']),
        nota: _texto(j['nota']),
        obrigatorio: j['obrigatorio'] == true,
        podeCiente: j['podeCiente'] == true,
        podeAgoraNao: j['podeAgoraNao'] == true,
        podeCalar: j['podeCalar'] == true,
        podeRefazer: j['podeRefazer'] == true,
        perguntaSeFezFalta: j['perguntaSeFezFalta'] == true,
        desde: j['desde'] as String? ?? '',
        botoes: [
          for (final b in _lista(j['botoes']))
            BotaoDoCartao(
              b['id'] as String,
              b['titulo'] as String? ?? '',
              switch (b['nivel']) { 'toque' => NivelDoBotao.toque, 'conversa' => NivelDoBotao.conversa, 'ao_pin' => NivelDoBotao.aoPin, _ => NivelDoBotao.pin },
            ),
        ],
        link: Ligacao.de(j['link']),
      );
}

class ParaVoce {
  final DateTime lidoEm;
  final bool whatsappLigado;
  final DateTime? pausadoEm;
  final Map<SituacaoDoCartao, int> contagens;
  final List<CartaoParaVoce> itens;
  final bool cortado;
  const ParaVoce({required this.lidoEm, required this.whatsappLigado, required this.pausadoEm, required this.contagens, required this.itens, required this.cortado});
  factory ParaVoce.de(Json j) {
    final w = j['whatsapp'] is Json ? j['whatsapp'] as Json : const <String, dynamic>{};
    final c = j['contagens'] is Json ? j['contagens'] as Json : const <String, dynamic>{};
    return ParaVoce(
      lidoEm: _instante(j['lidoEm'])!,
      whatsappLigado: w['ligado'] == true,
      pausadoEm: _instante(w['pausadoEm']),
      contagens: {for (final s in SituacaoDoCartao.values) if (_inteiro(c[s.chave]) != null) s: _inteiro(c[s.chave])!},
      itens: [for (final x in _lista(j['itens'])) CartaoParaVoce.de(x)],
      cortado: j['cortado'] == true,
    );
  }
}

class DetalheDoCartao {
  final CartaoParaVoce cartao;
  final String porQue;
  final List<({String quando, String texto})> caminho;
  const DetalheDoCartao(this.cartao, this.porQue, this.caminho);
  factory DetalheDoCartao.de(Json j) => DetalheDoCartao(
        CartaoParaVoce.de(j['cartao'] as Json),
        j['porQue'] as String? ?? '',
        [for (final p in _lista(j['caminho'])) (quando: p['quando'] as String? ?? '', texto: p['texto'] as String? ?? '')],
      );
}

/// Um botão da conversa ou da resposta ao toque.
class Escolha {
  final String id, titulo;
  const Escolha(this.id, this.titulo);
  static List<Escolha> lista(Object? v) => [for (final b in _lista(v)) Escolha(b['id'] as String, b['titulo'] as String? ?? '')];
}

class RespostaAoToque {
  final String texto;
  final List<Escolha> botoes;
  final Ligacao? link;

  /// O cartão que abre o PIN: o toque montou o pedido, e quem faz é o PIN. O link que vem junto é a mesma conferência no navegador, e fica de
  /// fora: no app, ela é a tela do PIN.
  final String? pin;
  const RespostaAoToque(this.texto, this.botoes, this.link, {this.pin});
  factory RespostaAoToque.de(Json r) {
    final proposta = _texto(r['proposta']);
    return RespostaAoToque(
      r['texto'] as String? ?? '',
      Escolha.lista(r['botoes']),
      proposta == null ? Ligacao.de(r['link']) : null,
      pin: proposta == null ? null : 'proposta:$proposta',
    );
  }
  static List<RespostaAoToque> lista(Object? v) => [for (final r in _lista(v)) RespostaAoToque.de(r)];
}

// ------------------------------------------------------------------ o PIN

enum EstadoDoPedido { proposta, fazendo, feito, naoDeu, recusou, venceu, bloqueado }

class PedidoComPin {
  final EstadoDoPedido estado;
  final String empresa, titulo, botao;
  final List<String> itens;
  final String? detalhe;

  /// Em reais, como o Regem manda nesta resposta (o resto do app é em centavos).
  final double? reais;
  final String? pedidoPor, valeAteHora, resultado, concluidaHora, erro;
  final int? restam;

  /// 'aprovacao' (6 a 8 números), 'dia_a_dia' (4 a 6) ou 'criar' (ainda não tem).
  final String tipoDoPin;
  final String? fraseSecreta;
  final ({String hora, String nome, String? finalDoNumero})? respondida;
  final Object? versao;
  const PedidoComPin({
    required this.estado,
    required this.empresa,
    required this.titulo,
    required this.botao,
    required this.itens,
    required this.detalhe,
    required this.reais,
    required this.pedidoPor,
    required this.valeAteHora,
    required this.resultado,
    required this.concluidaHora,
    required this.erro,
    required this.restam,
    required this.tipoDoPin,
    required this.fraseSecreta,
    required this.respondida,
    required this.versao,
  });
  factory PedidoComPin.de(Json j) {
    final pin = j['pin'] is Json ? j['pin'] as Json : const <String, dynamic>{};
    final r = j['respondida'];
    return PedidoComPin(
      estado: switch (j['estado']) {
        'proposta' => EstadoDoPedido.proposta,
        'fazendo' => EstadoDoPedido.fazendo,
        'feito' => EstadoDoPedido.feito,
        'recusou' => EstadoDoPedido.recusou,
        'venceu' => EstadoDoPedido.venceu,
        'bloqueado' => EstadoDoPedido.bloqueado,
        _ => EstadoDoPedido.naoDeu, // o que o app não conhece nunca aparece como feito
      },
      empresa: j['empresa'] as String? ?? '',
      titulo: j['titulo'] as String? ?? '',
      botao: _texto(j['botao']) ?? 'Autorizar',
      itens: _textos(j['itens']),
      detalhe: _texto(j['detalhe']),
      reais: j['valor'] is num ? (j['valor'] as num).toDouble() : null,
      pedidoPor: _texto(j['pedidoPor']),
      valeAteHora: _texto(j['valeAteHora']),
      resultado: _texto(j['resultado']),
      concluidaHora: _texto(j['concluidaHora']),
      erro: _texto(j['erro']),
      restam: _inteiro(j['restam']),
      tipoDoPin: _texto(pin['tipo']) ?? 'dia_a_dia',
      fraseSecreta: _texto(pin['frase']),
      respondida: r is Json ? (hora: r['hora'] as String? ?? '', nome: r['nome'] as String? ?? '', finalDoNumero: _texto(r['final'])) : null,
      versao: j['versao'],
    );
  }

  bool get pinDeAprovacao => tipoDoPin == 'aprovacao';
  bool get faltaCriarOPin => tipoDoPin == 'criar';

  /// O campo do PIN só abre com a frase secreta da pessoa à vista: é ela que prova que o pedido é do Regem.
  bool get podeDigitar => estado == EstadoDoPedido.proposta && !faltaCriarOPin && (!pinDeAprovacao || fraseSecreta != null);
  int get minimoDoPin => pinDeAprovacao ? 6 : 4;
  int get maximoDoPin => pinDeAprovacao ? 8 : 6;
}

// ------------------------------------------------------------------ a conversa

class ArquivoDaMensagem {
  final String id, nome, tipo;
  const ArquivoDaMensagem(this.id, this.nome, this.tipo);
  bool get ehImagem => tipo.startsWith('image');
}

class Mensagem {
  final String id;
  final bool minha;
  final bool peloWhatsapp;

  /// Como veio do Regem, com os microssegundos: é a marca da página seguinte.
  final String em;
  final String texto;
  final List<Escolha> botoes;

  /// O cartão que abre o PIN.
  final String? pin;
  final Ligacao? link;
  final ArquivoDaMensagem? arquivo;

  /// Uma imagem aberta ao público (o passo a passo de uma tela).
  final Uri? imagem;

  /// A pessoa pediu para trocar de loja, e o Mister diz para qual.
  final ({String id, String nome})? trocarLoja;
  const Mensagem({
    required this.id,
    required this.minha,
    required this.peloWhatsapp,
    required this.em,
    required this.texto,
    this.botoes = const [],
    this.pin,
    this.link,
    this.arquivo,
    this.imagem,
    this.trocarLoja,
  });
  factory Mensagem.de(Json j) {
    final a = j['arquivo'], t = j['trocarLoja'];
    final img = Uri.tryParse(j['endereco'] as String? ?? '');
    return Mensagem(
      id: '${j['id']}',
      minha: j['de'] == 'pessoa',
      peloWhatsapp: j['onde'] == 'whatsapp',
      em: j['em'] as String,
      texto: j['texto'] as String? ?? '',
      botoes: Escolha.lista(j['botoes']),
      pin: _texto(j['pin']),
      link: Ligacao.de(j['link']),
      arquivo: a is Json ? ArquivoDaMensagem(a['id'] as String, _texto(a['nome']) ?? 'arquivo', _texto(a['tipo']) ?? '') : null,
      imagem: img != null && img.scheme == 'https' ? img : null,
      trocarLoja: t is Json && t['id'] is String ? (id: t['id'] as String, nome: _texto(t['nome']) ?? '') : null,
    );
  }
  DateTime get instante => DateTime.parse(em);
}

class PaginaDaConversa {
  final bool ligado, disponivel, haMais, respondendo;
  final String? andamento;
  final List<Mensagem> mensagens;
  const PaginaDaConversa({required this.ligado, required this.disponivel, required this.haMais, required this.respondendo, required this.andamento, required this.mensagens});
  factory PaginaDaConversa.de(Json j) => PaginaDaConversa(
        ligado: j['ligado'] != false,
        disponivel: j['disponivel'] != false,
        haMais: j['haMais'] == true,
        respondendo: j['respondendo'] == true,
        andamento: _texto(j['andamento']),
        mensagens: [for (final m in _lista(j['mensagens'])) Mensagem.de(m)],
      );
}

// ------------------------------------------------------------------ as áreas da loja

enum SituacaoDaArea {
  pede('Pede você'),
  ok('Em dia'),
  sem('Sem dado'),
  naoLi('Sem leitura');

  final String rotulo;
  const SituacaoDaArea(this.rotulo);
}

class AreaDaLoja {
  final String area, numero;
  final SituacaoDaArea situacao;
  final String? proxima, falta, completar;
  final List<String> leu;
  final bool incompleta;
  final List<({String id, String titulo, String? ate})> esperando;
  const AreaDaLoja({
    required this.area,
    required this.numero,
    required this.situacao,
    required this.proxima,
    required this.falta,
    required this.completar,
    required this.leu,
    required this.incompleta,
    required this.esperando,
  });
  factory AreaDaLoja.de(Json j) {
    final f = j['falta'] is Json ? j['falta'] as Json : null;
    return AreaDaLoja(
      area: j['area'] as String,
      numero: j['numero'] as String? ?? '',
      situacao: switch (j['situacao']) { 'pede' => SituacaoDaArea.pede, 'ok' => SituacaoDaArea.ok, 'sem' => SituacaoDaArea.sem, _ => SituacaoDaArea.naoLi },
      proxima: j['proxima'] is Json ? _texto((j['proxima'] as Json)['texto']) : null,
      falta: f == null ? null : _texto(f['texto']),
      completar: f != null && f['completar'] is Json ? _texto((f['completar'] as Json)['rotulo']) : null,
      leu: _textos(j['leu']),
      incompleta: j['incompleta'] == true,
      esperando: [for (final e in _lista(j['esperando'])) (id: e['id'] as String, titulo: e['titulo'] as String? ?? '', ate: _texto(e['ate']))],
    );
  }

  /// "Não consegui ler" e "Sem dado" nunca aparecem como "Em dia".
  String get linhaDeBaixo => switch (situacao) {
        SituacaoDaArea.naoLi => 'Não quer dizer que está em dia',
        SituacaoDaArea.sem => 'Toque para ver o que falta',
        _ => proxima ?? 'Sem data marcada',
      };
}

class QuadroDasAreas {
  final DateTime lidoEm;
  final List<AreaDaLoja> areas;
  const QuadroDasAreas(this.lidoEm, this.areas);
  factory QuadroDasAreas.de(Json j) => QuadroDasAreas(_instante(j['lidoEm'])!, [for (final a in _lista(j['areas'])) AreaDaLoja.de(a)]);

  /// Troca só a área que foi lida de novo.
  QuadroDasAreas com(AreaDaLoja nova) => QuadroDasAreas(lidoEm, [for (final a in areas) a.area == nova.area ? nova : a]);
}

class CelularLigado {
  final String id, nome;
  final DateTime? desde, usadoEm;
  final bool este;
  const CelularLigado(this.id, this.nome, this.desde, this.usadoEm, this.este);
  static List<CelularLigado> lista(Object? v) =>
      [for (final a in _lista(v)) CelularLigado(a['id'] as String, _texto(a['nome']) ?? 'Celular', _instante(a['desde']), _instante(a['usadoEm']), a['este'] == true)];
}
