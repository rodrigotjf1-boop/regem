import 'package:material_ui/material_ui.dart';
import '../acerto.dart';
import '../formato.dart';
import '../theme.dart';
import 'logo_do_canal.dart';

/// Quantas comandas a lista aberta mostra (a loja que nunca recebe acumula: o resto está na gaveta do atendimento).
const maxComandasNaLista = 50;

/// O cartão "🧾 A acertar com a loja" (AE-12, 08/12/2026): o que está comigo por forma, com o troco, e o total — o número da
/// gaveta do acerto na loja. Sem nada em aberto, o último acerto. A tela inicial lê (`Api.acerto`) e passa o resultado; aqui só o
/// desenho, com as frases de `acerto.dart`.
class CartaoDoAcerto extends StatelessWidget {
  /// A última leitura que deu certo (`null` = ainda não li nenhuma).
  final Map<String, dynamic>? acerto;

  /// A leitura mais recente falhou: sem dados, "não li" (nunca "nada em aberto"); com dados, eles ficam e o cartão diz de quando.
  final bool falhou;

  /// Quando chegou a leitura que está na tela.
  final DateTime? lidoEm;

  /// O relógio (o teste fixa a hora).
  final DateTime Function() agora;

  const CartaoDoAcerto({super.key, required this.acerto, required this.falhou, this.lidoEm, this.agora = DateTime.now});

  static const _valor = TextStyle(fontSize: 14, fontWeight: FontWeight.w700, color: kNavy);
  static const _detalhe = TextStyle(fontSize: 12, color: kTinta2);

  @override
  Widget build(BuildContext context) {
    final a = acerto;
    return Card(
      clipBehavior: Clip.antiAlias,
      child: Padding(
        padding: const EdgeInsets.fromLTRB(14, 14, 14, 10),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            const Text('🧾 A acertar com a loja', style: TextStyle(fontSize: 14, fontWeight: FontWeight.w800, color: kNavy)),
            const SizedBox(height: 6),
            if (a == null)
              const Text(textoNaoLi, style: TextStyle(fontSize: 13, color: Color(0xFF9A3412)))
            else if (a['incompleto'] == true)
              _faixa(textoDoTeto)
            else if (!temComandaEmAberto(a))
              Text(nadaEmAberto(a['ultimoAcerto'] as Map?, agora()), style: const TextStyle(fontSize: 13, color: kVerde))
            else
              ..._emAberto(context, a),
            if (falhou && a != null && lidoEm != null)
              Padding(
                padding: const EdgeInsets.only(top: 8),
                child: Text(
                  'Não consegui atualizar: mostrando o de ${hora(lidoEm!)}.',
                  style: const TextStyle(fontSize: 12, color: Color(0xFF9A3412)),
                ),
              ),
          ],
        ),
      ),
    );
  }

  Widget _faixa(String texto) => Container(
        padding: const EdgeInsets.all(10),
        decoration: BoxDecoration(
          color: Colors.orange.withValues(alpha: 0.12),
          borderRadius: BorderRadius.circular(8),
        ),
        child: Text(texto, style: const TextStyle(fontSize: 13, color: Color(0xFF7C2D12))),
      );

  List<Widget> _emAberto(BuildContext context, Map<String, dynamic> a) {
    final soma = (a['soma'] as Map?) ?? const {};
    final formas = ((soma['formas'] as List?) ?? const []).whereType<Map>().toList();
    final total = (soma['total'] as Map?) ?? const {};
    final lojas = ((a['lojas'] as List?) ?? const []).whereType<Map>().toList();
    final lista = ((a['comandas'] as List?) ?? const []).whereType<Map>().toList();
    final nomeDaLojaPeloId = {for (final l in lojas) '${l['id']}': nomeDaLoja(l)};
    final n = num.tryParse('${total['comandas'] ?? lista.length}')?.toInt() ?? lista.length;
    return [
      for (final f in formas) _linha(formaDoAcerto(f), quantidadeDaForma(f), f['apresentar'], trocoDaForma(f)),
      const Divider(height: 14),
      _linha('Total', comandas(n), total['apresentar'], null, forte: true),
      if (lojas.isNotEmpty) ...[
        const SizedBox(height: 8),
        const Text('Por loja', style: TextStyle(fontSize: 12, fontWeight: FontWeight.w700, color: kTinta2)),
        for (final l in lojas)
          _linha(nomeDaLoja(l), comandas(num.tryParse('${l['comandas'] ?? 0}')?.toInt() ?? 0), l['apresentar'], null, leve: true),
      ],
      Theme(
        // Sem as linhas que o ExpansionTile desenha ao abrir: o cartão já separa.
        data: Theme.of(context).copyWith(dividerColor: Colors.transparent),
        child: ExpansionTile(
          tilePadding: EdgeInsets.zero,
          childrenPadding: EdgeInsets.zero,
          title: Text(
            lista.length == 1 ? 'Ver a comanda' : 'Ver as ${lista.length} comandas',
            style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w700, color: Color(0xFF7A5011)),
          ),
          children: [
            for (final c in lista.take(maxComandasNaLista))
              ListTile(
                dense: true,
                contentPadding: EdgeInsets.zero,
                title: Text(tituloDoPedido(c), style: const TextStyle(fontWeight: FontWeight.w700)),
                subtitle: Text([
                  if (lojas.isNotEmpty) nomeDaLojaPeloId['${c['lojaId']}'] ?? 'Em qualquer loja',
                  linhaDaComanda(c),
                ].join(' · ')),
                trailing: Text(reais(num.tryParse('${c['apresentar'] ?? 0}') ?? 0), style: _valor),
              ),
            if (lista.length > maxComandasNaLista)
              Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: Text('E mais ${comandas(lista.length - maxComandasNaLista)}: a lista inteira está no atendimento.',
                    style: _detalhe),
              ),
          ],
        ),
      ),
      const Text(textoDoRodape, style: _detalhe),
    ];
  }

  /// Uma linha: o nome e a quantidade à esquerda, o valor à direita e, embaixo, o detalhe (o troco no dinheiro). O valor fica
  /// inteiro numa linha e encolhe quando passaria da metade da largura (celular estreito com a letra grande): nada estoura.
  Widget _linha(String nome, String quantidade, dynamic valor, String? detalhe, {bool forte = false, bool leve = false}) {
    final estiloNome = TextStyle(
      fontSize: leve ? 12.5 : 13.5,
      fontWeight: forte ? FontWeight.w800 : FontWeight.w600,
      color: kNavy,
    );
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 3),
      child: LayoutBuilder(
        builder: (context, espaco) => Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text.rich(TextSpan(children: [
                    TextSpan(text: nome, style: estiloNome),
                    TextSpan(text: ' · $quantidade', style: _detalhe),
                  ])),
                  if (detalhe != null) Text(detalhe, style: _detalhe),
                ],
              ),
            ),
            const SizedBox(width: 8),
            ConstrainedBox(
              constraints: BoxConstraints(maxWidth: espaco.maxWidth / 2),
              child: FittedBox(
                fit: BoxFit.scaleDown,
                alignment: Alignment.centerRight,
                child: Text(
                  reais(num.tryParse('${valor ?? 0}') ?? 0),
                  style: forte ? _valor.copyWith(fontSize: 16, fontWeight: FontWeight.w800) : _valor,
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
