'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { ApiError, handleApiError } from '@/lib/api';
import { apiCompras } from '@/lib/api-compras-prontas';
import {
  comAsMarcasDeAgora, faltamMarcas, mudancasDoPedido, pedidoDaRecusa, rotuloDeAbrir, semMarcaDaRecusa, vaiNoPedido, type MarcaDoItem, type PedidoNaGaveta,
} from '@/lib/compras-prontas';
import { envioEmAberto, quemPediu } from '@/lib/envio-ao-fornecedor';
import { lerComAbaVisivel } from '@/lib/leitura-com-aba-visivel';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { toast } from '@/lib/toast';
import { useLevarOFoco } from '@/lib/use-levar-o-foco';
import { Button } from '@/components/ui/button';
import { SkeletonList } from '@/components/ui/skeleton';
import { Gaveta } from '@/components/ui/sobreposto';
import { texto2 } from '@/components/ui/lista';
import { Faixa } from '@/components/fiscal/conferencia/faixa';
import { BOTAO_DO_PE, Par, Pares, Secao } from '@/components/financeiro/contas/pecas';
import { OEnvio } from '@/components/compras/envio/envio';
import { Mandar } from '@/components/compras/envio/mandar';
import { FaixaDoPlastico } from '@/components/compras/faixa-do-plastico';
import { ItensDoPronto, MudarQuantidades } from './itens-do-pronto';

// A GAVETA DO PEDIDO PRONTO (protótipo `mockups/regem-compras-e-fornecedores.html`, "O que pedir" › Abrir): até quando mandar, o que vai
// e a conta de cada quantidade, o que ficou de fora, o jogo e o feriado, e para quem vai. São dois caminhos: "Mandar" sai pelo Regem, no
// diálogo do "enviar 4"; "Abrir no meu WhatsApp" faz o pedido em Estoque › Pedidos e abre a mensagem pronta, que a pessoa manda. Toda
// ação leva a versão que está na tela: se o pedido mudou enquanto ela olhava, a porta recusa e devolve o de agora, e o que ela escreveu
// continua nos campos.

type Estado = { tipo: 'carregando' } | { tipo: 'erro'; msg: string; sumiu: boolean } | { tipo: 'pronto'; p: PedidoNaGaveta };
type Recado = { tom: 'aviso' | 'critico'; titulo: string; texto?: string };
type Fazendo = '' | 'guardar' | 'voltar' | 'abrir';
const NADA_ESCRITO: Readonly<Record<string, string>> = {};
const RELER_MS = 5_000;

