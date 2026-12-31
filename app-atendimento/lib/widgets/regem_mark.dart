import 'package:material_ui/material_ui.dart';

import '../tema.dart';

/// A marca do Regem: o "R" com o anel inclinado e o ponto em órbita, em ouro sobre o azul-marinho. Desenhada por código, igual à do
/// app do entregador (`app-entregador/lib/widgets/regem_mark.dart`).
class RegemMark extends StatelessWidget {
  final double tamanho;
  const RegemMark({super.key, required this.tamanho});

  @override
  Widget build(BuildContext context) => Container(
        width: tamanho,
        height: tamanho,
        color: kNavy,
        alignment: Alignment.center,
        child: CustomPaint(size: Size.square(tamanho * 0.66), painter: const _Marca(kOuro)),
      );
}

class _Marca extends CustomPainter {
  final Color cor;
  const _Marca(this.cor);

  @override
  void paint(Canvas canvas, Size s) {
    final c = Offset(s.width / 2, s.height / 2);

    canvas.save();
    canvas.translate(c.dx, c.dy);
    canvas.rotate(-0.52);
    final anel = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = s.width * 0.055
      ..color = cor.withValues(alpha: 0.5);
    canvas.drawOval(Rect.fromCenter(center: Offset.zero, width: s.width * 0.98, height: s.width * 0.5), anel);
    canvas.drawCircle(Offset(s.width * 0.49, 0), s.width * 0.075, Paint()..color = cor);
    canvas.restore();

    final letra = TextPainter(
      text: TextSpan(
        text: 'R',
        style: TextStyle(color: cor, fontFamily: 'Roboto', fontSize: s.width * 0.62, fontWeight: FontWeight.w800, height: 1),
      ),
      textDirection: TextDirection.ltr,
    )..layout();
    letra.paint(canvas, c - Offset(letra.width / 2, letra.height / 2));
  }

  @override
  bool shouldRepaint(covariant _Marca antes) => antes.cor != cor;
}
