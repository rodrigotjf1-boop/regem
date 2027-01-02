import 'package:cupertino_ui/cupertino_ui.dart' show CupertinoLocalizations, DefaultCupertinoLocalizations;
import 'package:flutter/foundation.dart';
import 'package:material_ui/material_ui.dart';

/// O que o próprio Flutter escreve (copiar, colar, voltar, fechar), em português. As telas do app já trazem os textos delas.
class _Material extends DefaultMaterialLocalizations {
  const _Material();
  @override
  String get copyButtonLabel => 'Copiar';
  @override
  String get cutButtonLabel => 'Recortar';
  @override
  String get pasteButtonLabel => 'Colar';
  @override
  String get selectAllButtonLabel => 'Selecionar tudo';
  @override
  String get lookUpButtonLabel => 'Procurar';
  @override
  String get searchWebButtonLabel => 'Pesquisar na internet';
  @override
  String get shareButtonLabel => 'Compartilhar';
  @override
  String get backButtonTooltip => 'Voltar';
  @override
  String get closeButtonTooltip => 'Fechar';
  @override
  String get closeButtonLabel => 'Fechar';
  @override
  String get cancelButtonLabel => 'Cancelar';
  @override
  String get okButtonLabel => 'OK';
  @override
  String get moreButtonTooltip => 'Mais';
  @override
  String get modalBarrierDismissLabel => 'Fechar';
  @override
  String get dialogLabel => 'Janela';
  @override
  String get alertDialogLabel => 'Aviso';
  @override
  String get bottomSheetLabel => 'Folha';
  @override
  String get scrimLabel => 'Fundo';
  @override
  String scrimOnTapHint(String modalRouteContentName) => 'Fechar';
  @override
  String get refreshIndicatorSemanticLabel => 'Ler de novo';
  @override
  String get clearButtonTooltip => 'Limpar';
}

/// A outra metade: sem ela, o Flutter avisa em todo teste que o português não está completo.
class _Cupertino extends DefaultCupertinoLocalizations {
  const _Cupertino();
  @override
  String get copyButtonLabel => 'Copiar';
  @override
  String get cutButtonLabel => 'Recortar';
  @override
  String get pasteButtonLabel => 'Colar';
  @override
  String get selectAllButtonLabel => 'Selecionar tudo';
  @override
  String get modalBarrierDismissLabel => 'Fechar';
  @override
  String get alertDialogLabel => 'Aviso';
}

class CupertinoEmPortugues extends LocalizationsDelegate<CupertinoLocalizations> {
  const CupertinoEmPortugues();
  @override
  bool isSupported(Locale locale) => true;
  @override
  Future<CupertinoLocalizations> load(Locale locale) => SynchronousFuture(const _Cupertino());
  @override
  bool shouldReload(CupertinoEmPortugues antigo) => false;
}

class MaterialEmPortugues extends LocalizationsDelegate<MaterialLocalizations> {
  const MaterialEmPortugues();
  @override
  bool isSupported(Locale locale) => true;
  @override
  Future<MaterialLocalizations> load(Locale locale) => SynchronousFuture(const _Material());
  @override
  bool shouldReload(MaterialEmPortugues antigo) => false;
}