export function GavetaDoPronto({ id, podePedir, voltarPara, aoFechar, aoMudar, aoEscrever, aoMandar }: {
  id: string;
  podePedir: boolean;
  /** Para onde o foco vai quando a linha que abriu saiu da lista. */
  voltarPara: string;
  aoFechar: () => void;
  /** O pedido mudou: a lista relê. */
  aoMudar: () => void;
  /** O pedido já está em Estoque › Pedidos: abre a mensagem ao fornecedor, como sempre. */
  aoEscrever: (pedido: { id: string; nome: string }) => void;
  /** Saiu pelo Regem: o pedido já está em Estoque › Pedidos, e a gaveta fecha. */
  aoMandar: () => void;
}) {
  const base = useId();
  const idDoTopo = `${base}-topo`;
  const idDoRecado = `${base}-recado`;
  const idDoCampo = (itemId: string) => `${base}-q-${itemId}`;
  const idDaMarca = (itemId: string) => `${base}-m-${itemId}`;

  const [estado, setEstado] = useState<Estado>({ tipo: 'carregando' });
  // Nulo = lendo o pedido. Só o campo tocado entra: o que a pessoa não mexeu acompanha o pedido de agora.
  const [escritos, setEscritos] = useState<Record<string, string> | null>(null);
  const [erros, setErros] = useState<Record<string, string>>({});
  const [marcas, setMarcas] = useState<Record<string, string>>({});
  const [fazendo, setFazendo] = useState<Fazendo>('');
  const [recado, setRecado] = useState<Recado | null>(null);
  /** O diálogo "Mandar" aberto, com as marcas escolhidas. */
  const [mandando, setMandando] = useState<MarcaDoItem[] | null>(null);
  const ler = useRef(soAMaisNova()).current;
  const p = estado.tipo === 'pronto' ? estado.p : null;
  const mudando = escritos !== null;

  const carregar = useCallback(() => {
    setEstado({ tipo: 'carregando' });
    void ler(
      () => apiCompras.pedido(id),
      (r) => setEstado({ tipo: 'pronto', p: r }),
      (e) => setEstado({ tipo: 'erro', msg: handleApiError(e, 'Não consegui abrir este pedido agora.'), sumiu: e instanceof ApiError && e.status === 404 }),
    );
  }, [id, ler]);
  useEffect(() => {
    carregar();
    return () => ler.invalidar();
  }, [carregar, ler]);

  // O foco vai para onde a atenção tem de ir: o recado que apareceu, o primeiro campo ao começar a mudar, o topo ao terminar.
  const irPara = useLevarOFoco();
  const avisar = (r: Recado) => {
    setRecado(r);
    irPara(idDoRecado);
  };
  const pedirMarcas = (faltam: string[]) => {
    setRecado({ tom: 'aviso', titulo: faltam.length === 1 ? 'Falta escolher a marca de um produto.' : `Falta escolher a marca de ${faltam.length} produtos.` });
    irPara(idDaMarca(faltam[0]));
  };
  /** As marcas que vão. Nulo: falta escolher, e a tela já mostra qual. */
  function marcasParaIr(): MarcaDoItem[] | null {
    if (!p) return null;
    const faltam = faltamMarcas(p.itens, marcas);
    if (!faltam.length) return p.itens.flatMap((i) => (vaiNoPedido(i) && i.marcas.length && marcas[i.itemId] ? [{ itemId: i.itemId, marca: marcas[i.itemId] }] : []));
    pedirMarcas(faltam.map((i) => i.itemId));
    return null;
  }

  // O pedido de agora, sem apagar o que está na tela: depois do diálogo, e enquanto uma mensagem ainda está saindo.
  const reler = useCallback(
    (aoLer?: () => void, aoFalhar?: () => void) =>
      void ler(
        () => apiCompras.pedido(id),
        (r) => {
          setEstado({ tipo: 'pronto', p: r });
          aoLer?.();
        },
        () => aoFalhar?.(),
      ),
    [id, ler],
  );
  const saindo = p?.envio.ultimo?.situacao === 'mandando';
  useEffect(() => (saindo ? lerComAbaVisivel(() => reler(), RELER_MS) : undefined), [saindo, reler]);
  /** A mensagem mexeu com o pedido: ele aparece como ficou, e a lista também. */
  function mudouPelaMensagem() {
    aoMudar();
    reler(
      () => irPara(idDoTopo),
      () => avisar({ tom: 'aviso', titulo: 'Não consegui atualizar este pedido agora.', texto: 'Feche e abra de novo para ver como ele ficou.' }),
    );
  }

  async function fazer(qual: Fazendo, acao: () => Promise<void>) {
    if (fazendo) return;
    setFazendo(qual);
    setRecado(null);
    try {
      await acao();
    } catch (e) {
      recusado(e);
    } finally {
      setFazendo('');
    }
  }
  function recusado(e: unknown) {
    const recusa = e instanceof ApiError ? e : null;
    const agora = pedidoDaRecusa(recusa?.details);
    if (agora) {
      setEstado({ tipo: 'pronto', p: agora });
      aoMudar();
      // Já fechou: a faixa de cima diz por quê, e não há mais o que mudar.
      return agora.fechado ? pararDeMudar() : avisar({ tom: 'aviso', titulo: handleApiError(e, 'Este pedido mudou. Confira as quantidades de agora.') });
    }
    const semMarca = recusa?.code === 'ESCOLHA_A_MARCA' ? semMarcaDaRecusa(recusa.details) : [];
    if (p && semMarca.length) {
      setEstado({ tipo: 'pronto', p: comAsMarcasDeAgora(p, semMarca) });
      return pedirMarcas(semMarca.map((i) => i.itemId));
    }
    if (recusa && (recusa.status === 404 || recusa.status === 409)) aoMudar();
    avisar({ tom: 'critico', titulo: handleApiError(e, 'Não deu certo agora.'), texto: 'Nada foi mandado ao fornecedor.' });
  }

  function guardar() {
    if (!p || !escritos) return;
    const m = mudancasDoPedido(p.itens, escritos);
    setErros(m.erros);
    const ruim = p.itens.find((i) => m.erros[i.itemId]);
    if (ruim) return irPara(idDoCampo(ruim.itemId));
    if (!m.itens.length) return pararDeMudar();
    void fazer('guardar', async () => {
      const novo = await apiCompras.mudarQuantidades(p.id, p.versao, m.itens);
      aoMudar();
      if (m.ficaVazio) {
        toast.success('Certo: este pedido não sai desta vez.');
        return aoFechar();
      }
      setEstado({ tipo: 'pronto', p: novo });
      toast.success('Quantidades guardadas.');
      pararDeMudar();
    });
  }
  function pararDeMudar() {
    setEscritos(null);
    setErros({});
    irPara(idDoTopo);
  }
  function voltarAConta() {
    if (!p) return;
    void fazer('voltar', async () => {
      const novo = await apiCompras.voltar(p.id, p.versao);
      setEstado({ tipo: 'pronto', p: novo });
      aoMudar();
      toast.success('As quantidades voltaram à conta do Regem.');
      irPara(idDoTopo);
    });
  }
  function mandar() {
    const escolhidas = marcasParaIr();
    if (!escolhidas) return;
    setRecado(null);
    setMandando(escolhidas);
  }
  function abrir() {
    const escolhidas = marcasParaIr();
    if (!p || !escolhidas) return;
    void fazer('abrir', async () => {
      const r = await apiCompras.abrir(p.id, p.versao, escolhidas);
      aoMudar();
      aoEscrever({ id: r.listaId, nome: r.nome });
    });
  }

  const aberto = !!p && !p.fechado;
  const ficaVazio = !!p && mudando && mudancasDoPedido(p.itens, escritos).ficaVazio;
  const acao = p?.envio.acao;
  // Até saber se a mensagem foi, o pedido não muda e nada sai de novo.
  const preso = envioEmAberto(p?.envio.ultimo);

  let rodape: React.ReactNode;
  if (aberto && podePedir && mudando)
    rodape = (
      <>
        <Button type="button" variant="outline" className={BOTAO_DO_PE} disabled={!!fazendo} onClick={pararDeMudar}>Cancelar</Button>
        <Button type="button" className={BOTAO_DO_PE} disabled={!!fazendo} onClick={guardar}>
          {fazendo === 'guardar' ? 'Guardando…' : ficaVazio ? 'Não pedir desta vez' : 'Guardar as quantidades'}
        </Button>
      </>
    );
  else if (aberto && podePedir && !preso)
    rodape = (
      <>
        {p.mexido && !p.daCotacao && (
          <Button type="button" variant="outline" className={BOTAO_DO_PE} disabled={!!fazendo} onClick={voltarAConta}>
            {fazendo === 'voltar' ? 'Voltando…' : 'Voltar à conta do Regem'}
          </Button>
        )}
        <Button type="button" variant="outline" className={BOTAO_DO_PE} disabled={!!fazendo}
          onClick={() => {
            setRecado(null);
            setEscritos({});
            irPara(idDoCampo(p.itens[0]?.itemId ?? ''));
          }}>
          Mudar as quantidades
        </Button>
        {/* Acima do teto, quem manda é o presidente: o gerente só pede. */}
        {acao !== 'pedir' && (
          <Button type="button" variant={acao === 'mandar' ? 'outline' : 'default'} className={BOTAO_DO_PE} disabled={!!fazendo} onClick={abrir}>
            {fazendo === 'abrir' ? 'Abrindo…' : rotuloDeAbrir(p.fornecedor)}
          </Button>
        )}
        {acao === 'mandar' && <Button type="button" className={BOTAO_DO_PE} disabled={!!fazendo} onClick={mandar}>Mandar</Button>}
        {acao === 'pedir' && !p.envio.pediu && <Button type="button" className={BOTAO_DO_PE} disabled={!!fazendo} onClick={mandar}>Pedir ao presidente</Button>}
      </>
    );
  else
    rodape = (
      <>
        <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={aoFechar}>Fechar</Button>
        {p?.listaId && podePedir && (
          <Button type="button" className={BOTAO_DO_PE} onClick={() => aoEscrever({ id: p.listaId ?? '', nome: p.fornecedor.nome })}>Ver a mensagem ao fornecedor</Button>
        )}
      </>
    );

  return (
    <>
      <Gaveta titulo={p ? p.fornecedor.nome : 'Pedido pronto'} aoFechar={aoFechar} voltarPara={voltarPara} rodape={rodape}>
        {estado.tipo === 'carregando' && (
          <div aria-busy="true">
            <p className="sr-only" role="status">Carregando o pedido…</p>
            <SkeletonList rows={4} />
          </div>
        )}
        {estado.tipo === 'erro' && (
          <div role="alert" className="space-y-3 text-sm">
            <p className="break-words">{estado.msg}</p>
            {!estado.sumiu && <Button type="button" variant="outline" onClick={carregar}>Tentar de novo</Button>}
          </div>
        )}
        {p && (
          <div className="space-y-4" data-pedido-pronto={mudando ? 'mudando' : 'lendo'}>
            <p className={`break-words text-sm ${texto2}`}>Rascunho {p.numero} · {p.loja.nome}</p>
            {recado && <Faixa id={idDoRecado} tom={recado.tom} alerta titulo={recado.titulo} texto={recado.texto} />}
            {p.fechado ? (
              <Faixa id={idDoTopo} tom="neutro" titulo="Este pedido pronto não está mais aberto." texto={p.fechado} />
            ) : (
              <Faixa id={idDoTopo} tom={p.limite.passou ? 'aviso' : 'marca'} titulo={p.limite.texto} texto={p.chega} />
            )}
            {aberto && !mudando && (
              <>
                {p.envio.pediu && <Faixa tom="info" titulo={quemPediu(p.envio.pediu) ?? ''} texto={acao === 'mandar' ? 'Confira e toque em "Mandar".' : 'Quem manda é ele. Até lá, o pedido fica aqui.'} />}
                {p.envio.ultimo && (
                  <Secao titulo="A última mensagem">
                    <OEnvio e={p.envio.ultimo} manda={acao !== 'nao'} marca aoMudar={mudouPelaMensagem} />
                  </Secao>
                )}
              </>
            )}
            {p.plastico && !p.fechado && <FaixaDoPlastico aviso={p.plastico} />}
            {mudando ? (
              <>
                <MudarQuantidades itens={p.itens} escritos={escritos} erros={erros} idDoCampo={idDoCampo}
                  aoEscrever={(itemId, texto) => {
                    setEscritos((e) => ({ ...(e ?? NADA_ESCRITO), [itemId]: texto }));
                    setErros((e) => (e[itemId] ? { ...e, [itemId]: '' } : e));
                  }} />
                {ficaVazio && <Faixa tom="aviso" titulo="Com tudo em zero, este pedido não sai desta vez." texto="O próximo vem com a entrega seguinte." />}
              </>
            ) : (
              <ItensDoPronto p={p} marcas={marcas} idDaMarca={idDaMarca} aoEscolherMarca={aberto && podePedir && !preso ? (itemId, marca) => setMarcas((m) => ({ ...m, [itemId]: marca })) : undefined} />
            )}
            {!mudando && (
              <>
                {p.eventos.length > 0 && (
                  <Secao titulo="Jogo e feriado">
                    {p.eventos.map((e) => <p key={e} className="break-words text-sm">{e}</p>)}
                  </Secao>
                )}
                <Secao titulo="Para quem vai">
                  <ContatoDoFornecedor p={p} />
                  {aberto && podePedir && !preso && acao !== 'pedir' && (
                    <p className={`break-words text-xs ${texto2}`}>
                      {acao === 'mandar' ? 'Em "Mandar", a mensagem sai pelo Regem, depois de você conferir. ' : ''}Em &quot;{rotuloDeAbrir(p.fornecedor)}&quot;, o pedido vai para Estoque › Pedidos com a mensagem pronta: quem manda é você.
                    </p>
                  )}
                </Secao>
                <p className={`break-words border-t border-border pt-4 text-xs ${texto2}`}>
                  Conta feita {p.contaEm}.{p.quemMexeu ? ` Quantidades mudadas ${p.quemMexeu.nome ? `por ${p.quemMexeu.nome}, ` : ''}${p.quemMexeu.quando}.` : ''}
                </p>
              </>
            )}
          </div>
        )}
      </Gaveta>
      {p && mandando && (
        <Mandar tipo="pedido" itens={[{ id: p.id, marcas: mandando }]} limite={p.limite.texto} voltarPara={idDoTopo} aoMandar={aoMandar}
          aoFechar={(mexeu) => {
            setMandando(null);
            if (mexeu) mudouPelaMensagem();
          }}
          aoPedir={(novo) => {
            setMandando(null);
            setEstado({ tipo: 'pronto', p: novo });
            aoMudar();
            irPara(idDoTopo);
          }} />
      )}
    </>
  );
}

function ContatoDoFornecedor({ p }: { p: PedidoNaGaveta }) {
  const { contato, telefone, email } = p.fornecedor;
  if (!telefone && !email)
    return (
      <p className="break-words text-sm">
        {contato ? `${contato}. ` : ''}Sem telefone e sem e-mail no cadastro: você copia o texto do pedido. O contato fica em Cadastros › Fornecedores.
      </p>
    );
  return (
    <Pares>
      {contato && <Par rotulo="Quem atende">{contato}</Par>}
      {telefone && <Par rotulo="Telefone"><span className="whitespace-nowrap">{telefone}</span></Par>}
      {email && <Par rotulo="E-mail">{email}</Par>}
    </Pares>
  );
}
