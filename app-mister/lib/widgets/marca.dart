import 'dart:math';

import 'package:material_ui/material_ui.dart';

/// O MISTER: o M na órbita dourada (o símbolo `i-mr` do protótipo), desenhado à mão — sai igual em qualquer fonte e tamanho. O mesmo desenho do
/// ícone do app (`arte/`).
class MarcaDoMister extends StatelessWidget {
  final double lado;
  const MarcaDoMister({super.key, this.lado = 40});

  @override
  Widget build(BuildContext context) => ExcludeSemantics(child: CustomPaint(size: Size.square(lado), painter: const _Marca()));
}

class _Marca extends CustomPainter {
  const _Marca();
  static const _ouro = Color(0xFFE2A340);

  @override
  void paint(Canvas canvas, Size size) {
    canvas.save();
    canvas.scale(size.width / 40);
    canvas.drawCircle(const Offset(20, 20), 20, Paint()..color = const Color(0xFF0F2230));
    final traco = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = 2.2
      ..color = _ouro;
    canvas.save();
    canvas.translate(20, 20);
    canvas.rotate(-28 * pi / 180);
    canvas.drawOval(Rect.fromCenter(center: Offset.zero, width: 31, height: 13), traco);
    canvas.restore();
    canvas.drawCircle(const Offset(33.7, 12.7), 2.8, Paint()..color = _ouro);
    final m = Path()
      ..moveTo(14.6, 25)
      ..lineTo(14.6, 15.4)
      ..lineTo(20, 21.8)
      ..lineTo(25.4, 15.4)
      ..lineTo(25.4, 25);
    canvas.drawPath(
      m,
      Paint()
        ..style = PaintingStyle.stroke
        ..strokeWidth = 2.9
        ..strokeJoin = StrokeJoin.round
        ..strokeCap = StrokeCap.round
        ..color = Colors.white,
    );
    canvas.restore();
  }

  @override
  bool shouldRepaint(_Marca antigo) => false;
}
