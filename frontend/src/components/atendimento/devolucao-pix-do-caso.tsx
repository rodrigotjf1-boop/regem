'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { api, ApiError, getCategoria, handleApiError, type DevolucaoDoCaso } from '@/lib/api';
import { toast } from '@/lib/toast';
import { useSenhaSemSalvar } from '@/lib/use-senha-sem-salvar';
import { Button } from '@/components/ui/button';
import { Dialogo } from '@/components/ui/sobreposto';

// O CASO "DEVOLVER R$ X NO PIX" (mig 557 — `mockups/regem-estorno-parcial-pix.html`, "Atendimento · o caso quando a devolução
// não sai"): a devolução do item tirado não saiu pelo sistema e o caso urgente abriu. Aqui a equipe CONFERE no banco se ela já
// saiu; só depois dessa conferência aparece o "Já devolvi à mão" (o Regem confere de novo; o que o banco não mostra só com
// "Devolvi por outro meio" e a senha de um gerente); e "Tentar de novo pelo Regem" (só onde o banco deixa ler o que já voltou —
// Mercado Pago e PagBank). O servidor confere tudo de novo e audita.

/** O caso é de devolução no Pix? (o texto que o servidor grava no caso começa assim — `mensagemDoCaso`). */
export function ehCasoDaDevolucaoPix(c: { tipo: string; pedidoId: string | null; mensagem: string | null }): boolean {
  return c.tipo === 'atendimento' && !!c.pedidoId && /^Devolver R\$ [\d.,]+ no Pix/.test(c.mensagem ?? '');
}

const reais = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

const SITUACAO: Record<DevolucaoDoCaso['situacao'], { rotulo: string; classe: string }> = {
  falhou: { rotulo: 'Não saiu', classe: 'bg-destructive/15 text-destructive' },
  feito: { rotulo: 'Feita', classe: 'bg-ok/15 text-foreground' },
  processando: { rotulo: 'No banco', classe: 'bg-warn/15 text-foreground' },
  pendente: { rotulo: 'Na fila do Regem', classe: 'bg-secondary text-secondary-foreground' },
};

type Acao = 'conferir' | 'ja_devolvi' | 'tentar_de_novo';

