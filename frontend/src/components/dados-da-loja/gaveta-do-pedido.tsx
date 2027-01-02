'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { baixarAnexo } from '@/lib/anexo-do-servidor';
import { ApiError, handleApiError } from '@/lib/api';
import { apiDados, type Papel } from '@/lib/api-dados-da-loja';
import { acoesDoPe, TOM, type AcaoDoPedido, type PedidoAberto, type QuemPediu } from '@/lib/dados-da-loja';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { Selo, texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { Gaveta } from '@/components/ui/sobreposto';
import { BOTAO_DO_PE, Faixa, Historico, Secao } from '@/components/financeiro/contas/pecas';
import { DialogoDoCadastro, DialogoDoCodigo, DialogoDoDocumento, DialogoSeparei } from './dialogos-da-loja';
import { baixarACopia, DialogoApagar, DialogoCashback, DialogoCorrigi, DialogoDaCopia, DialogoDaResposta, DialogoEncerrar, DialogoEntregarGravacao } from './dialogos-do-presidente';
import { FaixaDe, Linhas, ParesDe, type DoDialogo } from './pecas';

// A GAVETA DO PEDIDO, que só o presidente e o C&O abrem: o prazo, quem é a pessoa, o que sai e o que fica (quantos, nunca o conteúdo) e o que aconteceu.
// As frases e as ações saem prontas do servidor: a tela só mostra o que ele devolveu.

type Estado = { tipo: 'carregando' } | { tipo: 'erro' | 'fora'; msg: string } | { tipo: 'pronto'; g: PedidoAberto; velha: string | null };
type ComDialogo = Exclude<AcaoDoPedido, 'lembrar' | 'prova'>;

const ROTULO: Record<AcaoDoPedido, string> = {
  codigo: 'Mandar o código', documento: 'Eu vi o documento', cadastro: 'Achar o cadastro', separei: 'Já separei', lembrar: 'Lembrar a gerência',
  apagar: 'Apagar', cashback: 'Avisar do cashback', copia: 'Entregar a cópia', corrigi: 'Já corrigi', entregar: 'Entregar a gravação', responder: 'Responder',
  fechar: 'Encerrar o pedido', prova: 'Baixar a prova',
};
const CONFERENCIA = { conferido: { tom: 'ok', rotulo: 'Conferido' }, falta: { tom: 'aviso', rotulo: 'Falta conferir' }, nao_precisa: { tom: 'neutro', rotulo: 'Não precisa' } } as const;
const EM_QUEM_E: readonly AcaoDoPedido[] = ['codigo', 'documento', 'cadastro'];

function QuemE({ g, aoAbrir }: { g: PedidoAberto; aoAbrir: (a: ComDialogo) => void }) {
  const { estado, texto, cadastro, codigo } = g.quemE;
  const acoes = EM_QUEM_E.filter((a) => g.acoes.includes(a)) as ComDialogo[];
  const rotulo = (a: ComDialogo) => (a === 'codigo' && codigo ? 'Digitar o código' : a === 'cadastro' && cadastro ? 'Trocar o cadastro' : ROTULO[a]);
  return (
    <Secao titulo="Quem é">
      <div className="space-y-3 text-sm">
        <Selo tom={CONFERENCIA[estado].tom}>{CONFERENCIA[estado].rotulo}</Selo>
        <p className="break-words">{texto}</p>
        {cadastro && (
          <p className="break-words">
            No cadastro: <b>{cadastro.nome || 'sem nome'}</b>
            {cadastro.telefone && <span className="whitespace-nowrap">, {cadastro.telefone}</span>}.
          </p>
        )}
        {cadastro?.outroNome && <Faixa tom="aviso">O nome do cadastro é diferente do nome que a pessoa disse. Confira antes de seguir.</Faixa>}
        {acoes.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {acoes.map((a) => (
              <Button key={a} type="button" variant="outline" className={BOTAO_DO_PE} onClick={() => aoAbrir(a)}>
                {rotulo(a)}
              </Button>
            ))}
          </div>
        )}
      </div>
    </Secao>
  );
}

/** Quantos, e para onde vai cada um. */
function OQueTem({ g, children }: { g: PedidoAberto; children?: React.ReactNode }) {
  return (
    <Secao titulo={g.tem.titulo}>
      <div className="space-y-3 text-sm">
        {g.tem.aviso && <Faixa tom="aviso">{g.tem.aviso}</Faixa>}
        {g.tem.atencao && <Faixa tom="aviso">{g.tem.atencao}</Faixa>}
        <Linhas
          itens={g.tem.itens.map((i) => ({
            chave: i.titulo,
            titulo: i.titulo,
            texto: i.detalhe,
            lado: (
              <Selo tom={TOM[i.tom]} quebrar>
                {i.destino}
              </Selo>
            ),
          }))}
        />
        {children}
      </div>
    </Secao>
  );
}

