import 'formato.dart';

// O CARTÃO "A ACERTAR COM A LOJA" (AE-12, 08/12/2026 — `mockups/regem-acerto-entregador.html`, parte "App do entregador"): as
// comandas que ainda estão comigo e o total por forma, com o troco. O número é o MESMO da gaveta do acerto na loja: a rota
// `GET /entregador/acerto` usa a mesma conta (`AcertoEntregadorService.doAppDoEntregador`). Aqui fica só a escrita, sem tela,
// para o teste — com as palavras da gaveta (`frontend/src/lib/acerto-entregador.ts`).

/// O rodapé do cartão com comandas em aberto.
const textoDoRodape =
    'Entregue as vias, os comprovantes e o dinheiro no atendimento. O pago online não entra: finaliza sozinho 30 minutos depois de entregue.';

/// A leitura bateu no teto do servidor (`incompleto`): o cartão avisa e NÃO mostra a soma cortada como se fosse a inteira.
const textoDoTeto =
    'São mais de 1.000 comandas em aberto e a soma não cabe no app: uma parte ficaria de fora. Acerte no atendimento; o total volta aqui quando baixar.';

/// Não li (sem rede, servidor fora): nunca "Nada em aberto".
const textoNaoLi = 'Não consegui ler o que está com você agora. Puxe a tela para tentar de novo.';

const _icones = {
  'dinheiro': '💵',
  'credito': '💳',
  'debito': '💳',
  'cartao': '💳',
  'vr': '🎫',
  'va': '🎫',
  'pix': '⚡',
};

num _n(dynamic v) => num.tryParse('${v ?? 0}') ?? 0;
String _dois(int v) => v.toString().padLeft(2, '0');

/// "💵 Dinheiro" · "💳 Crédito" · "A combinar" (sem ícone).
String formaDoAcerto(Map forma) {
  final icone = _icones[forma['grupo']];
  final rotulo = '${forma['rotulo'] ?? ''}';
  return icone == null ? rotulo : '$icone $rotulo';
}

/// "4 comandas" (o dinheiro e o "a combinar") · "3 comprovantes" (o que passa na maquininha) — como na gaveta.
String quantidadeDaForma(Map forma) {
  final n = _n(forma['comandas']).toInt();
  if (forma['grupo'] == 'dinheiro' || forma['grupo'] == 'outro') return comandas(n);
  return n == 1 ? '1 comprovante' : '$n comprovantes';
}

/// O troco dentro do dinheiro: "inclui R$ 68,50 do troco que a loja deu" — nulo sem troco e nas outras formas.
String? trocoDaForma(Map forma) {
  final troco = _n(forma['troco']);
  if (forma['grupo'] != 'dinheiro' || troco <= 0) return null;
  return 'inclui ${reais(troco)} do troco que a loja deu';
}

/// "1 comanda" · "8 comandas".
String comandas(int n) => n == 1 ? '1 comanda' : '$n comandas';

/// O que a comanda pede ao entregador, a frase da gaveta: "Apresentar R$ 100,00 em notas (a loja deu R$ 45,00 de troco) e o
/// comprovante de R$ 58,50". Mais "em rota" (o cliente ainda não recebeu) e "a conferir no atendimento" (o "a combinar" e a conta
/// diferente vão pelo "Finalizar" da loja, uma por uma).
String linhaDaComanda(Map comanda) {
  final partes = ((comanda['partes'] as List?) ?? const []).whereType<Map>().toList();
  final itens = partes.map((x) {
    final apresentar = reais(_n(x['apresentar']));
    if (x['grupo'] == 'dinheiro') {
      final troco = _n(x['troco']);
      return '$apresentar em notas${troco > 0 ? ' (a loja deu ${reais(troco)} de troco)' : ''}';
    }
    if (x['grupo'] == 'outro') return '$apresentar (a combinar)';
    return 'o comprovante de $apresentar';
  }).toList();
  var linha = itens.isEmpty
      ? 'Nada a apresentar'
      : 'Apresentar ${itens.length == 1 ? itens.first : '${itens.sublist(0, itens.length - 1).join(', ')} e ${itens.last}'}';
  if (comanda['status'] == 'despachado') linha += ' · em rota';
  if (comanda['aConferir'] != null) linha += ' · a conferir no atendimento';
  return linha;
}

/// A loja de uma linha da soma por loja. O pedido sem loja aparece na gaveta de TODA loja: "Em qualquer loja".
String nomeDaLoja(Map loja) {
  if (loja['id'] == null) return 'Em qualquer loja';
  final nome = '${loja['nome'] ?? ''}'.trim();
  return nome.isEmpty ? 'Loja' : nome;
}

bool _mesmoDia(DateTime a, DateTime b) => a.year == b.year && a.month == b.month && a.day == b.day;

/// "HH:MM" de um instante, na hora do celular.
String hora(DateTime d) => '${_dois(d.hour)}:${_dois(d.minute)}';

/// Sem nada em aberto: "Nada em aberto ✓ · último acerto às 22:04." — o dia quando não é hoje ("ontem às", "em 05/12 às"). Sem
/// acerto nos últimos 30 dias (o servidor manda nulo), só "Nada em aberto ✓".
String nadaEmAberto(Map? ultimoAcerto, DateTime agora) {
  final em = DateTime.tryParse('${ultimoAcerto?['em'] ?? ''}')?.toLocal();
  if (em == null) return 'Nada em aberto ✓';
  final String quando;
  if (_mesmoDia(em, agora)) {
    quando = 'às ${hora(em)}';
  } else if (_mesmoDia(em, DateTime(agora.year, agora.month, agora.day - 1))) {
    quando = 'ontem às ${hora(em)}';
  } else {
    quando = 'em ${_dois(em.day)}/${_dois(em.month)} às ${hora(em)}';
  }
  return 'Nada em aberto ✓ · último acerto $quando.';
}

/// Tem comanda em aberto? (A volta de 30 s relê o cartão enquanto tiver: o atendente pode receber a qualquer momento.)
bool temComandaEmAberto(Map? acerto) => ((acerto?['comandas'] as List?)?.isNotEmpty ?? false);

/// A marca dos pedidos da lista (o id e a situação de cada um, e de cada parada do roteiro): mudou, o cartão é relido — um
/// despacho novo ou uma entrega muda o que está comigo.
String marcaDosPedidos(List<dynamic> pedidos, Map<String, dynamic>? saida) {
  final todos = [...pedidos, ...((saida?['paradas'] as List?) ?? const [])];
  final marcas = todos.whereType<Map>().map((m) => '${m['id']}:${m['status']}:${m['entregue']}').toList()..sort();
  return marcas.join(',');
}
