import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../escrita.dart';
import '../estado.dart';
import '../modelo.dart';
import '../tema.dart';
import '../widgets/pecas.dart';
import '../widgets/topo_da_tela.dart';
import 'base.dart';
import 'cartao_para_voce.dart';

/// PARA VOCÊ: o que espera uma resposta, o que está em andamento, o que foi feito e o que passou da hora.
class TelaParaVoce extends StatefulWidget {
  const TelaParaVoce({super.key});

  @override
  State<TelaParaVoce> createState() => _TelaParaVoceState();
}

class _TelaParaVoceState extends State<TelaParaVoce> {
  final _busca = TextEditingController();
  SituacaoDoCartao _situacao = SituacaoDoCartao.espera;
  String _buscada = '';
  Timer? _espera;
  String? _loja;
  Estado? _estado;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final estado = EstadoDoApp.de(context);
    _estado = estado;
    if (_loja == estado.loja) return;
    _loja = estado.loja;
    // Fora desta montagem: a leitura avisa a tela, e a tela ainda está sendo desenhada.
    scheduleMicrotask(_ler);
  }

  @override
  void dispose() {
    _espera?.cancel();
    _busca.dispose();
    _estado?.paraVoce?.chave = null;
    super.dispose();
  }

  Future<void> _ler() async {
    if (!mounted) return;
    final q = Uri(queryParameters: {'situacao': _situacao.chave, 'loja': _loja!, if (_buscada.isNotEmpty) 'busca': _buscada}).query;
    await _estado?.paraVoce?.ler(q);
  }

  void _escolher(SituacaoDoCartao s) {
    setState(() => _situacao = s);
    _ler();
  }

  void _digitou(String t) {
    _espera?.cancel();
    _espera = Timer(const Duration(milliseconds: 350), () {
      if (!mounted || t.trim() == _buscada) return;
      setState(() => _buscada = t.trim());
      _ler();
    });
  }

  void _limpar() {
    _espera?.cancel();
    _busca.clear();
    setState(() => _buscada = '');
    _ler();
  }

  @override
  Widget build(BuildContext context) {
    final estado = EstadoDoApp.de(context);
    final leitura = estado.paraVoce;
    final d = leitura?.dado;
    return Scaffold(
      body: Column(children: [
        TopoDaTela('Para você', detalhe: estado.nomeDaLoja),
        Expanded(
          child: RefreshIndicator(
            onRefresh: _ler,
            child: ListView(
              padding: const EdgeInsets.fromLTRB(14, 12, 14, 20),
              physics: const AlwaysScrollableScrollPhysics(),
              children: [
                if (estado.semInternet) Padding(padding: const EdgeInsets.only(bottom: 12), child: FaixaSemInternet(lido: d == null ? null : lidoEscrito(d.lidoEm))),
                Text('O que tem prazo mais curto vem primeiro. Responder aqui ou no WhatsApp dá no mesmo: respondeu num lugar, o outro já sabe.', style: TextStyle(fontSize: 14.5, color: context.cores.tinta2)),
                const SizedBox(height: 6),
                Wrap(spacing: 8, children: [
                  for (final s in SituacaoDoCartao.values)
                    Pilula(switch (d?.contagens[s]) { null => s.rotulo, final n => '${s.rotulo} ($n)' }, escolhida: s == _situacao, aoTocar: () => _escolher(s)),
                ]),
                const SizedBox(height: 4),
                TextField(
                  controller: _busca,
                  onChanged: _digitou,
                  textInputAction: TextInputAction.search,
                  decoration: InputDecoration(
                    labelText: 'Buscar',
                    helperText: 'Por fornecedor, produto ou pessoa',
                    helperMaxLines: 3,
                    prefixIcon: const Icon(Icons.search),
                    suffixIcon: _busca.text.isEmpty && _buscada.isEmpty ? null : IconButton(tooltip: 'Limpar a busca', icon: const Icon(Icons.close), onPressed: _limpar),
                  ),
                ),
                const SizedBox(height: 12),
                if (d == null)
                  leitura?.erro == null
                      ? const Cartao(child: Lendo(linhas: 4, oQue: 'Lendo o que espera por você'))
                      : NaoLi(
                          'Não consegui ler agora o que espera por você.',
                          motivo: leitura!.erro,
                          texto: 'Isso não quer dizer que não há nada. O que for obrigatório continua saindo no WhatsApp.',
                          aoTentar: _ler,
                        )
                else
                  ..._lista(context, d, leitura!.erro != null && !estado.semInternet),
              ],
            ),
          ),
        ),
      ]),
      bottomNavigationBar: const BaseDoMister(),
    );
  }

  List<Widget> _lista(BuildContext context, ParaVoce d, bool naoAtualizou) => [
        if (naoAtualizou)
          Padding(
            padding: const EdgeInsets.only(bottom: 12),
            child: NaoLi('Não consegui atualizar agora.', texto: 'O que você vê é de ${instanteEscrito(d.lidoEm)}.', aoTentar: _ler),
          ),
        if (d.pausadoEm != null)
          Padding(
            padding: const EdgeInsets.only(bottom: 12),
            child: Recado(
              icone: Icons.notifications_paused_outlined,
              tom: Tom.aviso,
              titulo: 'Avisos do WhatsApp em pausa',
              texto: 'Você pausou os avisos no WhatsApp em ${instanteEscrito(d.pausadoEm)}. Enquanto isso, tudo aparece só aqui, também os avisos obrigatórios.',
            ),
          ),
        if (!d.whatsappLigado)
          const Padding(
            padding: EdgeInsets.only(bottom: 12),
            child: Recado(
              icone: Icons.phonelink_off,
              tom: Tom.aviso,
              titulo: 'Falta ligar o seu WhatsApp ao Mister.',
              texto: 'Sem ele, você vê tudo, mas não responde por aqui. Ligue no Regem, em Mister › Pessoas.',
            ),
          ),
        if (d.itens.isEmpty) _vazio(d) else for (final c in d.itens) Padding(key: ValueKey(c.id), padding: const EdgeInsets.only(bottom: 12), child: CartaoNaLista(c)),
        if (d.cortado) Text('Há mais do que cabe aqui: esta lista e as contagens trazem só o mais recente.', style: TextStyle(fontSize: 14, color: context.cores.tinta2)),
      ];

  Widget _vazio(ParaVoce d) {
    if (_buscada.isNotEmpty) {
      return Recado(icone: Icons.search_off, titulo: 'Nada com esse filtro.', texto: 'Tente outra palavra ou limpe a busca.', acao: 'Limpar a busca', aoAgir: _limpar);
    }
    if (_situacao == SituacaoDoCartao.espera) {
      return Recado(
        icone: Icons.check_circle_outline,
        titulo: 'Nada espera por você agora.',
        texto: 'O Mister leu tudo ${instanteEscrito(d.lidoEm)}. Quando aparecer algo que precise da sua resposta, ele chama.',
      );
    }
    return Recado(
      icone: Icons.inbox_outlined,
      titulo: 'Nada aqui por enquanto.',
      texto: switch (_situacao) {
        SituacaoDoCartao.andamento => 'O que você já respondeu e ainda não terminou aparece aqui.',
        SituacaoDoCartao.feita => 'O que foi feito com a sua resposta aparece aqui.',
        SituacaoDoCartao.guardado => 'O que o Mister não mandou ao seu WhatsApp aparece aqui, com o motivo.',
        _ => 'O que passou da hora sem resposta aparece aqui. Nada é feito sem você.',
      },
    );
  }
}
