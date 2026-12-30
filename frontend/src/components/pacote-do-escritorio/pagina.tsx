'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { baixarAnexo } from '@/lib/anexo-do-servidor';
import { ApiError, handleApiError } from '@/lib/api';
import { apiPagina } from '@/lib/api-pacote-publico';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { abertaCom, LIMITES, soOMes, type Anotado, type AnotadoNoPapel, type Entregou, type NaPagina, type TipoDaVolta } from '@/lib/pacote-contador';
import { toast } from '@/lib/toast';
import { uuid } from '@/lib/uuid';
import { RegemMark } from '@/components/brand/regem-mark';
import { AREA_DE_TEXTO, BOTAO_DO_PE } from '@/components/financeiro/contas/pecas';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { texto2 } from '@/components/ui/lista';
import { Dialogo } from '@/components/ui/sobreposto';
import { Cartao, OCodigo, OContato, OLinkFechado, Titulo, type Recusar } from './entrada';
import { NADA_PARA_MANDAR, type ParaMandar } from './mandar-de-volta';
import { PaginaAberta } from './pagina-aberta';
import { OPapel } from './papel';

// A PÁGINA QUE O ESCRITÓRIO ABRE (`/k/<endereço>`; protótipo `mockups/regem-pacote-do-contador.html`, "A página do contador"; PC-3, PC-4, PC-9 e PC-10). Sem login, sem o menu
// do Regem e sem outros meses: a pessoa vê só a parte dela. Antes do código aparecem a empresa, o mês, para quem é o link, até quando vale e o final do WhatsApp que recebe o
// código; dos arquivos, do que falta e dos avisos, nada. O mesmo endereço serve ao contato novo, que confirma os dois códigos, e ao papel que a loja mandou fora do mês
// (mig 642): o mesmo código, e no lugar do pacote o texto dela, com o arquivo que veio junto. O assunto do papel só aparece com ele aberto, e nunca no endereço nem no título da aba.
//
// A SESSÃO que o código abre fica só aqui, na memória da aba: nem no endereço, nem no `localStorage`, nem no `sessionStorage`. Recarregar ou fechar pede outro código.

type Tela =
  | { tipo: 'lendo' }
  | { tipo: 'erro'; msg: string }
  /** O endereço não existe, já foi usado, ou é de quem saiu da lista: o servidor não diz qual. */
  | { tipo: 'naoVale'; texto: string }
  | { tipo: 'conferido'; empresa: string; frase: string }
  | { tipo: 'ok'; v: NaPagina };

const NAO_ABRIU = 'Não consegui abrir a página agora. Confira a internet e tente de novo.';
const FECHOU = 'Esta página fechou. Abra de novo com um código.';
const estaAberta = (v: NaPagina | null): boolean => !!v && 'estado' in v && v.estado === 'aberta';

