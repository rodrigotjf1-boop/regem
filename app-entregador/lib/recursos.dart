// OS RECURSOS QUE ESTE PACOTE DO APP LEVA, decididos ao GERAR o app — nunca por uma resposta do servidor: tela pronta e escondida
// não vai dentro do pacote (a Apple não aceita recurso escondido ou parado no app — App Review Guidelines, lida em 25/12/2026).
//
// AS OPÇÕES TRABALHISTAS ficam FORA do app até o dono liberar o recurso (decisão de 25/12/2026). São a tela do MEI prestador da
// frente 5 da contratação — "Disponível para pedidos", o pedido oferecido com "Aceitar" e "Recusar" e "Quem vai no meu lugar"
// (`oferta.dart` e `widgets/cartao_do_prestador.dart`). Todos usam a fila de sempre.
//
// Quando o dono liberar: gerar o app com `--dart-define=OPCOES_TRABALHISTAS=true` (e, antes de mandar à loja, pôr na "Segurança dos
// dados" da Play e na "Privacidade do app" da Apple o nome de quem o MEI indica); os passos estão no README. Prova de que o pacote
// não as leva: o `ci/sem-opcoes-trabalhistas.sh` procura os textos delas no app gerado (no iPhone, a cada compilação no GitHub).

import 'package:flutter/foundation.dart';

/// O app foi gerado com as opções trabalhistas? Sem o `--dart-define`, não.
const kOpcoesTrabalhistas = bool.fromEnvironment('OPCOES_TRABALHISTAS');

/// Falso, e constante, no app publicado: é o que tira as telas do pacote. Verdadeiro só na depuração (e nos testes), para elas
/// continuarem sendo compiladas e conferidas.
const kTrabalhistasNoCodigo = kOpcoesTrabalhistas || kDebugMode;

/// Só para os testes da tela do prestador: vale como o app gerado com as opções.
@visibleForTesting
bool opcoesTrabalhistasNoTeste = false;

/// As opções trabalhistas valem agora?
bool get opcoesTrabalhistas => kOpcoesTrabalhistas || (kDebugMode && opcoesTrabalhistasNoTeste);
