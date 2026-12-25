'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { ApiError, handleApiError } from '@/lib/api';
import { apiCompras } from '@/lib/api-compras-prontas';
import { comAsMarcasDeAgora, faltamMarcas, mudancasDoPedido, pedidoDaRecusa, rotuloDeAbrir, semMarcaDaRecusa, vaiNoPedido, type PedidoNaGaveta } from '@/lib/compras-prontas';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { SkeletonList } from '@/components/ui/skeleton';
import { Gaveta } from '@/components/ui/sobreposto';
import { texto2 } from '@/components/ui/lista';
import { Faixa } from '@/components/fiscal/conferencia/faixa';
import { BOTAO_DO_PE, Par, Pares, Secao } from '@/components/financeiro/contas/pecas';
import { ItensDoPronto, MudarQuantidades } from './itens-do-pronto';

// A GAVETA DO PEDIDO PRONTO (protótipo `mockups/regem-compras-e-fornecedores.html`, "O que pedir" › Abrir): até quando mandar, o que vai
// e a conta de cada quantidade, o que ficou de fora, o jogo e o feriado, e para quem vai. Nesta fase nada sai do Regem: "Abrir no meu
// WhatsApp" faz o pedido em Estoque › Pedidos e abre a mensagem pronta, que a pessoa manda. Toda ação leva a versão que está na tela: se
// o pedido mudou enquanto ela olhava, a porta recusa e devolve o de agora, e o que ela escreveu continua nos campos.

type Estado = { tipo: 'carregando' } | { tipo: 'erro'; msg: string; sumiu: boolean } | { tipo: 'pronto'; p: PedidoNaGaveta };
type Recado = { tom: 'aviso' | 'critico'; titulo: string; texto?: string };
type Fazendo = '' | 'guardar' | 'voltar' | 'abrir';
const NADA_ESCRITO: Readonly<Record<string, string>> = {};

export function GavetaDoPronto({ id, podePedir, voltarPara, aoFechar, aoMudar, aoEscrever }: {
  id: string;
  podePedir: boolean;
  /** Para onde o foco vai quando a linha que abriu saiu da lista. */
  voltarPara: string;
  aoFechar: () => void;
  /** O pedido mudou: a lista relê. */
  aoMudar: () => void;
  /** O pedido já está em Estoque › Pedidos: abre a mensagem ao fornecedor, como sempre. */
  aoEscrever: (pedido: { id: string; nome: string }) => void;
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
  const irPara = (alvo: string) => requestAnimationFrame(() => document.getElementById(alvo)?.focus());
  const avisar = (r: Recado) => {
    setRecado(r);
    irPara(idDoRecado);
  };
  const pedirMarcas = (faltam: string[]) => {
    setRecado({ tom: 'aviso', titulo: faltam.length === 1 ? 'Falta escolher a marca de um produto.' : `Falta escolher a marca de ${faltam.length} produtos.` });
    irPara(idDaMarca(faltam[0]));
  };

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
  function abrir() {
    if (!p) return;
    const faltam = faltamMarcas(p.itens, marcas);
    if (faltam.length) return pedirMarcas(faltam.map((i) => i.itemId));
    const escolhidas = p.itens.flatMap((i) => (vaiNoPedido(i) && i.marcas.length && marcas[i.itemId] ? [{ itemId: i.itemId, marca: marcas[i.itemId] }] : []));
    void fazer('abrir', async () => {
      const r = await apiCompras.abrir(p.id, p.versao, escolhidas);
      aoMudar();
      aoEscrever({ id: r.listaId, nome: r.nome });
    });
  }

  const aberto = !!p && !p.fechado;
  const ficaVazio = !!p && mudando && mudancasDoPedido(p.itens, escritos).ficaVazio;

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
  else if (aberto && podePedir)
    rodape = (
      <>
        {p.mexido && (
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
        <Button type="button" className={BOTAO_DO_PE} disabled={!!fazendo} onClick={abrir}>{fazendo === 'abrir' ? 'Abrindo…' : rotuloDeAbrir(p.fornecedor)}</Button>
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
            <ItensDoPronto p={p} marcas={marcas} idDaMarca={idDaMarca} aoEscolherMarca={aberto && podePedir ? (itemId, marca) => setMarcas((m) => ({ ...m, [itemId]: marca })) : undefined} />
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
                {aberto && podePedir && (
                  <p className={`break-words text-xs ${texto2}`}>O botão faz o pedido em Estoque › Pedidos e abre a mensagem pronta. Quem manda é você.</p>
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
