'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, handleApiError } from '@/lib/api';
import { apiContas } from '@/lib/api-contas-a-pagar';
import {
  botoesDaConta,
  diaBr,
  emReais,
  RECORRENCIAS,
  subtituloDaConta,
  TOM_DA_FAIXA,
  TOM_DA_SITUACAO,
  TOM_DO_CHIP,
  tomDaLinha,
  type BotaoDaConta,
  type ContaAberta,
  type LinhaDeQuemRecebe,
  type Nomeado,
} from '@/lib/contas-a-pagar';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { toast } from '@/lib/toast';
import { cn } from '@/lib/utils';
import { Button, buttonVariants } from '@/components/ui/button';
import { ListaDados, Selo, texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { Dialogo, Gaveta } from '@/components/ui/sobreposto';
import { useAvisarOPresidente } from './avisar';
import { DialogoDaConta, type AcaoComDialogo } from './dialogos-da-conta';
import { BOTAO_DO_PE, Faixa, Historico, Par, Pares, Secao } from './pecas';

// A GAVETA DE UMA CONTA (protótipo `mockups/regem-contas-a-pagar.html`, "Abrir"): por que ela foi segurada, quem recebe na cobrança ao
// lado de como deve ser, a conta, o aviso de corte com o último dia seguro, o pagamento e a prova, de onde veio e o que aconteceu. Tudo
// sai pronto do servidor, já com a régua de quem olha: aqui não se decide nada de novo. No pé, só as ações que ele devolveu.

type Estado = { tipo: 'carregando' } | { tipo: 'erro'; msg: string } | { tipo: 'fora'; msg: string } | { tipo: 'pronto'; c: ContaAberta };

/** O papel: a imagem na tela, ou o endereço para abrir em outra aba quando não é imagem (um PDF). */
function Papel({ url, titulo, aoFechar }: { url: string; titulo: string; aoFechar: () => void }) {
  const [naoEImagem, setNaoEImagem] = useState(false);
  return (
    <Dialogo
      titulo={titulo}
      aoFechar={aoFechar}
      largura="lg"
      rodape={
        <>
          <a href={url} target="_blank" rel="noopener noreferrer" className={cn(buttonVariants({ variant: 'outline' }), BOTAO_DO_PE)}>
            Abrir em outra aba
          </a>
          <Button type="button" onClick={aoFechar} data-foco-inicial>
            Fechar
          </Button>
        </>
      }
    >
      {naoEImagem ? (
        <p className="text-sm">Este papel não é uma imagem. Abra em outra aba para ver.</p>
      ) : (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={url} alt={titulo} onError={() => setNaoEImagem(true)} className="mx-auto max-h-[70vh] w-auto max-w-full rounded-md border border-border" />
      )}
    </Dialogo>
  );
}

function QuemRecebe({ c }: { c: ContaAberta }) {
  const q = c.quemRecebe;
  if (!q) return null;
  return (
    <Secao titulo="Quem recebe">
      <ListaDados<LinhaDeQuemRecebe>
        legenda="Quem recebe, na cobrança e como deve ser"
        linhas={q.linhas}
        chave={(l) => l.oQue}
        nome={(l) => l.oQue}
        colunas={[
          { titulo: 'O quê', celula: (l) => <span className="font-semibold">{l.oQue}</span> },
          {
            titulo: c.codigo.titulo === 'Linha digitável' ? 'No boleto' : 'Na cobrança',
            inteira: true,
            celula: (l) => <span className={cn('break-words', l.grave && 'rounded bg-destructive/15 px-1 font-bold')}>{l.naCobranca ?? '—'}</span>,
          },
          { titulo: q.coluna, inteira: true, celula: (l) => <span className="break-words">{l.comoDeveSer}</span> },
          {
            titulo: 'Confere?',
            celula: (l) => (
              <Selo tom={tomDaLinha(l)} quebrar>
                {l.rotulo}
              </Selo>
            ),
          },
        ]}
      />
      {q.dica && <p className={`text-xs ${texto2}`}>{q.dica}</p>}
    </Secao>
  );
}

function Pagamento({ c, aoVer }: { c: ContaAberta; aoVer: () => void }) {
  const { jaPaguei, achado, espera, baixas } = c.pagamento;
  if (!jaPaguei && !achado && !espera && !baixas.length) return null;
  return (
    <Secao titulo="O pagamento">
      <div className="space-y-2 text-sm">
        {jaPaguei && <p className="break-words">{jaPaguei}</p>}
        {achado && (
          <Pares>
            <Par rotulo="No extrato">{achado.descricao}</Par>
            <Par rotulo="Dia">{diaBr(achado.dia)}</Par>
            <Par rotulo="Valor">{emReais(achado.valorCentavos)}. Igual ao da conta.</Par>
          </Pares>
        )}
        {espera && <p className="break-words">{espera}</p>}
        {baixas.map((b, i) => (
          <div key={i} className="space-y-1">
            <p className="break-words">
              {b.valorCentavos != null && baixas.length > 1 && <b>{emReais(b.valorCentavos)}. </b>}
              {b.texto}
            </p>
            {b.comFoto && i === baixas.findIndex((x) => x.comFoto) && (
              <Button type="button" variant="outline" size="sm" onClick={aoVer}>
                Ver o comprovante
              </Button>
            )}
          </div>
        ))}
      </div>
    </Secao>
  );
}

export function GavetaDaConta({
  id,
  presidente,
  categorias,
  aoFechar,
  aoMudar,
  aoLerDeNovo,
}: {
  id: string;
  presidente: boolean;
  categorias: readonly Nomeado[];
  aoFechar: () => void;
  /** A conta mudou por aqui: a lista e os totais precisam ser lidos de novo. */
  aoMudar: () => void;
  /** O id que vale depois de uma ação (o lançamento junta com a conta do recebimento). */
  aoLerDeNovo: (id: string) => void;
}) {
  const [estado, setEstado] = useState<Estado>({ tipo: 'carregando' });
  const [acao, setAcao] = useState<AcaoComDialogo | null>(null);
  const [papel, setPapel] = useState<{ url: string; titulo: string } | null>(null);
  const [abrindo, setAbrindo] = useState(false);
  const ler = useRef(soAMaisNova()).current;

  const carregar = useCallback(() => {
    setEstado((e) => (e.tipo === 'pronto' ? e : { tipo: 'carregando' }));
    void ler(
      () => apiContas.ver(id),
      (c) => setEstado({ tipo: 'pronto', c }),
      (e) =>
        setEstado(
          e instanceof ApiError && e.status === 404
            ? { tipo: 'fora', msg: handleApiError(e, 'Esta conta não está mais na lista.') }
            : { tipo: 'erro', msg: handleApiError(e, 'Não consegui abrir esta conta agora.') },
        ),
    );
  }, [id, ler]);
  useEffect(() => {
    carregar();
    return () => ler.invalidar();
  }, [carregar, ler]);

  const abrirPapel = async (qual: 'conta' | 'comprovante', titulo: string) => {
    if (abrindo) return;
    setAbrindo(true);
    try {
      const { url } = await apiContas.abrirFoto(id, qual);
      setPapel({ url, titulo });
    } catch (e) {
      toast.error(handleApiError(e, 'Não consegui abrir a foto agora.'));
    } finally {
      setAbrindo(false);
    }
  };

  const c = estado.tipo === 'pronto' ? estado.c : null;
  const botoes = c ? botoesDaConta(c, presidente) : [];
  // O pedido fica em "O que aconteceu", e a conta pode ter mudado no meio: ela é lida de novo.
  const { avisando, avisar } = useAvisarOPresidente(carregar);
  const tocar = (b: BotaoDaConta) => {
    if (b.acao === 'ligar' || !c) return;
    if (b.acao === 'avisar_presidente') void avisar(() => apiContas.avisarPresidente(id, c.versao));
    else setAcao(b.acao);
  };

  let corpo: React.ReactNode;
  if (estado.tipo === 'carregando')
    corpo = (
      <div aria-busy="true">
        <p className="sr-only" role="status">
          Carregando a conta…
        </p>
        <SkeletonList rows={4} />
      </div>
    );
  else if (estado.tipo !== 'pronto')
    corpo = (
      <div role="alert" className="space-y-3 text-sm">
        <p className="break-words">{estado.msg}</p>
        {estado.tipo === 'erro' && (
          <Button type="button" variant="outline" onClick={carregar}>
            Tentar de novo
          </Button>
        )}
      </div>
    );
  else {
    const x = estado.c;
    const repete = RECORRENCIAS.find((r) => r.v === x.recorrencia && r.v !== 'nenhuma')?.rotulo;
    corpo = (
      <div className="space-y-4" data-conta={x.situacao}>
        <div className="space-y-2">
          <p className="break-words text-sm">{subtituloDaConta(x)}</p>
          <div className="flex flex-wrap gap-1.5">
            <Selo tom={TOM_DA_SITUACAO[x.situacao]} quebrar>
              {x.rotulo}
            </Selo>
            {x.chips.map((s) => (
              <Selo key={s.tipo} tom={TOM_DO_CHIP[s.tipo]} quebrar>
                {s.nome}
              </Selo>
            ))}
          </div>
        </div>
        {x.faixa && (
          <Faixa tom={TOM_DA_FAIXA[x.faixa.tom]} titulo={x.faixa.titulo}>
            {x.faixa.texto}
          </Faixa>
        )}
        {x.porQueSegurei.length > 0 && (
          <Secao titulo="Por que segurei">
            <ul className="list-disc space-y-1 pl-5 text-sm">
              {x.porQueSegurei.map((m) => (
                <li key={m} className="break-words">
                  {m}
                </li>
              ))}
            </ul>
          </Secao>
        )}
        <QuemRecebe c={x} />
        <Secao titulo="A conta">
          <Pares>
            {x.veValores && <Par rotulo="Valor">{x.valorCentavos != null ? emReais(x.valorCentavos) : 'Não veio na cobrança'}</Par>}
            {x.faltaCentavos != null && <Par rotulo="Falta pagar">{emReais(x.faltaCentavos)}</Par>}
            <Par rotulo="Vencimento">{x.vencimento ? `${diaBr(x.vencimento)}${x.quando && x.situacao !== 'paga' ? `, ${x.quando}` : ''}` : 'Sem vencimento'}</Par>
            <Par rotulo="Categoria">{x.categoriaNome}</Par>
            {x.loja && <Par rotulo="Loja">{x.loja}</Par>}
            {repete && <Par rotulo="Repete">{repete}</Par>}
            <Par rotulo={x.codigo.titulo}>
              <span className={cn('block', x.codigo.linha && 'break-all font-mono')}>{x.codigo.valor}</span>
              <span className={`block text-xs ${texto2}`}>{x.codigo.texto}</span>
            </Par>
          </Pares>
        </Secao>
        {x.corte && (
          <Secao titulo="Aviso de corte">
            <Pares>
              {x.corte.avisoEm && <Par rotulo="Aviso de">{diaBr(x.corte.avisoEm)}</Par>}
              {x.corte.recebidoEm && <Par rotulo="Recebido em">{diaBr(x.corte.recebidoEm)}</Par>}
              {x.corte.aPartirDe && (
                <Par rotulo="Corte possível a partir de">
                  <b>{diaBr(x.corte.aPartirDe)}</b>
                  <span className={`block text-xs ${texto2}`}>Pelo menos 15 dias depois do aviso, e nunca começando em feriado nem de sexta a domingo.</span>
                </Par>
              )}
              {x.corte.ultimoDia && (
                <Par rotulo="Último dia seguro para pagar">
                  <b>{diaBr(x.corte.ultimoDia)}</b>
                </Par>
              )}
            </Pares>
          </Secao>
        )}
        <Pagamento c={x} aoVer={() => void abrirPapel('comprovante', 'O comprovante')} />
        <Secao titulo="De onde veio">
          <p className="break-words text-sm">{x.deOndeVeio.texto}</p>
          {x.deOndeVeio.foto && (
            <Button type="button" variant="outline" size="sm" disabled={abrindo} onClick={() => void abrirPapel('conta', x.deOndeVeio.foto === 'Ver a mensagem' ? 'A mensagem' : 'A foto da conta')}>
              {x.deOndeVeio.foto}
            </Button>
          )}
        </Secao>
        <Secao titulo="O que aconteceu">
          <Historico itens={x.oQueAconteceu} />
        </Secao>
      </div>
    );
  }

  return (
    <>
      <Gaveta
        titulo={c?.quem ?? 'Conta a pagar'}
        aoFechar={aoFechar}
        media
        fecharNoFundo
        rodape={
          <>
            {!botoes.some((b) => b.tom !== 'normal') && (
              <Button type="button" variant="outline" onClick={aoFechar}>
                Fechar
              </Button>
            )}
            {botoes.map((b) =>
              b.href ? (
                <a key={b.acao} href={b.href} className={cn(buttonVariants({ variant: 'outline' }), BOTAO_DO_PE)}>
                  {b.rotulo}
                </a>
              ) : (
                <Button
                  key={b.acao}
                  type="button"
                  variant={b.tom === 'principal' ? 'default' : b.tom === 'perigo' ? 'destructive' : 'outline'}
                  className={BOTAO_DO_PE}
                  disabled={avisando}
                  onClick={() => tocar(b)}
                >
                  {b.rotulo}
                </Button>
              ),
            )}
          </>
        }
      >
        {corpo}
      </Gaveta>
      {acao && c && (
        <DialogoDaConta
          acao={acao}
          conta={c}
          categorias={categorias}
          aoFechar={() => setAcao(null)}
          aoMudar={(s) => {
            aoMudar();
            if (s && (s.situacao === 'descartada' || s.situacao === 'desfeita' || s.situacao === 'fora')) aoFechar();
            else if (s && s.id !== id) aoLerDeNovo(s.id);
            else carregar();
          }}
        />
      )}
      {papel && <Papel {...papel} aoFechar={() => setPapel(null)} />}
    </>
  );
}
