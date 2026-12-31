/// O texto começado e não enviado, por caso: sair da conversa e voltar não perde o que a pessoa escreveu. Só na memória do app (a
/// resposta ao cliente não vai para o disco do celular compartilhado) e some quando a pessoa sai do turno ou outra entra.
class Rascunhos {
  static final Map<String, String> _textos = {};
  static String? _pessoa;

  /// Quem está com o celular. A sessão pode vencer sem o "Sair": quem entra depois não vê o texto da pessoa de antes; a mesma, vê.
  static void daPessoa(String colaboradorId) {
    if (_pessoa != colaboradorId) _textos.clear();
    _pessoa = colaboradorId;
  }

  static String de(String casoId) => _textos[casoId] ?? '';
  static bool tem(String casoId) => de(casoId).trim().isNotEmpty;

  static void guardar(String casoId, String texto) {
    if (texto.trim().isEmpty) {
      _textos.remove(casoId);
    } else {
      _textos[casoId] = texto;
    }
  }

  /// O texto saiu depois de a pessoa deixar a tela: não volta como se ainda estivesse por mandar.
  static void saiu(String casoId, String texto) {
    if (de(casoId).trim() == texto.trim()) _textos.remove(casoId);
  }

  static void esquecer() => _textos.clear();
}