/** A cópia já feita: até quando ela abre, e se a pessoa abriu. */
function ACopia({ g, baixar }: { g: PedidoAberto; baixar: () => void }) {
  if (!g.copia) return null;
  const { link, ate, aberta, saiu, travada } = g.copia;
  const [tom, texto] = travada
    ? (['critico', 'Cinco códigos errados: o link não abre mais, e o arquivo saiu daqui. Para outra cópia, anote um pedido novo.'] as const)
    : saiu
      ? (['neutro', `O arquivo já saiu do Regem.${link ? (aberta ? ` A pessoa abriu em ${aberta}.` : ' A pessoa não abriu.') : ''} Para outra cópia, anote um pedido novo.`] as const)
      : link
        ? ([aberta ? 'ok' : 'info', aberta ? `A pessoa abriu em ${aberta}. O link abre até ${ate}.` : `Ainda não abriram. O link abre até ${ate}.`] as const)
        : (['info', `Dá para baixar de novo até ${ate}. Depois, o arquivo sai daqui.`] as const);
  return (
    <Secao titulo="A cópia">
      <div className="space-y-3 text-sm">
        <Faixa tom={tom} titulo={link ? 'Por link, com código' : 'Impressa, na loja'}>
          {texto}
        </Faixa>
        {!link && !saiu && (
          <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={baixar}>
            Baixar a cópia
          </Button>
        )}
      </div>
    </Secao>
  );
}

function Entregue({ g, baixar }: { g: PedidoAberto; baixar: () => void }) {
  const x = g.gravacao;
  if (!x?.quem) return null;
  return (
    <>
      <ParesDe
        linhas={[
          { rotulo: 'Quem pediu', valor: x.quem === 'policia' ? 'A polícia' : 'A Justiça' },
          ...(x.papel ? [{ rotulo: 'Número do papel', valor: x.papel }] : []),
          ...(x.recebeu ? [{ rotulo: 'Quem recebeu', valor: x.recebeu }] : []),
        ]}
      />
      {x.temFoto && (
        <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={baixar}>
          Baixar o pedido assinado
        </Button>
      )}
    </>
  );
}

export function GavetaDoPedido({ id, tipo, aoAbrir, aoFechar, aoMudar }: DoDialogo & { id: string; tipo: 'pedido' | 'saida'; aoAbrir: (id: string) => void }) {
  const [estado, setEstado] = useState<Estado>({ tipo: 'carregando' });
  const [dialogo, setDialogo] = useState<ComDialogo | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const ler = useRef(soAMaisNova()).current;

  const carregar = useCallback(() => {
    // Quem já está na tela continua nela enquanto a leitura nova não chega: o diálogo aberto não se desfaz.
    setEstado((e) => (e.tipo === 'pronto' ? e : { tipo: 'carregando' }));
    void ler(
      () => (tipo === 'saida' ? apiDados.abrirSaida(id) : apiDados.abrir(id)),
      (g) => setEstado({ tipo: 'pronto', g, velha: null }),
      (e) => {
        if (e instanceof ApiError && e.status === 404) return setEstado({ tipo: 'fora', msg: handleApiError(e, 'Pedido não encontrado.') });
        const msg = handleApiError(e, 'Não consegui abrir este pedido agora.');
        setEstado((antes) => (antes.tipo === 'pronto' ? { ...antes, velha: msg } : { tipo: 'erro', msg }));
      },
    );
  }, [id, tipo, ler]);
  useEffect(() => {
    carregar();
    return () => ler.invalidar();
  }, [carregar, ler]);

  const mudou = () => {
    carregar();
    aoMudar();
  };
  const g = estado.tipo === 'pronto' ? estado.g : null;

  const uma = async (fazer: () => Promise<void>, semResposta: string) => {
    if (ocupado) return;
    setOcupado(true);
    try {
      await fazer();
    } catch (e) {
      toast.error(handleApiError(e, semResposta), 8000);
      if (e instanceof ApiError && e.status === 409) mudou();
    } finally {
      setOcupado(false);
    }
  };
  const baixar = (qual: () => Promise<Papel>, semResposta: string) =>
    uma(async () => {
      const { blob, nome } = await qual();
      baixarAnexo(blob, nome);
    }, semResposta);
  const agir = (a: AcaoDoPedido) => {
    if (!g) return;
    if (a === 'prova') return void baixar(() => apiDados.baixarProva(g.id, g.numero as number), 'Não consegui baixar a prova agora. Tente de novo.');
    if (a === 'lembrar')
      return void uma(async () => {
        const r = await apiDados.lembrar(g.id, g.versao);
        if (r.avisa) toast.success('O Mister lembra a gerência pelo WhatsApp em até um minuto.');
        else toast.info('Ninguém da gerência ligou o WhatsApp ao Mister. Fale com a loja: a parte que falta aparece na tela dela.', 9000);
        mudou();
      }, 'Não consegui lembrar a gerência agora. Tente de novo.');
    setDialogo(a);
  };

  const pe = g ? acoesDoPe(g.acoes) : [];
  return (
    <>
      <Gaveta
        titulo={g?.titulo ?? 'O pedido'}
        aoFechar={aoFechar}
        fecharNoFundo
        rodape={
          <>
            {pe.map((a, i) => (
              <Button key={a} type="button" variant={i ? 'outline' : 'default'} className={BOTAO_DO_PE} disabled={ocupado || (a === 'apagar' && !!g?.tem.aviso)} onClick={() => agir(a)}>
                {ROTULO[a]}
              </Button>
            ))}
            <Button type="button" variant="outline" onClick={aoFechar}>
              Fechar
            </Button>
          </>
        }
      >
        {estado.tipo === 'carregando' && (
          <div aria-busy="true">
            <p className="sr-only" role="status">
              Abrindo o pedido…
            </p>
            <SkeletonList rows={4} />
          </div>
        )}
        {(estado.tipo === 'erro' || estado.tipo === 'fora') && (
          <Faixa tom={estado.tipo === 'fora' ? 'aviso' : 'critico'} aoVivo>
            <p>{estado.msg}</p>
            {estado.tipo === 'erro' && (
              <Button type="button" size="sm" variant="outline" className="mt-2" onClick={carregar}>
                Tentar de novo
              </Button>
            )}
          </Faixa>
        )}
        {estado.tipo === 'pronto' && g && (
          <div className="space-y-5">
            {estado.velha && (
              <Faixa tom="aviso" aoVivo>
                <p>{estado.velha} O que você vê é da leitura de antes.</p>
                <Button type="button" size="sm" variant="outline" className="mt-2" onClick={carregar}>
                  Tentar de novo
                </Button>
              </Faixa>
            )}
            <p className={`break-words text-sm ${texto2}`}>{g.subtitulo}</p>
            <FaixaDe faixa={g.topo} />
            <Secao titulo="O pedido">
              <ParesDe linhas={g.oPedido} />
            </Secao>
            <QuemE g={g} aoAbrir={setDialogo} />
            {g.prazo.length > 0 && (
              <Secao titulo="O prazo">
                <ParesDe linhas={g.prazo} />
              </Secao>
            )}
            {g.tem.itens.length > 0 && (
              <OQueTem g={g}>
                {g.acoes.includes('separei') && (
                  <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={() => setDialogo('separei')}>
                    {ROTULO.separei}
                  </Button>
                )}
                <Entregue g={g} baixar={() => void baixar(() => apiDados.baixarPedidoAssinado(g.id, g.numero as number), 'Não consegui baixar o papel agora. Tente de novo.')} />
              </OQueTem>
            )}
            <ACopia g={g} baixar={() => void baixarACopia(g.id, g.numero as number)} />
            {g.aconteceu.length > 0 && (
              <Secao titulo="O que aconteceu">
                <Historico itens={g.aconteceu.map((e) => ({ texto: e.texto, quem: null, quando: e.quando }))} />
              </Secao>
            )}
          </div>
        )}
      </Gaveta>
      {g && dialogo && <DialogoDoPedido qual={dialogo} g={g} aoAbrir={aoAbrir} aoFechar={() => setDialogo(null)} aoMudar={mudou} />}
    </>
  );
}