function OQueFalta({ rascunho, aoEscrever, mandar, aoFechar, aoFeito }: {
  /** O que a pessoa já tinha escrito quando a página fechou no meio. */
  rascunho: string;
  aoEscrever: (texto: string) => void;
  mandar: (chave: string, texto: string) => Promise<Anotado | string>;
  aoFechar: () => void;
  aoFeito: (r: Anotado) => void;
}) {
  const [texto, setTexto] = useState(rascunho);
  const [erro, setErro] = useState('');
  const [mandando, setMandando] = useState(false);
  // Uma por pergunta: tocar de novo, sem resposta, não manda duas vezes. O texto que mudou é outra pergunta.
  const chave = useRef({ de: '', id: uuid() });
  const escrever = (v: string) => {
    setTexto(v);
    aoEscrever(v);
  };
  const enviar = async () => {
    const limpo = texto.trim();
    if (mandando || limpo.length < 2) return;
    if (chave.current.de && chave.current.de !== limpo) chave.current = { de: limpo, id: uuid() };
    chave.current.de = limpo;
    setMandando(true);
    setErro('');
    const r = await mandar(chave.current.id, limpo);
    if (typeof r !== 'string') return aoFeito(r);
    setErro(r);
    setMandando(false);
  };
  return (
    <Dialogo
      titulo="O que falta?"
      aoFechar={aoFechar}
      fecharNoFundo={false}
      rodape={
        <>
          <Button type="button" variant="outline" disabled={mandando} onClick={aoFechar}>
            Voltar
          </Button>
          <Button type="button" className={BOTAO_DO_PE} disabled={mandando || texto.trim().length < 2} onClick={() => void enviar()}>
            {mandando ? 'Mandando…' : 'Mandar à loja'}
          </Button>
        </>
      }
    >
      <div className="space-y-4 text-sm">
        <div className="space-y-1">
          <Label htmlFor="pacote-pergunta">Escreva para a loja</Label>
          <textarea id="pacote-pergunta" data-foco-inicial rows={4} maxLength={LIMITES.pergunta} value={texto} onChange={(e) => escrever(e.target.value)} aria-describedby="pacote-pergunta-dica" className={AREA_DE_TEXTO} />
          <p id="pacote-pergunta-dica" className={`break-words text-xs ${texto2}`}>
            Uma coisa por vez. A resposta aparece nesta página.
          </p>
        </div>
        {erro && (
          <p role="alert" className="break-words rounded-md bg-destructive/10 px-3 py-2">
            {erro}
          </p>
        )}
      </div>
    </Dialogo>
  );
}