export function DevolucaoPixDoCaso({ casoId, aoMudar }: { casoId: string; aoMudar: () => void | Promise<void> }) {
  const [devolucao, setDevolucao] = useState<DevolucaoDoCaso | null | undefined>(undefined);
  const [erroLeitura, setErroLeitura] = useState<string | null>(null);
  // O que a última conferência disse (a frase do servidor) e se o banco mostrou a devolução.
  const [conferencia, setConferencia] = useState<{ frase: string; jaSaiu: boolean | null } | null>(null);
  const [enviando, setEnviando] = useState<Acao | null>(null);
  const [marcando, setMarcando] = useState(false);
  const [pedindo, setPedindo] = useState(false);
  const [outroMeio, setOutroMeio] = useState(false);
  const [senha, setSenha] = useState('');
  const [erroDialogo, setErroDialogo] = useState('');
  const [presidente, setPresidente] = useState(false); // o perfil só depois de montar (V35)
  const campoSenha = useSenhaSemSalvar(); // o navegador não oferece guardar a senha do gestor (V54)
  const vez = useRef(0);
  const ids = useId();
  const idTitulo = `devolucao-pix-titulo-${ids}`;
  const idOutroMeio = `devolucao-pix-outro-meio-${ids}`;
  const idSenha = `devolucao-pix-senha-${ids}`;

  useEffect(() => setPresidente(getCategoria() === 'presidente'), []);

  // Só a resposta da leitura mais nova vale (V64): o caso pode mudar no meio.
  const ler = useCallback(async () => {
    const minha = ++vez.current;
    setErroLeitura(null);
    try {
      const r = await api.atendimentoDevolucaoPix(casoId);
      if (minha === vez.current) setDevolucao(r?.devolucao ?? null);
    } catch (e) {
      if (minha === vez.current) setErroLeitura(handleApiError(e, 'Não consegui ler a devolução deste caso.'));
    }
  }, [casoId]);

  useEffect(() => {
    setDevolucao(undefined);
    setConferencia(null);
    setMarcando(false);
    setPedindo(false);
    void ler();
  }, [ler]);

  async function agir(acao: Acao, extra: { outroMeio?: boolean; senha?: string } = {}): Promise<boolean> {
    if (enviando) return false;
    setEnviando(acao);
    setErroDialogo('');
    try {
      const r = await api.atendimentoAgirNaDevolucaoPix(casoId, { acao, ...extra });
      vez.current++; // a resposta da ação vale mais que uma leitura que ainda estava no caminho
      setDevolucao(r.devolucao);
      setErroLeitura(null);
      if (acao === 'conferir') setConferencia({ frase: r.feito, jaSaiu: r.banco?.jaSaiu ?? null });
      toast.success(r.feito);
      await aoMudar();
      return true;
    } catch (e) {
      const msg = handleApiError(e);
      // A devolução mudou por outro caminho (a rotina, outra pessoa): fecha o diálogo e mostra a situação de agora.
      const mudou = e instanceof ApiError && e.code === 'DEVOLUCAO_NAO_FALHOU';
      if (acao === 'ja_devolvi' && !mudou) setErroDialogo(msg);
      else toast.error(msg);
      if (mudou) {
        setMarcando(false);
        setPedindo(false);
        void ler();
      }
      return false;
    } finally {
      setEnviando(null);
    }
  }

  if (devolucao === null) return null; // o caso não tem devolução no Pix

  if (devolucao === undefined)
    return (
      <section aria-labelledby={idTitulo} className="rounded-lg border border-border p-3 text-sm">
        <h4 id={idTitulo} className="mb-1 font-display text-sm font-bold">Devolução no Pix</h4>
        {erroLeitura ? (
          <div className="flex flex-wrap items-center gap-2" role="alert">
            <p className="min-w-0 flex-1 basis-52 text-destructive">{erroLeitura}</p>
            <Button type="button" variant="outline" onClick={() => void ler()}>
              Tentar de novo
            </Button>
          </div>
        ) : (
          <p className="text-secondary-foreground" aria-live="polite">Lendo a devolução…</p>
        )}
      </section>
    );

  const d = devolucao;
  const sit = SITUACAO[d.situacao];
  const falhou = d.situacao === 'falhou';
  const valor = reais(d.valor);

  return (
    <section aria-labelledby={idTitulo} className="space-y-3 rounded-lg border border-border p-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 id={idTitulo} className="min-w-0 break-words font-display text-sm font-bold">
          Devolver {valor} no Pix{d.numero ? ` · pedido ${d.numero}` : ''}
        </h4>
        <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${sit.classe}`}>{sit.rotulo}</span>
      </div>

      <dl className="grid grid-cols-1 gap-x-4 gap-y-1 sm:grid-cols-2">
        <div className="min-w-0">
          <dt className="text-xs text-secondary-foreground">O que saiu do pedido</dt>
          <dd className="break-words">{d.descricao || '—'}</dd>
        </div>
        <div className="min-w-0">
          <dt className="text-xs text-secondary-foreground">Banco do Pix</dt>
          <dd className="break-words">
            {d.nomeDoBanco}
            {d.pagamento ? (
              <>
                {' · pagamento '}
                <span className="break-all font-mono">{d.pagamento}</span>
              </>
            ) : null}
          </dd>
        </div>
      </dl>

      {falhou && d.erro && (
        <p className="break-words text-secondary-foreground">
          Resposta {d.provedor === 'rede' ? 'da' : 'do'} {d.nomeDoBanco}: <span className="font-mono">{d.erro}</span>
        </p>
      )}

      {conferencia && (
        <p
          role="status"
          className={`break-words rounded-md border px-3 py-2 ${conferencia.jaSaiu ? 'border-ok/40 bg-ok/10' : 'border-warn/40 bg-warn/10'}`}
        >
          {conferencia.frase}
        </p>
      )}

      {d.situacao === 'feito' ? (
        <p className="break-words">A devolução está feita. Avise o cliente pela conversa e resolva o caso.</p>
      ) : !falhou ? (
        <p className="break-words text-secondary-foreground">
          A devolução está com o Regem agora ({d.situacao === 'processando' ? 'o banco está processando' : 'na fila'}): o desfecho aparece aqui.
        </p>
      ) : (
        <p className="break-words">
          Antes de devolver à mão, confira no {d.nomeDoBanco} se a devolução já saiu: o botão &quot;Já devolvi à mão&quot; aparece depois dessa
          conferência.
        </p>
      )}

      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant={falhou && !conferencia ? 'default' : 'outline'}
          disabled={!!enviando}
          onClick={() => void agir('conferir')}
        >
          {enviando === 'conferir' ? 'Conferindo…' : `Conferir no ${d.nomeDoBanco}`}
        </Button>
        {falhou && conferencia && (
          <Button
            type="button"
            disabled={!!enviando}
            onClick={() => {
              setOutroMeio(false);
              setSenha('');
              setErroDialogo('');
              setMarcando(true);
            }}
          >
            Já devolvi à mão
          </Button>
        )}
        {falhou && (
          <Button type="button" variant="outline" disabled={!!enviando || !!d.semTentarDeNovo} onClick={() => setPedindo(true)}>
            Tentar de novo pelo Regem
          </Button>
        )}
      </div>
      {falhou && d.semTentarDeNovo && <p className="break-words text-xs text-secondary-foreground">{d.semTentarDeNovo}</p>}

      {marcando && (
        <Dialogo
          titulo="Já devolvi à mão"
          fecharNoFundo={false}
          aoFechar={() => setMarcando(false)}
          rodape={
            <>
              <Button type="button" variant="outline" onClick={() => setMarcando(false)}>
                Voltar
              </Button>
              <Button
                type="button"
                disabled={!!enviando || (outroMeio && !presidente && !senha.trim())}
                onClick={async () => {
                  const ok = await agir('ja_devolvi', outroMeio ? { outroMeio: true, ...(presidente ? {} : { senha }) } : {});
                  if (ok) setMarcando(false);
                }}
              >
                {enviando === 'ja_devolvi' ? 'Conferindo…' : 'Marcar como devolvida'}
              </Button>
            </>
          }
        >
          <div className="space-y-3 text-sm">
            <p>
              O Regem confere no {d.nomeDoBanco} de novo. Se a devolução de {valor} aparece lá, ela fica marcada como feita.
            </p>
            <div className="flex items-start gap-2">
              <input
                id={idOutroMeio}
                type="checkbox"
                className="mt-1 h-4 w-4 shrink-0"
                checked={outroMeio}
                onChange={(e) => setOutroMeio(e.target.checked)}
              />
              <label htmlFor={idOutroMeio} className="min-w-0">
                <span className="font-semibold">Devolvi por outro meio</span>
                <span className="block text-secondary-foreground">
                  Um Pix da conta da loja, por exemplo — o {d.nomeDoBanco} não vai mostrar a devolução neste pagamento.
                </span>
              </label>
            </div>
            {outroMeio &&
              (presidente ? (
                <p className="text-secondary-foreground">Como presidente, você libera sem senha. Fica registrado na auditoria.</p>
              ) : (
                <div className="space-y-1">
                  <label htmlFor={idSenha} className="block font-semibold">
                    Senha de um gerente (ou do presidente)
                  </label>
                  <input
                    id={idSenha}
                    {...campoSenha}
                    value={senha}
                    onChange={(e) => setSenha(e.target.value)}
                    className="h-10 w-full min-w-0 rounded-md border border-input bg-background px-3"
                  />
                </div>
              ))}
            {erroDialogo && (
              <p className="break-words text-destructive" role="alert">
                {erroDialogo}
              </p>
            )}
          </div>
        </Dialogo>
      )}

      {pedindo && (
        <Dialogo
          titulo="Tentar de novo pelo Regem"
          alerta
          fecharNoFundo={false}
          aoFechar={() => setPedindo(false)}
          rodape={
            <>
              <Button type="button" variant="outline" onClick={() => setPedindo(false)}>
                Voltar
              </Button>
              <Button
                type="button"
                disabled={!!enviando}
                onClick={async () => {
                  await agir('tentar_de_novo');
                  setPedindo(false);
                }}
              >
                {enviando === 'tentar_de_novo' ? 'Pedindo…' : `Pedir ${valor} de novo`}
              </Button>
            </>
          }
        >
          <div className="space-y-2 text-sm">
            <p>
              O Regem pede de novo ao {d.nomeDoBanco} a devolução de {valor} para a conta que pagou o Pix.
            </p>
            <p className="text-secondary-foreground">
              Antes de pedir, ele confere no banco se a devolução já saiu: se saiu, só marca como feita — nunca devolve duas vezes.
            </p>
          </div>
        </Dialogo>
      )}
    </section>
  );
}