function DialogoDoPedido({ qual, g, aoAbrir, ...d }: DoDialogo & { qual: ComDialogo; g: PedidoAberto; aoAbrir: (id: string) => void }) {
  const alvo = { id: g.id, numero: g.numero as number, versao: g.versao };
  const trecho = g.gravacao?.trecho ?? '';
  const gravado = g.dias.gravado ?? g.dias.pediu;
  switch (qual) {
    case 'codigo':
      return <DialogoDoCodigo alvo={alvo} telefone={g.quemE.cadastro?.telefone ?? null} valendo={g.quemE.codigo} {...d} />;
    case 'documento':
      return <DialogoDoDocumento alvo={alvo} nome={g.titulo} de={g.dias.pediu} hoje={g.dias.hoje} {...d} />;
    case 'cadastro':
      return <DialogoDoCadastro alvo={alvo} quem={g.quem as QuemPediu} jaTem={!!g.quemE.cadastro} aoAbrir={aoAbrir} {...d} />;
    case 'separei':
      return <DialogoSeparei alvo={alvo} trecho={trecho} de={gravado} hoje={g.dias.hoje} {...d} />;
    case 'apagar':
      return <DialogoApagar alvo={alvo} aberto={g} {...d} />;
    case 'cashback':
      return <DialogoCashback alvo={alvo} nome={g.titulo} texto={g.textos.cashback ?? ''} {...d} />;
    case 'copia':
      return <DialogoDaCopia alvo={alvo} aberto={g} {...d} />;
    case 'corrigi':
      return <DialogoCorrigi alvo={alvo} aberto={g} {...d} />;
    case 'entregar':
      return <DialogoEntregarGravacao alvo={alvo} trecho={trecho} de={gravado} hoje={g.dias.hoje} {...d} />;
    case 'responder':
      return <DialogoDaResposta texto={g.textos.resposta ?? ''} encerrar={g.fechos.some((f) => f.como === 'respondido')} aoFechar={d.aoFechar} />;
    case 'fechar':
      return <DialogoEncerrar alvo={alvo} fechos={g.fechos.filter((f) => f.como !== 'corrigido')} {...d} />;
  }
}