export function PaginaDoEscritorioPublica({ endereco }: { endereco: string }) {
  const [tela, setTela] = useState<Tela>({ tipo: 'lendo' });
  const [fechou, setFechou] = useState('');
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [perguntando, setPerguntando] = useState(false);
  const sessao = useRef<string | null>(null);
  const rascunho = useRef('');
  /** Os arquivos escolhidos e ainda não mandados. Como o que ela escreveu, sobrevivem a uma página que fechou no meio e se abre com outro código. */
  const [paraMandar, setParaMandar] = useState<ParaMandar>(NADA_PARA_MANDAR);
  const [entregou, setEntregou] = useState<Entregou | null>(null);
  const ler = useRef(soAMaisNova()).current;

  /** A página deixou de estar aberta: a sessão sai da memória, e o que era da pessoa sai da tela. */
  const largar = useCallback((porque: string) => {
    sessao.current = null;
    setPerguntando(false);
    setFechou(porque);
  }, []);
  const carregar = useCallback(
    () =>
      ler(
        () => apiPagina.ver(endereco, sessao.current),
        (v) => {
          if (sessao.current && !estaAberta(v)) largar(FECHOU);
          setTela({ tipo: 'ok', v });
        },
        (e) => {
          if (e instanceof ApiError && e.status === 404) {
            largar('');
            return setTela({ tipo: 'naoVale', texto: e.message });
          }
          const msg = handleApiError(e, NAO_ABRIU);
          // Com a página aberta, a releitura que falha não tira da tela o que a pessoa está usando.
          if (sessao.current) toast.error(msg, 7000);
          else setTela({ tipo: 'erro', msg });
        },
        () => setOcupado((o) => (o === 'ler' ? null : o)),
      ),
    [endereco, ler, largar],
  );
  useEffect(() => {
    void carregar();
    return () => ler.invalidar();
  }, [carregar, ler]);

  const v = tela.tipo === 'ok' ? tela.v : null;
  const pagina = v?.tipo === 'mes' && v.estado === 'aberta' ? v.pagina : null;
  const papel = v?.tipo === 'avulso' && v.estado === 'aberta' ? v.papel : null;
  const aberta = estaAberta(v);
  // De volta à aba: a resposta da loja e a correção aparecem sem recarregar, que pediria outro código. Antes de abrir não se relê: a pessoa foi buscar o código no WhatsApp.
  useEffect(() => {
    if (!aberta) return;
    const voltou = () => {
      if (document.visibilityState === 'visible' && sessao.current) void carregar();
    };
    document.addEventListener('visibilitychange', voltou);
    return () => document.removeEventListener('visibilitychange', voltou);
  }, [aberta, carregar]);

  // Com um arquivo escolhido e não mandado, o navegador pergunta antes de fechar ou recarregar. Se a loja parou de receber por aqui, não há o que perder.
  const porMandar = paraMandar.arquivos.length > 0 && !(pagina && !pagina.deVolta);
  useEffect(() => {
    if (!porMandar) return;
    const saindo = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', saindo);
    return () => window.removeEventListener('beforeunload', saindo);
  }, [porMandar]);

  const recusar: Recusar = (e, padrao) => {
    const r = e instanceof ApiError ? e : null;
    // O link parou depois de a página abrir: a leitura diz em que pé ele está, e o que fazer.
    if (r?.code === 'LINK_NAO_ABRE') {
      largar('');
      void carregar();
      return null;
    }
    if (r?.code === 'LINK_VENCIDO') {
      largar('');
      setTela({ tipo: 'naoVale', texto: r.message });
      return null;
    }
    if (r?.code === 'SESSAO_VENCIDA') {
      largar(r.message || FECHOU);
      void carregar();
      return null;
    }
    // A loja desligou a volta com a página aberta: o bloco sai, e a frase diz por onde mandar.
    if (r?.code === 'GUIAS_DESLIGADAS') void carregar();
    return handleApiError(e, padrao);
  };
  const mostrar = (r: Parameters<typeof abertaCom>[0]) => {
    ler.invalidar();
    setTela({ tipo: 'ok', v: abertaCom(r) });
  };
  const fazer = async <T,>(qual: string, chamar: (s: string) => Promise<T>, aoFeito: (r: T) => void, padrao: string) => {
    if (ocupado || !sessao.current) return;
    setOcupado(qual);
    try {
      aoFeito(await chamar(sessao.current));
    } catch (e) {
      const frase = recusar(e, padrao);
      if (frase) toast.error(frase, 9000);
    } finally {
      setOcupado(null);
    }
  };
  const anotou = (r: Anotado | AnotadoNoPapel) => {
    mostrar(r);
    toast.success(r.frase, 6000);
  };
  const baixar = (id: string) => void fazer(id, (s) => apiPagina.baixar(endereco, s, id), (r) => baixarAnexo(r.blob, r.nome), 'Não consegui baixar agora. Tente de novo.');
  const confirmar = () => void fazer('recebi', (s) => apiPagina.recebi(endereco, s), anotou, 'Não consegui anotar agora. Toque de novo: não conta duas vezes.');

  const mandarDeVolta = (tipo: TipoDaVolta, arquivos: readonly File[]) => {
    setEntregou(null);
    void fazer(
      'mandar',
      (s) => apiPagina.mandarDeVolta(endereco, s, tipo, arquivos),
      (r) => {
        mostrar(r);
        setParaMandar(NADA_PARA_MANDAR);
        setEntregou(r);
      },
      'Não consegui mandar agora. Toque de novo: o que já chegou não entra duas vezes.',
    );
  };

  const deQuem = pagina ?? papel ?? v;
  const empresa = tela.tipo === 'conferido' ? tela.empresa : deQuem && 'empresa' in deQuem ? deQuem.empresa : '';
  const topo = deQuem && 'topo' in deQuem ? deQuem.topo : '';
  return (
    <div className="app-light min-h-screen bg-background font-sans text-foreground">
      <header className="bg-foreground text-card">
        <div className="mx-auto flex max-w-3xl items-center gap-3 px-4 py-3">
          <RegemMark className="h-8 w-8 flex-none" />
          <div className="min-w-0">
            <p className="break-words font-display text-base font-bold">{empresa ? `Regem · ${empresa}` : 'Regem'}</p>
            <p className="break-words text-xs text-card/80">{topo || 'Pacote do contador'}</p>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-3xl px-4 py-5" data-pagina-do-escritorio data-estado={v && 'estado' in v ? v.estado : (v?.tipo ?? tela.tipo)}>
        {tela.tipo === 'lendo' && (
          <p className="rounded-lg border border-border bg-card p-4 text-sm" role="status">
            Abrindo o link…
          </p>
        )}
        {tela.tipo === 'erro' && (
          <Cartao titulo="Não consegui abrir o link">
            <p role="alert" className="break-words">
              {tela.msg}
            </p>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setTela({ tipo: 'lendo' });
                void carregar();
              }}
            >
              Tentar de novo
            </Button>
          </Cartao>
        )}
        {tela.tipo === 'naoVale' && (
          <Cartao titulo="Este link não abre">
            <p className="break-words">{tela.texto || 'Este link não vale mais. Peça outro à loja.'}</p>
            <p className={`break-words ${texto2}`}>Nada do pacote aparece sem o link certo.</p>
          </Cartao>
        )}
        {tela.tipo === 'conferido' && (
          <Cartao titulo="Contato confirmado" focar>
            <p className="break-words">{tela.frase.replace(/^Contato confirmado\.\s*/, '')}</p>
            <p className={`break-words ${texto2}`}>Pode fechar esta página.</p>
          </Cartao>
        )}
        {v?.tipo === 'contato' && (
          <OContato endereco={endereco} c={v} recusar={recusar} aoConfirmar={(frase) => setTela({ tipo: 'conferido', empresa: v.empresa, frase })} aoParar={(texto) => setTela({ tipo: 'naoVale', texto })} />
        )}
        {v && 'estado' in v && v.estado === 'codigo' && (
          <OCodigo
            endereco={endereco}
            link={v}
            fechou={fechou}
            recusar={recusar}
            aoReler={() => void carregar()}
            aoAbrir={(a) => {
              sessao.current = a.sessao;
              setFechou('');
              mostrar(a);
            }}
          />
        )}
        {v && 'estado' in v && v.estado !== 'codigo' && v.estado !== 'aberta' && <OLinkFechado key={v.estado} endereco={endereco} link={v} recusar={recusar} />}
        {papel && <OPapel papel={papel} ocupado={ocupado} aoBaixar={baixar} aoConfirmar={confirmar} />}
        {pagina && (
          <div className="space-y-5">
            <Titulo focar>O pacote de {soOMes(pagina.topo)}</Titulo>
            <PaginaAberta
              pagina={pagina}
              acoes={{
                ocupado,
                aoBaixar: baixar,
                aoBaixarTudo: () => void fazer('tudo', (s) => apiPagina.baixarTudo(endereco, s), (r) => baixarAnexo(r.blob, r.nome), 'Não consegui montar o arquivo agora. Tente de novo.'),
                aoConfirmar: confirmar,
                aoPerguntar: () => setPerguntando(true),
                aoLer: () => {
                  setOcupado('ler');
                  void carregar();
                },
                deVolta: {
                  escolha: paraMandar,
                  aoEscolher: (escolha) => {
                    setEntregou(null);
                    setParaMandar(escolha);
                  },
                  entregou,
                  aoMandar: mandarDeVolta,
                },
              }}
            />
          </div>
        )}
        {pagina && perguntando && (
          <OQueFalta
            rascunho={rascunho.current}
            aoEscrever={(texto) => (rascunho.current = texto)}
            aoFechar={() => setPerguntando(false)}
            aoFeito={(r) => {
              rascunho.current = '';
              setPerguntando(false);
              anotou(r);
            }}
            mandar={async (chave, texto) => {
              try {
                return await apiPagina.perguntar(endereco, sessao.current ?? '', { chave, texto });
              } catch (e) {
                return recusar(e, 'Não consegui mandar agora. Toque de novo: a mesma pergunta não vai duas vezes.') ?? '';
              }
            }}
          />
        )}
      </main>
    </div>
  );
}
